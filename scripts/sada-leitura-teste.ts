/**
 * Exercita a leitura do servidor (lib/sada/ingestao.ts) com arquivos
 * GERADOS aqui, sem planilha real e sem banco — por isso roda na CI.
 *
 * (`sada:teste-ingestao` faz a conferência com planilha real, e só roda em
 * máquina que tem a planilha.)
 *
 * Rodar:  npx tsx scripts/sada-leitura-teste.ts
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerArquivo, valorDaCelula, type ConfigIngestao } from "../lib/sada/ingestao";
import { decodificarTexto, ehPlanilhaBinaria } from "../lib/sada/texto";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  if (!Object.is(obtido, esperado)) {
    falhas++;
    console.error(`FALHOU  ${nome}: obtido ${JSON.stringify(obtido)}, esperado ${JSON.stringify(esperado)}`);
  }
}

const dir = mkdtempSync(join(tmpdir(), "sada-leitura-"));
const CAB = "ANO;SEQ;TRIBUTO;CPF;SITUACAO;VENC;LANC;VALOR";
const cfg: ConfigIngestao = {
  abasModo: "ano_na_coluna",
  abas: null,
  opcionais: [],
  pares: [],
  mapa: {
    ano: { origem: "ANO" }, sequencia: { origem: "SEQ" }, sigla: { origem: "TRIBUTO" },
    cnpj_cpf: { origem: "CPF" }, fase: { origem: "SITUACAO" },
    dia_venc: { origem: "VENC", transform: "data_dia" },
    mes_venc: { origem: "VENC", transform: "data_mes" },
    ano_venc: { origem: "VENC", transform: "data_ano" },
    mes_lancto: { origem: "LANC", transform: "data_mes" },
    ano_lancto: { origem: "LANC", transform: "data_ano" },
    valor: { origem: "VALOR" },
  },
};

async function ler(nome: string, linhas: string[], config: ConfigIngestao = cfg) {
  const caminho = join(dir, nome);
  writeFileSync(caminho, [CAB, ...linhas].join("\n"), "utf8");
  const gravadas: Record<string, unknown>[] = [];
  const r = await lerArquivo(caminho, nome, "divida_ativa", "12345678000190", config,
    async (bloco) => { gravadas.push(...bloco); });
  return { ...r, gravadas };
}

const boa = (seq: number, sit = "Em Aberto") => `2020;${seq};IPTU;123;${sit};15/03/2019;02/01/2019;100,50`;

async function main() {
  // ------------------------------------------------- arquivo bom
  const bom = await ler("bom.csv", [boa(1), boa(2, "pago"), boa(3, "Cancelada")]);
  conferir("bom: 3 linhas", bom.linhas, 3);
  conferir("bom: sem bloqueio", bom.relatorio.temBloqueio, false);
  conferir("bom: grava as 3", bom.gravadas.length, 3);
  conferir("bom: situação padronizada",
    bom.gravadas.map((g) => g.fase).join(","), "EM ABERTO,PAGO,CANCELADO");
  conferir("bom: dia do vencimento guardado", bom.gravadas[0].dia_venc, 15);
  conferir("bom: ano", bom.anos.join(","), "2020");

  // ------------------------------------------------- situação fora do padrão
  // A linha ruim NÃO chega ao gravador: o banco recusaria com um erro que não
  // diz o que corrigir. E o que vem depois dela também não é gravado.
  const ruim = await ler("ruim.csv", [boa(1), boa(2, "AJUIZADO"), boa(3)]);
  conferir("fora do padrão: bloqueia", ruim.relatorio.temBloqueio, true);
  conferir("fora do padrão: lê as 3", ruim.linhas, 3);
  conferir("fora do padrão: nada com a situação ruim foi gravado",
    ruim.gravadas.some((g) => g.fase === "AJUIZADO"), false);
  conferir("fora do padrão: o achado diz qual é",
    ruim.relatorio.achados.some((a) => a.codigo === "situacao_fora_do_padrao"), true);

  // ------------------------------------------------- bloqueio tardio
  // O relatório olha uma amostra das primeiras 50 mil linhas; a que bloqueia
  // tem de entrar mesmo estando depois.
  const muitas = Array.from({ length: 60_000 }, (_, i) => boa(i + 1));
  muitas.push(boa(60_001, "PRESCRITO"));
  const tardio = await ler("tardio.csv", muitas);
  conferir("tardio: 60.001 linhas lidas", tardio.linhas, 60_001);
  conferir("tardio: bloqueia mesmo depois da amostra", tardio.relatorio.temBloqueio, true);

  // ------------------------------------------------- data impossível não derruba
  const datas = await ler("datas.csv", [
    "2020;1;IPTU;123;Pago;00/00/0000;12/25/2019;10",
    "2020;2;IPTU;123;Pago;31/04/2019;02/01/2019;10",
  ]);
  conferir("datas: importa (aviso, não bloqueio)", datas.relatorio.temBloqueio, false);
  conferir("datas: nada fora da faixa chega ao gravador",
    datas.gravadas.every((g) => g.dia_venc === null && g.mes_venc === null), true);
  conferir("datas: a linha é acusada na qualidade",
    datas.relatorio.achados.some((a) => a.codigo === "vencimento_invalido"), true);
  conferir("datas: formato americano não vira mês 25", datas.gravadas[0].mes_lancto, null);

  // ------------------------------------------------- texto sem aba de ano
  let erro = "";
  try { await ler("semano.csv", [boa(1)], { ...cfg, abasModo: "ano_no_nome" }); }
  catch (e) { erro = (e as Error).message; }
  conferir("CSV em modo de aba: recusa com explicação", erro.includes("não tem abas"), true);

  // ------------------------------------------------- codificação e separador
  // O mesmo arquivo, em Windows-1252 e em UTF-8 (com e sem BOM), separado por
  // tabulação: tem de dar o MESMO registro. Lido na codificação errada, a
  // situação com acento não casa com o DE/PARA e é gravada corrompida.
  const comAcento: ConfigIngestao = {
    ...cfg,
    pares: [
      { campo: "fase", valor_origem: "DÍVIDA/PARCELADA", valor_canonico: "PARCELADO" },
      { campo: "sigla", valor_origem: "TX.LIC.FUNCIONAMENTO-ALVARÁ", valor_canonico: "TLF" },
    ],
  };
  const tab = (l: string) => l.replace(/;/g, "\t");
  const corpo = [tab(CAB), tab("2020;1;TX.LIC.FUNCIONAMENTO-ALVARÁ;123;DÍVIDA/PARCELADA;15/03/2019;02/01/2019;100.50"),
    tab("2020;2;AÇÃO;123;Pago;15/03/2019;02/01/2019;10")].join("\r\n");
  const variantes: [string, Buffer][] = [
    ["win1252.csv", Buffer.from(corpo, "latin1")],
    ["utf8.csv", Buffer.from(corpo, "utf8")],
    ["utf8bom.csv", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(corpo, "utf8")])],
  ];
  for (const [nome, bytes] of variantes) {
    const caminho = join(dir, nome);
    writeFileSync(caminho, bytes);
    const g: Record<string, unknown>[] = [];
    const r = await lerArquivo(caminho, nome, "divida_ativa", "12345678000190", comAcento,
      async (bloco) => { g.push(...bloco); });
    conferir(`${nome}: 2 linhas`, r.linhas, 2);
    conferir(`${nome}: situação com acento traduzida`, g[0]?.fase, "PARCELADO");
    conferir(`${nome}: tributo com acento traduzido`, g[0]?.sigla, "TLF");
    conferir(`${nome}: acento preservado no que não tem par`, g[1]?.sigla, "AÇÃO");
    conferir(`${nome}: primeira coluna reconhecida (ano)`, g[0]?.ano, 2020);
    conferir(`${nome}: valor com ponto decimal`, g[0]?.valor, 100.5);
  }
  conferir("texto: UTF-8 válido é UTF-8", decodificarTexto(Buffer.from("AÇÃO", "utf8")), "AÇÃO");
  conferir("texto: Windows-1252 é reconhecido", decodificarTexto(Buffer.from("AÇÃO", "latin1")), "AÇÃO");
  conferir("texto: só ASCII", decodificarTexto(Buffer.from("IPTU", "latin1")), "IPTU");
  conferir("texto: BOM não gruda na primeira coluna",
    decodificarTexto(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("ano;x", "utf8")])), "ano;x");
  conferir("binária: xlsx", ehPlanilhaBinaria(Buffer.from([0x50, 0x4b, 3, 4])), true);
  conferir("binária: xls", ehPlanilhaBinaria(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])), true);
  conferir("binária: csv não é", ehPlanilhaBinaria(Buffer.from("ano;valor", "utf8")), false);

  // ------------------------------------------------- só cabeçalho
  const vazio = await ler("vazio.csv", []);
  conferir("só cabeçalho: zero linhas", vazio.linhas, 0);
  conferir("só cabeçalho: nada gravado", vazio.gravadas.length, 0);

  // ------------------------------------------------- célula como a planilha mostra
  conferir("fórmula: o resultado", valorDaCelula({ formula: "H2*2", result: 201 }), 201);
  conferir("fórmula compartilhada", valorDaCelula({ sharedFormula: "A1", result: 7 }), 7);
  conferir("fórmula sem resultado", valorDaCelula({ formula: "A1" }), null);
  conferir("erro de fórmula", valorDaCelula({ error: "#N/A" }), null);
  conferir("fórmula cujo resultado é erro", valorDaCelula({ formula: "1/0", result: { error: "#DIV/0!" } }), null);
  conferir("texto formatado", valorDaCelula({ richText: [{ text: "IP" }, { text: "TU" }] }), "IPTU");
  conferir("hiperlink", valorDaCelula({ text: "123", hyperlink: "http://x" }), "123");
  conferir("número passa", valorDaCelula(12345678000195), 12345678000195);
  conferir("texto passa", valorDaCelula("abc"), "abc");
  conferir("vazio passa", valorDaCelula(null), null);
  const d = new Date(Date.UTC(2024, 2, 15));
  conferir("Date passa", valorDaCelula(d), d);
}

main()
  .catch((e) => { falhas++; console.error(e); })
  .finally(() => {
    rmSync(dir, { recursive: true, force: true });
    if (falhas > 0) { console.error(`\n${falhas} divergência(s).`); process.exit(1); }
    console.log("OK — situação fora do padrão, bloqueio tardio, datas impossíveis, CSV sem aba e células conferem.");
  });
