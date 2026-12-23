"use client";

/**
 * SADA · Planilhas enviadas.
 *
 * Cada importação, uma linha: de quem é, o que cobre, quem enviou e em que
 * situação está. Daqui se tira uma planilha de uso (com volta), se põe uma
 * anterior de novo em uso, se removem as linhas repetidas e — só superadmin,
 * e só do que já saiu de uso — se apaga de vez.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Modal from "@/app/components/Modal";
import { mascaraCnpj, somenteDigitos } from "@/lib/mascaras";
import { ROTULO_TIPO, TIPOS_SADA, type TipoSada } from "@/lib/sada/import";
import {
  acoesDaPlanilha, anterioresDe, faixaDeAnos, ROTULO_SITUACAO, sairiamDeUso,
  situacaoDaPlanilha, type Importacao,
} from "@/lib/sada/planilhas";

interface Enviada extends Importacao {
  cliente: string | null;
  enviadaPor: string | null;
  retiradaPor: string | null;
}

type Acao =
  | { tipo: "retirar"; alvo: Enviada }
  | { tipo: "voltar"; alvo: Enviada }
  | { tipo: "repetidas"; alvo: Enviada }
  | { tipo: "apagar"; alvo: Enviada };

const inteiro = (n: number) => n.toLocaleString("pt-BR");
const reais = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataHora = (s: string | null) =>
  s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";

function descrever(p: Enviada) {
  return `${p.arquivoNome ?? "arquivo sem nome"} · ${ROTULO_TIPO[p.tipo]} · ${faixaDeAnos(p)} · ${inteiro(p.linhas)} linhas`;
}

export default function PlanilhasEnviadas() {
  const [lista, setLista] = useState<Enviada[] | null>(null);
  const [ehSuper, setEhSuper] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState<TipoSada | "">("");
  const [soEmUso, setSoEmUso] = useState(false);
  const [acao, setAcao] = useState<Acao | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await fetch("/api/sada/planilhas");
      if (r.status === 401) { window.location.href = "/login"; return; }
      const j = await r.json();
      if (!r.ok) throw new Error(j.erro ?? "Não foi possível listar as planilhas.");
      setLista(j.planilhas ?? []); setEhSuper(!!j.ehSuper); setErro("");
    } catch (e) {
      setErro((e as Error).message); setLista([]);
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  // Quem chega da tela "Planilhas por cliente" já vê só aquele ente.
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("cnpj");
    if (c) setBusca(c);
  }, []);

  const visiveis = useMemo(() => {
    const texto = busca.trim().toLowerCase();
    const digitos = somenteDigitos(busca);
    return (lista ?? []).filter((p) => {
      if (tipo && p.tipo !== tipo) return false;
      if (soEmUso && !p.vigente) return false;
      if (!texto) return true;
      return (digitos.length >= 3 && p.cnpjOrgao.includes(digitos))
        || (p.cliente ?? "").toLowerCase().includes(texto)
        || (p.arquivoNome ?? "").toLowerCase().includes(texto);
    });
  }, [lista, busca, tipo, soEmUso]);

  const emUso = (lista ?? []).filter((p) => p.vigente).length;

  function concluir(mensagem: string, avisoPaineis?: string | null) {
    setAcao(null);
    setOk(mensagem + (avisoPaineis
      ? " Os painéis não foram recalculados agora; eles se atualizam na próxima importação."
      : ""));
    void carregar();
  }

  return (
    <main className="sada-wrap">
      <header className="sada-head">
        <div>
          <h1>Planilhas enviadas</h1>
          <p className="sub">
            Cada arquivo importado. Tire de uso o que foi enviado por engano, ponha de volta uma planilha
            anterior e remova linhas repetidas.
          </p>
        </div>
        <Link href="/sada/atualizacao" className="landing-cta secundario">Enviar planilha →</Link>
      </header>

      <section className="card">
        <div className="enviadas-filtros">
          <div className="field">
            <label htmlFor="env-busca">Cliente, CNPJ ou nome do arquivo</label>
            <input id="env-busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Filtrar…" />
          </div>
          <div className="field" style={{ flex: "0 1 240px" }}>
            <label htmlFor="env-tipo">Arquivo</label>
            <select id="env-tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoSada | "")}>
              <option value="">Todos os tipos</option>
              {TIPOS_SADA.map((t) => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
            </select>
          </div>
          <label className="marca">
            <input type="checkbox" checked={soEmUso} onChange={(e) => setSoEmUso(e.target.checked)} />
            Só as que estão em uso
          </label>
        </div>

        {erro && <p className="msg erro" role="alert">{erro}</p>}
        {ok && <p className="msg ok" role="status">✅ {ok}</p>}

        {lista === null ? (
          <p className="vazio">Carregando…</p>
        ) : lista.length === 0 ? (
          <p className="vazio">
            Nenhuma planilha enviada ainda. <Link href="/sada/atualizacao">Enviar a primeira</Link>.
          </p>
        ) : (
          <>
            <p className="detalhe">
              {inteiro(visiveis.length)} de {inteiro(lista.length)} importação(ões); {inteiro(emUso)} em uso.
              Só as que estão em uso aparecem nos dashboards.
            </p>
            {visiveis.length === 0 ? (
              <p className="vazio">Nenhuma planilha com esse filtro.</p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="enviadas">
                  <thead>
                    <tr>
                      <th>Ente</th>
                      <th>Arquivo</th>
                      <th>Anos</th>
                      <th className="num">Linhas</th>
                      <th>Enviada</th>
                      <th>Situação</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visiveis.map((p) => {
                      const s = situacaoDaPlanilha(p);
                      const pode = acoesDaPlanilha(s, ehSuper);
                      return (
                        <tr key={p.id} className={p.vigente ? "" : "fora"}>
                          <td>
                            {p.cliente ?? "sem cliente vinculado"}
                            <br /><small>{mascaraCnpj(p.cnpjOrgao)}</small>
                          </td>
                          <td>
                            <strong>{ROTULO_TIPO[p.tipo]}</strong>
                            <br /><small>{p.arquivoNome ?? "arquivo sem nome"}</small>
                          </td>
                          <td>{faixaDeAnos(p)}</td>
                          <td className="num">
                            {inteiro(p.linhas)}
                            {p.duplicadasRemovidas > 0 && (
                              <><br /><small>{inteiro(p.duplicadasRemovidas)} repetidas removidas</small></>
                            )}
                          </td>
                          <td>
                            {dataHora(p.criadaEm)}
                            {p.enviadaPor && <><br /><small>{p.enviadaPor}</small></>}
                          </td>
                          <td>
                            <span className={`enviadas-situacao ${s}`}>{ROTULO_SITUACAO[s]}</span>
                            {s === "retirada" && (
                              <><br /><small>{dataHora(p.retiradaEm)}{p.retiradaPor ? ` · ${p.retiradaPor}` : ""}</small></>
                            )}
                          </td>
                          <td>
                            <div className="acoes">
                              {pode.retirar && (
                                <button className="btn secondary mini" onClick={() => { setOk(""); setAcao({ tipo: "retirar", alvo: p }); }}>
                                  Retirar de uso
                                </button>
                              )}
                              {pode.voltarAUsar && (
                                <button className="btn secondary mini" onClick={() => { setOk(""); setAcao({ tipo: "voltar", alvo: p }); }}>
                                  Voltar a usar
                                </button>
                              )}
                              {pode.repetidas && (
                                <button className="btn secondary mini" onClick={() => { setOk(""); setAcao({ tipo: "repetidas", alvo: p }); }}>
                                  Repetidas…
                                </button>
                              )}
                              {pode.apagarDeVez && (
                                <button className="btn perigo mini" onClick={() => { setOk(""); setAcao({ tipo: "apagar", alvo: p }); }}>
                                  Apagar de vez
                                </button>
                              )}
                              {s === "em_andamento" && <small>carga em curso</small>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      {acao?.tipo === "retirar" && (
        <Retirar alvo={acao.alvo} todas={lista ?? []} onFechar={() => setAcao(null)} onFeito={concluir} />
      )}
      {acao?.tipo === "voltar" && (
        <Voltar alvo={acao.alvo} todas={lista ?? []} onFechar={() => setAcao(null)} onFeito={concluir} />
      )}
      {acao?.tipo === "repetidas" && (
        <Repetidas alvo={acao.alvo} onFechar={() => setAcao(null)} onFeito={concluir} />
      )}
      {acao?.tipo === "apagar" && (
        <Apagar alvo={acao.alvo} onFechar={() => setAcao(null)} onFeito={concluir} />
      )}
    </main>
  );
}

interface PropsDeAcao {
  alvo: Enviada;
  onFechar: () => void;
  onFeito: (mensagem: string, avisoPaineis?: string | null) => void;
}

async function enviar(corpo: Record<string, unknown>) {
  const r = await fetch("/api/sada/planilhas", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro ?? `Erro ${r.status}`);
  return j;
}

function Retirar({ alvo, todas, onFechar, onFeito }: PropsDeAcao & { todas: Enviada[] }) {
  const anteriores = useMemo(() => anterioresDe(alvo, todas) as Enviada[], [alvo, todas]);
  // Nada marcado de saída: pôr outra planilha em uso é escolha de quem está
  // olhando para ela, não um efeito colateral de retirar esta.
  const [voltar, setVoltar] = useState<number | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  const escolhida = anteriores.find((a) => a.id === voltar) ?? null;
  const saem = escolhida ? sairiamDeUso(escolhida, todas).filter((o) => o.id !== alvo.id) : [];

  async function confirmar() {
    setEnviando(true); setErro("");
    try {
      const j = await enviar({ acao: "retirar", id: alvo.id, voltar });
      onFeito(
        `"${alvo.arquivoNome ?? "Planilha"}" saiu de uso.` +
        (escolhida ? ` "${escolhida.arquivoNome ?? "A anterior"}" voltou a valer.` : " As linhas continuam guardadas e ela pode voltar."),
        j.avisoPaineis,
      );
    } catch (e) {
      setErro((e as Error).message); setEnviando(false);
    }
  }

  return (
    <Modal titulo="Retirar esta planilha de uso?" onFechar={onFechar}>
      <p><strong>{alvo.cliente ?? mascaraCnpj(alvo.cnpjOrgao)}</strong><br />{descrever(alvo)}</p>
      <ul style={{ margin: "0 0 12px 18px" }}>
        <li>Ela some dos dashboards e relatórios assim que os painéis forem recalculados.</li>
        <li>Nada é apagado: as linhas ficam guardadas e a planilha pode voltar a ser usada.</li>
      </ul>

      <fieldset className="enviadas-escolha" disabled={enviando}>
        <legend>No lugar dela, para {ROTULO_TIPO[alvo.tipo]} de {faixaDeAnos(alvo)}:</legend>
        <label>
          <input type="radio" name="voltar" checked={voltar === null} onChange={() => setVoltar(null)} />
          <span>
            Nada. O ente fica sem este arquivo nesses anos
            {anteriores.length === 0 && <small> — não há planilha anterior que cubra esses anos</small>}
          </span>
        </label>
        {anteriores.map((a) => (
          <label key={a.id}>
            <input type="radio" name="voltar" checked={voltar === a.id} onChange={() => setVoltar(a.id)} />
            <span>
              Voltar a usar <strong>{a.arquivoNome ?? "arquivo sem nome"}</strong>
              <small> — {faixaDeAnos(a)} · {inteiro(a.linhas)} linhas · enviada em {dataHora(a.criadaEm)} · {ROTULO_SITUACAO[situacaoDaPlanilha(a)].toLowerCase()}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {saem.length > 0 && (
        <p className="erro-texto">
          Para não somar em dobro, {saem.length === 1 ? "esta outra planilha em uso sai" : "estas outras planilhas em uso saem"} junto:{" "}
          {saem.map((o) => `${o.arquivoNome ?? "arquivo sem nome"} (${faixaDeAnos(o)})`).join("; ")}.
        </p>
      )}

      {erro && <p className="erro-texto" role="alert">{erro}</p>}
      <div className="actions">
        <button className="btn secondary" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="btn perigo" onClick={() => void confirmar()} disabled={enviando}>
          {enviando ? "Retirando e recalculando os painéis…" : "Retirar de uso"}
        </button>
      </div>
    </Modal>
  );
}

function Voltar({ alvo, todas, onFechar, onFeito }: PropsDeAcao & { todas: Enviada[] }) {
  const saem = useMemo(() => sairiamDeUso(alvo, todas), [alvo, todas]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  async function confirmar() {
    setEnviando(true); setErro("");
    try {
      const j = await enviar({ acao: "voltar", id: alvo.id });
      onFeito(
        `"${alvo.arquivoNome ?? "Planilha"}" voltou a ser usada.` +
        (saem.length > 0 ? ` ${saem.length} planilha(s) dos mesmos anos saíram de uso.` : ""),
        j.avisoPaineis,
      );
    } catch (e) {
      setErro((e as Error).message); setEnviando(false);
    }
  }

  return (
    <Modal titulo="Voltar a usar esta planilha?" onFechar={onFechar}>
      <p><strong>{alvo.cliente ?? mascaraCnpj(alvo.cnpjOrgao)}</strong><br />{descrever(alvo)}</p>
      {saem.length === 0 ? (
        <p>Nenhuma planilha em uso cobre esses anos: ela entra sem tirar outra.</p>
      ) : (
        <>
          <p>
            Duas planilhas do mesmo ente, tipo e ano somariam em dobro. Ao voltar,{" "}
            {saem.length === 1 ? "esta sai de uso" : "estas saem de uso"} (ficam guardadas, como substituídas):
          </p>
          <ul style={{ margin: "0 0 12px 18px" }}>
            {saem.map((o) => (
              <li key={o.id}>
                {o.arquivoNome ?? "arquivo sem nome"} — {faixaDeAnos(o)} · {inteiro(o.linhas)} linhas
              </li>
            ))}
          </ul>
        </>
      )}
      {erro && <p className="erro-texto" role="alert">{erro}</p>}
      <div className="actions">
        <button className="btn secondary" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="btn" onClick={() => void confirmar()} disabled={enviando}>
          {enviando ? "Voltando e recalculando os painéis…" : "Voltar a usar"}
        </button>
      </div>
    </Modal>
  );
}

function Repetidas({ alvo, onFechar, onFeito }: PropsDeAcao) {
  const [achado, setAchado] = useState<{ linhas: number; valor: number; semIdentidade: boolean } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  // Contar relê a planilha inteira no banco: só quando a pessoa abre o diálogo.
  useEffect(() => {
    let vivo = true;
    enviar({ acao: "contar_repetidas", id: alvo.id })
      .then((j) => { if (vivo) setAchado(j.repetidas); })
      .catch((e) => { if (vivo) setErro((e as Error).message); });
    return () => { vivo = false; };
  }, [alvo.id]);

  async function remover() {
    setEnviando(true); setErro("");
    try {
      const j = await enviar({ acao: "remover_repetidas", id: alvo.id });
      const n = Number(j.repetidas?.linhas ?? 0);
      onFeito(
        n === 0
          ? "Nenhuma linha repetida para remover."
          : `${inteiro(n)} linha(s) repetida(s) removida(s) de "${alvo.arquivoNome ?? "planilha"}" (${reais(Number(j.repetidas.valor))}).`,
        j.avisoPaineis,
      );
    } catch (e) {
      setErro((e as Error).message); setEnviando(false);
    }
  }

  return (
    <Modal titulo="Linhas repetidas" onFechar={onFechar}>
      <p><strong>{alvo.cliente ?? mascaraCnpj(alvo.cnpjOrgao)}</strong><br />{descrever(alvo)}</p>
      {achado === null && !erro && <p className="vazio">Procurando linhas repetidas… em planilha grande leva até alguns minutos.</p>}
      {achado?.semIdentidade && (
        <>
          <p>
            Não dá para dizer quais linhas desta planilha são repetidas: ela foi importada antes de o
            sistema guardar a identidade de cada linha do arquivo.
          </p>
          <p>
            O banco guarda menos colunas do que o arquivo traz, então linhas diferentes no arquivo (parcelas
            do mesmo lançamento, por exemplo) ficam iguais depois de gravadas. Remover por aí apagaria
            lançamento legítimo. Para tirar as repetidas, reenvie o arquivo em{" "}
            <Link href="/sada/atualizacao">Atualização da dívida</Link> com a opção{" "}
            <strong>Importar sem as linhas repetidas</strong> marcada.
          </p>
        </>
      )}
      {achado && !achado.semIdentidade && achado.linhas === 0 && (
        <p>Nenhuma linha desta planilha é igual a outra em todas as colunas do arquivo.</p>
      )}
      {achado && !achado.semIdentidade && achado.linhas > 0 && (
        <>
          <p>
            <strong>{inteiro(achado.linhas)}</strong> linha(s) são cópia de outra em <strong>todas</strong> as
            colunas do arquivo, somando <strong>{reais(achado.valor)}</strong> a mais.
          </p>
          <ul style={{ margin: "0 0 12px 18px" }}>
            <li>Remover deixa <strong>uma</strong> cópia de cada e apaga as demais.</li>
            <li>
              As linhas removidas não voltam: para tê-las de novo, é reimportar o arquivo. Se o ente pode ter
              lançamentos legítimos idênticos, confirme com ele antes.
            </li>
            {alvo.vigente && <li>A planilha está em uso: os painéis são recalculados em seguida.</li>}
          </ul>
        </>
      )}
      {erro && <p className="erro-texto" role="alert">{erro}</p>}
      <div className="actions">
        <button className="btn secondary" onClick={onFechar} disabled={enviando}>
          {achado && (achado.semIdentidade || achado.linhas === 0) ? "Fechar" : "Cancelar"}
        </button>
        {achado && !achado.semIdentidade && achado.linhas > 0 && (
          <button className="btn perigo" onClick={() => void remover()} disabled={enviando}>
            {enviando ? "Removendo…" : `Remover ${inteiro(achado.linhas)} repetida(s)`}
          </button>
        )}
      </div>
    </Modal>
  );
}

function Apagar({ alvo, onFechar, onFeito }: PropsDeAcao) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  async function confirmar() {
    setEnviando(true); setErro("");
    try {
      const r = await fetch(`/api/sada/planilhas?id=${alvo.id}`, { method: "DELETE" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro ?? `Erro ${r.status}`);
      onFeito(`"${alvo.arquivoNome ?? "Planilha"}" foi apagada de vez (${inteiro(alvo.linhas)} linhas).`);
    } catch (e) {
      setErro((e as Error).message); setEnviando(false);
    }
  }

  return (
    <Modal titulo="Apagar de vez?" onFechar={onFechar}>
      <p><strong>{alvo.cliente ?? mascaraCnpj(alvo.cnpjOrgao)}</strong><br />{descrever(alvo)}</p>
      <ul style={{ margin: "0 0 12px 18px" }}>
        <li>A importação e todas as linhas dela são apagadas do banco.</li>
        <li><strong>Não tem volta.</strong> Para ter o dado de novo, é reimportar o arquivo.</li>
        <li>Os dashboards não mudam: esta planilha já não estava em uso.</li>
      </ul>
      {erro && <p className="erro-texto" role="alert">{erro}</p>}
      <div className="actions">
        <button className="btn secondary" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button className="btn perigo" onClick={() => void confirmar()} disabled={enviando}>
          {enviando ? "Apagando…" : "Apagar de vez"}
        </button>
      </div>
    </Modal>
  );
}
