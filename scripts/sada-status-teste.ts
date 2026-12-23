/**
 * Confere o status das quatro planilhas por cliente e a planilha de devolução.
 *
 * Rodar:  npx tsx scripts/sada-status-teste.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { ARQUIVOS_OBRIGATORIOS, type ArquivoDoEnte } from "../lib/sada/arquivos";
import { ABA_RESUMO, montarPlanilhaDeFaltantes } from "../lib/sada/status-planilha";
import { opcoesDeConexao, semTls } from "../lib/sada/banco";
import { camposDoTipo } from "../lib/sada/depara";
import { TIPOS_SADA, type TipoSada } from "../lib/sada/import";
import {
  CAMPOS_FALTANTES, VIEW_OBRIGATORIOS, colunasDaPlanilha, dataLegivel, descreverFaltas,
  enviadaLegivel, linhaDaPlanilha, montarStatus, pctCompletas, LIMITE_LINHAS_POR_ABA,
  type FaltantesDoEnte,
} from "../lib/sada/status";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  if (!Object.is(obtido, esperado)) {
    falhas++;
    console.error(`FALHOU  ${nome}: obtido ${JSON.stringify(obtido)}, esperado ${JSON.stringify(esperado)}`);
  }
}

// ---------------------------------------------------------------------
// 1. A lista de "faltantes" é a dos obrigatórios do DE/PARA
//
// Se alguém tornar um campo obrigatório no catálogo e esquecer daqui, o
// arquivo passa a ser cobrado na importação e não aparece na devolução.
// A sigla entra: é obrigatória e, em branco, é dado faltante como os outros.
// ---------------------------------------------------------------------
for (const tipo of TIPOS_SADA) {
  const doCatalogo = camposDoTipo(tipo).filter((c) => c.obrigatorio).map((c) => c.campo).sort().join(",");
  const daqui = CAMPOS_FALTANTES[tipo].flatMap((c) => c.colunas).sort().join(",");
  conferir(`${tipo}: faltantes = obrigatórios do DE/PARA`, daqui, doCatalogo);
}

// ---------------------------------------------------------------------
// 2. O SQL conta os mesmos campos que o código lê
// ---------------------------------------------------------------------
const sql = readFileSync(join(__dirname, "..", "supabase", "sada-status-planilhas.sql"), "utf8");
for (const tipo of TIPOS_SADA) {
  const view = VIEW_OBRIGATORIOS[tipo];
  // Definição da view: do "create ... <view> as" até o próximo ";".
  const defView = new RegExp(`create or replace view public\\.${view} as([\\s\\S]*?);`).exec(sql)?.[1] ?? "";
  conferir(`${tipo}: a view existe no SQL`, defView.length > 0, true);
  for (const { campo } of CAMPOS_FALTANTES[tipo]) {
    conferir(`${tipo}: a view devolve falta_${campo}`, defView.includes(`f.falta_${campo}`), true);
  }
  conferir(`${tipo}: a view devolve tem_falta`, defView.includes("as tem_falta"), true);

  // Trecho da materializada deste arquivo: as chaves do jsonb.
  const trecho = new RegExp(`'${tipo}'[\\s\\S]*?from public\\.${view}\\b`).exec(sql)?.[0] ?? "";
  const chaves = [...trecho.matchAll(/'([a-z_]+)',\s+count\(\*\) filter/g)].map((m) => m[1]).sort().join(",");
  conferir(`${tipo}: chaves do resumo no SQL`, chaves,
    CAMPOS_FALTANTES[tipo].map((c) => c.campo).sort().join(","));
}
// A função de refresh tem de incluir a materializada nova, senão o status
// fica parado no que havia quando o arquivo foi aplicado.
conferir("refresh inclui sada_mv_faltantes",
  /refresh materialized view concurrently public\.sada_mv_faltantes;/.test(sql), true);

// ---------------------------------------------------------------------
// 3. Percentual: só é 100% o que é 100%
// ---------------------------------------------------------------------
conferir("sem linha não tem percentual", pctCompletas(0, 0), null);
conferir("tudo completo", pctCompletas(1000, 0), 100);
conferir("metade", pctCompletas(1000, 500), 50);
conferir("uma em um milhão NÃO arredonda para 100", pctCompletas(1_000_000, 1), 99.9);
conferir("tudo faltando", pctCompletas(10, 10), 0);
conferir("uma casa, para baixo", pctCompletas(3, 1), 66.6);

// ---------------------------------------------------------------------
// 4. Montagem por cliente
// ---------------------------------------------------------------------
const arq = (cnpj: string, tipo: TipoSada, linhas: number, anos: [number, number] = [2015, 2024]): ArquivoDoEnte => ({
  cnpjOrgao: cnpj, tipo, importado: linhas > 0, linhas,
  anoInicio: linhas > 0 ? anos[0] : null, anoFim: linhas > 0 ? anos[1] : null,
  ultimaImportacao: linhas > 0 ? "2026-12-23T10:00:00Z" : null,
});
const falt = (cnpj: string, tipo: TipoSada, base: number, comFalta: number, campos: Record<string, number> = {}): FaltantesDoEnte =>
  ({ cnpjOrgao: cnpj, tipo, base, comFalta, campos });
const quatro = (cnpj: string, linhas: number) => ARQUIVOS_OBRIGATORIOS.map((a) => arq(cnpj, a.tipo, linhas));
const quatroLimpos = (cnpj: string, linhas: number) => ARQUIVOS_OBRIGATORIOS.map((a) => falt(cnpj, a.tipo, linhas, 0));

// Cliente A: um CNPJ, tudo enviado e completo.
// Cliente B: um CNPJ, estoque com faltas, recebimentos de DA não enviado.
// Cliente C: dois CNPJs, um mandou tudo e o outro nada.
// Cliente D: sem CNPJ vinculado — fica de fora.
// CNPJ 9: tem planilha e não é de ninguém.
const status = montarStatus(
  [
    { id: "b", nome: "Prefeitura B", cnpjs: ["2"] },
    { id: "a", nome: "Prefeitura A", cnpjs: ["1"] },
    { id: "c", nome: "Prefeitura C", cnpjs: ["31", "30"] },
    { id: "d", nome: "Prefeitura D", cnpjs: [] },
  ],
  [
    ...quatro("1", 1000),
    arq("2", "lancamentos", 500), arq("2", "recebimentos", 400),
    arq("2", "divida_ativa", 200, [2010, 2020]), arq("2", "recebimentos_da", 0),
    ...quatro("30", 100), ...quatro("31", 0),
    arq("9", "divida_ativa", 50),
  ],
  [
    ...quatroLimpos("1", 1000),
    falt("2", "lancamentos", 500, 0), falt("2", "recebimentos", 400, 0),
    falt("2", "divida_ativa", 200, 30, { cnpj_cpf: 25, lancamento: 10, valor: 0 }),
    ...quatroLimpos("30", 100),
    falt("9", "divida_ativa", 50, 50, { lancamento: 50 }),
  ],
);

conferir("ordem: clientes por nome, depois os sem vínculo",
  status.map((c) => c.nome).join(" | "),
  "Prefeitura A | Prefeitura B | Prefeitura C | CNPJ 9 (sem cliente vinculado)");

const [a, b, c, solto] = status;
conferir("A: completo", a.completo, true);
conferir("A: nada a devolver", a.linhasComFalta, 0);
conferir("A: as quatro ok", a.planilhas.map((p) => p.estado).join(","), "ok,ok,ok,ok");

const bDa = b.planilhas.find((p) => p.tipo === "divida_ativa")!;
conferir("B: não é completo", b.completo, false);
conferir("B: estoque com faltas", bDa.estado, "com_faltas");
conferir("B: 85% completas", bDa.pctCompletas, 85);
conferir("B: campos só os que faltam, do pior para o melhor",
  bDa.campos.map((x) => `${x.rotulo}=${x.qtd}`).join(","), "CPF/CNPJ=25,Data de lançamento=10");
conferir("B: período do estoque", `${bDa.anoInicio}-${bDa.anoFim}`, "2010-2020");
const bRd = b.planilhas.find((p) => p.tipo === "recebimentos_da")!;
conferir("B: recebimentos de DA não enviado", bRd.estado, "nao_enviado");
// Arquivo não enviado não é "0% completo": é sem medida.
conferir("B: não enviado não tem percentual", bRd.pctCompletas, null);
conferir("B: linhas a devolver", b.linhasComFalta, 30);
conferir("B: enviada? legível", `${enviadaLegivel(bDa)}/${enviadaLegivel(bRd)}`, "Sim/Não");

const cDa = c.planilhas.find((p) => p.tipo === "divida_ativa")!;
conferir("C: parcial", cDa.estado, "parcial");
conferir("C: quem falta", cDa.cnpjsSem.join(","), "31");
conferir("C: parcial legível", enviadaLegivel(cDa), "Parcial (1 de 2 CNPJs)");
conferir("C: parcial não é completo", c.completo, false);
conferir("C: CNPJs em ordem", c.cnpjs.join(","), "30,31");

conferir("sem vínculo: id nulo", solto.id, null);
conferir("sem vínculo: três não enviadas",
  solto.planilhas.filter((p) => p.estado === "nao_enviado").length, 3);
conferir("sem vínculo: 0% completas", solto.planilhas.find((p) => p.tipo === "divida_ativa")!.pctCompletas, 0);

// Dado de um cliente não vaza para o outro.
conferir("A não soma linhas de B",
  a.planilhas.find((p) => p.tipo === "divida_ativa")!.linhas, 1000);

conferir("sem nada", montarStatus([], [], []).length, 0);

// ---------------------------------------------------------------------
// 5. Planilha de devolução
// ---------------------------------------------------------------------
conferir("data completa", dataLegivel(5, 3, 2019), "05/03/2019");
conferir("só mês e ano", dataLegivel(null, 3, 2019), "03/2019");
// Pedaço solto aparece: mostra ao ente QUE parte da data faltou.
conferir("só o ano", dataLegivel(null, null, 2019), "ano 2019");
conferir("só o mês", dataLegivel(null, 7, null), "mês 07");
conferir("nada", dataLegivel(null, null, null), "");

const linhaDa = {
  cnpj_orgao: "2", ano: 2020, sequencia: "123", sigla: "IPTU", inscricao: "I-1", cnpj_cpf: null,
  fase: "EM ABERTO", dia_venc: 10, mes_venc: 3, ano_venc: 2019,
  dia_lancto: null, mes_lancto: null, ano_lancto: 2019, valor: "150.50", total: null,
  falta_cnpj_cpf: true, falta_sigla: false, falta_situacao: false, falta_vencimento: false,
  falta_lancamento: true, falta_valor: false, tem_falta: true,
};
conferir("o que falta, na ordem dos campos", descreverFaltas("divida_ativa", linhaDa),
  "CPF/CNPJ; Data de lançamento");
conferir("linha da dívida ativa", JSON.stringify(linhaDaPlanilha("divida_ativa", linhaDa)),
  JSON.stringify(["2", 2020, 123, "IPTU", "I-1", "", "EM ABERTO", "10/03/2019", "ano 2019", 150.5,
    "CPF/CNPJ; Data de lançamento"]));
// Sequência grande demais para número vai como texto, sem perder dígito.
conferir("sequência enorme não perde dígito",
  linhaDaPlanilha("divida_ativa", { ...linhaDa, sequencia: "90071992547409931" })[2], "90071992547409931");

// Cada linha tem exatamente uma célula por coluna, em todos os arquivos.
for (const tipo of TIPOS_SADA) {
  conferir(`${tipo}: células = colunas`,
    linhaDaPlanilha(tipo, {}).length, colunasDaPlanilha(tipo).length);
  conferir(`${tipo}: última coluna é o que falta`,
    colunasDaPlanilha(tipo).at(-1)!.titulo, "O que falta");
  // Nome de aba do Excel: no máximo 31 caracteres e sem \ / ? * [ ] :
  const rotulo = ARQUIVOS_OBRIGATORIOS.find((x) => x.tipo === tipo)!.rotulo;
  conferir(`${tipo}: rótulo serve de nome de aba`, rotulo.length <= 31 && !/[\\/?*[\]:]/.test(rotulo), true);
}

// ---------------------------------------------------------------------
// 6. Conexão direta: TLS decidido pela URL
// ---------------------------------------------------------------------
conferir("sem parâmetro: TLS", semTls("postgres://u:s@host:5432/db"), false);
conferir("sslmode=disable: sem TLS", semTls("postgres://u:s@db:5432/postgres?sslmode=disable"), true);
conferir("sslmode=require: TLS", semTls("postgres://u:s@host/db?sslmode=require"), false);
conferir("entre outros parâmetros", semTls("postgres://u:s@db/x?a=1&sslmode=disable&b=2"), true);
// Senha contendo o texto não desliga o TLS: só vale o parâmetro.
conferir("texto na senha não conta", semTls("postgres://u:sslmode=disable@host/db"), false);
conferir("opções: sem TLS vira false",
  opcoesDeConexao("postgres://u:s@db/x?sslmode=disable", "t").ssl, false);
conferir("opções: padrão é TLS sem validar a CA",
  JSON.stringify(opcoesDeConexao("postgres://u:s@host/x", "t").ssl), JSON.stringify({ rejectUnauthorized: false }));

// ---------------------------------------------------------------------
// 7. A planilha inteira, gravada e lida de volta
// ---------------------------------------------------------------------
async function planilha() {
  const pedidos: string[] = [];
  const wb = await montarPlanilhaDeFaltantes(b, async (tipo, limite) => {
    pedidos.push(`${tipo}:${limite}`);
    return tipo === "divida_ativa" ? [linhaDa, { ...linhaDa, sequencia: "124" }] : [];
  }, new Date("2026-12-23T12:00:00Z"));

  // Grava e relê: confere o arquivo que o ente vai abrir, não o objeto em memória.
  const lido = new ExcelJS.Workbook();
  await lido.xlsx.load(await wb.xlsx.writeBuffer() as ArrayBuffer);

  conferir("abas: resumo + as quatro, na ordem",
    lido.worksheets.map((w) => w.name).join(" | "),
    [ABA_RESUMO, ...ARQUIVOS_OBRIGATORIOS.map((x) => x.rotulo)].join(" | "));
  // Arquivo não enviado não é consultado: não há o que ler.
  conferir("não consulta o arquivo não enviado",
    pedidos.join(","), `lancamentos:${LIMITE_LINHAS_POR_ABA + 1},recebimentos:${LIMITE_LINHAS_POR_ABA + 1},divida_ativa:${LIMITE_LINHAS_POR_ABA + 1}`);

  const da = lido.getWorksheet("Estoque de dívida ativa")!;
  conferir("estoque: cabeçalho + 2 linhas", da.rowCount, 3);
  conferir("estoque: cabeçalho", da.getRow(1).getCell(1).value, "CNPJ do ente");
  conferir("estoque: o que falta na última coluna",
    da.getRow(2).getCell(colunasDaPlanilha("divida_ativa").length).value, "CPF/CNPJ; Data de lançamento");
  conferir("estoque: valor é número", da.getRow(2).getCell(10).value, 150.5);
  conferir("lançamentos: sem falta", lido.getWorksheet("Lançamentos")!.getRow(2).getCell(1).value,
    "Nenhuma linha com dado obrigatório em branco.");
  conferir("recebimentos de DA: não enviado",
    lido.getWorksheet("Recebimentos de dívida ativa")!.getRow(2).getCell(1).value, "Arquivo não enviado.");

  const res = lido.getWorksheet(ABA_RESUMO)!;
  conferir("resumo: cliente", res.getRow(2).getCell(2).value, "Prefeitura B");
  const linhaEstoque = res.getRows(7, 4)!.find((r) => r.getCell(1).value === "Estoque de dívida ativa")!;
  conferir("resumo: enviada", linhaEstoque.getCell(2).value, "Sim");
  conferir("resumo: linhas com falta", linhaEstoque.getCell(5).value, 30);
  conferir("resumo: % completas", linhaEstoque.getCell(6).value, "85,0%");
  conferir("resumo: linhas nesta devolução", linhaEstoque.getCell(8).value, 2);

  // Aba cortada: o leitor devolve uma a mais que o limite.
  const grande = await montarPlanilhaDeFaltantes(b, async (tipo, limite) =>
    tipo === "divida_ativa" ? Array.from({ length: limite }, () => linhaDa) : []);
  const daGrande = grande.getWorksheet("Estoque de dívida ativa")!;
  conferir("cortada: para no limite", daGrande.rowCount, LIMITE_LINHAS_POR_ABA + 1);
  const resGrande = grande.getWorksheet(ABA_RESUMO)!.getRows(7, 4)!
    .find((r) => r.getCell(1).value === "Estoque de dívida ativa")!;
  conferir("cortada: o resumo avisa", String(resGrande.getCell(8).value).includes("há mais"), true);
}

planilha().then(() => {
if (falhas > 0) {
  console.error(`\n${falhas} divergência(s).`);
  process.exit(1);
}
console.log("OK — status por cliente, campos faltantes x catálogo x SQL, planilha de devolução e TLS conferem.");
}).catch((e) => { console.error(e); process.exit(1); });
