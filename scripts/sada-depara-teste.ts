/** Conferência do DE/PARA contra o comportamento posicional atual. */
import { analisarQualidade, mapearLinha, TIPOS_SADA, TipoSada } from "../lib/sada/import";
import {
  compilarMapa, MAPA_PADRAO, sugerirMapa, compilarValores, parseData, numero,
  camposDoTipo, podeDispensar, validarMapa, degraus, ehCascata, aplicarNaCascata,
  situacaoCanonica, padronizarSituacao, SITUACOES, sanearDatas, converter,
  type Mapa, type RegraMapa,
} from "../lib/sada/depara";

let falhas = 0;
const ok = (nome: string, cond: boolean, extra = "") => {
  if (!cond) { falhas++; console.log(`  FALHOU  ${nome} ${extra}`); }
  else console.log(`  ok      ${nome}`);
};

// ---------------------------------------------------------------------
// 1. MAPA_PADRAO reproduz mapearLinha campo a campo?
// ---------------------------------------------------------------------
console.log("\n1. MAPA_PADRAO vs mapearLinha (posicional)");

const LINHAS: Record<TipoSada, unknown[]> = {
  divida_ativa: ["1234", "IPTU", "01.02.003", "12345678901", "Desc", "DA",
    "3", "2019", "260.01", "10.5", "5.25", "2.10", "277.86"],
  lancamentos: ["999", "ISS", "A-1", "00000000000", "Lanc", "N", "7", "2021", "1500.00"],
  recebimentos: ["77", "TAXA", "X-9", "98765432100", "Rec", "P", "2020-05-10",
    "6", "2020", "100.00", "1.00", "2.00", "3.00", "4.00", "NULL", "102.00", "8", "2020"],
  recebimentos_da: ["78", "IPTU", "Y-2", "11122233344", "RecDA", "P", "NULL",
    "1", "2018", "50.00", "0.50", "0.25", "0.10", "0.00", "NULL", "50.85", "3", "2022"],
};

for (const tipo of TIPOS_SADA) {
  const linha = LINHAS[tipo];
  const base = { cnpj_orgao: "123", ano: 2024 };
  const esperado = mapearLinha(tipo, linha, base);
  // cabeçalho vazio: MAPA_PADRAO usa índices, não nomes
  const c = compilarMapa(tipo, MAPA_PADRAO[tipo], []);
  const obtido = { ...base, ...c.aplicar(linha) };

  const chaves = Array.from(new Set([...Object.keys(esperado), ...Object.keys(obtido)])).sort();
  const difs = chaves.filter((k) => {
    const a = esperado[k], b = (obtido as Record<string, unknown>)[k];
    return !(a === b || (a === null && b === null));
  });
  ok(`${tipo}: ${chaves.length} campos idênticos`, difs.length === 0,
    difs.map((k) => `${k}: ${JSON.stringify(esperado[k])} != ${JSON.stringify((obtido as Record<string, unknown>)[k])}`).join(" | "));
  // O layout posicional histórico NÃO traz data de lançamento na dívida
  // ativa, que passou a ser obrigatória. É de propósito que ele deixou de
  // bastar: ente sem mapa cadastrado é barrado com a mensagem do campo que
  // falta, em vez de importar por posição uma carteira sem lançamento.
  const esperadoFaltando = tipo === "divida_ativa" ? "mes_lancto,ano_lancto" : "";
  ok(`${tipo}: campos obrigatórios faltando no layout histórico`,
    c.faltando.join(",") === esperadoFaltando, c.faltando.join(","));
}

/** Layout histórico da dívida ativa + a data de lançamento que ele não tem. */
const DA_COMPLETO = {
  ...MAPA_PADRAO.divida_ativa,
  mes_lancto: { origem: 13 },
  ano_lancto: { origem: 14 },
};

// ---------------------------------------------------------------------
// 2. Auto-detecção por cabeçalho
// ---------------------------------------------------------------------
console.log("\n2. sugerirMapa a partir de cabeçalho");

const cab = ["Nº Sequência", "TRIBUTO", "Inscrição Imobiliária", "CPF/CNPJ",
  "Descrição", "Situação", "Mês Venc", "Ano Venc", "Valor",
  "Correção", "Juros", "Multa", "Total Geral"];
const sug = sugerirMapa("divida_ativa", cab);
ok("sequencia detectada", (sug.sequencia as { origem: string })?.origem === "Nº Sequência", JSON.stringify(sug.sequencia));
ok("sigla detectada", (sug.sigla as { origem: string })?.origem === "TRIBUTO", JSON.stringify(sug.sigla));
ok("cnpj_cpf detectado", (sug.cnpj_cpf as { origem: string })?.origem === "CPF/CNPJ", JSON.stringify(sug.cnpj_cpf));
ok("inscricao detectada", (sug.inscricao as { origem: string })?.origem === "Inscrição Imobiliária", JSON.stringify(sug.inscricao));
ok("total detectado", (sug.total as { origem: string })?.origem === "Total Geral", JSON.stringify(sug.total));

// data única -> mes + ano
const cab2 = ["SEQ", "SIGLA", "INSCRICAO", "DOC", "DESC", "FASE",
  "Data Vencimento", "VALOR", "ATUALIZACAO", "JUROS", "MULTA", "TOTAL"];
const sug2 = sugerirMapa("divida_ativa", cab2);
const mv = sug2.mes_venc as { origem: string; transform: string } | undefined;
const av = sug2.ano_venc as { origem: string; transform: string } | undefined;
ok("mes_venc via data_mes", mv?.origem === "Data Vencimento" && mv?.transform === "data_mes", JSON.stringify(mv));
ok("ano_venc via data_ano", av?.origem === "Data Vencimento" && av?.transform === "data_ano", JSON.stringify(av));

// aplica o mapa detectado
const comp2 = compilarMapa("divida_ativa", sug2, cab2);
const r2 = comp2.aplicar(["5", "IPTU", "I-1", "111", "d", "DA", "15/03/2019",
  "1.234,56", "0", "0", "0", "1.300,00"]);
ok("mes_venc extraído de dd/mm/aaaa", r2.mes_venc === 3, String(r2.mes_venc));
ok("ano_venc extraído de dd/mm/aaaa", r2.ano_venc === 2019, String(r2.ano_venc));
ok("valor pt-BR 1.234,56", r2.valor === 1234.56, String(r2.valor));

// ---------------------------------------------------------------------
// 3. Números e datas em formatos variados
// ---------------------------------------------------------------------
console.log("\n3. conversões tolerantes");
ok("260.01 (formato atual)", numero("260.01") === 260.01);
ok("1.234,56 pt-BR", numero("1.234,56") === 1234.56);
ok("1234,56", numero("1234,56") === 1234.56);
ok("(1.234,56) negativo contábil", numero("(1.234,56)") === -1234.56);
ok("R$ 99,90", numero("R$ 99,90") === 99.9);
ok("NULL -> null", numero("NULL") === null);
ok("vazio -> null", numero("") === null);
ok("aaaa-mm-dd", JSON.stringify(parseData("2020-05-10")) === JSON.stringify({ ano: 2020, mes: 5, dia: 10 }));
ok("dd/mm/aaaa", JSON.stringify(parseData("10/05/2020")) === JSON.stringify({ ano: 2020, mes: 5, dia: 10 }));
ok("serial Excel 43961", parseData(43961)?.ano === 2020);

// ---------------------------------------------------------------------
// 4. DE/PARA de valores
// ---------------------------------------------------------------------
console.log("\n4. DE/PARA de valores (sigla)");
const tv = compilarValores([
  { campo: "sigla", valor_origem: "01", valor_canonico: "IPTU" },
  { campo: "sigla", valor_origem: "I.P.T.U.", valor_canonico: "IPTU" },
]);
ok("codigo 01 -> IPTU", tv.aplicar("sigla", "01") === "IPTU");
ok("I.P.T.U. -> IPTU", tv.aplicar("sigla", "I.P.T.U.") === "IPTU");
ok("case/espaco insensivel", tv.aplicar("sigla", " i.p.t.u. ") === "IPTU");
ok("sem par passa direto", tv.aplicar("sigla", "ISS") === "ISS");
ok("null passa direto", tv.aplicar("sigla", null) === null);

// ---------------------------------------------------------------------
// 5. Qualidade sobre registros já traduzidos
// ---------------------------------------------------------------------
console.log("\n5. analisarQualidade pos-traducao");

const regs = (n: number, extra: Record<string, unknown> = {}) =>
  Array.from({ length: n }, () => ({
    sequencia: 1, sigla: "IPTU", inscricao: "I-1", cnpj_cpf: "12345678901",
    valor: 10, total: 12, ...extra,
  }));

// campo obrigatorio sem origem -> bloqueio (substituiu a contagem de colunas)
const relFaltando = analisarQualidade(
  "divida_ativa",
  [{ ano: 2024, registros: regs(3) }],
  { faltando: ["sigla"], origensAusentes: [] },
);
ok("faltando obrigatorio vira bloqueio", relFaltando.temBloqueio);

// coluna do mapa que nao existe no arquivo -> bloqueio
const relAusente = analisarQualidade(
  "divida_ativa",
  [{ ano: 2024, registros: regs(3) }],
  { faltando: [], origensAusentes: ["VLR_TOTAL"] },
);
ok("origem ausente vira bloqueio", relAusente.temBloqueio);

// sequencia nula agora e AVISO (era bloqueio) — decisao: importar sem a chave
const relSemSeq = analisarQualidade(
  "divida_ativa",
  [{ ano: 2024, registros: regs(3, { sequencia: null }) }],
);
ok("sequencia nula nao bloqueia", !relSemSeq.temBloqueio);
ok("sequencia nula aparece como aviso",
  relSemSeq.achados.some((a) => a.codigo === "sequencia_nula" && a.severidade === "aviso"),
  JSON.stringify(relSemSeq.achados.map((a) => [a.codigo, a.severidade])));

// sigla vazia continua bloqueando
const relSemSigla = analisarQualidade(
  "divida_ativa",
  [{ ano: 2024, registros: regs(3, { sigla: "" }) }],
);
ok("sigla vazia continua bloqueio", relSemSigla.temBloqueio);

// o gerador e consumido uma vez so e conta todas as linhas
const relGerador = analisarQualidade("divida_ativa", [{
  ano: 2024,
  registros: (function* () { for (const r of regs(7, { sequencia: null })) yield r; })(),
}]);
ok("gerador contabiliza as 7 linhas", relGerador.totalLinhas === 7, String(relGerador.totalLinhas));

// ---------------------------------------------------------------------
// Ano vindo de coluna e dispensa de obrigatoriedade
// ---------------------------------------------------------------------
console.log("\nAno na coluna e campos dispensados");

const semAno = camposDoTipo("divida_ativa", "ano_no_nome").map((c) => c.campo);
const comAno = camposDoTipo("divida_ativa", "ano_na_coluna").map((c) => c.campo);
ok("campo ano so existe no modo de coluna",
  !semAno.includes("ano") && comAno.includes("ano"));

ok("ano nao pode ser dispensado", !podeDispensar("ano") && podeDispensar("sigla"));

// Sem a coluna de sigla, o mapa e invalido...
const mapaSemSigla = { ...DA_COMPLETO } as Record<string, unknown>;
delete mapaSemSigla.sigla;
const semDispensa = validarMapa("divida_ativa", mapaSemSigla as never);
ok("sem sigla o mapa e recusado", !semDispensa.ok, semDispensa.erros.join(" "));

// ...mas passa a valer quando a obrigatoriedade daquele campo e dispensada.
const comDispensa = validarMapa("divida_ativa", mapaSemSigla as never, { opcionais: ["sigla"] });
ok("com dispensa o mesmo mapa e aceito", comDispensa.ok, comDispensa.erros.join(" "));
ok("dispensa vira aviso, nao silencio",
  comDispensa.avisos.some((a) => a.toLowerCase().includes("sigla")),
  comDispensa.avisos.join(" "));

// No modo de coluna o ano e obrigatorio: mapa sem ele nao passa.
const semColunaDeAno = validarMapa("divida_ativa", DA_COMPLETO, {
  abasModo: "ano_na_coluna",
});
ok("modo de coluna exige o campo ano", !semColunaDeAno.ok, semColunaDeAno.erros.join(" "));

const comColunaDeAno = validarMapa(
  "divida_ativa",
  { ...DA_COMPLETO, ano: { origem: 7 } },
  { abasModo: "ano_na_coluna" },
);
ok("com a coluna mapeada o mapa passa", comColunaDeAno.ok, comColunaDeAno.erros.join(" "));

// Linha sem ano valido bloqueia a importacao — a coluna ano e not null no banco.
const relAnoRuim = analisarQualidade("divida_ativa", [{
  ano: 0,
  registros: [{ ...(regs(1)[0] as Record<string, unknown>), ano: null }],
}]);
ok("ano invalido bloqueia",
  relAnoRuim.temBloqueio && relAnoRuim.achados.some((a) => a.codigo === "ano_invalido"),
  JSON.stringify(relAnoRuim.achados.map((a) => a.codigo)));

const relAnoBom = analisarQualidade("divida_ativa", [{
  ano: 2024,
  registros: regs(2),
}]);
ok("ano valido nao gera achado de ano",
  !relAnoBom.achados.some((a) => a.codigo === "ano_invalido"));

// ---------------------------------------------------------------------
// Campo que o mapa NAO cobre nao vira aviso por linha
//
// O export do T-1138 nao traz inscricao: antes disso, a regra "inscricao
// vazia" marcava 1,4 milhao de linhas e enterrava os achados reais. A
// verificacao do campo e pulada e a tela diz, uma vez, o que ficou de fora.
// ---------------------------------------------------------------------
console.log("\nCampo nao coberto pelo mapa");

const semInscricao = regs(3).map((r) => {
  const copia = { ...(r as Record<string, unknown>) };
  delete copia.inscricao;
  return copia;
});

const relSemCobertura = analisarQualidade(
  "divida_ativa",
  [{ ano: 2024, registros: semInscricao }],
  // O que compilarMapa devolveria: tudo menos inscricao.
  { faltando: [], origensAusentes: [], camposMapeados: ["ano", "sigla", "cnpj_cpf", "valor", "total"] },
);
ok("inscricao fora do mapa nao vira achado",
  !relSemCobertura.achados.some((a) => a.codigo === "inscricao_vazia"),
  JSON.stringify(relSemCobertura.achados.map((a) => a.codigo)));
ok("e a tela recebe a lista do que ficou de fora",
  relSemCobertura.camposNaoCobertos.includes("inscricao"),
  JSON.stringify(relSemCobertura.camposNaoCobertos));

// Sem a lista (quem monta o registro sem passar por mapa), julga tudo —
// senao esta mudanca silenciaria as verificacoes dos outros chamadores.
const relSemEstrutura = analisarQualidade(
  "divida_ativa",
  [{ ano: 2024, registros: semInscricao }],
);
ok("sem camposMapeados a verificacao continua valendo",
  relSemEstrutura.achados.some((a) => a.codigo === "inscricao_vazia"),
  JSON.stringify(relSemEstrutura.achados.map((a) => a.codigo)));

// ---------------------------------------------------------------------
// Cascata: o campo tenta varias origens, na ordem, e fica na primeira que
// der valor. E para o ente que batiza a mesma informacao de dois jeitos, ou
// que preenche uma coluna so em parte das linhas.
// ---------------------------------------------------------------------
console.log("\ncascata de origens");

const cabCasc = ["SEQ", "SIGLA", "CPF_CNPJ", "DOC_CONTRIB"];
const base = {
  sequencia: { origem: "SEQ" },
  sigla: { origem: "SIGLA" },
} as Mapa;

const comCascata = compilarMapa("divida_ativa", {
  ...base,
  cnpj_cpf: { cascata: [{ origem: "CPF_CNPJ" }, { origem: "DOC_CONTRIB" }] },
} as Mapa, cabCasc);

ok("primeiro degrau preenchido vence",
  comCascata.aplicar(["1", "IPTU", "111", "222"]).cnpj_cpf === "111");
ok("primeiro vazio cai para o segundo",
  comCascata.aplicar(["1", "IPTU", "", "222"]).cnpj_cpf === "222");
ok("todos vazios da null",
  comCascata.aplicar(["1", "IPTU", "", ""]).cnpj_cpf === null);
ok("campo com cascata entra em cobertos",
  comCascata.cobertos.includes("cnpj_cpf"));

// Degrau cuja coluna nao existe na planilha e PULADO, nao e erro: e
// exatamente para isso que a cascata serve.
const soASegunda = compilarMapa("divida_ativa", {
  ...base,
  cnpj_cpf: { cascata: [{ origem: "NAO_EXISTE" }, { origem: "DOC_CONTRIB" }] },
} as Mapa, cabCasc);
ok("coluna ausente e pulada",
  soASegunda.aplicar(["1", "IPTU", "111", "222"]).cnpj_cpf === "222");
ok("coluna ausente nao vira aviso quando outra resolveu",
  soASegunda.origensAusentes.length === 0,
  JSON.stringify(soASegunda.origensAusentes));

// So quando NENHUM degrau resolve e que o campo conta como sem origem.
const nenhuma = compilarMapa("divida_ativa", {
  ...base,
  cnpj_cpf: { cascata: [{ origem: "NAO_EXISTE" }, { origem: "TAMBEM_NAO" }] },
} as Mapa, cabCasc);
ok("cascata toda ausente vira origem ausente",
  nenhuma.origensAusentes.length === 2, JSON.stringify(nenhuma.origensAusentes));
ok("cascata toda ausente nao entra em cobertos",
  !nenhuma.cobertos.includes("cnpj_cpf"));

// ZERO E VALOR, nao e ausencia: testar por veracidade faria um principal de
// R$ 0,00 cair para o degrau seguinte e trocar calado um numero certo por
// outro. Este e o caso que mais merece teste de toda a cascata.
const cabVal = ["SEQ", "SIGLA", "VALOR_A", "VALOR_B"];
const cascValor = compilarMapa("divida_ativa", {
  ...base,
  valor: { cascata: [{ origem: "VALOR_A" }, { origem: "VALOR_B" }] },
} as Mapa, cabVal);
ok("zero para a cascata", cascValor.aplicar(["1", "IPTU", "0", "999"]).valor === 0);
ok("vazio cai para o proximo", cascValor.aplicar(["1", "IPTU", "", "999"]).valor === 999);

// Constante como ultimo degrau = valor padrao quando nenhuma coluna tem dado.
const comPadrao = compilarMapa("divida_ativa", {
  ...base,
  cnpj_cpf: { cascata: [{ origem: "CPF_CNPJ" }, { constante: "SEM DOCUMENTO" }] },
} as Mapa, cabCasc);
ok("constante final serve de padrao",
  comPadrao.aplicar(["1", "IPTU", "", ""]).cnpj_cpf === "SEM DOCUMENTO");
ok("constante final nao atropela a coluna",
  comPadrao.aplicar(["1", "IPTU", "111", ""]).cnpj_cpf === "111");

// Cada degrau leva o seu transform: e o caso de uma data completa numa
// coluna e o mes ja separado noutra.
const cabData = ["SEQ", "SIGLA", "MES", "DATA_VENC"];
const cascTransform = compilarMapa("divida_ativa", {
  ...base,
  mes_venc: { cascata: [{ origem: "MES" }, { origem: "DATA_VENC", transform: "data_mes" }] },
} as Mapa, cabData);
ok("transform por degrau: usa o primeiro",
  cascTransform.aplicar(["1", "IPTU", "7", "15/03/2019"]).mes_venc === 7);
ok("transform por degrau: extrai do segundo",
  cascTransform.aplicar(["1", "IPTU", "", "15/03/2019"]).mes_venc === 3);

// Regra simples continua sendo uma cascata de um degrau so — e o que permite
// o resto do modulo tratar os dois casos pelo mesmo caminho.
ok("degraus de regra simples", degraus({ origem: "X" }).length === 1);
ok("degraus de cascata", degraus({ cascata: [{ origem: "A" }, { origem: "B" }] }).length === 2);
ok("ehCascata distingue", ehCascata({ cascata: [] }) && !ehCascata({ origem: "X" }));

// Validacao
const cascVazia = validarMapa("divida_ativa", {
  ...DA_COMPLETO, cnpj_cpf: { cascata: [] },
} as never);
ok("cascata sem degrau e erro", !cascVazia.ok, JSON.stringify(cascVazia.erros));

const constNoMeio = validarMapa("divida_ativa", {
  ...DA_COMPLETO,
  cnpj_cpf: { cascata: [{ constante: "X" }, { origem: "DOC" }] },
} as never);
ok("constante fora do fim avisa",
  constNoMeio.ok && constNoMeio.avisos.some((a) => a.includes("nunca")),
  JSON.stringify(constNoMeio.avisos));

const repetida = validarMapa("divida_ativa", {
  ...DA_COMPLETO,
  cnpj_cpf: { cascata: [{ origem: "DOC" }, { origem: "doc" }] },
} as never);
ok("origem repetida avisa",
  repetida.avisos.some((a) => a.includes("repete")), JSON.stringify(repetida.avisos));

const cascOk = validarMapa("divida_ativa", {
  ...DA_COMPLETO,
  cnpj_cpf: { cascata: [{ origem: "CPF_CNPJ" }, { origem: "DOC" }] },
} as never);
ok("cascata boa passa", cascOk.ok, JSON.stringify(cascOk.erros));

const cascOrigemVazia = validarMapa("divida_ativa", {
  ...DA_COMPLETO,
  cnpj_cpf: { cascata: [{ origem: "  " }] },
} as never);
ok("degrau com origem vazia e erro", !cascOrigemVazia.ok);

// ---------------------------------------------------------------------
// Editor de cascata: as mexidas do usuario na tela.
//
// A logica vive em aplicarNaCascata justamente para caber aqui: um editor
// cujas mexidas so existem dentro do componente React so se confere abrindo
// o navegador, e a tela do DE/PARA fica atras de login.
// ---------------------------------------------------------------------
console.log("\neditor de cascata");

const casc = (...d: unknown[]) => ({ cascata: d }) as RegraMapa;
const comoLista = (r: RegraMapa) => JSON.stringify(degraus(r));

// Acrescentar a uma regra simples cria a cascata.
ok("adicionar a regra simples vira cascata",
  comoLista(aplicarNaCascata({ origem: "A" }, { tipo: "adicionar" }))
    === JSON.stringify([{ origem: "A" }, { origem: "" }]));

// E tirar de volta desfaz: cascata de um degrau so NAO e cascata, senao o
// mapa salvo guardaria uma forma que nao significa nada.
ok("remover ate sobrar um volta a ser simples",
  !ehCascata(aplicarNaCascata(casc({ origem: "A" }, { origem: "B" }), { tipo: "remover", i: 1 })));
ok("e sobra o degrau certo",
  JSON.stringify(aplicarNaCascata(casc({ origem: "A" }, { origem: "B" }), { tipo: "remover", i: 0 }))
    === JSON.stringify({ origem: "B" }));

// O ultimo degrau nao sai: o campo ficaria sem origem nenhuma, e a saida
// disso e "nao mapear", no seletor de cima.
ok("ultimo degrau nao e removivel",
  JSON.stringify(aplicarNaCascata({ origem: "A" }, { tipo: "remover", i: 0 }))
    === JSON.stringify({ origem: "A" }));

// Ordem: e ela que diz o que se tenta primeiro.
const tres = casc({ origem: "A" }, { origem: "B" }, { origem: "C" });
ok("mover para cima troca com o anterior",
  comoLista(aplicarNaCascata(tres, { tipo: "mover", i: 1, passo: -1 }))
    === JSON.stringify([{ origem: "B" }, { origem: "A" }, { origem: "C" }]));
ok("mover para baixo troca com o seguinte",
  comoLista(aplicarNaCascata(tres, { tipo: "mover", i: 1, passo: 1 }))
    === JSON.stringify([{ origem: "A" }, { origem: "C" }, { origem: "B" }]));
ok("subir o primeiro nao faz nada", comoLista(aplicarNaCascata(tres, { tipo: "mover", i: 0, passo: -1 })) === comoLista(tres));
ok("descer o ultimo nao faz nada", comoLista(aplicarNaCascata(tres, { tipo: "mover", i: 2, passo: 1 })) === comoLista(tres));

// Definir troca so o degrau apontado.
ok("definir troca so um degrau",
  comoLista(aplicarNaCascata(tres, { tipo: "definir", i: 1, regra: { constante: "X" } }))
    === JSON.stringify([{ origem: "A" }, { constante: "X" }, { origem: "C" }]));

// Indice fora da faixa nao estoura nem corrompe: a tela e o mapa podem
// discordar por um instante depois de uma remocao.
ok("indice alto nao faz nada", comoLista(aplicarNaCascata(tres, { tipo: "definir", i: 9, regra: { origem: "Z" } })) === comoLista(tres));
ok("indice negativo nao faz nada", comoLista(aplicarNaCascata(tres, { tipo: "remover", i: -1 })) === comoLista(tres));

// A funcao nao mexe no objeto que recebeu — a tela guarda o mapa em estado
// do React, e mutar no lugar daria tela desatualizada sem erro nenhum.
const antes = casc({ origem: "A" }, { origem: "B" });
const copia = JSON.stringify(antes);
aplicarNaCascata(antes, { tipo: "mover", i: 0, passo: 1 });
aplicarNaCascata(antes, { tipo: "remover", i: 0 });
ok("nao muta a regra recebida", JSON.stringify(antes) === copia);

// Uma cascata montada pelo editor compila e funciona de ponta a ponta.
const montada = aplicarNaCascata(
  aplicarNaCascata({ origem: "CPF_CNPJ" }, { tipo: "adicionar" }),
  { tipo: "definir", i: 1, regra: { origem: "DOC_CONTRIB" } },
);
const compMontada = compilarMapa("divida_ativa", {
  sequencia: { origem: "SEQ" }, sigla: { origem: "SIGLA" }, cnpj_cpf: montada,
} as Mapa, ["SEQ", "SIGLA", "CPF_CNPJ", "DOC_CONTRIB"]);
ok("cascata montada no editor funciona",
  compMontada.aplicar(["1", "IPTU", "", "222"]).cnpj_cpf === "222");

// ---------------------------------------------------------------------
// Obrigatorios por tipo de arquivo
//
//   divida ativa   CPF/CNPJ, situacao, vencimento, lancamento e valor
//   lancamentos    CPF/CNPJ, data de lancamento e valor
//   recebimentos   CPF/CNPJ, vencimento e valor (pago por definicao)
// A sigla ja era obrigatoria em todos e segue sendo.
// ---------------------------------------------------------------------
console.log("\nobrigatorios por tipo");

const obrig = (tipo: TipoSada) =>
  camposDoTipo(tipo).filter((c) => c.obrigatorio).map((c) => c.campo).sort().join(",");

ok("divida ativa", obrig("divida_ativa") ===
  "ano_lancto,ano_venc,cnpj_cpf,fase,mes_lancto,mes_venc,sigla,valor", obrig("divida_ativa"));
ok("lancamentos", obrig("lancamentos") ===
  "cnpj_cpf,exercicio,mes_lancto,sigla,valor", obrig("lancamentos"));
ok("recebimentos", obrig("recebimentos") ===
  "ano_venc,cnpj_cpf,mes_venc,sigla,totaldam,valor", obrig("recebimentos"));
ok("recebimentos de divida ativa", obrig("recebimentos_da") === obrig("recebimentos"));

// O DIA nunca bloqueia: ha sistema que exporta a competencia e nao a data.
const recomendados = (tipo: TipoSada) =>
  camposDoTipo(tipo).filter((c) => c.recomendado).map((c) => c.campo).sort().join(",");
ok("dia do vencimento e do lancamento so avisam",
  recomendados("divida_ativa") === "dia_lancto,dia_venc,sequencia", recomendados("divida_ativa"));

// Sem CPF/CNPJ mapeado, o mapa nao passa — em nenhum tipo.
for (const tipo of TIPOS_SADA) {
  const semDoc = { ...(tipo === "divida_ativa" ? DA_COMPLETO : MAPA_PADRAO[tipo]) } as Record<string, unknown>;
  delete semDoc.cnpj_cpf;
  ok(`${tipo}: sem CPF/CNPJ o mapa e recusado`, !validarMapa(tipo, semDoc as never).ok);
}

// Uma coluna de data completa alimenta dia, mes e ano de uma vez — nos dois
// pares de data da divida ativa.
const cabDatas = ["SEQ", "TRIBUTO", "CPF_CNPJ", "SITUACAO", "DATA_VENCIMENTO", "DATA_LANCAMENTO", "VALOR"];
const sugDatas = sugerirMapa("divida_ativa", cabDatas);
const regra = (c: string) => JSON.stringify(sugDatas[c] ?? null);
ok("vencimento: dia", regra("dia_venc") === JSON.stringify({ origem: "DATA_VENCIMENTO", transform: "data_dia" }), regra("dia_venc"));
ok("vencimento: mes", regra("mes_venc") === JSON.stringify({ origem: "DATA_VENCIMENTO", transform: "data_mes" }), regra("mes_venc"));
ok("vencimento: ano", regra("ano_venc") === JSON.stringify({ origem: "DATA_VENCIMENTO", transform: "data_ano" }), regra("ano_venc"));
ok("lancamento: dia", regra("dia_lancto") === JSON.stringify({ origem: "DATA_LANCAMENTO", transform: "data_dia" }), regra("dia_lancto"));
ok("lancamento: ano", regra("ano_lancto") === JSON.stringify({ origem: "DATA_LANCAMENTO", transform: "data_ano" }), regra("ano_lancto"));
ok("o mapa sugerido para esse cabecalho e valido",
  validarMapa("divida_ativa", sugDatas).ok, validarMapa("divida_ativa", sugDatas).erros.join(" "));

const compDatas = compilarMapa("divida_ativa", sugDatas, cabDatas);
const linhaData = compDatas.aplicar(["9", "IPTU", "123", "Pago", "15/03/2019", "02/01/2019", "100,50"]);
ok("data completa vira dia/mes/ano",
  linhaData.dia_venc === 15 && linhaData.mes_venc === 3 && linhaData.ano_venc === 2019
    && linhaData.dia_lancto === 2 && linhaData.mes_lancto === 1 && linhaData.ano_lancto === 2019,
  JSON.stringify(linhaData));

// ---------------------------------------------------------------------
// Situacao: conjunto fixo
// ---------------------------------------------------------------------
console.log("\nsituacao padronizada");

ok("grafias da mesma palavra viram o canonico",
  situacaoCanonica("pago") === "PAGO" && situacaoCanonica("Quitada") === "PAGO"
    && situacaoCanonica("Em Aberto") === "EM ABERTO" && situacaoCanonica("ABERTO") === "EM ABERTO"
    && situacaoCanonica("parcelado") === "PARCELADO" && situacaoCanonica("Cancelada") === "CANCELADO");
// O que exige INTERPRETAR nao e adivinhado: "prescrito" e cancelado? Quem
// decide e uma pessoa, no DE/PARA de valores.
ok("o que exige interpretacao nao e adivinhado",
  situacaoCanonica("PRESCRITO") === null && situacaoCanonica("Ajuizado") === null
    && situacaoCanonica("Pg") === null && situacaoCanonica("") === null && situacaoCanonica(null) === null);
// Valor desconhecido passa COMO VEIO: virar nulo esconderia o problema da
// regra de qualidade, que precisa dele para acusar.
ok("desconhecido nao vira nulo", padronizarSituacao("SUSPENSO") === "SUSPENSO");
ok("conhecido vira canonico", padronizarSituacao("paga") === "PAGO");
ok("conjunto fixo", SITUACOES.join("|") === "PAGO|EM ABERTO|PARCELADO|CANCELADO");

const base3 = { ano: 2024, sequencia: 1, sigla: "IPTU", cnpj_cpf: "123", inscricao: "I", valor: 10, total: 12,
  mes_venc: 3, ano_venc: 2020, mes_lancto: 1, ano_lancto: 2020 };
const qual = (fase: unknown) => analisarQualidade("divida_ativa",
  [{ ano: 2024, registros: [{ ...base3, fase }] }]);
const temBloqueio = (rel: ReturnType<typeof analisarQualidade>, cod: string) =>
  rel.achados.some((a) => a.codigo === cod && a.severidade === "bloqueio");
ok("situacao fora do padrao BLOQUEIA", temBloqueio(qual("SUSPENSO"), "situacao_fora_do_padrao"));
// As QUATRO, uma a uma: a lista aceita pela regra de qualidade e repetida em
// ./import (para aquele modulo nao depender deste), e este laco e o que
// impede as duas de divergirem em silencio.
ok("toda situacao canonica passa na qualidade",
  SITUACOES.every((sit) => !qual(sit).achados.some((a) => a.codigo.startsWith("situacao"))));
// Vazio e dado ruim do ente, nao mapeamento que falta: avisa e deixa importar.
ok("situacao vazia so avisa",
  qual(null).achados.some((a) => a.codigo === "situacao_vazia" && a.severidade === "aviso")
    && !temBloqueio(qual(null), "situacao_fora_do_padrao"));

// Recebimento e pago por definicao: sem coluna, grava PAGO; com coluna, vale
// a coluna.
const recSemFase = { ...MAPA_PADRAO.recebimentos } as Record<string, unknown>;
delete recSemFase.fase;
const compRec = compilarMapa("recebimentos", recSemFase as never, []);
ok("recebimento sem coluna de situacao grava PAGO",
  compRec.aplicar(LINHAS.recebimentos).fase === "PAGO" && compRec.cobertos.includes("fase"));
ok("divida ativa NAO tem padrao: sem coluna, falta",
  compilarMapa("divida_ativa", (() => { const m = { ...DA_COMPLETO } as Record<string, unknown>; delete m.fase; return m as never; })(), [])
    .faltando.includes("fase"));

// Vencimento invalido avisa, nao bloqueia.
const relVenc = analisarQualidade("divida_ativa",
  [{ ano: 2024, registros: [{ ...base3, fase: "PAGO", mes_venc: 13 }] }]);
ok("mes 13 no vencimento avisa",
  relVenc.achados.some((a) => a.codigo === "vencimento_invalido" && a.severidade === "aviso"));

// ---------------------------------------------------------------------
// Datas: so o que existe no calendario
// ---------------------------------------------------------------------
console.log("\ndatas validas");

const dt = (v: unknown) => { const d = parseData(v); return d ? `${d.dia}/${d.mes}/${d.ano}` : null; };
ok("data comum", dt("15/03/2019") === "15/3/2019" && dt("2019-03-15") === "15/3/2019");
ok("ano de dois digitos", dt("15/03/19") === "15/3/2019" && dt("15/03/95") === "15/3/1995");
ok("serial do Excel", dt(45366) === "15/3/2024" && dt("45366") === "15/3/2024");
ok("Date (leitor do servidor, UTC)", dt(new Date(Date.UTC(2024, 2, 15))) === "15/3/2024");
ok("29/02 em ano bissexto existe", dt("29/02/2024") === "29/2/2024");
// O que NAO existe vira nulo, em vez de seguir ate o banco recusar o lote.
ok("00/00/0000", dt("00/00/0000") === null);
ok("31/04", dt("31/04/2024") === null);
ok("29/02 em ano comum", dt("29/02/2023") === null);
ok("formato americano lido como dia/mes", dt("12/25/2023") === null);
ok("dia 45, mes 13", dt("45/13/2024") === null);
ok("Date invalida", dt(new Date("x")) === null);
// "2024" solto nao e serial: virava 16/07/1905.
ok("ano solto nao vira 1905", dt(2024) === null && dt("2024") === null);

ok("transform devolve nulo para data impossivel",
  converter("31/04/2024", "data_dia") === null && converter("31/04/2024", "data_mes") === null
    && converter("31/04/2024", "data_ano") === null);

// Dia e mes vindos de coluna propria nao passam por parseData.
const saneado = sanearDatas({ dia_venc: 0, mes_venc: 13, dia_lancto: 31, mes_lancto: 12, mes_arrec: 99999, ano_venc: 2020 });
ok("fora da faixa vira nulo", saneado.dia_venc === null && saneado.mes_venc === null && saneado.mes_arrec === null);
ok("na faixa fica", saneado.dia_lancto === 31 && saneado.mes_lancto === 12 && saneado.ano_venc === 2020);
ok("nulo continua nulo, campo ausente continua ausente",
  sanearDatas({ dia_venc: null }).dia_venc === null && !("mes_venc" in sanearDatas({ dia_venc: 5 })));

// Tudo o que as restricoes do banco recusam tem de ter virado nulo antes.
const extremos = sanearDatas({ dia_venc: 32, dia_lancto: -1, mes_lancto: 0 });
ok("nada do que o banco recusa chega la",
  extremos.dia_venc === null && extremos.dia_lancto === null && extremos.mes_lancto === null);

// ---------------------------------------------------------------------
console.log(falhas === 0 ? "\nTUDO OK" : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
