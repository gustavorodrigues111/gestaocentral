// Mapa das superfícies do portal novo → itens de menu. Reflete as decisões:
// fusões (Pessoas & DP com abas; Abastecimento; Sites+Páginas), cortes
// (Exceções, Mise, Biblioteca, Temperaturas) e gorjeta FORA do Operacional.
//
// kind:
//   "fichaPessoa" / "fichaEmpresa"  → telas NOVAS (cadastro único)
//   "empHome"                        → home do empregado (self-service)
//   "module"                         → monta a PÁGINA EXISTENTE (moduleId do ModuleRouter)
import type { LucideIcon } from "lucide-react";
import {
  Users, CalendarDays, Clock3, Coins, Wallet, Megaphone, Lightbulb,
  CalendarCheck2, ListChecks, Map as MapIcon, FileSpreadsheet, Boxes, Package,
  Utensils, BookOpen, FolderOpen, Store, ShoppingCart, Music4, ShieldCheck, Fish,
  Receipt, CreditCard, PiggyBank, Cog, Plug, Bot, FileCode2, Download, MonitorSmartphone,
  NotebookPen, KeyRound, Landmark, CalendarRange, ClipboardCheck, Home, Send, LayoutGrid,
  AtSign, MessageCircle,
} from "lucide-react";

export type Surface = "adm" | "op" | "emp" | "master";

export type NavItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  kind: "home" | "fichaPessoa" | "fichaEmpresa" | "empHome" | "operadores" | "modulosOp" | "module";
  moduleId?: string;   // quando kind === "module"
  grupo?: string;      // cabeçalho do grupo no menu
};

export const SURFACE_LABEL: Record<Surface, string> = {
  adm: "Administrativo", op: "Operacional", emp: "Empregado", master: "Master",
};

export const SURFACES: Record<Surface, NavItem[]> = {
  // ─────────────────────────── ADMINISTRATIVO ───────────────────────────
  adm: [
    { id: "inicio", label: "Início", icon: Home, kind: "home", grupo: "" },

    { id: "pessoas", label: "Pessoas", icon: Users, kind: "fichaPessoa", grupo: "Pessoas & DP" },
    { id: "escala", label: "Escala", icon: CalendarDays, kind: "module", moduleId: "escala", grupo: "Pessoas & DP" },
    { id: "ptrp", label: "Ponto", icon: Clock3, kind: "module", moduleId: "ptrp", grupo: "Pessoas & DP" },
    { id: "beneficios2", label: "Benefícios", icon: Wallet, kind: "module", moduleId: "beneficios2", grupo: "Pessoas & DP" },
    { id: "gorjetas", label: "Gorjetas", icon: Coins, kind: "module", moduleId: "gorjetas", grupo: "Pessoas & DP" },
    { id: "folhas", label: "Folhas", icon: FileSpreadsheet, kind: "module", moduleId: "folhas", grupo: "Pessoas & DP" },
    { id: "trilha", label: "Trilha", icon: NotebookPen, kind: "module", moduleId: "trilha", grupo: "Pessoas & DP" },
    { id: "comunicados", label: "Comunicados", icon: Megaphone, kind: "module", moduleId: "comunicados", grupo: "Pessoas & DP" },

    { id: "tarefas", label: "Tarefas e Prazos", icon: ListChecks, kind: "module", moduleId: "tarefas", grupo: "Gestão" },
    { id: "mapaProjetos", label: "Mapa de Projetos", icon: MapIcon, kind: "module", moduleId: "mapaProjetos", grupo: "Gestão" },
    { id: "reunioes", label: "Reuniões", icon: CalendarCheck2, kind: "module", moduleId: "reunioes", grupo: "Gestão" },
    { id: "ideias", label: "Ideias", icon: Lightbulb, kind: "module", moduleId: "ideias", grupo: "Gestão" },
    { id: "rotinas", label: "Rotinas", icon: CalendarRange, kind: "module", moduleId: "rotinas", grupo: "Gestão" },
    { id: "wikiProcessos", label: "Wiki de Processos", icon: BookOpen, kind: "module", moduleId: "wikiProcessos", grupo: "Gestão" },
    { id: "arquivos", label: "Arquivos", icon: FolderOpen, kind: "module", moduleId: "arquivos", grupo: "Gestão" },

    { id: "fechamentoFin", label: "Checklist DRE", icon: Landmark, kind: "module", moduleId: "fechamentoFin", grupo: "Financeiro" },
    { id: "fechamentoCaixa", label: "Fechamento de Caixa", icon: Receipt, kind: "module", moduleId: "fechamentoCaixa", grupo: "Financeiro" },
    { id: "faturas", label: "Faturas", icon: CreditCard, kind: "module", moduleId: "faturas", grupo: "Financeiro" },
    { id: "vendas", label: "Vendas", icon: ShoppingCart, kind: "module", moduleId: "vendas", grupo: "Financeiro" },
    { id: "investimentos", label: "Investimentos", icon: PiggyBank, kind: "module", moduleId: "investimentos", grupo: "Financeiro" },

    { id: "eventos", label: "Eventos", icon: CalendarCheck2, kind: "module", moduleId: "eventos", grupo: "Operação (gestão)" },
    { id: "reservas", label: "Reservas", icon: BookOpen, kind: "module", moduleId: "reservas", grupo: "Operação (gestão)" },
    { id: "redes", label: "Redes Sociais", icon: AtSign, kind: "module", moduleId: "redes", grupo: "Operação (gestão)" },
    { id: "fichas", label: "Fichas Técnicas", icon: Utensils, kind: "module", moduleId: "fichas", grupo: "Operação (gestão)" },
    { id: "abastecimento", label: "Abastecimento", icon: Boxes, kind: "module", moduleId: "abastecimento", grupo: "Operação (gestão)" },
    { id: "recebimento", label: "Recebimento", icon: Package, kind: "module", moduleId: "recebimento", grupo: "Operação (gestão)" },
    { id: "cardapio", label: "Cardápio", icon: Utensils, kind: "module", moduleId: "cardapio", grupo: "Operação (gestão)" },

    { id: "whatsapp", label: "WhatsApp", icon: MessageCircle, kind: "module", moduleId: "whatsapp", grupo: "Atendimento" },

    { id: "operadores", label: "Operadores", icon: KeyRound, kind: "operadores", grupo: "Ajustes" },
    { id: "modulosOp", label: "Módulos", icon: LayoutGrid, kind: "modulosOp", grupo: "Ajustes" },
    { id: "configuracoes", label: "Configurações", icon: Cog, kind: "module", moduleId: "configuracoes", grupo: "Ajustes" },
  ],

  // ─────────────────────────── OPERACIONAL (kiosk) ───────────────────────────
  op: [
    { id: "checklists", label: "Checklists", icon: ClipboardCheck, kind: "module", moduleId: "checklists", grupo: "Do dia" },
    { id: "abastecimento", label: "Abastecimento", icon: Boxes, kind: "module", moduleId: "abastecimento", grupo: "Do dia" },
    { id: "ocorrencias", label: "Ocorrências", icon: NotebookPen, kind: "module", moduleId: "ocorrencias", grupo: "Do dia" },
    { id: "estoqueValidade", label: "Validades", icon: ListChecks, kind: "module", moduleId: "estoqueValidade", grupo: "Do dia" },
    { id: "seguranca", label: "Sanitário", icon: ShieldCheck, kind: "module", moduleId: "seguranca", grupo: "Do dia" },
    { id: "reservas", label: "Reservas", icon: BookOpen, kind: "module", moduleId: "reservas", grupo: "Do dia" },

    { id: "whatsapp", label: "WhatsApp", icon: MessageCircle, kind: "module", moduleId: "whatsapp", grupo: "Atendimento" },

    { id: "comandas", label: "Comandas (PDV)", icon: Store, kind: "module", moduleId: "comandas", grupo: "Venda & recebimento" },
    { id: "encomendas", label: "Encomendas", icon: Package, kind: "module", moduleId: "encomendas", grupo: "Venda & recebimento" },
    { id: "recebimento", label: "Recebimento", icon: Package, kind: "module", moduleId: "recebimento", grupo: "Venda & recebimento" },
    { id: "fechamentoCaixa", label: "Fechar caixa", icon: Receipt, kind: "module", moduleId: "fechamentoCaixa", grupo: "Venda & recebimento" },
    { id: "producaoSisp", label: "Produção SISP", icon: Fish, kind: "module", moduleId: "producaoSisp", grupo: "Venda & recebimento" },
    { id: "musicaAmbiente", label: "Música", icon: Music4, kind: "module", moduleId: "musicaAmbiente", grupo: "Ambiente" },
  ],

  // ─────────────────────────── EMPREGADO (self-service) ───────────────────────────
  emp: [
    { id: "home", label: "Minha home", icon: Home, kind: "empHome", grupo: "Self-service" },
    { id: "escala", label: "Minha escala", icon: CalendarDays, kind: "module", moduleId: "escala", grupo: "Self-service" },
    { id: "gorjetas", label: "Minha gorjeta", icon: Coins, kind: "module", moduleId: "gorjetas", grupo: "Self-service" },
    { id: "beneficios2", label: "Meus benefícios", icon: Wallet, kind: "module", moduleId: "beneficios2", grupo: "Self-service" },
    { id: "comunicados", label: "Comunicados", icon: Megaphone, kind: "module", moduleId: "comunicados", grupo: "Self-service" },
    { id: "faleDp", label: "Fale com DP", icon: Send, kind: "empHome", grupo: "Self-service" },
  ],

  // ─────────────────────────── MASTER ───────────────────────────
  master: [
    { id: "conectores", label: "Conectores", icon: Plug, kind: "module", moduleId: "conectores", grupo: "Infra" },
    { id: "iaGovernanca", label: "Governança de IA", icon: Bot, kind: "module", moduleId: "iaGovernanca", grupo: "Infra" },
    { id: "agentes", label: "Copiloto (config)", icon: Bot, kind: "module", moduleId: "agentes", grupo: "Infra" },
    { id: "paginas", label: "Sites & Páginas", icon: FileCode2, kind: "module", moduleId: "paginas", grupo: "Infra" },
    { id: "appsDownload", label: "Download de Apps", icon: Download, kind: "module", moduleId: "appsDownload", grupo: "Infra" },
    { id: "painelEstacoes", label: "Estações do Painel", icon: MonitorSmartphone, kind: "module", moduleId: "painelEstacoes", grupo: "Infra" },
    { id: "ferramentasCredenciais", label: "Credenciais", icon: KeyRound, kind: "module", moduleId: "ferramentasCredenciais", grupo: "Infra" },
    { id: "arquitetura", label: "Caderno", icon: NotebookPen, kind: "module", moduleId: "arquitetura", grupo: "Infra" },
  ],
};
