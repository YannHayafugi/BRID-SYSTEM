/**
 * Leitura do DE/PARA no banco, num lugar só: a tela, o painel e os dois
 * caminhos de importação têm de enxergar o MESMO mapa para o mesmo ente.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AbaEscolhida, AbasModo, Mapa } from "./depara";
import { principalDe, type MapaDoPainel } from "./depara-painel";
import type { TipoSada } from "./import";

export const COLUNAS_DEPARA =
  "cnpj_orgao, tipo, nome, principal, abas_modo, abas, mapa, campos_opcionais, observacao, updated_at, criado_por";

export interface LinhaDePara {
  cnpj_orgao: string;
  tipo: string;
  nome: string;
  principal: boolean;
  abas_modo: string;
  abas: AbaEscolhida[] | null;
  mapa: Mapa;
  campos_opcionais: string[] | null;
  observacao: string | null;
  updated_at: string;
  criado_por: string | null;
}

export function paraPainel(d: LinhaDePara): MapaDoPainel {
  return {
    cnpjOrgao: String(d.cnpj_orgao),
    tipo: d.tipo as TipoSada,
    nome: String(d.nome),
    principal: d.principal === true,
    abasModo: d.abas_modo as AbasModo,
    mapa: (d.mapa as Mapa) ?? {},
    camposOpcionais: d.campos_opcionais ?? [],
    atualizadoEm: String(d.updated_at),
  };
}

/** Todos os mapas de um ente e tipo, do mais recente para o mais antigo. */
export async function mapasDoEnte(sb: SupabaseClient, cnpj: string, tipo: string): Promise<LinhaDePara[]> {
  const { data, error } = await sb
    .from("sada_depara")
    .select(COLUNAS_DEPARA)
    .eq("cnpj_orgao", cnpj)
    .eq("tipo", tipo)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as LinhaDePara[];
}

/**
 * O mapa que uma importação usa: o de nome pedido, ou o principal.
 * `null` = o ente não tem DE/PARA deste tipo (ou não tem o de nome pedido),
 * e a importação NÃO deve seguir.
 */
export function escolherMapa(lista: LinhaDePara[], nome: string | null): LinhaDePara | null {
  if (nome) return lista.find((d) => String(d.nome) === nome) ?? null;
  return principalDe(lista.map((d) => ({ ...d, atualizadoEm: String(d.updated_at) })));
}

/** Mensagem única para a recusa, nas duas rotas de importação. */
export function mensagemSemDePara(rotuloTipo: string, nome: string | null): string {
  return nome
    ? `Este ente não tem um DE/PARA de ${rotuloTipo} chamado "${nome}".`
    : `Este ente ainda não tem DE/PARA de ${rotuloTipo}. Cadastre em SADA → DE/PARA antes de importar: ` +
      "sem ele o arquivo seria lido por posição de coluna, e os dados poderiam entrar nos campos errados.";
}
