/**
 * Operações sobre planilhas enviadas que podem demorar: mexem em milhões de
 * linhas ou recalculam os painéis.
 *
 * Vão pela conexão direta quando ela existe, porque a API tem limite de
 * tempo por comando e cortaria a operação no meio; sem conexão direta, vão
 * pela API mesmo — funciona em base pequena.
 */
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { novoClienteSada, temConexaoDireta } from "./banco";

type Funcao =
  | "sada_planilha_retirar"
  | "sada_planilha_restaurar"
  | "sada_planilha_duplicadas"
  | "sada_formula_desconto_resumo"
  | "sada_refresh_mvs";

const QUINZE_MINUTOS = 15 * 60 * 1000;

/** Chama uma função do banco e devolve o que ela devolveu. */
export async function chamarFuncao<T = unknown>(nome: Funcao, args: Record<string, unknown> = {}): Promise<T> {
  if (!temConexaoDireta()) {
    const { data, error } = await getSupabaseAdmin().rpc(nome, args);
    if (error) throw new Error(error.message);
    return data as T;
  }
  const banco = novoClienteSada("sada-planilhas", { statement_timeout: QUINZE_MINUTOS });
  await banco.connect();
  try {
    // Os nomes dos parâmetros são fixos no código; só os VALORES vêm de fora,
    // e vão como parâmetros da consulta.
    const chaves = Object.keys(args);
    const lista = chaves.map((k, i) => `${k} => $${i + 1}`).join(", ");
    const r = await banco.query(`select public.${nome}(${lista}) as r`, chaves.map((k) => args[k]));
    return r.rows[0]?.r as T;
  } finally {
    await banco.end().catch(() => {});
  }
}

/** Recalcula os painéis. Devolve o erro em texto em vez de lançar: a operação
 *  que veio antes já valeu, e quem chama decide como avisar. */
export async function atualizarPaineis(): Promise<string | null> {
  try {
    await chamarFuncao("sada_refresh_mvs");
    return null;
  } catch (e) {
    console.error("[sada] atualização dos painéis falhou:", (e as Error).message);
    return (e as Error).message;
  }
}

export interface Repetidas {
  linhas: number;
  valor: number;
  /**
   * A planilha foi importada antes de o sistema guardar a identidade de cada
   * linha do arquivo: não há como saber quais são cópia. Nada é removido.
   */
  semIdentidade: boolean;
}

/**
 * Conta ou remove as linhas repetidas de uma importação — iguais a outra em
 * todas as colunas DO ARQUIVO, e não só nas que o banco guarda.
 */
export async function repetidasDaPlanilha(id: number, remover: boolean): Promise<Repetidas> {
  const r = await chamarFuncao<{ linhas: number | string | null; valor: number | string | null; sem_identidade?: boolean }>(
    "sada_planilha_duplicadas", { p_id: id, p_remover: remover },
  );
  return { linhas: Number(r?.linhas ?? 0), valor: Number(r?.valor ?? 0), semIdentidade: r?.sem_identidade === true };
}

/** Apaga de vez uma importação e, por cascata, as linhas dela. */
export async function apagarPlanilha(id: number): Promise<void> {
  if (!temConexaoDireta()) {
    const { error } = await getSupabaseAdmin().from("sada_importacoes").delete().eq("id", id).eq("vigente", false);
    if (error) throw new Error(error.message);
    return;
  }
  const banco = novoClienteSada("sada-planilhas", { statement_timeout: QUINZE_MINUTOS });
  await banco.connect();
  try {
    // `not vigente` de novo aqui: entre a conferência da rota e este comando
    // a planilha pode ter voltado a valer.
    await banco.query("delete from public.sada_importacoes where id = $1 and not vigente", [id]);
  } finally {
    await banco.end().catch(() => {});
  }
}
