"use client";

/** SADA — Sistema de Análise de Dívida Ativa.
 * Dashboard das 4 análises: estoque, arrecadação, recuperação e ranking.
 * Lê /api/sada/dashboard (agregado a partir das views sada_vw_*). */
import { useEffect, useState } from "react";
import Link from "next/link";
import { BarrasHorizontais, BarrasMensais } from "@/app/components/DashboardCharts";
import PrevisaoOrcamentaria from "@/app/components/PrevisaoOrcamentaria";
import { ARQUIVOS_OBRIGATORIOS, type ResumoArquivos } from "@/lib/sada/arquivos";

interface Dados {
  kpis: {
    /** Principal em aberto. `total` (com encargos) só existe em parte das safras. */
    estoqueTotal: number;
    /** Caixa recebido, com encargos. */
    arrecadadoTotal: number;
    recuperacaoGlobal: number;
    anos: { de: number; ate: number } | null;
    entesPendentes: number;
  };
  estoquePorAno: { ano: number; total: number }[];
  arrecadacaoPorAno: { ano: number; normal: number; da: number }[];
  recuperacaoPorTributo: { sigla: string; estoque: number; arrecadado: number; caixa: number; pct: number }[];
  rankingTributos: { sigla: string; estoque: number }[];
  /** Nulo quando o banco ainda não tem a view — "não sei", não "está tudo aqui". */
  arquivos: ResumoArquivos | null;
  topDevedores: { cnpj_cpf: string; divida: number; titulos: number }[];
}

interface Cliente {
  id: string;
  razaoSocial: string;
  uf: string;
  cnpjs: { id: number; cnpj: string; apelido: string | null }[];
}

const brl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const milhoes = (v: number) => Math.round(v / 1e5) / 10; // valor em R$ milhões, 1 casa
const cpfCnpj = (v: string) => {
  const d = (v ?? "").replace(/\D/g, "");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return v;
};

export default function SadaPage() {
  const [d, setD] = useState<Dados | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [qualidade, setQualidade] = useState<{ comProblema: number; totalOcorrencias: number } | null>(null);
  // Cliente selecionado. Vazio = todos os entes, que era o único comportamento
  // possível antes de existir o vínculo cliente -> CNPJs.
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [cliente, setCliente] = useState("");

  useEffect(() => {
    fetch("/api/sada/clientes")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setClientes(j.clientes ?? []))
      .catch(() => {});
  }, []);

  /**
   * Carrega o dashboard do cliente selecionado.
   *
   * O `AbortController` não é zelo: trocar de cliente duas vezes seguidas
   * deixava duas respostas em voo, e a que chegasse por último vencia. Com a
   * faixa de qualidade demorando, a janela era grande o bastante para o
   * dashboard acabar mostrando os números do cliente errado — sem erro
   * nenhum na tela.
   */
  useEffect(() => {
    const ctrl = new AbortController();
    const q = cliente ? `?cliente=${encodeURIComponent(cliente)}` : "";
    setCarregando(true);
    setErro("");

    fetch(`/api/sada/dashboard${q}`, { signal: ctrl.signal })
      .then(async (r) => {
        if (r.status === 401) { window.location.href = "/login"; return; }
        const j = await r.json();
        if (r.status === 403) throw new Error(j.erro || "Você não tem acesso ao módulo SADA.");
        if (!r.ok) throw new Error(j.erro || "Falha ao carregar.");
        setD(j);
      })
      .catch((e) => { if (e.name !== "AbortError") setErro(e.message); })
      .finally(() => { if (!ctrl.signal.aborted) setCarregando(false); });

    // Aviso de qualidade dos dados (não bloqueia o dashboard).
    fetch(`/api/sada/qualidade${q ? q + "&" : "?"}modo=resumo`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setQualidade(j.resumo))
      .catch(() => {});

    return () => ctrl.abort();
  }, [cliente]);

  // Só a PRIMEIRA carga troca a tela por um aviso. Nas seguintes o dashboard
  // anterior continua à vista, esmaecido: apagar tudo a cada troca de filtro
  // fazia a tela piscar e perder o contexto do que se estava comparando.
  if (carregando && !d) {
    return <main className="sada-wrap"><p className="vazio">Carregando análises…</p></main>;
  }
  if (erro) return <main className="sada-wrap"><p className="erro-texto">{erro}</p></main>;
  if (!d) return null;

  // Base vazia: em vez de uma tela de zeros e gráficos sem dado, diz o que o
  // sistema espera e por onde se começa. Com cliente selecionado não entra
  // aqui — aí o vazio é daquele cliente, e a tela normal explica.
  if (!cliente && d.kpis.anos === null && (d.arquivos ? d.arquivos.entes === 0 : true)) {
    return (
      <main className="sada-wrap">
        <header className="sada-head">
          <div>
            <h1>SADA — Análise de Dívida Ativa</h1>
            <p className="sub">Estoque, arrecadação, recuperação e ranking de tributos.</p>
          </div>
          <Link href="/" className="landing-cta secundario">← Hub</Link>
        </header>
        <section className="card sada-arquivos">
          <h2 style={{ marginTop: 0 }}>Ainda não há dados importados</h2>
          <p className="detalhe">Todo cliente manda quatro planilhas:</p>
          <ul className="deb-exigencias">
            {ARQUIVOS_OBRIGATORIOS.map((a) => (
              <li key={a.tipo}>
                <span className="marca" aria-hidden>•</span>
                <div><strong>{a.rotulo}</strong><small>{a.serve}</small></div>
              </li>
            ))}
          </ul>
          <p className="deb-aviso">
            1. Cadastre o <Link href="/sada/depara">DE/PARA</Link> do ente (de qual coluna vem cada dado) ·
            2. <Link href="/sada/atualizacao">Importe as quatro planilhas</Link> ·
            3. Acompanhe em <Link href="/sada/status">Planilhas por cliente</Link>.
          </p>
        </section>
      </main>
    );
  }

  return (
    // Recarregando: o conteúdo anterior fica à vista, esmaecido, para a troca
    // de cliente não parecer que a tela quebrou. Continua clicável de
    // propósito — trocar de cliente de novo no meio é legítimo, e o
    // AbortController acima garante que vence a última escolha, não a última
    // resposta a chegar.
    <main className="sada-wrap" aria-busy={carregando}
      style={carregando ? { opacity: 0.55, transition: "opacity .15s" } : undefined}>
      <header className="sada-head">
        <div>
          <h1>SADA — Análise de Dívida Ativa</h1>
          <p className="sub">
            {d.kpis.anos ? `Base ${d.kpis.anos.de}–${d.kpis.anos.ate}. ` : ""}
            Estoque, arrecadação, recuperação e ranking de tributos.
          </p>
        </div>
        <Link href="/" className="landing-cta secundario">← Hub</Link>
      </header>

      <section className="card" style={{ marginBottom: 16 }}>
        <div className="field">
          <label>Cliente</label>
          <select value={cliente} onChange={(e) => setCliente(e.target.value)}>
            <option value="">Todos os entes</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.razaoSocial}{c.uf ? " — " + c.uf : ""} ({c.cnpjs.length} CNPJ)
              </option>
            ))}
          </select>
          <small>
            A prefeitura soma os CNPJs vinculados a ela — prefeitura, autarquias, fundos.
          </small>
        </div>
      </section>

      {qualidade && qualidade.comProblema > 0 && (
        <Link href="/sada/qualidade" className="sada-aviso-qualidade">
          ⚠ {qualidade.totalOcorrencias.toLocaleString("pt-BR")} ocorrências de dados incorretos ou vazios
          em {qualidade.comProblema} verificações — ver detalhes →
        </Link>
      )}

      {/* Os quatro arquivos que todo ente precisa mandar. Vem ANTES dos
          números de propósito: com arquivo em falta, os KPIs abaixo estão
          incompletos e parecem inteiros — quem lê precisa saber disso
          primeiro. Com tudo entregue, vira uma linha só e sai do caminho. */}
      {d.arquivos && d.arquivos.entes > 0 && (
        d.arquivos.faltando === 0 ? (
          <p className="sada-arquivos-ok">
            ✓ Os quatro arquivos obrigatórios estão importados
            {d.arquivos.entes > 1 ? ` nos ${d.arquivos.entes} entes` : ""}.
          </p>
        ) : (
          <section className="card sada-arquivos" style={{ marginBottom: 16 }}>
            <h2 style={{ marginTop: 0 }}>
              Faltam arquivos obrigatórios
              <small>
                {d.arquivos.entes > 1
                  ? `${d.arquivos.completos} de ${d.arquivos.entes} entes com os quatro`
                  : "todo ente precisa dos quatro"}
              </small>
            </h2>
            <ul className="deb-exigencias">
              {d.arquivos.arquivos.map((a) => {
                const falta = a.entesSem.length > 0;
                return (
                  <li key={a.tipo} className={falta ? "falta" : "ok"}>
                    <span className="marca" aria-hidden>{falta ? "!" : "✓"}</span>
                    <div>
                      <strong>{a.rotulo}</strong>
                      <small>
                        {falta
                          ? d.arquivos!.entes > 1
                            ? `falta em ${a.entesSem.length}: ${a.entesSem.slice(0, 4).map(cpfCnpj).join(", ")}${a.entesSem.length > 4 ? "…" : ""}`
                            : `não importado — ${a.serve}`
                          : `${a.linhas.toLocaleString("pt-BR")} linhas${a.anoInicio ? ` · ${a.anoInicio}–${a.anoFim}` : ""}`}
                      </small>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="deb-aviso">
              Os números abaixo consideram só o que já foi importado.{" "}
              <Link href="/sada/atualizacao">Importar o que falta →</Link>{" · "}
              <Link href="/sada/status">Ver por cliente →</Link>
            </p>
          </section>
        )
      )}

      {/* KPIs */}
      <div className="dash-kpis">
        <div className="kpi">
          <span className="kpi-valor">{brl(d.kpis.estoqueTotal)}</span>
          <span className="kpi-nome">Estoque de dívida ativa</span>
          <span className="kpi-desc">principal em aberto, sem encargos</span>
        </div>
        <div className="kpi">
          <span className="kpi-valor">{brl(d.kpis.arrecadadoTotal)}</span>
          <span className="kpi-nome">Recuperado (DA)</span>
          <span className="kpi-desc">caixa recebido, com encargos</span>
        </div>
        <div className="kpi">
          <span className="kpi-valor">{d.kpis.recuperacaoGlobal}%</span>
          <span className="kpi-nome">Taxa de recuperação</span>
          <span className="kpi-desc">principal recuperado ÷ principal total</span>
        </div>
        <div className="kpi">
          <span className="kpi-valor">{d.kpis.entesPendentes}</span>
          <span className="kpi-nome">Entes pendentes</span>
          <span className="kpi-desc">CNPJ sem cadastro em Órgãos</span>
        </div>
      </div>

      <div className="sada-grid">
        {/* Recuperação por tributo */}
        <section className="card">
          <h2>Recuperação por tributo (%)</h2>
          <BarrasHorizontais
            dados={d.recuperacaoPorTributo.slice(0, 8).map((r) => ({ rotulo: r.sigla, valor: r.pct }))}
            cor="var(--primaria)"
          />
        </section>

        {/* Ranking de tributos por estoque */}
        <section className="card">
          <h2>Maiores tributos por estoque (R$ mi)</h2>
          <BarrasHorizontais
            dados={d.rankingTributos.slice(0, 8).map((r) => ({ rotulo: r.sigla, valor: milhoes(r.estoque) }))}
            cor="#c9a227"
          />
        </section>

        {/* Estoque por ano */}
        <section className="card">
          <h2>Estoque de dívida por safra (R$ mi)</h2>
          <p className="detalhe">
            Ano de inscrição do crédito, em principal. Não é o saldo ao fim de cada
            exercício.
          </p>
          <BarrasMensais dados={d.estoquePorAno.map((e) => ({ rotulo: String(e.ano), valor: milhoes(e.total) }))} />
        </section>

        {/* Arrecadação de DA por ano */}
        <section className="card">
          <h2>Arrecadação de DA por ano (R$ mi)</h2>
          <BarrasMensais dados={d.arrecadacaoPorAno.map((a) => ({ rotulo: String(a.ano), valor: milhoes(a.da) }))} />
        </section>

        {/* Previsão orçamentária — 10 exercícios */}
        {/* A projeção é calculada sobre a base inteira. Com um cliente
            selecionado, o resto da tela muda e ela não — sem este aviso o
            número de todos os entes passava por número do cliente. */}
        {cliente && (
          <p className="deb-aviso" role="note">
            A previsão abaixo soma <strong>todos os entes</strong> e não segue o cliente selecionado acima.
          </p>
        )}
        <PrevisaoOrcamentaria />

        {/* Top devedores */}
        <section className="card sada-col-2">
          <h2>Maiores devedores</h2>
          <table className="sada-tabela">
            <thead>
              <tr><th>Contribuinte (CNPJ/CPF)</th><th>Títulos</th><th>Dívida</th></tr>
            </thead>
            <tbody>
              {d.topDevedores.map((t) => (
                <tr key={t.cnpj_cpf}>
                  <td>{cpfCnpj(t.cnpj_cpf)}</td>
                  <td>{t.titulos.toLocaleString("pt-BR")}</td>
                  <td>{brl(t.divida)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}
