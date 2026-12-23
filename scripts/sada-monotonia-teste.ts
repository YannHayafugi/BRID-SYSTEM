/**
 * Prega o SENTIDO da comparação de encargos entre safras.
 *
 * O enunciado do roadmap — `Valor(t1) > Valor(t2) onde t1 > t2` — admite ser
 * lido ao contrário, e inverter o sinal daria uma verificação que acusa
 * exatamente as safras saudáveis e deixa passar as defeituosas. É esse erro,
 * que não dá sintoma nenhum, que este teste existe para impedir.
 *
 * Rodar:  npx tsx scripts/sada-monotonia-teste.ts
 */
import {
  FOLGA,
  MINIMO_TITULOS,
  inversoesDeEncargo,
  type SafraEncargo,
} from "../lib/sada/monotonia";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  if (!Object.is(obtido, esperado)) {
    falhas++;
    console.error(`FALHOU  ${nome}: obtido ${obtido}, esperado ${esperado}`);
  }
}

/** Safra com `razao` encargo/principal pedida, e títulos suficientes. */
const safra = (sigla: string, ano: number, razao: number, titulos = 100): SafraEncargo => ({
  sigla,
  ano,
  titulos,
  principal: 1_000_000,
  total: 1_000_000 * razao,
});

// --------------------------------------------------------- o caso saudável
// Quanto mais velha a safra, maior o encargo acumulado. Nada a apontar.
const saudavel = [
  safra("IPTU", 2018, 1.9),
  safra("IPTU", 2019, 1.7),
  safra("IPTU", 2020, 1.5),
  safra("IPTU", 2021, 1.3),
  safra("IPTU", 2022, 1.1),
];
conferir("carteira saudável não acusa", inversoesDeEncargo(saudavel).length, 0);

// ------------------------------------------------------------- a inversão
// 2019 é mais velha que 2020 e mesmo assim acumulou MENOS: é o defeito.
const invertida = [
  safra("IPTU", 2018, 1.9),
  safra("IPTU", 2019, 1.2),
  safra("IPTU", 2020, 1.6),
  safra("IPTU", 2021, 1.3),
];
const achados = inversoesDeEncargo(invertida);
conferir("acusa uma inversão", achados.length, 1);
conferir("aponta a safra velha", achados[0]?.ano, 2019);
conferir("nomeia a safra nova", achados[0]?.anoNovo, 2020);
conferir("tributo certo", achados[0]?.sigla, "IPTU");

// O sentido, dito de outro jeito: inverter a série inteira transforma a
// carteira saudável em defeituosa e vice-versa. Se alguém trocar o sinal na
// função, esta dupla passa a falhar.
const aoContrario = saudavel.map((s, i) => ({ ...s, ano: saudavel[saudavel.length - 1 - i].ano }));
conferir("série ao contrário acusa", inversoesDeEncargo(aoContrario).length > 0, true);

// ----------------------------------------------------------- freio: folga
// Diferença dentro da folga é oscilação normal, não defeito.
const dentroDaFolga = [safra("ISS", 2020, 1.00), safra("ISS", 2021, 1.0 * (1 + FOLGA))];
conferir("dentro da folga não acusa", inversoesDeEncargo(dentroDaFolga).length, 0);

const acimaDaFolga = [safra("ISS", 2020, 1.00), safra("ISS", 2021, 1.0 * (1 + FOLGA) + 0.01)];
conferir("acima da folga acusa", inversoesDeEncargo(acimaDaFolga).length, 1);

// -------------------------------------------------------- freio: amostra
const poucosTitulos = [
  safra("TAXA", 2020, 1.0, MINIMO_TITULOS - 1),
  safra("TAXA", 2021, 2.0, MINIMO_TITULOS - 1),
];
conferir("amostra pequena não acusa", inversoesDeEncargo(poucosTitulos).length, 0);

const amostraNoLimite = [
  safra("TAXA", 2020, 1.0, MINIMO_TITULOS),
  safra("TAXA", 2021, 2.0, MINIMO_TITULOS),
];
conferir("amostra no limite acusa", inversoesDeEncargo(amostraNoLimite).length, 1);

// ------------------------------------------------------------- buraco de ano
// 2018 e 2020, sem 2019: comparar com `ano + 1` perderia a inversão.
const comBuraco = [safra("ITBI", 2018, 1.0), safra("ITBI", 2020, 2.0)];
conferir("compara com a próxima safra com dado", inversoesDeEncargo(comBuraco).length, 1);
conferir("buraco: ano novo é 2020", inversoesDeEncargo(comBuraco)[0]?.anoNovo, 2020);

// --------------------------------------------------- tributos não se misturam
// IPTU saudável e ISS invertido no mesmo ente: só o ISS aparece. Tributos
// diferentes têm multa e juros diferentes; compará-los acusaria sempre.
const doisTributos = [
  safra("IPTU", 2020, 1.8),
  safra("IPTU", 2021, 1.4),
  safra("ISS", 2020, 1.0),
  safra("ISS", 2021, 1.9),
];
const mistos = inversoesDeEncargo(doisTributos);
conferir("só o tributo defeituoso", mistos.length, 1);
conferir("e é o ISS", mistos[0]?.sigla, "ISS");

// --------------------------------------------------------- linhas inválidas
const invalidas: SafraEncargo[] = [
  { sigla: "X", ano: 2020, titulos: 100, principal: 0, total: 500 },
  { sigla: "X", ano: 2021, titulos: 100, principal: 1000, total: 0 },
];
conferir("principal zero e total zero saem", inversoesDeEncargo(invalidas).length, 0);
conferir("lista vazia", inversoesDeEncargo([]).length, 0);

// ------------------------------------------------------------------- ordem
// A de maior principal vem primeiro: é a que mais pesa na carteira.
const porPeso: SafraEncargo[] = [
  { sigla: "A", ano: 2020, titulos: 100, principal: 10_000, total: 10_000 },
  { sigla: "A", ano: 2021, titulos: 100, principal: 10_000, total: 30_000 },
  { sigla: "B", ano: 2020, titulos: 100, principal: 5_000_000, total: 5_000_000 },
  { sigla: "B", ano: 2021, titulos: 100, principal: 5_000_000, total: 15_000_000 },
];
conferir("maior principal primeiro", inversoesDeEncargo(porPeso)[0]?.sigla, "B");

if (falhas > 0) {
  console.error(`\n${falhas} divergência(s).`);
  process.exit(1);
}
console.log(
  "OK — sentido da comparação, folga, amostra mínima, buraco de ano, " +
    "separação por tributo e ordem por peso conferem.",
);
