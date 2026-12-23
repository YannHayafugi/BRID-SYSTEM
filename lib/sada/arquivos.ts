/**
 * SADA · os quatro arquivos que todo ente precisa mandar.
 *
 * Nenhum é opcional, e a ordem abaixo é a de quem analisa a carteira: o que
 * foi cobrado, o que foi pago, o que ficou devendo, e o que se recuperou do
 * que ficou devendo.
 *
 * Banco: supabase/sada-arquivos-obrigatorios.sql.
 */
import type { TipoSada } from "./import";

export const ARQUIVOS_OBRIGATORIOS: { tipo: TipoSada; rotulo: string; serve: string }[] = [
  {
    tipo: "lancamentos",
    rotulo: "Lançamentos",
    serve: "o que foi cobrado em cada exercício",
  },
  {
    tipo: "recebimentos",
    rotulo: "Recebimentos",
    serve: "o que foi pago em dia — com os lançamentos, dá a inadimplência",
  },
  {
    tipo: "divida_ativa",
    rotulo: "Estoque de dívida ativa",
    serve: "a carteira em aberto: quem deve, quanto e desde quando",
  },
  {
    tipo: "recebimentos_da",
    rotulo: "Recebimentos de dívida ativa",
    serve: "o que se recuperou do estoque — base das curvas e da projeção",
  },
];

/** Uma linha de sada_vw_arquivos_ente. */
export interface ArquivoDoEnte {
  cnpjOrgao: string;
  tipo: TipoSada;
  importado: boolean;
  linhas: number;
  anoInicio: number | null;
  anoFim: number | null;
  ultimaImportacao: string | null;
}

export interface SituacaoArquivo {
  tipo: TipoSada;
  rotulo: string;
  serve: string;
  /** Entes do recorte que já mandaram este arquivo. */
  entesCom: number;
  /** CNPJs que ainda não mandaram — é a lista de cobrança. */
  entesSem: string[];
  linhas: number;
  anoInicio: number | null;
  anoFim: number | null;
}

export interface ResumoArquivos {
  /** Entes do recorte (selecionado um cliente, os CNPJs dele). */
  entes: number;
  arquivos: SituacaoArquivo[];
  /** Entes com os QUATRO arquivos. */
  completos: number;
  /** Total de arquivos em falta, somando os entes. */
  faltando: number;
}

/**
 * Consolida as linhas da view no que a tela mostra.
 *
 * "Completo" é ter os quatro. Não existe ente "quase completo": três
 * arquivos de quatro deixam de fora ou a inadimplência, ou a carteira, ou a
 * recuperação, e qualquer número tirado dali parece inteiro sem ser.
 */
export function resumirArquivos(linhas: ArquivoDoEnte[]): ResumoArquivos {
  const entes = new Set(linhas.map((l) => l.cnpjOrgao));
  const completos = [...entes].filter((cnpj) =>
    ARQUIVOS_OBRIGATORIOS.every(({ tipo }) =>
      linhas.some((l) => l.cnpjOrgao === cnpj && l.tipo === tipo && l.importado),
    ),
  ).length;

  const arquivos = ARQUIVOS_OBRIGATORIOS.map(({ tipo, rotulo, serve }) => {
    const doTipo = linhas.filter((l) => l.tipo === tipo);
    const com = doTipo.filter((l) => l.importado);
    const anosIni = com.map((l) => l.anoInicio).filter((a): a is number => a !== null);
    const anosFim = com.map((l) => l.anoFim).filter((a): a is number => a !== null);
    return {
      tipo,
      rotulo,
      serve,
      entesCom: com.length,
      // Quem não tem linha nenhuma na view também está em falta: a view
      // garante quatro linhas por ente, mas esta função não depende disso.
      entesSem: [...entes]
        .filter((cnpj) => !com.some((l) => l.cnpjOrgao === cnpj))
        .sort(),
      linhas: com.reduce((s, l) => s + l.linhas, 0),
      anoInicio: anosIni.length ? Math.min(...anosIni) : null,
      anoFim: anosFim.length ? Math.max(...anosFim) : null,
    };
  });

  return {
    entes: entes.size,
    arquivos,
    completos,
    faltando: arquivos.reduce((s, a) => s + a.entesSem.length, 0),
  };
}
