// ════════════════════════════════════════════════════════════════════════════
//  FONTE ÚNICA de "para onde vai cada coisa" no Drive das empresas.
//
//  Hoje cada módulo (Recebimento, Admissão, Fechamento de Caixa, Investimentos…)
//  resolve o destino do seu jeito (ensureTopFolder / ensureModuloFolder + um
//  "vincular pasta" próprio). A ideia é migrar todos — INCREMENTALMENTE — pra
//  pedir um CAMINHO LÓGICO aqui, e o módulo Arquivos devolve o folderId, criando
//  o que faltar dentro da estrutura-padrão do grupo (AREAS_MODELO).
//
//  Migração INCREMENTAL, um módulo por vez. 1º consumidor: Recebimento
//  (ensureDestino(root, "", "recebimentoApp") → planejamento.app/Recebimento,
//  mesmo destino do antigo ensureModuloFolder). Próximos: Fechamento de Caixa,
//  Investimentos, Admissão. Ver DESTINOS + ensureDestino abaixo.
// ════════════════════════════════════════════════════════════════════════════
// Usa a MESMA primitiva central-aware dos módulos (central quando configurada,
// navegador como fallback) — assim ensureDestino é drop-in de ensureModuloFolder,
// preservando o fallback. Ver driveShared.
import { findOrCreateSubfolder, listSubfolders, getFolderOwnerId, stampFolderOwner } from "../../core/google/driveShared";
import {
  AREAS_MODELO, nomeAreaEmpresa, normNome,
  pastaCasaArea, pastaCasaContainerEmpregados,
} from "./model";

// Caminho lógico de cada módulo dentro do modelo. 1º segmento = ÁREA (recebe o
// sufixo "| Empresa" automaticamente); os demais são subpastas literais.
// Segmentos extras (ano, mês, nome do empregado…) vêm em runtime via `extras`.
export const DESTINOS: Record<string, string[]> = {
  recebimento:     ["Financeiro", "Notas Fiscais"],
  fechamentoCaixa: ["Financeiro", "Fechamentos de Caixa"],
  conferenciaFaturas: ["Financeiro", "Conferência de Faturas"],
  extratos:        ["Financeiro", "Extratos Bancários"],
  gorjetas:        ["Financeiro", "Valores de Gorjetas"],
  ddaMensal:       ["Financeiro", "Relatório de DDA Mensal"],

  admissao:        ["Pessoas", "Empregados", "Empregados Ativos"],     // + [nome do empregado]
  admissaoDemitidos: ["Pessoas", "Empregados", "Empregados Demitidos"], // ex-empregados (desligados)
  folhaPagamento:  ["Pessoas", "Folha de Pagamento"],
  laudosSeguranca: ["Pessoas", "Laudos de Segurança do Trabalho"],
  escalas:         ["Pessoas", "Escalas"],
  freelas:         ["Pessoas", "Freelas"],
  processoSeletivo:["Pessoas", "Vagas"],

  investimentos:   ["Administrativo", "Comprovantes de Investimento"],  // + [projeto]
  contratos:       ["Administrativo", "Contratos"],
  locacao:         ["Administrativo", "Locação"],
  documentosDp:    ["Pessoas", "Modelos de Documentos do DP"],

  contabil:        ["Contábil e Fiscal"],                      // + [ano, "AAAA-MM Mês", tributo]

  fichasTecnicas:  ["Operação", "Fichas Técnicas"],
  contagens:       ["Operação", "Contagem de Estoque"],
  compras:         ["Operação", "Fornecedores e Garantias"],
  cardapio:        ["Operação", "Cardápio"],
  licencas:        ["Operação", "Controle de Licenças"],
  certificados:    ["Operação", "Certificados"],
  manutencao:      ["Operação", "Manutenção"],

  prazosLaudos:    ["Operação", "Controle de Licenças"],       // laudos técnicos de prazos
  segurancaSanitaria: ["planejamento.app", "Segurança Sanitária"],
  recebimentoApp:  ["planejamento.app", "Recebimento"],
  fechamentosApp:  ["planejamento.app", "Fechamentos"],
  prazosApp:       ["planejamento.app", "Prazos"],

  marketingFotos:  ["Marketing", "Fotos"],
  identidadeVisual:["Marketing", "Identidade Visual"],
};

// Resolve um caminho lógico dentro da raiz da empresa e devolve o folderId da
// folha, criando as pastas que faltarem (idempotente). Reaproveita a área
// existente mesmo se o nome estiver fora do padrão (não duplica).
export async function ensureCaminho(
  rootId: string,
  empresaNome: string,
  caminho: string[],
  empresaId?: string,          // id do restaurante ativo — ativa a guarda de dono
): Promise<string> {
  if (!rootId) throw new Error("Empresa sem pasta raiz vinculada (driveRootFolderId).");

  // ── Guarda anti-mistura: a pasta raiz carrega um carimbo de dono (gcEmpresaId).
  // Se o carimbo existe e é de OUTRA empresa, bloqueia (vínculo trocado/duplicado).
  // Se ainda não tem carimbo (pasta legada), carimba agora com a empresa atual
  // (retroativo) — a partir daí fica protegida. Só roda quando empresaId é passado
  // e a conta central está configurada; senão é no-op e nada trava.
  if (empresaId) {
    const dono = await getFolderOwnerId(rootId);
    if (dono && dono !== empresaId) {
      throw new Error(
        `Pasta raiz do Drive bloqueada: ela está carimbada como de OUTRA empresa. ` +
        `Upload cancelado pra não misturar documentos entre empresas. ` +
        `Revise o vínculo da pasta em Configurações › Google Drive.`,
      );
    }
    if (!dono) await stampFolderOwner(rootId, empresaId);   // carimbo retroativo
  }

  if (!caminho.length) return rootId;

  const [areaNome, ...resto] = caminho;
  const modelo = AREAS_MODELO.find((a) => normNome(a.nome) === normNome(areaNome));
  // Nome canônico da área ("<Área> | <Empresa>", exceto semSufixo). Só é CRIADO
  // se não houver nenhuma pasta existente que case (por área/grafia/sufixo).
  const areaLabel = modelo ? nomeAreaEmpresa(modelo, empresaNome) : areaNome;

  // Área: reusa pasta existente mesmo com grafia/sufixo diferente (nunca duplica).
  const matchArea = modelo
    ? (nome: string) => pastaCasaArea(nome, modelo)
    : (nome: string) => normNome(nome) === normNome(areaLabel);
  let pai = await findOrReuseSubfolder(rootId, areaLabel, matchArea);

  for (const seg of resto) {
    // Contêiner "Empregados" casa "Empregados <Empresa>" histórico; demais segmentos
    // casam por nome normalizado. Em qualquer caso, só cria se nada casar.
    const match = normNome(seg) === "empregados"
      ? pastaCasaContainerEmpregados
      : (nome: string) => normNome(nome) === normNome(seg);
    pai = await findOrReuseSubfolder(pai, seg, match);
  }
  return pai;
}

// Acha uma subpasta existente que case pelo matcher (reusa, não duplica); se
// nenhuma casar, cria com o nome canônico. O matcher roda sobre o NOME real das
// subpastas do pai — toda a normalização vive no model.ts.
async function findOrReuseSubfolder(
  parentId: string,
  nomeCanonico: string,
  match: (nomeReal: string) => boolean,
): Promise<string> {
  const existentes = await listSubfolders(parentId);
  const hit = existentes.find((f) => match(f.name));
  if (hit) return hit.id;
  return findOrCreateSubfolder(parentId, nomeCanonico);
}

// Açúcar: resolve pelo módulo + segmentos extras (ano/mês/nome/projeto…).
// Ex.: ensureDestino(root, "Sororoca", "recebimento", ["2026-05 Maio"])
export async function ensureDestino(
  rootId: string,
  empresaNome: string,
  chave: keyof typeof DESTINOS | string,
  extras: string[] = [],
  empresaId?: string,          // id do restaurante ativo — ativa a guarda de dono
): Promise<string> {
  const base = DESTINOS[chave as string];
  if (!base) throw new Error(`Destino desconhecido no módulo Arquivos: "${chave}". Cadastre em DESTINOS.`);
  return ensureCaminho(rootId, empresaNome, [...base, ...extras], empresaId);
}

// Rótulo humano do destino (breadcrumb), sem bater no Drive — pra mostrar ao
// operador ANTES de confirmar o upload ("Sororoca › Financeiro › …"). Pega o
// erro humano de subir com a empresa errada selecionada.
export function rotuloDestino(
  empresaNome: string,
  chave: keyof typeof DESTINOS | string,
  extras: string[] = [],
): string {
  const base = DESTINOS[chave as string] || [];
  return [empresaNome || "Empresa", ...base, ...extras].filter(Boolean).join(" › ");
}
