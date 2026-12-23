import { NextRequest, NextResponse } from "next/server";
import { getProfileAtual } from "@/lib/supabase/route";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { somenteDigitos } from "@/lib/mascaras";
import { TIPOS_SADA, type TipoSada } from "@/lib/sada/import";
import { COLUNAS_DEPARA, paraPainel, type LinhaDePara } from "@/lib/sada/depara-banco";
import { planejarCopia, principalDe } from "@/lib/sada/depara-painel";

export const runtime = "nodejs";

/**
 * POST /api/sada/depara/copiar — leva o DE/PARA de um ente para outro que usa
 * o mesmo sistema: os mapas dos tipos pedidos e, se pedido, as traduções de
 * tributo e de situação.
 *
 * Só superadmin, como gravar um mapa. Sem `sobrescrever`, o que o destino já
 * tem não é tocado (ver planejarCopia).
 */
export async function POST(req: NextRequest) {
  const profile = await getProfileAtual();
  if (!profile) return NextResponse.json({ erro: "Sessão expirada." }, { status: 401 });
  if (!profile.is_superadmin) {
    return NextResponse.json({ erro: "Só superadmin pode copiar o DE/PARA." }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as {
    origem?: string;
    destino?: string;
    tipos?: string[];
    valores?: boolean;
    sobrescrever?: boolean;
  } | null;

  const origem = somenteDigitos(body?.origem ?? "");
  const destino = somenteDigitos(body?.destino ?? "");
  const tipos = (Array.isArray(body?.tipos) ? body!.tipos! : [])
    .filter((t): t is TipoSada => TIPOS_SADA.includes(t as TipoSada));
  const sobrescrever = body?.sobrescrever === true;

  if (origem.length !== 14 || destino.length !== 14) {
    return NextResponse.json({ erro: "Informe os dois CNPJs com 14 dígitos." }, { status: 400 });
  }
  if (origem === destino) {
    return NextResponse.json({ erro: "Origem e destino são o mesmo ente." }, { status: 400 });
  }
  if (tipos.length === 0 && body?.valores !== true) {
    return NextResponse.json({ erro: "Escolha ao menos um tipo de arquivo ou as traduções." }, { status: 400 });
  }

  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from("sada_depara")
    .select(COLUNAS_DEPARA)
    .in("cnpj_orgao", [origem, destino]);
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });

  const linhas = (data ?? []) as unknown as LinhaDePara[];
  const daOrigem = linhas.filter((l) => l.cnpj_orgao === origem);
  const plano = planejarCopia(
    daOrigem.map(paraPainel),
    linhas.filter((l) => l.cnpj_orgao === destino).map(paraPainel),
    tipos,
    sobrescrever,
  );

  const tiposCopiados = Array.from(new Set(plano.copiar.map((m) => m.tipo)));
  if (plano.copiar.length > 0) {
    // Sobrescrevendo, o tipo passa a ter SÓ os mapas da origem: os do destino
    // saem antes, para não sobrar alternativo que ninguém escolheu.
    if (sobrescrever) {
      const del = await sb.from("sada_depara").delete().eq("cnpj_orgao", destino).in("tipo", tiposCopiados);
      if (del.error) return NextResponse.json({ erro: del.error.message }, { status: 500 });
    }

    const agora = new Date().toISOString();
    const novos = plano.copiar.map((m) => {
      const o = daOrigem.find((l) => l.tipo === m.tipo && l.nome === m.nome)!;
      return {
        cnpj_orgao: destino,
        tipo: o.tipo,
        nome: o.nome,
        abas_modo: o.abas_modo,
        abas: o.abas,
        mapa: o.mapa,
        campos_opcionais: o.campos_opcionais ?? [],
        observacao: [o.observacao, `Copiado do ente ${origem}.`].filter(Boolean).join(" "),
        criado_por: profile.id,
        updated_at: agora,
      };
    });
    const ins = await sb.from("sada_depara").insert(novos);
    if (ins.error) return NextResponse.json({ erro: ins.error.message }, { status: 500 });

    // O principal do destino é o mesmo da origem, e não o que o banco
    // escolheria sozinho entre mapas gravados no mesmo instante.
    for (const tipo of tiposCopiados) {
      const p = principalDe(daOrigem.filter((l) => l.tipo === tipo).map(paraPainel));
      if (!p) continue;
      const r = await sb.rpc("sada_depara_definir_principal", { p_cnpj: destino, p_tipo: tipo, p_nome: p.nome });
      if (r.error) return NextResponse.json({ erro: r.error.message }, { status: 500 });
    }
  }

  let pares = 0;
  if (body?.valores === true) {
    const lidos = await sb
      .from("sada_depara_valor")
      .select("campo, valor_origem, valor_canonico")
      .eq("cnpj_orgao", origem);
    if (lidos.error) return NextResponse.json({ erro: lidos.error.message }, { status: 500 });
    const registros = (lidos.data ?? []).map((p) => ({ ...p, cnpj_orgao: destino }));
    if (registros.length > 0) {
      // Sem sobrescrever, a tradução que o destino já tem para o mesmo valor
      // fica como está.
      const up = await sb
        .from("sada_depara_valor")
        .upsert(registros, { onConflict: "cnpj_orgao,campo,valor_origem", ignoreDuplicates: !sobrescrever })
        .select("id");
      if (up.error) return NextResponse.json({ erro: up.error.message }, { status: 500 });
      pares = (up.data ?? []).length;
    }
  }

  return NextResponse.json({
    ok: true,
    mapas: plano.copiar.map((m) => ({ tipo: m.tipo, nome: m.nome })),
    pulados: plano.pulados,
    pares,
  });
}
