// ════════════════════════════════════════════════════════════════════════════
//  Modelo canônico de pastas do grupo (derivado do piloto Sororoca Paraty) +
//  helpers de padronização e sugestão de destino.
//
//  Convenção de nome de ÁREA: "<Área> | <Empresa>" (exceto "planejamento.app",
//  que é gerada pelo app e não leva sufixo).
//
//  Contábil e Fiscal: decidido com o Gustavo → ano / mês / tributo
//  (ex.: "2026 / 2026-05 Maio / INSS"). Sobrepõe o piloto (que só tinha ano).
// ════════════════════════════════════════════════════════════════════════════

export type AreaModelo = {
  chave: string;          // id estável interno
  nome: string;           // nome base da área (sem sufixo de empresa)
  semSufixo?: boolean;    // planejamento.app não leva "| Empresa"
  subpastas: string[];    // subpastas-padrão de 1º nível
};

// As 7 áreas e suas subpastas-padrão.
export const AREAS_MODELO: AreaModelo[] = [
  {
    chave: "administrativo", nome: "Administrativo",
    subpastas: [
      "Documentos Empresariais", "Documentos dos Sócios", "Administrativo Sócios",
      "Contratos", "Locação", "Obra", "Comprovantes de Investimento",
      "Outras Infos da Empresa", "Senhas",
    ],
  },
  {
    chave: "contabil", nome: "Contábil e Fiscal",
    // Estrutura por ano é criada sob demanda (ano/mês/tributo) — ver TRIBUTOS.
    subpastas: [],
  },
  {
    chave: "financeiro", nome: "Financeiro",
    subpastas: [
      "Contas a Pagar", "Notas Fiscais", "Cf-es de entrada", "Conferência de Faturas",
      "Extratos Bancários", "Caixa", "Fechamentos de Caixa", "Relatórios de Vendas",
      "Valores de Gorjetas", "Relatório de DDA Mensal", "Projeções", "Relatórios",
    ],
  },
  {
    chave: "pessoas", nome: "Pessoas",
    subpastas: [
      "Empregados", "Escalas", "Estágios", "Vagas", "Job Description",
      "Folha de Pagamento", "Gorjeta", "Freelas", "Relatório de Banco de Horas",
      "Relatórios Consolidados de RH", "Processos de RH", "Modelos de Documentos do DP",
      "Regulamento Interno", "Laudos de Segurança do Trabalho", "Uniformes e EPIs",
      "Sindicato", "RH Confidencial",
    ],
  },
  {
    chave: "operacao", nome: "Operação",
    subpastas: [
      "Cardápio", "Fichas Técnicas", "Cozinha", "Salão", "Compras",
      "Fornecedores e Garantias", "Orçamentos", "Contagem de Estoque",
      "Etiquetas de Identificação", "Manutenção", "Controle de Licenças",
      "Certificados", "Coleta de Lixo", "Eventos", "Projetos",
    ],
  },
  {
    chave: "marketing", nome: "Marketing",
    subpastas: ["Identidade Visual", "Fotos", "Papelaria", "Entrevistas", "Eventos", "Treinamentos"],
  },
  {
    chave: "planejamento", nome: "planejamento.app", semSufixo: true,
    subpastas: ["Fechamentos", "Prazos", "Recebimento", "Segurança Sanitária"],
  },
];

// Tributos/obrigações que viram subpasta dentro de cada mês do Contábil.
export const TRIBUTOS = [
  "Simples Nacional", "INSS", "FGTS", "ISS", "DIFAL ICMS", "ICMS",
  "Contribuição Patronal", "Contribuição Assistencial", "Sindicato", "TFE",
];

export const MESES_PT = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

// Nome de pasta mensal padrão: "2026-05 Maio".
export function nomeMes(ano: number, mes1a12: number): string {
  return `${ano}-${String(mes1a12).padStart(2, "0")} ${MESES_PT[mes1a12 - 1]}`;
}

// Nome esperado da pasta da área numa empresa.
export function nomeAreaEmpresa(area: AreaModelo, empresaNome: string): string {
  return area.semSufixo ? area.nome : `${area.nome} | ${empresaNome}`;
}

// ── Normalização pra comparar nomes (acento, caixa, espaços, separadores) ────
export function normNome(s: string): string {
  return (s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")  // tira acentos
    .toLowerCase()
    .replace(/[|/\\]/g, " ")                            // separadores viram espaço
    .replace(/\s+/g, " ")
    .trim();
}

// Uma pasta real "casa" com a área do modelo? (ignora sufixo de empresa e grafia)
export function areaDaPasta(nomePasta: string): AreaModelo | null {
  const n = normNome(nomePasta);
  for (const a of AREAS_MODELO) {
    const base = normNome(a.nome);
    if (n === base || n.startsWith(base + " ") || n === base.replace(/ /g, "")) return a;
  }
  // "planejamento.app" / "planejamento app"
  if (n.startsWith("planejamento")) return AREAS_MODELO.find((a) => a.chave === "planejamento") || null;
  return null;
}

// ── Casamento normalizado pra REUSAR pasta existente (nunca duplicar) ─────────
// O Drive real tem grafias históricas ("Administração | Quibebe" vs o modelo
// "Administrativo", "Pessoas | Puba Belém" com nome de empresa diferente do
// registro). O ensureCaminho casa por estes helpers em vez de nome exato.

// Base da área ignorando o sufixo "| Empresa" (pega só o 1º segmento).
export function baseAreaNorm(nomePasta: string): string {
  return normNome((nomePasta || "").split(/[|/]/)[0]);
}

// Grafias históricas que devem casar com a área do modelo (chave = base normalizada).
const AREA_ALIASES: Record<string, string[]> = {
  administrativo: ["administracao", "adm"],
};

// Um nome real de pasta casa com esta ÁREA do modelo? (ignora sufixo e grafia)
export function pastaCasaArea(nomePasta: string, area: AreaModelo): boolean {
  const n = baseAreaNorm(nomePasta);
  const base = normNome(area.nome);
  if (area.semSufixo) return n === base || n.startsWith("planejamento");
  if (n === base) return true;
  return (AREA_ALIASES[base] || []).includes(n);
}

// Um nome real casa com o CONTÊINER "Empregados" dentro de Pessoas?
// Cobre "Empregados" e "Empregados <Empresa>" (ex.: "Empregados Sororoca"),
// mas NÃO as folhas "Empregados Ativos"/"Empregados Demitidos".
export function pastaCasaContainerEmpregados(nomePasta: string): boolean {
  const n = normNome(nomePasta);
  if (n === "empregados ativos" || n === "empregados demitidos") return false;
  return n === "empregados" || n.startsWith("empregados ");
}

// ── Sugestão de destino por heurística (keyword → área/subpasta) ─────────────
// Primeiro match vence. A IA (LLM) pode refinar isto depois.
type Regra = { re: RegExp; area: string; sub: string };
const REGRAS: Regra[] = [
  { re: /(holerite|contrach|folha de pag|espelho.*ponto|recibo de pag)/, area: "Pessoas", sub: "Folha de Pagamento" },
  { re: /(ferias|férias|aviso previo|resc(i|í)s|homolog)/, area: "Pessoas", sub: "Processos de RH" },
  { re: /(aso|exame|laudo|pcmso|ppra|pgr|seguran(c|ç)a do trabalho)/, area: "Pessoas", sub: "Laudos de Segurança do Trabalho" },
  { re: /(escala)/, area: "Pessoas", sub: "Escalas" },
  { re: /(uniforme|epi|crach)/, area: "Pessoas", sub: "Uniformes e EPIs" },
  { re: /(curriculo|currículo|vaga|candidat)/, area: "Pessoas", sub: "Vagas" },

  { re: /(nota fiscal|danfe|\bnf-?e?\b|\bnfse?\b)/, area: "Financeiro", sub: "Notas Fiscais" },
  { re: /(cf-?e|cupom fiscal|sat)/, area: "Financeiro", sub: "Cf-es de entrada" },
  { re: /(boleto|conta a pagar|\bdda\b|fatura)/, area: "Financeiro", sub: "Contas a Pagar" },
  { re: /(extrato)/, area: "Financeiro", sub: "Extratos Bancários" },
  { re: /(fechamento.*caixa|caixa.*fechamento)/, area: "Financeiro", sub: "Fechamentos de Caixa" },
  { re: /(gorjeta)/, area: "Financeiro", sub: "Valores de Gorjetas" },

  { re: /(simples nacional|das\b|inss|fgts|\biss\b|difal|icms|gnre|dare|guia)/, area: "Contábil e Fiscal", sub: "" },

  { re: /(contrato)/, area: "Administrativo", sub: "Contratos" },
  { re: /(loca(c|ç)|alugu|iptu)/, area: "Administrativo", sub: "Locação" },
  { re: /(obra|reforma)/, area: "Administrativo", sub: "Obra" },
  { re: /(contrato social|cnpj|cartao cnpj|cart(a|ã)o cnpj|alvar|licen(c|ç)a de func|inscri(c|ç))/, area: "Administrativo", sub: "Documentos Empresariais" },
  { re: /(senha|login|acesso)/, area: "Administrativo", sub: "Senhas" },
  { re: /(investimento|aporte)/, area: "Administrativo", sub: "Comprovantes de Investimento" },

  { re: /(ficha t(e|é)cnica|receita)/, area: "Operação", sub: "Fichas Técnicas" },
  { re: /(card(a|á)pio|menu)/, area: "Operação", sub: "Cardápio" },
  { re: /(contagem|invent(a|á)rio|estoque)/, area: "Operação", sub: "Contagem de Estoque" },
  { re: /(fornecedor|garantia|or(c|ç)amento)/, area: "Operação", sub: "Fornecedores e Garantias" },
  { re: /(checklist|limpeza|vigil(a|â)ncia|sanit(a|á)ri)/, area: "Operação", sub: "Controle de Licenças" },

  { re: /(logo|identidade|marca)/, area: "Marketing", sub: "Identidade Visual" },
  { re: /(foto|imagem|\bjpg\b|\bpng\b)/, area: "Marketing", sub: "Fotos" },
];

export type Sugestao = { area: string; sub: string; confianca: "alta" | "media" | "baixa" };

// Sugere (área, subpasta) a partir do nome do arquivo. Sem match → Administrativo/
// "Outras Infos da Empresa" com baixa confiança (pede confirmação humana).
export function sugerirDestino(nomeArquivo: string): Sugestao {
  const n = normNome(nomeArquivo);
  for (const r of REGRAS) {
    if (r.re.test(n)) return { area: r.area, sub: r.sub, confianca: r.sub ? "alta" : "media" };
  }
  return { area: "Administrativo", sub: "Outras Infos da Empresa", confianca: "baixa" };
}

// Nome padronizado sugerido: "AAAA-MM-DD — nome-limpo.ext" quando acha data no
// nome; senão devolve o nome original com espaços normalizados.
export function nomePadronizado(nomeArquivo: string): string {
  const ext = (nomeArquivo.match(/\.[a-z0-9]{2,5}$/i) || [""])[0];
  const base = nomeArquivo.slice(0, nomeArquivo.length - ext.length).replace(/\s+/g, " ").trim();
  return base + ext;
}
