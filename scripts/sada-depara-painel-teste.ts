/**
 * Painel do DE/PARA, plano de cópia e sugestão pelo conteúdo do arquivo.
 * Lógica pura, sem banco.
 *
 * Rodar:  npx tsx scripts/sada-depara-painel-teste.ts
 */
import {
  montarPainel, planejarCopia, principalDe, resumirTipo, type MapaDoPainel,
} from "../lib/sada/depara-painel";
import { escolherAbaDeReferencia, sugerirMapa, type Mapa, type PreviaDeAba } from "../lib/sada/depara";
import { ateUltimaLinha, decodificarTexto, previaDeTexto } from "../lib/sada/texto";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  const a = JSON.stringify(obtido), b = JSON.stringify(esperado);
  if (a !== b) { falhas++; console.error(`FALHOU  ${nome}\n   obtido   ${a}\n   esperado ${b}`); }
}

const LANC: Mapa = {
  ano: { origem: "exercicio" }, sigla: { origem: "descricao" }, cnpj_cpf: { origem: "cpf" },
  mes_lancto: { origem: "data", transform: "data_mes" }, exercicio: { origem: "data", transform: "data_ano" },
  valor: { origem: "valor" },
};
const m = (cnpj: string, tipo: MapaDoPainel["tipo"], nome: string, extra: Partial<MapaDoPainel> = {}): MapaDoPainel => ({
  cnpjOrgao: cnpj, tipo, nome, principal: false, abasModo: "ano_na_coluna", mapa: LANC,
  camposOpcionais: [], atualizadoEm: "2026-01-01T00:00:00Z", ...extra,
});

// ------------------------------------------------------------- principal
conferir("principal: lista vazia", principalDe([]), null);
conferir("principal: o marcado vence o mais recente",
  principalDe([m("1", "lancamentos", "novo", { atualizadoEm: "2026-06-01" }), m("1", "lancamentos", "velho", { principal: true })])?.nome, "velho");
conferir("principal: sem marca, o mais recente",
  principalDe([m("1", "lancamentos", "a"), m("1", "lancamentos", "b", { atualizadoEm: "2026-06-01" })])?.nome, "b");

// ------------------------------------------------------------- estado de um tipo
conferir("tipo sem mapa", resumirTipo("lancamentos", "Lançamentos", []).estado, "sem_mapa");
const pronto = resumirTipo("lancamentos", "Lançamentos", [m("1", "lancamentos", "Padrão", { principal: true }), m("1", "lancamentos", "Antigo")]);
conferir("tipo pronto", pronto.estado, "pronto");
conferir("tipo pronto: principal", pronto.principal, "Padrão");
conferir("tipo pronto: alternativos", pronto.alternativos, ["Antigo"]);

const semCpf: Mapa = { ...LANC }; delete semCpf.cnpj_cpf;
const incompleto = resumirTipo("lancamentos", "Lançamentos", [m("1", "lancamentos", "Padrão", { mapa: semCpf })]);
conferir("falta campo obrigatório: incompleto", incompleto.estado, "incompleto");
conferir("falta campo obrigatório: diz qual", incompleto.problemas.some((p) => p.includes("CNPJ/CPF")), true);
const dispensado = resumirTipo("lancamentos", "Lançamentos", [m("1", "lancamentos", "Padrão", { mapa: semCpf, camposOpcionais: ["cnpj_cpf"] })]);
conferir("campo dispensado: pronto", dispensado.estado, "pronto");
conferir("campo dispensado: aparece pelo rótulo", dispensado.dispensados, ["CNPJ/CPF do contribuinte"]);

// ------------------------------------------------------------- painel
const painel = montarPainel(
  [m("222", "lancamentos", "Padrão", { principal: true }), m("999", "divida_ativa", "Padrão", { mapa: {} })],
  [{ cnpj: "222", clienteId: "b", cliente: "Zeta", apelido: null }, { cnpj: "111", clienteId: "a", cliente: "Alfa", apelido: "SAAE" }],
  ["555", "222"],
);
conferir("painel: clientes em ordem, sem cliente no fim", painel.map((e) => e.cnpj), ["111", "222", "555", "999"]);
conferir("painel: sempre os quatro tipos, na ordem dos arquivos obrigatórios",
  painel[0].tipos.map((t) => t.tipo), ["lancamentos", "recebimentos", "divida_ativa", "recebimentos_da"]);
conferir("painel: cliente sem nenhum mapa", painel[0].prontos, 0);
conferir("painel: um pronto de quatro", painel[1].prontos, 1);
conferir("painel: CNPJ só com planilha importada entra", painel[2].tipos.every((t) => t.estado === "sem_mapa"), true);
conferir("painel: mapa vazio é incompleto, não pronto", painel[3].tipos.find((t) => t.tipo === "divida_ativa")?.estado, "incompleto");
conferir("painel: apelido do vínculo", painel[0].apelido, "SAAE");

// ------------------------------------------------------------- cópia
const origem = [m("1", "lancamentos", "Padrão"), m("1", "lancamentos", "Antigo"), m("1", "recebimentos", "Padrão")];
const destino = [m("2", "lancamentos", "Padrão")];
const semSobrescrever = planejarCopia(origem, destino, ["lancamentos", "recebimentos", "divida_ativa"], false);
conferir("cópia: só o tipo que o destino não tem", semSobrescrever.copiar.map((x) => `${x.tipo}/${x.nome}`), ["recebimentos/Padrão"]);
conferir("cópia: o tipo já cadastrado é pulado INTEIRO", semSobrescrever.pulados.filter((p) => p.tipo === "lancamentos").length, 2);
conferir("cópia: tipo que a origem não tem é avisado", semSobrescrever.pulados.some((p) => p.tipo === "divida_ativa"), true);
conferir("cópia sobrescrevendo: leva tudo o que a origem tem",
  planejarCopia(origem, destino, ["lancamentos", "recebimentos"], true).copiar.length, 3);

// ------------------------------------------------------------- sugestão pelo conteúdo
const CAB = ["inscricao", "documento", "data_lanc", "ano_lanc", "mes_lanc", "pago", "vencimento", "ano_venc", "mes_venc",
  "exercicio", "valor", "cod_lancamento", "natureza", "descricao", "classificacao", "contrato", "situacao", "classificacao_2"];
const linha = (doc: string) => ["284537", doc, "01/01/2016", "2015", "1", "1", "26/01/2016", "2016", "1", "2015", "253.37",
  "834547", "130", "ISS/ELETRONICO", "MOBILIARIO", "", "BX. NORMAL", "Pago Imposto"];
const sug = sugerirMapa("lancamentos", CAB, "ano_na_coluna", [linha("250383"), linha("28"), linha("17717")]);
conferir("sugestão: código interno NÃO vira CPF/CNPJ", sug.cnpj_cpf, undefined);
conferir("sugestão: sem sigla curta, usa a descrição", sug.sigla, { origem: "descricao" });
conferir("sugestão: código do lançamento é a sequência", sug.sequencia, { origem: "cod_lancamento" });
conferir("sugestão: ano da linha", sug.ano, { origem: "exercicio" });
conferir("sugestão: situação", sug.fase, { origem: "situacao" });
conferir("sugestão: data do lançamento alimenta dia, mês e ano",
  [sug.dia_lancto, sug.mes_lancto, sug.exercicio],
  [{ origem: "data_lanc", transform: "data_dia" }, { origem: "data_lanc", transform: "data_mes" }, { origem: "data_lanc", transform: "data_ano" }]);
conferir("sugestão: com CPF de verdade na coluna, vira CPF/CNPJ",
  sugerirMapa("lancamentos", CAB, "ano_na_coluna", [linha("123.456.789-09"), linha("12345678000190")]).cnpj_cpf, { origem: "documento" });
conferir("sugestão: sem amostra, o nome decide (comportamento antigo)",
  sugerirMapa("lancamentos", CAB, "ano_na_coluna").cnpj_cpf, { origem: "documento" });

// ------------------------------------------------------------- começo de arquivo de texto
const texto = "ano\tdescrição\tvalor\r\n2016\tAÇÃO\t10.5\r\n2016\tLIXO\t3\r\n2017\tmeia li";
const previa = previaDeTexto(decodificarTexto(ateUltimaLinha(Buffer.from(texto, "utf8"))));
conferir("prévia: cabeçalho por tabulação", previa.cabecalho, ["ano", "descrição", "valor"]);
conferir("prévia: a linha cortada no fim não entra", previa.amostra.length, 2);
// O corte cai no meio do "Ç": sem aparar na quebra de linha, o UTF-8 pareceria inválido.
const cortado = Buffer.from("ano;nome\n2016;AÇÃO\n2017;AÇ", "utf8").subarray(0, -1);
conferir("prévia: pedaço cortado no meio de uma letra continua UTF-8",
  previaDeTexto(decodificarTexto(ateUltimaLinha(cortado))).amostra, [["2016", "AÇÃO"]]);
conferir("prévia: Windows-1252", previaDeTexto(decodificarTexto(Buffer.from("a;b\nAÇÃO;1\n", "latin1"))).amostra, [["AÇÃO", "1"]]);

// --- Aba de referência: a que mais casa, não a primeira ---------------------
// Arquivo de recebimentos de dívida ativa com resumos na frente e os dados no
// fim, como os entes mandam.
const RESUMO: PreviaDeAba = { nome: "Resumo anual", cabecalho: ["", "", "Mês", ""], amostra: [["", "Total", "Janeiro", 10]] };
const CAB_REC = ["ANO_INSCRICAO", "MES_PAGTO", "ANO_PAGTO", "CODIGO_DIVIDA", "RECEITA", "SUM(VLR_RECEBIDO)", "SUM(QTDE_CADASTRO)", "DOCUMENTO", ""];
const DADOS: PreviaDeAba = {
  nome: "14-21", cabecalho: CAB_REC,
  amostra: [[1991, "01", "2014", 836, "DIVIDA ATIVA DO I.P.T.U.", 12.87, 1, "12345678909", "Imobiliário"]],
};
conferir("referência: a aba de dados vence o resumo que vem antes",
  escolherAbaDeReferencia("recebimentos_da", "ano_no_nome", [RESUMO, DADOS, { ...DADOS, nome: "22-25" }]), 1);
conferir("referência: abas iguais, fica a primeira",
  escolherAbaDeReferencia("recebimentos_da", "ano_no_nome", [DADOS, { ...DADOS, nome: "22-25" }]), 0);
conferir("referência: uma aba só", escolherAbaDeReferencia("lancamentos", "ano_no_nome", [RESUMO]), 0);

const sugRec = sugerirMapa("recebimentos_da", CAB_REC, "ano_na_coluna", DADOS.amostra);
conferir("sugestão: o ano é a safra de inscrição", sugRec.ano, { origem: "ANO_INSCRICAO" });
conferir("sugestão: a safra não vira a inscrição do imóvel", sugRec.inscricao, undefined);
conferir("sugestão: o recebido é o total do DAM", sugRec.totaldam, { origem: "SUM(VLR_RECEBIDO)" });
conferir("sugestão: receita, documento e arrecadação",
  [sugRec.sigla, sugRec.cnpj_cpf, sugRec.mes_arrec, sugRec.ano_arrec],
  [{ origem: "RECEITA" }, { origem: "DOCUMENTO" }, { origem: "MES_PAGTO" }, { origem: "ANO_PAGTO" }]);
conferir("sugestão: quantidade e código da receita ficam de fora",
  Object.values(sugRec).some((r) => ["SUM(QTDE_CADASTRO)", "CODIGO_DIVIDA"].includes(String((r as { origem?: unknown }).origem))), false);

if (falhas > 0) { console.error(`\n${falhas} divergência(s).`); process.exit(1); }
console.log("OK — principal, estado por tipo, painel, plano de cópia, sugestão pelo conteúdo, aba de referência e prévia de texto conferem.");
