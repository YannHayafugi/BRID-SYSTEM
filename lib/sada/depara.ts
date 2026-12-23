/**
 * SADA · DE/PARA — tradução entre a planilha que o ente manda e as colunas
 * das tabelas sada_*. Isomórfico: o navegador usa para converter a planilha,
 * o servidor para validar o mapa antes de gravar.
 *
 * O importador antigo lia por posição fixa (`mapearLinha` em ./import). Aqui
 * a leitura passa a ser declarada: o mapa diz, para cada campo de destino, de
 * onde o valor sai. Sem mapa cadastrado o importador usa MAPA_PADRAO, que
 * reproduz exatamente o layout posicional histórico — ente antigo não quebra.
 */
import { TipoSada } from "./import";

// =====================================================================
// Tipos
// =====================================================================

/** Tipo natural do campo de destino — define a conversão quando o mapa não
 *  declara um `transform` explícito. */
export type TipoDado = "texto" | "int" | "num" | "data";

/**
 * Conversões disponíveis. `data_mes` e `data_ano` existem porque vários entes
 * mandam uma única coluna de data onde o destino tem mes_/ano_ separados —
 * duas regras apontam para a MESMA coluna de origem com transforms diferentes.
 *
 * Novos transforms entram aqui e em `converter()` sem migração de banco: o
 * mapa guarda o nome como string.
 */
export type Transform =
  | "texto" | "int" | "num" | "data"
  | "data_dia" | "data_mes" | "data_ano";

/** Um degrau: uma coluna da planilha, ou um valor fixo. */
export type RegraSimples =
  | { origem: string | number; transform?: Transform }
  | { constante: string | number | null };

/**
 * De onde sai o valor de um campo de destino.
 *
 * `cascata` tenta os degraus NA ORDEM e fica no primeiro que der valor. É
 * para o caso comum de ente que batiza a mesma informação de dois jeitos —
 * `CPF_CNPJ` numa exportação, `DOC_CONTRIBUINTE` noutra — ou que preenche
 * uma coluna só em parte das linhas.
 *
 * "Deu valor" é `!= null`, não é "é verdadeiro": zero e a string "0" são
 * valores legítimos e param a cascata. Testar por veracidade faria um
 * principal de R$ 0,00 cair para o degrau seguinte, trocando calado um valor
 * certo por outro.
 *
 * Degrau cuja coluna não existe na planilha é PULADO, não é erro — é
 * exatamente para isso que a cascata serve. Só quando nenhum degrau resolve
 * é que o campo conta como sem origem.
 */
export type RegraMapa = RegraSimples | { cascata: RegraSimples[] };

/** campo de destino -> regra. Campo ausente do mapa entra como null. */
export type Mapa = Record<string, RegraMapa>;

/**
 * De onde sai o ano de cada linha:
 *   ano_no_nome     — o nome da aba é o ano (2015, 2016…), formato histórico
 *   abas_escolhidas — o usuário escolhe as abas e diz o ano de cada uma
 *   ano_na_coluna   — o ano sai de uma COLUNA, linha a linha (campo `ano` do
 *                     mapa). É o caso de quem manda tudo numa aba só, ou cujas
 *                     abas separam outra coisa (mês, tributo, unidade).
 */
export type AbasModo = "ano_no_nome" | "abas_escolhidas" | "ano_na_coluna";

export interface AbaEscolhida {
  nome: string;
  /** Em `ano_na_coluna` não é usado (o ano vem da linha); fica 0. */
  ano: number;
}

export interface DeParaSalvo {
  cnpj_orgao: string;
  tipo: TipoSada;
  abas_modo: AbasModo;
  abas: AbaEscolhida[] | null;
  mapa: Mapa;
  observacao?: string | null;
  /** Campos obrigatórios dispensados NESTE mapa. Ver `camposDoTipo`. */
  campos_opcionais?: string[];
}

export function ehConstante(r: RegraMapa): r is { constante: string | number | null } {
  return Object.prototype.hasOwnProperty.call(r, "constante");
}

export function ehCascata(r: RegraMapa): r is { cascata: RegraSimples[] } {
  return Array.isArray((r as { cascata?: unknown }).cascata);
}

/**
 * Os degraus de uma regra, seja ela cascata ou não.
 *
 * Existe para o resto do módulo tratar os dois casos pelo mesmo caminho: uma
 * regra simples é uma cascata de um degrau só. Sem isto, cada lugar que lê
 * um mapa precisaria do seu próprio `if`, e o que esquecesse passaria a
 * ignorar cascatas em silêncio.
 */
export function degraus(r: RegraMapa): RegraSimples[] {
  return ehCascata(r) ? r.cascata : [r];
}

/** O que a tela faz com um degrau. */
export type AcaoCascata =
  | { tipo: "definir"; i: number; regra: RegraSimples }
  | { tipo: "mover"; i: number; passo: -1 | 1 }
  | { tipo: "remover"; i: number }
  | { tipo: "adicionar"; regra?: RegraSimples };

/**
 * Aplica uma ação do editor de cascata e devolve a regra resultante.
 *
 * Mora aqui, e não na tela, para poder ser testada: um editor cujas mexidas
 * só existem dentro de um componente React só se confere abrindo o navegador,
 * e esta tela fica atrás de login.
 *
 * Duas regras de forma que a função garante, e que são a razão de ela
 * existir:
 *
 *   · cascata de um degrau só NÃO é cascata — volta a ser regra simples, para
 *     o mapa salvo não guardar uma forma que não significa nada;
 *   · remover o último degrau é recusado — o campo ficaria sem origem nenhuma,
 *     e a saída disso é "não mapear", no seletor de cima.
 *
 * Índice fora da faixa não faz nada, em vez de estourar: a tela e o mapa
 * podem discordar por um instante depois de uma remoção.
 */
export function aplicarNaCascata(r: RegraMapa, acao: AcaoCascata): RegraMapa {
  const lista = [...degraus(r)];

  switch (acao.tipo) {
    case "definir":
      if (acao.i < 0 || acao.i >= lista.length) return r;
      lista[acao.i] = acao.regra;
      break;
    case "mover": {
      const alvo = acao.i + acao.passo;
      if (acao.i < 0 || acao.i >= lista.length || alvo < 0 || alvo >= lista.length) return r;
      [lista[acao.i], lista[alvo]] = [lista[alvo], lista[acao.i]];
      break;
    }
    case "remover":
      if (lista.length <= 1 || acao.i < 0 || acao.i >= lista.length) return r;
      lista.splice(acao.i, 1);
      break;
    case "adicionar":
      lista.push(acao.regra ?? { origem: "" });
      break;
  }

  return lista.length === 1 ? lista[0] : { cascata: lista };
}

// =====================================================================
// Situação do crédito — conjunto fixo
// =====================================================================

/**
 * Os valores que a situação pode ter depois de importada.
 *
 * Fixo de propósito: "pago" precisa significar a mesma coisa em todo ente
 * para que estoque e recuperação sejam somáveis. Cada prefeitura escreve do
 * seu jeito ("Pg", "Quitado", "Liq."); a tradução é feita no DE/PARA de
 * valores, e o que não for traduzido BLOQUEIA a importação — ver a regra
 * `situacao_fora_do_padrao` em ./import.
 */
export const SITUACOES = ["PAGO", "EM ABERTO", "PARCELADO", "CANCELADO"] as const;
export type Situacao = (typeof SITUACOES)[number];

/**
 * Grafias que são a MESMA palavra, só com outra caixa, gênero ou acento.
 * Curto de propósito: tudo o que exige interpretar — "prescrito" é cancelado?
 * "ajuizado" é em aberto? — fica de fora e vai para o DE/PARA de valores,
 * onde alguém decide. Adivinhar aqui mudaria a carteira sem ninguém ver.
 */
const GRAFIAS_SITUACAO: Record<string, Situacao> = {
  pago: "PAGO", paga: "PAGO", quitado: "PAGO", quitada: "PAGO",
  emaberto: "EM ABERTO", aberto: "EM ABERTO", aberta: "EM ABERTO",
  parcelado: "PARCELADO", parcelada: "PARCELADO", emparcelamento: "PARCELADO",
  cancelado: "CANCELADO", cancelada: "CANCELADO",
};

/** A situação canônica de um valor, ou null quando ele não é reconhecido. */
export function situacaoCanonica(v: unknown): Situacao | null {
  if (v === null || v === undefined) return null;
  return GRAFIAS_SITUACAO[normalizar(v)] ?? null;
}

/**
 * O que os importadores gravam na situação, depois do DE/PARA de valores.
 *
 * Valor reconhecido vira o canônico. Valor NÃO reconhecido passa como veio:
 * trocá-lo por nulo esconderia o problema, e é justamente por ele continuar
 * ali que a regra de qualidade consegue acusar e dizer qual foi.
 */
export function padronizarSituacao(v: unknown): unknown {
  return situacaoCanonica(v) ?? v;
}

// =====================================================================
// Catálogo de campos de destino
//
// `sinonimos` alimenta a auto-detecção pelo cabeçalho. São palpites: até
// termos planilhas reais de clientes diferentes, a lista tende a errar e o
// usuário corrige na tela. Ampliar aqui é o ajuste mais barato do módulo.
// =====================================================================

export interface CampoDestino {
  campo: string;
  rotulo: string;
  tipo: TipoDado;
  /** Sem ele a importação não faz sentido — bloqueia o salvamento do mapa. */
  obrigatorio?: boolean;
  /** Não bloqueia, mas a tela avisa quando fica sem origem. */
  recomendado?: boolean;
  /**
   * Valor gravado quando o mapa NÃO traz regra para o campo.
   *
   * Existe para a situação nos arquivos de recebimento: quem está num arquivo
   * de pagamentos está pago por definição, e exigir do ente uma coluna
   * dizendo isso seria pedir o óbvio. Uma regra no mapa sempre vence o padrão.
   */
  padrao?: string;
  sinonimos: string[];
}

const CHAVE: CampoDestino = {
  campo: "sequencia",
  rotulo: "Sequência (chave que liga as tabelas)",
  tipo: "int",
  recomendado: true,
  sinonimos: ["sequencia", "seq", "nrsequencia", "numsequencia", "idtitulo", "codigo", "nrtitulo",
    "codlancamento", "codigolancamento", "nrlancamento", "numlancamento", "idlancamento"],
};

const IDENTIFICACAO: CampoDestino[] = [
  CHAVE,
  {
    campo: "sigla",
    rotulo: "Sigla do tributo",
    tipo: "texto",
    obrigatorio: true,
    sinonimos: ["sigla", "tributo", "codtributo", "receita", "codreceita", "especie", "abreviatura"],
  },
  {
    campo: "inscricao",
    rotulo: "Inscrição",
    tipo: "texto",
    sinonimos: ["inscricao", "inscricaoimobiliaria", "inscricaocadastral", "cadastro", "matricula", "imovel"],
  },
  {
    campo: "cnpj_cpf",
    rotulo: "CNPJ/CPF do contribuinte",
    tipo: "texto",
    // Obrigatório em todos os tipos: sem saber de quem é o crédito não há
    // devedor, nem concentração, nem cruzamento entre os arquivos.
    obrigatorio: true,
    sinonimos: ["cnpjcpf", "cpfcnpj", "cnpj", "cpf", "documento", "doc", "contribuinte", "nrdocumento"],
  },
  {
    campo: "descricao",
    rotulo: "Descrição",
    tipo: "texto",
    sinonimos: ["descricao", "historico", "complemento", "observacao", "nome", "razaosocial"],
  },
  {
    campo: "fase",
    rotulo: "Situação (pago, em aberto, parcelado, cancelado)",
    tipo: "texto",
    sinonimos: ["fase", "situacao", "status", "estagio", "etapa", "situacaodivida", "sit"],
  },
];

/**
 * Data de vencimento, em três campos.
 *
 * O OBRIGATÓRIO É TER O VENCIMENTO, não tê-lo com o dia: mês e ano bloqueiam,
 * o dia só avisa. Há sistema de prefeitura que exporta a competência e não a
 * data, e barrá-lo deixaria o ente sem importação nenhuma. O preço de ficar
 * sem o dia é a data de inscrição sair marcada como aproximada (ver
 * ./inscricao).
 *
 * Uma coluna de data completa alimenta os três de uma vez, com os transforms
 * data_dia, data_mes e data_ano — é o que a detecção automática monta.
 */
const VENCIMENTO: CampoDestino[] = [
  {
    campo: "dia_venc",
    rotulo: "Dia de vencimento",
    tipo: "int",
    recomendado: true,
    sinonimos: ["diavenc", "diavencimento", "diavcto"],
  },
  {
    campo: "mes_venc",
    rotulo: "Mês de vencimento",
    tipo: "int",
    obrigatorio: true,
    sinonimos: ["mesvenc", "mesvencimento", "mesven", "mesvcto"],
  },
  {
    campo: "ano_venc",
    rotulo: "Ano de vencimento",
    tipo: "int",
    obrigatorio: true,
    sinonimos: ["anovenc", "anovencimento", "anoven", "anovcto", "exerciciovenc"],
  },
];

/** Data de lançamento na dívida ativa. Mesma regra do vencimento. */
const LANCAMENTO_NA_DA: CampoDestino[] = [
  {
    campo: "dia_lancto",
    rotulo: "Dia do lançamento",
    tipo: "int",
    recomendado: true,
    sinonimos: ["dialancto", "dialancamento"],
  },
  {
    campo: "mes_lancto",
    rotulo: "Mês do lançamento",
    tipo: "int",
    obrigatorio: true,
    sinonimos: ["meslancto", "meslancamento"],
  },
  {
    campo: "ano_lancto",
    rotulo: "Ano do lançamento",
    tipo: "int",
    obrigatorio: true,
    sinonimos: ["anolancto", "anolancamento", "exerciciolancamento"],
  },
];

/** Marca como obrigatórios, numa cópia, os campos citados. */
const exigindo = (lista: CampoDestino[], campos: string[]): CampoDestino[] =>
  lista.map((c) => (campos.includes(c.campo) ? { ...c, obrigatorio: true } : c));

/** Dá valor padrão, numa cópia, ao campo citado. */
const comPadrao = (lista: CampoDestino[], campo: string, padrao: string): CampoDestino[] =>
  lista.map((c) => (c.campo === campo ? { ...c, padrao } : c));

const VALORES_RECEBIMENTO: CampoDestino[] = [
  { campo: "valor", rotulo: "Valor principal", tipo: "num", obrigatorio: true, sinonimos: ["valor", "vlprincipal", "principal", "vloriginal", "vlr"] },
  { campo: "vlam", rotulo: "Atualização monetária (VLAM)", tipo: "num", sinonimos: ["vlam", "atualizacao", "correcao", "atualizacaomonetaria"] },
  { campo: "vljm", rotulo: "Juros de mora (VLJM)", tipo: "num", sinonimos: ["vljm", "juros", "jurosmora"] },
  { campo: "vlmm", rotulo: "Multa de mora (VLMM)", tipo: "num", sinonimos: ["vlmm", "multa", "multamora"] },
  { campo: "vldesc", rotulo: "Desconto", tipo: "num", sinonimos: ["vldesc", "desconto", "vldesconto"] },
  { campo: "vlel", rotulo: "VLEL", tipo: "num", sinonimos: ["vlel"] },
  {
    campo: "totaldam",
    rotulo: "Total do DAM",
    tipo: "num",
    obrigatorio: true,
    sinonimos: ["totaldam", "total", "vltotal", "valortotal", "vlpago", "totalpago", "vlrrecebido", "valorrecebido", "vlrecebido", "sumvlrrecebido"],
  },
  { campo: "mes_arrec", rotulo: "Mês da arrecadação", tipo: "int", sinonimos: ["mesarrec", "mesarrecadacao", "mespagto", "mespagamento"] },
  { campo: "ano_arrec", rotulo: "Ano da arrecadação", tipo: "int", sinonimos: ["anoarrec", "anoarrecadacao", "anopagto", "anopagamento", "exercicioarrec"] },
];

/**
 * Ano da linha. Só existe no modo `ano_na_coluna`: nos outros o ano vem da
 * aba, e um mapeamento aqui seria sobrescrito sem aviso.
 */
export const CAMPO_ANO: CampoDestino = {
  campo: "ano",
  rotulo: "Ano / exercício da linha",
  tipo: "int",
  obrigatorio: true,
  // "anoinscricao" e "safra": nos arquivos de dívida ativa o ano da linha é a
  // safra de inscrição, e é assim que os entes costumam chamar a coluna.
  sinonimos: ["ano", "exercicio", "anoexercicio", "competencia", "anoreferencia", "anocompetencia", "anoinscricao", "safra"],
};

export const CAMPOS_DESTINO: Record<TipoSada, CampoDestino[]> = {
  // Os cinco da regra: CPF/CNPJ, situação, vencimento, lançamento e valor —
  // mais a sigla, que já era obrigatória e segue sendo (sem ela não há
  // categoria nem regra tributária por tributo).
  divida_ativa: [
    ...exigindo(IDENTIFICACAO, ["fase"]),
    ...VENCIMENTO,
    ...LANCAMENTO_NA_DA,
    { campo: "valor", rotulo: "Valor principal", tipo: "num", obrigatorio: true, sinonimos: ["valor", "vlprincipal", "principal", "vloriginal", "vlr"] },
    { campo: "atualizacao", rotulo: "Atualização monetária", tipo: "num", sinonimos: ["atualizacao", "correcao", "vlam", "atualizacaomonetaria"] },
    { campo: "juros", rotulo: "Juros", tipo: "num", sinonimos: ["juros", "vljm", "jurosmora"] },
    { campo: "multa", rotulo: "Multa", tipo: "num", sinonimos: ["multa", "vlmm", "multamora"] },
    { campo: "total", rotulo: "Total", tipo: "num", sinonimos: ["total", "vltotal", "valortotal", "totalgeral"] },
  ],
  lancamentos: [
    ...IDENTIFICACAO,
    // A data de lançamento aqui é dia + mês + exercício: o ano do lançamento
    // É o exercício, e a coluna já existia com esse nome.
    { campo: "dia_lancto", rotulo: "Dia do lançamento", tipo: "int", recomendado: true, sinonimos: ["dialancto", "dialancamento", "dia"] },
    { campo: "mes_lancto", rotulo: "Mês do lançamento", tipo: "int", obrigatorio: true, sinonimos: ["meslancto", "meslancamento", "mes"] },
    { campo: "exercicio", rotulo: "Exercício (ano do lançamento)", tipo: "int", obrigatorio: true, sinonimos: ["exercicio", "anoexercicio", "ano", "competencia"] },
    { campo: "valor", rotulo: "Valor do lançamento", tipo: "num", obrigatorio: true, sinonimos: ["valor", "vlr", "vllancado", "vllancamento"] },
  ],
  // Recebimento é pago por definição: a situação não precisa de coluna.
  recebimentos: [
    ...comPadrao(IDENTIFICACAO, "fase", "PAGO"),
    { campo: "data_contrato", rotulo: "Data do contrato", tipo: "texto", sinonimos: ["datacontrato", "dtcontrato", "contrato"] },
    ...VENCIMENTO,
    ...VALORES_RECEBIMENTO,
  ],
  recebimentos_da: [
    ...comPadrao(IDENTIFICACAO, "fase", "PAGO"),
    { campo: "data_contrato", rotulo: "Data do contrato", tipo: "texto", sinonimos: ["datacontrato", "dtcontrato", "contrato"] },
    ...VENCIMENTO,
    ...VALORES_RECEBIMENTO,
  ],
};

/**
 * Campos de destino que valem para um mapa.
 *
 * `opcionais` são campos obrigatórios DISPENSADOS naquele mapa (coluna
 * sada_depara.campos_opcionais): há ente cujo sistema não exporta a coluna, e
 * barrar por isso deixava o cliente sem importação nenhuma. A dispensa nunca é
 * global — é sempre de um mapa.
 */
export function camposDoTipo(
  tipo: TipoSada,
  abasModo: AbasModo = "ano_no_nome",
  opcionais: string[] = [],
): CampoDestino[] {
  const base = abasModo === "ano_na_coluna"
    ? [CAMPO_ANO, ...CAMPOS_DESTINO[tipo]]
    : CAMPOS_DESTINO[tipo];
  if (opcionais.length === 0) return base;
  const dispensados = new Set(opcionais);
  return base.map((c) =>
    c.obrigatorio && dispensados.has(c.campo)
      ? { ...c, obrigatorio: false, recomendado: true }
      : c,
  );
}

/** Campos que o tipo exige e que NÃO podem ser dispensados. O ano é um deles
 *  quando vem de coluna: sem ele a linha não tem como ser gravada. */
export function podeDispensar(campo: string): boolean {
  return campo !== "ano";
}

// =====================================================================
// Conversões
// =====================================================================

/** Marcas de acento decompostas pelo NFD (U+0300–U+036F). */
const ACENTOS = new RegExp("[\u0300-\u036f]", "g");

/** Normaliza cabeçalho para comparação: minúsculo, sem acento, só alfanumérico. */
export function normalizar(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(ACENTOS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Chave de comparação do DE/PARA de valores: sem acento, maiúsculo, sem pontuação. */
export function chaveValor(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(ACENTOS, "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
}

const NULOS = new Set(["", "NULL", "N/A", "-", "--"]);

export function texto(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return NULOS.has(s.toUpperCase()) ? null : s;
}

/**
 * Número tolerante ao formato de origem. Aceita "260.01" (o formato que os
 * arquivos atuais usam), "1.234,56" (pt-BR), "1234,56" e "(1.234,56)" como
 * negativo contábil. A detecção é por conteúdo, então o usuário não precisa
 * declarar o formato no mapa.
 */
export function numero(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (NULOS.has(s.toUpperCase())) return null;

  let negativo = false;
  if (/^\(.*\)$/.test(s)) {
    negativo = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/\s/g, "").replace(/r\$/i, "");
  if (s.startsWith("-")) {
    negativo = true;
    s = s.slice(1);
  }

  const temVirgula = s.includes(",");
  const temPonto = s.includes(".");
  if (temVirgula && temPonto) {
    // o separador decimal é o que aparece por último
    s = s.lastIndexOf(",") > s.lastIndexOf(".")
      ? s.replace(/\./g, "").replace(",", ".")
      : s.replace(/,/g, "");
  } else if (temVirgula) {
    s = s.replace(",", ".");
  }

  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negativo ? -n : n;
}

export function inteiro(v: unknown): number | null {
  const n = numero(v);
  return n === null ? null : Math.trunc(n);
}

export interface DataPartes {
  ano: number;
  mes: number;
  dia: number;
}

/** Serial do Excel: dias desde 1899-12-30 (o "bug" de 1900 já embutido). */
function serialExcel(n: number): DataPartes | null {
  if (n < 1 || n > 60000) return null;
  const ms = Math.round((n - 25569) * 86400000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return { ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate() };
}

/**
 * Só devolve data que EXISTE no calendário.
 *
 * `00/00/0000`, `31/04/2024`, `29/02/2023` e `12/25/2023` (formato americano
 * lido como dia/mês) viravam dia 0, mês 25, e seguiam até o banco, que
 * recusava o lote inteiro com um erro que não dizia qual linha. Data que não
 * existe é dado inválido: vira nulo aqui, a linha entra na qualidade como
 * "ausente ou inválido", e o lote importa.
 */
function dataValida(d: DataPartes): DataPartes | null {
  if (!Number.isInteger(d.ano) || d.ano < 1900 || d.ano > 2200) return null;
  if (!Number.isInteger(d.mes) || d.mes < 1 || d.mes > 12) return null;
  const diasNoMes = new Date(Date.UTC(d.ano, d.mes, 0)).getUTCDate();
  if (!Number.isInteger(d.dia) || d.dia < 1 || d.dia > diasNoMes) return null;
  return d;
}

/**
 * Serial do Excel, só quando plausível como data. Abaixo de 10.000 (maio de
 * 1927) é quase certamente outra coisa — um "2024" solto, por exemplo, que
 * lido como serial virava 16/07/1905.
 */
function serialPlausivel(n: number): DataPartes | null {
  return n >= 10_000 ? serialExcel(n) : null;
}

/** Aceita aaaa-mm-dd, dd/mm/aaaa, dd-mm-aa, serial do Excel e Date. */
export function parseData(v: unknown): DataPartes | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") { const d = serialPlausivel(v); return d ? dataValida(d) : null; }
  // O leitor do servidor entrega célula de data como Date, em UTC.
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return dataValida({ ano: v.getUTCFullYear(), mes: v.getUTCMonth() + 1, dia: v.getUTCDate() });
  }

  const s = String(v).trim();
  if (NULOS.has(s.toUpperCase())) return null;

  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return dataValida({ ano: +m[1], mes: +m[2], dia: +m[3] });

  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s);
  if (m) {
    let ano = +m[3];
    if (ano < 100) ano += ano < 50 ? 2000 : 1900;
    return dataValida({ ano, mes: +m[2], dia: +m[1] });
  }

  // planilha pode trazer só o serial como string
  if (/^\d+(\.\d+)?$/.test(s)) { const d = serialPlausivel(Number(s)); return d ? dataValida(d) : null; }
  return null;
}

const CAMPOS_DE_DIA = ["dia_venc", "dia_lancto"];
const CAMPOS_DE_MES = ["mes_venc", "mes_lancto", "mes_arrec"];

/**
 * Dia e mês fora da faixa viram nulo — também quando vêm de coluna própria
 * ("MES" = 13), caso em que não passam por `parseData`.
 *
 * Os dois importadores chamam isto antes de gravar. Sem isso o valor chegava
 * ao banco, a restrição da coluna recusava, e o lote inteiro caía por causa
 * de uma linha.
 */
export function sanearDatas(reg: Record<string, unknown>): Record<string, unknown> {
  const fora = (v: unknown, max: number) =>
    v !== null && v !== undefined && !(typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max);
  for (const c of CAMPOS_DE_DIA) if (c in reg && fora(reg[c], 31)) reg[c] = null;
  for (const c of CAMPOS_DE_MES) if (c in reg && fora(reg[c], 12)) reg[c] = null;
  return reg;
}

function iso(d: DataPartes): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.ano}-${p(d.mes)}-${p(d.dia)}`;
}

/** Aplica o transform. `data` devolve ISO (aaaa-mm-dd), que o Postgres aceita
 *  sem depender do DateStyle da sessão. */
export function converter(v: unknown, t: Transform): unknown {
  switch (t) {
    case "int": return inteiro(v);
    case "num": return numero(v);
    case "data": { const d = parseData(v); return d ? iso(d) : null; }
    case "data_mes": { const d = parseData(v); return d ? d.mes : null; }
    case "data_dia": { const d = parseData(v); return d ? d.dia : null; }
    case "data_ano": { const d = parseData(v); return d ? d.ano : null; }
    default: return texto(v);
  }
}

const TRANSFORM_PADRAO: Record<TipoDado, Transform> = {
  texto: "texto",
  int: "int",
  num: "num",
  data: "data",
};

// =====================================================================
// Mapa padrão (layout posicional histórico)
//
// Reproduz `mapearLinha` de ./import campo a campo, inclusive tratando
// data_contrato como texto puro. É o fallback de quem nunca cadastrou
// DE/PARA — trocar o comportamento aqui altera importações que hoje funcionam.
// =====================================================================

function posicional(campos: string[]): Mapa {
  const m: Mapa = {};
  campos.forEach((c, i) => { m[c] = { origem: i }; });
  return m;
}

const COLUNAS_RECEBIMENTO = [
  "sequencia", "sigla", "inscricao", "cnpj_cpf", "descricao", "fase", "data_contrato",
  "mes_venc", "ano_venc", "valor", "vlam", "vljm", "vlmm", "vldesc", "vlel",
  "totaldam", "mes_arrec", "ano_arrec",
];

export const MAPA_PADRAO: Record<TipoSada, Mapa> = {
  divida_ativa: posicional([
    "sequencia", "sigla", "inscricao", "cnpj_cpf", "descricao", "fase",
    "mes_venc", "ano_venc", "valor", "atualizacao", "juros", "multa", "total",
  ]),
  lancamentos: posicional([
    "sequencia", "sigla", "inscricao", "cnpj_cpf", "descricao", "fase",
    "mes_lancto", "exercicio", "valor",
  ]),
  recebimentos: posicional(COLUNAS_RECEBIMENTO),
  recebimentos_da: posicional(COLUNAS_RECEBIMENTO),
};

// =====================================================================
// Compilação — o mapa vira uma função por linha
//
// A planilha pode ter centenas de milhares de linhas, então a resolução
// origem->índice acontece UMA vez, aqui, e não a cada célula.
// =====================================================================

export interface MapaCompilado {
  aplicar(linha: unknown[]): Record<string, unknown>;
  /** Campos obrigatórios cuja origem não existe no cabeçalho. */
  faltando: string[];
  /** Origens declaradas no mapa que não foram achadas na planilha. */
  origensAusentes: string[];
  /** Campos recomendados sem origem (ex.: sequencia) — só avisa. */
  semRecomendado: string[];
  /**
   * Campos que este mapa realmente preenche.
   *
   * Quem verifica a qualidade precisa saber a diferença entre "o ente mandou
   * a coluna vazia" e "o arquivo não tem essa coluna": sem isso, um export sem
   * inscrição rende um aviso por linha — 1,4 milhão deles no T-1138 — e o
   * ruído esconde os achados que importam.
   */
  cobertos: string[];
}

/** nome normalizado da coluna -> índice. Primeira ocorrência vence. */
export function indexarCabecalho(cabecalho: unknown[]): Map<string, number> {
  const idx = new Map<string, number>();
  cabecalho.forEach((c, i) => {
    const k = normalizar(c);
    if (k && !idx.has(k)) idx.set(k, i);
  });
  return idx;
}

export function compilarMapa(
  tipo: TipoSada,
  mapa: Mapa,
  cabecalho: unknown[],
  opts: { abasModo?: AbasModo; opcionais?: string[] } = {},
): MapaCompilado {
  const idx = indexarCabecalho(cabecalho);
  const campos = camposDoTipo(tipo, opts.abasModo ?? "ano_no_nome", opts.opcionais ?? []);
  const porNome = new Map(campos.map((c) => [c.campo, c]));

  type Passo = { campo: string; ler: (l: unknown[]) => unknown };
  const passos: Passo[] = [];
  const faltando: string[] = [];
  const origensAusentes: string[] = [];
  const semRecomendado: string[] = [];

  for (const def of campos) {
    const regra = mapa[def.campo];
    if (!regra) {
      if (def.padrao !== undefined) {
        const valor = converter(def.padrao, TRANSFORM_PADRAO[def.tipo]);
        passos.push({ campo: def.campo, ler: () => valor });
        continue;
      }
      if (def.obrigatorio) faltando.push(def.campo);
      else if (def.recomendado) semRecomendado.push(def.campo);
      continue;
    }

    // Regra simples é tratada como cascata de um degrau só: um caminho para
    // os dois casos, em vez de um `if` que alguém esquece de repetir.
    const padrao = TRANSFORM_PADRAO[def.tipo];
    const leitores: ((l: unknown[]) => unknown)[] = [];
    const naoAchados: string[] = [];

    for (const d of degraus(regra)) {
      if (ehConstante(d)) {
        const valor = converter(d.constante, padrao);
        leitores.push(() => valor);
        continue;
      }
      const pos = typeof d.origem === "number"
        ? d.origem
        : idx.get(normalizar(d.origem)) ?? -1;
      if (pos < 0) {
        naoAchados.push(String(d.origem));
        continue;
      }
      const t = d.transform ?? padrao;
      leitores.push((l) => converter(l[pos], t));
    }

    if (leitores.length === 0) {
      // Numa cascata, só reportamos as colunas ausentes quando NENHUMA
      // resolveu. Avisar de cada alternativa que faltou encheria a tela de
      // ruído justamente no caso em que a cascata funcionou como devia.
      origensAusentes.push(...naoAchados);
      if (def.obrigatorio) faltando.push(def.campo);
      else if (def.recomendado) semRecomendado.push(def.campo);
      continue;
    }

    passos.push({
      campo: def.campo,
      ler: leitores.length === 1
        ? leitores[0]
        : (l) => {
            for (const ler of leitores) {
              const v = ler(l);
              // `!= null` de propósito: zero é valor, não é ausência.
              if (v !== null && v !== undefined) return v;
            }
            return null;
          },
    });
  }

  // Campos do mapa que não pertencem ao tipo — ignorados, mas vale sinalizar.
  for (const campo of Object.keys(mapa)) {
    if (!porNome.has(campo)) origensAusentes.push(`campo desconhecido: ${campo}`);
  }

  return {
    faltando,
    origensAusentes,
    semRecomendado,
    // Um passo por campo que o mapa preenche — é exatamente o que `aplicar`
    // vai escrever no registro.
    cobertos: passos.map((p) => p.campo),
    aplicar(linha: unknown[]) {
      const out: Record<string, unknown> = {};
      for (const p of passos) out[p.campo] = p.ler(linha);
      return out;
    },
  };
}

// =====================================================================
// DE/PARA de valores (sigla, fase)
// =====================================================================

export type CampoValor = "sigla" | "fase";

export interface ParValor {
  campo: CampoValor;
  valor_origem: string;
  valor_canonico: string;
}

export interface TabelaValores {
  aplicar(campo: CampoValor, valor: unknown): unknown;
}

/** Indexa os pares por (campo, valor normalizado). Valor sem par passa direto. */
export function compilarValores(pares: ParValor[]): TabelaValores {
  const idx = new Map<string, string>();
  for (const p of pares) idx.set(`${p.campo}\u0000${chaveValor(p.valor_origem)}`, p.valor_canonico);
  return {
    aplicar(campo, valor) {
      if (valor === null || valor === undefined) return valor;
      return idx.get(`${campo}\u0000${chaveValor(valor)}`) ?? valor;
    },
  };
}

/** Valores distintos encontrados na planilha para um campo — alimenta a tela
 *  de DE/PARA de valores, que precisa listar o que o ente realmente usa. */
export function valoresDistintos(
  registros: Record<string, unknown>[],
  campo: CampoValor,
  limite = 200,
): string[] {
  const vistos = new Set<string>();
  for (const r of registros) {
    const v = r[campo];
    if (v === null || v === undefined || String(v).trim() === "") continue;
    vistos.add(String(v).trim());
    if (vistos.size >= limite) break;
  }
  return Array.from(vistos).sort((a, b) => a.localeCompare(b, "pt-BR"));
}

// =====================================================================
// Auto-detecção
// =====================================================================

/** Coeficiente de Dice sobre bigramas — 1 = idêntico. */
function similaridade(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigramas = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const ma = bigramas(a), mb = bigramas(b);
  let comuns = 0;
  for (const [g, n] of ma) comuns += Math.min(n, mb.get(g) ?? 0);
  return (2 * comuns) / (a.length - 1 + b.length - 1);
}

const LIMIAR = 0.72;

/** Cabeçalho e primeiras linhas de uma aba da planilha de referência. */
export interface PreviaDeAba {
  nome: string;
  cabecalho: string[];
  amostra: unknown[][];
}

/**
 * Qual aba serve de referência para montar o mapa: a que tem mais colunas
 * reconhecidas para aquele tipo de arquivo.
 *
 * A primeira aba do arquivo não serve de regra. Planilha de prefeitura
 * costuma abrir com resumos e tabelas dinâmicas e deixar os dados nas
 * últimas abas; lendo a primeira, nenhuma coluna era reconhecida e a tela
 * mandava ajustar tudo à mão. No empate fica a primeira, que é o formato
 * histórico (uma aba por ano, todas iguais).
 */
export function escolherAbaDeReferencia(tipo: TipoSada, abasModo: AbasModo, previas: PreviaDeAba[]): number {
  let melhor = 0, pontos = -1;
  previas.forEach((p, i) => {
    // Conta nos dois modos: a coluna do ano só existe como campo em
    // `ano_na_coluna`, e uma aba não pode perder por estar no outro modo.
    const n = Math.max(
      Object.keys(sugerirMapa(tipo, p.cabecalho, abasModo, p.amostra)).length,
      Object.keys(sugerirMapa(tipo, p.cabecalho, "ano_na_coluna", p.amostra)).length,
    );
    if (n > pontos) { melhor = i; pontos = n; }
  });
  return melhor;
}

/**
 * Sugere um mapa a partir do cabeçalho da planilha. Casa por sinônimo exato
 * primeiro; sobrando campo e coluna, tenta similaridade. Cada coluna é usada
 * no máximo uma vez, EXCETO quando dois campos mes_/ano_ apontam para a mesma
 * coluna de data — caso em que os transforms data_mes/data_ano são aplicados.
 *
 * É um chute assistido: a tela existe para o usuário revisar antes de salvar.
 */
export function sugerirMapa(
  tipo: TipoSada,
  cabecalho: unknown[],
  abasModo: AbasModo = "ano_no_nome",
  /** Primeiras linhas do arquivo, na ordem do cabeçalho. Quando vêm, o
   *  CONTEÚDO desempata o que o nome da coluna não decide. */
  amostra: unknown[][] = [],
): Mapa {
  const campos = camposDoTipo(tipo, abasModo);
  const colunas = cabecalho.map((c, i) => ({ i, bruto: String(c ?? "").trim(), norm: normalizar(c) }))
    .filter((c) => c.norm !== "");
  const usadas = new Set<number>();
  const mapa: Mapa = {};

  /**
   * Uma coluna chamada "documento" pode ser o CPF/CNPJ ou um código interno
   * do cadastro do ente. Pelo nome não dá para saber; pelo conteúdo, dá: CPF
   * e CNPJ têm 11 e 14 dígitos (9 a 14 contando zero à esquerda perdido em
   * coluna numérica). Sem amostra, não há o que conferir e a coluna passa.
   */
  const serveAoCampo = (campo: string, i: number) => {
    if (campo !== "cnpj_cpf") return true;
    const vals = amostra.map((l) => String(l?.[i] ?? "").trim()).filter((v) => v !== "");
    if (vals.length === 0) return true;
    const doc = vals.filter((v) => {
      const d = v.replace(/\D/g, "");
      return d.length >= 9 && d.length <= 14;
    }).length;
    return doc * 2 >= vals.length;
  };

  // 1) sinônimo exato
  for (const def of campos) {
    const alvo = new Set([normalizar(def.campo), ...def.sinonimos.map(normalizar)]);
    const achou = colunas.find((c) => !usadas.has(c.i) && alvo.has(c.norm) && serveAoCampo(def.campo, c.i));
    if (achou) {
      mapa[def.campo] = { origem: achou.bruto };
      usadas.add(achou.i);
    }
  }

  // 2) par mes_/ano_ alimentado por UMA coluna de data.
  //
  // Roda ANTES da similaridade de propósito: "Data Vencimento" normaliza para
  // "datavencimento", que é parecido demais com o sinônimo "mesvencimento" —
  // a similaridade consumia a coluna para mes_venc e deixava ano_venc órfão,
  // sem transform nenhum. Resolvendo o par primeiro, a coluna de data já sai
  // daqui marcada como usada e com os dois transforms corretos.
  // O primeiro elemento é o campo do DIA, quando o tipo tem um: a mesma
  // coluna passa a alimentar os três. Sem isso a detecção jogaria o dia fora
  // justamente no caso em que o ente o mandou.
  const PARES: [string | null, string, string, string[]][] = [
    ["dia_venc", "mes_venc", "ano_venc", ["datavencimento", "dtvencimento", "vencimento", "dtvenc", "datavenc"]],
    [null, "mes_arrec", "ano_arrec", ["dataarrecadacao", "dtarrecadacao", "arrecadacao", "datapagamento", "dtpagto", "datapagto"]],
    ["dia_lancto", "mes_lancto", "exercicio", ["datalancamento", "dtlancamento", "lancamento", "datalancto"]],
    ["dia_lancto", "mes_lancto", "ano_lancto", ["datalancamento", "dtlancamento", "lancamento", "datalancto"]],
  ];
  for (const [campoDia, campoMes, campoAno, pistas] of PARES) {
    const temMes = campos.some((c) => c.campo === campoMes);
    const temAno = campos.some((c) => c.campo === campoAno);
    if (!temMes || !temAno) continue;
    if (mapa[campoMes] && mapa[campoAno]) continue;

    const col = colunas.find((c) => !usadas.has(c.i) &&
      (pistas.includes(c.norm) || pistas.some((p) => similaridade(p, c.norm) >= LIMIAR)));
    if (!col) continue;

    if (!mapa[campoMes]) mapa[campoMes] = { origem: col.bruto, transform: "data_mes" };
    if (!mapa[campoAno]) mapa[campoAno] = { origem: col.bruto, transform: "data_ano" };
    if (campoDia && campos.some((c) => c.campo === campoDia) && !mapa[campoDia]) {
      mapa[campoDia] = { origem: col.bruto, transform: "data_dia" };
    }
    usadas.add(col.i);
  }

  // 3) similaridade, para o que sobrou
  for (const def of campos) {
    if (mapa[def.campo]) continue;
    const alvos = [normalizar(def.campo), ...def.sinonimos.map(normalizar)];
    let melhor: { i: number; bruto: string; score: number } | null = null;
    for (const c of colunas) {
      if (usadas.has(c.i) || !serveAoCampo(def.campo, c.i)) continue;
      const score = Math.max(...alvos.map((a) => similaridade(a, c.norm)));
      if (score >= LIMIAR && (!melhor || score > melhor.score)) {
        melhor = { i: c.i, bruto: c.bruto, score };
      }
    }
    if (melhor) {
      mapa[def.campo] = { origem: melhor.bruto };
      usadas.add(melhor.i);
    }
  }

  // 4) arquivo sem sigla curta: o nome do tributo está na descrição. A mesma
  //    coluna alimenta os dois campos, e o DE/PARA de valores reduz o texto
  //    longo à sigla. Melhor que deixar o campo obrigatório sem origem.
  const desc = mapa.descricao;
  if (!mapa.sigla && campos.some((c) => c.campo === "sigla") && desc && !ehCascata(desc) && !ehConstante(desc)) {
    mapa.sigla = { origem: desc.origem };
  }

  return mapa;
}

// =====================================================================
// Validação (usada na tela e de novo no servidor, antes de gravar)
// =====================================================================

export interface ValidacaoMapa {
  ok: boolean;
  erros: string[];
  avisos: string[];
}

export function validarMapa(
  tipo: TipoSada,
  mapa: Mapa,
  opts: { abasModo?: AbasModo; opcionais?: string[] } = {},
): ValidacaoMapa {
  const campos = camposDoTipo(tipo, opts.abasModo ?? "ano_no_nome", opts.opcionais ?? []);
  const porNome = new Map(campos.map((c) => [c.campo, c]));
  const erros: string[] = [];
  const avisos: string[] = [];

  for (const def of campos) {
    const r = mapa[def.campo];
    if (!r) {
      if (def.obrigatorio) erros.push(`"${def.rotulo}" é obrigatório e está sem origem.`);
      else if (def.recomendado) avisos.push(`"${def.rotulo}" ficou sem origem.`);
      continue;
    }
    if (ehCascata(r) && r.cascata.length === 0) {
      erros.push(`"${def.rotulo}" tem uma cascata sem nenhum degrau.`);
      continue;
    }

    const lista = degraus(r);
    lista.forEach((d, i) => {
      if (ehConstante(d)) {
        // Valor fixo não-vazio sempre resolve, então nada depois dele é
        // alcançado. Não é erro — é quase sempre engano de montagem.
        if (d.constante !== null && String(d.constante) !== "" && i < lista.length - 1) {
          avisos.push(
            `"${def.rotulo}": o valor fixo não é o último degrau, então os ` +
            "seguintes nunca serão usados.",
          );
        }
        return;
      }
      if (typeof d.origem === "string" && d.origem.trim() === "") {
        erros.push(`"${def.rotulo}" tem origem vazia.`);
      }
      if (typeof d.origem === "number" && (!Number.isInteger(d.origem) || d.origem < 0)) {
        erros.push(`"${def.rotulo}" tem índice de coluna inválido.`);
      }
    });

    // Repetir a mesma coluna na cascata não quebra nada, mas significa que
    // quem montou achou que estava pondo uma alternativa e não pôs.
    const origens = lista
      .filter((d): d is { origem: string | number; transform?: Transform } => !ehConstante(d))
      .map((d) => `${normalizar(String(d.origem))}|${d.transform ?? ""}`);
    if (new Set(origens).size !== origens.length) {
      avisos.push(`"${def.rotulo}" repete a mesma origem na cascata.`);
    }
  }

  for (const campo of Object.keys(mapa)) {
    if (!porNome.has(campo)) erros.push(`Campo "${campo}" não existe em ${tipo}.`);
  }

  if (!mapa.sequencia) {
    avisos.push(
      "Sem a coluna de sequência os dados importam normalmente, mas a análise " +
      "de recuperação por título fica indisponível para este ente.",
    );
  }

  return { ok: erros.length === 0, erros, avisos };
}
