/**
 * SADA · monta a planilha de devolução ao ente.
 *
 * Uma aba de resumo e uma aba por arquivo obrigatório, com as linhas que
 * vieram com dado obrigatório em branco e, em cada uma, o que falta.
 *
 * Quem lê as linhas é injetado (`lerLinhas`): a rota passa a consulta ao
 * banco, o teste passa linhas de mentira — e assim a planilha é conferida de
 * ponta a ponta sem banco nenhum.
 */
import ExcelJS from "exceljs";
import { ARQUIVOS_OBRIGATORIOS } from "./arquivos";
import type { TipoSada } from "./import";
import {
  colunasDaPlanilha, enviadaLegivel, linhaDaPlanilha, LIMITE_LINHAS_POR_ABA,
  type StatusCliente,
} from "./status";

/** Devolve as linhas com falta de um arquivo, no máximo `limite`. */
export type LeitorDeLinhas = (tipo: TipoSada, limite: number) => Promise<Record<string, unknown>[]>;

export const ABA_RESUMO = "Resumo";

export async function montarPlanilhaDeFaltantes(
  status: StatusCliente,
  lerLinhas: LeitorDeLinhas,
  agora: Date = new Date(),
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.created = agora;
  const resumo = wb.addWorksheet(ABA_RESUMO);
  const exportadas = new Map<TipoSada, { linhas: number; cortada: boolean }>();
  const porTipo = new Map(status.planilhas.map((p) => [p.tipo, p]));

  for (const { tipo, rotulo } of ARQUIVOS_OBRIGATORIOS) {
    const ws = wb.addWorksheet(rotulo);
    const colunas = colunasDaPlanilha(tipo);
    ws.columns = colunas.map((c) => ({ header: c.titulo, width: c.largura }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];

    if (porTipo.get(tipo)?.estado === "nao_enviado") {
      ws.addRow(["Arquivo não enviado."]);
      exportadas.set(tipo, { linhas: 0, cortada: false });
      continue;
    }

    // Pede uma a mais que o limite: é como se sabe que a aba foi cortada.
    const lidas = await lerLinhas(tipo, LIMITE_LINHAS_POR_ABA + 1);
    const cortada = lidas.length > LIMITE_LINHAS_POR_ABA;
    const linhas = cortada ? lidas.slice(0, LIMITE_LINHAS_POR_ABA) : lidas;
    for (const r of linhas) ws.addRow(linhaDaPlanilha(tipo, r));
    if (linhas.length === 0) {
      ws.addRow(["Nenhuma linha com dado obrigatório em branco."]);
    } else {
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colunas.length } };
    }
    exportadas.set(tipo, { linhas: linhas.length, cortada });
  }

  // --- Resumo: enviada, qualidade e o que está nesta devolução -----------
  resumo.columns = [{ width: 30 }, { width: 24 }, { width: 14 }, { width: 14 },
    { width: 24 }, { width: 14 }, { width: 46 }, { width: 26 }];
  resumo.addRow(["Status das planilhas"]).font = { bold: true, size: 14 };
  resumo.addRow(["Cliente", status.nome]);
  resumo.addRow(["CNPJs", status.cnpjs.join(", ")]);
  resumo.addRow(["Gerado em", agora.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })]);
  resumo.addRow([]);
  resumo.addRow(["Planilha", "Enviada?", "Linhas", "Período", "Linhas com dado faltante",
    "% completas", "O que falta (linhas)", "Linhas nesta devolução"]).font = { bold: true };
  for (const p of status.planilhas) {
    const exp = exportadas.get(p.tipo) ?? { linhas: 0, cortada: false };
    resumo.addRow([
      p.rotulo,
      enviadaLegivel(p),
      p.linhas,
      p.anoInicio ? `${p.anoInicio}–${p.anoFim}` : "",
      p.estado === "nao_enviado" ? "" : p.comFalta,
      p.pctCompletas === null
        ? ""
        : `${p.pctCompletas.toLocaleString("pt-BR", { minimumFractionDigits: 1 })}%`,
      p.campos.map((c) => `${c.rotulo}: ${c.qtd.toLocaleString("pt-BR")}`).join("; "),
      exp.cortada ? `${exp.linhas.toLocaleString("pt-BR")} (as primeiras; há mais)` : exp.linhas,
    ]);
  }
  resumo.addRow([]);
  resumo.addRow(["“Dado faltante” é o campo obrigatório que veio em branco na linha. " +
    "Valor zerado ou negativo não entra aqui."]);
  for (const p of status.planilhas) {
    if (p.estado === "parcial") {
      resumo.addRow([`${p.rotulo}: falta o envio de ${p.cnpjsSem.join(", ")}`]);
    }
  }
  return wb;
}
