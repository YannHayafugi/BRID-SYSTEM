"use client";

/**
 * SADA · Fórmulas.
 *
 * Primeira fórmula: desconto por pagamento à vista. Cadastra-se o desconto
 * por ente, tributo e exercício, e a tela mostra AO LADO o que a regra muda
 * — os dashboards não leem daqui.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { mascaraCnpj } from "@/lib/mascaras";
import { aplicarDescontoAVista, type DescontoCadastrado, type ResumoDesconto } from "@/lib/sada/formulas";

interface Ente { cnpj: string; cliente: string | null }
interface DadosDoEnte {
  descontos: DescontoCadastrado[];
  siglas: string[];
  anos: { de: number; ate: number } | null;
  temLancamentos: boolean;
}

const inteiro = (n: number) => n.toLocaleString("pt-BR");
const reais = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 }) + "%";

async function ler<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) { window.location.href = "/login"; throw new Error("Sessão expirada."); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.erro ?? "Não foi possível concluir.");
  return j as T;
}

export default function Formulas() {
  const [entes, setEntes] = useState<Ente[] | null>(null);
  const [podeEditar, setPodeEditar] = useState(false);
  const [cnpj, setCnpj] = useState("");
  const [dados, setDados] = useState<DadosDoEnte | null>(null);
  const [resultado, setResultado] = useState<{ linhas: ResumoDesconto[]; temRecebimentos: boolean } | null>(null);
  const [calculando, setCalculando] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");

  const [sigla, setSigla] = useState("");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [percentual, setPercentual] = useState("");
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    ler<{ entes: Ente[]; podeEditar: boolean }>("/api/sada/formulas")
      .then((j) => {
        setEntes(j.entes); setPodeEditar(j.podeEditar);
        const pedido = new URLSearchParams(window.location.search).get("cnpj");
        const inicial = j.entes.find((e) => e.cnpj === pedido) ?? (j.entes.length === 1 ? j.entes[0] : null);
        if (inicial) setCnpj(inicial.cnpj);
      })
      .catch((e) => { setErro((e as Error).message); setEntes([]); });
  }, []);

  const carregarEnte = useCallback(async (c: string) => {
    setDados(null); setResultado(null);
    if (!c) return;
    try {
      const j = await ler<DadosDoEnte>(`/api/sada/formulas?cnpj=${c}`);
      setDados(j); setErro("");
      if (j.descontos.length > 0) {
        setCalculando(true);
        try {
          const r = await ler<{ resultado: ResumoDesconto[]; temRecebimentos: boolean }>(`/api/sada/formulas?cnpj=${c}&resultado=1`);
          setResultado({ linhas: r.resultado, temRecebimentos: r.temRecebimentos });
        } finally { setCalculando(false); }
      }
    } catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregarEnte(cnpj); }, [cnpj, carregarEnte]);

  async function cadastrar(ev: React.FormEvent) {
    ev.preventDefault();
    setSalvando(true); setErro(""); setOk("");
    try {
      const r = await ler<{ criados: number; pedidos: number }>("/api/sada/formulas", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cnpj, sigla, de: Number(de), ate: Number(ate || de),
          percentual: Number(percentual.replace(",", ".")), observacao,
        }),
      });
      setOk(r.criados === 0
        ? "Esse desconto já estava cadastrado."
        : `Desconto cadastrado em ${r.criados} exercício(s)` + (r.criados < r.pedidos ? "; os demais já tinham." : "."));
      setPercentual(""); setObservacao("");
      await carregarEnte(cnpj);
    } catch (e) { setErro((e as Error).message); }
    finally { setSalvando(false); }
  }

  async function remover(d: DescontoCadastrado) {
    if (!window.confirm(`Remover o desconto de ${pct(d.percentual)} de ${d.sigla} em ${d.exercicio}?`)) return;
    setErro(""); setOk("");
    try {
      await ler(`/api/sada/formulas?id=${d.id}`, { method: "DELETE" });
      setOk("Desconto removido.");
      await carregarEnte(cnpj);
    } catch (e) { setErro((e as Error).message); }
  }

  // O exemplo usa o percentual que a pessoa está digitando: 10 parcelas de R$ 100.
  const exemplo = useMemo(() => {
    const p = Number(percentual.replace(",", "."));
    const x = Number.isFinite(p) && p > 0 && p < 100 ? p : 10;
    const parcelas = Array.from({ length: 10 }, () => ({ valor: 100, paga: true }));
    const aVista = aplicarDescontoAVista({ parcelas, pagamentos: [1000 * (1 - x / 100)], percentuais: [x] });
    return { x, aVista: aVista.valorFormula };
  }, [percentual]);

  const total = useMemo(() => {
    const l = resultado?.linhas ?? [];
    const soma = (f: (r: ResumoDesconto) => number) => l.reduce((s, r) => s + f(r), 0);
    return {
      lancamentos: soma((r) => r.lancamentos),
      aVista: soma((r) => r.a_vista_cota + r.a_vista_pagamento),
      cotaAberta: soma((r) => r.cota_em_aberto),
      semJuncao: soma((r) => r.sem_juncao),
      hoje: soma((r) => r.soma_linhas),
      formula: soma((r) => r.valor_formula),
      recebido: soma((r) => r.recebido),
      recebidoFormula: soma((r) => r.recebido_formula),
    };
  }, [resultado]);

  return (
    <main className="sada-wrap">
      <header className="sada-head">
        <div>
          <h1>Fórmulas</h1>
          <p className="sub">
            Regras de cálculo aplicadas sobre as planilhas em uso. O resultado aparece aqui, ao lado: os
            dashboards continuam como estão.
          </p>
        </div>
      </header>

      <section className="card">
        <h2>Desconto por pagamento à vista</h2>
        <ol className="formula-regra">
          <li>Pago à vista, o lançamento vale o total com <strong>x% de desconto</strong>; senão, vale o total.</li>
          <li>
            Se uma das parcelas for <strong>igual ao valor com desconto</strong> (ao centavo), as outras são
            ignoradas; senão, somam-se as parcelas.
          </li>
        </ol>
        <p className="detalhe">
          A parcela é procurada nas linhas do próprio lançamento (cota única listada junto das parcelas) e nos
          pagamentos do arquivo de Recebimentos. Tributo e exercício sem desconto cadastrado valem sempre o total.
        </p>
        <p className="formula-exemplo">
          Exemplo com {pct(exemplo.x)}: 10 parcelas de R$ 100,00 somam <strong>{reais(1000)}</strong>. Um pagamento
          de <strong>{reais(exemplo.aVista)}</strong> é o pagamento à vista — o lançamento passa a valer{" "}
          <strong>{reais(exemplo.aVista)}</strong> e as parcelas são ignoradas. Um pagamento de qualquer outro
          valor não muda nada.
        </p>
      </section>

      <section className="card">
        <div className="formula-form">
          <div className="field largo">
            <label htmlFor="for-ente">Ente</label>
            <select id="for-ente" value={cnpj} onChange={(e) => { setCnpj(e.target.value); setOk(""); }} disabled={entes === null}>
              <option value="">{entes === null ? "Carregando…" : "Escolha o ente"}</option>
              {(entes ?? []).map((e) => (
                <option key={e.cnpj} value={e.cnpj}>
                  {e.cliente ? `${e.cliente} · ` : ""}{mascaraCnpj(e.cnpj)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {erro && <p className="msg erro" role="alert">{erro}</p>}
        {ok && <p className="msg ok" role="status">✅ {ok}</p>}

        {entes !== null && entes.length === 0 && !erro && (
          <p className="vazio">
            Nenhum ente com planilha em uso. <Link href="/sada/atualizacao">Enviar planilha</Link>.
          </p>
        )}

        {cnpj && dados && (
          <>
            {!dados.temLancamentos && (
              <p className="msg erro" role="alert">
                Este ente não tem arquivo de Lançamentos em uso: a fórmula não tem sobre o que calcular.
              </p>
            )}

            {podeEditar ? (
              <form className="formula-form" onSubmit={cadastrar}>
                <div className="field">
                  <label htmlFor="for-sigla">Tributo</label>
                  <select id="for-sigla" value={sigla} onChange={(e) => setSigla(e.target.value)} required>
                    <option value="">Escolha</option>
                    {dados.siglas.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="field curto">
                  <label htmlFor="for-de">Exercício de</label>
                  <input id="for-de" inputMode="numeric" value={de} onChange={(e) => setDe(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder={dados.anos ? String(dados.anos.de) : "2016"} required />
                </div>
                <div className="field curto">
                  <label htmlFor="for-ate">até</label>
                  <input id="for-ate" inputMode="numeric" value={ate} onChange={(e) => setAte(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder="o mesmo" />
                </div>
                <div className="field curto">
                  <label htmlFor="for-pct">Desconto (%)</label>
                  <input id="for-pct" inputMode="decimal" value={percentual} onChange={(e) => setPercentual(e.target.value.replace(/[^\d.,]/g, ""))}
                    placeholder="10" required />
                </div>
                <div className="field largo">
                  <label htmlFor="for-obs">Observação (lei, decreto)</label>
                  <input id="for-obs" value={observacao} onChange={(e) => setObservacao(e.target.value)} maxLength={300} />
                </div>
                <button type="submit" disabled={salvando}>{salvando ? "Salvando…" : "Cadastrar desconto"}</button>
              </form>
            ) : (
              <p className="detalhe">Só superadmin cadastra ou remove descontos.</p>
            )}
            {dados.anos && (
              <p className="detalhe">
                Lançamentos em uso cobrem {dados.anos.de === dados.anos.ate ? dados.anos.de : `${dados.anos.de} a ${dados.anos.ate}`}.
                Para mais de um desconto no mesmo ano (10% até janeiro, 5% até fevereiro), cadastre um de cada vez.
              </p>
            )}

            {dados.descontos.length === 0 ? (
              <p className="vazio">Nenhum desconto cadastrado para este ente. Sem desconto, todo lançamento vale o total.</p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="enviadas">
                  <thead>
                    <tr><th>Exercício</th><th>Tributo</th><th className="num">Desconto</th><th>Observação</th>{podeEditar && <th />}</tr>
                  </thead>
                  <tbody>
                    {dados.descontos.map((d) => (
                      <tr key={d.id}>
                        <td>{d.exercicio}</td>
                        <td>{d.sigla}</td>
                        <td className="num">{pct(d.percentual)}</td>
                        <td>{d.observacao ?? "—"}</td>
                        {podeEditar && <td><button type="button" className="link" onClick={() => void remover(d)}>remover</button></td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      {cnpj && dados && dados.descontos.length > 0 && (
        <section className="card">
          <h2>Resultado nas planilhas em uso</h2>
          {calculando && <p className="vazio">Calculando sobre os lançamentos do ente…</p>}
          {resultado && resultado.linhas.length === 0 && (
            <p className="vazio">Nenhum lançamento em uso dos tributos e exercícios cadastrados.</p>
          )}
          {resultado && resultado.linhas.length > 0 && (
            <>
              {!resultado.temRecebimentos && (
                <p className="msg erro" role="alert">
                  Este ente não tem arquivo de Recebimentos em uso. A fórmula só enxerga a cota única que vier
                  listada junto das parcelas; o pagamento à vista feito sobre parcelas comuns não aparece.
                </p>
              )}
              <div style={{ overflowX: "auto" }}>
                <table className="enviadas">
                  <thead>
                    <tr>
                      <th>Exercício</th><th>Tributo</th><th className="num">Desconto</th>
                      <th className="num">Lançamentos</th><th className="num">À vista</th>
                      <th className="num">Soma hoje</th><th className="num">Pela fórmula</th><th className="num">Diferença</th>
                      <th className="num">Recebido</th><th className="num">Recebido pela fórmula</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resultado.linhas.map((r) => (
                      <tr key={`${r.ano}|${r.sigla}`}>
                        <td>{r.ano}</td>
                        <td>{r.sigla}</td>
                        <td className="num">{r.percentuais.split(", ").map((p) => pct(Number(p))).join(", ")}</td>
                        <td className="num">{inteiro(r.lancamentos)}</td>
                        <td className="num" title={`${inteiro(r.a_vista_cota)} pela cota única · ${inteiro(r.a_vista_pagamento)} pelo pagamento`}>
                          {inteiro(r.a_vista_cota + r.a_vista_pagamento)}
                        </td>
                        <td className="num">{reais(r.soma_linhas)}</td>
                        <td className="num">{reais(r.valor_formula)}</td>
                        <td className={"num" + (r.valor_formula < r.soma_linhas ? " menos" : "")}>{reais(r.valor_formula - r.soma_linhas)}</td>
                        <td className="num">{reais(r.recebido)}</td>
                        <td className="num">{reais(r.recebido_formula)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>Total</td>
                      <td className="num">{inteiro(total.lancamentos)}</td>
                      <td className="num">{inteiro(total.aVista)}</td>
                      <td className="num">{reais(total.hoje)}</td>
                      <td className="num">{reais(total.formula)}</td>
                      <td className={"num" + (total.formula < total.hoje ? " menos" : "")}>{reais(total.formula - total.hoje)}</td>
                      <td className="num">{reais(total.recebido)}</td>
                      <td className="num">{reais(total.recebidoFormula)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="detalhe">
                <strong>Soma hoje</strong> é a soma de todas as linhas, como nos dashboards. <strong>Pela fórmula</strong>,
                o lançamento pago à vista vale o valor com desconto.
                {total.cotaAberta > 0 && (
                  <> Em {inteiro(total.cotaAberta)} lançamento(s) a cota única está listada mas não foi paga: ela sai
                  da soma (cota e parcelas são alternativas) e o lançamento fica pelo total.</>
                )}
                {total.semJuncao > 0 && (
                  <> {inteiro(total.semJuncao)} lançamento(s) dividem a mesma sequência com outro e não puderam ser
                  ligados aos pagamentos; ficaram pelo total.</>
                )}
              </p>
            </>
          )}
        </section>
      )}
    </main>
  );
}
