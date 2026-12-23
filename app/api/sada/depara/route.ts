import { NextRequest, NextResponse } from "next/server";
import { getProfileAtual } from "@/lib/supabase/route";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { TIPOS_SADA, TipoSada } from "@/lib/sada/import";
import {
  AbaEscolhida,
  AbasModo,
  camposDoTipo,
  Mapa,
  MAPA_PADRAO,
  podeDispensar,
  validarMapa,
} from "@/lib/sada/depara";
import { somenteDigitos } from "@/lib/mascaras";
import { COLUNAS_DEPARA, escolherMapa, paraPainel, type LinhaDePara } from "@/lib/sada/depara-banco";
import { montarPainel, type VinculoDoPainel } from "@/lib/sada/depara-painel";

export const runtime = "nodejs";

/** Nome do mapa quando o ente tem só um. Mantém compatível o cadastro antigo,
 *  criado quando `sada_depara` era única por (cnpj_orgao, tipo).
 *  Não exportado: route.ts do Next.js só aceita exportar os handlers e a config. */
const NOME_PADRAO = "Padrão";

const MODOS: AbasModo[] = ["ano_no_nome", "abas_escolhidas", "ano_na_coluna"];

/**
 * DE/PARA de colunas por ente + tipo de planilha.
 *
 * Leitura liberada a quem já usa o SADA (a tela de importação precisa carregar
 * o mapa). Escrita do MAPA é só de superadmin: um mapa errado traduz a planilha
 * inteira para as colunas erradas e o estrago passa despercebido, porque os
 * dados entram sem erro de banco.
 *
 * A dispensa de campo obrigatório (PATCH) é o único ponto aberto também a
 * admin: ela não muda para onde os dados vão, só admite que aquele ente não
 * manda determinada coluna.
 */

function semAcesso(profile: { is_superadmin?: boolean; pode_ver_sada?: boolean } | null) {
  if (!profile) return NextResponse.json({ erro: "Sessão expirada." }, { status: 401 });
  if (!profile.is_superadmin && !profile.pode_ver_sada) {
    return NextResponse.json({ erro: "Sem acesso ao SADA." }, { status: 403 });
  }
  return null;
}

const COLUNAS = COLUNAS_DEPARA;

/**
 * GET /api/sada/depara?painel=1 — para cada ente, o estado do DE/PARA de cada
 * um dos quatro arquivos obrigatórios, e a lista de clientes para escolher o
 * ente sem digitar CNPJ.
 */
async function painel(ehSuper: boolean) {
  const sb = getSupabaseAdmin();
  const [mapas, vinculos, orgaos, importados] = await Promise.all([
    sb.from("sada_depara").select(COLUNAS),
    sb.from("sada_ente_cnpj").select("cnpj_orgao, orgao_id, apelido"),
    sb.from("gp_orgaos").select("id, razao_social, cidade, uf").order("razao_social"),
    // CNPJ que já tem planilha e ainda não é de cliente nenhum.
    sb.from("sada_entes_pendentes").select("cnpj_orgao"),
  ]);
  const err = [mapas, vinculos, orgaos, importados].find((r) => r.error);
  if (err?.error) return NextResponse.json({ erro: err.error.message }, { status: 500 });

  const nomeOrgao = new Map((orgaos.data ?? []).map((o) => [String(o.id), String(o.razao_social)]));
  const vinc: VinculoDoPainel[] = (vinculos.data ?? [])
    .filter((v) => nomeOrgao.has(String(v.orgao_id)))
    .map((v) => ({
      cnpj: String(v.cnpj_orgao),
      clienteId: String(v.orgao_id),
      cliente: nomeOrgao.get(String(v.orgao_id))!,
      apelido: (v.apelido as string) || null,
    }));

  return NextResponse.json({
    entes: montarPainel(
      ((mapas.data ?? []) as unknown as LinhaDePara[]).map(paraPainel),
      vinc,
      (importados.data ?? []).map((p) => String(p.cnpj_orgao)),
    ),
    // TODOS os clientes, e não só os que já têm CNPJ no SADA: o DE/PARA é a
    // primeira coisa que se cadastra para um cliente novo.
    clientes: (orgaos.data ?? []).map((o) => ({
      id: String(o.id),
      nome: String(o.razao_social),
      local: [o.cidade, o.uf].filter(Boolean).join("/"),
      cnpjs: vinc.filter((v) => v.clienteId === String(o.id)).map((v) => ({ cnpj: v.cnpj, apelido: v.apelido })),
    })),
    podeEditar: ehSuper,
  });
}

/** GET /api/sada/depara?listar=1 — todos os mapas cadastrados, para a tela de
 *  manutenção. Traz quem salvou e quando, e o nome do ente quando o CNPJ já
 *  está vinculado a um cliente. */
async function listarMapas() {
  const sb = getSupabaseAdmin();
  const { data: mapas, error } = await sb
    .from("sada_depara")
    .select(COLUNAS)
    .order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });

  const lista = mapas ?? [];
  // Junções em memória: são três tabelas pequenas, e o join explícito não
  // depende de o relacionamento estar exposto no PostgREST.
  const [vinculos, orgaos, perfis] = await Promise.all([
    sb.from("sada_ente_cnpj").select("cnpj_orgao, orgao_id, apelido"),
    sb.from("gp_orgaos").select("id, razao_social"),
    sb.from("gp_profiles").select("id, nome_completo, email"),
  ]);

  const nomeOrgao = new Map((orgaos.data ?? []).map((o) => [String(o.id), String(o.razao_social)]));
  const porCnpj = new Map<string, string>();
  for (const v of vinculos.data ?? []) {
    const rotulo = (v.apelido as string) || nomeOrgao.get(String(v.orgao_id)) || "";
    if (rotulo) porCnpj.set(String(v.cnpj_orgao), rotulo);
  }
  const porPerfil = new Map(
    (perfis.data ?? []).map((p) => [String(p.id), String(p.nome_completo || p.email || "")]),
  );

  return NextResponse.json({
    mapas: lista.map((d) => ({
      cnpjOrgao: String(d.cnpj_orgao),
      ente: porCnpj.get(String(d.cnpj_orgao)) ?? null,
      tipo: String(d.tipo),
      nome: String(d.nome),
      principal: (d as unknown as LinhaDePara).principal === true,
      abasModo: String(d.abas_modo),
      abas: (d.abas as AbaEscolhida[] | null) ?? null,
      camposOpcionais: (d.campos_opcionais as string[] | null) ?? [],
      // Quantos campos de destino o mapa preenche — dá uma ideia do tamanho
      // sem precisar abrir.
      campos: Object.keys((d.mapa as Mapa) ?? {}).length,
      // O mapa inteiro vai junto: a tela mostra campo por campo ali mesmo,
      // sem uma segunda ida ao servidor. São poucos mapas e cada um tem
      // algumas dezenas de campos — cabe na listagem.
      mapa: (d.mapa as Mapa) ?? {},
      observacao: (d.observacao as string) ?? null,
      atualizadoEm: String(d.updated_at),
      porQuem: porPerfil.get(String(d.criado_por)) ?? null,
    })),
  });
}

/** GET /api/sada/depara?cnpj=...&tipo=...
 *  `padrao: true` significa que não há cadastro e o importador vai usar o
 *  layout posicional histórico — a tela mostra isso explicitamente. */
export async function GET(req: NextRequest) {
  const profile = await getProfileAtual();
  const barrado = semAcesso(profile);
  if (barrado) return barrado;

  const { searchParams } = new URL(req.url);
  if (searchParams.get("listar")) return listarMapas();
  if (searchParams.get("painel")) return painel(profile!.is_superadmin === true);

  // Chave canônica: só dígitos. Antes era `.trim()`, e o mesmo ente digitado
  // "12.345.678/0001-90" numa tela e "12345678000190" na outra virava dois
  // cadastros: o importador não achava o mapa, caía no MAPA_PADRAO e traduzia
  // a planilha por posição sem nenhum erro visível.
  const cnpj = somenteDigitos(searchParams.get("cnpj") ?? "");
  const tipo = searchParams.get("tipo") ?? "";
  const nome = (searchParams.get("nome") ?? "").trim();
  if (!cnpj || !TIPOS_SADA.includes(tipo as TipoSada)) {
    return NextResponse.json({ erro: "Informe cnpj e um tipo válido." }, { status: 400 });
  }

  const sb = getSupabaseAdmin();
  // Pode haver mais de um mapa por ente+tipo (ex.: o ente trocou de sistema no
  // meio do ano). `nomes` alimenta o seletor da tela de importação.
  const { data: lista, error } = await sb
    .from("sada_depara")
    .select(COLUNAS)
    .eq("cnpj_orgao", cnpj)
    .eq("tipo", tipo)
    .order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });

  const nomes = (lista ?? []).map((d) => String(d.nome));
  // Sem `nome` na query devolve o PRINCIPAL — o mesmo que a importação usa.
  const linhas = (lista ?? []) as unknown as LinhaDePara[];
  const data = escolherMapa(linhas, nome || null);
  const principal = escolherMapa(linhas, null)?.nome ?? null;

  if (!data) {
    return NextResponse.json({
      padrao: true,
      nomes,
      principal,
      depara: {
        cnpj_orgao: cnpj,
        tipo,
        nome: NOME_PADRAO,
        abas_modo: "ano_no_nome",
        abas: null,
        mapa: MAPA_PADRAO[tipo as TipoSada],
        campos_opcionais: [],
        observacao: null,
      },
    });
  }
  return NextResponse.json({ padrao: false, nomes, principal, depara: data });
}

/** PUT /api/sada/depara — cria ou substitui o mapa do ente+tipo. */
export async function PUT(req: NextRequest) {
  const profile = await getProfileAtual();
  const barrado = semAcesso(profile);
  if (barrado) return barrado;
  if (!profile!.is_superadmin) {
    return NextResponse.json(
      { erro: "Só superadmin pode alterar o DE/PARA." },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => null)) as {
    cnpj?: string;
    tipo?: string;
    nome?: string;
    /** Nome que o mapa tinha antes, quando a edição renomeou. */
    nomeAnterior?: string | null;
    mapa?: Mapa;
    abasModo?: string;
    abas?: AbaEscolhida[] | null;
    /** Só vale na criação do mapa; ver o comentário onde é lido. */
    camposOpcionais?: string[];
    observacao?: string | null;
  } | null;

  const cnpj = somenteDigitos(body?.cnpj ?? "");
  const tipo = body?.tipo ?? "";
  const nome = (body?.nome ?? "").trim() || NOME_PADRAO;
  const nomeAnterior = (body?.nomeAnterior ?? "").trim();
  const mapa = body?.mapa;
  const abasModo = (body?.abasModo ?? "ano_no_nome") as AbasModo;

  if (!cnpj || !TIPOS_SADA.includes(tipo as TipoSada)) {
    return NextResponse.json({ erro: "Informe cnpj e um tipo válido." }, { status: 400 });
  }
  if (!mapa || typeof mapa !== "object" || Array.isArray(mapa)) {
    return NextResponse.json({ erro: "Mapa inválido." }, { status: 400 });
  }
  if (!MODOS.includes(abasModo)) {
    return NextResponse.json({ erro: "Modo de abas inválido." }, { status: 400 });
  }

  const sb = getSupabaseAdmin();
  // A dispensa de obrigatoriedade é mexida só pelo PATCH: aqui ela é lida para
  // não ser perdida ao salvar o mapa, e para a validação respeitá-la. Numa
  // renomeação ela vem da linha ANTIGA — a nova ainda não existe.
  const chaveLeitura = nomeAnterior || nome;
  const { data: atual } = await sb
    .from("sada_depara")
    .select("campos_opcionais")
    .eq("cnpj_orgao", cnpj)
    .eq("tipo", tipo)
    .eq("nome", chaveLeitura)
    .maybeSingle();
  let opcionais = (atual?.campos_opcionais as string[] | null) ?? [];

  // MAPA NOVO pode nascer com dispensa. Sem isto havia um beco sem saída:
  // planilha sem uma coluna obrigatória não deixava salvar o mapa, e a
  // dispensa só podia ser marcada em mapa já salvo. Em mapa existente a
  // dispensa continua sendo só do PATCH — o que vier aqui é ignorado.
  if (!atual && Array.isArray(body.camposOpcionais)) {
    const pedidos = Array.from(new Set(body.camposOpcionais.map((c) => String(c))));
    const obrigatorios = new Set(
      camposDoTipo(tipo as TipoSada, abasModo as AbasModo).filter((c) => c.obrigatorio).map((c) => c.campo),
    );
    const invalido = pedidos.find((c) => !obrigatorios.has(c) || !podeDispensar(c));
    if (invalido) {
      return NextResponse.json({ erro: `"${invalido}" não pode ser dispensado.` }, { status: 400 });
    }
    opcionais = pedidos;
  }

  // Revalida no servidor: a tela já valida, mas o PUT é uma superfície pública.
  const v = validarMapa(tipo as TipoSada, mapa, { abasModo, opcionais });
  if (!v.ok) {
    return NextResponse.json({ erro: v.erros.join(" ") }, { status: 400 });
  }

  let abas: AbaEscolhida[] | null = null;
  if (abasModo === "abas_escolhidas") {
    const lista = Array.isArray(body?.abas) ? body!.abas! : [];
    if (lista.length === 0) {
      return NextResponse.json(
        { erro: "Escolha ao menos uma aba e informe o ano de cada uma." },
        { status: 400 },
      );
    }
    for (const a of lista) {
      if (!a?.nome || !Number.isInteger(a?.ano) || a.ano < 1900 || a.ano > 2200) {
        return NextResponse.json(
          { erro: `Aba "${a?.nome ?? "?"}" está sem ano válido.` },
          { status: 400 },
        );
      }
    }
    abas = lista.map((a) => ({ nome: String(a.nome), ano: a.ano }));
  } else if (abasModo === "ano_na_coluna") {
    // Lista opcional: sem ela entram todas as abas do arquivo. O ano não vem
    // daqui, vem da coluna mapeada, então fica zerado.
    const lista = Array.isArray(body?.abas) ? body!.abas! : [];
    abas = lista.length > 0 ? lista.map((a) => ({ nome: String(a.nome), ano: 0 })) : null;
  }

  const { error } = await sb.from("sada_depara").upsert(
    {
      cnpj_orgao: cnpj,
      tipo,
      nome,
      abas_modo: abasModo,
      abas,
      mapa,
      // Explícito porque a renomeação cria linha nova: sem isso a dispensa
      // ficaria na linha antiga, que é apagada logo abaixo.
      campos_opcionais: opcionais,
      observacao: body?.observacao ?? null,
      criado_por: profile!.id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "cnpj_orgao,tipo,nome" },
  );
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });

  // Renomear é gravar com o nome novo e apagar o antigo — a chave do mapa é
  // (ente, tipo, nome), então não há UPDATE de nome sem virar outro registro.
  // Só depois do upsert dar certo: se falhasse antes, o mapa desapareceria.
  let renomeado = false;
  if (nomeAnterior && nomeAnterior !== nome) {
    const del = await sb
      .from("sada_depara")
      .delete()
      .eq("cnpj_orgao", cnpj)
      .eq("tipo", tipo)
      .eq("nome", nomeAnterior)
      .select("nome");
    renomeado = !del.error && (del.data ?? []).length > 0;
  }

  return NextResponse.json({
    ok: true,
    avisos: v.avisos,
    camposOpcionais: opcionais,
    renomeadoDe: renomeado ? nomeAnterior : null,
  });
}

/**
 * PATCH /api/sada/depara — dispensa (ou volta a exigir) campos obrigatórios
 * de um mapa já cadastrado.
 *
 * Aberto a admin além de superadmin: não muda para onde os dados vão, só
 * admite que aquele ente não manda determinada coluna. Continua sendo por
 * mapa — não existe dispensa global, senão a trava sumiria para todos os
 * clientes de uma vez.
 */
export async function PATCH(req: NextRequest) {
  const profile = await getProfileAtual();
  const barrado = semAcesso(profile);
  if (barrado) return barrado;
  if (!profile!.is_superadmin && profile!.perfil !== "admin") {
    return NextResponse.json(
      { erro: "Só admin ou superadmin pode dispensar campo obrigatório." },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => null)) as {
    cnpj?: string;
    tipo?: string;
    nome?: string;
    camposOpcionais?: string[];
    /** `true` = este passa a ser o mapa que a importação usa por padrão. */
    principal?: boolean;
  } | null;

  const cnpj = somenteDigitos(body?.cnpj ?? "");
  const tipo = body?.tipo ?? "";
  const nome = (body?.nome ?? "").trim() || NOME_PADRAO;
  if (!cnpj || !TIPOS_SADA.includes(tipo as TipoSada)) {
    return NextResponse.json({ erro: "Informe cnpj e um tipo válido." }, { status: 400 });
  }

  // Trocar o principal muda com que mapa os próximos arquivos são lidos: é
  // de superadmin, como alterar o mapa.
  if (body?.principal === true) {
    if (!profile!.is_superadmin) {
      return NextResponse.json({ erro: "Só superadmin pode trocar o mapa principal." }, { status: 403 });
    }
    const r = await getSupabaseAdmin().rpc("sada_depara_definir_principal", {
      p_cnpj: cnpj, p_tipo: tipo, p_nome: nome,
    });
    if (r.error) return NextResponse.json({ erro: r.error.message }, { status: 500 });
    if (r.data !== true) return NextResponse.json({ erro: "Mapa não encontrado." }, { status: 404 });
    return NextResponse.json({ ok: true, principal: nome });
  }

  const pedidos = Array.isArray(body?.camposOpcionais) ? body!.camposOpcionais! : [];
  // Só campos que existem no tipo, que são de fato obrigatórios e que podem
  // ser dispensados. `ano` fica de fora: sem ele a linha não tem como entrar.
  const obrigatorios = new Map(
    camposDoTipo(tipo as TipoSada, "ano_na_coluna")
      .filter((c) => c.obrigatorio)
      .map((c) => [c.campo, c]),
  );
  for (const campo of pedidos) {
    if (!obrigatorios.has(campo)) {
      return NextResponse.json(
        { erro: `"${campo}" não é um campo obrigatório deste tipo de planilha.` },
        { status: 400 },
      );
    }
    if (!podeDispensar(campo)) {
      return NextResponse.json(
        { erro: `"${obrigatorios.get(campo)!.rotulo}" não pode ser dispensado.` },
        { status: 400 },
      );
    }
  }

  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from("sada_depara")
    .update({ campos_opcionais: Array.from(new Set(pedidos)), updated_at: new Date().toISOString() })
    .eq("cnpj_orgao", cnpj)
    .eq("tipo", tipo)
    .eq("nome", nome)
    .select("campos_opcionais")
    .maybeSingle();
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });
  if (!data) {
    return NextResponse.json(
      { erro: "Salve o mapa primeiro: a dispensa fica gravada nele." },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true, camposOpcionais: data.campos_opcionais ?? [] });
}

/**
 * DELETE /api/sada/depara?cnpj=...&tipo=...&nome=... — apaga um mapa.
 *
 * Só superadmin, pelo mesmo motivo do PUT: sem mapa cadastrado o importador
 * volta ao layout posicional histórico (MAPA_PADRAO) e passa a traduzir a
 * planilha por posição — sem erro de banco, sem erro na tela. A resposta diz
 * quantos mapas sobraram para o ente+tipo justamente para a tela poder avisar
 * quando esse for o caso.
 *
 * As importações já feitas não são afetadas: o mapa é usado na leitura do
 * arquivo, e os dados já estão gravados nas tabelas sada_*.
 */
export async function DELETE(req: NextRequest) {
  const profile = await getProfileAtual();
  const barrado = semAcesso(profile);
  if (barrado) return barrado;
  if (!profile!.is_superadmin) {
    return NextResponse.json({ erro: "Só superadmin pode excluir o DE/PARA." }, { status: 403 });
  }

  const sp = new URL(req.url).searchParams;
  const cnpj = somenteDigitos(sp.get("cnpj") ?? "");
  const tipo = sp.get("tipo") ?? "";
  const nome = (sp.get("nome") ?? "").trim() || NOME_PADRAO;
  if (!cnpj || !TIPOS_SADA.includes(tipo as TipoSada)) {
    return NextResponse.json({ erro: "Informe cnpj e um tipo válido." }, { status: 400 });
  }

  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from("sada_depara")
    .delete()
    .eq("cnpj_orgao", cnpj)
    .eq("tipo", tipo)
    .eq("nome", nome)
    .select("nome")
    .maybeSingle();
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ erro: "Mapa não encontrado." }, { status: 404 });

  const { count } = await sb
    .from("sada_depara")
    .select("nome", { count: "exact", head: true })
    .eq("cnpj_orgao", cnpj)
    .eq("tipo", tipo);

  return NextResponse.json({ ok: true, restantes: count ?? 0 });
}
