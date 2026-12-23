import { NextRequest, NextResponse } from "next/server";
import { getProfileAtual } from "@/lib/supabase/route";
import { novoClienteSada, temConexaoDireta } from "@/lib/sada/banco";
import { clienteIdValido } from "@/lib/sada/clientes";
import { statusDoConjunto, VIEW_OBRIGATORIOS } from "@/lib/sada/status";
import { montarPlanilhaDeFaltantes } from "@/lib/sada/status-planilha";
import { lerArquivosEFaltantes, lerClientes } from "../dados";

export const runtime = "nodejs";

/**
 * GET /api/sada/status/faltantes?cliente=<id>   (ou ?cnpj=<dígitos>)
 *
 * Planilha de devolução ao ente: uma aba de resumo e uma aba por arquivo
 * obrigatório, com as linhas que vieram com dado obrigatório em branco e, em
 * cada uma, o que falta.
 *
 * Lê pela conexão direta, e não pela API: são dezenas de milhares de linhas,
 * e a API devolve mil por consulta com oito segundos de prazo.
 */

/** Nome de arquivo só com o que todo sistema aceita. */
function nomeDeArquivo(nome: string): string {
  const base = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "cliente";
  return `dados-faltantes-${base}-${new Date().toISOString().slice(0, 10)}.xlsx`;
}

export async function GET(req: NextRequest) {
  const profile = await getProfileAtual();
  if (!profile) return NextResponse.json({ erro: "Sessão expirada." }, { status: 401 });
  if (!profile.is_superadmin && !profile.pode_ver_sada) {
    return NextResponse.json({ erro: "Sem acesso ao SADA." }, { status: 403 });
  }
  if (!temConexaoDireta()) {
    return NextResponse.json(
      { erro: "A exportação precisa da conexão direta ao banco, que não está configurada neste servidor." },
      { status: 503 },
    );
  }

  const sp = new URL(req.url).searchParams;
  const clienteId = (sp.get("cliente") ?? "").trim();
  const cnpjSolto = (sp.get("cnpj") ?? "").replace(/\D/g, "");

  let nome: string;
  let cnpjs: string[];
  try {
    if (clienteId) {
      if (!clienteIdValido(clienteId)) {
        return NextResponse.json({ erro: "Cliente inválido." }, { status: 400 });
      }
      const [cliente] = await lerClientes(clienteId);
      if (!cliente) return NextResponse.json({ erro: "Cliente não encontrado." }, { status: 404 });
      if (cliente.cnpjs.length === 0) {
        return NextResponse.json({ erro: "Este cliente não tem CNPJ vinculado." }, { status: 400 });
      }
      nome = cliente.nome;
      cnpjs = cliente.cnpjs;
    } else if (cnpjSolto.length >= 8 && cnpjSolto.length <= 14) {
      nome = `CNPJ ${cnpjSolto}`;
      cnpjs = [cnpjSolto];
    } else {
      return NextResponse.json({ erro: "Informe o cliente ou o CNPJ." }, { status: 400 });
    }
  } catch (e) {
    return NextResponse.json({ erro: (e as Error).message }, { status: 500 });
  }

  const banco = novoClienteSada("sada-faltantes", { statement_timeout: 120_000 });
  try {
    const base = await lerArquivosEFaltantes(cnpjs);
    const status = statusDoConjunto(clienteId || null, nome, [...cnpjs].sort(), base.arquivos, base.faltantes);
    await banco.connect();

    const wb = await montarPlanilhaDeFaltantes(status, async (tipo, limite) => {
      // O nome da view vem de constante do código; o que é do usuário entra
      // só como parâmetro.
      const { rows } = await banco.query(
        `select * from public.${VIEW_OBRIGATORIOS[tipo]}
          where tem_falta and cnpj_orgao = any($1::text[])
          order by cnpj_orgao, ano, sequencia nulls last, id
          limit $2`,
        [cnpjs, limite],
      );
      return rows;
    });

    const corpo = await wb.xlsx.writeBuffer();
    return new NextResponse(corpo as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${nomeDeArquivo(nome)}"`,
        // Tem CPF e CNPJ de contribuinte: não fica em cache de ninguém.
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json({ erro: (e as Error).message }, { status: 500 });
  } finally {
    await banco.end().catch(() => {});
  }
}
