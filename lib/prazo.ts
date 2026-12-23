/**
 * Espera uma promessa por tempo limitado.
 *
 * Nasceu do middleware: a conferência de sessão ia ao Supabase sem prazo
 * nenhum, e uma lentidão de lá prendia a invocação até a plataforma matá-la —
 * 504 em TODA página, inclusive na landing e no próprio /login.
 */

/**
 * Devolve o valor da promessa, ou `null` se ela estourar o prazo OU falhar.
 *
 * REJEIÇÃO VIRA NULL de propósito: para quem chama, "não consegui a resposta"
 * é a mesma coisa, venha de lentidão ou de erro de rede. Tratar os dois casos
 * separadamente só duplicaria o mesmo desvio em cada chamador.
 *
 * O temporizador é sempre cancelado, inclusive quando a promessa ganha a
 * corrida. Sem isso o processo fica de pé até o prazo vencer — num script de
 * linha de comando, é o comando que não termina.
 */
export async function comPrazo<T>(promessa: Promise<T>, ms: number): Promise<T | null> {
  let marcador: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<null>((resolver) => {
    marcador = setTimeout(() => resolver(null), ms);
  });
  try {
    return await Promise.race([promessa.catch(() => null), prazo]);
  } finally {
    if (marcador) clearTimeout(marcador);
  }
}
