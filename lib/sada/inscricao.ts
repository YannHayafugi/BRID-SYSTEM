/**
 * SADA · data de inscrição em dívida ativa.
 *
 * Nem todo ente manda `Data_Inscricao_DA`. Quando falta, a data é derivada do
 * VENCIMENTO: vencimento + 1 ano + 1 dia, rolado para o próximo dia útil.
 *
 * POR QUE ISTO IMPORTA MAIS DO QUE PARECE: a data de inscrição define a
 * SAFRA, e a safra é o eixo de tudo o que vem depois — a matriz de
 * recuperação acumulada, as curvas por idade de crédito e a projeção do
 * estoque. Um erro aqui não aparece como erro: aparece como uma carteira com
 * outro perfil de recuperação.
 *
 * LIMITE CONHECIDO DA BASE: `sada_divida_ativa` guarda apenas `mes_venc` e
 * `ano_venc` — o DIA do vencimento é descartado na ingestão (o DE/PARA tem
 * transformações `data_mes` e `data_ano` que quebram a data completa em duas
 * colunas). Sem o dia, a conta não fecha no dia exato, e é por isso que
 * `estimarInscricao` devolve a precisão junto com a data, em vez de fingir
 * exatidão que o dado não tem.
 */

/** Um dia em milissegundos. Tudo aqui é UTC, para não depender do fuso. */
const DIA = 86_400_000;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Domingo de Páscoa (algoritmo gregoriano anônimo, via Meeus).
 *
 * Três dos feriados que fecham banco no Brasil penduram-se nele: Carnaval,
 * Sexta-feira Santa e Corpus Christi.
 */
export function domingoDePascoa(ano: number): Date {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}

/**
 * Feriados nacionais do ano, em AAAA-MM-DD.
 *
 * ESCOLHA DELIBERADA: a lista segue o calendário BANCÁRIO, não a letra da
 * lei. Carnaval e Corpus Christi são ponto facultativo, não feriado — mas
 * banco e repartição não funcionam, e "dia útil" para um crédito tributário é
 * o dia em que se consegue pagar. Sexta-feira Santa é feriado religioso
 * nacional.
 *
 * Para seguir só a lei, retire as três linhas marcadas abaixo.
 *
 * Consciência Negra (20/11) entra a partir de 2024, quando a Lei 14.759/2023
 * o tornou feriado nacional — antes disso era municipal em parte dos entes.
 * Calcular um crédito de 2019 com o calendário de hoje dataria errado.
 */
export function feriadosNacionais(ano: number): Set<string> {
  const fixos = [
    [1, 1],    // Confraternização Universal
    [4, 21],   // Tiradentes
    [5, 1],    // Dia do Trabalho
    [9, 7],    // Independência
    [10, 12],  // Nossa Senhora Aparecida
    [11, 2],   // Finados
    [11, 15],  // Proclamação da República
    [12, 25],  // Natal
  ];
  if (ano >= 2024) fixos.push([11, 20]); // Consciência Negra — Lei 14.759/2023

  const dias = fixos.map(([m, d]) => iso(new Date(Date.UTC(ano, m - 1, d))));

  const pascoa = domingoDePascoa(ano).getTime();
  dias.push(iso(new Date(pascoa - 48 * DIA))); // Carnaval, segunda   (facultativo)
  dias.push(iso(new Date(pascoa - 47 * DIA))); // Carnaval, terça     (facultativo)
  dias.push(iso(new Date(pascoa - 2 * DIA)));  // Sexta-feira Santa
  dias.push(iso(new Date(pascoa + 60 * DIA))); // Corpus Christi      (facultativo)

  return new Set(dias);
}

// O cálculo dos feriados é estável por ano; guardá-lo evita refazer a Páscoa
// milhões de vezes numa importação.
const cacheFeriados = new Map<number, Set<string>>();
function feriadosDoAno(ano: number): Set<string> {
  let s = cacheFeriados.get(ano);
  if (!s) {
    s = feriadosNacionais(ano);
    cacheFeriados.set(ano, s);
  }
  return s;
}

export function ehDiaUtil(d: Date): boolean {
  const semana = d.getUTCDay();
  if (semana === 0 || semana === 6) return false;
  return !feriadosDoAno(d.getUTCFullYear()).has(iso(d));
}

/** O próprio dia, se for útil; senão o primeiro dia útil depois dele. */
export function proximoDiaUtil(d: Date): Date {
  let cur = new Date(d.getTime());
  // O limite existe só para nunca girar sem fim diante de uma lista de
  // feriados malformada; na prática nunca passa de 5 voltas.
  for (let i = 0; i < 15 && !ehDiaUtil(cur); i++) {
    cur = new Date(cur.getTime() + DIA);
  }
  return cur;
}

/** Último dia do mês, respeitando ano bissexto. */
export function ultimoDiaDoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

export type PrecisaoInscricao = "informada" | "exata" | "aproximada";

export interface Inscricao {
  /** A data resolvida, sempre um dia útil quando veio da fórmula. */
  data: Date;
  /** Ano da data — é esta a safra usada nas coortes. */
  safra: number;
  /**
   * `informada`  — o ente mandou a data; usamos a dele.
   * `exata`      — derivada de um vencimento com dia.
   * `aproximada` — derivada de mês/ano, com o dia suposto (ver abaixo).
   */
  precisao: PrecisaoInscricao;
}

/** Vencimento como a base guarda hoje, ou completo quando o ente mandar. */
export interface Vencimento {
  ano: number;
  mes: number;
  /** Ausente em toda a base atual: a ingestão descarta o dia. */
  dia?: number | null;
}

/**
 * Vencimento + 1 ano + 1 dia, rolado para o próximo dia útil.
 *
 * SOBRE O DIA SUPOSTO: sem `dia`, assumimos o ÚLTIMO dia do mês de
 * vencimento. É a escolha conservadora — adia a inscrição em vez de
 * antecipá-la, e assim nunca marca como inscrito um crédito que ainda não
 * poderia estar. O efeito sobre a SAFRA é quase sempre nulo (só muda o ano
 * quando o vencimento cai em dezembro), que é o que importa para as coortes.
 *
 * 29 de fevereiro: somar um ano cai num dia que não existe, então grudamos no
 * último dia de fevereiro (28) antes de somar o dia. Sem isso, o Date rolaria
 * para março e a conta saltaria dois dias.
 */
export function porFormula(venc: Vencimento): Inscricao | null {
  const { ano, mes } = venc;
  if (!Number.isInteger(ano) || ano < 1900 || ano > 2200) return null;
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) return null;

  const temDia = Number.isInteger(venc.dia) && (venc.dia as number) >= 1;
  const diaBase = temDia
    ? Math.min(venc.dia as number, ultimoDiaDoMes(ano, mes))
    : ultimoDiaDoMes(ano, mes);

  const anoAlvo = ano + 1;
  const diaNoAnoSeguinte = Math.min(diaBase, ultimoDiaDoMes(anoAlvo, mes));
  const umAnoDepois = Date.UTC(anoAlvo, mes - 1, diaNoAnoSeguinte);

  const data = proximoDiaUtil(new Date(umAnoDepois + DIA));
  return {
    data,
    safra: data.getUTCFullYear(),
    precisao: temDia ? "exata" : "aproximada",
  };
}

/**
 * A regra completa: usa a data que o ente informou; na falta dela, a fórmula.
 *
 * A data informada NÃO é rolada para dia útil nem conferida contra a fórmula:
 * ela é o fato, e a fórmula é só o substituto. Divergência entre as duas é
 * assunto da validação, não desta função — corrigir calado o dado do ente
 * esconderia justamente o que vale apontar.
 */
export function estimarInscricao(
  informada: Date | string | null | undefined,
  venc: Vencimento | null | undefined,
): Inscricao | null {
  if (informada) {
    const d = informada instanceof Date ? informada : new Date(`${informada}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) {
      return { data: d, safra: d.getUTCFullYear(), precisao: "informada" };
    }
  }
  return venc ? porFormula(venc) : null;
}

/** Só a safra, que é o que as coortes consomem. */
export function safraDeInscricao(
  informada: Date | string | null | undefined,
  venc: Vencimento | null | undefined,
): number | null {
  return estimarInscricao(informada, venc)?.safra ?? null;
}
