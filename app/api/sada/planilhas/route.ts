import { NextRequest, NextResponse } from "next/server";
import { getProfileAtual } from "@/lib/supabase/route";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import type { TipoSada } from "@/lib/sada/import";
import { acoesDaPlanilha, situacaoDaPlanilha, type Importacao } from "@/lib/sada/planilhas";
import { apagarPlanilha, atualizarPaineis, chamarFuncao, repetidasDaPlanilha } from "@/lib/sada/planilhas-banco";

export const runtime = "nodejs";
// Remover repetidas e recalcular os painéis de uma carga grande leva minutos.
export const maxDuration = 900;

const COLUNAS =
  "id, cnpj_orgao, tipo, arquivo_nome, ano_inicio, ano_fim, vigente, linhas_importadas, " +
  "duplicadas_removidas, created_at, publicado_em, retirada_em, importado_por, retirada_por";

interface Linha {
  id: number; cnpj_orgao: string; tipo: string; arquivo_nome: string | null;
  ano_inicio: number | null; ano_fim: number | null; vigente: boolean;
  linhas_importadas: number; duplicadas_removidas: number; created_at: string;
  publicado_em: string | null; retirada_em: string | null;
  importado_por: string | null; retirada_por: string | null;
}

function paraImportacao(l: Linha): Importacao {
  return {
    id: Number(l.id),
    cnpjOrgao: String(l.cnpj_orgao),
    tipo: l.tipo as TipoSada,
    arquivoNome: l.arquivo_nome,
    anoInicio: l.ano_inicio,
    anoFim: l.ano_fim,
    vigente: l.vigente === true,
    linhas: Number(l.linhas_importadas ?? 0),
    duplicadasRemovidas: Number(l.duplicadas_removidas ?? 0),
    criadaEm: String(l.created_at),
    publicadaEm: l.publicado_em,
    retiradaEm: l.retirada_em,
  };
}

async function acesso() {
  const profile = await getProfileAtual();
  if (!profile) return { erro: NextResponse.json({ erro: "Sessão expirada." }, { status: 401 }) };
  if (!profile.is_superadmin && !profile.pode_ver_sada) {
    return { erro: NextResponse.json({ erro: "Sem acesso ao SADA." }, { status: 403 }) };
  }
  return { profile };
}

/** GET /api/sada/planilhas — todas as importações, com quem enviou e de qual cliente. */
export async function GET() {
  const a = await acesso();
  if (a.erro) return a.erro;

  const sb = getSupabaseAdmin();
  const [lotes, vinculos, orgaos] = await Promise.all([
    sb.from("sada_importacoes").select(COLUNAS).order("created_at", { ascending: false }).limit(2000),
    sb.from("sada_ente_cnpj").select("cnpj_orgao, orgao_id"),
    sb.from("gp_orgaos").select("id, razao_social"),
  ]);
  const err = [lotes, vinculos, orgaos].find((r) => r.error);
  if (err?.error) return NextResponse.json({ erro: err.error.message }, { status: 500 });

  const linhas = (lotes.data ?? []) as unknown as Linha[];
  const ids = Array.from(new Set(linhas.flatMap((l) => [l.importado_por, l.retirada_por]).filter(Boolean))) as string[];
  const nomes = new Map<string, string>();
  if (ids.length > 0) {
    const { data } = await sb.from("gp_profiles").select("id, nome_completo").in("id", ids);
    for (const p of data ?? []) nomes.set(String(p.id), String(p.nome_completo ?? ""));
  }
  const orgao = new Map((orgaos.data ?? []).map((o) => [String(o.id), String(o.razao_social)]));
  const cliente = new Map((vinculos.data ?? []).map((v) => [String(v.cnpj_orgao), orgao.get(String(v.orgao_id)) ?? null]));

  return NextResponse.json({
    planilhas: linhas.map((l) => ({
      ...paraImportacao(l),
      cliente: cliente.get(String(l.cnpj_orgao)) ?? null,
      enviadaPor: (l.importado_por && nomes.get(l.importado_por)) || null,
      retiradaPor: (l.retirada_por && nomes.get(l.retirada_por)) || null,
    })),
    ehSuper: a.profile.is_superadmin === true,
  });
}

async function buscar(id: number): Promise<Importacao | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("sada_importacoes").select(COLUNAS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? paraImportacao(data as unknown as Linha) : null;
}

/**
 * POST /api/sada/planilhas
 *   { acao: "retirar", id, voltar? }   tira de uso; `voltar` = planilha anterior que volta
 *   { acao: "voltar", id }             põe de volta em uso
 *   { acao: "contar_repetidas", id }
 *   { acao: "remover_repetidas", id }
 */
export async function POST(req: NextRequest) {
  const a = await acesso();
  if (a.erro) return a.erro;

  const body = (await req.json().catch(() => null)) as { acao?: string; id?: number; voltar?: number | null } | null;
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ erro: "id inválido." }, { status: 400 });

  try {
    const alvo = await buscar(id);
    if (!alvo) return NextResponse.json({ erro: "Planilha não encontrada." }, { status: 404 });
    const pode = acoesDaPlanilha(situacaoDaPlanilha(alvo), a.profile.is_superadmin === true);

    switch (body?.acao) {
      case "retirar": {
        if (!pode.retirar) return NextResponse.json({ erro: "Esta planilha já não está em uso." }, { status: 409 });
        const voltar = body.voltar === null || body.voltar === undefined ? null : Number(body.voltar);
        if (voltar !== null && (!Number.isInteger(voltar) || voltar <= 0)) {
          return NextResponse.json({ erro: "Planilha anterior inválida." }, { status: 400 });
        }
        const r = await chamarFuncao("sada_planilha_retirar", { p_id: id, p_por: a.profile.id, p_voltar: voltar });
        return NextResponse.json({ ok: true, resultado: r, avisoPaineis: await atualizarPaineis() });
      }
      case "voltar": {
        if (!pode.voltarAUsar) return NextResponse.json({ erro: "Esta planilha não pode voltar a ser usada." }, { status: 409 });
        const r = await chamarFuncao("sada_planilha_restaurar", { p_id: id });
        return NextResponse.json({ ok: true, resultado: r, avisoPaineis: await atualizarPaineis() });
      }
      case "contar_repetidas": {
        if (!pode.repetidas) return NextResponse.json({ erro: "Esta importação não foi concluída." }, { status: 409 });
        return NextResponse.json({ ok: true, repetidas: await repetidasDaPlanilha(id, false) });
      }
      case "remover_repetidas": {
        if (!pode.repetidas) return NextResponse.json({ erro: "Esta importação não foi concluída." }, { status: 409 });
        const repetidas = await repetidasDaPlanilha(id, true);
        // Só a planilha em uso aparece nos painéis: fora dela não há o que recalcular.
        const avisoPaineis = alvo.vigente && repetidas.linhas > 0 ? await atualizarPaineis() : null;
        return NextResponse.json({ ok: true, repetidas, avisoPaineis });
      }
      default:
        return NextResponse.json({ erro: "Ação desconhecida." }, { status: 400 });
    }
  } catch (e) {
    return NextResponse.json({ erro: (e as Error).message }, { status: 500 });
  }
}

/** DELETE /api/sada/planilhas?id= — apaga de vez. Só superadmin, e só o que já não está em uso. */
export async function DELETE(req: NextRequest) {
  const a = await acesso();
  if (a.erro) return a.erro;
  if (!a.profile.is_superadmin) {
    return NextResponse.json({ erro: "Só superadmin pode apagar de vez." }, { status: 403 });
  }
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ erro: "id inválido." }, { status: 400 });

  try {
    const alvo = await buscar(id);
    if (!alvo) return NextResponse.json({ erro: "Planilha não encontrada." }, { status: 404 });
    if (!acoesDaPlanilha(situacaoDaPlanilha(alvo), true).apagarDeVez) {
      return NextResponse.json(
        { erro: alvo.vigente
            ? "Esta planilha está em uso. Retire de uso antes de apagar."
            : "Esta importação pode estar em andamento e não pode ser apagada agora." },
        { status: 409 },
      );
    }
    await apagarPlanilha(id);
    if (await buscar(id)) {
      return NextResponse.json({ erro: "A planilha voltou a ser usada e não foi apagada." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, linhas: alvo.linhas });
  } catch (e) {
    return NextResponse.json({ erro: (e as Error).message }, { status: 500 });
  }
}

