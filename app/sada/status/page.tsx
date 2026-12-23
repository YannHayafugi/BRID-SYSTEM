"use client";

/**
 * SADA · Planilhas por cliente.
 *
 * Para cada cliente, as quatro planilhas obrigatórias e três respostas sobre
 * cada uma: foi enviada, com que qualidade veio, e — em planilha para
 * devolver ao ente — quais linhas estão com dado obrigatório em branco.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { EstadoPlanilha, StatusCliente, StatusPlanilha } from "@/lib/sada/status";

interface Resposta {
  clientes: StatusCliente[];
  resumo: { total: number; completos: number; linhasComFalta: number };
  exportacao: boolean;
  orgaos: { id: string; nome: string }[];
  podeVincular: boolean;
}

const inteiro = (n: number) => n.toLocaleString("pt-BR");
const pct = (n: number) => `${n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

const cnpjMascara = (v: string) =>
  v.length === 14 ? v.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5") : v;

/** Texto e classe de cada estado. O texto carrega o sentido; a cor só reforça. */
const ESTADO: Record<EstadoPlanilha, { rotulo: string; classe: string }> = {
  nao_enviado: { rotulo: "Não enviada", classe: "bloqueio" },
  parcial: { rotulo: "Enviada em parte", classe: "aviso" },
  com_faltas: { rotulo: "Enviada, com faltas", classe: "aviso" },
  ok: { rotulo: "Enviada e completa", classe: "ok" },
};

function Planilha({ p, variosCnpjs }: { p: StatusPlanilha; variosCnpjs: boolean }) {
  const e = ESTADO[p.estado];
  return (
    <li className={`status-planilha ${p.estado}`}>
      <div className="status-planilha-topo">
        <strong>{p.rotulo}</strong>
        <span className={`tag ${e.classe}`}>{e.rotulo}</span>
      </div>

      {p.estado === "nao_enviado" ? (
        <p className="status-linha">O ente ainda não mandou este arquivo.</p>
      ) : (
        <>
          <p className="status-linha">
            {inteiro(p.linhas)} linhas{p.anoInicio ? ` · ${p.anoInicio}–${p.anoFim}` : ""}
            {variosCnpjs ? ` · ${p.cnpjsCom} de ${p.cnpjsCom + p.cnpjsSem.length} CNPJs` : ""}
          </p>
          {p.cnpjsSem.length > 0 && (
            <p className="status-linha">Falta o envio de: {p.cnpjsSem.map(cnpjMascara).join(", ")}</p>
          )}
          {p.pctCompletas !== null && (
            <p className="status-qualidade">
              <span className="status-pct">{pct(p.pctCompletas)}</span> das linhas completas
              {p.comFalta > 0 && <> · {inteiro(p.comFalta)} com dado faltante</>}
            </p>
          )}
          {p.campos.length > 0 && (
            <ul className="status-campos">
              {p.campos.map((c) => (
                <li key={c.campo}>{c.rotulo}: {inteiro(c.qtd)}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

export default function StatusPlanilhasPage() {
  const [d, setD] = useState<Resposta | null>(null);
  const [erro, setErro] = useState("");
  const [soPendentes, setSoPendentes] = useState(false);
  const [baixando, setBaixando] = useState("");
  const [erroDownload, setErroDownload] = useState<{ chave: string; texto: string } | null>(null);

  const carregar = useCallback(() => {
    fetch("/api/sada/status")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.erro ?? "Não foi possível carregar o status.");
        setD(j);
      })
      .catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(carregar, [carregar]);

  // Vínculo CNPJ -> cliente, para o CNPJ que tem planilha e não é de ninguém.
  const [escolha, setEscolha] = useState<Record<string, string>>({});
  const [vinculando, setVinculando] = useState("");
  const [erroVinculo, setErroVinculo] = useState<{ cnpj: string; texto: string } | null>(null);

  async function vincular(cnpj: string) {
    const orgaoId = escolha[cnpj];
    if (!orgaoId) return;
    setVinculando(cnpj);
    setErroVinculo(null);
    try {
      const r = await fetch("/api/sada/clientes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgaoId, cnpj }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro ?? "Não foi possível vincular.");
      carregar();
    } catch (e) {
      setErroVinculo({ cnpj, texto: (e as Error).message });
    } finally {
      setVinculando("");
    }
  }

  const visiveis = useMemo(
    () => (d?.clientes ?? []).filter((c) => !soPendentes || !c.completo),
    [d, soPendentes],
  );

  /**
   * Baixa por fetch, e não por link direto: se o servidor recusar, a pessoa
   * vê a mensagem na tela em vez de uma página em branco com JSON.
   */
  async function baixar(c: StatusCliente) {
    const chave = c.id ?? c.cnpjs[0];
    setBaixando(chave);
    setErroDownload(null);
    try {
      const q = c.id ? `cliente=${encodeURIComponent(c.id)}` : `cnpj=${encodeURIComponent(c.cnpjs[0])}`;
      const r = await fetch(`/api/sada/status/faltantes?${q}`);
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.erro ?? "Não foi possível gerar a planilha.");
      }
      const nome = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1]
        ?? "dados-faltantes.xlsx";
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = nome;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErroDownload({ chave, texto: (e as Error).message });
    } finally {
      setBaixando("");
    }
  }

  return (
    <main className="sada-wrap">
      <header className="sada-head">
        <div>
          <h1>Planilhas por cliente</h1>
          <p className="sub">
            Todo cliente manda quatro planilhas. Aqui está, para cada uma: se chegou, quantas
            linhas vieram completas e o que devolver ao ente para corrigir. Para tirar de uso um arquivo
            enviado por engano ou remover linhas repetidas, veja{" "}
            <Link href="/sada/planilhas">Planilhas enviadas</Link>.
          </p>
        </div>
        <Link href="/sada" className="btn secondary">← Dashboard</Link>
      </header>

      {erro && <p className="erro-texto" role="alert">{erro}</p>}
      {!d && !erro && <p className="vazio" role="status">Carregando…</p>}

      {d && d.clientes.length === 0 && (
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Nenhuma planilha importada ainda</h2>
          <p className="detalhe">
            Os clientes aparecem aqui assim que a primeira planilha é importada, ou assim que um
            CNPJ é vinculado a um cliente.
          </p>
          <p className="deb-aviso">
            1. Cadastre o <Link href="/sada/depara">DE/PARA</Link> do ente ·
            2. <Link href="/sada/atualizacao">Importe as quatro planilhas</Link>.
          </p>
        </section>
      )}

      {d && d.clientes.length > 0 && (
        <>
          <div className="dash-kpis">
            <div className="kpi">
              <span className="kpi-valor">{d.resumo.completos} de {d.resumo.total}</span>
              <span className="kpi-nome">Clientes completos</span>
              <span className="kpi-desc">as quatro enviadas, nenhuma linha com dado faltante</span>
            </div>
            <div className="kpi">
              <span className="kpi-valor">{inteiro(d.resumo.linhasComFalta)}</span>
              <span className="kpi-nome">Linhas com dado faltante</span>
              <span className="kpi-desc">somando todos os clientes e planilhas</span>
            </div>
          </div>

          <label className="status-filtro">
            <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} />
            {" "}Mostrar só clientes com pendência
          </label>

          {visiveis.length === 0 && (
            <p className="vazio">Nenhum cliente com pendência. As quatro planilhas de todos estão completas.</p>
          )}

          {visiveis.map((c) => {
            const chave = c.id ?? c.cnpjs[0];
            const temDado = c.planilhas.some((p) => p.estado !== "nao_enviado");
            return (
              <section key={chave} className="card status-cliente">
                <div className="status-cliente-topo">
                  <div>
                    <h2 style={{ margin: 0 }}>{c.nome}</h2>
                    <small className="detalhe">
                      {c.id ? c.cnpjs.map(cnpjMascara).join(" · ")
                        : "Há planilha importada para este CNPJ, mas ele ainda não pertence a nenhum cliente."}
                    </small>
                    {!c.id && (
                      <div className="status-vinculo">
                        {!d.podeVincular ? (
                          <small>Peça a um superadmin para vincular este CNPJ a um cliente.</small>
                        ) : d.orgaos.length === 0 ? (
                          <small>
                            Nenhum cliente cadastrado. Cadastre a prefeitura em{" "}
                            <Link href="/orgaos">Órgãos</Link> e volte aqui para vincular.
                          </small>
                        ) : (
                          <>
                            <label htmlFor={`vinc-${chave}`}>Este CNPJ é do cliente</label>
                            <select id={`vinc-${chave}`} value={escolha[chave] ?? ""}
                              disabled={vinculando === chave}
                              onChange={(e) => setEscolha((x) => ({ ...x, [chave]: e.target.value }))}>
                              <option value="">— escolha —</option>
                              {d.orgaos.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
                            </select>
                            <button className="btn secondary" disabled={!escolha[chave] || vinculando === chave}
                              onClick={() => vincular(chave)}>
                              {vinculando === chave ? "Vinculando…" : "Vincular"}
                            </button>
                          </>
                        )}
                        {erroVinculo?.cnpj === chave && (
                          <small className="erro-texto" role="alert">{erroVinculo.texto}</small>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="status-acao">
                    <button className="btn" disabled={!d.exportacao || !temDado || baixando === chave}
                      onClick={() => baixar(c)}>
                      {baixando === chave ? "Gerando…" : "Baixar linhas com dado faltante (.xlsx)"}
                    </button>
                    {!temDado && <small>Nada a devolver: nenhuma planilha foi enviada.</small>}
                    {temDado && !d.exportacao && (
                      <small>Exportação indisponível neste servidor (falta a conexão direta ao banco).</small>
                    )}
                    {temDado && d.exportacao && (
                      <small>
                        {c.linhasComFalta > 0
                          ? `${inteiro(c.linhasComFalta)} linhas, uma aba por planilha.`
                          : "Nenhuma linha com falta; a planilha sai só com o resumo."}
                      </small>
                    )}
                    {erroDownload?.chave === chave && (
                      <small className="erro-texto" role="alert">{erroDownload.texto}</small>
                    )}
                  </div>
                </div>
                <ul className="status-planilhas">
                  {c.planilhas.map((p) => (
                    <Planilha key={p.tipo} p={p} variosCnpjs={c.cnpjs.length > 1} />
                  ))}
                </ul>
              </section>
            );
          })}

          <p className="detalhe">
            “Dado faltante” é o campo obrigatório que veio em branco na linha. Valor zerado, total
            menor que o principal e outras inconsistências ficam em{" "}
            <Link href="/sada/qualidade">Qualidade</Link>.
          </p>
        </>
      )}
    </main>
  );
}
