/**
 * Confere a consolidação dos quatro arquivos obrigatórios por ente.
 *
 * Rodar:  npx tsx scripts/sada-arquivos-teste.ts
 */
import { ARQUIVOS_OBRIGATORIOS, resumirArquivos, type ArquivoDoEnte } from "../lib/sada/arquivos";
import { TIPOS_SADA, type TipoSada } from "../lib/sada/import";

let falhas = 0;
function conferir(nome: string, obtido: unknown, esperado: unknown) {
  if (!Object.is(obtido, esperado)) {
    falhas++;
    console.error(`FALHOU  ${nome}: obtido ${obtido}, esperado ${esperado}`);
  }
}

const linha = (cnpj: string, tipo: TipoSada, importado: boolean, anos?: [number, number]): ArquivoDoEnte => ({
  cnpjOrgao: cnpj, tipo, importado, linhas: importado ? 1000 : 0,
  anoInicio: importado && anos ? anos[0] : null, anoFim: importado && anos ? anos[1] : null,
  ultimaImportacao: importado ? "2026-12-23" : null,
});
/** As quatro linhas que a view devolve para um ente. */
const ente = (cnpj: string, tem: TipoSada[], anos: [number, number] = [2015, 2024]) =>
  ARQUIVOS_OBRIGATORIOS.map(({ tipo }) => linha(cnpj, tipo, tem.includes(tipo), anos));

// Os quatro obrigatórios são exatamente os quatro tipos que o sistema importa:
// tipo novo sem entrar aqui ficaria fora da cobrança, sem erro nenhum.
conferir("cobre todos os tipos",
  ARQUIVOS_OBRIGATORIOS.map((a) => a.tipo).sort().join(","), [...TIPOS_SADA].sort().join(","));
conferir("ordem de quem analisa",
  ARQUIVOS_OBRIGATORIOS.map((a) => a.tipo).join(","),
  "lancamentos,recebimentos,divida_ativa,recebimentos_da");

// Ente com os quatro.
const completo = resumirArquivos(ente("1", ["lancamentos", "recebimentos", "divida_ativa", "recebimentos_da"]));
conferir("completo: 1 ente", completo.entes, 1);
conferir("completo: conta como completo", completo.completos, 1);
conferir("completo: nada em falta", completo.faltando, 0);

// O estado real do primeiro ente da base antiga: estoque e lançamentos sim,
// os dois recebimentos não.
const parcial = resumirArquivos(ente("1", ["lancamentos", "divida_ativa"]));
conferir("parcial: não é completo", parcial.completos, 0);
conferir("parcial: dois em falta", parcial.faltando, 2);
conferir("parcial: quais faltam",
  parcial.arquivos.filter((a) => a.entesSem.length).map((a) => a.tipo).join(","),
  "recebimentos,recebimentos_da");

// Cliente recém-vinculado, sem arquivo nenhum: os quatro em falta.
const vazio = resumirArquivos(ente("9", []));
conferir("recém-cadastrado: 4 em falta", vazio.faltando, 4);
conferir("recém-cadastrado: aparece na contagem de entes", vazio.entes, 1);

// Vários entes: a lista de cobrança é por arquivo, com os CNPJs.
const varios = resumirArquivos([
  ...ente("1", ["lancamentos", "recebimentos", "divida_ativa", "recebimentos_da"], [2010, 2020]),
  ...ente("2", ["divida_ativa"], [2015, 2025]),
  ...ente("3", []),
]);
conferir("vários: 3 entes", varios.entes, 3);
conferir("vários: só 1 completo", varios.completos, 1);
conferir("vários: 3 + 4 em falta", varios.faltando, 7);
const da = varios.arquivos.find((a) => a.tipo === "divida_ativa")!;
conferir("estoque: dois entes têm", da.entesCom, 2);
conferir("estoque: quem não tem", da.entesSem.join(","), "3");
conferir("estoque: anos somam os entes", `${da.anoInicio}-${da.anoFim}`, "2010-2025");
conferir("estoque: linhas somam", da.linhas, 2000);

// Lote vigente com zero linha é importação que não trouxe nada: não conta.
const zerado = resumirArquivos([
  { ...linha("1", "divida_ativa", false), linhas: 0 },
]);
conferir("lote sem linha não conta", zerado.arquivos.find((a) => a.tipo === "divida_ativa")!.entesCom, 0);

conferir("sem ente nenhum", resumirArquivos([]).entes, 0);
conferir("sem ente: nada em falta", resumirArquivos([]).faltando, 0);

if (falhas > 0) {
  console.error(`\n${falhas} divergência(s).`);
  process.exit(1);
}
console.log("OK — quatro arquivos obrigatórios: completo, parcial, recém-cadastrado e vários entes conferem.");
