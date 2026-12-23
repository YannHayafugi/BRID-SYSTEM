/**
 * SADA · status das quatro planilhas, por cliente.
 *
 * Três perguntas por arquivo, na ordem em que se cobra um ente:
 *
 *   1. Foi enviado?
 *   2. Com que qualidade — quantas linhas vieram com dado obrigatório em branco?
 *   3. Quais linhas? (sai em planilha, para devolver ao ente)
 *
 * Aqui mora a montagem das duas primeiras, sem banco nem rede, para poder ser
 * testada. A terceira é app/api/sada/status/faltantes.
 *
 * Banco: supabase/sada-status-planilhas.sql.
 */
import { ARQUIVOS_OBRIGATORIOS, type ArquivoDoEnte } from "./arquivos";
import type { TipoSada } from "./import";

/**
 * Um dado obrigatório, como o ente o enxerga.
 *
 * `colunas` são os campos do DE/PARA que o compõem: "vencimento" é mês E ano,
 * e para quem vai corrigir a planilha isso é uma coisa só. Há teste que
 * confere esta lista contra os obrigatórios do catálogo.
 */
export interface CampoFaltante {
  /** Chave no jsonb `campos` de sada_mv_faltantes e sufixo de `falta_*`. */
  campo: string;
  rotulo: string;
  colunas: string[];
}

const CPF: CampoFaltante = { campo: "cnpj_cpf", rotulo: "CPF/CNPJ", colunas: ["cnpj_cpf"] };
const SIGLA: CampoFaltante = { campo: "sigla", rotulo: "Tributo", colunas: ["sigla"] };
const VALOR: CampoFaltante = { campo: "valor", rotulo: "Valor", colunas: ["valor"] };
const VENCIMENTO: CampoFaltante = {
  campo: "vencimento", rotulo: "Data de vencimento", colunas: ["mes_venc", "ano_venc"],
};
const TOTAL_PAGO: CampoFaltante = { campo: "total_pago", rotulo: "Total pago", colunas: ["totaldam"] };

const RECEBIMENTO = [CPF, SIGLA, VENCIMENTO, VALOR, TOTAL_PAGO];

export const CAMPOS_FALTANTES: Record<TipoSada, CampoFaltante[]> = {
  divida_ativa: [
    CPF, SIGLA,
    { campo: "situacao", rotulo: "Situação", colunas: ["fase"] },
    VENCIMENTO,
    { campo: "lancamento", rotulo: "Data de lançamento", colunas: ["mes_lancto", "ano_lancto"] },
    VALOR,
  ],
  lancamentos: [
    CPF, SIGLA,
    { campo: "lancamento", rotulo: "Data de lançamento", colunas: ["mes_lancto", "exercicio"] },
    VALOR,
  ],
  recebimentos: RECEBIMENTO,
  recebimentos_da: RECEBIMENTO,
};

/** Uma linha de sada_mv_faltantes. */
export interface FaltantesDoEnte {
  cnpjOrgao: string;
  tipo: TipoSada;
  base: number;
  comFalta: number;
  campos: Record<string, number>;
}

/**
 * - nao_enviado: nenhum CNPJ do cliente mandou
 * - parcial:     parte dos CNPJs mandou (só acontece em cliente com mais de um)
 * - com_faltas:  todos mandaram, mas há linha com dado obrigatório em branco
 * - ok:          todos mandaram e nenhuma linha falta nada
 */
export type EstadoPlanilha = "nao_enviado" | "parcial" | "com_faltas" | "ok";

export interface StatusPlanilha {
  tipo: TipoSada;
  rotulo: string;
  estado: EstadoPlanilha;
  /** CNPJs do cliente que mandaram este arquivo. */
  cnpjsCom: number;
  /** CNPJs que ainda não mandaram. */
  cnpjsSem: string[];
  linhas: number;
  anoInicio: number | null;
  anoFim: number | null;
  ultimaImportacao: string | null;
  /** Linhas com ao menos um dado obrigatório em branco. */
  comFalta: number;
  /**
   * Percentual de linhas completas, com uma casa. NULO quando não há linha:
   * arquivo não enviado não é "0% completo", é sem medida.
   */
  pctCompletas: number | null;
  /** Só os campos com ao menos uma falta, do pior para o melhor. */
  campos: { campo: string; rotulo: string; qtd: number }[];
}

export interface StatusCliente {
  /** Id do cliente, ou null para CNPJ que ainda não foi vinculado a nenhum. */
  id: string | null;
  nome: string;
  cnpjs: string[];
  planilhas: StatusPlanilha[];
  /** As quatro enviadas por todos os CNPJs e sem nenhuma linha faltando dado. */
  completo: boolean;
  /** Soma das linhas com falta nas quatro — é o tamanho da devolução. */
  linhasComFalta: number;
}

export interface ClienteDoStatus {
  id: string;
  nome: string;
  cnpjs: string[];
}

/**
 * Percentual de linhas completas, ARREDONDADO PARA BAIXO.
 *
 * Para baixo de propósito: 999.999 linhas boas em um milhão dão 99,9999%, e
 * o arredondamento comum mostraria "100,0%" ao lado de "1 linha com falta".
 * Com o piso, só é 100% o que é 100%.
 */
export function pctCompletas(base: number, comFalta: number): number | null {
  if (base <= 0) return null;
  return Math.floor((1000 * (base - comFalta)) / base) / 10;
}

function statusDoArquivo(
  tipo: TipoSada,
  rotulo: string,
  cnpjs: string[],
  arquivos: ArquivoDoEnte[],
  faltantes: FaltantesDoEnte[],
): StatusPlanilha {
  const doTipo = arquivos.filter((a) => a.tipo === tipo && a.importado && cnpjs.includes(a.cnpjOrgao));
  const enviaram = new Set(doTipo.map((a) => a.cnpjOrgao));
  const cnpjsSem = cnpjs.filter((c) => !enviaram.has(c)).sort();

  const falt = faltantes.filter((f) => f.tipo === tipo && cnpjs.includes(f.cnpjOrgao));
  const base = falt.reduce((s, f) => s + f.base, 0);
  const comFalta = falt.reduce((s, f) => s + f.comFalta, 0);

  const campos = CAMPOS_FALTANTES[tipo]
    .map(({ campo, rotulo: r }) => ({
      campo,
      rotulo: r,
      qtd: falt.reduce((s, f) => s + (f.campos[campo] ?? 0), 0),
    }))
    .filter((c) => c.qtd > 0)
    .sort((a, b) => b.qtd - a.qtd);

  const anosIni = doTipo.map((a) => a.anoInicio).filter((a): a is number => a !== null);
  const anosFim = doTipo.map((a) => a.anoFim).filter((a): a is number => a !== null);
  const datas = doTipo.map((a) => a.ultimaImportacao).filter((d): d is string => !!d).sort();

  // A ordem dos testes é a da gravidade: quem não mandou nada não tem
  // qualidade a medir, e quem mandou em parte tem um problema maior do que
  // linha em branco.
  const estado: EstadoPlanilha =
    enviaram.size === 0 ? "nao_enviado"
    : cnpjsSem.length > 0 ? "parcial"
    : comFalta > 0 ? "com_faltas"
    : "ok";

  return {
    tipo, rotulo, estado,
    cnpjsCom: enviaram.size,
    cnpjsSem,
    linhas: doTipo.reduce((s, a) => s + a.linhas, 0),
    anoInicio: anosIni.length ? Math.min(...anosIni) : null,
    anoFim: anosFim.length ? Math.max(...anosFim) : null,
    ultimaImportacao: datas.length ? datas[datas.length - 1] : null,
    comFalta,
    pctCompletas: pctCompletas(base, comFalta),
    campos,
  };
}

/** Status de um conjunto de CNPJs tratado como um cliente só. */
export function statusDoConjunto(
  id: string | null,
  nome: string,
  cnpjs: string[],
  arquivos: ArquivoDoEnte[],
  faltantes: FaltantesDoEnte[],
): StatusCliente {
  const planilhas = ARQUIVOS_OBRIGATORIOS.map(({ tipo, rotulo }) =>
    statusDoArquivo(tipo, rotulo, cnpjs, arquivos, faltantes));
  return {
    id, nome, cnpjs, planilhas,
    completo: planilhas.every((p) => p.estado === "ok"),
    linhasComFalta: planilhas.reduce((s, p) => s + p.comFalta, 0),
  };
}

/**
 * Monta o status de cada cliente e, depois deles, o de cada CNPJ que tem dado
 * na base mas ainda não foi vinculado a cliente nenhum.
 *
 * Os sem vínculo entram de propósito: é planilha que alguém já importou, e
 * escondê-la porque falta um cadastro faria a tela parecer mais vazia do que
 * a base está.
 *
 * Cliente sem CNPJ vinculado fica de fora — não há como saber o que é dele.
 */
export function montarStatus(
  clientes: ClienteDoStatus[],
  arquivos: ArquivoDoEnte[],
  faltantes: FaltantesDoEnte[],
): StatusCliente[] {
  const vinculados = new Set(clientes.flatMap((c) => c.cnpjs));

  const dosClientes = clientes
    .filter((c) => c.cnpjs.length > 0)
    .map((c) => statusDoConjunto(c.id, c.nome, [...c.cnpjs].sort(), arquivos, faltantes))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  const soltos = [...new Set(arquivos.filter((a) => a.importado).map((a) => a.cnpjOrgao))]
    .filter((cnpj) => !vinculados.has(cnpj))
    .sort()
    .map((cnpj) => statusDoConjunto(null, `CNPJ ${cnpj} (sem cliente vinculado)`, [cnpj], arquivos, faltantes));

  return [...dosClientes, ...soltos];
}

/** Texto de "o que falta" de uma linha, a partir dos booleanos `falta_*`. */
export function descreverFaltas(tipo: TipoSada, linha: Record<string, unknown>): string {
  return CAMPOS_FALTANTES[tipo]
    .filter(({ campo }) => linha[`falta_${campo}`] === true)
    .map(({ rotulo }) => rotulo)
    .join("; ");
}

// ---------------------------------------------------------------------
// Planilha de devolução: as linhas com dado obrigatório em branco
// ---------------------------------------------------------------------

/** No máximo isto por aba. Acima, a aba avisa que foi cortada e o resumo traz o total. */
export const LIMITE_LINHAS_POR_ABA = 50_000;

/** View de onde saem as linhas de cada arquivo. Constante: nunca vem do usuário. */
export const VIEW_OBRIGATORIOS: Record<TipoSada, string> = {
  divida_ativa: "sada_vw_obrigatorios_divida_ativa",
  lancamentos: "sada_vw_obrigatorios_lancamentos",
  recebimentos: "sada_vw_obrigatorios_recebimentos",
  recebimentos_da: "sada_vw_obrigatorios_recebimentos_da",
};

export interface ColunaPlanilha { titulo: string; largura: number }

const COL = {
  ente: { titulo: "CNPJ do ente", largura: 18 },
  aba: { titulo: "Aba (ano)", largura: 10 },
  seq: { titulo: "Sequência", largura: 14 },
  tributo: { titulo: "Tributo", largura: 12 },
  inscricao: { titulo: "Inscrição", largura: 20 },
  doc: { titulo: "CPF/CNPJ", largura: 20 },
  situacao: { titulo: "Situação", largura: 14 },
  venc: { titulo: "Vencimento", largura: 13 },
  lancto: { titulo: "Lançamento", largura: 13 },
  valor: { titulo: "Valor", largura: 14 },
  pago: { titulo: "Total pago", largura: 14 },
  arrec: { titulo: "Arrecadação", largura: 13 },
  falta: { titulo: "O que falta", largura: 44 },
} satisfies Record<string, ColunaPlanilha>;

export function colunasDaPlanilha(tipo: TipoSada): ColunaPlanilha[] {
  if (tipo === "divida_ativa") {
    return [COL.ente, COL.aba, COL.seq, COL.tributo, COL.inscricao, COL.doc, COL.situacao,
      COL.venc, COL.lancto, COL.valor, COL.falta];
  }
  if (tipo === "lancamentos") {
    return [COL.ente, COL.aba, COL.seq, COL.tributo, COL.inscricao, COL.doc, COL.lancto,
      COL.valor, COL.falta];
  }
  return [COL.ente, COL.aba, COL.seq, COL.tributo, COL.inscricao, COL.doc, COL.venc,
    COL.valor, COL.pago, COL.arrec, COL.falta];
}

/**
 * Data como o ente a lê, com o que houver: dia/mês/ano, mês/ano, ou só o
 * pedaço que veio. Pedaço solto aparece de propósito — "ano 2019" numa linha
 * marcada como sem vencimento mostra ao ente que faltou o mês, não a data
 * inteira.
 */
export function dataLegivel(dia: unknown, mes: unknown, ano: unknown): string {
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  const d = n(dia), m = n(mes), a = n(ano);
  const dois = (x: number) => String(x).padStart(2, "0");
  if (m !== null && a !== null) return d !== null ? `${dois(d)}/${dois(m)}/${a}` : `${dois(m)}/${a}`;
  if (a !== null) return `ano ${a}`;
  if (m !== null) return `mês ${dois(m)}`;
  return "";
}

/** Número do banco (numeric e bigint chegam como texto) ou vazio. */
function numero(v: unknown): number | string {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  // Sequência acima de 2^53 perderia dígitos como número: vai como texto.
  return Number.isSafeInteger(n) || !Number.isInteger(n) ? n : String(v);
}

const texto = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Uma linha da view, na ordem de `colunasDaPlanilha(tipo)`. */
export function linhaDaPlanilha(tipo: TipoSada, r: Record<string, unknown>): (string | number)[] {
  const comum = [texto(r.cnpj_orgao), numero(r.ano), numero(r.sequencia), texto(r.sigla),
    texto(r.inscricao), texto(r.cnpj_cpf)];
  const falta = descreverFaltas(tipo, r);
  if (tipo === "divida_ativa") {
    return [...comum, texto(r.fase), dataLegivel(r.dia_venc, r.mes_venc, r.ano_venc),
      dataLegivel(r.dia_lancto, r.mes_lancto, r.ano_lancto), numero(r.valor), falta];
  }
  if (tipo === "lancamentos") {
    return [...comum, dataLegivel(r.dia_lancto, r.mes_lancto, r.exercicio), numero(r.valor), falta];
  }
  return [...comum, dataLegivel(r.dia_venc, r.mes_venc, r.ano_venc), numero(r.valor),
    numero(r.totaldam), dataLegivel(null, r.mes_arrec, r.ano_arrec), falta];
}

/** "Sim", "Não" ou "Parcial (2 de 3 CNPJs)". */
export function enviadaLegivel(p: StatusPlanilha): string {
  if (p.estado === "nao_enviado") return "Não";
  if (p.estado === "parcial") return `Parcial (${p.cnpjsCom} de ${p.cnpjsCom + p.cnpjsSem.length} CNPJs)`;
  return "Sim";
}
