/**
 * SADA · dívida mais velha tem de carregar mais encargo que a mais nova.
 *
 * Um crédito que venceu antes passou mais tempo acumulando correção, juros e
 * multa. Então, dentro do mesmo tributo, a razão `total / principal` deve
 * crescer conforme a safra envelhece. Quando o contrário aparece, o defeito
 * está no dado, não no crédito.
 *
 * QUEM MANDA É A VIEW. A detecção que roda em produção é a
 * `sada_vw_incoerencias` (supabase/sada-incoerencia-encargo-invertido.sql);
 * esta função é o espelho dela em TypeScript, e existe por um motivo
 * específico: o enunciado do roadmap — `Valor(t1) > Valor(t2) onde t1 > t2` —
 * admite ler o sentido da comparação ao contrário, e inverter o sinal daria
 * uma verificação que acusa exatamente as safras saudáveis. O teste
 * (`scripts/sada-monotonia-teste.ts`) prega esse sentido.
 *
 * Mexeu aqui, mexa na view — e vice-versa. Os dois freios (mínimo de títulos
 * e folga percentual) têm de ser os mesmos nos dois lados.
 */

/** Mínimo de títulos no ano para a safra entrar na comparação. */
export const MINIMO_TITULOS = 30;

/**
 * Folga sobre a razão da safra mais velha. A razão oscila de ano para ano sem
 * que haja defeito; só acima disso vale apontar.
 */
export const FOLGA = 0.05;

export interface SafraEncargo {
  sigla: string;
  /** Ano de vencimento. */
  ano: number;
  titulos: number;
  principal: number;
  total: number;
}

export interface Inversao {
  sigla: string;
  /** A safra mais velha, que deveria carregar mais. */
  ano: number;
  razao: number;
  /** A safra seguinte COM DADO, que não precisa ser ano + 1. */
  anoNovo: number;
  razaoNovo: number;
  principal: number;
}

/**
 * Safras cuja razão encargo/principal é menor que a da safra seguinte.
 *
 * A comparação é com a PRÓXIMA SAFRA QUE TEM DADO, não com `ano + 1`: um
 * tributo que só aparece em 2018 e 2020 passaria despercebido por uma
 * comparação rígida.
 */
export function inversoesDeEncargo(linhas: SafraEncargo[]): Inversao[] {
  const porSigla = new Map<string, SafraEncargo[]>();
  for (const l of linhas) {
    if (l.titulos < MINIMO_TITULOS) continue;
    if (!(l.principal > 0) || !(l.total > 0)) continue;
    const lista = porSigla.get(l.sigla) ?? [];
    lista.push(l);
    porSigla.set(l.sigla, lista);
  }

  const achados: Inversao[] = [];
  for (const [sigla, lista] of porSigla) {
    lista.sort((a, b) => a.ano - b.ano);
    for (let i = 0; i < lista.length - 1; i++) {
      const velho = lista[i];
      const novo = lista[i + 1];
      const razao = velho.total / velho.principal;
      const razaoNovo = novo.total / novo.principal;
      if (razaoNovo > razao * (1 + FOLGA)) {
        achados.push({
          sigla,
          ano: velho.ano,
          razao,
          anoNovo: novo.ano,
          razaoNovo,
          principal: velho.principal,
        });
      }
    }
  }
  // Maior principal primeiro: é a inversão que mais pesa na carteira.
  return achados.sort((a, b) => b.principal - a.principal);
}
