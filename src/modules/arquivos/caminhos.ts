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
import { findOrCreateSubfolder } from "../../core/google/driveShared";
import { AREAS_MODELO, nomeAreaEmpresa, normNome } from "./model";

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

  admissao:        ["Pessoas", "Empregados Ativos"],           // + [nome do empregado]
  admissaoDemitidos: ["Pessoas", "Empregados Demitidos"],      // ex-empregados (desligados)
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
): Promise<string> {
  if (!rootId) throw new Error("Empresa sem pasta raiz vinculada (driveRootFolderId).");
  if (!caminho.length) return rootId;

  const [areaNome, ...resto] = caminho;
  const modelo = AREAS_MODELO.find((a) => normNome(a.nome) === normNome(areaNome));
  // Nome real da área: usa a convenção do modelo ("<Área> | <Empresa>", exceto
  // semSufixo). findOrCreateSubfolder reaproveita a pasta se já existir (idempotente).
  const areaLabel = modelo ? nomeAreaEmpresa(modelo, empresaNome) : areaNome;

  let pai = await findOrCreateSubfolder(rootId, areaLabel);
  for (const seg of resto) pai = await findOrCreateSubfolder(pai, seg);
  return pai;
}

// Açúcar: resolve pelo módulo + segmentos extras (ano/mês/nome/projeto…).
// Ex.: ensureDestino(root, "Sororoca", "recebimento", ["2026-05 Maio"])
export async function ensureDestino(
  rootId: string,
  empresaNome: string,
  chave: keyof typeof DESTINOS | string,
  extras: string[] = [],
): Promise<string> {
  const base = DESTINOS[chave as string];
  if (!base) throw new Error(`Destino desconhecido no módulo Arquivos: "${chave}". Cadastre em DESTINOS.`);
  return ensureCaminho(rootId, empresaNome, [...base, ...extras]);
}
