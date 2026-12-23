/**
 * Painel do DE/PARA: para cada ente, em que pé está o mapa de cada um dos
 * quatro arquivos obrigatórios.
 *
 * Lógica pura, sem banco: a rota junta as tabelas e entrega aqui; a tela só
 * desenha. Fica testável sem servidor (scripts/sada-depara-painel-teste.ts).
 */
import { ARQUIVOS_OBRIGATORIOS } from "./arquivos";
import { camposDoTipo, validarMapa, type AbasModo, type Mapa } from "./depara";
import type { TipoSada } from "./import";

export type EstadoMapa = "sem_mapa" | "incompleto" | "pronto";

export const ROTULO_ESTADO: Record<EstadoMapa, string> = {
  sem_mapa: "Sem DE/PARA",
  incompleto: "Incompleto",
  pronto: "Pronto",
};

export interface MapaDoPainel {
  cnpjOrgao: string;
  tipo: TipoSada;
  nome: string;
  principal: boolean;
  abasModo: AbasModo;
  mapa: Mapa;
  camposOpcionais: string[];
  atualizadoEm: string;
}

export interface TipoNoPainel {
  tipo: TipoSada;
  rotulo: string;
  estado: EstadoMapa;
  /** Nome do mapa que a importação usa quando ninguém escolhe outro. */
  principal: string | null;
  /** Os outros mapas do mesmo tipo (ente que trocou de sistema). */
  alternativos: string[];
  /** Por que está incompleto, em texto para a tela. */
  problemas: string[];
  /** Campos obrigatórios que este ente foi dispensado de mandar. */
  dispensados: string[];
  atualizadoEm: string | null;
}

export interface EnteNoPainel {
  cnpj: string;
  clienteId: string | null;
  cliente: string | null;
  apelido: string | null;
  tipos: TipoNoPainel[];
  /** Quantos dos quatro estão prontos. */
  prontos: number;
}

export interface VinculoDoPainel {
  cnpj: string;
  clienteId: string;
  cliente: string;
  apelido: string | null;
}

/**
 * O mapa que vale quando ninguém escolhe. A marca `principal` é garantida
 * pelo banco; o desempate pelo mais recente só existe para o intervalo em que
 * a migração ainda não rodou — é a regra antiga, então nada muda de lugar.
 */
export function principalDe<T extends { principal: boolean; atualizadoEm: string }>(lista: T[]): T | null {
  if (lista.length === 0) return null;
  const marcado = lista.find((m) => m.principal);
  if (marcado) return marcado;
  return [...lista].sort((a, b) => b.atualizadoEm.localeCompare(a.atualizadoEm))[0];
}

/** Estado de um tipo de arquivo para um ente, a partir dos mapas daquele tipo. */
export function resumirTipo(tipo: TipoSada, rotulo: string, lista: MapaDoPainel[]): TipoNoPainel {
  const p = principalDe(lista);
  if (!p) {
    return {
      tipo, rotulo, estado: "sem_mapa", principal: null, alternativos: [],
      problemas: [], dispensados: [], atualizadoEm: null,
    };
  }
  // Um mapa salvo passou pela validação NA ÉPOCA. Fica incompleto quando o
  // sistema passa a exigir um campo que não existia — foi o que aconteceu
  // com situação, vencimento e lançamento — e o mapa antigo não o traz.
  const v = validarMapa(tipo, p.mapa, { abasModo: p.abasModo, opcionais: p.camposOpcionais });
  const rotulos = new Map(camposDoTipo(tipo, p.abasModo).map((c) => [c.campo, c.rotulo]));
  return {
    tipo,
    rotulo,
    estado: v.ok ? "pronto" : "incompleto",
    principal: p.nome,
    alternativos: lista.filter((m) => m !== p).map((m) => m.nome).sort((a, b) => a.localeCompare(b, "pt-BR")),
    problemas: v.erros,
    dispensados: p.camposOpcionais.map((c) => rotulos.get(c) ?? c),
    atualizadoEm: p.atualizadoEm,
  };
}

/**
 * Uma linha por CNPJ: os vinculados a cliente, os que já têm mapa e os que
 * já têm planilha importada. Clientes em ordem alfabética; CNPJ sem cliente
 * vai para o fim, porque é o que pede ação.
 */
export function montarPainel(
  mapas: MapaDoPainel[],
  vinculos: VinculoDoPainel[],
  outrosCnpjs: string[] = [],
): EnteNoPainel[] {
  const porCnpj = new Map<string, MapaDoPainel[]>();
  for (const m of mapas) {
    const l = porCnpj.get(m.cnpjOrgao) ?? [];
    l.push(m);
    porCnpj.set(m.cnpjOrgao, l);
  }
  const vinc = new Map(vinculos.map((v) => [v.cnpj, v]));
  const cnpjs = new Set<string>([...vinc.keys(), ...porCnpj.keys(), ...outrosCnpjs]);

  const entes: EnteNoPainel[] = [];
  for (const cnpj of cnpjs) {
    if (!cnpj) continue;
    const doEnte = porCnpj.get(cnpj) ?? [];
    const tipos = ARQUIVOS_OBRIGATORIOS.map((a) =>
      resumirTipo(a.tipo, a.rotulo, doEnte.filter((m) => m.tipo === a.tipo)));
    const v = vinc.get(cnpj);
    entes.push({
      cnpj,
      clienteId: v?.clienteId ?? null,
      cliente: v?.cliente ?? null,
      apelido: v?.apelido ?? null,
      tipos,
      prontos: tipos.filter((t) => t.estado === "pronto").length,
    });
  }

  return entes.sort((a, b) => {
    if (!!a.cliente !== !!b.cliente) return a.cliente ? -1 : 1;
    const nome = (a.cliente ?? "").localeCompare(b.cliente ?? "", "pt-BR");
    return nome !== 0 ? nome : a.cnpj.localeCompare(b.cnpj);
  });
}

export interface PlanoDeCopia {
  copiar: MapaDoPainel[];
  pulados: { tipo: TipoSada; nome: string; motivo: string }[];
}

/**
 * Copiar o DE/PARA de um ente para outro que usa o mesmo sistema.
 *
 * Sem `sobrescrever`, o que o destino já tem não é tocado: o tipo inteiro é
 * pulado, e não só o mapa de mesmo nome — misturar mapas de dois entes no
 * mesmo tipo deixaria o principal do destino valendo ao lado de alternativos
 * que ninguém escolheu ter.
 */
export function planejarCopia(
  origem: MapaDoPainel[],
  destino: MapaDoPainel[],
  tipos: TipoSada[],
  sobrescrever: boolean,
): PlanoDeCopia {
  const plano: PlanoDeCopia = { copiar: [], pulados: [] };
  for (const tipo of tipos) {
    const daOrigem = origem.filter((m) => m.tipo === tipo);
    if (daOrigem.length === 0) {
      plano.pulados.push({ tipo, nome: "", motivo: "o ente de origem não tem DE/PARA deste tipo" });
      continue;
    }
    const jaTem = destino.some((m) => m.tipo === tipo);
    for (const m of daOrigem) {
      if (jaTem && !sobrescrever) {
        plano.pulados.push({ tipo, nome: m.nome, motivo: "o destino já tem DE/PARA deste tipo" });
      } else {
        plano.copiar.push(m);
      }
    }
  }
  return plano;
}
