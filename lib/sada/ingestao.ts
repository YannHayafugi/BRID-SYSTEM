/**
 * SADA · ingestão de arquivo grande, no SERVIDOR.
 *
 * O caminho do navegador (app/sada/atualizacao/importador.worker.ts) lê o
 * arquivo inteiro na memória. Medido nesta base: a aba recusa alocar 2 GB de
 * uma vez, e a leitura consome de 35 a 50 vezes o tamanho do arquivo — o
 * máximo real é um .xlsx de ~100 MB. Para arquivos de 2 GB ou mais a leitura
 * passa a ser aqui, com duas diferenças que mudam tudo:
 *
 *   1. STREAMING — o arquivo é percorrido linha a linha, direto do disco.
 *      Medido com a planilha real de lançamentos (22 MB, 486 mil linhas):
 *      20,9 s e pico de 287 MB, contra 750 MB da leitura inteira.
 *   2. COPY — as linhas entram no Postgres pelo protocolo de cópia, e não
 *      uma requisição REST a cada mil. É a diferença entre minutos e horas
 *      num arquivo de dezenas de milhões de linhas.
 *
 * Sem `SADA_DB_URL` configurada não há COPY: a gravação cai para lotes via
 * API do Supabase, que funciona e é muito mais lenta. O chamador avisa.
 */

import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { conferidorUtf8, decodificador } from "./texto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import ExcelJS from "exceljs";
import { novoClienteSada } from "./banco";
import { from as copyFrom } from "pg-copy-streams";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import {
  analisarQualidade,
  REGRAS_QUALIDADE,
  linhaVazia,
  TABELA_SADA,
  type RelatorioQualidade,
  type TipoSada,
} from "./import";
import {
  compilarMapa,
  compilarValores,
  padronizarSituacao,
  sanearDatas,
  MAPA_PADRAO,
  type AbaEscolhida,
  type AbasModo,
  type Mapa,
  type MapaCompilado,
} from "./depara";

export interface ConfigIngestao {
  mapa: Mapa;
  abasModo: AbasModo;
  abas: AbaEscolhida[] | null;
  opcionais: string[];
  pares: { campo: "sigla" | "fase"; valor_origem: string; valor_canonico: string }[];
}

export interface ProgressoIngestao {
  linhasLidas: number;
  linhasGravadas: number;
  fase: "lendo" | "gravando";
}

/** Linhas por bloco enviado à gravação. Grande o bastante para o COPY render,
 *  pequeno o bastante para o bloco não pesar na memória. */
const BLOCO = 20_000;

/** Extensões tratadas como texto delimitado. O resto vai pelo leitor de xlsx. */
const TEXTO = /\.(csv|txt|tsv)$/i;

// =====================================================================
// Leitura
// =====================================================================

type AoBloco = (linhas: Record<string, unknown>[]) => Promise<void>;

/** Separador de um CSV, deduzido da primeira linha: ponto-e-vírgula é o que
 *  sai do Excel em português, vírgula o que sai de exportação de banco. */
function separador(cabecalho: string): string {
  const conta = (c: string) => cabecalho.split(c).length - 1;
  const tab = conta("\t");
  const ponto = conta(";");
  const virgula = conta(",");
  if (tab >= ponto && tab >= virgula) return "\t";
  return ponto >= virgula ? ";" : ",";
}

/** Quebra uma linha de CSV respeitando aspas. */
function celulas(linha: string, sep: string): string[] {
  const out: string[] = [];
  let atual = "";
  let dentro = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (c === '"') {
      if (dentro && linha[i + 1] === '"') { atual += '"'; i++; }
      else dentro = !dentro;
    } else if (c === sep && !dentro) {
      out.push(atual);
      atual = "";
    } else {
      atual += c;
    }
  }
  out.push(atual);
  return out;
}

interface ResultadoLeitura {
  linhas: number;
  anos: number[];
  relatorio: RelatorioQualidade;
}

/**
 * Percorre o arquivo e entrega as linhas já traduzidas, em blocos.
 *
 * Roda a MESMA verificação de qualidade da tela (analisarQualidade) enquanto
 * lê — de carona, sem uma segunda passagem pelo arquivo.
 */
export async function lerArquivo(
  caminho: string,
  nomeArquivo: string,
  tipo: TipoSada,
  cnpj: string,
  cfg: ConfigIngestao,
  aoBloco: AoBloco,
  aoProgresso?: (p: ProgressoIngestao) => void,
): Promise<ResultadoLeitura> {
  const valores = compilarValores(cfg.pares);
  const anos = new Set<number>();
  const faltando = new Set<string>();
  const origensAusentes = new Set<string>();
  /**
   * Campos que o mapa preenche, na INTERSEÇÃO das abas: só é julgado o campo
   * que todas trazem. Se uma aba não tem a coluna, julgar as linhas dela
   * renderia um aviso por linha — o ruído que a lista existe para evitar.
   */
  let cobertos: string[] | null = null;
  const registrarCobertos = (campos: string[]) => {
    cobertos = cobertos === null ? campos : cobertos.filter((c) => campos.includes(c));
  };

  let lidas = 0;
  let bloco: Record<string, unknown>[] = [];

  // A verificação de qualidade consome um iterável; alimentamos um buffer que
  // ela puxa à medida que as linhas chegam do arquivo. Assim o relatório sai
  // da mesma passagem, sem guardar o arquivo convertido em memória.
  const achados: Record<string, unknown>[] = [];
  const registrar = (reg: Record<string, unknown>) => {
    if (typeof reg.ano === "number" && Number.isInteger(reg.ano)) anos.add(reg.ano);
    // Amostra para o relatório: as regras olham linha a linha, e guardar
    // tudo seria guardar o arquivo inteiro. 50 mil linhas dão um retrato
    // honesto de um arquivo de milhões — e o custo é constante.
    // A linha que BLOQUEIA entra sempre, esteja onde estiver: um arquivo com
    // o problema só na linha 60 mil era publicado, porque o relatório nunca
    // chegava a vê-la.
    if (achados.length < 50_000 || bloqueia(reg)) achados.push(reg);
  };

  const regrasDeBloqueio = REGRAS_QUALIDADE[tipo].filter((r) => r.severidade === "bloqueio");
  const bloqueia = (reg: Record<string, unknown>) => regrasDeBloqueio.some((r) => r.falha(reg));
  // Achou linha que bloqueia: para de GRAVAR e segue só lendo, para o
  // relatório sair completo. O lote vai ser descartado de qualquer jeito, e
  // gravar a linha ruim faria o banco recusar com um erro que não diz o que
  // corrigir.
  let bloqueado = false;

  const traduzir = (compilado: MapaCompilado, linha: unknown[], anoDaAba: number | null) => {
    const reg = compilado.aplicar(linha);
    if ("sigla" in reg) reg.sigla = valores.aplicar("sigla", reg.sigla);
    if ("fase" in reg) reg.fase = padronizarSituacao(valores.aplicar("fase", reg.fase));
    sanearDatas(reg);
    reg.cnpj_orgao = cnpj;
    if (anoDaAba !== null) reg.ano = anoDaAba;
    return reg;
  };

  const empurrar = async (reg: Record<string, unknown>) => {
    registrar(reg);
    lidas++;
    if (!bloqueado && bloqueia(reg)) { bloqueado = true; bloco = []; }
    if (bloqueado) return;
    bloco.push(reg);
    if (bloco.length >= BLOCO) {
      await aoBloco(bloco);
      bloco = [];
      aoProgresso?.({ linhasLidas: lidas, linhasGravadas: lidas, fase: "gravando" });
    }
  };

  if (TEXTO.test(nomeArquivo)) {
    // Arquivo de texto não tem abas, então não há "nome de aba" de onde tirar
    // o ano. Sem esta recusa a linha seguia sem ano e o banco devolvia erro.
    if (cfg.abasModo === "ano_no_nome") {
      throw new Error(
        "Arquivo de texto (CSV/TXT) não tem abas, e este ente está configurado para tirar o ano " +
        "do nome da aba. Em DE/PARA, mude para “ano em uma coluna” e mapeie a coluna do ano.",
      );
    }
    await lerTexto(caminho, tipo, cfg, traduzir, empurrar, faltando, origensAusentes, registrarCobertos);
  } else {
    await lerXlsx(caminho, tipo, cfg, traduzir, empurrar, faltando, origensAusentes, registrarCobertos);
  }

  if (bloco.length) {
    await aoBloco(bloco);
    aoProgresso?.({ linhasLidas: lidas, linhasGravadas: lidas, fase: "gravando" });
  }

  const relatorio = analisarQualidade(
    tipo,
    [{ ano: 0, registros: achados }],
    {
      faltando: [...faltando],
      origensAusentes: [...origensAusentes],
      camposMapeados: cobertos ?? [],
    },
  );
  // O total do relatório é o da amostra; o do arquivo é `lidas`.
  relatorio.totalLinhas = lidas;

  return { linhas: lidas, anos: [...anos].sort((a, b) => a - b), relatorio };
}

async function lerTexto(
  caminho: string,
  tipo: TipoSada,
  cfg: ConfigIngestao,
  traduzir: (c: MapaCompilado, l: unknown[], ano: number | null) => Record<string, unknown>,
  empurrar: (reg: Record<string, unknown>) => Promise<void>,
  faltando: Set<string>,
  origensAusentes: Set<string>,
  registrarCobertos: (campos: string[]) => void,
) {
  // Uma passada só para descobrir a codificação (ver lib/sada/texto.ts): a
  // letra acentuada que denuncia o Windows-1252 pode estar em qualquer linha,
  // e decidir pelo começo do arquivo erraria justamente os grandes.
  const conferidor = conferidorUtf8();
  for await (const bloco of createReadStream(caminho)) conferidor.alimentar(bloco as Buffer);
  const dec = decodificador(conferidor.resultado());
  const texto = Readable.from(
    (async function* () {
      for await (const bloco of createReadStream(caminho)) yield dec.decode(bloco as Buffer, { stream: true });
      yield dec.decode();
    })(),
    { objectMode: false },
  );
  const rl = createInterface({ input: texto, crlfDelay: Infinity });

  let sep = ";";
  let compilado: MapaCompilado | null = null;
  // Num arquivo de texto não há abas: o ano vem da coluna mapeada, ou de uma
  // única aba declarada no DE/PARA.
  const anoFixo = cfg.abasModo === "abas_escolhidas" ? cfg.abas?.[0]?.ano ?? null : null;

  for await (const linha of rl) {
    if (!compilado) {
      sep = separador(linha);
      const cabecalho = celulas(linha, sep).map((c) => c.trim());
      compilado = compilarMapa(tipo, cfg.mapa, cabecalho, {
        abasModo: cfg.abasModo,
        opcionais: cfg.opcionais,
      });
      compilado.faltando.forEach((f) => faltando.add(f));
      compilado.origensAusentes.forEach((o) => origensAusentes.add(o));
      registrarCobertos(compilado.cobertos);
      continue;
    }
    const cels = celulas(linha, sep);
    if (linhaVazia(cels)) continue;
    await empurrar(traduzir(compilado, cels, anoFixo));
  }
}

async function lerXlsx(
  caminho: string,
  tipo: TipoSada,
  cfg: ConfigIngestao,
  traduzir: (c: MapaCompilado, l: unknown[], ano: number | null) => Record<string, unknown>,
  empurrar: (reg: Record<string, unknown>) => Promise<void>,
  faltando: Set<string>,
  origensAusentes: Set<string>,
  registrarCobertos: (campos: string[]) => void,
) {
  // `sharedStrings: cache` é o que permite ler valores de texto sem abrir o
  // arquivo inteiro. É também o que mais consome memória num xlsx grande:
  // a tabela de textos distintos do arquivo fica em memória enquanto dura a
  // leitura. Num arquivo de vários GB é o limite a observar — CSV não tem
  // esse custo, e é por isso que ele é o formato recomendado ao ente.
  const leitor = new ExcelJS.stream.xlsx.WorkbookReader(caminho, {
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    worksheets: "emit",
  });

  const escolhidas = new Map((cfg.abas ?? []).map((a) => [a.nome, a.ano]));

  for await (const aba of leitor) {
    // O `.d.ts` do exceljs não declara `name` no leitor de aba, mas ele existe
    // em execução (conferido com as planilhas reais: "2015", "2016"…). Sem o
    // nome não há como saber que ano a aba representa.
    const nome = (aba as unknown as { name?: string }).name ?? "";
    let anoDaAba: number | null = null;

    if (cfg.abasModo === "ano_no_nome") {
      const n = parseInt(nome, 10);
      if (!Number.isFinite(n)) continue; // aba que não é ano fica de fora
      anoDaAba = n;
    } else if (cfg.abasModo === "abas_escolhidas") {
      if (!escolhidas.has(nome)) continue;
      anoDaAba = escolhidas.get(nome)!;
    } else if (escolhidas.size > 0 && !escolhidas.has(nome)) {
      continue; // ano_na_coluna com lista de abas declarada
    }

    let compilado: MapaCompilado | null = null;
    for await (const linha of aba) {
      // `values` do exceljs é 1-based: a posição 0 vem vazia.
      const cels = ((linha.values as unknown[]) ?? []).slice(1).map(valorDaCelula);
      if (!compilado) {
        const cabecalho = cels.map((c) => String(c ?? "").trim());
        compilado = compilarMapa(tipo, cfg.mapa, cabecalho, {
          abasModo: cfg.abasModo,
          opcionais: cfg.opcionais,
        });
        compilado.faltando.forEach((f) => faltando.add(f));
        compilado.origensAusentes.forEach((o) => origensAusentes.add(o));
        registrarCobertos(compilado.cobertos);
        continue;
      }
      if (linhaVazia(cels)) continue;
      await empurrar(traduzir(compilado, cels, anoDaAba));
    }
  }
}

// =====================================================================
// Gravação
// =====================================================================

/** Colunas gravadas por tipo, na ordem em que o COPY as espera. */
const COLUNAS: Record<TipoSada, string[]> = {
  divida_ativa: [
    "importacao_id", "cnpj_orgao", "ano", "sequencia", "sigla", "inscricao", "cnpj_cpf",
    "descricao", "fase", "dia_venc", "mes_venc", "ano_venc",
    "dia_lancto", "mes_lancto", "ano_lancto",
    "valor", "atualizacao", "juros", "multa", "total",
  ],
  lancamentos: [
    "importacao_id", "cnpj_orgao", "ano", "sequencia", "sigla", "inscricao", "cnpj_cpf",
    "descricao", "fase", "dia_lancto", "mes_lancto", "exercicio", "valor",
  ],
  recebimentos: [
    "importacao_id", "cnpj_orgao", "ano", "sequencia", "sigla", "inscricao", "cnpj_cpf",
    "descricao", "fase", "data_contrato", "dia_venc", "mes_venc", "ano_venc", "valor", "vlam", "vljm",
    "vlmm", "vldesc", "vlel", "totaldam", "mes_arrec", "ano_arrec",
  ],
  recebimentos_da: [
    "importacao_id", "cnpj_orgao", "ano", "sequencia", "sigla", "inscricao", "cnpj_cpf",
    "descricao", "fase", "data_contrato", "dia_venc", "mes_venc", "ano_venc", "valor", "vlam", "vljm",
    "vlmm", "vldesc", "vlel", "totaldam", "mes_arrec", "ano_arrec",
  ],
};

/** Escapa um valor no formato TEXT do COPY (o padrão do Postgres). */
export function escapar(v: unknown): string {
  if (v === null || v === undefined) return "\\N";
  return String(v)
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

/** Uma linha no formato TEXT do COPY. Exportada para o teste: e aqui que um
 *  erro de ordem de colunas ou de escape passaria despercebido. */
export function montarLinhaCopy(
  tipo: TipoSada,
  importacaoId: number,
  linha: Record<string, unknown>,
): string {
  return COLUNAS[tipo]
    .map((c) => escapar(c === "importacao_id" ? importacaoId : linha[c]))
    .join("\t");
}

export function colunasDoTipo(tipo: TipoSada): string[] {
  return COLUNAS[tipo];
}

export function temCopy(): boolean {
  return !!process.env.SADA_DB_URL;
}

/**
 * Gravador de linhas. Usa COPY quando há conexão direta ao Postgres
 * (SADA_DB_URL) e cai para a API do Supabase quando não há.
 */
export interface Gravador {
  gravar(linhas: Record<string, unknown>[]): Promise<void>;
  encerrar(): Promise<void>;
  /** Como está gravando, para a tela explicar a diferença de tempo. */
  via: "copy" | "api";
}

export async function abrirGravador(tipo: TipoSada, importacaoId: number): Promise<Gravador> {
  const tabela = TABELA_SADA[tipo];
  const colunas = COLUNAS[tipo];

  if (!temCopy()) {
    const sb = getSupabaseAdmin();
    return {
      via: "api",
      async gravar(linhas) {
        // A API tem limite de corpo; 5 mil por vez é o que a rota de lote usa.
        for (let i = 0; i < linhas.length; i += 5000) {
          const parte = linhas.slice(i, i + 5000).map((l) => ({ ...l, importacao_id: importacaoId }));
          const { error } = await sb.from(tabela).insert(parte);
          if (error) throw new Error(error.message);
        }
      },
      async encerrar() {},
    };
  }

  // TLS ou não: quem decide é a URL — ver lib/sada/banco.ts.
  const cliente = novoClienteSada("sada-ingestao");
  await cliente.connect();

  return {
    via: "copy",
    async gravar(linhas) {
      const destino = cliente.query(
        copyFrom(`copy public.${tabela} (${colunas.join(", ")}) from stdin`),
      );
      const texto = Readable.from(
        (function* () {
          for (const l of linhas) yield montarLinhaCopy(tipo, importacaoId, l) + "\n";
        })(),
      );
      await pipeline(texto, destino);
    },
    async encerrar() {
      await cliente.end();
    },
  };
}

// =====================================================================
// Importação completa — a regra de negócio de trocar o lote vigente
//
// Usada pela rota (servidor recebendo o upload) e pelo importador de linha
// de comando (scripts/sada-importar.ts). Ficar nos dois lugares é o que
// garante que a carga feita pela máquina de quem trabalha siga exatamente
// as mesmas regras da carga feita pelo servidor.
// =====================================================================

/** DE/PARA do ente, no mesmo formato que o worker do navegador recebe. */
export async function configDePara(
  cnpj: string,
  tipo: TipoSada,
  mapaNome: string | null,
): Promise<ConfigIngestao> {
  const sb = getSupabaseAdmin();
  let q = sb
    .from("sada_depara")
    .select("mapa, abas_modo, abas, campos_opcionais")
    .eq("cnpj_orgao", cnpj)
    .eq("tipo", tipo)
    .order("updated_at", { ascending: false })
    .limit(1);
  if (mapaNome) q = q.eq("nome", mapaNome);

  const { data } = await q;
  const linha = (data ?? [])[0];

  const { data: pares } = await sb
    .from("sada_depara_valor")
    .select("campo, valor_origem, valor_canonico")
    .eq("cnpj_orgao", cnpj);

  return {
    // Sem cadastro vale o layout posicional histórico, como na tela.
    mapa: (linha?.mapa as Mapa) ?? MAPA_PADRAO[tipo],
    abasModo: (linha?.abas_modo as AbasModo) ?? "ano_no_nome",
    abas: (linha?.abas as AbaEscolhida[] | null) ?? null,
    opcionais: (linha?.campos_opcionais as string[] | null) ?? [],
    pares: ((pares ?? []) as { campo: string; valor_origem: string; valor_canonico: string }[])
      .filter((p) => p.campo === "sigla" || p.campo === "fase") as ConfigIngestao["pares"],
  };
}

export interface ResultadoImportacao {
  importacaoId: number | null;
  linhas: number;
  anos: number[];
  relatorio: RelatorioQualidade;
  via: "copy" | "api";
  /** Nada foi publicado: bloqueio de qualidade ou cancelamento. */
  descartado: boolean;
  motivo?: string;
}

/**
 * Lê o arquivo e publica o lote.
 *
 * O lote nasce NÃO vigente e só passa a valer no fim. Numa carga de horas,
 * aposentar o lote anterior logo no começo deixaria o dashboard vazio o tempo
 * todo — o caminho do navegador pode fazer isso porque leva minutos.
 *
 * Planilha com problema impeditivo não substitui o retrato atual: o lote é
 * apagado inteiro (o cascade leva as linhas junto).
 */
export async function importarArquivo(opcoes: {
  caminho: string;
  nomeArquivo: string;
  cnpj: string;
  tipo: TipoSada;
  cfg: ConfigIngestao;
  aoProgresso?: (p: ProgressoIngestao) => void | Promise<void>;
  /** Consultado a cada bloco; true interrompe sem publicar nada. */
  cancelado?: () => boolean | Promise<boolean>;
  aoAbrirLote?: (importacaoId: number, via: "copy" | "api") => void | Promise<void>;
}): Promise<ResultadoImportacao> {
  const { caminho, nomeArquivo, cnpj, tipo, cfg } = opcoes;
  const sb = getSupabaseAdmin();

  const ins = await sb
    .from("sada_importacoes")
    .insert({ cnpj_orgao: cnpj, tipo, arquivo_nome: nomeArquivo, vigente: false })
    .select("id")
    .single();
  if (ins.error) throw new Error(ins.error.message);
  const importacaoId = Number(ins.data.id);

  const gravador = await abrirGravador(tipo, importacaoId);
  await opcoes.aoAbrirLote?.(importacaoId, gravador.via);

  let interrompido = false;

  try {
    const { linhas, anos, relatorio } = await lerArquivo(
      caminho,
      nomeArquivo,
      tipo,
      cnpj,
      cfg,
      async (bloco) => {
        if (interrompido) return;
        if (opcoes.cancelado && (await opcoes.cancelado())) {
          interrompido = true;
          return;
        }
        await gravador.gravar(bloco);
      },
      opcoes.aoProgresso,
    );

    await gravador.encerrar();

    if (interrompido) {
      await sb.from("sada_importacoes").delete().eq("id", importacaoId);
      return {
        importacaoId: null, linhas, anos, relatorio, via: gravador.via,
        descartado: true, motivo: "Cancelada. Nada foi publicado.",
      };
    }

    // Nenhuma linha lida: quase sempre é aba com nome que não é ano, ou
    // arquivo só com cabeçalho. Publicar um lote vazio aposentaria os lotes
    // bons do ente e zeraria o dashboard dele, sem erro nenhum.
    if (linhas === 0) {
      await sb.from("sada_importacoes").delete().eq("id", importacaoId);
      return {
        importacaoId: null, linhas, anos, relatorio, via: gravador.via,
        descartado: true,
        motivo: "Nenhuma linha foi lida do arquivo. Confira se as abas têm o nome esperado " +
          "(o ano, ou as abas escolhidas no DE/PARA) e se há dados abaixo do cabeçalho. Nada foi alterado.",
      };
    }

    if (relatorio.temBloqueio) {
      await sb.from("sada_importacoes").delete().eq("id", importacaoId);
      return {
        importacaoId: null, linhas, anos, relatorio, via: gravador.via,
        descartado: true,
        motivo: "A planilha tem dados que impedem a importação. Nada foi alterado.",
      };
    }

    const anoInicio = anos.length ? anos[0] : null;
    const anoFim = anos.length ? anos[anos.length - 1] : null;

    // Cada passo da publicação é conferido. Erro aqui cai no `catch`, que
    // apaga o lote novo — os antigos continuam vigentes e nada fica pela metade.
    const publicar = await sb
      .from("sada_importacoes")
      .update({ linhas_importadas: linhas, ano_inicio: anoInicio, ano_fim: anoFim, vigente: true })
      .eq("id", importacaoId);
    if (publicar.error) throw new Error(`Não foi possível publicar o lote: ${publicar.error.message}`);

    // Aposenta só os lotes que cobrem os mesmos anos — importar 2025 não pode
    // derrubar o lote que contém 2015–2024.
    let aposentar = sb
      .from("sada_importacoes")
      .update({ vigente: false })
      .eq("cnpj_orgao", cnpj)
      .eq("tipo", tipo)
      .neq("id", importacaoId);
    if (anoInicio !== null && anoFim !== null) {
      aposentar = aposentar.or(
        `and(ano_inicio.lte.${anoFim},ano_fim.gte.${anoInicio}),ano_inicio.is.null,ano_fim.is.null`,
      );
    }
    const aposentou = await aposentar;
    if (aposentou.error) {
      throw new Error(`Não foi possível substituir os lotes anteriores: ${aposentou.error.message}`);
    }

    // O dado já está publicado; se só a atualização dos painéis falhar, a
    // importação valeu — mas isso fica registrado, e não em silêncio.
    const refresh = await sb.rpc("sada_refresh_mvs");
    if (refresh.error) {
      console.error("[sada] refresh das materializadas falhou depois da importação:", refresh.error.message);
    }

    return { importacaoId, linhas, anos, relatorio, via: gravador.via, descartado: false };
  } catch (e) {
    await gravador.encerrar().catch(() => {});
    await sb.from("sada_importacoes").delete().eq("id", importacaoId);
    throw e;
  }
}

/**
 * O valor de uma célula como a planilha o MOSTRA.
 *
 * O leitor entrega objeto em vários casos, e tratá-lo como texto dava errado
 * em silêncio: coluna "Total" calculada por fórmula virava nulo, e texto com
 * formatação parcial virava "[object Object]".
 */
export function valorDaCelula(v: unknown): unknown {
  if (v === null || v === undefined || typeof v !== "object" || v instanceof Date) return v;
  const o = v as Record<string, unknown>;
  if ("error" in o) return null;                                   // #N/A, #DIV/0!…
  if ("result" in o) return valorDaCelula(o.result);               // fórmula: o resultado
  if ("formula" in o || "sharedFormula" in o) return null;         // fórmula sem resultado gravado
  if (Array.isArray(o.richText)) {
    return (o.richText as { text?: unknown }[]).map((p) => String(p.text ?? "")).join("");
  }
  if ("text" in o) return valorDaCelula(o.text);                   // hiperlink
  return null;
}
