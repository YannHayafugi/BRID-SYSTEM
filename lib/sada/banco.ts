/**
 * SADA · conexão direta ao Postgres (SADA_DB_URL).
 *
 * Dois usos, ambos grandes demais para a API: a gravação por COPY na
 * importação e a exportação das linhas com dado faltante.
 *
 * TLS. Há dois cenários, e errar entre eles derruba a conexão:
 *
 *   - Banco gerenciado, alcançado pela internet: TLS obrigatório. O
 *     certificado é de cadeia própria do provedor, então a CA não é
 *     validada — a conexão continua cifrada.
 *   - Banco no mesmo servidor do app, pela rede interna do Docker: o
 *     Postgres não oferece TLS, e pedir faz a conexão ser recusada.
 *
 * Quem decide é a URL, com `sslmode=disable`, e NÃO uma tentativa com TLS
 * seguida de outra sem: "tenta cifrado, se falhar vai em claro" é exatamente
 * o que um intermediário malicioso precisa para rebaixar a conexão. Sem o
 * parâmetro, é TLS ou erro.
 */
import { Client, type ClientConfig } from "pg";

/** Há conexão direta configurada? */
export function temConexaoDireta(): boolean {
  return !!process.env.SADA_DB_URL;
}

/** A URL pede conexão sem TLS? Só `sslmode=disable`, e só escrito assim. */
export function semTls(url: string): boolean {
  const consulta = url.split("?")[1] ?? "";
  return new URLSearchParams(consulta).get("sslmode") === "disable";
}

export function opcoesDeConexao(url: string, nome: string, extras: ClientConfig = {}): ClientConfig {
  return {
    ...extras,
    connectionString: url,
    ssl: semTls(url) ? false : { rejectUnauthorized: false },
    application_name: nome,
  };
}

/** Cliente novo, ainda não conectado. Lança se não houver SADA_DB_URL. */
export function novoClienteSada(nome: string, extras: ClientConfig = {}): Client {
  const url = process.env.SADA_DB_URL;
  if (!url) throw new Error("SADA_DB_URL não configurada.");
  return new Client(opcoesDeConexao(url, nome, extras));
}
