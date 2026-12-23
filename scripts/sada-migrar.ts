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

const PASTA = join(process.cwd(), "supabase");

/**
 * A ordem vem de supabase/ORDEM.txt, que também é lida pelo
 * infra/aplicar-esquema.sh — o caminho de quem está dentro do servidor, sem
 * node. Um arquivo só para os dois leitores, para as duas ordens não poderem
 * divergir.
 */
const PASSOS = readFileSync(join(PASTA, "ORDEM.txt"), "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"))
  .map((l) => {
    // "sempre:" marca os arquivos que rodam em toda execução — os que olham
    // para o que existe no banco e precisam ver as tabelas novas.
    const sempre = l.startsWith("sempre:");
    return { nome: sempre ? l.slice("sempre:".length).trim() : l, sempre };
  });
const ORDEM = PASSOS.map((p) => p.nome);

/**
 * Arquivos de supabase/ que NÃO entram, e por quê. Documentado para o aviso
 * do fim não virar ruído que todo mundo aprende a ignorar.
 */
const FORA = new Map([
  // Os dois abaixo foram LIDOS antes de ficarem de fora: o cabeçalho de cada
  // um diz "rode UMA VEZ em banco que já tem dados; bancos criados do zero já
  // nascem com esta estrutura". A primeira versão desta lista classificou
  // arquivo pelo nome, e errou dois — os que criavam tabela.
  ["migracao-sada-clientes-e-qualidade.sql", "migração única para banco que já tinha dados"],
  ["migracao-sada-cnpj-e-mapas.sql", "migração única para banco que já tinha dados"],
]);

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

  const arquivos = PASSOS.map(({ nome, sempre }) => {
    try {
      return { nome, sempre, sql: readFileSync(join(PASTA, nome), "utf8") };
    } catch {
      console.error(`Arquivo da lista não existe: supabase/${nome}`);
      process.exit(1);
    }
  }) as { nome: string; sempre: boolean; sql: string }[];

  console.log(`Banco : ${semSegredo(url)}`);
  console.log(`Modo  : ${aplicar ? "APLICANDO" : "simulação (use -- --sim para aplicar)"}`);
  console.log(`Passos: ${arquivos.length}\n`);

  const cliente = new Client({ connectionString: url });
  await cliente.connect();

  try {
    // CADA ARQUIVO RODA UMA VEZ. Os de base recriam como view o que um
    // arquivo posterior converte em materialized view: reaplicar a sequência
    // inteira quebra no primeiro passo. A mesma tabela é usada pelo
    // infra/aplicar-esquema.sh.
    // A simulação não toca no banco, nem para criar a tabela de registro:
    // se ela ainda não existe, é porque nada foi aplicado.
    if (aplicar) {
      await cliente.query(`
        create table if not exists public.brid_migracao (
          arquivo     text primary key,
          aplicado_em timestamptz not null default now()
        )`);
    }
    const aplicados = new Set<string>();
    try {
      const { rows } = await cliente.query<{ arquivo: string }>(
        "select arquivo from public.brid_migracao",
      );
      for (const r of rows) aplicados.add(r.arquivo);
    } catch (e) {
      // 42P01: a tabela não existe. Qualquer outro erro é erro de verdade.
      if ((e as { code?: string }).code !== "42P01") throw e;
    }

    let feitos = 0;
    let pulados = 0;
    for (const [i, a] of arquivos.entries()) {
      const rotulo = `${String(i + 1).padStart(2)}/${arquivos.length} ${a.nome}`.padEnd(50);
      if (!a.sempre && aplicados.has(a.nome)) {
        console.log(`  ${rotulo}já aplicado`);
        pulados++;
        continue;
      }
      if (!aplicar) {
        console.log(`  ${rotulo}${a.sempre ? "rodaria (sempre)" : "rodaria"}`);
        continue;
      }
      const comeco = Date.now();
      process.stdout.write(`  ${rotulo}`);
      try {
        // O arquivo inteiro numa chamada só: vários deles trazem o próprio
        // `begin/commit`, e envolvê-los numa transação daqui quebraria.
        await cliente.query(a.sql);
        await cliente.query(
          `insert into public.brid_migracao (arquivo) values ($1)
           on conflict (arquivo) do update set aplicado_em = now()`,
          [a.nome],
        );
        console.log(`ok   ${Date.now() - comeco} ms`);
        feitos++;
      } catch (e) {
        const erro = e as { message?: string; hint?: string };
        console.log("FALHOU");
        console.error(`\n  ${a.nome}: ${erro.message ?? e}`);
        if (erro.hint) console.error(`  dica: ${erro.hint}`);
        console.error(
          "\nParei aqui. O que entrou antes está anotado e não roda de novo: " +
            "corrija a causa e execute outra vez.",
        );
        process.exit(1);
      }
    }
    console.log(
      aplicar
        ? `\nAplicados agora: ${feitos}  |  já estavam: ${pulados}`
        : "\nNada foi executado.",
    );
  } finally {
    await cliente.end();
  }

  avisarForaDaLista();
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
