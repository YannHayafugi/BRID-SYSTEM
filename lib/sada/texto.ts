/**
 * Codificação de arquivo de texto (CSV/TXT) vindo do ente.
 *
 * Sistema de prefeitura exporta em Windows-1252 com a mesma frequência que em
 * UTF-8, e o arquivo não diz qual é. Lido na codificação errada, todo valor
 * com acento chega trocado ("DÍVIDA" vira "D\uFFFDVIDA"), o DE/PARA de
 * valores não casa e a linha é gravada com o texto corrompido — sem erro.
 *
 * A regra: se o arquivo inteiro é UTF-8 válido, é UTF-8. Texto em
 * Windows-1252 com acento praticamente nunca passa nessa conferência, porque
 * uma letra acentuada isolada é sequência inválida em UTF-8.
 *
 * Serve ao navegador e ao servidor: só usa TextDecoder.
 */

export type Codificacao = "utf-8" | "windows-1252";

/** Confere UTF-8 em pedaços, sem montar o texto. */
export function conferidorUtf8() {
  const dec = new TextDecoder("utf-8", { fatal: true });
  let valido = true;
  return {
    alimentar(bloco: Uint8Array) {
      if (!valido) return;
      try { dec.decode(bloco, { stream: true }); } catch { valido = false; }
    },
    resultado(): Codificacao {
      if (valido) {
        // Sequência cortada no fim do arquivo também é inválida.
        try { dec.decode(); } catch { valido = false; }
      }
      return valido ? "utf-8" : "windows-1252";
    },
  };
}

/**
 * Decodificador da codificação detectada. O de UTF-8 já descarta o BOM, que
 * de outro modo grudaria no nome da primeira coluna e ela "não existiria".
 */
export function decodificador(cod: Codificacao): TextDecoder {
  if (cod === "utf-8") return new TextDecoder("utf-8");
  try {
    return new TextDecoder("windows-1252");
  } catch {
    // Ambiente sem a tabela completa: ISO-8859-1 difere só nas aspas curvas,
    // travessão e euro (0x80–0x9F), que não aparecem em dado tributário.
    return new TextDecoder("latin1");
  }
}

/** Bytes de um arquivo de texto inteiro -> texto, na codificação certa. */
export function decodificarTexto(bytes: Uint8Array): string {
  const c = conferidorUtf8();
  c.alimentar(bytes);
  return decodificador(c.resultado()).decode(bytes);
}

/**
 * Planilha de verdade (.xlsx é um zip, .xls é um contêiner OLE)? O que não
 * for é tratado como texto.
 */
export function ehPlanilhaBinaria(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  return zip || ole;
}
