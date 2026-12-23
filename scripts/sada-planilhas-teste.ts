/**
 * Situação das planilhas enviadas e o efeito de retirar / voltar a usar.
 * Lógica pura; as mesmas regras estão no banco, conferidas lá.
 *
 * Rodar:  npx tsx scripts/sada-planilhas-teste.ts
 */
import {
  acoesDaPlanilha, anterioresDe, cobremOsMesmosAnos, faixaDeAnos, sairiamDeUso,
  situacaoDaPlanilha, type Importacao,
} from "../lib/sada/planilhas";
import { identidadeDaLinha } from "../lib/sada/import";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  const a = JSON.stringify(obtido), b = JSON.stringify(esperado);
  if (a !== b) { falhas++; console.error(`FALHOU  ${nome}\n   obtido   ${a}\n   esperado ${b}`); }
}

const AGORA = new Date("2026-12-23T12:00:00Z");
const l = (id: number, extra: Partial<Importacao> = {}): Importacao => ({
  id, cnpjOrgao: "111", tipo: "lancamentos", arquivoNome: `a${id}.csv`, anoInicio: 2016, anoFim: 2016,
  vigente: false, linhas: 100, duplicadasRemovidas: 0, criadaEm: "2026-12-01T00:00:00Z",
  publicadaEm: "2026-12-01T00:10:00Z", retiradaEm: null, ...extra,
});

// ------------------------------------------------------------- situação
conferir("em uso", situacaoDaPlanilha(l(1, { vigente: true }), AGORA), "em_uso");
conferir("retirada", situacaoDaPlanilha(l(1, { retiradaEm: "2026-12-02T00:00:00Z" }), AGORA), "retirada");
conferir("substituída", situacaoDaPlanilha(l(1), AGORA), "substituida");
conferir("carga de 2 h atrás: em andamento",
  situacaoDaPlanilha(l(1, { publicadaEm: null, criadaEm: "2026-12-23T10:00:00Z" }), AGORA), "em_andamento");
conferir("carga de 3 dias atrás nunca publicada: não concluída",
  situacaoDaPlanilha(l(1, { publicadaEm: null, criadaEm: "2026-12-20T10:00:00Z" }), AGORA), "nao_concluida");
conferir("em uso vence a marca de retirada", situacaoDaPlanilha(l(1, { vigente: true, retiradaEm: "2026-12-02" }), AGORA), "em_uso");

// ------------------------------------------------------------- anos em comum
conferir("mesmo ano", cobremOsMesmosAnos(l(1), l(2)), true);
conferir("faixas que se tocam na ponta", cobremOsMesmosAnos(l(1, { anoInicio: 2010, anoFim: 2016 }), l(2, { anoInicio: 2016, anoFim: 2020 })), true);
conferir("faixas separadas", cobremOsMesmosAnos(l(1, { anoInicio: 2010, anoFim: 2015 }), l(2)), false);
conferir("sem faixa: cobre tudo", cobremOsMesmosAnos(l(1, { anoInicio: null, anoFim: null }), l(2, { anoInicio: 1999, anoFim: 1999 })), true);
conferir("outro ente", cobremOsMesmosAnos(l(1), l(2, { cnpjOrgao: "222" })), false);
conferir("outro tipo", cobremOsMesmosAnos(l(1), l(2, { tipo: "recebimentos" })), false);

// ------------------------------------------------------------- voltar a usar
const todas = [
  l(1, { anoInicio: 2000, anoFim: 2017, publicadaEm: "2026-11-01T00:00:00Z" }),               // substituída
  l(2, { vigente: true, anoInicio: 2016, anoFim: 2017, publicadaEm: "2026-12-10T00:00:00Z" }), // em uso
  l(3, { vigente: true, anoInicio: 2010, anoFim: 2010 }),                                      // em uso, outro ano
  l(4, { vigente: true, anoInicio: 2018, anoFim: 2018 }),                                      // em uso, fora da faixa
  l(5, { vigente: true, cnpjOrgao: "222" }),                                                   // outro ente
  l(6, { publicadaEm: null, criadaEm: "2026-12-23T11:00:00Z" }),                               // em andamento
  l(7, { anoInicio: 2016, anoFim: 2016, publicadaEm: "2026-12-05T00:00:00Z", retiradaEm: "2026-12-06T00:00:00Z" }),
];
conferir("voltar a 2000–2017 tira de uso TODAS as que cobrem esses anos, e só elas",
  sairiamDeUso(todas[0], todas).map((x) => x.id), [2, 3]);
conferir("voltar uma de 2018 não mexe nas outras", sairiamDeUso(l(9, { anoInicio: 2019, anoFim: 2019 }), todas), []);

// ------------------------------------------------------------- o que pode voltar no lugar
conferir("anteriores da que está em uso: publicadas, fora de uso, mesmos anos, a mais recente primeiro",
  anterioresDe(todas[1], todas).map((x) => x.id), [7, 1]);
conferir("carga nunca publicada não é oferecida", anterioresDe(todas[1], todas).some((x) => x.id === 6), false);
conferir("sem anterior", anterioresDe(todas[3], todas), []);

// ------------------------------------------------------------- ações
conferir("em uso: retirar e repetidas, nunca apagar de vez",
  acoesDaPlanilha("em_uso", true), { retirar: true, voltarAUsar: false, repetidas: true, apagarDeVez: false });
conferir("retirada, usuário comum: volta e repetidas, sem apagar",
  acoesDaPlanilha("retirada", false), { retirar: false, voltarAUsar: true, repetidas: true, apagarDeVez: false });
conferir("substituída, superadmin: pode apagar de vez", acoesDaPlanilha("substituida", true).apagarDeVez, true);
conferir("em andamento: nada, nem para superadmin",
  acoesDaPlanilha("em_andamento", true), { retirar: false, voltarAUsar: false, repetidas: false, apagarDeVez: false });
conferir("não concluída: só apagar, e só superadmin",
  [acoesDaPlanilha("nao_concluida", true).apagarDeVez, acoesDaPlanilha("nao_concluida", false).apagarDeVez, acoesDaPlanilha("nao_concluida", true).voltarAUsar],
  [true, false, false]);

conferir("faixa de um ano", faixaDeAnos(l(1)), "2016");
conferir("faixa de vários", faixaDeAnos(l(1, { anoInicio: 2000, anoFim: 2017 })), "2000–2017");
conferir("sem faixa", faixaDeAnos(l(1, { anoInicio: null, anoFim: null })), "—");

// ------------------------------------------------------------- linha repetida = igual NO ARQUIVO
// O caso que motivou a regra: parcelas do mesmo lançamento diferem só no
// vencimento, que o tipo Lançamentos não grava. No banco ficam iguais; no
// arquivo não são, e não podem ser tratadas como repetidas.
const parcela = (venc: string) => ["284537", "250383", "01/01/2016", "253.37", venc, "834547", "ISS"];
conferir("parcelas com vencimentos diferentes NÃO são a mesma linha",
  identidadeDaLinha(parcela("26/01/2016")) === identidadeDaLinha(parcela("26/02/2016")), false);
conferir("linha igual em todas as colunas é a mesma",
  identidadeDaLinha(parcela("26/01/2016")), identidadeDaLinha(parcela("26/01/2016")));
conferir("espaço nas pontas não faz diferença",
  identidadeDaLinha(["a", " 10 ", null]), identidadeDaLinha(["a", "10", ""]));
conferir("coluna vazia sobrando no fim não faz diferença",
  identidadeDaLinha(["a", "10"]), identidadeDaLinha(["a", "10", null, undefined, ""]));
conferir("coluna vazia NO MEIO faz diferença",
  identidadeDaLinha(["a", "", "10"]) === identidadeDaLinha(["a", "10"]), false);
conferir("célula 'a|b' não se confunde com duas células 'a' e 'b'",
  identidadeDaLinha(["a", "b"]) === identidadeDaLinha(["ab"]), false);
conferir("número e o mesmo número em texto: mesma linha", identidadeDaLinha([10, "x"]), identidadeDaLinha(["10", "x"]));
conferir("datas iguais", identidadeDaLinha([new Date("2016-01-26T00:00:00Z")]), identidadeDaLinha([new Date("2016-01-26T00:00:00Z")]));
// Sem colisão numa amostra grande de linhas quase iguais (só o último dígito muda).
const vistas = new Set<string>();
for (let i = 0; i < 200_000; i++) vistas.add(identidadeDaLinha(["284537", "ISS", "253.37", String(i)]));
conferir("200 mil linhas diferentes, 200 mil identidades", vistas.size, 200_000);

if (falhas > 0) { console.error(`\n${falhas} divergência(s).`); process.exit(1); }
console.log("OK — situação, anos em comum, volta ao uso, anteriores, ações e identidade da linha conferem.");
