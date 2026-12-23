/**
 * Fórmula do desconto por pagamento à vista, para um lançamento.
 * A mesma regra está no banco; os casos daqui são os conferidos lá.
 *
 * Rodar:  npx tsx scripts/sada-formulas-teste.ts
 */
import { aplicarDescontoAVista, comDesconto, validarDesconto, type ParcelaLancada } from "../lib/sada/formulas";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  const a = JSON.stringify(obtido), b = JSON.stringify(esperado);
  if (a !== b) { falhas++; console.error(`FALHOU  ${nome}\n   obtido   ${a}\n   esperado ${b}`); }
}
const parcelas = (n: number, valor: number, paga: boolean): ParcelaLancada[] => Array.from({ length: n }, () => ({ valor, paga }));
const so = (r: ReturnType<typeof aplicarDescontoAVista>) => [r.forma, r.valorFormula, r.recebidoFormula];

// ------------------------------------------------------------- sem cota e sem pagamento à vista
conferir("10 parcelas, nada à vista: vale a soma",
  so(aplicarDescontoAVista({ parcelas: parcelas(10, 100, false), pagamentos: [], percentuais: [10] })), ["total", 1000, 0]);
conferir("parcelas pagas uma a uma: vale a soma, recebido é a soma dos pagamentos",
  so(aplicarDescontoAVista({ parcelas: parcelas(10, 100, true), pagamentos: Array(10).fill(100), percentuais: [10] })), ["total", 1000, 1000]);
conferir("sem desconto cadastrado: sempre o total",
  so(aplicarDescontoAVista({ parcelas: [...parcelas(10, 100, false), { valor: 900, paga: true }], pagamentos: [900], percentuais: [] })), ["total", 1900, 900]);

// ------------------------------------------------------------- cota única entre as linhas
const comCota = (cotaPaga: boolean, parcelasPagas: boolean) => [...parcelas(10, 100, parcelasPagas), { valor: 900, paga: cotaPaga }];
const paga = aplicarDescontoAVista({ parcelas: comCota(true, false), pagamentos: [], percentuais: [10] });
conferir("cota paga: vale a cota e as parcelas são ignoradas", so(paga), ["a_vista_cota", 900, 0]);
conferir("cota paga: o que os painéis somam hoje", paga.somaLinhas, 1900);
conferir("cota paga: total sem a cota", paga.total, 1000);
conferir("cota paga: qual desconto casou", paga.percentual, 10);
conferir("cota em aberto: sai da soma, SEM desconto",
  so(aplicarDescontoAVista({ parcelas: comCota(false, false), pagamentos: [], percentuais: [10] })), ["cota_em_aberto", 1000, 0]);
conferir("cota em aberto e parcelas pagas: vale o total",
  so(aplicarDescontoAVista({ parcelas: comCota(false, true), pagamentos: Array(10).fill(100), percentuais: [10] })), ["cota_em_aberto", 1000, 1000]);
conferir("a cota pode vir em qualquer posição",
  aplicarDescontoAVista({ parcelas: [{ valor: 900, paga: true }, ...parcelas(10, 100, false)], pagamentos: [], percentuais: [10] }).forma, "a_vista_cota");
conferir("linha quase igual (1 centavo) NÃO é cota",
  aplicarDescontoAVista({ parcelas: [...parcelas(10, 100, false), { valor: 899.99, paga: true }], pagamentos: [], percentuais: [10] }).forma, "total");
conferir("uma linha só nunca é cota de si mesma",
  aplicarDescontoAVista({ parcelas: [{ valor: 900, paga: true }], pagamentos: [], percentuais: [10] }).forma, "total");

// ------------------------------------------------------------- pagamento à vista nos Recebimentos
const pv = aplicarDescontoAVista({ parcelas: parcelas(10, 100, true), pagamentos: [900], percentuais: [10] });
conferir("pagamento igual ao total com desconto: à vista", so(pv), ["a_vista_pagamento", 900, 900]);
conferir("à vista: os outros pagamentos são ignorados",
  so(aplicarDescontoAVista({ parcelas: parcelas(10, 100, true), pagamentos: [100, 900, 100], percentuais: [10] })), ["a_vista_pagamento", 900, 900]);
conferir("pagamento de outro valor: soma os pagamentos",
  so(aplicarDescontoAVista({ parcelas: parcelas(10, 100, true), pagamentos: [950], percentuais: [10] })), ["total", 1000, 950]);
conferir("dois descontos no ano: casa o segundo",
  [pv.percentual, aplicarDescontoAVista({ parcelas: parcelas(10, 100, true), pagamentos: [950], percentuais: [10, 5] }).percentual], [10, 5]);
conferir("cota em aberto na lista, pagamento à vista achado nos recebimentos",
  so(aplicarDescontoAVista({ parcelas: comCota(false, false), pagamentos: [900], percentuais: [10] })), ["a_vista_pagamento", 900, 900]);

// ------------------------------------------------------------- centavos
// 10 × 33,33 = 333,30; 7,5% de desconto = 308,3025.
conferir("valor com desconto: arredondado e truncado coincidem", comDesconto(BigInt(33330), 7.5).map(String), ["30830"]);
// 3 × 33,35 = 100,05; 10% = 90,045 → 90,05 arredondado, 90,04 truncado.
conferir("meio centavo: os dois fechamentos", comDesconto(BigInt(10005), 10).map(String), ["9005", "9004"]);
conferir("aceita o truncado", aplicarDescontoAVista({ parcelas: parcelas(3, 33.35, true), pagamentos: [90.04], percentuais: [10] }).forma, "a_vista_pagamento");
conferir("aceita o arredondado", aplicarDescontoAVista({ parcelas: parcelas(3, 33.35, true), pagamentos: [90.05], percentuais: [10] }).forma, "a_vista_pagamento");
conferir("não aceita 1 centavo além", aplicarDescontoAVista({ parcelas: parcelas(3, 33.35, true), pagamentos: [90.06], percentuais: [10] }).forma, "total");
conferir("soma de centavos sem erro de ponto flutuante",
  aplicarDescontoAVista({ parcelas: parcelas(3, 0.1, false), pagamentos: [], percentuais: [10] }).total, 0.3);

// ------------------------------------------------------------- cadastro
conferir("cadastro válido", validarDesconto("IPTU", 2016, 2017, 10), null);
conferir("sem tributo", !!validarDesconto(" ", 2016, 2016, 10), true);
conferir("intervalo invertido", !!validarDesconto("IPTU", 2017, 2016, 10), true);
conferir("0% não é desconto", !!validarDesconto("IPTU", 2016, 2016, 0), true);
conferir("100% não é desconto", !!validarDesconto("IPTU", 2016, 2016, 100), true);
conferir("4 casas decimais", !!validarDesconto("IPTU", 2016, 2016, 7.1234), true);
conferir("3 casas decimais", validarDesconto("IPTU", 2016, 2016, 7.125), null);

if (falhas > 0) { console.error(`\n${falhas} divergência(s).`); process.exit(1); }
console.log("OK — sem cota, cota paga, cota em aberto, pagamento à vista, centavos e cadastro conferem.");
