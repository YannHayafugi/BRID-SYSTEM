import { getSupabaseAdmin } from "@/lib/supabase/server";
import { somenteDigitos } from "@/lib/mascaras";
import type { ArquivoDoEnte } from "@/lib/sada/arquivos";
import type { TipoSada } from "@/lib/sada/import";
import type { ClienteDoStatus, FaltantesDoEnte } from "@/lib/sada/status";

/**
 * Leituras do status das planilhas, compartilhadas pela tela e pela
 * exportação — para as duas partirem dos mesmos números.
 *
 * `cnpjs` nulo = todos os entes.
 */
const num = (v: unknown) => Number(v ?? 0);
const numOuNulo = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function lerArquivosEFaltantes(cnpjs: string[] | null): Promise<{
  arquivos: ArquivoDoEnte[];
  faltantes: FaltantesDoEnte[];
}> {
  const sb = getSupabaseAdmin();
  const qa = sb.from("sada_vw_arquivos_ente")
    .select("cnpj_orgao, tipo, importado, linhas, ano_inicio, ano_fim, ultima_importacao");
  const qf = sb.from("sada_mv_faltantes").select("cnpj_orgao, tabela, base, com_falta, campos");
  const [a, f] = await Promise.all([
    cnpjs ? qa.in("cnpj_orgao", cnpjs) : qa,
    cnpjs ? qf.in("cnpj_orgao", cnpjs) : qf,
  ]);
  if (a.error) throw new Error(a.error.message);
  if (f.error) throw new Error(f.error.message);

  return {
    arquivos: (a.data ?? []).map((r) => ({
      cnpjOrgao: String(r.cnpj_orgao),
      tipo: r.tipo as TipoSada,
      importado: r.importado === true,
      linhas: num(r.linhas),
      anoInicio: numOuNulo(r.ano_inicio),
      anoFim: numOuNulo(r.ano_fim),
      ultimaImportacao: r.ultima_importacao ? String(r.ultima_importacao) : null,
    })),
    faltantes: (f.data ?? []).map((r) => ({
      cnpjOrgao: String(r.cnpj_orgao),
      tipo: r.tabela as TipoSada,
      base: num(r.base),
      comFalta: num(r.com_falta),
      campos: Object.fromEntries(
        Object.entries((r.campos ?? {}) as Record<string, unknown>).map(([k, v]) => [k, num(v)]),
      ),
    })),
  };
}

/** Clientes com CNPJ vinculado. `soId` restringe a um. */
export async function lerClientes(soId?: string): Promise<ClienteDoStatus[]> {
  const sb = getSupabaseAdmin();
  const qv = sb.from("sada_ente_cnpj").select("orgao_id, cnpj_orgao");
  const qo = sb.from("gp_orgaos").select("id, razao_social");
  const [v, o] = await Promise.all([
    soId ? qv.eq("orgao_id", soId) : qv,
    soId ? qo.eq("id", soId) : qo,
  ]);
  if (v.error) throw new Error(v.error.message);
  if (o.error) throw new Error(o.error.message);

  const porOrgao = new Map<string, string[]>();
  for (const r of v.data ?? []) {
    const lista = porOrgao.get(String(r.orgao_id)) ?? [];
    lista.push(somenteDigitos(String(r.cnpj_orgao)));
    porOrgao.set(String(r.orgao_id), lista);
  }
  return (o.data ?? []).map((r) => ({
    id: String(r.id),
    nome: String(r.razao_social),
    cnpjs: porOrgao.get(String(r.id)) ?? [],
  }));
}
