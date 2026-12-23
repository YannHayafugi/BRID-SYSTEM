/**
 * Aplica os arquivos SQL de supabase/ num banco, NA ORDEM.
 *
 * Existe para a fase 3 da migração não ser treze coisas feitas à mão: a
 * ordem importa (a MV de leitura precisa das views, a de validação precisa
 * das regras), e um arquivo esquecido no meio só aparece como tela quebrada
 * semanas depois.
 *
 * Todos os arquivos são idempotentes, então rodar de novo é seguro — é
 * assim que se acrescenta uma migração nova a um banco que já existe.
 *
 * COMO RODAR
 *
 *   1. Exporte a conexão (NUNCA passe por argumento: a linha de comando fica
 *      no histórico do shell, e a senha vai junto):
 *
 *        export SADA_DB_URL='postgres://postgres:SENHA@host:5432/postgres'
 *
 *   2. Veja o que seria feito, sem tocar no banco:
 *
 *        npm run sada:migrar
 *
 *   3. Aplique de verdade:
 *
 *        npm run sada:migrar -- --sim
 *
 * O padrão é NÃO aplicar. Uma ferramenta que mexe no esquema de produção ao
 * ser chamada sem argumento é uma ferramenta esperando um acidente.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

/**
 * A ordem. Esta lista é a fonte da verdade — o infra/README.md aponta para
 * cá em vez de repetir, para as duas não divergirem.
 *
 * Quem acrescentar um arquivo em supabase/ e não puser aqui vai ver o aviso
 * de "fora da lista" no fim da execução.
 */
const ORDEM = [
  // Esqueleto: tabelas do app e do SADA.
  "schema-unificado.sql",
  // Logo depois do esqueleto: getProfileAtual lê estas colunas em toda
  // requisição, e elas nunca tinham entrado em SQL nenhum do repositório.
  "gp-profiles-superadmin.sql",
  "sada-schema.sql",
  "rls-gp-politicas.sql",
  // Cadastros e recursos que vieram depois.
  "sada-regras-tributarias.sql",
  "sada-spec-e-envios.sql",
  "seed-spec-info-request-v1.sql",
  "sada-depara-ano-e-opcionais.sql",
  "sada-importacao-servidor.sql",
  "sada-cnpj-status.sql",
  // Correções sobre o que já existe.
  "correcao-pago-maior-que-titulo.sql",
  "sada-incoerencia-encargo-invertido.sql",
  // Materializações: dependem das views acima já existirem.
  "sada-mv-leitura.sql",
  "sada-mv-validacao-tributaria.sql",
  // Debênture.
  "sada-deb-categoria-e-coortes.sql",
  "sada-deb-modelo.sql",
];

/**
 * Arquivos de supabase/ que NÃO entram, e por quê. Documentado para o aviso
 * do fim não virar ruído que todo mundo aprende a ignorar.
 */
const FORA = new Map([
  ["recriar-schema.sql", "destrutivo — recria o esquema do zero, é ferramenta de emergência"],
  ["migracao-sada-clientes-e-qualidade.sql", "já incorporado ao sada-schema.sql"],
  ["migracao-sada-cnpj-e-mapas.sql", "já incorporado ao sada-schema.sql"],
  ["consulta-cnpj.sql", "consulta avulsa, não é migração"],
]);

const PASTA = join(process.cwd(), "supabase");

/** Endereço sem a senha, para poder aparecer na tela e no log. */
function semSegredo(url: string): string {
  try {
    const u = new URL(url);
    return `${u.username || "?"}@${u.hostname}:${u.port || "5432"}${u.pathname}`;
  } catch {
    return "(conexão em formato não reconhecido)";
  }
}

async function main() {
  const aplicar = process.argv.includes("--sim");
  const url = process.env.SADA_DB_URL;

  if (!url) {
    console.error(
      "SADA_DB_URL não definida.\n\n" +
        "  export SADA_DB_URL='postgres://postgres:SENHA@host:5432/postgres'\n\n" +
        "Não passe a conexão por argumento: ela fica no histórico do shell.",
    );
    process.exit(1);
  }

  const arquivos = ORDEM.map((nome) => {
    try {
      return { nome, sql: readFileSync(join(PASTA, nome), "utf8") };
    } catch {
      console.error(`Arquivo da lista não existe: supabase/${nome}`);
      process.exit(1);
    }
  }) as { nome: string; sql: string }[];

  console.log(`Banco : ${semSegredo(url)}`);
  console.log(`Modo  : ${aplicar ? "APLICANDO" : "simulação (use -- --sim para aplicar)"}`);
  console.log(`Passos: ${arquivos.length}\n`);

  if (!aplicar) {
    for (const [i, a] of arquivos.entries()) {
      const linhas = a.sql.split("\n").length;
      console.log(`  ${String(i + 1).padStart(2)}. ${a.nome.padEnd(42)} ${linhas} linhas`);
    }
    console.log("\nNada foi executado.");
    avisarForaDaLista();
    return;
  }

  const cliente = new Client({ connectionString: url });
  await cliente.connect();

  try {
    for (const [i, a] of arquivos.entries()) {
      const rotulo = `${String(i + 1).padStart(2)}/${arquivos.length} ${a.nome}`;
      const comeco = Date.now();
      process.stdout.write(`  ${rotulo.padEnd(50)}`);
      try {
        // O arquivo inteiro numa chamada só: vários deles trazem o próprio
        // `begin/commit`, e envolvê-los numa transação daqui quebraria.
        await cliente.query(a.sql);
        console.log(`ok   ${Date.now() - comeco} ms`);
      } catch (e) {
        const erro = e as { message?: string; hint?: string; position?: string };
        console.log("FALHOU");
        console.error(`\n  ${a.nome}: ${erro.message ?? e}`);
        if (erro.hint) console.error(`  dica: ${erro.hint}`);
        console.error(
          "\nParei aqui. Os arquivos anteriores já foram aplicados e são " +
            "idempotentes — corrija a causa e rode de novo, que eles passam batido.",
        );
        process.exit(1);
      }
    }
  } finally {
    await cliente.end();
  }

  console.log("\nTodos aplicados.");
  avisarForaDaLista();
  console.log(
    "\nConfira antes de seguir:\n" +
      "  select count(*) from pg_matviews where schemaname = 'public';\n" +
      "  select public.sada_refresh_mvs();",
  );
}

/** Arquivo em supabase/ que não está na ORDEM nem na lista de exceções. */
function avisarForaDaLista() {
  // Importação tardia: o aviso é secundário e não vale carregar fs no topo
  // de um caminho que pode nem chegar aqui.
  const { readdirSync } = require("node:fs") as typeof import("node:fs");
  const todos = readdirSync(PASTA).filter((f) => f.endsWith(".sql"));
  const soltos = todos.filter((f) => !ORDEM.includes(f) && !FORA.has(f));
  if (soltos.length === 0) return;
  console.log("\n⚠ Fora da lista de migração (acrescente em ORDEM ou em FORA):");
  for (const f of soltos) console.log(`    ${f}`);
}

void main();
