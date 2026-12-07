// ════════════════════════════════════════════════════════════════════════════
//  FONTE ÚNICA de "para onde vai cada coisa" no Drive das empresas.
//
//  Hoje cada módulo (Recebimento, Admissão, Fechamento de Caixa, Investimentos…)
//  resolve o destino do seu jeito (ensureTopFolder / ensureModuloFolder + um
//  "vincular pasta" próprio). A ideia é migrar todos — INCREMENTALMENTE — pra
//  pedir um CAMINHO LÓGICO aqui, e o módulo Arquivos devolve o folderId, criando
//  o que faltar dentro da estrutura-padrão do grupo (AREAS_MODELO).
//
//  ⚠️ ESQUELETO: nada ainda consome isto. Nenhum módulo foi migrado. Ligar um
//  por vez, com fallback pro folderId legado, e só então remover o "vincular
//  pasta" daquele módulo. Ver DESTINOS + ensureDestino abaixo.
// ════════════════════════════════════════════════════════════════════════════
import { arqEnsureFolder, arqList } from "../../core/google/driveArquivos";
import { AREAS_MODELO, areaDaPasta, nomeAreaEmpresa, normNome } from "./model";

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

  admissao:        ["Pessoas", "Empregados"],                  // + [nome do empregado]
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

  // Nível 0 = área. Tenta achar a área existente (mesmo com grafia divergente).
  const raiz = await arqList(rootId);
  const areaExistente = raiz.find((n) => n.isFolder && (
    (modelo && areaDaPasta(n.name)?.chave === modelo.chave) || normNome(n.name) === normNome(areaNome)
  ));
  let pai = areaExistente?.id
    || await arqEnsureFolder(rootId, modelo ? nomeAreaEmpresa(modelo, empresaNome) : areaNome);

  for (const seg of resto) pai = await arqEnsureFolder(pai, seg);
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
