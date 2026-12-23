import { NextRequest, NextResponse } from "next/server";
import { getProfileAtual } from "@/lib/supabase/route";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { somenteDigitos } from "@/lib/mascaras";
import { validarDesconto, type DescontoCadastrado, type ResumoDesconto } from "@/lib/sada/formulas";
import { chamarFuncao } from "@/lib/sada/planilhas-banco";

export const runtime = "nodejs";
// O resultado percorre todos os lançamentos do ente: numa carga grande, leva
// mais do que o limite da API do banco.
export const maxDuration = 300;

async function acesso() {
  const profile = await getProfileAtual();
  if (!profile) return { erro: NextResponse.json({ erro: "Sessão expirada." }, { status: 401 }) };
  if (!profile.is_superadmin && !profile.pode_ver_sada) {
    return { erro: NextResponse.json({ erro: "Sem acesso ao SADA." }, { status: 403 }) };
  }
  return { profile };
}

const numerico = (r: Record<string, unknown>): ResumoDesconto => ({
  ano: Number(r.ano), sigla: String(r.sigla), percentuais: String(r.percentuais ?? ""),
  lancamentos: Number(r.lancamentos ?? 0),
  a_vista_cota: Number(r.a_vista_cota ?? 0),
  cota_em_aberto: Number(r.cota_em_aberto ?? 0),
  a_vista_pagamento: Number(r.a_vista_pagamento ?? 0),
  sem_juncao: Number(r.sem_juncao ?? 0),
  soma_linhas: Number(r.soma_linhas ?? 0),
  total: Number(r.total ?? 0),
  valor_formula: Number(r.valor_formula ?? 0),
  recebido: Number(r.recebido ?? 0),
  recebido_formula: Number(r.recebido_formula ?? 0),
});

/**
 * GET /api/sada/formulas            → os entes que têm planilha enviada
 * GET /api/sada/formulas?cnpj=…     → descontos cadastrados, tributos e anos do ente
 * GET /api/sada/formulas?cnpj=…&resultado=1 → a fórmula aplicada às planilhas em uso
 */
export async function GET(req: NextRequest) {
  const a = await acesso();
  if (a.erro) return a.erro;
  const sb = getSupabaseAdmin();
  const cnpj = somenteDigitos(req.nextUrl.searchParams.get("cnpj") ?? "");

  if (!cnpj) {
    const [lotes, vinculos, orgaos] = await Promise.all([
      sb.from("sada_importacoes").select("cnpj_orgao").eq("vigente", true).limit(5000),
      sb.from("sada_ente_cnpj").select("cnpj_orgao, orgao_id"),
      sb.from("gp_orgaos").select("id, razao_social"),
    ]);
    if (lotes.error) return NextResponse.json({ erro: lotes.error.message }, { status: 500 });
    const nome = new Map((orgaos.data ?? []).map((o) => [o.id, o.razao_social as string]));
    const cliente = new Map((vinculos.data ?? []).map((v) => [v.cnpj_orgao as string, nome.get(v.orgao_id) ?? null]));
    const cnpjs = [...new Set((lotes.data ?? []).map((l) => l.cnpj_orgao as string))];
    return NextResponse.json({
      entes: cnpjs.map((c) => ({ cnpj: c, cliente: cliente.get(c) ?? null }))
        .sort((x, y) => (x.cliente ?? "~").localeCompare(y.cliente ?? "~") || x.cnpj.localeCompare(y.cnpj)),
      podeEditar: a.profile!.is_superadmin === true,
    });
  }

  if (cnpj.length !== 14) return NextResponse.json({ erro: "CNPJ inválido." }, { status: 400 });

  if (req.nextUrl.searchParams.get("resultado") === "1") {
    try {
      const linhas = await chamarFuncao<Record<string, unknown>[]>("sada_formula_desconto_resumo", { p_cnpj: cnpj });
      const tem = await sb.from("sada_importacoes").select("id", { count: "exact", head: true })
        .eq("cnpj_orgao", cnpj).eq("tipo", "recebimentos").eq("vigente", true);
      return NextResponse.json({ resultado: (linhas ?? []).map(numerico), temRecebimentos: (tem.count ?? 0) > 0 });
    } catch (e) {
      return NextResponse.json({ erro: (e as Error).message }, { status: 500 });
    }
  }

  const [descontos, siglas, anos] = await Promise.all([
    sb.from("sada_formula_desconto").select("id, sigla, exercicio, percentual, observacao")
      .eq("cnpj_orgao", cnpj).order("exercicio", { ascending: false }).order("sigla").order("percentual"),
    sb.from("sada_mv_sigla_inventario").select("sigla, titulos_lanc").eq("cnpj_orgao", cnpj).gt("titulos_lanc", 0).order("sigla"),
    sb.from("sada_importacoes").select("ano_inicio, ano_fim")
      .eq("cnpj_orgao", cnpj).eq("tipo", "lancamentos").eq("vigente", true),
  ]);
  if (descontos.error) return NextResponse.json({ erro: descontos.error.message }, { status: 500 });
  const inicios = (anos.data ?? []).map((x) => x.ano_inicio).filter((x): x is number => x !== null);
  const fins = (anos.data ?? []).map((x) => x.ano_fim).filter((x): x is number => x !== null);
  return NextResponse.json({
    descontos: (descontos.data ?? []).map((d): DescontoCadastrado => ({
      id: Number(d.id), sigla: String(d.sigla), exercicio: Number(d.exercicio),
      percentual: Number(d.percentual), observacao: d.observacao,
    })),
    siglas: (siglas.data ?? []).map((s) => String(s.sigla)),
    anos: inicios.length && fins.length ? { de: Math.min(...inicios), ate: Math.max(...fins) } : null,
    temLancamentos: (anos.data ?? []).length > 0,
  });
}

/** POST /api/sada/formulas — cadastra um desconto para um tributo, num ou em vários exercícios. */
export async function POST(req: NextRequest) {
  const a = await acesso();
  if (a.erro) return a.erro;
  if (!a.profile!.is_superadmin) {
    return NextResponse.json({ erro: "Só superadmin cadastra fórmulas." }, { status: 403 });
  }
  const corpo = await req.json().catch(() => null) as
    { cnpj?: string; sigla?: string; de?: number; ate?: number; percentual?: number; observacao?: string } | null;
  const cnpj = somenteDigitos(corpo?.cnpj ?? "");
  const sigla = String(corpo?.sigla ?? "").trim();
  const de = Number(corpo?.de), ate = Number(corpo?.ate ?? corpo?.de), percentual = Number(corpo?.percentual);
  if (cnpj.length !== 14) return NextResponse.json({ erro: "CNPJ inválido." }, { status: 400 });
  const problema = validarDesconto(sigla, de, ate, percentual);
  if (problema) return NextResponse.json({ erro: problema }, { status: 400 });

  const observacao = String(corpo?.observacao ?? "").trim().slice(0, 300) || null;
  const linhas = [];
  for (let ano = de; ano <= ate; ano++) {
    linhas.push({ cnpj_orgao: cnpj, sigla, exercicio: ano, percentual, observacao, criado_por: a.profile!.id });
  }
  const { data, error } = await getSupabaseAdmin().from("sada_formula_desconto")
    .upsert(linhas, { onConflict: "cnpj_orgao,sigla,exercicio,percentual", ignoreDuplicates: true })
    .select("id");
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });
  return NextResponse.json({ criados: data?.length ?? 0, pedidos: linhas.length });
}

/** DELETE /api/sada/formulas?id=… — remove um desconto cadastrado. */
export async function DELETE(req: NextRequest) {
  const a = await acesso();
  if (a.erro) return a.erro;
  if (!a.profile!.is_superadmin) {
    return NextResponse.json({ erro: "Só superadmin remove fórmulas." }, { status: 403 });
  }
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ erro: "Desconto inválido." }, { status: 400 });
  const { error } = await getSupabaseAdmin().from("sada_formula_desconto").delete().eq("id", id);
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
