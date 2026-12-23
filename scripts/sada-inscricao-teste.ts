/**
 * Confere a data de inscrição em dívida ativa derivada do vencimento.
 *
 * As datas de Páscoa abaixo são as do calendário gregoriano, conferíveis em
 * qualquer almanaque; os feriados móveis saem delas. Os casos de rolagem
 * foram escolhidos onde a conta tem como errar: fim de semana, feriado
 * encostado no fim de semana, virada de ano, ano bissexto e 29 de fevereiro.
 *
 * Rodar:  npx tsx scripts/sada-inscricao-teste.ts
 */
import {
  domingoDePascoa,
  ehDiaUtil,
  estimarInscricao,
  feriadosNacionais,
  porFormula,
  proximoDiaUtil,
  safraDeInscricao,
  ultimoDiaDoMes,
} from "../lib/sada/inscricao";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  if (!Object.is(obtido, esperado)) {
    falhas++;
    console.error(`FALHOU  ${nome}: obtido ${obtido}, esperado ${esperado}`);
  }
}
const dia = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const em = (s: string) => new Date(`${s}T00:00:00Z`);

// ------------------------------------------------------------------ Páscoa
conferir("Páscoa 2024", dia(domingoDePascoa(2024)), "2024-03-31");
conferir("Páscoa 2025", dia(domingoDePascoa(2025)), "2025-04-20");
conferir("Páscoa 2026", dia(domingoDePascoa(2026)), "2026-04-05");
conferir("Páscoa 2027", dia(domingoDePascoa(2027)), "2027-03-28");

// --------------------------------------------------------------- feriados
const f2025 = feriadosNacionais(2025);
conferir("Carnaval 2025 (terça)", f2025.has("2025-03-04"), true);
conferir("Sexta-feira Santa 2025", f2025.has("2025-04-18"), true);
conferir("Corpus Christi 2025", f2025.has("2025-06-19"), true);
conferir("Natal", f2025.has("2025-12-25"), true);
conferir("dia comum não é feriado", f2025.has("2025-03-05"), false);

// Consciência Negra só vale como nacional a partir de 2024: datar um crédito
// de 2019 com o calendário de hoje produziria uma data que não existia.
conferir("Consciência Negra em 2024", feriadosNacionais(2024).has("2024-11-20"), true);
conferir("Consciência Negra em 2019", feriadosNacionais(2019).has("2019-11-20"), false);

// --------------------------------------------------------------- dia útil
conferir("sábado não é útil", ehDiaUtil(em("2025-03-08")), false);
conferir("domingo não é útil", ehDiaUtil(em("2025-03-09")), false);
conferir("segunda comum é útil", ehDiaUtil(em("2025-03-10")), true);
conferir("feriado não é útil", ehDiaUtil(em("2025-12-25")), false);
conferir("dia útil não rola", dia(proximoDiaUtil(em("2025-03-10"))), "2025-03-10");
conferir("sábado rola para segunda", dia(proximoDiaUtil(em("2025-03-08"))), "2025-03-10");
// 25/12/2025 é quinta; 26 é sexta comum.
conferir("Natal 2025 rola para a sexta", dia(proximoDiaUtil(em("2025-12-25"))), "2025-12-26");
// 01/01/2022 é sábado: rola para segunda, 03/01.
conferir("1º de janeiro de 2022", dia(proximoDiaUtil(em("2022-01-01"))), "2022-01-03");

// -------------------------------------------------------- último dia do mês
conferir("fevereiro comum", ultimoDiaDoMes(2025, 2), 28);
conferir("fevereiro bissexto", ultimoDiaDoMes(2024, 2), 29);
conferir("abril", ultimoDiaDoMes(2025, 4), 30);

// ------------------------------------------------------ vencimento + 1a + 1d
// Com dia: 10/03/2020 -> 11/03/2021 (quinta, dia útil).
conferir("com dia, cai em dia útil", dia(porFormula({ ano: 2020, mes: 3, dia: 10 })?.data), "2021-03-11");
conferir("com dia, precisão", porFormula({ ano: 2020, mes: 3, dia: 10 })?.precisao, "exata");

// 05/03/2020 -> 06/03/2021 é sábado -> segunda 08/03.
conferir("com dia, rola o fim de semana", dia(porFormula({ ano: 2020, mes: 3, dia: 5 })?.data), "2021-03-08");

// Sem dia, assume o último do mês: 31/03/2020 -> 01/04/2021 (quinta).
conferir("sem dia, usa o fim do mês", dia(porFormula({ ano: 2020, mes: 3 })?.data), "2021-04-01");
conferir("sem dia, precisão", porFormula({ ano: 2020, mes: 3 })?.precisao, "aproximada");

// Dezembro é o único mês em que o dia suposto muda a SAFRA:
// 31/12/2020 + 1 ano + 1 dia = 01/01/2022, que é feriado e sábado -> 03/01/2022.
conferir("dezembro vira safra seguinte", dia(porFormula({ ano: 2020, mes: 12 })?.data), "2022-01-03");
conferir("dezembro: safra", porFormula({ ano: 2020, mes: 12 })?.safra, 2022);

// 29/02/2020: somar um ano cai num dia inexistente -> gruda em 28/02/2021
// (domingo) e soma o dia -> 01/03/2021, segunda.
conferir("29 de fevereiro", dia(porFormula({ ano: 2020, mes: 2, dia: 29 })?.data), "2021-03-01");

// Dia maior que o mês comporta (31 de abril não existe): gruda em 30, soma o
// dia e cai em 01/05/2022 — que é domingo E Dia do Trabalho, logo rola para
// segunda. Dois motivos de rolagem empilhados no mesmo dia.
conferir("dia inválido é aparado", dia(porFormula({ ano: 2021, mes: 4, dia: 31 })?.data), "2022-05-02");

// Entrada sem sentido não vira data.
conferir("mês 13", porFormula({ ano: 2020, mes: 13 }), null);
conferir("mês zero", porFormula({ ano: 2020, mes: 0 }), null);
conferir("ano absurdo", porFormula({ ano: 1700, mes: 5 }), null);

// ------------------------------------------------------------ a regra toda
// A data do ente vence a fórmula, e NÃO é rolada para dia útil: ela é o fato.
// 2021-03-06 é sábado e assim fica.
const comInformada = estimarInscricao("2021-03-06", { ano: 2020, mes: 3, dia: 5 });
conferir("informada prevalece", dia(comInformada?.data), "2021-03-06");
conferir("informada não é rolada", comInformada?.precisao, "informada");

conferir("sem informada, cai na fórmula",
  dia(estimarInscricao(null, { ano: 2020, mes: 3, dia: 10 })?.data), "2021-03-11");
conferir("informada inválida cai na fórmula",
  estimarInscricao("31/12/2021", { ano: 2020, mes: 3, dia: 10 })?.precisao, "exata");
conferir("sem nada, sem data", estimarInscricao(null, null), null);

conferir("safra pela informada", safraDeInscricao("2021-03-06", null), 2021);
conferir("safra pela fórmula", safraDeInscricao(null, { ano: 2020, mes: 12 }), 2022);
conferir("safra sem dado", safraDeInscricao(null, null), null);

// A safra derivada é sempre o ano seguinte ao vencimento, fora dezembro.
const janAnov = Array.from({ length: 11 }, (_, i) =>
  porFormula({ ano: 2020, mes: i + 1 })?.safra);
conferir("janeiro a novembro: safra + 1", janAnov.every((s) => s === 2021), true);

if (falhas > 0) {
  console.error(`\n${falhas} divergência(s).`);
  process.exit(1);
}
console.log(
  "OK — Páscoa, feriados nacionais, rolagem de dia útil, 29 de fevereiro, " +
    "virada de dezembro e precedência da data informada conferem.",
);
