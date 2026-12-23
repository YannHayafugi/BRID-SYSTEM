/**
 * Regras de conversão e mapeamento das planilhas do SADA — isomórficas
 * (usadas no navegador para parsear o .xlsx e no servidor para validar).
 * Cabeçalho por posição, idêntico em todos os anos (validado na modelagem).
 */
export type TipoSada = "divida_ativa" | "lancamentos" | "recebimentos" | "recebimentos_da";

export const TIPOS_SADA: TipoSada[] = [
  "divida_ativa",
  "lancamentos",
  "recebimentos",
  "recebimentos_da",
];

export const TABELA_SADA: Record<TipoSada, string> = {
  divida_ativa: "sada_divida_ativa",
  lancamentos: "sada_lancamentos",
  recebimentos: "sada_recebimentos",
  recebimentos_da: "sada_recebimentos_da",
};

export const ROTULO_TIPO: Record<TipoSada, string> = {
  divida_ativa: "Dívida Ativa (estoque)",
  lancamentos: "Lançamentos",
  recebimentos: "Recebimentos",
  recebimentos_da: "Recebimentos DA",
};

/** '260.01' → 260.01 ; '0.00' → 0 ; 'NULL'|''|null → null */
export function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (s === "" || s.toUpperCase() === "NULL") return null;
  const n = Number(s.replace(/\s/g, ""));
  return Number.isFinite(n) ? n : null;
}
export function int(v: unknown): number | null {
  const n = num(v);
  return n === null ? null : Math.trunc(n);
}
export function txt(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" || s.toUpperCase() === "NULL" ? null : s;
}

export interface BaseLinha {
  cnpj_orgao: string;
  ano: number;
}

/** Mapeia uma linha (array de células, sem cabeçalho) para o registro da
 * tabela correspondente. NÃO inclui importacao_id (o servidor injeta). */
export function mapearLinha(tipo: TipoSada, r: unknown[], base: BaseLinha): Record<string, unknown> {
  switch (tipo) {
    case "divida_ativa":
      return {
        ...base, sequencia: int(r[0]), sigla: txt(r[1]), inscricao: txt(r[2]), cnpj_cpf: txt(r[3]),
        descricao: txt(r[4]), fase: txt(r[5]), mes_venc: int(r[6]), ano_venc: int(r[7]),
        valor: num(r[8]), atualizacao: num(r[9]), juros: num(r[10]), multa: num(r[11]), total: num(r[12]),
      };
    case "lancamentos":
      return {
        ...base, sequencia: int(r[0]), sigla: txt(r[1]), inscricao: txt(r[2]), cnpj_cpf: txt(r[3]),
        descricao: txt(r[4]), fase: txt(r[5]), mes_lancto: int(r[6]), exercicio: int(r[7]), valor: num(r[8]),
      };
    default: // recebimentos e recebimentos_da: 18 colunas iguais
      return {
        ...base, sequencia: int(r[0]), sigla: txt(r[1]), inscricao: txt(r[2]), cnpj_cpf: txt(r[3]),
        descricao: txt(r[4]), fase: txt(r[5]), data_contrato: txt(r[6]), mes_venc: int(r[7]),
        ano_venc: int(r[8]), valor: num(r[9]), vlam: num(r[10]), vljm: num(r[11]), vlmm: num(r[12]),
        vldesc: num(r[13]), vlel: num(r[14]), totaldam: num(r[15]), mes_arrec: int(r[16]), ano_arrec: int(r[17]),
      };
  }
}

/** Linha "vazia" (todas as células nulas/em branco) — deve ser ignorada. */
export function linhaVazia(r: unknown[]): boolean {
  return r.every((v) => v === null || v === undefined || String(v).trim() === "");
}

// =====================================================================
// Qualidade dos dados na origem — roda ANTES de abrir o lote de importação.
//
// `bloqueio` reprova a planilha inteira; `aviso` só informa. A calibragem
// segue o que a base real já contém (ver view sada_vw_qualidade): CNPJ/CPF
// zerado e total nulo são comuns nos arquivos do ente e NÃO podem barrar a
// carga — viram aviso. Bloqueio fica para o que quebra as junções e para
// planilha trocada, caso em que importar destruiria a vigência do lote
// anterior sem nada correto para pôr no lugar.
//
// A análise roda sobre registros JÁ TRADUZIDOS pelo DE/PARA (lib/sada/depara),
// e não sobre a linha crua: com layout variável por cliente, "a coluna 8 é o
// valor" deixou de ser verdade. A detecção de planilha trocada, que antes
// comparava a contagem de colunas, virou "campo obrigatório sem origem" —
// informada por quem compilou o mapa.
// =====================================================================

export type Severidade = "bloqueio" | "aviso";

export interface RegraQualidade {
  codigo: string;
  rotulo: string;
  severidade: Severidade;
  /**
   * Campo de destino que a regra julga.
   *
   * Regra cujo campo o mapa NÃO cobre é pulada. A diferença importa: "o ente
   * mandou a coluna vazia" é um achado; "o arquivo não tem essa coluna" é
   * cadastro, e render um aviso por linha — 1,4 milhão deles no export do
   * T-1138, que não traz inscrição — só serve para esconder o que importa.
   * A tela passa a dizer, uma vez, quais campos o mapa não cobre.
   *
   * Sem `campo` a regra vale sempre (ex.: linha inteira repetida).
   */
  campo?: string;
  /** true quando a linha apresenta o problema. */
  falha: (r: Record<string, unknown>) => boolean;
}

const vazio = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

const mesValido = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 12;
const anoValido = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 1980 && v <= 2100;

/**
 * Data em mês + ano, julgada só quando o mapa cobre os dois campos (a guarda
 * `in` evita reprovar quem montou o registro de outro jeito).
 */
const dataFaltando = (r: Record<string, unknown>, mes: string, ano: string) =>
  (mes in r || ano in r) && !(mesValido(r[mes]) && anoValido(r[ano]));

/** Situações aceitas — repetidas aqui para este módulo não importar ./depara. */
const SITUACOES_ACEITAS = new Set(["PAGO", "EM ABERTO", "PARCELADO", "CANCELADO"]);
const naoPositivo = (v: unknown) => v === null || v === undefined || Number(v) <= 0;
const docZerado = (v: unknown) =>
  vazio(v) || /^0+$/.test(String(v).replace(/\D/g, ""));

/** Regras comuns a todas as planilhas. */
const REGRAS_COMUNS: RegraQualidade[] = [
  {
    // Era bloqueio quando todo ente mandava o mesmo layout. Com DE/PARA há
    // cliente cujo sistema simplesmente não exporta essa chave — barrar
    // impediria a importação inteira. Sem ela os dados entram e todas as
    // views atuais funcionam (nenhuma usa sequencia); o que fica de fora é a
    // recuperação por título, que cruza as tabelas por essa coluna.
    codigo: "sequencia_nula",
    campo: "sequencia",
    rotulo: "Sequência vazia (sem ela não dá para cruzar título a título entre as tabelas)",
    severidade: "aviso",
    falha: (r) => r.sequencia === null,
  },
  {
    // Só dispara quando o ano vem de uma COLUNA (abas_modo 'ano_na_coluna'):
    // nos outros modos o ano vem da aba e é sempre válido. Bloqueia porque a
    // coluna `ano` é not null no banco — a carga morreria no meio e deixaria
    // o lote pela metade.
    codigo: "ano_invalido",
    campo: "ano",
    rotulo: "Ano/exercício da linha vazio ou fora de 1980–2100",
    severidade: "bloqueio",
    // Só julga quem TEM o campo: registro sem `ano` nenhum é problema de
    // mapeamento, e já sai como "campo obrigatório sem origem". Sem esta
    // guarda a regra reprovaria qualquer chamador que monte o registro de
    // outro jeito — foi o que aconteceu com os testes do módulo.
    falha: (r) =>
      "ano" in r &&
      !(typeof r.ano === "number" && Number.isInteger(r.ano) && r.ano >= 1980 && r.ano <= 2100),
  },
  {
    codigo: "sigla_vazia",
    campo: "sigla",
    rotulo: "Sigla do tributo vazia",
    severidade: "bloqueio",
    falha: (r) => vazio(r.sigla),
  },
  {
    codigo: "cnpj_cpf_zerado",
    campo: "cnpj_cpf",
    rotulo: "CNPJ/CPF do contribuinte zerado ou vazio",
    severidade: "aviso",
    falha: (r) => docZerado(r.cnpj_cpf),
  },
  {
    codigo: "inscricao_vazia",
    campo: "inscricao",
    rotulo: "Inscrição vazia",
    severidade: "aviso",
    falha: (r) => vazio(r.inscricao),
  },
];

export const REGRAS_QUALIDADE: Record<TipoSada, RegraQualidade[]> = {
  divida_ativa: [
    ...REGRAS_COMUNS,
    {
      // Linha vazia é dado ruim do ente: avisa, lista e deixa importar.
      codigo: "situacao_vazia",
      campo: "fase",
      rotulo: "Situação vazia (não dá para saber se o título está pago ou em aberto)",
      severidade: "aviso",
      falha: (r) => vazio(r.fase),
    },
    {
      // Valor fora do conjunto é mapeamento que falta, e BLOQUEIA: ao
      // contrário do campo vazio, isto se resolve em um minuto no DE/PARA de
      // valores, e deixar passar faria "pago" significar coisas diferentes
      // de ente para ente — estoque e recuperação deixariam de ser somáveis.
      codigo: "situacao_fora_do_padrao",
      campo: "fase",
      rotulo:
        "Situação fora do padrão — traduza no DE/PARA de valores para PAGO, EM ABERTO, PARCELADO ou CANCELADO",
      severidade: "bloqueio",
      falha: (r) => !vazio(r.fase) && !SITUACOES_ACEITAS.has(String(r.fase)),
    },
    {
      codigo: "vencimento_invalido",
      campo: "mes_venc",
      rotulo: "Vencimento ausente ou inválido (sem ele não há data de inscrição nem cálculo de encargos)",
      severidade: "aviso",
      falha: (r) => dataFaltando(r, "mes_venc", "ano_venc"),
    },
    {
      codigo: "lancamento_invalido",
      campo: "mes_lancto",
      rotulo: "Data de lançamento ausente ou inválida",
      severidade: "aviso",
      falha: (r) => dataFaltando(r, "mes_lancto", "ano_lancto"),
    },
    {
      codigo: "valor_nao_positivo",
    campo: "valor",
      rotulo: "Valor principal nulo ou ≤ 0",
      severidade: "aviso",
      falha: (r) => naoPositivo(r.valor),
    },
    {
      codigo: "total_nulo",
    campo: "total",
      rotulo: "Total nulo (o título fica só com o principal)",
      severidade: "aviso",
      falha: (r) => r.total === null,
    },
  ],
  lancamentos: [
    ...REGRAS_COMUNS,
    {
      // No arquivo de lançamentos o ano do lançamento é o exercício.
      codigo: "lancamento_invalido",
      campo: "mes_lancto",
      rotulo: "Data de lançamento ausente ou inválida",
      severidade: "aviso",
      falha: (r) => dataFaltando(r, "mes_lancto", "exercicio"),
    },
    {
      codigo: "valor_nao_positivo",
    campo: "valor",
      rotulo: "Valor do lançamento nulo ou ≤ 0",
      severidade: "aviso",
      falha: (r) => naoPositivo(r.valor),
    },
  ],
  recebimentos: [
    ...REGRAS_COMUNS,
    {
      codigo: "vencimento_invalido",
      campo: "mes_venc",
      rotulo: "Vencimento ausente ou inválido",
      severidade: "aviso",
      falha: (r) => dataFaltando(r, "mes_venc", "ano_venc"),
    },
    {
      codigo: "totaldam_nao_positivo",
    campo: "totaldam",
      rotulo: "Total do DAM nulo ou ≤ 0",
      severidade: "aviso",
      falha: (r) => naoPositivo(r.totaldam),
    },
  ],
  recebimentos_da: [
    ...REGRAS_COMUNS,
    {
      codigo: "vencimento_invalido",
      campo: "mes_venc",
      rotulo: "Vencimento ausente ou inválido",
      severidade: "aviso",
      falha: (r) => dataFaltando(r, "mes_venc", "ano_venc"),
    },
    {
      codigo: "totaldam_nao_positivo",
    campo: "totaldam",
      rotulo: "Total do DAM nulo ou ≤ 0",
      severidade: "aviso",
      falha: (r) => naoPositivo(r.totaldam),
    },
  ],
};

export interface AchadoQualidade {
  codigo: string;
  rotulo: string;
  severidade: Severidade;
  qtd: number;
  /** Até 5 localizações "ano · linha N" para o usuário achar na planilha. */
  exemplos: string[];
}

export interface RelatorioQualidade {
  totalLinhas: number;
  achados: AchadoQualidade[];
  temBloqueio: boolean;
  /**
   * Campos que o mapa não cobre e cujas verificações foram puladas.
   *
   * A tela mostra isto UMA vez, em vez de um aviso por linha: num export sem
   * inscrição, a regra "inscrição vazia" marcaria todas as linhas do arquivo
   * e enterraria os achados reais.
   */
  camposNaoCobertos: string[];
}

const MAX_EXEMPLOS = 5;

/**
 * Hash de 53 bits de uma string (dois FNV-1a de 32 bits combinados).
 *
 * Serve só para detectar repetição. Guardar a linha inteira num Set custaria
 * centenas de MB numa planilha de algumas centenas de milhares de linhas —
 * e este módulo roda no navegador, o mesmo motivo que fez `analisarQualidade`
 * receber `Iterable` em vez de array. Um número cabe em Set sem esse peso.
 *
 * Colisão marcaria uma linha boa como duplicada, mas a chance com 500 mil
 * linhas em 2^53 é da ordem de 1 em 100 mil — e o achado é aviso, não bloqueio.
 */
function hash53(s: string, semente = 0): number {
  let h1 = 0x811c9dc5 ^ semente;
  let h2 = 0x01000193 ^ semente;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return (h1 >>> 0) * 2097152 + (h2 >>> 11);
}

/**
 * Identidade de uma linha do ARQUIVO: todas as células como vieram, e não só
 * as que o DE/PARA aproveita.
 *
 * É o que define "linha repetida". Comparar pelo que foi gravado não serve:
 * o banco guarda menos colunas do que o arquivo traz, e doze parcelas do
 * mesmo lançamento — diferentes só no vencimento, que não é gravado — ficam
 * iguais depois de importadas. Remover por aí apagaria lançamento legítimo.
 *
 * Dois hashes de 53 bits com sementes diferentes (106 bits): aqui a colisão
 * custaria apagar uma linha boa, e 53 bits sozinhos não bastam para milhões
 * de linhas. Espaço nas pontas da célula não conta como diferença.
 */
export function identidadeDaLinha(linha: unknown[]): string {
  let s = "";
  for (let i = 0; i < linha.length; i++) {
    const v = linha[i];
    s += (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v).trim()) + "\u0001";
  }
  // Colunas vazias no fim não mudam a linha: o leitor de planilha às vezes as
  // traz e às vezes não.
  s = s.replace(/\u0001+$/, "");
  return hash53(s).toString(36) + "." + hash53(s, 0x9e3779b9).toString(36);
}

/** Problemas estruturais detectados na compilação do DE/PARA. */
export interface EstruturaMapa {
  /** Campos obrigatórios que ficaram sem origem — planilha trocada ou mapa errado. */
  faltando: string[];
  /** Colunas declaradas no mapa que não existem no cabeçalho do arquivo. */
  origensAusentes: string[];
  /**
   * Campos que o mapa realmente preenche (MapaCompilado.cobertos).
   *
   * Ausente = julga tudo, que é o comportamento de quem monta o registro sem
   * passar por um mapa (os testes do módulo, por exemplo).
   */
  camposMapeados?: string[];
}

/**
 * Analisa as abas já traduzidas e devolve os problemas agregados.
 * `registros` são as linhas convertidas pelo DE/PARA, na ordem original — o
 * número reportado ao usuário soma 2 (cabeçalho + índice 0).
 *
 * É `Iterable` e não array de propósito: assim quem chama passa um gerador que
 * traduz linha a linha, e a planilha inteira convertida nunca fica em memória
 * ao mesmo tempo que as linhas cruas. Em arquivo de centenas de milhares de
 * linhas isso é a diferença entre rodar e travar a aba do navegador.
 *
 * Também detecta repetição dentro do próprio arquivo — ver `linha_duplicada` e
 * `sequencia_duplicada`. Repetição entre importações já era tratada pelo
 * `vigente` do lote; dentro de um mesmo arquivo não havia nada, e uma linha
 * repetida soma em dobro no estoque sem nenhum erro de banco.
 */
export function analisarQualidade(
  tipo: TipoSada,
  abas: { ano: number; registros: Iterable<Record<string, unknown>> }[],
  estrutura?: EstruturaMapa,
): RelatorioQualidade {
  // Regra de campo que o mapa não preenche é pulada — ver RegraQualidade.campo.
  const cobertos = estrutura?.camposMapeados ? new Set(estrutura.camposMapeados) : null;
  const todas = REGRAS_QUALIDADE[tipo];
  const regras = cobertos ? todas.filter((r) => !r.campo || cobertos.has(r.campo)) : todas;
  const camposNaoCobertos = cobertos
    ? Array.from(new Set(todas.filter((r) => r.campo && !cobertos.has(r.campo)).map((r) => r.campo!)))
    : [];

  const acc = new Map<string, AchadoQualidade>();

  const registrar = (
    codigo: string,
    rotulo: string,
    severidade: Severidade,
    onde: string,
  ) => {
    let a = acc.get(codigo);
    if (!a) {
      a = { codigo, rotulo, severidade, qtd: 0, exemplos: [] };
      acc.set(codigo, a);
    }
    a.qtd++;
    if (a.exemplos.length < MAX_EXEMPLOS) a.exemplos.push(onde);
  };

  // Estrutural: o mapa não cobre o arquivo. Bloqueia porque importar assim
  // grava a tabela inteira com o campo nulo, sem erro de banco para avisar.
  for (const campo of estrutura?.faltando ?? []) {
    registrar(
      "campo_obrigatorio_sem_origem",
      `"${campo}" é obrigatório para "${ROTULO_TIPO[tipo]}" e não tem coluna de origem — confira o DE/PARA e o tipo selecionado`,
      "bloqueio",
      "arquivo inteiro",
    );
  }
  for (const origem of estrutura?.origensAusentes ?? []) {
    registrar(
      "coluna_do_mapa_ausente",
      `O DE/PARA aponta para a coluna "${origem}", que não existe neste arquivo`,
      "bloqueio",
      "arquivo inteiro",
    );
  }

  let totalLinhas = 0;

  // Duplicidade dentro do arquivo. Guardamos hashes, não as linhas (ver hash53).
  const linhasVistas = new Set<number>();
  const chavesVistas = new Set<number>();

  for (const { ano, registros } of abas) {
    let i = 0;
    for (const reg of registros) {
      totalLinhas++;
      const onde = `${ano} · linha ${i + 2}`;
      i++;
      for (const regra of regras) {
        if (regra.falha(reg)) registrar(regra.codigo, regra.rotulo, regra.severidade, onde);
      }

      // Linha inteira repetida: sempre suspeito, em qualquer tipo de planilha.
      // `reg` já traz ano e cnpj_orgao, então a comparação é naturalmente por ano.
      // Traz também `linha_hash`, a identidade da linha original: duas linhas
      // que só diferem numa coluna que o DE/PARA não aproveita NÃO são repetidas.
      const hLinha = hash53(JSON.stringify(reg));
      if (linhasVistas.has(hLinha)) {
        registrar(
          "linha_duplicada",
          "Linha idêntica a outra do mesmo ano — importar assim conta o valor duas vezes",
          "aviso",
          onde,
        );
      } else {
        linhasVistas.add(hLinha);
      }

      // Sequência repetida só é problema no estoque: em lançamentos e
      // recebimentos o normal é o mesmo título aparecer várias vezes (uma linha
      // por parcela ou por pagamento).
      if (tipo === "divida_ativa" && reg.sequencia !== null && reg.sequencia !== undefined) {
        const hChave = hash53(`${ano}:${String(reg.sequencia)}`);
        if (chavesVistas.has(hChave)) {
          registrar(
            "sequencia_duplicada",
            "Sequência repetida no mesmo ano — na dívida ativa cada título deveria aparecer uma vez só",
            "aviso",
            onde,
          );
        } else {
          chavesVistas.add(hChave);
        }
      }
    }
  }

  const achados = Array.from(acc.values()).sort((a, b) => {
    if (a.severidade !== b.severidade) return a.severidade === "bloqueio" ? -1 : 1;
    return b.qtd - a.qtd;
  });

  return {
    totalLinhas,
    achados,
    temBloqueio: achados.some((a) => a.severidade === "bloqueio"),
    camposNaoCobertos,
  };
}
