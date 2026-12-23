/**
 * Confere o limite de tempo usado pelo middleware na conferência de sessão.
 *
 * Rodar:  npx tsx scripts/prazo-teste.ts
 */
import { comPrazo } from "../lib/prazo";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  if (!Object.is(obtido, esperado)) {
    falhas++;
    console.error(`FALHOU  ${nome}: obtido ${obtido}, esperado ${esperado}`);
  }
}

const demora = <T>(v: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const falha = (ms: number) =>
  new Promise<string>((_, rej) => setTimeout(() => rej(new Error("caiu")), ms));

async function main() {
  conferir("resposta a tempo passa", await comPrazo(demora("ok", 10), 200), "ok");
  conferir("resposta lenta vira null", await comPrazo(demora("ok", 200), 20), null);

  // Rejeição é tratada como estouro: para quem chama é o mesmo desfecho.
  conferir("rejeição vira null", await comPrazo(falha(5), 200), null);
  conferir("rejeição imediata vira null",
    await comPrazo(Promise.reject(new Error("já")), 200), null);

  // Valores que seriam descartados por um teste de veracidade.
  conferir("false sobrevive", await comPrazo(Promise.resolve(false), 200), false);
  conferir("zero sobrevive", await comPrazo(Promise.resolve(0), 200), 0);
  conferir("string vazia sobrevive", await comPrazo(Promise.resolve(""), 200), "");

  // Prazo zero não espera nem o microtask seguinte.
  conferir("prazo zero estoura", await comPrazo(demora("ok", 50), 0), null);

  // O temporizador é cancelado quando a promessa ganha: se não fosse, este
  // script ficaria de pé por mais 30 segundos depois de imprimir o resultado.
  const comeco = Date.now();
  await comPrazo(demora("ok", 5), 30_000);
  conferir("não espera o prazo quando já respondeu", Date.now() - comeco < 1000, true);

  if (falhas > 0) {
    console.error(`\n${falhas} divergência(s).`);
    process.exit(1);
  }
  console.log("OK — prazo, rejeição, valores falsos e cancelamento do temporizador conferem.");
}

void main();
