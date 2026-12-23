import { NextRequest, NextResponse } from "next/server";
import { getProfileAtual } from "@/lib/supabase/route";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { TABELA_SADA, TipoSada, TIPOS_SADA } from "@/lib/sada/import";
import { padronizarSituacao, sanearDatas } from "@/lib/sada/depara";

export const runtime = "nodejs";

/** Recebe um lote de linhas já convertidas pelo navegador e as insere na
 * tabela do tipo, carimbando o importacao_id. Mantido pequeno (< limite do
 * Vercel): o cliente envia em blocos de ~1000 linhas. */
export async function POST(req: NextRequest) {
  const profile = await getProfileAtual();
  if (!profile) return NextResponse.json({ erro: "Sessão expirada." }, { status: 401 });
  if (!profile.is_superadmin && !profile.pode_ver_sada) {
    return NextResponse.json({ erro: "Sem acesso ao SADA." }, { status: 403 });
  }

  const { importacaoId, tipo, linhas } = (await req.json()) || {};
  if (!importacaoId || !TIPOS_SADA.includes(tipo) || !Array.isArray(linhas)) {
    return NextResponse.json({ erro: "Requisição inválida." }, { status: 400 });
  }
  if (linhas.length === 0) return NextResponse.json({ ok: true, inseridas: 0 });
  if (linhas.length > 5000) {
    return NextResponse.json({ erro: "Lote grande demais (máx. 5000)." }, { status: 400 });
  }

  const sb = getSupabaseAdmin();

  // Só se grava em lote que existe, ainda aberto e deste tipo: depois de
  // publicado, o lote é o que os painéis leem e não recebe mais linhas.
  const { data: lote, error: erroLote } = await sb
    .from("sada_importacoes").select("tipo, vigente").eq("id", importacaoId).maybeSingle();
  if (erroLote) return NextResponse.json({ erro: erroLote.message }, { status: 500 });
  if (!lote) return NextResponse.json({ erro: "Lote não encontrado." }, { status: 404 });
  if (lote.vigente) {
    return NextResponse.json({ erro: "Este lote já foi publicado e não recebe mais linhas." }, { status: 409 });
  }
  if (lote.tipo !== tipo) {
    return NextResponse.json({ erro: "O tipo informado não é o do lote." }, { status: 400 });
  }

  const tabela = TABELA_SADA[tipo as TipoSada];
  // A tela já padroniza; o servidor repete, porque é ele que grava.
  const registros = linhas.map((l: Record<string, unknown>) => {
    const r: Record<string, unknown> = { ...l, importacao_id: importacaoId };
    if ("fase" in r) r.fase = padronizarSituacao(r.fase);
    return sanearDatas(r);
  });

  const { error } = await sb.from(tabela).insert(registros);
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, inseridas: registros.length });
}
