/**
 * SADA · DE/PARA — leitura da planilha de referência, fora da thread da tela.
 *
 * A tela só precisa do cabeçalho, dos nomes das abas e de umas poucas linhas
 * de exemplo. Mesmo assim a leitura custa caro: o SheetJS descompacta o .xlsx
 * inteiro antes de olhar qualquer linha — medido no export de 83 MB do
 * T-1138, são 13 segundos. Rodando na thread da interface, são 13 segundos de
 * aba congelada, sem nem conseguir pintar o "Lendo a planilha…".
 *
 * `sheetRows` corta o que é PARSEADO (e com ele a memória cai de gigabytes
 * para dezenas de MB), mas não corta a descompactação. Por isso o trabalho
 * vem para cá: a tela continua respondendo, e quem espera é um worker.
 *
 * Mesmo código do navegador e do servidor para traduzir (lib/sada/depara), de
 * propósito: o que esta tela mostra tem de ser o que a importação vai fazer.
 */
import * as XLSX from "xlsx";
import { compilarMapa, valoresDistintos, type CampoValor, type Mapa, type PreviaDeAba,
} from "@/lib/sada/depara";
import { linhaVazia, type TipoSada } from "@/lib/sada/import";
import {
  ateUltimaLinha, celulas, conferidorUtf8, decodificador, decodificarTexto,
  ehPlanilhaBinaria, previaDeTexto, separador,
} from "@/lib/sada/texto";

/** Linhas por aba na montagem do mapa: cabeçalho + exemplos. */
const LINHAS_PREVIEW = 200;
/**
 * Linhas por aba ao listar os valores que o ente usa.
 *
 * Sigla e fase são um punhado de valores distintos e aparecem logo nas
 * primeiras linhas; ler o arquivo todo para isso custaria minutos e gigabytes.
 * A tela diz que é amostra.
 */
const LINHAS_VALORES = 20000;
/** Teto de valores distintos devolvidos: acima disso a coluna mapeada não é
 *  de tributo nem de situação, e a tela travaria desenhando a lista. */
const LIMITE_DISTINTOS = 500;

/** Só o conteúdo interessa: sem estilo, sem formatação numérica, esparso. */
const LEITURA = {
  type: "array",
  dense: true,
  cellText: false,
  cellNF: false,
  cellStyles: false,
} as const;

export type ParaPlanilhaWorker =
  | { acao: "preview"; arquivo: ArrayBuffer }
  | {
      /** Arquivo de TEXTO inteiro, lido em fluxo: vem o File, não os bytes. */
      acao: "valores_texto";
      arquivo: Blob;
      tipo: TipoSada;
      mapa: Mapa;
      campo: CampoValor;
    }
  | {
      acao: "valores";
      arquivo: ArrayBuffer;
      tipo: TipoSada;
      mapa: Mapa;
      cabecalho: string[];
      campo: CampoValor;
      /** As abas que a importação vai ler. `null` = todas. */
      abas: string[] | null;
    };

export type DoPlanilhaWorker =
  | {
      tipo: "preview"; nomesAbas: string[]; abaLida: string; cabecalho: string[]; amostra: unknown[][];
      /** Cabeçalho e amostra de CADA aba com dados: a tela escolhe qual serve
       *  de referência. Vazio em arquivo de texto. */
      previas: PreviaDeAba[];
      /** Arquivo de texto (CSV/TXT): não tem abas, e o ano vem de uma coluna. */
      texto: boolean;
    }
  /** `limitePorAba` nulo = o arquivo foi lido inteiro. */
  | { tipo: "valores"; distintos: string[]; lidas: number; limitePorAba: number | null }
  | { tipo: "erro"; mensagem: string };

const avisar = (m: DoPlanilhaWorker) => (self as unknown as Worker).postMessage(m);

function preview(arquivo: ArrayBuffer): DoPlanilhaWorker {
  const bytes = new Uint8Array(arquivo);
  if (!ehPlanilhaBinaria(bytes)) {
    // A tela manda só o começo do arquivo: aparar na última quebra de linha
    // evita ler uma linha pela metade e errar a codificação.
    const { cabecalho, amostra } = previaDeTexto(decodificarTexto(ateUltimaLinha(bytes)));
    if (cabecalho.length === 0) throw new Error("O arquivo está vazio.");
    return { tipo: "preview", nomesAbas: [], abaLida: "", cabecalho, amostra, previas: [], texto: true };
  }
  const wb = XLSX.read(arquivo, { ...LEITURA, sheetRows: LINHAS_PREVIEW });
  const abas = wb.SheetNames.map((nome) => {
    const m = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nome], { header: 1, raw: false });
    return { nome, linhas: (m as unknown[][]).filter((r) => !linhaVazia(r)) };
  }).filter((a) => a.linhas.length > 0);

  if (abas.length === 0) throw new Error("A planilha não tem nenhuma aba com dados.");

  const previas = abas.map((a) => ({
    nome: a.nome,
    cabecalho: (a.linhas[0] ?? []).map((c) => String(c ?? "").trim()),
    amostra: a.linhas.slice(1, 6),
  }));
  return {
    tipo: "preview",
    nomesAbas: abas.map((a) => a.nome),
    abaLida: previas[0].nome,
    cabecalho: previas[0].cabecalho,
    amostra: previas[0].amostra,
    previas,
    texto: false,
  };
}

function valores(msg: Extract<ParaPlanilhaWorker, { acao: "valores" }>): DoPlanilhaWorker {
  const wb = XLSX.read(msg.arquivo, { ...LEITURA, sheetRows: LINHAS_VALORES });
  const comp = compilarMapa(msg.tipo, msg.mapa, msg.cabecalho);

  const registros: Record<string, unknown>[] = [];
  // Só as abas que a importação vai ler. As outras têm outro desenho, e lidas
  // com o mapa desta devolveriam como "tributo" o que estiver naquela posição.
  const entram = msg.abas ? new Set(msg.abas) : null;
  for (const nome of wb.SheetNames) {
    if (entram && !entram.has(nome)) { delete wb.Sheets[nome]; continue; }
    const m = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nome], { header: 1, raw: false }) as unknown[][];
    for (const l of m.slice(1)) {
      if (!linhaVazia(l)) registros.push(comp.aplicar(l));
    }
    // Solta a aba antes de ler a próxima: as duas representações convivendo é
    // que fazem a memória crescer.
    delete wb.Sheets[nome];
  }

  return {
    tipo: "valores",
    distintos: valoresDistintos(registros, msg.campo),
    lidas: registros.length,
    limitePorAba: LINHAS_VALORES,
  };
}

/**
 * Valores distintos de um arquivo de texto INTEIRO.
 *
 * Em fluxo, sem montar o arquivo na memória: um CSV de prefeitura passa
 * fácil de 100 MB. Duas passadas — a primeira só decide a codificação, que a
 * letra acentuada pode denunciar em qualquer linha. Ler tudo é o que
 * dispensa o "se a sigla só aparece no fim, digite à mão" da planilha.
 */
async function valoresDeTexto(msg: Extract<ParaPlanilhaWorker, { acao: "valores_texto" }>): Promise<DoPlanilhaWorker> {
  const conferidor = conferidorUtf8();
  for (const leitor = msg.arquivo.stream().getReader(); ;) {
    const { done, value } = await leitor.read();
    if (done) break;
    conferidor.alimentar(value);
  }
  const dec = decodificador(conferidor.resultado());

  const vistos = new Set<string>();
  let resto = "";
  let sep = ";";
  let comp: ReturnType<typeof compilarMapa> | null = null;
  let lidas = 0;
  const linha = (l: string) => {
    if (l.trim() === "") return;
    if (!comp) {
      sep = separador(l);
      comp = compilarMapa(msg.tipo, msg.mapa, celulas(l, sep).map((c) => c.trim()));
      return;
    }
    lidas++;
    const v = comp.aplicar(celulas(l, sep))[msg.campo];
    if (v !== null && v !== undefined && String(v).trim() !== "") vistos.add(String(v).trim());
  };
  for (const leitor = msg.arquivo.stream().getReader(); ;) {
    const { done, value } = await leitor.read();
    const pedaco = resto + (done ? dec.decode() : dec.decode(value, { stream: true }));
    const partes = pedaco.split(/\r?\n/);
    resto = done ? "" : partes.pop() ?? "";
    for (const l of partes) linha(l);
    if (done) break;
  }

  return {
    tipo: "valores",
    distintos: Array.from(vistos).sort((a, b) => a.localeCompare(b, "pt-BR")).slice(0, LIMITE_DISTINTOS),
    lidas,
    limitePorAba: null,
  };
}

self.onmessage = async (e: MessageEvent<ParaPlanilhaWorker>) => {
  try {
    const m = e.data;
    avisar(
      m.acao === "preview" ? preview(m.arquivo)
        : m.acao === "valores_texto" ? await valoresDeTexto(m)
        : valores(m),
    );
  } catch (err) {
    avisar({ tipo: "erro", mensagem: (err as Error).message || "Falha ao ler a planilha." });
  }
};
