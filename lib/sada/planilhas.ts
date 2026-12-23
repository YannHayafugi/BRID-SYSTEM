/**
 * Planilhas enviadas: em que situação cada importação está e o que
 * acontece com as outras quando uma sai de uso ou volta.
 *
 * Lógica pura. As MESMAS regras estão no banco
 * (supabase/sada-planilhas-enviadas.sql), que é quem executa; aqui elas
 * servem para a tela dizer ANTES o que vai acontecer.
 */
import type { TipoSada } from "./import";

export type SituacaoPlanilha = "em_uso" | "retirada" | "substituida" | "em_andamento" | "nao_concluida";

export const ROTULO_SITUACAO: Record<SituacaoPlanilha, string> = {
  em_uso: "Em uso",
  retirada: "Retirada",
  substituida: "Substituída",
  em_andamento: "Em andamento",
  nao_concluida: "Não concluída",
};

export interface Importacao {
  id: number;
  cnpjOrgao: string;
  tipo: TipoSada;
  arquivoNome: string | null;
  anoInicio: number | null;
  anoFim: number | null;
  vigente: boolean;
  linhas: number;
  duplicadasRemovidas: number;
  criadaEm: string;
  publicadaEm: string | null;
  retiradaEm: string | null;
}

/** Uma carga pode levar horas; antes disso não se chama de abandonada. */
const PRAZO_DE_CARGA_MS = 24 * 60 * 60 * 1000;

export function situacaoDaPlanilha(l: Importacao, agora: Date = new Date()): SituacaoPlanilha {
  if (l.vigente) return "em_uso";
  if (l.retiradaEm) return "retirada";
  if (l.publicadaEm) return "substituida";
  return agora.getTime() - new Date(l.criadaEm).getTime() < PRAZO_DE_CARGA_MS ? "em_andamento" : "nao_concluida";
}

/**
 * Duas planilhas do mesmo ente e tipo cobrem algum ano em comum?
 * Sem faixa gravada não dá para saber o que a planilha cobre, e conta como
 * cobrindo tudo: deixá-la em uso ao lado de outra arriscaria somar em dobro.
 */
export function cobremOsMesmosAnos(a: Importacao, b: Importacao): boolean {
  if (a.cnpjOrgao !== b.cnpjOrgao || a.tipo !== b.tipo) return false;
  if (a.anoInicio === null || a.anoFim === null || b.anoInicio === null || b.anoFim === null) return true;
  return a.anoInicio <= b.anoFim && a.anoFim >= b.anoInicio;
}

/** As planilhas em uso que sairiam se `l` voltasse a valer. */
export function sairiamDeUso(l: Importacao, todas: Importacao[]): Importacao[] {
  return todas.filter((o) => o.id !== l.id && o.vigente && cobremOsMesmosAnos(l, o));
}

/**
 * Planilhas que podem voltar no lugar de `l`: já publicadas, fora de uso, do
 * mesmo ente e tipo, cobrindo algum ano em comum. A publicada por último vem
 * primeiro — é a que `l` mais provavelmente substituiu.
 */
export function anterioresDe(l: Importacao, todas: Importacao[]): Importacao[] {
  return todas
    .filter((o) => o.id !== l.id && !o.vigente && o.publicadaEm !== null && cobremOsMesmosAnos(l, o))
    .sort((a, b) => (b.publicadaEm ?? "").localeCompare(a.publicadaEm ?? "") || b.id - a.id);
}

export interface AcoesDaPlanilha {
  retirar: boolean;
  voltarAUsar: boolean;
  repetidas: boolean;
  apagarDeVez: boolean;
}

/**
 * O que se pode fazer com uma planilha. Apagar de vez nunca vale para a que
 * está em uso (primeiro se retira) nem para carga que pode estar rodando.
 */
export function acoesDaPlanilha(s: SituacaoPlanilha, ehSuperadmin: boolean): AcoesDaPlanilha {
  return {
    retirar: s === "em_uso",
    voltarAUsar: s === "retirada" || s === "substituida",
    repetidas: s === "em_uso" || s === "retirada" || s === "substituida",
    apagarDeVez: ehSuperadmin && (s === "retirada" || s === "substituida" || s === "nao_concluida"),
  };
}

export function faixaDeAnos(l: Pick<Importacao, "anoInicio" | "anoFim">): string {
  if (l.anoInicio === null || l.anoFim === null) return "—";
  return l.anoInicio === l.anoFim ? String(l.anoInicio) : `${l.anoInicio}–${l.anoFim}`;
}
