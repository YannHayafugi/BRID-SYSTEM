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

// ---------------------------------------------------------------------
// Linhas e células de arquivo de texto. Ficam aqui, e não no leitor do
// servidor, porque a tela de DE/PARA lê o cabeçalho do mesmo jeito no
// navegador — duas regras de separador dariam dois cabeçalhos.
// ---------------------------------------------------------------------

/** Separador de um CSV, deduzido da primeira linha: ponto-e-vírgula é o que
 *  sai do Excel em português, vírgula o que sai de exportação de banco. */
export function separador(cabecalho: string): string {
  const conta = (c: string) => cabecalho.split(c).length - 1;
  const tab = conta("\t");
  const ponto = conta(";");
  const virgula = conta(",");
  if (tab >= ponto && tab >= virgula) return "\t";
  return ponto >= virgula ? ";" : ",";
}

/** Quebra uma linha de CSV respeitando aspas. */
export function celulas(linha: string, sep: string): string[] {
  const out: string[] = [];
  let atual = "";
  let dentro = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (c === '"') {
      if (dentro && linha[i + 1] === '"') { atual += '"'; i++; }
      else dentro = !dentro;
    } else if (c === sep && !dentro) {
      out.push(atual);
      atual = "";
    } else {
      atual += c;
    }
  }
  out.push(atual);
  return out;
}

/**
 * Corta os bytes na última quebra de linha. Para ler só o COMEÇO de um
 * arquivo grande: o pedaço termina no meio de uma linha, e pode terminar no
 * meio de uma letra acentuada — o que faria um UTF-8 legítimo parecer
 * inválido.
 */
export function ateUltimaLinha(bytes: Uint8Array): Uint8Array {
  const i = bytes.lastIndexOf(0x0a);
  return i < 0 ? bytes : bytes.subarray(0, i + 1);
}

/** Cabeçalho e primeiras linhas de um texto já decodificado. */
export function previaDeTexto(texto: string, linhas = 5): { cabecalho: string[]; amostra: string[][] } {
  const todas = texto.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (todas.length === 0) return { cabecalho: [], amostra: [] };
  const sep = separador(todas[0]);
  return {
    cabecalho: celulas(todas[0], sep).map((c) => c.trim()),
    amostra: todas.slice(1, 1 + linhas).map((l) => celulas(l, sep)),
  };
}
