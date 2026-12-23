/**
 * Fórmulas · desconto por pagamento à vista.
 *
 * A regra para UM lançamento, pura. Quem calcula sobre a base é o banco
 * (supabase/sada-formulas.sql); esta é a mesma regra, escrita para ser lida
 * e testada, e para a tela mostrar o exemplo com os números de quem cadastra.
 *
 *   1. Pago à vista, o lançamento vale o total com x% de desconto; senão,
 *      vale o total.
 *   2. Se uma das parcelas for igual ao valor com desconto, as outras são
 *      ignoradas; senão, somam-se as parcelas.
 */

export interface ParcelaLancada { valor: number; paga: boolean }

export interface EntradaDesconto {
  /** As linhas do lançamento, como vieram no arquivo de Lançamentos. */
  parcelas: ParcelaLancada[];
  /** Os pagamentos do mesmo lançamento, do arquivo de Recebimentos. */
  pagamentos: number[];
  /** Descontos cadastrados para o tributo e o exercício, em %. */
  percentuais: number[];
}

export type FormaDePagamento =
  /** A cota única está entre as linhas do lançamento e foi paga. */
  | "a_vista_cota"
  /** Um pagamento é igual ao total com desconto. */
  | "a_vista_pagamento"
  /** A cota única está entre as linhas, mas não foi paga: sai da soma, sem desconto. */
  | "cota_em_aberto"
  | "total";

export interface ResultadoDesconto {
  forma: FormaDePagamento;
  /** Todas as linhas somadas — o que os painéis mostram hoje. */
  somaLinhas: number;
  /** Soma das parcelas, sem a linha da cota única. */
  total: number;
  valorFormula: number;
  recebido: number;
  recebidoFormula: number;
  /** O desconto que casou, quando houve. */
  percentual: number | null;
}

// Tudo em centavos inteiros: "igual" é igual ao centavo, e número com vírgula
// não garante isso (0.1 + 0.2).
const centavos = (v: number) => BigInt(Math.round(v * 100));
const reais = (c: bigint) => Number(c) / 100;
// O projeto compila para ES2017, que não aceita o literal `ZERO`.
const ZERO = BigInt(0), MEIO = BigInt(50000), CEM_MIL = BigInt(100000);

/**
 * O valor com desconto, em centavos: arredondado e truncado. Cada sistema de
 * prefeitura fecha o centavo de um jeito, e os dois são o resultado exato da
 * conta — aceitar ambos não é tolerância.
 */
export function comDesconto(totalCentavos: bigint, percentual: number): bigint[] {
  const fator = BigInt(Math.round((100 - percentual) * 1000));     // 3 casas no percentual
  const bruto = totalCentavos * fator;
  const truncado = bruto / CEM_MIL;
  const arredondado = (bruto + MEIO) / CEM_MIL;
  return truncado === arredondado ? [arredondado] : [arredondado, truncado];
}

export function aplicarDescontoAVista(e: EntradaDesconto): ResultadoDesconto {
  const linhas = e.parcelas.map((p) => ({ c: centavos(p.valor), paga: p.paga }));
  const soma = linhas.reduce((s, l) => s + l.c, ZERO);
  const recebido = e.pagamentos.reduce((s, v) => s + centavos(v), ZERO);

  // 1. A cota única entre as linhas: a que vale o desconto sobre as OUTRAS.
  let cota: { c: bigint; paga: boolean; percentual: number } | null = null;
  if (linhas.length >= 2) {
    for (const l of linhas) {
      const outras = soma - l.c;
      if (outras <= ZERO) continue;
      const p = e.percentuais.find((x) => comDesconto(outras, x).includes(l.c));
      if (p === undefined) continue;
      // Havendo mais de uma candidata, vence a que está paga.
      if (!cota || (l.paga && !cota.paga)) cota = { c: l.c, paga: l.paga, percentual: p };
    }
  }
  const total = soma - (cota?.c ?? ZERO);

  const base = { somaLinhas: reais(soma), total: reais(total), recebido: reais(recebido) };

  if (cota?.paga) {
    return { ...base, forma: "a_vista_cota", valorFormula: reais(cota.c), recebidoFormula: reais(recebido), percentual: cota.percentual };
  }

  // 2. Um pagamento igual ao total com desconto.
  if (total > ZERO) {
    for (const p of e.percentuais) {
      const alvos = comDesconto(total, p);
      const pago = e.pagamentos.map(centavos).filter((v) => alvos.includes(v)).sort((a, b) => (a < b ? -1 : 1))[0];
      if (pago !== undefined) {
        // Os outros pagamentos do lançamento são ignorados, como pede a regra.
        return { ...base, forma: "a_vista_pagamento", valorFormula: reais(pago), recebidoFormula: reais(pago), percentual: p };
      }
    }
  }

  return {
    ...base,
    forma: cota ? "cota_em_aberto" : "total",
    valorFormula: reais(total),
    recebidoFormula: reais(recebido),
    percentual: null,
  };
}

/** Uma linha do resultado do banco (sada_formula_desconto_resumo). */
export interface ResumoDesconto {
  ano: number;
  sigla: string;
  percentuais: string;
  lancamentos: number;
  a_vista_cota: number;
  cota_em_aberto: number;
  a_vista_pagamento: number;
  sem_juncao: number;
  soma_linhas: number;
  total: number;
  valor_formula: number;
  recebido: number;
  recebido_formula: number;
}

export interface DescontoCadastrado {
  id: number;
  sigla: string;
  exercicio: number;
  percentual: number;
  observacao: string | null;
}

/** Confere o que vem do formulário. Devolve o erro em texto, ou null. */
export function validarDesconto(sigla: string, de: number, ate: number, percentual: number): string | null {
  if (!sigla.trim()) return "Informe o tributo.";
  if (!Number.isInteger(de) || !Number.isInteger(ate) || de < 1900 || ate > 2200) return "Informe o exercício (ano com 4 dígitos).";
  if (ate < de) return "O exercício final não pode ser menor que o inicial.";
  if (ate - de > 60) return "Intervalo de exercícios grande demais.";
  if (!Number.isFinite(percentual) || percentual <= 0 || percentual >= 100) return "O desconto tem de ser maior que 0% e menor que 100%.";
  if (Math.abs(percentual * 1000 - Math.round(percentual * 1000)) > 1e-6) return "O desconto aceita até 3 casas decimais.";
  return null;
}
