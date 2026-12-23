import { NextResponse } from "next/server";
import { getProfileAtual } from "@/lib/supabase/route";
import { temConexaoDireta } from "@/lib/sada/banco";
import { montarStatus } from "@/lib/sada/status";
import { lerArquivosEFaltantes, lerClientes } from "./dados";

export const runtime = "nodejs";

/**
 * GET /api/sada/status — para cada cliente, a situação das quatro planilhas:
 * se foi enviada, quantas linhas tem e quantas vieram com dado obrigatório
 * em branco.
 *
 * Sem cache: é a tela que se abre logo depois de importar, para conferir se
 * entrou — e resposta de 30 segundos atrás diria que não.
 */
export async function GET() {
  const profile = await getProfileAtual();
  if (!profile) return NextResponse.json({ erro: "Sessão expirada." }, { status: 401 });
  if (!profile.is_superadmin && !profile.pode_ver_sada) {
    return NextResponse.json({ erro: "Sem acesso ao SADA." }, { status: 403 });
  }

  try {
    const [clientes, base] = await Promise.all([lerClientes(), lerArquivosEFaltantes(null)]);
    const status = montarStatus(clientes, base.arquivos, base.faltantes);
    return NextResponse.json({
      clientes: status,
      resumo: {
        total: status.length,
        completos: status.filter((c) => c.completo).length,
        linhasComFalta: status.reduce((s, c) => s + c.linhasComFalta, 0),
      },
      // A planilha de devolução precisa da conexão direta ao banco; sem ela a
      // tela desabilita o botão e diz por quê, em vez de falhar no clique.
      exportacao: temConexaoDireta(),
      // Para vincular, na própria tela, o CNPJ que tem planilha e ainda não
      // é de cliente nenhum. Vincular é de superadmin (a rota confere).
      orgaos: clientes.map((c) => ({ id: c.id, nome: c.nome }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
      podeVincular: profile.is_superadmin === true,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ erro: (e as Error).message }, { status: 500 });
  }
}
