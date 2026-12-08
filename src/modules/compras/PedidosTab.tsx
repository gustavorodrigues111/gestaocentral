import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, CalendarDays, Package, Banknote, Send, TriangleAlert, FolderOpen, FileText, Check, CheckCheck, X, Copy, Plus, Pencil, Trash2, Sparkles, Minus, Clock, Store, ChevronDown, ChevronRight, MoreHorizontal, Mail, Phone, ExternalLink, Users, MessageSquare, RefreshCw, Loader2, Radio, LayoutGrid, List, Hand, type LucideIcon } from "lucide-react";
import { collection, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { authHeader } from "../../core/firebase/idToken";
import { Button } from "../../core/ui/Button";
import { Input } from "../../core/ui/Input";
import { Modal } from "../../core/ui/Modal";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { semAcento } from "../../core/texto";
import {
  PEDIDO_STATUS_LABEL, PEDIDO_CONFIRMACAO_LABEL, UNIDADES_LABEL, UNIDADES_ABREV, UNIDADES_LISTA,
} from "../../core/types";
import type { Pedido, PedidoStatus, PedidoConfirmacaoEstado, PedidoItem, Insumo, RecebimentoNota, UnidadeMedida, Fornecedor } from "../../core/types";
import { normalizar } from "../contagens/sugestoesRecebimento";

type Props = {
  pedidos: Pedido[];
  podeConfig: boolean;
  insumos?: Insumo[];
  recebimentos?: RecebimentoNota[];
  fornecedores?: Fornecedor[];
  onNovoPedido?: () => void;
};

const STATUS_CLS: Record<PedidoStatus, string> = {
  rascunho:     "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
  aprovado:     "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  enviado:      "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300",
  recebido_ok:  "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  recebido_div: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  cancelado:    "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
};

const PEDIDO_STATUS_LUCIDE: Record<PedidoStatus, LucideIcon> = {
  rascunho:     FileText,
  aprovado:     Check,
  enviado:      Send,
  recebido_ok:  Package,
  recebido_div: TriangleAlert,
  cancelado:    X,
};

// Badge da CONFIRMAÇÃO do fornecedor (lida do grupo de WhatsApp pela IA).
const CONF_CLS: Record<PedidoConfirmacaoEstado, string> = {
  aguardando: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  confirmado: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  excecao:    "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  diferenca:  "bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300",
};
const CONF_LUCIDE: Record<PedidoConfirmacaoEstado, LucideIcon> = {
  aguardando: Clock,
  confirmado: CheckCheck,
  excecao:    TriangleAlert,
  diferenca:  MessageSquare,
};
const CONF_ESTADOS: PedidoConfirmacaoEstado[] = ["confirmado", "excecao", "diferenca", "aguardando"];

// Canal de pedido de um fornecedor (pra inferir quando não há tipo cadastrado).
const tipoPedidoDe = (f?: Fornecedor): string => f?.formaPedidoTipo || ((f?.whatsapp || "").trim() ? "whatsapp" : "outro");

// Pedido monitorável = vai/foi por um canal onde o NOSSO número do Evolution
// recebe as respostas e a IA acompanha: GRUPO (número está no grupo) OU conversa
// INDIVIDUAL pela linha de fornecedores (só se essa linha estiver configurada).
const ehMonitoravel = (f?: Fornecedor, linhaFornId = ""): boolean => {
  if (!f) return false;
  const t = tipoPedidoDe(f);
  if (t === "grupo") return !!(f.whatsappGrupoWaId && f.whatsappGrupoNumeroId);
  if (t === "whatsapp") return !!((f.whatsapp || "").trim() && linhaFornId);
  return false;
};

// Como um pedido será enviado automaticamente (se der). null = sem envio auto
// (app/e-mail/telefone, ou canal sem configuração) → cai no manual.
type CanalAuto =
  | { tipo: "grupo"; instancia: string; to: string; waId: string }
  | { tipo: "individual"; instancia: string; to: string };
function canalAuto(f: Fornecedor | undefined, linhaFornId: string): CanalAuto | null {
  if (!f) return null;
  const t = tipoPedidoDe(f);
  if (t === "grupo") {
    const grupoWa = f.whatsappGrupoWaId || "";
    const grupoJid = grupoWa.startsWith("g:") ? grupoWa.slice(2) + "@g.us" : grupoWa;
    if (f.envioAutoGrupo && grupoWa && f.whatsappGrupoNumeroId) return { tipo: "grupo", instancia: f.whatsappGrupoNumeroId, to: grupoJid, waId: grupoWa };
    return null;
  }
  if (t === "whatsapp") {
    const num = (f.whatsapp || "").replace(/\D/g, "");
    if (num && linhaFornId) return { tipo: "individual", instancia: linhaFornId, to: num };
    return null;
  }
  return null;
}

// Mensagem padrão do pedido (sem preço — o fornecedor cota com o preço dele).
function montarMsgPedido(p: Pedido): string {
  const linhas = [`*Pedido — ${p.fornecedorNomeSnapshot}*`, `Data: ${new Date(p.criadoEm).toLocaleDateString("pt-BR")}`, "",
    ...p.itens.map(it => `• ${it.insumoNomeSnapshot}: ${it.qtdPedida} ${undPed(it.unidadeSnapshot)}`.trimEnd())];
  if (p.observacaoGeral) linhas.push("", p.observacaoGeral);
  return linhas.join("\n");
}

// Envia UM pedido pela linha conectada (grupo ou individual) e grava status
// "enviado" + monitorWaId (pra IA acompanhar a resposta). Retorna o que houve.
// NÃO reenvia pedido já enviado (anti-duplicidade).
async function enviarPedidoAuto(p: Pedido, f: Fornecedor | undefined, linhaFornId: string, me: { id: string; nome: string }): Promise<{ ok: boolean; manual?: boolean; error?: string }> {
  if (p.status === "enviado") return { ok: true };            // já saiu
  const canal = canalAuto(f, linhaFornId);
  if (!canal) return { ok: false, manual: true };
  try {
    const r = await fetch("/api/evolution-enviar", {
      method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: JSON.stringify({ instancia: canal.instancia, to: canal.to, texto: montarMsgPedido(p), autorNome: me.nome, fornecedorId: p.fornecedorId }),
    });
    const j = await r.json().catch(() => ({})) as { error?: string; to?: string };
    if (!r.ok) return { ok: false, error: j?.error || "Falha ao enviar." };
    const monitorWaId = canal.tipo === "grupo" ? canal.waId : (j.to || canal.to).replace(/\D/g, "");
    const now = new Date().toISOString();
    await updateDoc(doc(db, "pedidos", p.id), sanitizeForFirestore({
      status: "enviado", atualizadoEm: now, monitorWaId, recebimentoPendenteVinculo: false,
      ...(p.enviadoEm ? {} : { enviadoEm: now, enviadoPor: me.id }),
    }));
    return { ok: true };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Erro ao enviar." }; }
}

// ── Kanban: colunas do ciclo do pedido ───────────────────────────────────────
// Os monitoráveis ANDAM sozinhos entre Enviado → Confirmado / Com ressalva (IA);
// o usuário arrasta pra mudar o ciclo (A enviar → Enviado → Recebido).
type ColKey = "a_enviar" | "enviado" | "confirmado" | "ressalva" | "a_vincular";
const KANBAN_COLS: { key: ColKey; label: string; icon: LucideIcon; accent: string }[] = [
  { key: "a_enviar",   label: "A enviar",    icon: FileText,      accent: "text-gray-600 dark:text-gray-300" },
  { key: "enviado",    label: "Enviado",     icon: Send,          accent: "text-indigo-600 dark:text-indigo-300" },
  { key: "confirmado", label: "Confirmado",  icon: CheckCheck,    accent: "text-emerald-600 dark:text-emerald-300" },
  { key: "ressalva",   label: "Com ressalva", icon: TriangleAlert, accent: "text-amber-600 dark:text-amber-300" },
  { key: "a_vincular", label: "A vincular",  icon: Hand,          accent: "text-sky-600 dark:text-sky-300" },
];
const ehRecebido = (p: Pedido) => p.status === "recebido_ok" || p.status === "recebido_div";
// "Já foi recebido" rápido e ainda sem NF → fica no board pra vincular depois.
const ehPendenteVinculo = (p: Pedido) => ehRecebido(p) && !!p.recebimentoPendenteVinculo && !p.recebimentoNotaId;
// Recebido "de verdade" (pela conferência/NF) → sai do board pra seção de recebidos.
const ehRecebidoCompleto = (p: Pedido) => ehRecebido(p) && !ehPendenteVinculo(p);

// Em qual coluna o pedido está hoje. Cancelado e recebido-completo ficam fora do board.
// Vale pra AUTO (a IA marca confirmacao.estado) e MANUAL (o usuário arrasta → grava
// confirmacao.estado à mão). Sem confirmação = "aguardando" = coluna Enviado.
function colunaDe(p: Pedido, _monit: boolean): ColKey | null {
  if (p.status === "rascunho" || p.status === "aprovado") return "a_enviar";
  if (ehRecebido(p)) return ehPendenteVinculo(p) ? "a_vincular" : null;
  if (p.status === "cancelado") return null;
  // enviado:
  const e = p.confirmacao?.estado || "aguardando";
  return e === "confirmado" ? "confirmado" : (e === "excecao" || e === "diferenca") ? "ressalva" : "enviado";
}

export function PedidosTab({ pedidos, podeConfig, insumos = [], recebimentos = [], fornecedores = [], onNovoPedido }: Props) {
  const { pessoa: me } = useAuth();
  const [filtroStatus, setFiltroStatus] = useState<"abertos" | "todos" | PedidoStatus>("abertos");
  const [search, setSearch] = useState("");
  const [recebendo, setRecebendo] = useState<Pedido | null>(null);
  const [view, setView] = useState<"kanban" | "lista">(() => {
    try { return localStorage.getItem("pedidosView") === "lista" ? "lista" : "kanban"; } catch { return "kanban"; }
  });
  useEffect(() => { try { localStorage.setItem("pedidosView", view); } catch { /* ignore */ } }, [view]);

  // rid do restaurante (derivado dos dados — PedidosTab não recebe rid direto).
  const rid = fornecedores[0]?.restaurantId || pedidos[0]?.restaurantId || "";
  // Linha do papel "Fornecedores" (WhatsApp › Configuração › Números por papel,
  // doc whatsappRoteios/{rid}.fornecedores): é por ela que os pedidos INDIVIDUAIS
  // são enviados e monitorados.
  const [linhaFornId, setLinhaFornId] = useState("");
  useEffect(() => {
    if (!rid) { setLinhaFornId(""); return; }
    return onSnapshot(doc(db, "whatsappRoteios", rid), (s) => {
      setLinhaFornId(s.exists() ? String((s.data() as Record<string, unknown>).fornecedores || "") : "");
    }, () => setLinhaFornId(""));
  }, [rid]);

  const filtered = useMemo(() => {
    return pedidos.filter(p => {
      if (filtroStatus === "abertos") {
        if (p.status === "recebido_ok" || p.status === "recebido_div" || p.status === "cancelado") return false;
      } else if (filtroStatus !== "todos" && p.status !== filtroStatus) return false;
      if (search.trim()) {
        const s = semAcento(search.trim());
        if (
          !semAcento(p.fornecedorNomeSnapshot).includes(s) &&
          !p.itens.some(it => semAcento(it.insumoNomeSnapshot).includes(s))
        ) return false;
      }
      return true;
    });
  }, [pedidos, filtroStatus, search]);

  // Canal: monitorável (grupo WhatsApp) × outros. A separação que o usuário pediu.
  const fornById = useMemo(() => new Map(fornecedores.map(f => [f.id, f])), [fornecedores]);
  const monitoraveis = useMemo(() => filtered.filter(p => ehMonitoravel(fornById.get(p.fornecedorId), linhaFornId)), [filtered, fornById, linhaFornId]);
  const outros = useMemo(() => filtered.filter(p => !ehMonitoravel(fornById.get(p.fornecedorId), linhaFornId)), [filtered, fornById, linhaFornId]);

  // "Verificar todos": re-checa de uma vez os pedidos de grupo enviados que ainda
  // não estão confirmados (aguardando / exceção / diferença) — chama a IA de cada.
  const [verificandoTodos, setVerificandoTodos] = useState(false);
  const [progConf, setProgConf] = useState({ feito: 0, total: 0 });
  const pendentesConf = useMemo(
    () => monitoraveis.filter(p => p.status === "enviado" && (p.confirmacao?.estado || "aguardando") !== "confirmado"),
    [monitoraveis],
  );
  async function verificarTodos() {
    if (!pendentesConf.length || verificandoTodos) return;
    setVerificandoTodos(true); setProgConf({ feito: 0, total: pendentesConf.length });
    for (let i = 0; i < pendentesConf.length; i++) {
      try {
        await fetch("/api/compras-confirmar", {
          method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) },
          body: JSON.stringify({ pedidoId: pendentesConf[i].id }),
        });
      } catch { /* segue pro próximo */ }
      setProgConf({ feito: i + 1, total: pendentesConf.length });
    }
    setVerificandoTodos(false);
  }

  // Dados do Kanban: todos (menos cancelado), filtrados só pela busca (as colunas
  // já representam o status). Mover = arrastar card → aplica a transição.
  const buscaCasa = (p: Pedido, s: string) => !s || semAcento(p.fornecedorNomeSnapshot).includes(s) || p.itens.some(it => semAcento(it.insumoNomeSnapshot).includes(s));
  // Board: tudo que ainda está no ciclo (fora cancelado e recebido-completo).
  const kanbanPedidos = useMemo(() => {
    const s = semAcento(search.trim());
    return pedidos.filter(p => p.status !== "cancelado" && !ehRecebidoCompleto(p) && buscaCasa(p, s));
  }, [pedidos, search]);
  // Seção "Pedidos recebidos" (abaixo do board): já conferidos/vinculados.
  const recebidosCompletos = useMemo(() => {
    const s = semAcento(search.trim());
    return pedidos.filter(p => ehRecebidoCompleto(p) && buscaCasa(p, s))
      .sort((a, b) => (b.recebidoEm || b.atualizadoEm || "").localeCompare(a.recebidoEm || a.atualizadoEm || ""));
  }, [pedidos, search]);

  async function moverPara(p: Pedido, col: ColKey) {
    if (!me) return;
    const monit = ehMonitoravel(fornById.get(p.fornecedorId), linhaFornId);
    if (colunaDe(p, monit) === col) return;
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { atualizadoEm: now };
    if (col === "a_vincular") {
      // Arrastar pra "A vincular" = "já foi recebido" rápido (confere/NF depois).
      patch.status = "recebido_ok";
      patch.recebimentoPendenteVinculo = true;
      if (!p.recebidoEm) { patch.recebidoEm = now; patch.recebidoPor = me.id; }
    } else if (col === "a_enviar") {
      patch.status = "aprovado";
      patch.recebimentoPendenteVinculo = false;
    } else {
      patch.status = "enviado";
      patch.recebimentoPendenteVinculo = false;
      if (!p.enviadoEm) { patch.enviadoEm = now; patch.enviadoPor = me.id; }
      const estado: PedidoConfirmacaoEstado = col === "confirmado" ? "confirmado"
        : col === "ressalva" ? (p.confirmacao?.estado === "diferenca" ? "diferenca" : "excecao")
        : "aguardando";
      patch.confirmacao = { ...(p.confirmacao || {}), estado, porIA: false, corrigidoPor: me.id, analisadoEm: now };
    }
    try { await updateDoc(doc(db, "pedidos", p.id), sanitizeForFirestore(patch)); }
    catch (e) { alert(e instanceof Error ? e.message : "Erro"); }
  }

  // ── Enviar TODOS os pedidos da coluna "A enviar" pela linha do sistema ───────
  // Dispara de uma vez os que dá pra automatizar (grupo c/ auto ligado + individual
  // pela linha de fornecedores). App/e-mail/telefone ficam de fora (envio manual).
  const [enviandoTodos, setEnviandoTodos] = useState(false);
  const [progEnvio, setProgEnvio] = useState({ feito: 0, total: 0 });
  const aEnviar = useMemo(
    () => kanbanPedidos.filter(p => colunaDe(p, false) === "a_enviar"),
    [kanbanPedidos],
  );
  const aEnviarAuto = useMemo(
    () => aEnviar.filter(p => !!canalAuto(fornById.get(p.fornecedorId), linhaFornId)),
    [aEnviar, fornById, linhaFornId],
  );
  async function enviarTodos() {
    if (!me || enviandoTodos || !aEnviarAuto.length) return;
    const manuais = aEnviar.length - aEnviarAuto.length;
    const nomes = [...new Set(aEnviarAuto.map(p => p.fornecedorNomeSnapshot))];
    const resumo = `Enviar ${aEnviarAuto.length} pedido(s) agora pela linha conectada?\n\nFornecedores: ${nomes.slice(0, 12).join(", ")}${nomes.length > 12 ? "…" : ""}`
      + (manuais > 0 ? `\n\n(${manuais} pedido(s) de app/e-mail/telefone NÃO entram — envie na mão.)` : "");
    if (!confirm(resumo)) return;
    setEnviandoTodos(true); setProgEnvio({ feito: 0, total: aEnviarAuto.length });
    const falhas: string[] = [];
    for (let i = 0; i < aEnviarAuto.length; i++) {
      const p = aEnviarAuto[i];
      const r = await enviarPedidoAuto(p, fornById.get(p.fornecedorId), linhaFornId, { id: me.id, nome: me.nome });
      if (!r.ok && !r.manual) falhas.push(`${p.fornecedorNomeSnapshot}: ${r.error || "falha"}`);
      setProgEnvio({ feito: i + 1, total: aEnviarAuto.length });
    }
    setEnviandoTodos(false);
    if (falhas.length) alert(`Alguns pedidos não saíram:\n\n${falhas.slice(0, 10).join("\n")}`);
  }

  const NovoPedidoCard = onNovoPedido ? (
    <button type="button" onClick={onNovoPedido}
      className="group w-full flex items-center gap-3 rounded-xl border-2 border-dashed border-indigo-300 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-900/10 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 hover:border-indigo-400 px-4 py-3.5 text-left transition-all">
      <span className="w-9 h-9 rounded-lg bg-indigo-600 text-white inline-flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform"><Plus size={20} /></span>
      <span className="min-w-0">
        <span className="block font-semibold text-indigo-700 dark:text-indigo-300">Novo pedido</span>
        <span className="block text-[12px] text-indigo-600/70 dark:text-indigo-400/70">A partir de uma contagem ou avulso (por fornecedor / categoria)</span>
      </span>
    </button>
  ) : null;

  return (
    <div className="space-y-3">
      <Input
        placeholder="🔍 Buscar por fornecedor ou item..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          {view === "lista" && (<>
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold">Status:</span>
        {(["abertos", "rascunho", "aprovado", "enviado", "recebido_ok", "recebido_div", "cancelado", "todos"] as const).map(f => (
          <button
            key={f}
            type="button"
            onClick={() => setFiltroStatus(f)}
            className={`px-3 py-1 rounded-full text-xs font-medium ${
              filtroStatus === f
                ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400 hover:bg-gray-200"
            }`}
          >
            {(() => {
              if (f === "abertos") return <span className="inline-flex items-center gap-1"><FolderOpen size={13} /> Abertos</span>;
              if (f === "todos") return "Todos";
              const Ic = PEDIDO_STATUS_LUCIDE[f];
              return <span className="inline-flex items-center gap-1"><Ic size={13} /> {PEDIDO_STATUS_LABEL[f]}</span>;
            })()}
          </button>
        ))}
          </>)}
        </div>
        <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-700 p-0.5 bg-gray-50 dark:bg-gray-800/50 shrink-0">
          {([["kanban", LayoutGrid, "Kanban"], ["lista", List, "Lista"]] as const).map(([v, Ic, lbl]) => (
            <button key={v} type="button" onClick={() => setView(v)}
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md ${view === v ? "bg-white dark:bg-gray-900 shadow-sm text-indigo-700 dark:text-indigo-300" : "text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"}`}>
              <Ic size={14} /> <span className="hidden sm:inline">{lbl}</span>
            </button>
          ))}
        </div>
      </div>

      {NovoPedidoCard}

      {view === "lista" ? (
      <div className="space-y-2">
        {/* Monitoráveis — grupo de WhatsApp (a IA acompanha a resposta do fornecedor) */}
        {monitoraveis.length > 0 && (
          <div className="pt-1">
            <div className="flex items-center justify-between gap-2 px-1 pb-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 min-w-0">
                <Radio size={13} className="shrink-0" /> <span className="truncate">Monitoráveis — grupo de WhatsApp</span>
                <span className="font-normal normal-case text-gray-400 hidden md:inline">· a IA acompanha a resposta do fornecedor</span>
              </div>
              {podeConfig && pendentesConf.length > 0 && (
                <button type="button" onClick={() => void verificarTodos()} disabled={verificandoTodos}
                  className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-full border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 disabled:opacity-60">
                  {verificandoTodos
                    ? <><Loader2 size={12} className="animate-spin" /> Verificando {progConf.feito}/{progConf.total}…</>
                    : <><RefreshCw size={12} /> Verificar todos ({pendentesConf.length})</>}
                </button>
              )}
            </div>
            <div className="space-y-2">
              {monitoraveis.map(p => (
                <PedidoCard key={p.id} pedido={p} podeConfig={podeConfig} insumos={insumos}
                  fornecedor={fornById.get(p.fornecedorId)} monitoravel linhaFornId={linhaFornId} onVincularReceb={() => setRecebendo(p)} />
              ))}
            </div>
          </div>
        )}

        {/* Outros canais — zap direto / telefone / app (sem acompanhamento automático) */}
        {outros.length > 0 && (
          <div className="pt-1">
            {monitoraveis.length > 0 && (
              <div className="flex items-center gap-1.5 px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                <Store size={13} /> Outros canais
                <span className="font-normal normal-case text-gray-400">· sem acompanhamento automático</span>
              </div>
            )}
            <div className="space-y-2">
              {outros.map(p => (
                <PedidoCard key={p.id} pedido={p} podeConfig={podeConfig} insumos={insumos}
                  fornecedor={fornById.get(p.fornecedorId)} monitoravel={false} linhaFornId={linhaFornId} onVincularReceb={() => setRecebendo(p)} />
              ))}
            </div>
          </div>
        )}

        {filtered.length === 0 && (
          <div className="text-center py-6 text-sm text-gray-400">
            {search || filtroStatus !== "abertos" ? "Nenhum pedido encontrado nesse filtro." : "Nenhum pedido aberto ainda — clique em Novo pedido acima."}
          </div>
        )}
      </div>
      ) : (
        <div className="space-y-2">
          {podeConfig && pendentesConf.length > 0 && (
            <div className="flex justify-end">
              <button type="button" onClick={() => void verificarTodos()} disabled={verificandoTodos}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold rounded-full border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 disabled:opacity-60">
                {verificandoTodos
                  ? <><Loader2 size={12} className="animate-spin" /> Verificando {progConf.feito}/{progConf.total}…</>
                  : <><RefreshCw size={12} /> Verificar todos ({pendentesConf.length})</>}
              </button>
            </div>
          )}
          <PedidosKanban
            pedidos={kanbanPedidos}
            fornById={fornById}
            podeConfig={podeConfig}
            insumos={insumos}
            linhaFornId={linhaFornId}
            onReceber={(p) => setRecebendo(p)}
            onMover={moverPara}
            enviarTodosN={aEnviarAuto.length}
            enviandoTodos={enviandoTodos}
            progEnvio={progEnvio}
            onEnviarTodos={() => void enviarTodos()}
          />
          <RecebidosSection
            pedidos={recebidosCompletos}
            fornById={fornById}
            podeConfig={podeConfig}
            insumos={insumos}
            linhaFornId={linhaFornId}
            onVincular={(p) => setRecebendo(p)}
          />
        </div>
      )}

      {recebendo && (
        <ReceberModal
          pedido={recebendo}
          insumos={insumos}
          recebimentos={recebimentos}
          onClose={() => setRecebendo(null)}
        />
      )}
    </div>
  );
}

// ── PedidosKanban — board único (colunas = ciclo do pedido) ──────────────────
// Card traz tag Auto (monitorado) / Manual. Auto anda sozinho entre Enviado →
// Confirmado / Com ressalva (IA); arrastar o card aplica a transição do ciclo.
function PedidosKanban({ pedidos, fornById, podeConfig, insumos, linhaFornId, onReceber, onMover, enviarTodosN, enviandoTodos, progEnvio, onEnviarTodos }: {
  pedidos: Pedido[];
  fornById: Map<string, Fornecedor>;
  podeConfig: boolean;
  insumos: Insumo[];
  linhaFornId: string;
  onReceber: (p: Pedido) => void;
  onMover: (p: Pedido, col: ColKey) => void;
  enviarTodosN: number;
  enviandoTodos: boolean;
  progEnvio: { feito: number; total: number };
  onEnviarTodos: () => void;
}) {
  const [overCol, setOverCol] = useState<ColKey | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);

  const porColuna = useMemo(() => {
    const m: Record<ColKey, Pedido[]> = { a_enviar: [], enviado: [], confirmado: [], ressalva: [], a_vincular: [] };
    for (const p of pedidos) { const c = colunaDe(p, ehMonitoravel(fornById.get(p.fornecedorId), linhaFornId)); if (c) m[c].push(p); }
    const recente = (a: Pedido, b: Pedido) => (b.enviadoEm || b.criadoEm || "").localeCompare(a.enviadoEm || a.criadoEm || "");
    for (const k of Object.keys(m) as ColKey[]) m[k].sort(recente);
    return m;
  }, [pedidos, fornById, linhaFornId]);

  function handleDrop(e: React.DragEvent, col: ColKey) {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragId || "";
    setOverCol(null); setDragId(null);
    const p = pedidos.find(x => x.id === id);
    if (p) void onMover(p, col);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-x-4 gap-y-1 flex-wrap px-1 text-[11px] text-gray-500 dark:text-gray-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"><Radio size={10} /> Auto</span>
          IA acompanha a resposta no grupo
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"><Hand size={10} /> Manual</span>
          você atualiza
        </span>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-2">
      {KANBAN_COLS.map(c => {
        const Ic = c.icon;
        const lista = porColuna[c.key];
        return (
          <div key={c.key}
            onDragOver={e => { e.preventDefault(); if (overCol !== c.key) setOverCol(c.key); }}
            onDragLeave={() => setOverCol(o => (o === c.key ? null : o))}
            onDrop={e => handleDrop(e, c.key)}
            className={`flex-1 min-w-[160px] rounded-xl border p-1.5 transition-colors ${overCol === c.key ? "border-indigo-400 dark:border-indigo-600 bg-indigo-50/60 dark:bg-indigo-900/15" : "border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/30"}`}>
            <div className={`flex items-center justify-between gap-2 px-1 pb-2 text-[11px] font-bold uppercase tracking-wide ${c.accent}`}>
              <span className="inline-flex items-center gap-1.5"><Ic size={13} /> {c.label}</span>
              <span className="text-gray-400 font-semibold tabular-nums">{lista.length}</span>
            </div>
            {c.key === "a_enviar" && podeConfig && enviarTodosN > 0 && (
              <button type="button" onClick={onEnviarTodos} disabled={enviandoTodos}
                className="w-full mb-2 inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 px-2 py-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 disabled:opacity-60">
                {enviandoTodos
                  ? <><Loader2 size={12} className="animate-spin" /> Enviando {progEnvio.feito}/{progEnvio.total}…</>
                  : <><Send size={12} /> Enviar todos ({enviarTodosN})</>}
              </button>
            )}
            <div className="space-y-2 min-h-[48px]">
              {lista.map(p => {
                const monit = ehMonitoravel(fornById.get(p.fornecedorId), linhaFornId);
                return (
                  <div key={p.id} draggable={podeConfig}
                    onDragStart={e => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", p.id); setDragId(p.id); }}
                    onDragEnd={() => { setDragId(null); setOverCol(null); }}
                    className={`${podeConfig ? "cursor-grab active:cursor-grabbing" : ""} ${dragId === p.id ? "opacity-40" : ""}`}>
                    <PedidoKanbanCard pedido={p} fornecedor={fornById.get(p.fornecedorId)} monitoravel={monit}
                      podeConfig={podeConfig} insumos={insumos} linhaFornId={linhaFornId} onReceber={() => onReceber(p)} />
                  </div>
                );
              })}
              {lista.length === 0 && <div className="text-center text-[11px] text-gray-400 py-3 select-none">—</div>}
            </div>
          </div>
        );
      })}
      </div>
    </div>
  );
}

// ── ConversaPedido — thread de WhatsApp do pedido (ao vivo, desde o envio) ────
// Mostra a MESMA conversa que a IA lê pra classificar (grupo "g:<id>" ou número
// individual em dígitos = pedido.monitorWaId, com fallback no grupo do fornecedor).
// Assina whatsappMensagens por waId (equality → sem índice composto) e filtra as
// mensagens posteriores ao envio.
type ConvMsg = { id: string; direcao?: string; texto?: string; timestamp?: string; autorNome?: string; nome?: string; tipo?: string; apagada?: boolean; viaAutomacao?: boolean; midia?: unknown };

function fmtHoraConversa(ts?: string): string {
  if (!ts) return "";
  const d = new Date(ts); if (isNaN(d.getTime())) return "";
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? hora : `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hora}`;
}
function rotuloMidia(tipo?: string): string {
  const t = (tipo || "").toLowerCase();
  if (t.includes("image")) return "imagem";
  if (t.includes("audio") || t.includes("ptt")) return "áudio";
  if (t.includes("video")) return "vídeo";
  if (t.includes("document")) return "documento";
  if (t.includes("sticker")) return "figurinha";
  if (t.includes("location")) return "localização";
  return "anexo";
}

function ConversaPedido({ waId, desde }: { waId: string; desde?: string | null }) {
  const [msgs, setMsgs] = useState<ConvMsg[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);
  const fimRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!waId) { setMsgs([]); setCarregando(false); return; }
    setCarregando(true); setErro(false);
    const q = query(collection(db, "whatsappMensagens"), where("waId", "==", waId));
    return onSnapshot(q, (s) => {
      setMsgs(s.docs.map(d => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as ConvMsg));
      setCarregando(false);
    }, () => { setErro(true); setCarregando(false); });
  }, [waId]);

  const apos = useMemo(() => {
    const base = desde || "";
    return msgs
      .filter(m => !base || (m.timestamp || "") > base)
      .filter(m => (m.texto || "").trim() || m.apagada || (m.tipo && m.tipo !== "text"))
      .sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""));
  }, [msgs, desde]);

  useEffect(() => { fimRef.current?.scrollIntoView({ block: "nearest" }); }, [apos.length]);

  if (!waId) return (
    <div className="rounded-lg border border-dashed border-gray-200 dark:border-gray-800 px-3 py-2.5 text-[12px] text-gray-400">
      Sem conversa monitorável — este pedido não foi enviado por um grupo/linha conectada ao sistema.
    </div>
  );

  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-800 overflow-hidden">
      <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-50 dark:bg-gray-800/50 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        <MessageSquare size={12} className="shrink-0" /> Conversa no WhatsApp
        <span className="font-normal normal-case text-gray-400">· desde o envio do pedido</span>
      </div>
      <div className="max-h-[38vh] overflow-auto px-2.5 py-2 space-y-1.5">
        {carregando && <div className="text-center text-[12px] text-gray-400 py-3 inline-flex items-center gap-1.5 w-full justify-center"><Loader2 size={12} className="animate-spin" /> Carregando conversa…</div>}
        {erro && <div className="text-center text-[12px] text-rose-500 py-3">Não deu pra carregar a conversa agora.</div>}
        {!carregando && !erro && apos.length === 0 && <div className="text-center text-[12px] text-gray-400 py-3">Nenhuma mensagem desde o envio ainda.</div>}
        {apos.map(m => {
          const meu = m.direcao === "out";
          const quem = meu ? (m.viaAutomacao ? "Automático" : (m.autorNome || "nós")) : (m.autorNome || m.nome || "fornecedor");
          const semTexto = !(m.texto || "").trim();
          return (
            <div key={m.id} className={`flex ${meu ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[82%] rounded-2xl px-3 py-1.5 text-[13px] shadow-sm ${meu ? "bg-indigo-600 text-white rounded-br-sm" : "bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-100 rounded-bl-sm"}`}>
                {!meu && <div className="text-[10px] font-semibold opacity-70 mb-0.5">{quem}</div>}
                <div className="whitespace-pre-wrap break-words">
                  {m.apagada ? <span className="italic opacity-60">🚫 mensagem apagada</span>
                    : (m.tipo && m.tipo !== "text" && semTexto) ? <span className="italic opacity-70">📎 {rotuloMidia(m.tipo)}</span>
                    : m.texto}
                </div>
                <div className={`text-[10px] mt-0.5 text-right ${meu ? "text-indigo-200" : "text-gray-400"}`}>{fmtHoraConversa(m.timestamp)}</div>
              </div>
            </div>
          );
        })}
        <div ref={fimRef} />
      </div>
    </div>
  );
}

// ── AcoesExcecao — o que fazer quando o fornecedor abriu exceção/diferença ────
// Mostra a EDIÇÃO que a IA propôs (se houver) com "Aceitar edição" de 1 clique,
// + atalhos: remover os itens em falta e confirmar, confirmar assim mesmo, ou
// ajustar no editor. Só aparece em excecao/diferenca e pra quem pode configurar.
function AcoesExcecao({ pedido, podeConfig, onEditar }: { pedido: Pedido; podeConfig: boolean; onEditar: () => void }) {
  const { pessoa: me } = useAuth();
  const [busy, setBusy] = useState(false);
  const conf = pedido.confirmacao;
  const estado = conf?.estado || "aguardando";
  if (!podeConfig || (estado !== "excecao" && estado !== "diferenca")) return null;

  const edicao = conf?.edicao;
  const sugestao = edicao?.temSugestao ? edicao.itens : [];
  const jaAplicada = !!edicao?.aplicadaEm;
  const afetados = conf?.itensAfetados || [];
  const itemPorNome = (nome: string) => pedido.itens.find(it => normalizar(it.insumoNomeSnapshot) === normalizar(nome));
  const undAbrev = (u: UnidadeMedida) => UNIDADES_ABREV[u] || u;

  async function gravar(patch: Record<string, unknown>) {
    if (!me || busy) return; setBusy(true);
    try { await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore({ ...patch, atualizadoEm: new Date().toISOString() })); }
    catch (e) { alert(e instanceof Error ? e.message : "Erro"); } finally { setBusy(false); }
  }
  function confPatch(estadoNovo: PedidoConfirmacaoEstado, extraEdicao?: Record<string, unknown>) {
    const now = new Date().toISOString();
    return { confirmacao: { ...(conf || {}), estado: estadoNovo, porIA: false, corrigidoPor: me?.id || null, analisadoEm: now, ...(extraEdicao ? { edicao: { ...(edicao || { temSugestao: false, itens: [] }), ...extraEdicao } } : {}) } };
  }

  // Aplica a edição sugerida: remove os "remover", ajusta qtd/unidade dos "ajustar"
  // (substituir fica de fora — resolve no editor) e confirma.
  async function aceitarEdicao() {
    if (!me || !sugestao.length) return;
    const now = new Date().toISOString();
    const remover = new Set<string>();
    const ajustes = new Map<string, { qtd: number; un?: UnidadeMedida }>();
    for (const s of sugestao) {
      const it = itemPorNome(s.insumoNome); if (!it) continue;
      if (s.acao === "remover") remover.add(it.insumoId);
      else if (s.acao === "ajustar" && typeof s.novaQtd === "number" && s.novaQtd > 0) {
        const un = s.novaUnidade && (UNIDADES_LISTA as readonly string[]).includes(s.novaUnidade) ? s.novaUnidade as UnidadeMedida : undefined;
        ajustes.set(it.insumoId, { qtd: s.novaQtd, un });
      }
    }
    if (!remover.size && !ajustes.size) { alert("Essa sugestão não tem ajuste automático (ex.: só substituição). Use \"Ajustar no editor\"."); return; }
    const novos = pedido.itens
      .filter(it => !remover.has(it.insumoId))
      .map(it => { const a = ajustes.get(it.insumoId); return a ? { ...it, qtdPedida: a.qtd, unidadeSnapshot: a.un || it.unidadeSnapshot } : it; });
    await gravar({ itens: novos, ...confPatch("confirmado", { aplicadaEm: now, aplicadaPor: me.id }) });
  }

  async function removerEmFaltaEConfirmar() {
    if (!me || !afetados.length) return;
    const rem = new Set(afetados.map(n => normalizar(n)));
    const novos = pedido.itens.filter(it => !rem.has(normalizar(it.insumoNomeSnapshot)));
    if (!novos.length) { alert("Isso removeria todos os itens — cancele o pedido em vez de confirmar vazio."); return; }
    if (!confirm(`Remover ${pedido.itens.length - novos.length} item(ns) em falta e confirmar o resto?`)) return;
    await gravar({ itens: novos, ...confPatch("confirmado") });
  }

  async function confirmarAssim() {
    if (!confirm("Confirmar o pedido como está (sem alterar os itens)?")) return;
    await gravar(confPatch("confirmado"));
  }

  const Icone = estado === "excecao" ? TriangleAlert : MessageSquare;
  return (
    <div className={`rounded-lg border p-2.5 space-y-2.5 ${estado === "excecao" ? "border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-900/10" : "border-violet-200 dark:border-violet-900/50 bg-violet-50/50 dark:bg-violet-900/10"}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        <Icone size={13} className="shrink-0" /> {estado === "excecao" ? "Resolver exceção" : "Tratar diferença"}
      </div>

      {sugestao.length > 0 && (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-2 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300"><Sparkles size={12} /> Edição sugerida pela IA</div>
          <ul className="space-y-1">
            {sugestao.map((s, i) => {
              const it = itemPorNome(s.insumoNome);
              return (
                <li key={i} className="flex items-start gap-1.5 text-[12px] text-gray-700 dark:text-gray-200">
                  {s.acao === "remover" ? <Trash2 size={13} className="shrink-0 mt-0.5 text-rose-500" />
                    : s.acao === "substituir" ? <RefreshCw size={13} className="shrink-0 mt-0.5 text-violet-500" />
                    : <Pencil size={13} className="shrink-0 mt-0.5 text-amber-600" />}
                  <span>
                    <strong>{s.insumoNome}</strong>{" "}
                    {s.acao === "remover" ? <span className="text-rose-600 dark:text-rose-400">remover</span>
                      : s.acao === "substituir" ? <>→ <span className="text-violet-600 dark:text-violet-400">{s.substituto || "substituir"}</span></>
                      : <>→ <span className="text-amber-700 dark:text-amber-400 font-medium">{s.novaQtd} {s.novaUnidade || (it ? undAbrev(it.unidadeSnapshot) : "")}</span>{it ? <span className="text-gray-400"> (era {it.qtdPedida} {undAbrev(it.unidadeSnapshot)})</span> : null}</>}
                    {s.nota ? <span className="block text-[11px] text-gray-400 italic">{s.nota}</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
          {sugestao.some(s => s.acao === "substituir") && (
            <div className="text-[11px] text-gray-400 italic">Substituições não entram no 1 clique — ajuste no editor.</div>
          )}
          {jaAplicada ? (
            <div className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400"><CheckCheck size={13} /> Edição aplicada</div>
          ) : (
            <div className="flex flex-wrap gap-2 pt-0.5">
              <Button onClick={() => void aceitarEdicao()} disabled={busy}><span className="inline-flex items-center gap-1.5"><Check size={14} /> Aceitar edição</span></Button>
              <Button variant="secondary" onClick={onEditar} disabled={busy}><span className="inline-flex items-center gap-1.5"><Pencil size={14} /> Ajustar no editor</span></Button>
            </div>
          )}
        </div>
      )}

      {!jaAplicada && (
        <div className="flex flex-wrap gap-2">
          {estado === "excecao" && afetados.length > 0 && (
            <Button variant="secondary" onClick={() => void removerEmFaltaEConfirmar()} disabled={busy}><span className="inline-flex items-center gap-1.5"><Trash2 size={14} /> Remover em falta e confirmar</span></Button>
          )}
          {sugestao.length === 0 && (
            <Button variant="secondary" onClick={onEditar} disabled={busy}><span className="inline-flex items-center gap-1.5"><Pencil size={14} /> Ajustar no editor</span></Button>
          )}
          <Button variant="secondary" onClick={() => void confirmarAssim()} disabled={busy}><span className="inline-flex items-center gap-1.5"><CheckCheck size={14} /> Confirmar assim mesmo</span></Button>
        </div>
      )}
    </div>
  );
}

// ── PedidoDetalheModal — detalhe do pedido (abre ao clicar no card) ──────────
function PedidoDetalheModal({ pedido, monitoravel, podeConfig, confBusy, convWaId, onEnviar, onEditar, onReceber, onVerificar, onMarcar, onClose }: {
  pedido: Pedido; monitoravel: boolean; podeConfig: boolean; confBusy: boolean; convWaId: string;
  onEnviar: () => void; onEditar: () => void; onReceber: () => void; onVerificar: () => void; onMarcar: (e: PedidoConfirmacaoEstado) => void; onClose: () => void;
}) {
  const conf = pedido.confirmacao;
  const estadoConf: PedidoConfirmacaoEstado = conf?.estado || "aguardando";
  const mostraConf = monitoravel && pedido.status === "enviado";
  const StatusIcon = PEDIDO_STATUS_LUCIDE[pedido.status];
  const naoEnviado = pedido.status === "rascunho" || pedido.status === "aprovado";
  const total = pedido.totalEstimado;
  const fmt = (s?: string | null) => s ? new Date(s).toLocaleDateString("pt-BR") : "—";
  return (
    <Modal title={<span className="inline-flex items-center gap-2 min-w-0"><Building2 size={18} className="shrink-0" /> <span className="truncate">{pedido.fornecedorNomeSnapshot}</span></span>} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${STATUS_CLS[pedido.status]}`}><StatusIcon size={11} /> {PEDIDO_STATUS_LABEL[pedido.status]}</span>
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${monitoravel ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"}`}>{monitoravel ? <><Radio size={10} /> Auto</> : <><Hand size={10} /> Manual</>}</span>
          {mostraConf && <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${CONF_CLS[estadoConf]}`}>{(() => { const I = CONF_LUCIDE[estadoConf]; return <I size={11} />; })()} {PEDIDO_CONFIRMACAO_LABEL[estadoConf]}</span>}
        </div>

        {mostraConf && conf?.resumo && (
          <div className={`text-[12px] rounded-lg px-2.5 py-1.5 ${CONF_CLS[estadoConf]}`}>
            {conf.resumo}
            {conf.itensAfetados && conf.itensAfetados.length > 0 && <div className="mt-0.5 font-medium">Itens: {conf.itensAfetados.join(", ")}</div>}
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-gray-600 dark:text-gray-300">
          <span>Criado em <strong>{fmt(pedido.criadoEm)}</strong></span>
          {pedido.enviadoEm && <span>Enviado em <strong>{fmt(pedido.enviadoEm)}</strong></span>}
          {pedido.recebidoEm && <span>Recebido em <strong>{fmt(pedido.recebidoEm)}</strong></span>}
          {total != null && total > 0 && <span>Total estimado <strong>R$ {total.toFixed(2)}</strong></span>}
        </div>

        <div className="rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 max-h-[42vh] overflow-auto">
          <div className="grid grid-cols-12 gap-2 px-3 py-1.5 bg-gray-50 dark:bg-gray-800/50 text-[10px] uppercase tracking-wider text-gray-500 font-semibold">
            <div className="col-span-7">Item</div>
            <div className="col-span-2 text-right">Pedido</div>
            <div className="col-span-3 text-right">Recebido</div>
          </div>
          {pedido.itens.map(it => (
            <div key={it.insumoId} className="grid grid-cols-12 gap-2 px-3 py-1.5 text-[13px] items-center">
              <div className="col-span-7 truncate text-gray-800 dark:text-gray-200">{it.insumoNomeSnapshot}</div>
              <div className="col-span-2 text-right tabular-nums text-gray-600 dark:text-gray-400">{it.qtdPedida} {undPed(it.unidadeSnapshot)}</div>
              <div className="col-span-3 text-right tabular-nums text-[12px]">
                {it.qtdRecebida != null
                  ? <span className={it.qtdRecebida !== it.qtdPedida ? "text-amber-600 dark:text-amber-400 font-medium" : "text-emerald-600 dark:text-emerald-400"}>{it.qtdRecebida}{it.qtdRecebida !== it.qtdPedida ? ` (${it.qtdRecebida > it.qtdPedida ? "+" : ""}${+(it.qtdRecebida - it.qtdPedida).toFixed(3)})` : " ✓"}</span>
                  : <span className="text-gray-400">—</span>}
              </div>
            </div>
          ))}
        </div>

        {pedido.observacaoGeral && <div className="text-[12px] text-gray-600 dark:text-gray-300 italic">{pedido.observacaoGeral}</div>}
        {pedido.observacaoRecebimento && <div className="text-[12px] text-amber-700 dark:text-amber-400 italic inline-flex items-center gap-1"><Package size={12} className="shrink-0" /> {pedido.observacaoRecebimento}</div>}

        {mostraConf && <AcoesExcecao pedido={pedido} podeConfig={podeConfig} onEditar={onEditar} />}

        <ConversaPedido waId={convWaId} desde={pedido.enviadoEm} />

        {mostraConf && podeConfig && (
          <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-2.5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] uppercase tracking-wide text-gray-400 font-semibold">Confirmação do fornecedor</span>
              <button type="button" disabled={confBusy} onClick={onVerificar} className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 hover:underline disabled:opacity-60"><RefreshCw size={12} className={confBusy ? "animate-spin" : ""} /> Verificar agora</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CONF_ESTADOS.map(es => { const I = CONF_LUCIDE[es]; const on = es === estadoConf; return (
                <button key={es} type="button" disabled={confBusy} onClick={() => onMarcar(es)} className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg border ${on ? CONF_CLS[es] + " border-transparent" : "border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"}`}><I size={12} /> {PEDIDO_CONFIRMACAO_LABEL[es]}</button>
              ); })}
            </div>
          </div>
        )}

        {podeConfig && (
          <div className="flex flex-wrap gap-2 pt-1 border-t border-gray-100 dark:border-gray-800">
            {naoEnviado && <Button onClick={onEnviar}><span className="inline-flex items-center gap-1.5"><Send size={14} /> Enviar pedido</span></Button>}
            {naoEnviado && <Button variant="secondary" onClick={onEditar}><span className="inline-flex items-center gap-1.5"><Pencil size={14} /> Editar</span></Button>}
            {pedido.status === "enviado" && <Button onClick={onReceber}><span className="inline-flex items-center gap-1.5"><Package size={14} /> Receber</span></Button>}
            {pedido.status === "enviado" && <Button variant="secondary" onClick={onEnviar}><span className="inline-flex items-center gap-1.5"><Send size={14} /> Reenviar</span></Button>}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ── PedidoKanbanCard — card COMPACTO do board (não é o card da lista) ─────────
function PedidoKanbanCard({ pedido, fornecedor, monitoravel, podeConfig, insumos, linhaFornId = "", onReceber }: {
  pedido: Pedido; fornecedor?: Fornecedor; monitoravel: boolean; podeConfig: boolean; insumos: Insumo[]; linhaFornId?: string; onReceber: () => void;
}) {
  const { pessoa: me } = useAuth();
  const [busy, setBusy] = useState(false);
  const [confBusy, setConfBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confMenuOpen, setConfMenuOpen] = useState(false);
  const [enviarOpen, setEnviarOpen] = useState(false);
  const [editarOpen, setEditarOpen] = useState(false);
  const [detalheOpen, setDetalheOpen] = useState(false);
  const [remarcarOpen, setRemarcarOpen] = useState(false);

  const conf = pedido.confirmacao;
  const estadoConf: PedidoConfirmacaoEstado = conf?.estado || "aguardando";
  const mostraConf = monitoravel && pedido.status === "enviado";
  const naoEnviado = pedido.status === "rascunho" || pedido.status === "aprovado";
  const recebido = pedido.status === "recebido_ok" || pedido.status === "recebido_div";
  const pendenteVinculo = ehPendenteVinculo(pedido);
  const comRessalva = pedido.status === "enviado" && (estadoConf === "excecao" || estadoConf === "diferenca");
  const ConfIcon = CONF_LUCIDE[estadoConf];
  const StatusIcon = PEDIDO_STATUS_LUCIDE[pedido.status];

  // "Já foi recebido" rápido: marca recebido mas fica em "A vincular" (confere/NF depois).
  async function jaFoiRecebido() {
    if (!me) return;
    await setStatus("recebido_ok", { recebimentoPendenteVinculo: true, recebidoEm: pedido.recebidoEm || new Date().toISOString(), recebidoPor: pedido.recebidoPor || me.id });
  }
  // Desfaz o "já foi recebido" (volta pro ciclo). Usado na coluna A vincular.
  async function desfazerRecebido() {
    await setStatus("enviado", { recebimentoPendenteVinculo: false });
  }

  // Faixa lateral de cor pela situação (ecoa o sombreamento da lista).
  const accent = recebido ? "border-l-emerald-500"
    : pedido.status === "cancelado" ? "border-l-rose-400"
    : pedido.status === "enviado"
      ? (!monitoravel ? "border-l-indigo-400"
        : estadoConf === "confirmado" ? "border-l-emerald-500"
        : estadoConf === "excecao" ? "border-l-red-500"
        : estadoConf === "diferenca" ? "border-l-amber-500"
        : "border-l-indigo-300")
      : "border-l-gray-300 dark:border-l-gray-700";

  async function setStatus(status: PedidoStatus, extra?: Partial<Pedido>) {
    if (!me) return; setBusy(true);
    try {
      const now = new Date().toISOString();
      const patch: Partial<Pedido> = { status, atualizadoEm: now, ...extra };
      if (status === "enviado" && !pedido.enviadoEm) { patch.enviadoEm = now; patch.enviadoPor = me.id; }
      await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore(patch));
    } catch (e) { alert(e instanceof Error ? e.message : "Erro"); } finally { setBusy(false); }
  }
  async function cancelar(msg = `Cancelar o pedido pra "${pedido.fornecedorNomeSnapshot}"? Ele sai da board e fica guardado no filtro "Cancelado".`) {
    if (!me || !confirm(msg)) return;
    await setStatus("cancelado", { canceladoEm: new Date().toISOString(), canceladoPor: me.id });
  }
  async function verificarConf() {
    setConfBusy(true);
    try {
      const r = await fetch("/api/compras-confirmar", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify({ pedidoId: pedido.id }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})) as { error?: string }; alert(j?.error || "Falha ao verificar."); }
    } catch (e) { alert(e instanceof Error ? e.message : "Erro"); } finally { setConfBusy(false); setConfMenuOpen(false); }
  }
  async function marcarConf(estado: PedidoConfirmacaoEstado) {
    if (!me) return; setConfBusy(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore({ confirmacao: { ...(conf || {}), estado, porIA: false, corrigidoPor: me.id, analisadoEm: now }, atualizadoEm: now }));
    } catch (e) { alert(e instanceof Error ? e.message : "Erro"); } finally { setConfBusy(false); setConfMenuOpen(false); }
  }

  type Acao = { label: string; icon: LucideIcon; onClick: () => void; danger?: boolean };
  const acoes: Acao[] = [];
  if (podeConfig) {
    if (naoEnviado) {
      acoes.push({ label: "Editar", icon: Pencil, onClick: () => setEditarOpen(true) });
      acoes.push({ label: "Receber (conferir)", icon: Package, onClick: onReceber });
      acoes.push({ label: "Já foi recebido", icon: CheckCheck, onClick: () => void jaFoiRecebido() });
      acoes.push({ label: "Cancelar", icon: X, onClick: () => void cancelar(), danger: true });
    } else if (pedido.status === "enviado") {
      acoes.push({ label: "Reenviar", icon: Send, onClick: () => setEnviarOpen(true) });
      acoes.push({ label: "Receber (conferir)", icon: Package, onClick: onReceber });
      acoes.push({ label: "Já foi recebido", icon: CheckCheck, onClick: () => void jaFoiRecebido() });
      if (comRessalva) acoes.push({ label: "Remarcar entrega", icon: CalendarDays, onClick: () => setRemarcarOpen(true) });
      acoes.push({ label: comRessalva ? "Cancelar (sem estoque)" : "Cancelar", icon: X, onClick: () => void cancelar(comRessalva ? "Cancelar este pedido? Use quando o fornecedor não tem o produto." : "Cancelar este pedido?"), danger: true });
    } else if (pendenteVinculo) {
      acoes.push({ label: "Vincular recebimento", icon: Package, onClick: onReceber });
      acoes.push({ label: "Desfazer recebido", icon: Send, onClick: () => void desfazerRecebido() });
      acoes.push({ label: "Cancelar", icon: X, onClick: () => void cancelar(), danger: true });
    } else {
      // recebido-completo (seção abaixo do board)
      if (recebido && !pedido.recebimentoNotaId) acoes.push({ label: "Vincular nota (NF)", icon: Package, onClick: onReceber });
      acoes.push({ label: "Cancelar", icon: X, onClick: () => void cancelar(), danger: true });
    }
  }

  return (
    <div className={`rounded-lg border border-gray-200 dark:border-gray-800 border-l-[3px] ${accent} bg-white dark:bg-gray-900 shadow-sm`}>
      <div className="flex items-center justify-between gap-1 px-2 pt-1.5">
        <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${monitoravel ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"}`}>
          {monitoravel ? <><Radio size={11} /> Auto</> : <><Hand size={11} /> Manual</>}
        </span>
        {podeConfig && acoes.length > 0 && (
          <div className="relative">
            <button type="button" onClick={() => setMenuOpen(o => !o)} className="p-1 -mr-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><MoreHorizontal size={15} /></button>
            {menuOpen && (
              <>
                <button type="button" aria-hidden className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-full mt-1 z-20 w-40 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg py-1">
                  {acoes.map((a, i) => (
                    <button key={i} type="button" disabled={busy} onClick={() => { setMenuOpen(false); a.onClick(); }}
                      className={`w-full text-left px-3 py-1.5 text-[13px] inline-flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-gray-800 ${a.danger ? "text-rose-600 dark:text-rose-400" : "text-gray-700 dark:text-gray-200"}`}>
                      <a.icon size={13} /> {a.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <button type="button" onClick={() => setDetalheOpen(true)} className="block w-full text-left px-2 pt-0.5">
        <h4 className="font-semibold text-[13px] leading-snug text-gray-900 dark:text-gray-100 flex items-start gap-1">
          <Building2 size={13} className="mt-0.5 shrink-0 text-gray-400" /> <span className="break-words min-w-0">{pedido.fornecedorNomeSnapshot}</span>
        </h4>
      </button>

      <div className="flex items-center gap-1 flex-wrap px-2 pt-1">
        <span className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${STATUS_CLS[pedido.status]}`}>
          <StatusIcon size={9} /> {PEDIDO_STATUS_LABEL[pedido.status]}
        </span>
        {mostraConf && (
          <span className="relative inline-flex">
            {podeConfig ? (
              <button type="button" disabled={confBusy} onClick={() => setConfMenuOpen(o => !o)} title={conf?.resumo || ""}
                className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${CONF_CLS[estadoConf]}`}>
                {confBusy ? <Loader2 size={9} className="animate-spin" /> : <ConfIcon size={9} />} {PEDIDO_CONFIRMACAO_LABEL[estadoConf]} <ChevronDown size={8} className="opacity-60" />
              </button>
            ) : (
              <span className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${CONF_CLS[estadoConf]}`}><ConfIcon size={9} /> {PEDIDO_CONFIRMACAO_LABEL[estadoConf]}</span>
            )}
            {confMenuOpen && (
              <>
                <button type="button" aria-hidden className="fixed inset-0 z-10 cursor-default" onClick={() => setConfMenuOpen(false)} />
                <div className="absolute left-0 top-full mt-1 z-20 w-52 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg py-1">
                  <button type="button" disabled={confBusy} onClick={() => void verificarConf()} className="w-full text-left px-3 py-1.5 text-[13px] inline-flex items-center gap-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300">
                    <RefreshCw size={13} className={confBusy ? "animate-spin" : ""} /> Verificar agora
                  </button>
                  <div className="px-3 pt-1 pb-0.5 mt-1 text-[10px] uppercase tracking-wider text-gray-400 border-t border-gray-100 dark:border-gray-800">Marcar à mão</div>
                  {CONF_ESTADOS.map(es => { const Ic = CONF_LUCIDE[es]; return (
                    <button key={es} type="button" disabled={confBusy} onClick={() => void marcarConf(es)} className={`w-full text-left px-3 py-1.5 text-[13px] inline-flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-gray-800 ${es === estadoConf ? "font-semibold" : "text-gray-700 dark:text-gray-200"}`}>
                      <Ic size={13} /> {PEDIDO_CONFIRMACAO_LABEL[es]} {es === estadoConf && <Check size={11} className="ml-auto opacity-60" />}
                    </button>
                  ); })}
                </div>
              </>
            )}
          </span>
        )}
      </div>

      <button type="button" onClick={() => setDetalheOpen(true)} className="flex items-center gap-x-2 gap-y-0.5 flex-wrap w-full text-left px-2 pt-1 text-[11px] text-gray-500 dark:text-gray-400">
        <span className="inline-flex items-center gap-1"><CalendarDays size={11} /> {new Date(pedido.enviadoEm || pedido.criadoEm).toLocaleDateString("pt-BR")}</span>
        <span className="inline-flex items-center gap-1"><Package size={11} /> {pedido.itens.length}</span>
        {pedido.totalEstimado != null && pedido.totalEstimado > 0 && <span className="inline-flex items-center gap-1"><Banknote size={11} /> R$ {pedido.totalEstimado.toFixed(2)}</span>}
      </button>

      {pedido.remarcadoPara && (
        <div className="mx-2 mt-1 inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">
          <CalendarDays size={10} /> remarcado p/ {new Date(pedido.remarcadoPara + "T12:00:00").toLocaleDateString("pt-BR")}
        </div>
      )}
      {pendenteVinculo && (
        <div className="mx-2 mt-1.5 text-[11px] text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-900/20 rounded px-2 py-1 leading-snug inline-flex items-start gap-1">
          <Hand size={12} className="shrink-0 mt-0.5" /> Marcado como recebido — falta conferir/vincular a nota.
        </div>
      )}

      {mostraConf && conf?.resumo && (
        <div className="mx-2 mt-1.5 text-[11px] text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-800/50 rounded px-2 py-1 leading-snug">{conf.resumo}</div>
      )}

      {podeConfig && (naoEnviado || pedido.status === "enviado" || pendenteVinculo) && (
        <div className="px-2 pb-2 pt-1.5">
          {naoEnviado
            ? <button type="button" onClick={() => setEnviarOpen(true)} className="w-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white py-1.5"><Send size={13} /> Enviar pedido</button>
            : pendenteVinculo
            ? <button type="button" onClick={onReceber} className="w-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white py-1.5"><Package size={13} /> Vincular recebimento</button>
            : <button type="button" onClick={onReceber} className="w-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium rounded-lg border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 py-1.5"><Package size={13} /> Receber</button>}
        </div>
      )}

      {remarcarOpen && <RemarcarModal pedido={pedido} onClose={() => setRemarcarOpen(false)} />}
      {enviarOpen && <EnviarPedidoModal pedido={pedido} fornecedor={fornecedor} linhaFornId={linhaFornId} jaEnviado={pedido.status === "enviado"} onEnviado={() => void setStatus("enviado")} onEditar={() => { setEnviarOpen(false); setEditarOpen(true); }} onClose={() => setEnviarOpen(false)} />}
      {editarOpen && <EditarPedidoModal pedido={pedido} insumos={insumos} onClose={() => setEditarOpen(false)} />}
      {detalheOpen && (
        <PedidoDetalheModal
          pedido={pedido} monitoravel={monitoravel} podeConfig={podeConfig} confBusy={confBusy}
          convWaId={pedido.monitorWaId || fornecedor?.whatsappGrupoWaId || ""}
          onEnviar={() => { setDetalheOpen(false); setEnviarOpen(true); }}
          onEditar={() => { setDetalheOpen(false); setEditarOpen(true); }}
          onReceber={() => { setDetalheOpen(false); onReceber(); }}
          onVerificar={() => void verificarConf()}
          onMarcar={(e) => void marcarConf(e)}
          onClose={() => setDetalheOpen(false)}
        />
      )}
    </div>
  );
}

// ── RemarcarModal — fornecedor adiou a entrega (sem estoque na semana, etc.) ──
// Guarda a nova data prevista e devolve o pedido ao ciclo (confirmação "aguardando"),
// pra não ficar travado em "Com ressalva".
function RemarcarModal({ pedido, onClose }: { pedido: Pedido; onClose: () => void }) {
  const { pessoa: me } = useAuth();
  const [data, setData] = useState<string>(pedido.remarcadoPara || "");
  const [motivo, setMotivo] = useState("");
  const [saving, setSaving] = useState(false);
  async function salvar() {
    if (!me || !data) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const resumoBase = pedido.confirmacao?.resumo ? pedido.confirmacao.resumo + " · " : "";
      const dataBR = new Date(data + "T12:00:00").toLocaleDateString("pt-BR");
      await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore({
        remarcadoPara: data, remarcadoEm: now, remarcadoPor: me.id,
        // Devolve ao ciclo: deixa de ficar preso em "Com ressalva".
        confirmacao: { ...(pedido.confirmacao || {}), estado: "aguardando", porIA: false, corrigidoPor: me.id, analisadoEm: now, resumo: `${resumoBase}Remarcado p/ ${dataBR}${motivo.trim() ? " — " + motivo.trim() : ""}` },
        atualizadoEm: now,
      }));
      onClose();
    } catch (e) { alert(e instanceof Error ? e.message : "Erro"); } finally { setSaving(false); }
  }
  return (
    <Modal title={<span className="inline-flex items-center gap-2"><CalendarDays size={18} /> Remarcar entrega</span>} onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-3">
        <p className="text-sm text-gray-600 dark:text-gray-400">O fornecedor adiou a entrega (ex.: sem estoque esta semana). Marque a nova data prevista — o pedido volta pro acompanhamento e sai de "Com ressalva".</p>
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Nova data prevista</label>
          <input type="date" value={data} onChange={e => setData(e.target.value)} className="w-full mt-1 h-9 px-3 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900" />
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Motivo (opcional)</label>
          <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="ex: sem estoque, entrega só semana que vem" className="w-full mt-1 h-9 px-3 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900" />
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-800">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => void salvar()} disabled={saving || !data}>{saving ? "..." : "Remarcar"}</Button>
        </div>
      </div>
    </Modal>
  );
}

// ── RecebidosSection — pedidos já recebidos (fora do board, pra não acumular) ──
function RecebidosSection({ pedidos, fornById, podeConfig, insumos, linhaFornId = "", onVincular }: {
  pedidos: Pedido[]; fornById: Map<string, Fornecedor>; podeConfig: boolean; insumos: Insumo[]; linhaFornId?: string; onVincular: (p: Pedido) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [verTudo, setVerTudo] = useState(false);
  if (pedidos.length === 0) return null;
  const LIMITE = 9;
  const mostrados = verTudo ? pedidos : pedidos.slice(0, LIMITE);
  return (
    <div className="mt-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/30">
      <button type="button" onClick={() => setAberto(o => !o)} className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left">
        <span className="inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
          {aberto ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          <Package size={14} /> Pedidos recebidos
        </span>
        <span className="text-gray-400 font-semibold tabular-nums text-xs">{pedidos.length}</span>
      </button>
      {aberto && (
        <div className="px-2 pb-3 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {mostrados.map(p => (
              <PedidoKanbanCard key={p.id} pedido={p} fornecedor={fornById.get(p.fornecedorId)} monitoravel={ehMonitoravel(fornById.get(p.fornecedorId), linhaFornId)}
                podeConfig={podeConfig} insumos={insumos} linhaFornId={linhaFornId} onReceber={() => onVincular(p)} />
            ))}
          </div>
          {pedidos.length > LIMITE && (
            <button type="button" onClick={() => setVerTudo(v => !v)} className="w-full text-[12px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline py-1">
              {verTudo ? "Ver menos" : `Ver todos (${pedidos.length})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── PedidoCard ─────────────────────────────────────────────────────────────

const undPed = (u: string) => u === "outro" ? "" : (UNIDADES_ABREV[u as keyof typeof UNIDADES_ABREV] || u || "");
// Precisa atribuir unidade? (vazia). "outro" tem rótulo próprio no cadastro, então não conta.
const precisaUnidade = (u?: string) => !u;

// Stepper −/+ com o número no meio (mobile e desktop), ainda digitável.
export function QtyStepper({ value, onChange, step = 1, disabled, tone = "neutro" }: { value: number; onChange: (n: number) => void; step?: number; disabled?: boolean; tone?: "neutro" | "ok" | "warn" }) {
  const [txt, setTxt] = useState(String(value ?? 0));
  useEffect(() => { setTxt(String(value ?? 0)); }, [value]);
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const cur = () => { const n = parseFloat(txt.replace(",", ".")); return isNaN(n) ? 0 : n; };
  const bump = (d: number) => { if (disabled) return; const n = round(Math.max(0, cur() + d)); setTxt(String(n)); onChange(n); };
  const Btn = ({ d, icon }: { d: number; icon: React.ReactNode }) => (
    <button type="button" disabled={disabled} onMouseDown={e => e.preventDefault()} onClick={() => bump(d)}
      className="px-2.5 flex items-center text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 active:bg-gray-200 dark:active:bg-gray-700 disabled:opacity-40 disabled:hover:bg-transparent transition-colors">{icon}</button>
  );
  const toneCls = tone === "ok" ? "border-emerald-400 dark:border-emerald-600 bg-emerald-50/60 dark:bg-emerald-900/10"
    : tone === "warn" ? "border-amber-400 dark:border-amber-600 bg-amber-50/60 dark:bg-amber-900/15"
    : "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900";
  return (
    <div className={`inline-flex items-stretch h-9 rounded-lg border overflow-hidden shrink-0 ${toneCls} ${disabled ? "opacity-50" : ""}`}>
      <Btn d={-step} icon={<Minus size={14} />} />
      <input inputMode="decimal" value={txt} disabled={disabled}
        onChange={e => { setTxt(e.target.value); const n = parseFloat(e.target.value.replace(",", ".")); onChange(isNaN(n) ? 0 : n); }}
        onFocus={e => e.currentTarget.select()}
        onBlur={() => setTxt(String(value ?? 0))}
        className="w-12 text-center text-sm tabular-nums border-x border-current/20 bg-transparent focus:outline-none disabled:bg-transparent" />
      <Btn d={step} icon={<Plus size={14} />} />
    </div>
  );
}

function PedidoCard({ pedido, podeConfig, insumos, fornecedor, monitoravel, linhaFornId = "", onVincularReceb }: {
  pedido: Pedido;
  podeConfig: boolean;
  insumos: Insumo[];
  fornecedor?: Fornecedor;
  monitoravel: boolean;
  linhaFornId?: string;
  onVincularReceb: () => void;
}) {
  const { pessoa: me } = useAuth();
  const [busy, setBusy] = useState(false);
  const [expandido, setExpandido] = useState(false);
  const [enviarOpen, setEnviarOpen] = useState(false);
  const [editarOpen, setEditarOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [confMenuOpen, setConfMenuOpen] = useState(false);
  const [confBusy, setConfBusy] = useState(false);

  // Confirmação do fornecedor (só faz sentido em pedido de grupo já enviado).
  const conf = pedido.confirmacao;
  const estadoConf: PedidoConfirmacaoEstado = conf?.estado || "aguardando";
  const mostraConf = monitoravel && pedido.status === "enviado";
  const ConfIcon = CONF_LUCIDE[estadoConf];

  // "Verificar agora" — chama a IA pro pedido na hora (o onSnapshot reidrata o card).
  async function verificarConf() {
    setConfBusy(true);
    try {
      const r = await fetch("/api/compras-confirmar", {
        method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ pedidoId: pedido.id }),
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})) as { error?: string }; alert(j?.error || "Falha ao verificar."); }
    } catch (e) { alert(e instanceof Error ? e.message : "Erro"); }
    finally { setConfBusy(false); setConfMenuOpen(false); }
  }

  // Correção manual da badge — vira porIA=false (a IA não sobrescreve depois).
  async function marcarConf(estado: PedidoConfirmacaoEstado) {
    if (!me) return;
    setConfBusy(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore({
        confirmacao: { ...(conf || {}), estado, porIA: false, corrigidoPor: me.id, analisadoEm: now },
        atualizadoEm: now,
      }));
    } catch (e) { alert(e instanceof Error ? e.message : "Erro"); }
    finally { setConfBusy(false); setConfMenuOpen(false); }
  }

  async function setStatus(status: PedidoStatus, extra?: Partial<Pedido>) {
    if (!me) return;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const patch: Partial<Pedido> = { status, atualizadoEm: now, ...extra };
      if (status === "enviado" && !pedido.enviadoEm) { patch.enviadoEm = now; patch.enviadoPor = me.id; }
      await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore(patch));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Erro");
    } finally { setBusy(false); }
  }

  async function cancelar(msg = `Cancelar o pedido pra "${pedido.fornecedorNomeSnapshot}"? Ele sai da board e fica guardado no filtro "Cancelado".`) {
    if (!me || !confirm(msg)) return;
    await setStatus("cancelado", { canceladoEm: new Date().toISOString(), canceladoPor: me.id });
  }

  const naoEnviado = pedido.status === "rascunho" || pedido.status === "aprovado";
  const dias = naoEnviado ? Math.floor((Date.now() - new Date(pedido.criadoEm).getTime()) / 86400000) : 0;

  // Sombreamento do card + badge conforme status e tempo sem envio.
  let tone: "gray" | "green" | "amber" | "red" | "rose" = "gray";
  let badgeCls = STATUS_CLS[pedido.status];
  let badgeLabel: string = PEDIDO_STATUS_LABEL[pedido.status];
  let BadgeIcon = PEDIDO_STATUS_LUCIDE[pedido.status];
  if (pedido.status === "enviado") {
    badgeCls = "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300";   // badge de status "Enviado"
    // Sombreamento do card segue a CONFIRMAÇÃO do fornecedor (monitorável):
    // confirmado = verde, exceção = vermelho, diferença = âmbar, aguardando = neutro.
    const e: PedidoConfirmacaoEstado = pedido.confirmacao?.estado || "aguardando";
    tone = !monitoravel ? "green" : e === "confirmado" ? "green" : e === "excecao" ? "red" : e === "diferenca" ? "amber" : "gray";
  }
  else if (naoEnviado && dias >= 3) { tone = "red"; badgeCls = "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"; badgeLabel = "há mais de 3 dias sem envio"; BadgeIcon = Clock; }
  else if (naoEnviado && dias >= 2) { tone = "amber"; badgeCls = "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"; badgeLabel = "há mais de 2 dias sem envio"; BadgeIcon = Clock; }
  else if (naoEnviado && dias >= 1) { tone = "amber"; badgeCls = "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"; badgeLabel = "há mais de 1 dia sem envio"; BadgeIcon = Clock; }
  else if (pedido.status === "recebido_ok") tone = "green";
  else if (pedido.status === "recebido_div") tone = "amber";
  else if (pedido.status === "cancelado") tone = "rose";
  const TONE_CARD: Record<typeof tone, string> = {
    gray:  "border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900",
    green: "border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-900/10",
    amber: "border-amber-300 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-900/10",
    red:   "border-red-300 dark:border-red-900/50 bg-red-50/50 dark:bg-red-900/10",
    rose:  "border-rose-200 dark:border-rose-900/50 bg-rose-50/30 dark:bg-rose-900/10 opacity-90",
  };

  // Menu "Ações" conforme o estado.
  type Acao = { label: string; icon: LucideIcon; onClick: () => void; danger?: boolean };
  const acoes: Acao[] = [];
  if (podeConfig) {
    if (naoEnviado) {
      acoes.push({ label: "Editar", icon: Pencil, onClick: () => setEditarOpen(true) });
      acoes.push({ label: "Vincular recebimento", icon: Package, onClick: onVincularReceb });
      acoes.push({ label: "Cancelar", icon: X, onClick: () => void cancelar(), danger: true });
    } else if (pedido.status === "enviado") {
      acoes.push({ label: "Vincular recebimento", icon: Package, onClick: onVincularReceb });
      acoes.push({ label: "Cancelar pedido", icon: X, onClick: () => void cancelar("Cancelar este pedido?"), danger: true });
    } else {
      acoes.push({ label: "Cancelar", icon: X, onClick: () => void cancelar(), danger: true });
    }
  }

  return (
    <div className={`border rounded-xl p-3 transition-colors ${TONE_CARD[tone]}`}>
      <div className="flex items-start justify-between gap-3">
        {/* Área clicável: clicar na linha do pedido expande os itens */}
        <div role="button" tabIndex={0} onClick={() => setExpandido(s => !s)}
          onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setExpandido(s => !s); } }}
          className="flex-1 min-w-0 text-left cursor-pointer select-none">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-bold text-gray-900 dark:text-gray-100 inline-flex items-center gap-1.5"><Building2 size={16} /> {pedido.fornecedorNomeSnapshot}</h3>
            {podeConfig && naoEnviado ? (
              <span className="relative inline-flex" onClick={e => e.stopPropagation()}>
                <button type="button" title="Alterar status" disabled={busy}
                  onClick={() => setStatusMenuOpen(o => !o)}
                  className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded hover:ring-1 hover:ring-current/30 ${badgeCls}`}>
                  <BadgeIcon size={11} /> {badgeLabel} <ChevronDown size={10} className="opacity-60" />
                </button>
                {statusMenuOpen && (
                  <>
                    <button type="button" aria-hidden className="fixed inset-0 z-10 cursor-default" onClick={() => setStatusMenuOpen(false)} />
                    <div className="absolute left-0 top-full mt-1 z-20 w-48 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg py-1">
                      <div className="px-3 pb-1 pt-0.5 text-[10px] uppercase tracking-wider text-gray-400">Alterar status</div>
                      <button type="button" disabled={busy} onClick={() => { setStatusMenuOpen(false); void setStatus("enviado"); }}
                        className="w-full text-left px-3 py-1.5 text-sm inline-flex items-center gap-2 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300">
                        <Send size={14} /> Marcar como enviado
                      </button>
                    </div>
                  </>
                )}
              </span>
            ) : (
              <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${badgeCls}`}>
                <BadgeIcon size={11} /> {badgeLabel}
              </span>
            )}

            {/* Confirmação do fornecedor (grupo WhatsApp): a IA marca; dá pra corrigir. */}
            {mostraConf && (
              <span className="relative inline-flex" onClick={e => e.stopPropagation()}>
                {podeConfig ? (
                  <button type="button" disabled={confBusy} onClick={() => setConfMenuOpen(o => !o)}
                    title={conf?.resumo || "Confirmação do fornecedor (lida do grupo pela IA)"}
                    className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded hover:ring-1 hover:ring-current/30 ${CONF_CLS[estadoConf]}`}>
                    {confBusy ? <Loader2 size={11} className="animate-spin" /> : <ConfIcon size={11} />} {PEDIDO_CONFIRMACAO_LABEL[estadoConf]}
                    {conf?.porIA === false && <span className="opacity-60 normal-case font-normal">· manual</span>}
                    <ChevronDown size={10} className="opacity-60" />
                  </button>
                ) : (
                  <span title={conf?.resumo || ""} className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${CONF_CLS[estadoConf]}`}>
                    <ConfIcon size={11} /> {PEDIDO_CONFIRMACAO_LABEL[estadoConf]}
                  </span>
                )}
                {confMenuOpen && (
                  <>
                    <button type="button" aria-hidden className="fixed inset-0 z-10 cursor-default" onClick={() => setConfMenuOpen(false)} />
                    <div className="absolute left-0 top-full mt-1 z-20 w-60 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg py-1">
                      <button type="button" disabled={confBusy} onClick={() => void verificarConf()}
                        className="w-full text-left px-3 py-1.5 text-sm inline-flex items-center gap-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300">
                        <RefreshCw size={14} className={confBusy ? "animate-spin" : ""} /> Verificar agora (IA lê o grupo)
                      </button>
                      <div className="px-3 pt-1 pb-0.5 mt-1 text-[10px] uppercase tracking-wider text-gray-400 border-t border-gray-100 dark:border-gray-800">Marcar à mão</div>
                      {CONF_ESTADOS.map(es => {
                        const Ic = CONF_LUCIDE[es];
                        return (
                          <button key={es} type="button" disabled={confBusy} onClick={() => void marcarConf(es)}
                            className={`w-full text-left px-3 py-1.5 text-sm inline-flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-gray-800 ${es === estadoConf ? "font-semibold" : "text-gray-700 dark:text-gray-200"}`}>
                            <Ic size={14} /> {PEDIDO_CONFIRMACAO_LABEL[es]} {es === estadoConf && <Check size={12} className="ml-auto opacity-60" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </span>
            )}
          </div>
          <div className="text-xs text-gray-600 dark:text-gray-400 mt-0.5 flex gap-3 flex-wrap items-center">
            <span className="inline-flex items-center gap-1"><CalendarDays size={12} /> {new Date(pedido.criadoEm).toLocaleDateString("pt-BR")}</span>
            <span className="inline-flex items-center gap-1"><Package size={12} /> {pedido.itens.length} item(ns)</span>
            {pedido.totalEstimado != null && pedido.totalEstimado > 0 && (
              <span className="inline-flex items-center gap-1"><Banknote size={12} /> R$ {pedido.totalEstimado.toFixed(2)}</span>
            )}
            <span className="inline-flex items-center gap-0.5 text-gray-400">{expandido ? "ocultar" : "ver itens"} <ChevronDown size={12} className={`transition-transform ${expandido ? "rotate-180" : ""}`} /></span>
          </div>
        </div>

        {/* Ações: só Enviar pedido (primário) + menu Ações */}
        <div className="flex items-center gap-1.5 shrink-0">
          {podeConfig && naoEnviado && (
            <Button size="sm" onClick={() => setEnviarOpen(true)}><span className="inline-flex items-center gap-1.5"><Send size={14} /> Enviar pedido</span></Button>
          )}
          {podeConfig && pedido.status === "enviado" && (
            <Button variant="secondary" size="sm" onClick={() => setEnviarOpen(true)}><span className="inline-flex items-center gap-1.5"><Send size={14} /> Reenviar</span></Button>
          )}
          {acoes.length > 0 && (
            <div className="relative">
              <Button variant="secondary" size="sm" onClick={() => setMenuOpen(o => !o)}><span className="inline-flex items-center gap-1"><MoreHorizontal size={16} /> Ações</span></Button>
              {menuOpen && (
                <>
                  <button type="button" aria-hidden className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                  <div className="absolute right-0 top-full mt-1 z-20 w-52 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg py-1">
                    {acoes.map((a, i) => (
                      <button key={i} type="button" disabled={busy}
                        onClick={() => { setMenuOpen(false); a.onClick(); }}
                        className={`w-full text-left px-3 py-1.5 text-sm inline-flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-gray-800 ${a.danger ? "text-rose-600 dark:text-rose-400" : "text-gray-700 dark:text-gray-200"}`}>
                        <a.icon size={14} /> {a.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {expandido && (
        <div className="mt-2 pt-2 border-t border-gray-100 dark:border-gray-800 space-y-1">
          {pedido.itens.map(it => {
            const recebido = it.qtdRecebida;
            const div = recebido != null && recebido !== it.qtdPedida;
            return (
              <div key={it.insumoId} className="flex items-center gap-2 text-sm">
                <span className="flex-1 min-w-0 truncate text-gray-800 dark:text-gray-200">{it.insumoNomeSnapshot}</span>
                <span className="w-24 text-right tabular-nums text-gray-600 dark:text-gray-400">{it.qtdPedida} {undPed(it.unidadeSnapshot)}</span>
                {recebido != null
                  ? <span className={`w-24 text-right text-xs font-medium ${div ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}>rec {recebido}{div ? ` (${recebido > it.qtdPedida ? "+" : ""}${recebido - it.qtdPedida})` : " ✓"}</span>
                  : <span className="w-24 text-right tabular-nums text-xs text-gray-500">{it.precoUnit != null ? `R$ ${(it.precoUnit * it.qtdPedida).toFixed(2)}` : "—"}</span>}
              </div>
            );
          })}
          {pedido.observacaoGeral && <div className="text-xs text-gray-700 dark:text-gray-300 italic mt-2">{pedido.observacaoGeral}</div>}
          {pedido.observacaoRecebimento && <div className="text-xs text-amber-700 dark:text-amber-400 italic mt-2 inline-flex items-center gap-1"><Package size={12} className="shrink-0" /> {pedido.observacaoRecebimento}</div>}
          {mostraConf && conf?.resumo && (
            <div className={`text-xs mt-2 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5 ${CONF_CLS[estadoConf]}`}>
              <ConfIcon size={13} className="shrink-0 mt-0.5" />
              <span>
                {conf.resumo}
                {conf.itensAfetados && conf.itensAfetados.length > 0 && (
                  <span className="block mt-0.5 font-medium">Itens: {conf.itensAfetados.join(", ")}</span>
                )}
              </span>
            </div>
          )}
        </div>
      )}

      {enviarOpen && <EnviarPedidoModal pedido={pedido} fornecedor={fornecedor} linhaFornId={linhaFornId} jaEnviado={pedido.status === "enviado"} onEnviado={() => void setStatus("enviado")} onEditar={() => { setEnviarOpen(false); setEditarOpen(true); }} onClose={() => setEnviarOpen(false)} />}
      {editarOpen && <EditarPedidoModal pedido={pedido} insumos={insumos} onClose={() => setEditarOpen(false)} />}
    </div>
  );
}

// ── EnviarPedidoModal — copiar OU abrir no WhatsApp (wa.me) ───────────────────
function EnviarPedidoModal({ pedido, fornecedor, linhaFornId = "", jaEnviado, onEnviado, onEditar, onClose }: { pedido: Pedido; fornecedor?: Fornecedor; linhaFornId?: string; jaEnviado?: boolean; onEnviado: () => void; onEditar?: () => void; onClose: () => void }) {
  const [copiado, setCopiado] = useState(false);
  const { pessoa: me } = useAuth();
  const [enviando, setEnviando] = useState(false);
  const [envErr, setEnvErr] = useState("");
  const msg = useMemo(() => {
    // Sem preço/total na mensagem do fornecedor — ele cota com o preço dele.
    const linhas = [`*Pedido — ${pedido.fornecedorNomeSnapshot}*`, `Data: ${new Date(pedido.criadoEm).toLocaleDateString("pt-BR")}`, "",
      ...pedido.itens.map(it => `• ${it.insumoNomeSnapshot}: ${it.qtdPedida} ${undPed(it.unidadeSnapshot)}`.trimEnd())];
    if (pedido.observacaoGeral) linhas.push("", pedido.observacaoGeral);
    return linhas.join("\n");
  }, [pedido]);
  const num = (fornecedor?.whatsapp || pedido.fornecedorWhatsappSnapshot || "").replace(/\D/g, "");
  const tel = (fornecedor?.telefone || "").replace(/\D/g, "");
  const email = fornecedor?.email || "";
  // Forma de pedido: se não houver cadastrada, infere WhatsApp (comportamento antigo).
  const tipo = fornecedor?.formaPedidoTipo || (num ? "whatsapp" : "outro");
  async function copiar() { try { await navigator.clipboard.writeText(msg); setCopiado(true); setTimeout(() => setCopiado(false), 1800); } catch { /* ignore */ } }

  // Envio automático pela linha conectada: GRUPO (linha dona do grupo, F4) OU
  // conversa INDIVIDUAL (linha de fornecedores do módulo WhatsApp). O helper grava
  // status "enviado" + monitorWaId (pra IA acompanhar a resposta).
  const canal = canalAuto(fornecedor, linhaFornId);
  const podeAuto = !!canal;
  async function enviarAuto() {
    if (!me || !canal) return;
    const alvo = canal.tipo === "grupo"
      ? `no grupo "${fornecedor?.whatsappGrupoNome || "do fornecedor"}"`
      : `pro WhatsApp de ${pedido.fornecedorNomeSnapshot}${num ? ` (${num})` : ""}`;
    if (!confirm(`Enviar este pedido ${alvo} agora, pela linha conectada?`)) return;
    setEnviando(true); setEnvErr("");
    const r = await enviarPedidoAuto(pedido, fornecedor, linhaFornId, { id: me.id, nome: me.nome });
    setEnviando(false);
    if (!r.ok) { setEnvErr(r.error || "Falha ao enviar."); return; }
    onClose();
  }

  const acao: { label: string; on: () => void; icon: LucideIcon } | null = (() => {
    if (podeAuto) return { label: enviando ? "Enviando…" : (canal!.tipo === "grupo" ? "Enviar no grupo" : "Enviar no WhatsApp"), icon: canal!.tipo === "grupo" ? Users : Send, on: () => void enviarAuto() };
    if (tipo === "grupo") return null;
    if (tipo === "email") return email ? { label: "Enviar e-mail", icon: Mail, on: () => window.open(`mailto:${email}?subject=${encodeURIComponent(`Pedido — ${pedido.fornecedorNomeSnapshot}`)}&body=${encodeURIComponent(msg)}`, "_blank") } : null;
    if (tipo === "telefone") return tel ? { label: "Ligar", icon: Phone, on: () => window.open(`tel:${tel}`, "_self") } : null;
    if (tipo === "app") return fornecedor?.appLink ? { label: `Abrir ${fornecedor?.appNome || "app"}`, icon: ExternalLink, on: () => window.open(fornecedor!.appLink!, "_blank") } : null;
    return num ? { label: "Enviar no WhatsApp", icon: Send, on: () => window.open(`https://wa.me/${num}?text=${encodeURIComponent(msg)}`, "_blank") } : null;
  })();

  const dica = podeAuto
    ? (canal!.tipo === "grupo"
        ? `Vai postar direto no grupo "${fornecedor?.whatsappGrupoNome || ""}" pela linha conectada. A IA acompanha a resposta.`
        : `Vai enviar direto pro WhatsApp do fornecedor pela linha do sistema. A IA acompanha a resposta.`)
    : tipo === "grupo" ? "Copie e poste no grupo do WhatsApp. (Pra enviar automático, ligue o envio no cadastro do fornecedor.)"
    : tipo === "whatsapp" && num ? "Envie pelo WhatsApp e marque como enviado. (Pra enviar/monitorar automático, defina a linha de fornecedores no módulo WhatsApp.)"
    : tipo === "app" ? `Pedido pelo ${fornecedor?.appNome || "app do fornecedor"}: abra o app, lance o pedido lá e marque como enviado aqui.`
    : tipo === "telefone" ? "Pedido por telefone: ligue, passe o pedido e marque como enviado."
    : !acao ? "Copie a mensagem e envie por fora, depois marque como enviado." : "";

  return (
    <Modal title={<span className="inline-flex items-center gap-2"><Send size={18} /> Enviar pedido — {pedido.fornecedorNomeSnapshot}</span>} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-3">
        {dica && <div className={`text-[12px] rounded-lg px-3 py-2 inline-flex items-start gap-1.5 ${podeAuto ? "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-900/40" : "text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/40"}`}>{podeAuto ? <Send size={13} className="shrink-0 mt-0.5" /> : <TriangleAlert size={13} className="shrink-0 mt-0.5" />} {dica}</div>}
        {envErr && <div className="text-[12px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-900/15 border border-rose-200 dark:border-rose-900/40 rounded-lg px-3 py-2">{envErr}</div>}
        <textarea readOnly value={msg} rows={Math.min(14, pedido.itens.length + 5)} className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40 font-mono resize-y" />
        {pedido.totalEstimado != null && pedido.totalEstimado > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/60 dark:bg-indigo-900/15 px-3 py-2">
            <span className="text-[12px] text-gray-600 dark:text-gray-300 inline-flex items-center gap-1.5"><Banknote size={14} className="text-indigo-500" /> Total estimado <span className="text-gray-400">(interno — não vai na mensagem)</span></span>
            <span className="text-sm font-bold tabular-nums text-indigo-700 dark:text-indigo-300">R$ {pedido.totalEstimado.toFixed(2)}</span>
          </div>
        )}
        <div className={`grid gap-2 ${acao ? "grid-cols-2" : "grid-cols-1"}`}>
          <Button variant="secondary" className="w-full justify-center" onClick={() => void copiar()}><span className="inline-flex items-center gap-1.5"><Copy size={15} /> {copiado ? "Copiado!" : "Copiar mensagem"}</span></Button>
          {acao && <Button variant="secondary" className="w-full justify-center" disabled={enviando} onClick={acao.on}><span className="inline-flex items-center gap-1.5"><acao.icon size={15} /> {acao.label}</span></Button>}
        </div>
        {onEditar && (
          <Button variant="secondary" className="w-full justify-center" onClick={onEditar}><span className="inline-flex items-center gap-1.5"><Pencil size={15} /> Editar pedido (itens / quantidades)</span></Button>
        )}
        {!jaEnviado && (
          <Button className="w-full justify-center" onClick={() => { onEnviado(); onClose(); }}><span className="inline-flex items-center gap-1.5"><Check size={15} /> Pedido enviado</span></Button>
        )}
      </div>
    </Modal>
  );
}

// ── EditarPedidoModal — muda quantidades / remove itens / observação ──────────
function EditarPedidoModal({ pedido, insumos, onClose }: { pedido: Pedido; insumos: Insumo[]; onClose: () => void }) {
  const { pessoa: me } = useAuth();
  const [itens, setItens] = useState<PedidoItem[]>(() => pedido.itens.map(it => ({ ...it })));
  const [obs, setObs] = useState(pedido.observacaoGeral || "");
  const [addBusca, setAddBusca] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [iaMsg, setIaMsg] = useState("");            // banner das unidades atribuídas pela IA
  const [iaFeitas, setIaFeitas] = useState<Set<string>>(new Set());
  const jaTem = new Set(itens.map(i => i.insumoId));
  const addOpcoes = useMemo(() => {
    const b = semAcento(addBusca.trim()); if (!b) return [] as Insumo[];
    return insumos.filter(i => i.ativo && !jaTem.has(i.id) && semAcento(i.nome).includes(b)).slice(0, 6);
  }, [insumos, addBusca, itens]);
  const total = itens.reduce((s, it) => s + ((it.precoUnit || 0) * (it.qtdPedida || 0)), 0);
  function setQtd(id: string, n: number) { setItens(arr => arr.map(it => it.insumoId === id ? { ...it, qtdPedida: n } : it)); }
  function setUnidade(id: string, u: string) { setItens(arr => arr.map(it => it.insumoId === id ? { ...it, unidadeSnapshot: u as UnidadeMedida } : it)); }
  function remover(id: string) { setItens(arr => arr.filter(it => it.insumoId !== id)); }
  function adicionar(i: Insumo) { setItens(arr => [...arr, { insumoId: i.id, insumoNomeSnapshot: i.nome, unidadeSnapshot: i.unidade, qtdPedida: i.fatorCompra && i.fatorCompra > 1 ? i.fatorCompra : 1, precoUnit: i.precoEstimado, incluido: true }]); setAddBusca(""); }

  // IA: atribui unidade aos itens que estão sem — não trava o pedido; mostra banner.
  useEffect(() => {
    const faltam = pedido.itens.filter(it => precisaUnidade(it.unidadeSnapshot));
    if (faltam.length === 0) return;
    let vivo = true;
    (async () => {
      try {
        const r = await fetch("/api/insumo-unidade-ia", {
          method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) },
          body: JSON.stringify({ produtos: faltam.map(it => ({ id: it.insumoId, nome: it.insumoNomeSnapshot })) }),
        });
        const j = await r.json() as { sugestoes?: { id: string; unidade: string }[]; error?: string };
        if (!vivo || !r.ok || !Array.isArray(j.sugestoes) || j.sugestoes.length === 0) return;
        const byId: Record<string, string> = {}; for (const s of j.sugestoes) byId[s.id] = s.unidade;
        setItens(arr => arr.map(it => (precisaUnidade(it.unidadeSnapshot) && byId[it.insumoId]) ? { ...it, unidadeSnapshot: byId[it.insumoId] as UnidadeMedida } : it));
        setIaFeitas(new Set(Object.keys(byId)));
        const nomeDe = (id: string) => faltam.find(x => x.insumoId === id)?.insumoNomeSnapshot || id;
        setIaMsg(`A IA atribuiu unidade a ${j.sugestoes.length} produto(s) sem unidade: ${j.sugestoes.map(s => `${nomeDe(s.id)} → ${undPed(s.unidade) || s.unidade}`).join("; ")}. Confira; salvar também grava a unidade no cadastro do produto.`);
      } catch { /* silencioso: dá pra escolher na mão */ }
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function salvar() {
    if (!me) return;
    const validos = itens.filter(it => (it.qtdPedida || 0) > 0);
    if (!validos.length) { if (!confirm("Nenhum item com quantidade — isso vai deixar o pedido vazio. Continuar?")) return; }
    setSalvando(true);
    try {
      const totalEst = validos.reduce((s, it) => s + ((it.precoUnit || 0) * it.qtdPedida), 0);
      await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore({ itens: validos, totalEstimado: totalEst > 0 ? totalEst : undefined, observacaoGeral: obs.trim() || undefined, atualizadoEm: new Date().toISOString() }));
      // Grava a unidade escolhida no cadastro do insumo que estava sem — assim fica certo pra próxima.
      const now = new Date().toISOString();
      await Promise.all(validos.map(it => {
        const ins = insumos.find(i => i.id === it.insumoId);
        if (ins && precisaUnidade(ins.unidade) && !precisaUnidade(it.unidadeSnapshot)) {
          return updateDoc(doc(db, "insumos", ins.id), sanitizeForFirestore({ unidade: it.unidadeSnapshot, atualizadoEm: now }));
        }
        return Promise.resolve();
      })).catch(() => {});
      onClose();
    } catch (e) { alert(e instanceof Error ? e.message : "Erro"); } finally { setSalvando(false); }
  }
  const UNI_OPCOES = UNIDADES_LISTA.filter(u => u !== "outro");
  return (
    <Modal title={<span className="inline-flex items-center gap-2"><Pencil size={18} /> Editar pedido — {pedido.fornecedorNomeSnapshot}</span>} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-3">
        {iaMsg && (
          <div className="rounded-lg border border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/60 dark:bg-indigo-900/15 px-3 py-2 text-[12px] text-indigo-800 dark:text-indigo-200 flex gap-2">
            <Sparkles size={14} className="shrink-0 mt-0.5 text-indigo-500" /><span>{iaMsg}</span>
          </div>
        )}
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 max-h-[50vh] overflow-auto">
          {itens.length === 0 && <div className="text-sm text-gray-400 p-4 text-center">Sem itens — adicione abaixo.</div>}
          {itens.map(it => {
            const semUni = precisaUnidade(it.unidadeSnapshot);
            const iaUni = iaFeitas.has(it.insumoId);
            return (
            <div key={it.insumoId} className="flex items-center gap-2 px-3 py-2">
              <span className="flex-1 min-w-0 truncate text-sm text-gray-900 dark:text-gray-100">{it.insumoNomeSnapshot}</span>
              <QtyStepper value={it.qtdPedida} onChange={n => setQtd(it.insumoId, n)} />
              {semUni ? (
                <select value="" onChange={e => e.target.value && setUnidade(it.insumoId, e.target.value)}
                  className="h-9 text-[11px] rounded-lg border border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-200 px-1">
                  <option value="">un?</option>
                  {UNI_OPCOES.map(u => <option key={u} value={u}>{undPed(u)}</option>)}
                </select>
              ) : (
                <select value={it.unidadeSnapshot} onChange={e => setUnidade(it.insumoId, e.target.value)}
                  title={iaUni ? "Unidade sugerida pela IA — ajuste se precisar" : "Unidade"}
                  className={`h-9 text-[11px] rounded-lg border px-1 bg-white dark:bg-gray-900 ${iaUni ? "border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300" : "border-gray-200 dark:border-gray-700 text-gray-500"}`}>
                  {UNI_OPCOES.map(u => <option key={u} value={u}>{undPed(u)}</option>)}
                </select>
              )}
              <button type="button" onClick={() => remover(it.insumoId)} className="text-gray-300 hover:text-rose-500 p-1"><Trash2 size={15} /></button>
            </div>
          );})}
        </div>
        <div>
          <input value={addBusca} onChange={e => setAddBusca(e.target.value)} placeholder="+ adicionar item ao pedido…" className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900" />
          {addOpcoes.length > 0 && (
            <div className="mt-1 rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
              {addOpcoes.map(i => <button key={i.id} type="button" onClick={() => adicionar(i)} className="w-full text-left px-3 py-1.5 text-sm hover:bg-indigo-50/50 dark:hover:bg-indigo-900/10">{i.nome}</button>)}
            </div>
          )}
        </div>
        <textarea value={obs} onChange={e => setObs(e.target.value)} rows={2} placeholder="Observação do pedido (opcional)" className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 resize-y" />
        <div className="flex items-center justify-between pt-2 border-t border-gray-200 dark:border-gray-800">
          <span className="text-sm text-gray-500">Total: <strong className="text-gray-800 dark:text-gray-100">R$ {total.toFixed(2)}</strong></span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ── ReceberModal ───────────────────────────────────────────────────────────

function ReceberModal({ pedido, insumos, recebimentos, onClose }: { pedido: Pedido; insumos: Insumo[]; recebimentos: RecebimentoNota[]; onClose: () => void }) {
  const { pessoa: me } = useAuth();
  const [recebido, setRecebido] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const it of pedido.itens) m[it.insumoId] = String(it.qtdRecebida ?? it.qtdPedida);
    return m;
  });
  const [obs, setObs] = useState(pedido.observacaoRecebimento || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [notaId, setNotaId] = useState<string | null>(pedido.recebimentoNotaId || null);
  const [verMais, setVerMais] = useState<"anteriores" | "resto" | null>(null);

  const insumoById = useMemo(() => new Map(insumos.map(i => [i.id, i])), [insumos]);
  const fornNorm = normalizar(pedido.fornecedorNomeSnapshot);

  // NFs candidatas: mesmo fornecedor (emissor parecido) e ainda não vinculadas a
  // outro pedido. A sugestão são só as notas emitidas DEPOIS do pedido (faz sentido:
  // a nota do que chegou é posterior ao pedido). Notas anteriores ao pedido vão pra
  // um box recolhido (exceção). Outros fornecedores idem.
  const pedidoDia = (pedido.enviadoEm || pedido.criadoEm || "").slice(0, 10);
  const candidatas = useMemo(() => {
    const disp = recebimentos.filter(n => !n.pedidoVinculadoId || n.pedidoVinculadoId === pedido.id);
    const casa = (n: RecebimentoNota) => { const e = normalizar(n.emissor || ""); return !!e && (e.includes(fornNorm) || fornNorm.includes(e)); };
    const notaDia = (n: RecebimentoNota) => (n.dataEmissao || n.recebidoEm || "").slice(0, 10);
    const posterior = (n: RecebimentoNota) => { const d = notaDia(n); return !pedidoDia || !d || d >= pedidoDia; };
    const doForn = disp.filter(casa);
    const resto = disp.filter(n => !casa(n));
    const ord = (a: RecebimentoNota, b: RecebimentoNota) => (b.dataEmissao || b.recebidoEm || "").localeCompare(a.dataEmissao || a.recebidoEm || "");
    return {
      sug: doForn.filter(posterior).sort(ord),          // sugestões (depois do pedido)
      anteriores: doForn.filter(n => !posterior(n)).sort(ord),  // exceção (antes do pedido)
      resto: resto.sort(ord),                            // outros fornecedores
    };
  }, [recebimentos, fornNorm, pedido.id, pedidoDia]);
  const notaSel = notaId ? recebimentos.find(n => n.id === notaId) || null : null;

  // Ao escolher uma NF: casa os itens da nota (por descrição normalizada × aliases/
  // nome do insumo) e preenche a qtd recebida de cada item do pedido.
  function aplicarNota(n: RecebimentoNota | null) {
    setNotaId(n?.id || null);
    if (!n) return;
    const m: Record<string, string> = { ...recebido };
    for (const it of pedido.itens) {
      const ins = insumoById.get(it.insumoId);
      const chaves = new Set<string>([normalizar(it.insumoNomeSnapshot), ...(ins?.aliases || []), ...(ins ? [normalizar(ins.nome)] : [])]);
      const casado = (n.itens || []).find(ni => { const d = normalizar(ni.descricao || ""); return d && (chaves.has(d) || [...chaves].some(k => k && (d.includes(k) || k.includes(d)))); });
      if (casado?.quantidade != null) m[it.insumoId] = String(casado.quantidade);
    }
    setRecebido(m);
  }

  async function confirmar() {
    if (!me) return;
    setSaving(true); setErr("");
    try {
      let temDivergencia = false;
      const itensRec: PedidoItem[] = pedido.itens.map(it => {
        const rec = parseFloat(recebido[it.insumoId] || "0");
        if (!isNaN(rec) && rec !== it.qtdPedida) temDivergencia = true;
        return { ...it, qtdRecebida: isNaN(rec) ? 0 : rec };
      });
      const status: PedidoStatus = temDivergencia ? "recebido_div" : "recebido_ok";
      const now = new Date().toISOString();
      await updateDoc(doc(db, "pedidos", pedido.id), sanitizeForFirestore({
        itens: itensRec, status, recebidoEm: pedido.recebidoEm || now, recebidoPor: pedido.recebidoPor || me.id,
        observacaoRecebimento: obs.trim() || undefined,
        recebimentoNotaId: notaId || undefined,
        recebimentoVinculadoEm: notaId ? now : undefined,
        recebimentoVinculadoPor: notaId ? me.id : undefined,
        recebimentoPendenteVinculo: false,   // conferência feita → sai de "A vincular" pra "Recebidos"
        atualizadoEm: now,
      }));
      // Mão dupla: marca a NF como vinculada a este pedido (baixa).
      if (notaId) {
        await updateDoc(doc(db, "recebimentos", notaId), sanitizeForFirestore({
          pedidoVinculadoId: pedido.id, pedidoVinculadoEm: now, pedidoVinculadoPor: { id: me.id, nome: me.nome },
        })).catch(() => {});
      }
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro");
    } finally { setSaving(false); }
  }

  const divergencias = pedido.itens.filter(it => {
    const rec = parseFloat(recebido[it.insumoId] || "0");
    return !isNaN(rec) && rec !== it.qtdPedida;
  }).length;
  const fmtD = (s?: string) => s ? new Date(s.length <= 10 ? s + "T12:00:00" : s).toLocaleDateString("pt-BR") : "";

  return (
    <Modal title={<span className="inline-flex items-center gap-2"><Package size={18} /> Receber — {pedido.fornecedorNomeSnapshot}</span>} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-3">
        {/* Vincular a uma NF do Recebimento — box expansível */}
        <details open={!notaSel} className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-900/10 p-2.5 [&_summary]:list-none">
          <summary className="text-[11px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300 cursor-pointer flex items-center justify-between gap-2">
            <span>Vincular à nota do Recebimento (dá baixa)</span>
            <span className="text-[10px] font-normal normal-case text-indigo-500">{notaSel ? "1 vinculada" : `${candidatas.sug.length} sugestão(ões)`}</span>
          </summary>
          <div className="space-y-1.5 mt-2">
          {notaSel ? (
            <div className="flex items-center justify-between gap-2 text-[13px] bg-white dark:bg-gray-900 rounded-lg border border-indigo-200 dark:border-indigo-800 px-2.5 py-1.5">
              <span className="min-w-0"><strong className="text-gray-900 dark:text-gray-100">{notaSel.emissor || "NF"}</strong> <span className="text-gray-500">· nº {notaSel.numeroNota || "—"} · {fmtD(notaSel.dataEmissao || notaSel.recebidoEm)}{notaSel.valorTotal != null ? ` · R$ ${notaSel.valorTotal.toFixed(2)}` : ""}</span></span>
              <button type="button" onClick={() => setNotaId(null)} className="shrink-0 text-[11px] text-rose-500 hover:underline">desvincular</button>
            </div>
          ) : (
            <>
              {candidatas.sug.length === 0
                ? <div className="text-[12px] text-gray-500">Nenhuma nota do fornecedor "{pedido.fornecedorNomeSnapshot}" emitida após o pedido. Veja as opções abaixo ou confirme sem NF.</div>
                : candidatas.sug.map(n => (
                  <button key={n.id} type="button" onClick={() => aplicarNota(n)} className="w-full text-left text-[13px] bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-800 hover:border-indigo-300 px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="min-w-0"><strong>{n.emissor || "NF"}</strong> <span className="text-gray-500">· nº {n.numeroNota || "—"} · {fmtD(n.dataEmissao || n.recebidoEm)}{n.valorTotal != null ? ` · R$ ${n.valorTotal.toFixed(2)}` : ""}</span></span>
                    <span className="shrink-0 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">é esta ›</span>
                  </button>
                ))}

              {/* Dois botões (largura completa): notas anteriores ao pedido / outro fornecedor */}
              {(candidatas.anteriores.length > 0 || candidatas.resto.length > 0) && (
                <div className="flex gap-2">
                  {candidatas.anteriores.length > 0 && (
                    <button type="button" onClick={() => setVerMais(v => v === "anteriores" ? null : "anteriores")}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[12px] font-medium transition-colors ${verMais === "anteriores" ? "border-indigo-400 bg-indigo-100/70 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300" : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 hover:border-indigo-300"}`}>
                      <Clock size={13} /> Anteriores ao pedido ({candidatas.anteriores.length}) <ChevronDown size={13} className={`transition-transform ${verMais === "anteriores" ? "rotate-180" : ""}`} />
                    </button>
                  )}
                  {candidatas.resto.length > 0 && (
                    <button type="button" onClick={() => setVerMais(v => v === "resto" ? null : "resto")}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[12px] font-medium transition-colors ${verMais === "resto" ? "border-indigo-400 bg-indigo-100/70 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300" : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 hover:border-indigo-300"}`}>
                      <Store size={13} /> Outro fornecedor ({candidatas.resto.length}) <ChevronDown size={13} className={`transition-transform ${verMais === "resto" ? "rotate-180" : ""}`} />
                    </button>
                  )}
                </div>
              )}
              {verMais && (
                <div className="space-y-1 max-h-48 overflow-y-auto">
                  {(verMais === "anteriores" ? candidatas.anteriores : candidatas.resto).map(n => (
                    <button key={n.id} type="button" onClick={() => aplicarNota(n)} className="w-full text-left text-[13px] bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-800 hover:border-indigo-300 px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <span className="min-w-0"><strong>{n.emissor || "NF"}</strong> <span className="text-gray-500">· nº {n.numeroNota || "—"} · {fmtD(n.dataEmissao || n.recebidoEm)}{n.valorTotal != null ? ` · R$ ${n.valorTotal.toFixed(2)}` : ""}</span></span>
                      <span className="shrink-0 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">vincular ›</span>
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-gray-400">Opcional — dá pra confirmar o recebimento sem NF. Vincular preenche as quantidades a partir da nota e marca a baixa nos dois lados.</p>
            </>
          )}
          </div>
        </details>

        <p className="text-sm text-gray-600 dark:text-gray-400">
          Confira o que foi entregue{notaSel ? " (quantidades vieram da NF — ajuste se preciso)" : ""}. Se diferente do pedido, ajuste a quantidade.
        </p>

        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl divide-y divide-gray-100 dark:divide-gray-800">
          <div className="grid grid-cols-12 gap-2 p-2 bg-gray-50 dark:bg-gray-800/50 text-xs uppercase tracking-wider text-gray-600 dark:text-gray-400 font-semibold">
            <div className="col-span-6">Insumo</div>
            <div className="col-span-2 text-right">Pedido</div>
            <div className="col-span-3 text-right">Recebido</div>
            <div className="col-span-1 text-right">Diff</div>
          </div>
          {pedido.itens.map(it => {
            const rec = parseFloat(recebido[it.insumoId] || "0");
            const diff = isNaN(rec) ? 0 : rec - it.qtdPedida;
            return (
              <div key={it.insumoId} className="grid grid-cols-12 gap-2 p-2 items-center">
                <div className="col-span-6">
                  <div className="text-sm font-medium">{it.insumoNomeSnapshot}</div>
                  <div className="text-[10px] text-gray-500">{UNIDADES_ABREV[it.unidadeSnapshot] || UNIDADES_LABEL[it.unidadeSnapshot]}</div>
                </div>
                <div className="col-span-2 text-right text-sm">{it.qtdPedida}</div>
                <div className="col-span-3 flex justify-end">
                  <QtyStepper
                    value={parseFloat((recebido[it.insumoId] || "0").replace(",", ".")) || 0}
                    onChange={n => setRecebido(s => ({ ...s, [it.insumoId]: String(n) }))}
                    tone={diff !== 0 ? "warn" : "ok"}
                  />
                </div>
                <div className={`col-span-1 text-right text-xs font-bold ${
                  diff > 0 ? "text-blue-600" : diff < 0 ? "text-rose-600" : "text-emerald-600"
                }`}>
                  {diff > 0 ? `+${diff}` : diff}
                </div>
              </div>
            );
          })}
        </div>

        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Observação do recebimento</label>
          <textarea
            value={obs}
            onChange={(e) => setObs(e.target.value)}
            rows={2}
            placeholder="ex: Caixa 'X' veio amassada, item 'Y' substituído..."
            className="w-full mt-1 px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 resize-y"
          />
        </div>

        {divergencias > 0 ? (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            <span className="inline-flex items-center gap-1"><TriangleAlert size={14} className="shrink-0" /> <strong>{divergencias}</strong> item(ns) com divergência. Será marcado como "Recebido c/ diff".</span>
          </div>
        ) : (
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
            ✓ Tudo bate com o pedido. Será marcado como "Recebido OK".
          </div>
        )}

        {err && <div className="text-sm text-rose-600">{err}</div>}

        <div className="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-800">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={confirmar} disabled={saving}>{saving ? "..." : "✓ Confirmar recebimento"}</Button>
        </div>
      </div>
    </Modal>
  );
}
