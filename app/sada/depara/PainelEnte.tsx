"use client";

/**
 * O ente e os seus quatro DE/PARA.
 *
 * Antes desta peça a tela pedia um CNPJ digitado e um tipo de planilha, e
 * mostrava um mapa por vez: não havia onde ver que um ente tinha o mapa de
 * lançamentos e faltavam os outros três. Aqui o ente é escolhido pelo
 * cliente, e os quatro arquivos obrigatórios aparecem lado a lado, cada um
 * com o seu estado.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Modal from "@/app/components/Modal";
import { cnpjValido, mascaraCnpj, somenteDigitos } from "@/lib/mascaras";
import { ARQUIVOS_OBRIGATORIOS } from "@/lib/sada/arquivos";
import { ROTULO_ESTADO, type EnteNoPainel, type TipoNoPainel } from "@/lib/sada/depara-painel";
import type { TipoSada } from "@/lib/sada/import";

export interface DadosDoPainel {
  entes: EnteNoPainel[];
  clientes: { id: string; nome: string; local: string; cnpjs: { cnpj: string; apelido: string | null }[] }[];
  podeEditar: boolean;
}

/** Busca o painel; `versao` muda quando a tela grava algo e ele tem de reler. */
export function usePainel(versao: number) {
  const [dados, setDados] = useState<DadosDoPainel | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    let vivo = true;
    fetch("/api/sada/depara?painel=1")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.erro ?? "Não foi possível carregar o painel do DE/PARA.");
        if (vivo) { setDados(j); setErro(""); }
      })
      .catch((e) => { if (vivo) setErro((e as Error).message); });
    return () => { vivo = false; };
  }, [versao]);
  return { dados, erro };
}

const SEM_CLIENTE = "\u0000sem";
const DIGITAR = "\u0000digitar";

/** Ente ainda sem nenhum registro: os quatro tipos, todos sem mapa. */
function enteVazio(cnpj: string): EnteNoPainel {
  return {
    cnpj, clienteId: null, cliente: null, apelido: null, prontos: 0,
    tipos: ARQUIVOS_OBRIGATORIOS.map((a) => ({
      tipo: a.tipo, rotulo: a.rotulo, estado: "sem_mapa" as const, principal: null,
      alternativos: [], problemas: [], dispensados: [], atualizadoEm: null,
    })),
  };
}

function Estado({ t }: { t: TipoNoPainel }) {
  return <span className={`depara-estado ${t.estado}`}>{ROTULO_ESTADO[t.estado]}</span>;
}

export function PainelEnte({
  dados, erro, cnpj, tipo, nome, ocupado, onEscolher, onMudou,
}: {
  dados: DadosDoPainel | null;
  erro: string;
  /** CNPJ em edição na tela (pode ter pontuação ou estar incompleto). */
  cnpj: string;
  tipo: TipoSada;
  /** Nome do mapa aberto, para marcar qual alternativo está na tela. */
  nome: string;
  ocupado: boolean;
  /** Abre um ente (e, se vierem, um tipo e um mapa) no editor. */
  onEscolher: (cnpj: string, tipo?: TipoSada, nome?: string) => void;
  /** Algo foi gravado aqui: o painel e a lista de mapas têm de reler. */
  onMudou: (mensagem: string) => void;
}) {
  const digitos = somenteDigitos(cnpj);
  const [clienteSel, setClienteSel] = useState("");
  const [digitado, setDigitado] = useState("");
  const [msg, setMsg] = useState("");
  const [gravando, setGravando] = useState(false);
  const [copiando, setCopiando] = useState(false);

  const semCliente = useMemo(() => (dados?.entes ?? []).filter((e) => !e.clienteId), [dados]);
  const ente = useMemo(
    () => (digitos.length === 14 ? dados?.entes.find((e) => e.cnpj === digitos) ?? enteVazio(digitos) : null),
    [dados, digitos],
  );

  // Quem chega com um CNPJ já aberto (vindo da lista de mapas) vê o cliente
  // dele selecionado, e não o seletor vazio.
  useEffect(() => {
    if (!dados || digitos.length !== 14) return;
    const e = dados.entes.find((x) => x.cnpj === digitos);
    setClienteSel(e?.clienteId ?? (e ? SEM_CLIENTE : DIGITAR));
    if (!e) setDigitado(mascaraCnpj(digitos));
  }, [dados, digitos]);

  const cliente = dados?.clientes.find((c) => c.id === clienteSel) ?? null;
  const cnpjsDoSeletor = cliente
    ? cliente.cnpjs.map((c) => ({ cnpj: c.cnpj, rotulo: c.apelido ? `${mascaraCnpj(c.cnpj)} — ${c.apelido}` : mascaraCnpj(c.cnpj) }))
    : clienteSel === SEM_CLIENTE
      ? semCliente.map((e) => ({ cnpj: e.cnpj, rotulo: mascaraCnpj(e.cnpj) }))
      : [];

  function trocarCliente(id: string) {
    setClienteSel(id); setMsg("");
    const c = dados?.clientes.find((x) => x.id === id);
    // Cliente com um CNPJ só: não há o que escolher, abre direto.
    if (c && c.cnpjs.length === 1) onEscolher(c.cnpjs[0].cnpj);
    if (id === SEM_CLIENTE && semCliente.length === 1) onEscolher(semCliente[0].cnpj);
  }

  function usarDigitado() {
    const d = somenteDigitos(digitado);
    if (!cnpjValido(d)) { setMsg("CNPJ inválido: confira os dígitos."); return; }
    setMsg("");
    onEscolher(d);
  }

  /** Vincula ao cliente o CNPJ digitado e já o abre. */
  async function vincular() {
    const d = somenteDigitos(digitado);
    if (!cliente) return;
    if (!cnpjValido(d)) { setMsg("CNPJ inválido: confira os dígitos."); return; }
    setGravando(true); setMsg("");
    try {
      const r = await fetch("/api/sada/clientes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgaoId: cliente.id, cnpj: d }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro ?? "Não foi possível vincular.");
      setDigitado("");
      onMudou(`CNPJ ${mascaraCnpj(d)} vinculado a ${cliente.nome}.`);
      onEscolher(d);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setGravando(false);
    }
  }

  async function tornarPrincipal(t: TipoNoPainel, qual: string) {
    setGravando(true); setMsg("");
    try {
      const r = await fetch("/api/sada/depara", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cnpj: digitos, tipo: t.tipo, nome: qual, principal: true }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro ?? "Não foi possível trocar o principal.");
      onMudou(`"${qual}" passa a ser o mapa principal de ${t.rotulo}: é o que a importação usa.`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setGravando(false);
    }
  }

  const travado = ocupado || gravando;
  const pedeCnpj = clienteSel === DIGITAR || (!!cliente && cliente.cnpjs.length === 0);

  return (
    <div className="depara-painel">
      <div className="depara-filtros">
        <div className="field">
          <label htmlFor="depara-cliente">Cliente</label>
          <select id="depara-cliente" value={clienteSel} disabled={travado || !dados}
            onChange={(e) => trocarCliente(e.target.value)}>
            <option value="">{dados ? "— escolha o cliente —" : "Carregando…"}</option>
            {(dados?.clientes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}{c.local ? ` (${c.local})` : ""}{c.cnpjs.length === 0 ? " — sem CNPJ no SADA" : ""}
              </option>
            ))}
            {semCliente.length > 0 && (
              <option value={SEM_CLIENTE}>CNPJ sem cliente vinculado ({semCliente.length})</option>
            )}
            <option value={DIGITAR}>Outro CNPJ (digitar)</option>
          </select>
        </div>

        {cnpjsDoSeletor.length > 0 && (
          <div className="field">
            <label htmlFor="depara-cnpj">CNPJ do ente</label>
            <select id="depara-cnpj" value={cnpjsDoSeletor.some((c) => c.cnpj === digitos) ? digitos : ""}
              disabled={travado} onChange={(e) => { if (e.target.value) onEscolher(e.target.value); }}>
              <option value="">— escolha o CNPJ —</option>
              {cnpjsDoSeletor.map((c) => <option key={c.cnpj} value={c.cnpj}>{c.rotulo}</option>)}
            </select>
          </div>
        )}

        {pedeCnpj && (
          <div className="field">
            <label htmlFor="depara-cnpj-digitado">
              {cliente ? `CNPJ de ${cliente.nome}` : "CNPJ do ente"}
            </label>
            <input id="depara-cnpj-digitado" value={digitado} disabled={travado} inputMode="numeric"
              placeholder="00.000.000/0000-00" onChange={(e) => setDigitado(mascaraCnpj(e.target.value))}
              onKeyDown={(e) => { if (e.key === "Enter") (cliente && dados?.podeEditar ? void vincular() : usarDigitado()); }} />
          </div>
        )}
        {pedeCnpj && (cliente && dados?.podeEditar
          ? <button className="btn" disabled={travado} onClick={() => void vincular()}>Vincular e abrir</button>
          : <button className="btn" disabled={travado} onClick={usarDigitado}>Abrir</button>)}
      </div>

      {cliente && cliente.cnpjs.length === 0 && (
        <p className="detalhe">
          {dados?.podeEditar
            ? "Este cliente ainda não tem CNPJ no SADA. Informe o CNPJ do ente: ele fica vinculado ao cliente e os quatro DE/PARA passam a ser dele."
            : "Este cliente ainda não tem CNPJ no SADA. O vínculo é feito por um superadmin; você pode abrir o CNPJ para conferir."}
        </p>
      )}
      {(erro || msg) && <p className="erro-texto" role="alert">{erro || msg}</p>}

      {ente && (
        <>
          <div className="depara-ente-topo">
            <div>
              <strong>{ente.cliente ?? "CNPJ sem cliente vinculado"}</strong>{" "}
              <span className="detalhe" style={{ display: "inline" }}>
                {mascaraCnpj(ente.cnpj)}{ente.apelido ? ` — ${ente.apelido}` : ""}
              </span>
              <small className="detalhe">
                {ente.prontos === 4
                  ? "Os quatro DE/PARA estão prontos."
                  : `${ente.prontos} de 4 prontos. Arquivo sem DE/PARA não pode ser importado.`}
              </small>
            </div>
            {dados?.podeEditar && (
              <button className="btn secondary" disabled={travado} onClick={() => setCopiando(true)}>
                Copiar de outro ente…
              </button>
            )}
          </div>

          <div className="depara-cartoes">
            {ente.tipos.map((t) => {
              const serve = ARQUIVOS_OBRIGATORIOS.find((a) => a.tipo === t.tipo)?.serve ?? "";
              return (
                <section key={t.tipo} className={`depara-cartao ${t.estado}${t.tipo === tipo ? " atual" : ""}`}>
                  <header>
                    <h3>{t.rotulo}</h3>
                    <Estado t={t} />
                  </header>
                  <small className="detalhe">{serve}</small>

                  {t.principal && (
                    <p className="depara-mapas">
                      Mapa em uso: <strong>{t.principal}</strong>
                      {t.atualizadoEm && <small> · {new Date(t.atualizadoEm).toLocaleDateString("pt-BR")}</small>}
                    </p>
                  )}
                  {t.problemas.length > 0 && (
                    <ul className="depara-problemas">{t.problemas.map((p) => <li key={p}>{p}</li>)}</ul>
                  )}
                  {t.dispensados.length > 0 && (
                    <small className="detalhe">Não exigido neste ente: {t.dispensados.join(", ")}.</small>
                  )}
                  {t.alternativos.length > 0 && (
                    <ul className="depara-alternativos">
                      {t.alternativos.map((a) => (
                        <li key={a}>
                          <button className="link" disabled={travado} onClick={() => onEscolher(ente.cnpj, t.tipo, a)}>
                            {a}
                          </button>
                          {t.tipo === tipo && a === nome && <small> (aberto)</small>}
                          {dados?.podeEditar && (
                            <button className="link" disabled={travado} onClick={() => void tornarPrincipal(t, a)}>
                              usar este
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  <button className={`btn ${t.estado === "pronto" ? "secondary" : ""} mini`} disabled={travado}
                    onClick={() => onEscolher(ente.cnpj, t.tipo)}>
                    {t.estado === "sem_mapa" ? "Cadastrar" : t.estado === "incompleto" ? "Completar" : "Abrir"}
                  </button>
                </section>
              );
            })}
          </div>
        </>
      )}

      {copiando && ente && dados && (
        <CopiarDeOutroEnte
          destino={ente}
          entes={dados.entes}
          onFechar={() => setCopiando(false)}
          onCopiou={(m) => { setCopiando(false); onMudou(m); }}
        />
      )}
    </div>
  );
}

function CopiarDeOutroEnte({
  destino, entes, onFechar, onCopiou,
}: {
  destino: EnteNoPainel;
  entes: EnteNoPainel[];
  onFechar: () => void;
  onCopiou: (mensagem: string) => void;
}) {
  const origens = useMemo(
    () => entes.filter((e) => e.cnpj !== destino.cnpj && e.tipos.some((t) => t.estado !== "sem_mapa")),
    [entes, destino.cnpj],
  );
  const [origem, setOrigem] = useState(origens[0]?.cnpj ?? "");
  const [tipos, setTipos] = useState<TipoSada[]>([]);
  const [valores, setValores] = useState(true);
  const [sobrescrever, setSobrescrever] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  const daOrigem = origens.find((e) => e.cnpj === origem) ?? null;
  // Ao trocar a origem, marca o que ela tem e o destino ainda não.
  const padrao = useCallback((o: EnteNoPainel | null) => (o?.tipos ?? [])
    .filter((t) => t.estado !== "sem_mapa" && destino.tipos.find((d) => d.tipo === t.tipo)?.estado === "sem_mapa")
    .map((t) => t.tipo), [destino.tipos]);
  useEffect(() => { setTipos(padrao(daOrigem)); }, [daOrigem, padrao]);

  async function copiar() {
    setEnviando(true); setErro("");
    try {
      const r = await fetch("/api/sada/depara/copiar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origem, destino: destino.cnpj, tipos, valores, sobrescrever }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro ?? "Não foi possível copiar.");
      const pulados = (j.pulados ?? []) as { motivo: string }[];
      onCopiou(
        `${(j.mapas ?? []).length} mapa(s) e ${j.pares ?? 0} tradução(ões) copiados.` +
        (pulados.length > 0 ? ` ${pulados.length} não copiado(s): ${pulados[0].motivo}.` : "") +
        " Confira cada um com um arquivo do ente antes de importar.",
      );
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Modal titulo="Copiar o DE/PARA de outro ente" onFechar={onFechar}>
      <p>
        Para <strong>{destino.cliente ?? mascaraCnpj(destino.cnpj)}</strong>. Serve quando os dois entes usam o
        mesmo sistema e exportam os arquivos com as mesmas colunas.
      </p>
      {origens.length === 0 ? (
        <p className="vazio">Nenhum outro ente tem DE/PARA cadastrado ainda.</p>
      ) : (
        <>
          <div className="field">
            <label htmlFor="copiar-origem">Copiar de</label>
            <select id="copiar-origem" value={origem} disabled={enviando} onChange={(e) => setOrigem(e.target.value)}>
              {origens.map((e) => (
                <option key={e.cnpj} value={e.cnpj}>
                  {e.cliente ?? "sem cliente"} — {mascaraCnpj(e.cnpj)} ({e.prontos} de 4 prontos)
                </option>
              ))}
            </select>
          </div>
          <fieldset className="depara-copia">
            <legend>O que copiar</legend>
            {(daOrigem?.tipos ?? []).map((t) => {
              const tem = t.estado !== "sem_mapa";
              const noDestino = destino.tipos.find((d) => d.tipo === t.tipo)?.estado !== "sem_mapa";
              return (
                <label key={t.tipo} className={tem ? "" : "apagado"}>
                  <input type="checkbox" disabled={!tem || enviando} checked={tipos.includes(t.tipo)}
                    onChange={(e) => setTipos((x) => e.target.checked ? [...x, t.tipo] : x.filter((y) => y !== t.tipo))} />
                  {t.rotulo}
                  <small>
                    {!tem ? " — a origem não tem" : noDestino ? " — o destino já tem" : ""}
                  </small>
                </label>
              );
            })}
            <label>
              <input type="checkbox" checked={valores} disabled={enviando} onChange={(e) => setValores(e.target.checked)} />
              Traduções de tributo e de situação
            </label>
          </fieldset>
          <label className="depara-sobrescrever">
            <input type="checkbox" checked={sobrescrever} disabled={enviando} onChange={(e) => setSobrescrever(e.target.checked)} />
            Substituir o que o destino já tem nos tipos marcados
          </label>
          {sobrescrever && (
            <p className="erro-texto">
              Os mapas atuais do destino nesses tipos são apagados e trocados pelos da origem.
            </p>
          )}
        </>
      )}
      {erro && <p className="erro-texto" role="alert">{erro}</p>}
      <div className="actions">
        <button className="btn secondary" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="btn" onClick={() => void copiar()}
          disabled={enviando || !origem || (tipos.length === 0 && !valores)}>
          {enviando ? "Copiando…" : "Copiar"}
        </button>
      </div>
    </Modal>
  );
}

/** Todos os entes, um por linha, com o estado dos quatro DE/PARA. */
export function VisaoGeral({
  dados, onEscolher,
}: {
  dados: DadosDoPainel | null;
  onEscolher: (cnpj: string, tipo?: TipoSada) => void;
}) {
  if (!dados) return <p className="vazio">Carregando…</p>;
  if (dados.entes.length === 0) {
    return <p className="vazio">Nenhum ente ainda. Escolha um cliente acima para cadastrar o primeiro DE/PARA.</p>;
  }
  const completos = dados.entes.filter((e) => e.prontos === 4).length;
  return (
    <>
      <p className="detalhe">
        {completos} de {dados.entes.length} ente(s) com os quatro DE/PARA prontos. Clique num estado para abrir
        aquele mapa.
      </p>
      <div style={{ overflowX: "auto" }}>
        <table className="depara-geral">
          <thead>
            <tr>
              <th>Ente</th>
              {ARQUIVOS_OBRIGATORIOS.map((a) => <th key={a.tipo}>{a.rotulo}</th>)}
              <th>Prontos</th>
            </tr>
          </thead>
          <tbody>
            {dados.entes.map((e) => (
              <tr key={e.cnpj}>
                <td>
                  <button className="link" onClick={() => onEscolher(e.cnpj)}>
                    {e.cliente ?? "sem cliente vinculado"}
                  </button>
                  <br /><small>{mascaraCnpj(e.cnpj)}{e.apelido ? ` — ${e.apelido}` : ""}</small>
                </td>
                {e.tipos.map((t) => (
                  <td key={t.tipo}>
                    <button className={`depara-estado ${t.estado}`} onClick={() => onEscolher(e.cnpj, t.tipo)}
                      title={t.problemas.join(" ") || (t.principal ? `Mapa em uso: ${t.principal}` : "Sem DE/PARA")}>
                      {ROTULO_ESTADO[t.estado]}
                    </button>
                    {t.alternativos.length > 0 && <small> +{t.alternativos.length}</small>}
                  </td>
                ))}
                <td><strong>{e.prontos}</strong> de 4</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
