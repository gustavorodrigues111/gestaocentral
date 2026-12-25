// ════════════════════════════════════════════════════════════════════════════
//  Encomendas — PDV em etapas pra lançar encomendas, genérico por restaurante.
//  Os produtos e os pedidos são organizados por EVENTO (ex.: "Natal 2026",
//  "Páscoa 2027"): cria o evento, cadastra os produtos com preço, e lança.
//
//  Cliente → Produtos → Retirada/Entrega (frete por rota) → Resumo →
//  Confirmação, com a comanda sempre visível ao lado.
//
//  Fonte da verdade no Firestore (encomendasRepo); numeração sequencial por
//  EVENTO em transação (não perde nem duplica). Sem PDF no Drive e sem e-mail —
//  só registra; exportação é botão (PDF da comanda / XLSX / produção).
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DateField } from "../../core/ui/DateField";
import { useParams } from "react-router-dom";
import {
  Package, ClipboardList, ChefHat, BookOpen, Settings, Plus, Minus, Trash2,
  Download, Search, Pencil, Ban, FileDown, FileText, Printer, Truck, Store, Check, Paperclip,
  ChevronLeft, ChevronRight, ChevronDown, Lock, CalendarDays, SlidersHorizontal,
} from "lucide-react";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { useCanAcao } from "../../core/auth/useCanAcao";
import { useTabPersistida } from "../../core/hooks/useTabPersistida";
import { PageContainer } from "../../core/ui/PageContainer";
import { Button } from "../../core/ui/Button";
import { Modal } from "../../core/ui/Modal";
import { authHeader } from "../../core/firebase/idToken";
import { buscarCep, formatarCep } from "../sites/cepHelper";
import type {
  Encomenda, EncomendaCatalogoItem, EncomendaConfig, EncomendaEvento, EncomendaItem, EncomendaModo, EncomendaOpcaoPreco, EncomendaRascunho, EncomendaStatus,
} from "../../core/types";
import { ENCOMENDA_STATUS, ENCOMENDA_STATUS_LABEL, ENCOMENDA_FORMA_PAGAMENTO, ENCOMENDA_FORMA_PAGAMENTO_LABEL } from "../../core/types";
import type { EncomendaFormaPagamento, EncomendaDescontoTipo } from "../../core/types";
import { ref as storageRef, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { storage } from "../../core/firebase/config";
import * as repo from "./encomendasRepo";
import { CATALOGO_SEED } from "./catalogoSeed";
import { calcularFrete, configComDefaults } from "./frete";
import { exportarEncomendasXLSX, exportarPedidoPDF, exportarProducaoPDF, type LinhaProducao } from "./exportEncomendas";

// ── Helpers ──────────────────────────────────────────────────────────────
const brl = (v?: number | null) => v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtData = (s?: string) => s ? s.split("-").reverse().join("/") : "";
const fq = (q: number, un: string) => un === "kg" ? `${String(q).replace(".", ",")} kg` : String(q);
const parseNum = (v: string): number | null => { const n = parseFloat(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// Rótulo de preço do card do produto (lida com opções de preço).
function precoCard(i: EncomendaCatalogoItem): string {
  const ops = (i.opcoes || []).filter(o => o.nome.trim());
  if (ops.length > 0) {
    const precos = ops.map(o => o.preco).filter((p): p is number => p != null);
    if (precos.length === 0) return `${ops.length} opções · a definir`;
    const min = Math.min(...precos);
    return `a partir de ${brl(min)}${precos.length < ops.length ? "" : ""}`;
  }
  return i.preco == null ? "a definir" : brl(i.preco) + (i.unidade === "kg" ? " /kg" : "");
}

const INP = "w-full h-9 px-3 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm";
const LBL = "text-xs font-semibold text-gray-600 dark:text-gray-400";

type Me = { id: string; nome?: string };

// Input decimal "à prova de vírgula": mantém o texto digitado (não engole a
// vírgula ao reconverter o número de volta pra string a cada tecla).
function NumInput({ value, onChange, className, placeholder }: {
  value: number | null; onChange: (n: number | null) => void; className?: string; placeholder?: string;
}) {
  const [txt, setTxt] = useState(value == null ? "" : String(value).replace(".", ","));
  useEffect(() => {
    if (parseNum(txt) !== value && !(value == null && txt.trim() === "")) {
      setTxt(value == null ? "" : String(value).replace(".", ","));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input inputMode="decimal" className={className} placeholder={placeholder}
      value={txt} onChange={e => { setTxt(e.target.value); onChange(parseNum(e.target.value)); }} />
  );
}

// Linha de desconto (percentual ou R$) usada na comanda e no resumo.
function DescontoRow({ tipo, setTipo, input, setInput, desconto }: {
  tipo: EncomendaDescontoTipo; setTipo: (t: EncomendaDescontoTipo) => void;
  input: number | null; setInput: (n: number | null) => void; desconto: number;
}) {
  const btn = (t: EncomendaDescontoTipo, label: string) => (
    <button type="button" onClick={() => setTipo(t)}
      className={`px-2 h-7 text-xs font-semibold ${tipo === t ? "bg-indigo-600 text-white" : "text-gray-500"}`}>{label}</button>
  );
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
        Desconto
        <span className="inline-flex rounded-md border border-gray-300 dark:border-gray-700 overflow-hidden">{btn("valor", "R$")}{btn("percent", "%")}</span>
        <NumInput value={input} onChange={setInput} className="h-7 w-16 px-2 text-right border border-gray-300 dark:border-gray-700 rounded bg-white dark:bg-gray-900" placeholder={tipo === "percent" ? "0" : "0,00"} />
      </span>
      <b className={desconto > 0 ? "text-red-600" : ""}>{desconto > 0 ? `− ${brl(desconto)}` : brl(0)}</b>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Página
// ════════════════════════════════════════════════════════════════════════════
export function EncomendasPage() {
  const { rid: ridParam } = useParams<{ rid: string }>();
  const rid = ridParam || "";
  const { pessoa } = useAuth();
  const { activeRestaurant } = useRestaurant();
  const { can, canModulo, loading: permLoading } = useCanAcao(rid);

  const me: Me = { id: pessoa?.id || "", nome: pessoa?.nome };
  const restNome = activeRestaurant?.nome || "";

  const podeLancar = can("encomendas", "lancar");
  const podeVer = can("encomendas", "ver") || podeLancar || canModulo("encomendas");
  const podeEditar = can("encomendas", "editar");
  const podeCancelar = can("encomendas", "cancelar");
  const podeExcluir = can("encomendas", "excluir");
  const podeProdutos = can("encomendas", "produtos");
  const podeFrete = can("encomendas", "frete");
  const podeConfig = podeProdutos || podeFrete;
  const podeRelatorios = can("encomendas", "relatorios") || podeProdutos;
  const podeFaturamento = can("encomendas", "faturamento");

  const [eventos, setEventos] = useState<EncomendaEvento[]>([]);
  const [pedidos, setPedidos] = useState<Encomenda[]>([]);
  const [rascunhos, setRascunhos] = useState<EncomendaRascunho[]>([]);
  const [catalogo, setCatalogo] = useState<EncomendaCatalogoItem[]>([]);
  const [cfgRaw, setCfgRaw] = useState<EncomendaConfig | null>(null);
  const [editando, setEditando] = useState<Encomenda | null>(null);
  const [rascunhoEditando, setRascunhoEditando] = useState<EncomendaRascunho | null>(null);
  const [wizardAberto, setWizardAberto] = useState(false);
  const [eventoDoPedido, setEventoDoPedido] = useState<EncomendaEvento | null>(null);
  const [escolhendoEvento, setEscolhendoEvento] = useState(false);
  const [eventoAtivoId, setEventoAtivoId] = useState<string>(() => { try { return localStorage.getItem(`encomendas:evt:${rid}`) || ""; } catch { return ""; } });

  useEffect(() => {
    if (!rid) return;
    const u0 = repo.ouvirEventos(rid, setEventos);
    const u1 = repo.ouvirEncomendas(rid, setPedidos);
    const u2 = repo.ouvirCatalogo(rid, setCatalogo);
    const u3 = repo.ouvirConfig(rid, setCfgRaw);
    const u4 = repo.ouvirRascunhos(rid, setRascunhos);
    return () => { u0(); u1(); u2(); u3(); u4(); };
  }, [rid]);

  // Garante um evento ativo selecionado (default: 1º evento ativo).
  useEffect(() => {
    if (!eventos.length) { if (eventoAtivoId) setEventoAtivoId(""); return; }
    if (!eventos.find(e => e.id === eventoAtivoId)) {
      const first = eventos.find(e => e.status === "ativo") || eventos[0];
      setEventoAtivoId(first?.id || "");
    }
  }, [eventos, eventoAtivoId]);
  useEffect(() => { try { if (eventoAtivoId) localStorage.setItem(`encomendas:evt:${rid}`, eventoAtivoId); } catch { /* noop */ } }, [eventoAtivoId, rid]);

  const cfg = useMemo(() => configComDefaults(cfgRaw, rid), [cfgRaw, rid]);
  const eventosAtivos = useMemo(() => eventos.filter(e => e.status === "ativo"), [eventos]);
  const eventoAtivo = eventos.find(e => e.id === eventoAtivoId) || null;
  const pedidosEvento = useMemo(() => pedidos.filter(p => p.eventoId === eventoAtivoId), [pedidos, eventoAtivoId]);
  const rascunhosEvento = useMemo(() => rascunhos.filter(r => r.eventoId === eventoAtivoId), [rascunhos, eventoAtivoId]);

  const abas: Aba[] = [];
  if (podeVer) abas.push("pedidos");
  if (podeVer) abas.push("producao");
  if (podeConfig) abas.push("config");

  const [tab, setTab] = useTabPersistida<Aba>("encomendas", "pedidos", ["pedidos", "producao", "config"]);
  const abaEfetiva = abas.includes(tab) ? tab : (abas[0] || "pedidos");

  if (permLoading) {
    return <PageContainer><div className="py-16 text-center text-sm text-gray-500">Carregando…</div></PageContainer>;
  }
  if (!podeVer && !podeLancar) {
    return (
      <PageContainer>
        <div className="max-w-md mx-auto py-16 text-center space-y-3">
          <div className="flex justify-center text-gray-400"><Lock size={36} /></div>
          <p className="font-medium text-gray-700 dark:text-gray-300">Sem acesso a Encomendas</p>
          <p className="text-sm text-gray-500">Peça pro administrador liberar este módulo no seu perfil de acesso.</p>
        </div>
      </PageContainer>
    );
  }

  const pedCount = pedidosEvento.filter(p => p.status !== "cancelado").length;
  const catForEvento = (evId: string) => catalogo.filter(c => c.eventoId === evId);

  const fecharWizard = () => { setWizardAberto(false); setEditando(null); setRascunhoEditando(null); setEventoDoPedido(null); };
  const abrirEdicao = (p: Encomenda) => {
    const ev = eventos.find(e => e.id === p.eventoId) || eventoAtivo;
    if (!ev) return;
    setEditando(p); setRascunhoEditando(null); setEventoDoPedido(ev); setWizardAberto(true);
  };
  const abrirRascunho = (r: EncomendaRascunho) => {
    const ev = eventos.find(e => e.id === r.eventoId);
    if (!ev) return;
    setEventoAtivoId(ev.id);
    setRascunhoEditando(r); setEditando(null); setEventoDoPedido(ev); setWizardAberto(true);
  };
  const iniciarNovo = () => {
    setEditando(null); setRascunhoEditando(null);
    if (eventosAtivos.length > 1) { setEscolhendoEvento(true); return; }
    const ev = eventosAtivos[0] || eventoAtivo;
    if (!ev) return;
    setEventoAtivoId(ev.id); setEventoDoPedido(ev); setWizardAberto(true);
  };
  const escolherEventoPedido = (ev: EncomendaEvento) => {
    setEscolhendoEvento(false); setEventoAtivoId(ev.id); setEventoDoPedido(ev); setWizardAberto(true);
  };

  return (
    <PageContainer className="space-y-4">
      <div className="flex items-center gap-1 border-b border-gray-200 dark:border-gray-800 overflow-x-auto overflow-y-hidden whitespace-nowrap">
        {podeVer && <TabBtn atual={abaEfetiva} k="pedidos" set={setTab} icon={<ClipboardList size={15} />} label={`Pedidos${pedCount ? ` (${pedCount})` : ""}`} />}
        {podeVer && <TabBtn atual={abaEfetiva} k="producao" set={setTab} icon={<ChefHat size={15} />} label="Produção" />}
        {podeConfig && <TabBtn atual={abaEfetiva} k="config" set={setTab} icon={<Settings size={15} />} label="Config" />}
      </div>

      {abaEfetiva === "pedidos" && podeVer && (
        wizardAberto && eventoDoPedido ? (
          <div className="space-y-3">
            <button type="button" className="text-sm text-gray-500 hover:text-indigo-600 inline-flex items-center gap-1" onClick={fecharWizard}>
              <ChevronLeft size={16} /> Voltar pros pedidos
            </button>
            <WizardNovo
              key={editando?.id || rascunhoEditando?.id || `novo-${eventoDoPedido.id}`}
              rid={rid} me={me} restNome={restNome} catalogo={catForEvento(eventoDoPedido.id)} cfg={cfg} evento={eventoDoPedido}
              edit={editando} draft={rascunhoEditando}
              onCancelEdit={fecharWizard}
              onSalvo={fecharWizard}
            />
          </div>
        ) : (
          <HomePedidos
            rid={rid} me={me} restNome={restNome}
            eventos={eventos} eventosAtivos={eventosAtivos} eventoAtivo={eventoAtivo} eventoAtivoId={eventoAtivoId} onSelEvento={setEventoAtivoId}
            pedidos={pedidosEvento} rascunhos={rascunhosEvento}
            podeLancar={podeLancar} podeEditar={podeEditar} podeCancelar={podeCancelar} podeExcluir={podeExcluir} podeRelatorios={podeRelatorios} podeFaturamento={podeFaturamento} podeProdutos={podeProdutos} podeConfig={podeConfig}
            onNovo={iniciarNovo} onEditar={abrirEdicao} onAbrirRascunho={abrirRascunho} onIrConfig={() => setTab("config")}
          />
        )
      )}

      {abaEfetiva === "producao" && podeVer && (
        !eventoAtivo ? <SemEvento podeConfig={podeConfig} onIr={() => setTab("config")} /> :
        <ProducaoTab pedidos={pedidosEvento} restNome={restNome} dataPadrao={eventoAtivo.dataPadrao || todayIso()} podeRelatorios={podeRelatorios} />
      )}

      {abaEfetiva === "config" && podeConfig && (
        <ConfigHub
          rid={rid} me={me} eventos={eventos} catalogo={catalogo} cfg={cfg}
          eventoSelId={eventoAtivoId} onSelEvento={setEventoAtivoId}
          podeProdutos={podeProdutos} podeFrete={podeFrete}
        />
      )}

      {escolhendoEvento && (
        <Modal title="Para qual evento?" onClose={() => setEscolhendoEvento(false)} maxWidth="max-w-sm">
          <p className="text-sm text-gray-500 mb-3">Há mais de um evento em andamento. Escolha onde lançar este pedido:</p>
          <div className="space-y-2">
            {eventosAtivos.map(ev => (
              <button key={ev.id} type="button" onClick={() => escolherEventoPedido(ev)}
                className="w-full flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-800 px-3 py-2.5 text-left hover:border-indigo-400">
                <CalendarDays size={16} className="text-indigo-500" /> <span className="font-medium text-sm">{ev.nome}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </PageContainer>
  );
}

type Aba = "pedidos" | "producao" | "config";

function TabBtn({ atual, k, set, icon, label }: { atual: Aba; k: Aba; set: (a: Aba) => void; icon: ReactNode; label: string }) {
  return (
    <button type="button" onClick={() => set(k)}
      className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px inline-flex items-center gap-1.5 ${atual === k ? "border-indigo-600 text-indigo-700 dark:text-indigo-300" : "border-transparent text-gray-500"}`}>
      {icon} {label}
    </button>
  );
}

function SemEvento({ podeConfig, onIr }: { podeConfig: boolean; onIr: () => void }) {
  return (
    <div className="max-w-md mx-auto py-14 text-center space-y-3">
      <div className="flex justify-center text-gray-400"><CalendarDays size={34} /></div>
      <p className="font-medium text-gray-700 dark:text-gray-300">Nenhum evento selecionado</p>
      <p className="text-sm text-gray-500">Crie um evento (ex.: "Natal 2026") e cadastre os produtos com preço na aba Config.</p>
      {podeConfig && <Button onClick={onIr}>Ir pra Config</Button>}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Wizard de novo/editar pedido
// ════════════════════════════════════════════════════════════════════════════
function WizardNovo(props: {
  rid: string; me: Me; restNome: string; catalogo: EncomendaCatalogoItem[]; cfg: EncomendaConfig; evento: EncomendaEvento;
  edit: Encomenda | null; draft?: EncomendaRascunho | null; onCancelEdit: () => void; onSalvo: (p: Encomenda) => void;
}) {
  const { rid, me, restNome, catalogo, cfg, evento, edit } = props;
  const draft = edit ? null : (props.draft || null);
  const dataInicial = edit?.data || draft?.data || evento.dataPadrao || todayIso();
  // id do rascunho desta sessão de wizard (não usado quando editando pedido real)
  const [draftId] = useState<string>(() => edit ? "" : (draft?.id || repo.uid()));

  const [passo, setPasso] = useState(draft?.passo || 1);
  const [finalizado, setFinalizado] = useState<Encomenda | null>(null);
  const [iniciado, setIniciado] = useState(!!edit || !!draft);
  const [telInicial, setTelInicial] = useState("");
  const [buscandoCliente, setBuscandoCliente] = useState(false);
  const [clienteOrigem, setClienteOrigem] = useState<"reservas" | "eventos" | null>(null);

  // Cliente
  const [nome, setNome] = useState(edit?.cliente.nome || draft?.cliente?.nome || "");
  const [tel, setTel] = useState(edit?.cliente.telefone || draft?.cliente?.telefone || "");
  const [email, setEmail] = useState(edit?.cliente.email || draft?.cliente?.email || "");
  const [obs, setObs] = useState(edit?.cliente.obs || draft?.cliente?.obs || "");

  // Carrinho
  const [cart, setCart] = useState<EncomendaItem[]>((edit?.itens || draft?.itens || []).map(i => ({ ...i })));

  // Entrega
  const [modo, setModo] = useState<EncomendaModo>(edit?.modo || draft?.modo || "retirada");
  const [data, setData] = useState(dataInicial);
  const [hora, setHora] = useState(edit?.hora || draft?.hora || "");
  const [cep, setCep] = useState(edit?.endereco?.cep || draft?.endereco?.cep || "");
  const [rua, setRua] = useState(edit?.endereco?.rua || draft?.endereco?.rua || "");
  const [numero, setNumero] = useState(edit?.endereco?.numero || draft?.endereco?.numero || "");
  const [comp, setComp] = useState(edit?.endereco?.complemento || draft?.endereco?.complemento || "");
  const [bairro, setBairro] = useState(edit?.endereco?.bairro || draft?.endereco?.bairro || "");
  const [cidade, setCidade] = useState(edit?.endereco?.cidade || draft?.endereco?.cidade || "");
  const [uf, setUf] = useState(edit?.endereco?.uf || draft?.endereco?.uf || "");

  // Frete
  const [kmRota, setKmRota] = useState<number | null>(edit?.frete?.kmRota ?? draft?.frete?.kmRota ?? null);
  const [freteManual, setFreteManual] = useState<boolean>(edit?.frete?.manual ?? draft?.frete?.manual ?? false);
  const [freteMsg, setFreteMsg] = useState("");
  const [calculandoFrete, setCalculandoFrete] = useState(false);
  const [cobradoOverride, setCobradoOverride] = useState<number | null>(
    edit?.frete?.motivoAjuste ? (edit?.frete?.cobrado ?? null) : (draft?.frete?.cobradoOverride ?? null));
  const [motivoAjuste, setMotivoAjuste] = useState(edit?.frete?.motivoAjuste || draft?.frete?.motivoAjuste || "");

  // Desconto (percentual ou valor)
  const [descontoTipo, setDescontoTipo] = useState<EncomendaDescontoTipo>(edit?.descontoTipo || draft?.descontoTipo || "valor");
  const [descontoInput, setDescontoInput] = useState<number | null>(edit?.descontoInput ?? draft?.descontoInput ?? null);

  const [busca, setBusca] = useState("");
  const [catSel, setCatSel] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [addDe, setAddDe] = useState<EncomendaCatalogoItem | null>(null);

  // Auto-salva o rascunho (debounce) enquanto houver algo digitado e o pedido
  // não tiver sido finalizado — assim nada se perde se o atendente sair no meio.
  useEffect(() => {
    if (!draftId || finalizado || !iniciado) return;
    if (!(nome.trim() || tel.trim() || cart.length > 0)) return;
    const t = setTimeout(() => {
      void repo.salvarRascunho({
        id: draftId, restaurantId: rid, eventoId: evento.id, eventoNome: evento.nome,
        cliente: { nome: nome.trim() || undefined, telefone: tel.trim() || undefined, email: email.trim() || undefined, obs: obs.trim() || undefined },
        itens: cart,
        modo, data, hora: hora || undefined,
        endereco: modo === "entrega" ? { cep, rua, numero, complemento: comp, bairro, cidade, uf } : null,
        frete: { kmRota, manual: freteManual, cobradoOverride, motivoAjuste: motivoAjuste || undefined },
        descontoTipo, descontoInput,
        passo,
        criadoEm: draft?.criadoEm || new Date().toISOString(),
        criadoPor: draft?.criadoPor || me.id, criadoPorNome: draft?.criadoPorNome || me.nome,
        atualizadoEm: new Date().toISOString(),
      });
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nome, tel, email, obs, cart, modo, data, hora, cep, rua, numero, comp, bairro, cidade, uf, kmRota, freteManual, cobradoOverride, motivoAjuste, descontoTipo, descontoInput, passo, iniciado, finalizado]);

  // Calcula o frete por rota AUTOMATICAMENTE assim que o endereço de entrega
  // tem CEP + rua + número — sem botão. Re-calcula (debounce) quando o endereço muda.
  useEffect(() => {
    if (modo !== "entrega") return;
    if (!(cep.trim() && rua.trim() && numero.trim())) return;
    const t = setTimeout(() => { void calcularFreteApi(); }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo, cep, rua, numero, bairro, cidade, uf]);

  const fcalc = useMemo(() => calcularFrete(kmRota, cfg), [kmRota, cfg]);
  const freteCobrado = modo === "entrega" ? (cobradoOverride != null ? cobradoOverride : fcalc.valor) : 0;
  const subtotal = useMemo(() => cart.reduce((s, l) => s + (l.preco || 0) * l.qtd, 0), [cart]);
  const desconto = useMemo(() => {
    const v = descontoInput ?? 0;
    if (v <= 0) return 0;
    const bruto = descontoTipo === "percent" ? subtotal * (v / 100) : v;
    return Math.min(Math.max(0, +bruto.toFixed(2)), subtotal);
  }, [descontoInput, descontoTipo, subtotal]);
  const total = Math.max(0, subtotal - desconto) + freteCobrado;

  const categorias = useMemo(() => {
    const seen = new Set<string>(); const out: string[] = [];
    for (const i of catalogo) { if (i.ativo && !seen.has(i.categoria)) { seen.add(i.categoria); out.push(i.categoria); } }
    return out;
  }, [catalogo]);
  const catAtiva = catSel || categorias[0] || "";

  const itensVisiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const base = catalogo.filter(i => i.ativo);
    if (q) return base.filter(i => i.nome.toLowerCase().includes(q));
    return base.filter(i => i.categoria === catAtiva);
  }, [catalogo, busca, catAtiva]);

  function addItem(i: EncomendaCatalogoItem) {
    setErro("");
    const ops = (i.opcoes || []).filter(o => o.nome.trim());
    // kg ou com opções → passa pelo modal (escolher opção e/ou kg).
    if (ops.length > 0 || i.unidade === "kg") { setAddDe(i); return; }
    adicionarLinha(i, null, 1);
  }
  function adicionarLinha(i: EncomendaCatalogoItem, opcao: EncomendaOpcaoPreco | null, qtd: number) {
    setErro("");
    const preco = opcao ? opcao.preco : i.preco;
    const opNome = opcao?.nome.trim() || undefined;
    setCart(prev => {
      const ex = prev.find(l => l.itemId === i.id && (l.opcao || undefined) === opNome);
      if (ex) return prev.map(l => (l.itemId === i.id && (l.opcao || undefined) === opNome)
        ? { ...l, qtd: i.unidade === "kg" ? +(l.qtd + qtd).toFixed(2) : l.qtd + qtd } : l);
      return [...prev, { itemId: i.id, nome: i.nome, opcao: opNome, unidade: i.unidade, qtd, preco, porKg: i.unidade === "kg", destaque: i.destaque }];
    });
    setAddDe(null);
  }
  function addAvulso(n: string, p: number | null) {
    if (!n.trim()) return;
    setCart(prev => [...prev, { nome: n.trim(), unidade: "un", qtd: 1, preco: p }]);
  }
  function setLinha(idx: number, patch: Partial<EncomendaItem>) {
    setCart(prev => prev.map((l, k) => k === idx ? { ...l, ...patch } : l));
  }
  function removeLinha(idx: number) { setCart(prev => prev.filter((_, k) => k !== idx)); }

  async function lookupCep() {
    const e = await buscarCep(cep);
    if (!e) { setFreteMsg("CEP não encontrado — preencha o endereço à mão."); return; }
    setRua(e.logradouro); setBairro(e.bairro); setCidade(e.cidade); setUf(e.uf);
    setCep(formatarCep(e.cep));
  }

  async function calcularFreteApi() {
    setFreteMsg(""); setCalculandoFrete(true);
    try {
      const destino = [rua && `${rua}, ${numero}`, bairro, cidade && `${cidade}/${uf}`, cep && `CEP ${cep}`].filter(Boolean).join(", ");
      const resp = await fetch("/api/encomendas-frete", {
        method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ origem: cfg.origemEndereco, destino }),
      });
      const j = await resp.json() as { disponivel?: boolean; km?: number; motivo?: string };
      if (j.disponivel && typeof j.km === "number") {
        setKmRota(j.km); setFreteManual(false); setFreteMsg("");
      } else {
        setFreteManual(true); setFreteMsg(j.motivo || "Cálculo automático indisponível — informe o km à mão.");
      }
    } catch {
      setFreteManual(true); setFreteMsg("Não deu pra calcular automático — informe o km à mão.");
    } finally { setCalculandoFrete(false); }
  }

  function validar(p: number): string {
    if (p === 1) { if (!nome.trim()) return "Falta o nome do cliente."; if (!tel.trim()) return "Falta o telefone."; }
    if (p === 2) { if (cart.length === 0) return "Adicione pelo menos um produto."; }
    if (p === 3) {
      if (!data || !hora) return "Falta a data ou o horário.";
      if (modo === "entrega") {
        if (!cep.trim() || !rua.trim() || !numero.trim()) return "Falta o CEP, a rua ou o número.";
        if (fcalc.foraDeArea && cobradoOverride == null) return `Acima de ${cfg.freteMaxKm} km de rota: combine a entrega com o gerente ou informe o frete à mão abaixo.`;
      }
    }
    return "";
  }
  function ir(p: number) {
    if (p > passo) { for (let k = passo; k < p; k++) { const e = validar(k); if (e) { setErro(e); setPasso(k); return; } } }
    setErro(""); setPasso(p);
    try { window.scrollTo({ top: 0 }); } catch { /* noop */ }
  }

  async function finalizar() {
    const e = validar(1) || validar(2) || validar(3);
    if (e) { setErro(e); return; }
    setSalvando(true); setErro("");
    try {
      const endereco = modo === "entrega" ? { cep, rua, numero, complemento: comp, bairro, cidade, uf } : null;
      const frete = {
        kmRota: modo === "entrega" ? fcalc.km : null,
        kmMargem: modo === "entrega" ? fcalc.kmMargem : null,
        calculado: modo === "entrega" && !fcalc.pendente ? fcalc.valor : null,
        cobrado: freteCobrado,
        motivoAjuste: cobradoOverride != null ? (motivoAjuste || "ajuste manual") : null,
        manual: modo === "entrega" ? freteManual : false,
        foraDeArea: fcalc.foraDeArea,
      };
      const dados = {
        cliente: { nome: nome.trim(), telefone: tel.trim(), email: email.trim() || undefined, obs: obs.trim() || undefined },
        itens: cart.map(l => ({ ...l })),
        modo, data, hora, endereco, frete, subtotal,
        descontoTipo: desconto > 0 ? descontoTipo : null,
        descontoInput: desconto > 0 ? (descontoInput ?? null) : null,
        desconto: desconto > 0 ? desconto : null,
        total,
        pago: edit?.pago ?? false, formaPagamento: edit?.formaPagamento ?? null,
      };
      if (edit) {
        await repo.atualizarEncomenda(edit.id, dados, { em: new Date().toISOString(), porId: me.id, porNome: me.nome, acao: "Pedido editado" });
        props.onSalvo({ ...edit, ...dados } as Encomenda);
      } else {
        const ped = await repo.criarEncomenda(rid, { id: evento.id, nome: evento.nome }, dados, me);
        if (draftId) void repo.excluirRascunho(draftId);
        setFinalizado(ped);
      }
    } catch (err) {
      setErro(err instanceof Error ? `Não deu pra salvar: ${err.message}` : "Não deu pra salvar. Tente de novo.");
    } finally { setSalvando(false); }
  }

  if (finalizado) {
    const p = finalizado;
    return (
      <div className="max-w-md mx-auto py-10 text-center space-y-4">
        <div className="flex justify-center"><div className="h-14 w-14 rounded-full bg-green-100 dark:bg-green-900/40 flex items-center justify-center"><Check size={30} className="text-green-600 dark:text-green-400" /></div></div>
        <div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">Pedido nº {p.num} registrado</h2>
          <p className="text-sm text-gray-500 mt-1">{evento.nome} · {p.cliente.nome} · {fmtData(p.data)} às {p.hora} · {brl(p.total)}</p>
        </div>
        <ul className="text-left text-sm text-gray-600 dark:text-gray-400 space-y-1 max-w-xs mx-auto">
          <li className="flex items-center gap-2"><Check size={14} className="text-green-500" /> Salvo na lista de pedidos</li>
          <li className="flex items-center gap-2"><Check size={14} className="text-green-500" /> Numeração sequencial garantida</li>
        </ul>
        <div className="flex flex-col sm:flex-row gap-2 justify-center pt-2">
          <Button variant="secondary" onClick={() => void exportarPedidoPDF(p, restNome)}><FileDown size={16} /> Exportar PDF do pedido</Button>
          <Button onClick={() => props.onSalvo(p)}>Ver pedidos</Button>
        </div>
        <button type="button" className="text-sm text-indigo-600 hover:underline" onClick={() => {
          setFinalizado(null); setIniciado(false); setPasso(1);
          setNome(""); setTel(""); setEmail(""); setObs(""); setCart([]); setTelInicial("");
          setClienteOrigem(null); setModo("retirada"); setData(dataInicial); setHora("");
          setCep(""); setRua(""); setNumero(""); setComp(""); setBairro(""); setCidade(""); setUf("");
          setKmRota(null); setFreteManual(false); setFreteMsg(""); setCobradoOverride(null); setMotivoAjuste(""); setErro("");
        }}>Lançar outro pedido</button>
      </div>
    );
  }

  async function comecar() {
    const fone = telInicial.trim();
    setClienteOrigem(null);
    if (fone) {
      setTel(fone);
      setBuscandoCliente(true);
      try {
        const achado = await repo.buscarClientePorTelefone(rid, fone);
        if (achado) {
          if (!nome.trim()) setNome(achado.nome);
          if (achado.email && !email.trim()) setEmail(achado.email);
          setClienteOrigem(achado.origem);
        }
      } finally { setBuscandoCliente(false); }
    }
    setPasso(1);
    setIniciado(true);
  }

  // Tela inicial: começa com o WhatsApp do cliente (puxa o nome se já existe
  // em Reservas ou Eventos) e um botão grande de Novo pedido.
  if (!iniciado) {
    return (
      <div className="max-w-md mx-auto py-10 sm:py-14 space-y-5 text-center">
        <div className="flex justify-center"><div className="h-14 w-14 rounded-2xl bg-indigo-100 dark:bg-indigo-900/40 grid place-items-center"><Package size={28} className="text-indigo-600 dark:text-indigo-300" /></div></div>
        <div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Novo pedido</h2>
          <p className="text-sm text-gray-500 mt-1">Evento: <b>{evento.nome}</b></p>
        </div>
        <div className="text-left space-y-1.5">
          <label className={LBL}>WhatsApp do cliente</label>
          <input className={`${INP} h-11 text-base`} inputMode="tel" autoFocus value={telInicial}
            onChange={e => setTelInicial(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") void comecar(); }}
            placeholder="11 90000-0000" />
          <p className="text-xs text-gray-500">Se o cliente já reservou ou fez evento, o nome vem preenchido. Pode deixar vazio e preencher depois.</p>
        </div>
        <Button className="w-full h-11 text-base justify-center" onClick={() => void comecar()} disabled={buscandoCliente}>
          {buscandoCliente ? "Buscando cliente…" : <><Plus size={18} /> Começar pedido</>}
        </Button>
      </div>
    );
  }

  const passos = [
    { n: 1, label: "Cliente" }, { n: 2, label: "Produtos" },
    { n: 3, label: "Retirada/Entrega" }, { n: 4, label: "Resumo" },
  ];

  return (
    <div className="space-y-4">
      {edit && (
        <div className="flex items-center justify-between text-sm bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2">
          <span className="text-amber-800 dark:text-amber-300">Editando o pedido nº {edit.num}</span>
          <button type="button" className="text-amber-700 hover:underline" onClick={props.onCancelEdit}>Cancelar edição</button>
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        {passos.map(s => (
          <button key={s.n} type="button" onClick={() => s.n <= passo ? ir(s.n) : undefined}
            className={`flex-1 min-w-[130px] flex items-center gap-2 border rounded-xl px-3 py-2 text-left text-sm ${passo === s.n ? "border-indigo-500 font-semibold" : "border-gray-200 dark:border-gray-800"} ${s.n > passo ? "opacity-50" : ""}`}>
            <span className={`h-6 w-6 shrink-0 rounded-full grid place-items-center text-xs font-bold ${s.n < passo ? "bg-green-500 text-white" : passo === s.n ? "bg-indigo-600 text-white" : "bg-gray-100 dark:bg-gray-800"}`}>{s.n < passo ? "✓" : s.n}</span>
            {s.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        <div className="min-w-0 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-4">
          {erro && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</div>}

          {passo === 1 && (
            <div className="space-y-3">
              <h3 className="font-bold text-gray-900 dark:text-gray-100">Dados do cliente</h3>
              {clienteOrigem && (
                <div className="text-sm bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 rounded-lg px-3 py-2 text-green-800 dark:text-green-300 inline-flex items-center gap-1.5">
                  <Check size={15} /> Cliente encontrado em {clienteOrigem === "reservas" ? "Reservas" : "Eventos"} — nome preenchido.
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><label className={LBL}>Telefone (WhatsApp)*</label><input className={INP} inputMode="tel" value={tel} onChange={e => setTel(e.target.value)} placeholder="11 90000-0000" /></div>
                <div><label className={LBL}>Nome*</label><input className={INP} value={nome} onChange={e => setNome(e.target.value)} /></div>
              </div>
              <div><label className={LBL}>E-mail</label><input className={INP} type="email" value={email} onChange={e => setEmail(e.target.value)} /></div>
              <div><label className={LBL}>Observações</label><textarea className={`${INP} h-auto py-2`} rows={2} value={obs} onChange={e => setObs(e.target.value)} placeholder="Alergias, recados, quem retira" /></div>
              <div className="flex justify-end"><Button onClick={() => ir(2)}>Produtos <ChevronRight size={16} /></Button></div>
            </div>
          )}

          {passo === 2 && (
            <div className="space-y-3">
              <h3 className="font-bold text-gray-900 dark:text-gray-100">Produtos</h3>
              {catalogo.length === 0 && <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Este evento ainda não tem produtos. Cadastre na aba <b>Catálogo</b> ou use o item avulso abaixo.</div>}
              {!busca && categorias.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {categorias.map(c => (
                    <button key={c} type="button" onClick={() => { setCatSel(c); setBusca(""); }}
                      className={`shrink-0 px-3 h-9 rounded-full border text-sm whitespace-nowrap ${c === catAtiva ? "bg-indigo-600 text-white border-indigo-600" : "border-gray-300 dark:border-gray-700"}`}>{c}</button>
                  ))}
                </div>
              )}
              <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input className={`${INP} pl-9`} value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar no cardápio" /></div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {itensVisiveis.map(i => (
                  <button key={i.id} type="button" onClick={() => addItem(i)}
                    className={`text-left rounded-lg border p-2.5 min-h-[80px] flex flex-col gap-1 hover:border-indigo-400 ${i.destaque ? "bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900" : "border-gray-200 dark:border-gray-800"}`}>
                    <span className="font-semibold text-sm leading-tight">{i.nome}</span>
                    {i.info && <span className="text-[11px] text-gray-500 leading-tight">{i.info}</span>}
                    <span className="mt-auto text-sm font-bold text-indigo-700 dark:text-indigo-300">{precoCard(i)}</span>
                  </button>
                ))}
                {itensVisiveis.length === 0 && <div className="col-span-full text-sm text-gray-500 py-3">Nada encontrado. Use o item avulso.</div>}
              </div>
              <ItemAvulso onAdd={addAvulso} />
              <div className="flex justify-between"><Button variant="secondary" onClick={() => ir(1)}><ChevronLeft size={16} /> Voltar</Button><Button onClick={() => ir(3)}>Retirada/Entrega <ChevronRight size={16} /></Button></div>
            </div>
          )}

          {passo === 3 && (
            <div className="space-y-3">
              <h3 className="font-bold text-gray-900 dark:text-gray-100">Retirada ou entrega</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" onClick={() => setModo("retirada")} className={`text-left rounded-xl border p-3 ${modo === "retirada" ? "border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/20" : "border-gray-200 dark:border-gray-800"}`}>
                  <div className="flex items-center gap-2 font-semibold"><Store size={16} /> Retirada</div>
                  <div className="text-xs text-gray-500 mt-0.5">O cliente busca no restaurante</div>
                </button>
                <button type="button" onClick={() => setModo("entrega")} className={`text-left rounded-xl border p-3 ${modo === "entrega" ? "border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/20" : "border-gray-200 dark:border-gray-800"}`}>
                  <div className="flex items-center gap-2 font-semibold"><Truck size={16} /> Entrega</div>
                  <div className="text-xs text-gray-500 mt-0.5">Com frete calculado por rota</div>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><label className={LBL}>Data*</label><DateField className="w-full" value={data} onChange={e => setData(e.target.value)} /></div>
                <div><label className={LBL}>Horário*</label><input className={INP} type="time" step={900} value={hora} onChange={e => setHora(e.target.value)} /></div>
              </div>

              {modo === "entrega" && (
                <div className="space-y-3 border-t border-gray-100 dark:border-gray-800 pt-3">
                  <div className="flex gap-2 items-end">
                    <div className="flex-1"><label className={LBL}>CEP*</label><input className={INP} inputMode="numeric" value={cep} onChange={e => setCep(formatarCep(e.target.value))} placeholder="00000-000" /></div>
                    <Button variant="secondary" onClick={() => void lookupCep()}>Buscar</Button>
                  </div>
                  <div><label className={LBL}>Rua*</label><input className={INP} value={rua} onChange={e => setRua(e.target.value)} /></div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><label className={LBL}>Número*</label><input className={INP} value={numero} onChange={e => setNumero(e.target.value)} /></div>
                    <div><label className={LBL}>Complemento</label><input className={INP} value={comp} onChange={e => setComp(e.target.value)} /></div>
                    <div><label className={LBL}>Bairro</label><input className={INP} value={bairro} onChange={e => setBairro(e.target.value)} /></div>
                    <div className="grid grid-cols-[1fr_auto] gap-2">
                      <div><label className={LBL}>Cidade</label><input className={INP} value={cidade} onChange={e => setCidade(e.target.value)} /></div>
                      <div><label className={LBL}>UF</label><input className={`${INP} w-16`} value={uf} onChange={e => setUf(e.target.value)} /></div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-sm min-h-[20px]">
                    {calculandoFrete
                      ? <span className="text-gray-500">Calculando frete por rota…</span>
                      : (!freteManual && kmRota != null)
                        ? <span className="text-gray-600">Rota: <b>{kmRota.toFixed(1).replace(".", ",")} km</b></span>
                        : null}
                  </div>
                  {freteMsg && <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">{freteMsg}</div>}
                  {freteManual && (
                    <div><label className={LBL}>Km de rota (manual)</label><input className={`${INP} max-w-[160px]`} inputMode="decimal" value={kmRota == null ? "" : String(kmRota).replace(".", ",")} onChange={e => setKmRota(parseNum(e.target.value))} placeholder="ex: 6,4" /></div>
                  )}

                  {!fcalc.pendente && (
                    <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3 text-sm space-y-1">
                      <div className="flex justify-between"><span>Com margem de {Math.round(cfg.freteMargem * 100)}%</span><b>{fcalc.kmMargem?.toFixed(1).replace(".", ",")} km</b></div>
                      <div className="flex justify-between"><span>{brl(cfg.fretePorKm)} por km</span><b>{brl(fcalc.bruto)}</b></div>
                      <div className="flex justify-between text-gray-500 border-t border-gray-200 dark:border-gray-700 pt-1">
                        <span>Sugerido{fcalc.valor === cfg.freteMinimo ? " (mínimo)" : ""}{fcalc.foraDeArea ? " · acima do limite" : ""}</span>
                        <span>{brl(fcalc.valor)}</span>
                      </div>
                    </div>
                  )}

                  {/* Frete cobrado — sugerido pelo cálculo, mas editável e zerável */}
                  <div>
                    <label className={LBL}>Frete cobrado (R$)</label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <NumInput className={`${INP} max-w-[140px]`}
                        value={cobradoOverride != null ? cobradoOverride : (fcalc.pendente ? null : fcalc.valor)}
                        onChange={n => setCobradoOverride(n)}
                        placeholder={fcalc.pendente ? "0,00" : String(fcalc.valor).replace(".", ",")} />
                      <button type="button" className="text-xs px-2.5 h-9 rounded-lg border border-gray-300 dark:border-gray-700" onClick={() => setCobradoOverride(0)}>Zerar</button>
                      {cobradoOverride != null && !fcalc.pendente && (
                        <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => { setCobradoOverride(null); setMotivoAjuste(""); }}>usar sugerido ({brl(fcalc.valor)})</button>
                      )}
                    </div>
                    <div className="text-[11px] text-gray-500 mt-1">
                      {fcalc.pendente ? "Sem km calculado — digite o valor do frete (ou deixe zerado)." : "Sugerido pelo cálculo acima — você pode editar ou zerar."}
                    </div>
                    {cobradoOverride != null && (
                      <input className={`${INP} mt-2`} value={motivoAjuste} onChange={e => setMotivoAjuste(e.target.value)} placeholder="Motivo do ajuste (opcional)" />
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-between"><Button variant="secondary" onClick={() => ir(2)}><ChevronLeft size={16} /> Voltar</Button><Button onClick={() => ir(4)}>Ver resumo <ChevronRight size={16} /></Button></div>
            </div>
          )}

          {passo === 4 && (
            <div className="space-y-3">
              <h3 className="font-bold text-gray-900 dark:text-gray-100">Resumo do pedido</h3>
              <p className="text-sm text-gray-500">Evento: <b>{evento.nome}</b>. Confira com o cliente antes de finalizar.</p>
              <div className="text-sm space-y-2">
                <div><span className="text-indigo-700 dark:text-indigo-300 font-semibold">Cliente</span><div>{nome} · {tel}{email ? ` · ${email}` : ""}</div>{obs && <div className="text-gray-500">Obs.: {obs}</div>}</div>
                <div><span className="text-indigo-700 dark:text-indigo-300 font-semibold">Produtos</span>
                  <ul className="list-disc pl-5">{cart.map((l, k) => <li key={k}>{fq(l.qtd, l.unidade)} × {l.nome}{l.opcao ? ` (${l.opcao})` : ""} · {l.preco == null ? "a definir" : brl(l.preco * l.qtd)}</li>)}</ul>
                </div>
                <div><span className="text-indigo-700 dark:text-indigo-300 font-semibold">{modo === "entrega" ? "Entrega" : "Retirada"}</span>
                  <div>{fmtData(data)} às {hora}</div>
                  {modo === "entrega" && <div className="text-gray-500">{[rua && `${rua}, ${numero}`, comp, bairro, cidade && `${cidade}/${uf}`, cep && `CEP ${cep}`].filter(Boolean).join(" · ")}</div>}
                </div>
                <div className="border-t border-gray-200 dark:border-gray-700 pt-2 space-y-1">
                  <div className="flex justify-between"><span>Itens</span><b>{brl(subtotal)}</b></div>
                  <DescontoRow tipo={descontoTipo} setTipo={setDescontoTipo} input={descontoInput} setInput={setDescontoInput} desconto={desconto} />
                  {modo === "entrega" && <div className="flex justify-between"><span>Frete</span><b>{(cobradoOverride != null || !fcalc.pendente) ? brl(freteCobrado) : "a calcular"}</b></div>}
                  <div className="flex justify-between text-lg font-extrabold"><span>Total</span><span>{brl(total)}</span></div>
                </div>
              </div>
              <div className="flex justify-between"><Button variant="secondary" onClick={() => ir(3)}><ChevronLeft size={16} /> Voltar</Button><Button onClick={() => void finalizar()} disabled={salvando}>{salvando ? "Salvando…" : edit ? "Salvar alterações" : "Finalizar pedido"}</Button></div>
            </div>
          )}
        </div>

        <aside className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 xl:sticky xl:top-3 xl:max-h-[calc(100vh-5rem)] xl:overflow-y-auto">
          <h3 className="font-bold text-gray-900 dark:text-gray-100 mb-1">Comanda</h3>
          <div className="text-xs text-gray-500 mb-2 min-h-[16px]">{[nome, tel].filter(Boolean).join(" · ")}</div>
          <div className="divide-y divide-dashed divide-gray-200 dark:divide-gray-800">
            {cart.length === 0 && <div className="text-sm text-gray-400 py-3">Nenhum produto ainda.</div>}
            {cart.map((l, k) => (
              <div key={k} className="py-2.5 flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-sm">{l.nome}{l.opcao ? <span className="text-gray-500 font-normal"> · {l.opcao}</span> : ""}</div>
                  <div className="flex items-center gap-1.5 flex-wrap text-xs text-gray-500 mt-1">
                    {l.unidade === "kg" ? (
                      <NumInput value={l.qtd} onChange={n => setLinha(k, { qtd: n ?? 0 })} className="w-16 h-8 px-2 text-right border border-gray-300 dark:border-gray-700 rounded bg-white dark:bg-gray-900" />
                    ) : (
                      <span className="inline-flex items-center border border-gray-300 dark:border-gray-700 rounded">
                        <button type="button" className="w-7 h-8" onClick={() => setLinha(k, { qtd: Math.max(1, l.qtd - 1) })}><Minus size={13} className="mx-auto" /></button>
                        <span className="w-7 text-center font-semibold text-gray-800 dark:text-gray-200">{l.qtd}</span>
                        <button type="button" className="w-7 h-8" onClick={() => setLinha(k, { qtd: l.qtd + 1 })}><Plus size={13} className="mx-auto" /></button>
                      </span>
                    )}
                    <span>{l.unidade === "kg" ? "kg ×" : "×"}</span>
                    R$ <NumInput value={l.preco} onChange={n => setLinha(k, { preco: n })} placeholder="preço" className="w-16 h-8 px-2 text-right border border-gray-300 dark:border-gray-700 rounded bg-white dark:bg-gray-900" />
                    <button type="button" className="text-red-600" onClick={() => removeLinha(k)}>remover</button>
                  </div>
                </div>
                <div className="text-right font-bold text-sm whitespace-nowrap">{l.preco == null ? "a definir" : brl(l.preco * l.qtd)}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between"><span>Itens</span><span>{brl(subtotal)}</span></div>
            <DescontoRow tipo={descontoTipo} setTipo={setDescontoTipo} input={descontoInput} setInput={setDescontoInput} desconto={desconto} />
            <div className="flex justify-between"><span>Frete</span><span>{modo === "entrega" ? ((cobradoOverride != null || !fcalc.pendente) ? brl(freteCobrado) : "a calcular") : "retirada"}</span></div>
            <div className="flex justify-between text-lg font-extrabold"><span>Total</span><span>{brl(total)}</span></div>
          </div>
          {(cart.some(l => l.preco == null) || cart.some(l => l.unidade === "kg")) && (
            <div className="mt-2 text-[11px] text-gray-500">
              {cart.some(l => l.preco == null) && "Há item sem preço definido. "}
              {cart.some(l => l.unidade === "kg") && "Itens por kg: valor estimado, final sai depois de pesar."}
            </div>
          )}
        </aside>
      </div>

      {addDe && (
        <AddProdutoModal item={addDe} onClose={() => setAddDe(null)} onAdd={(opcao, qtd) => adicionarLinha(addDe, opcao, qtd)} />
      )}
    </div>
  );
}

// Modal de adicionar produto: escolhe a opção de preço (se houver) e/ou a
// quantidade de kg (se for por peso, já sugerindo a qtd pré-cadastrada).
function AddProdutoModal({ item, onAdd, onClose }: {
  item: EncomendaCatalogoItem;
  onAdd: (opcao: EncomendaOpcaoPreco | null, qtd: number) => void;
  onClose: () => void;
}) {
  const ops = (item.opcoes || []).filter(o => o.nome.trim());
  const ehKg = item.unidade === "kg";
  const sugeridos = (item.kgSugeridos && item.kgSugeridos.length ? item.kgSugeridos : (item.kgSugerido != null ? [item.kgSugerido] : []));
  const [opcaoId, setOpcaoId] = useState<string>(ops.length === 1 ? ops[0].id : "");
  const [qtd, setQtd] = useState<number | null>(ehKg ? (sugeridos[0] ?? 1) : 1);
  const opcaoSel = ops.find(o => o.id === opcaoId) || null;
  const precoRef = opcaoSel ? opcaoSel.preco : item.preco;
  const podeAdd = (ops.length === 0 || !!opcaoSel) && (qtd ?? 0) > 0;

  return (
    <Modal title={item.nome} onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-4">
        {ops.length > 0 && (
          <div className="space-y-2">
            <span className={LBL}>Opção</span>
            {ops.map(o => (
              <button key={o.id} type="button" onClick={() => setOpcaoId(o.id)}
                className={`w-full flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left ${o.id === opcaoId ? "border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/20" : "border-gray-200 dark:border-gray-800 hover:border-indigo-400"}`}>
                <span className="font-medium text-sm">{o.nome}</span>
                <span className="font-bold text-sm text-indigo-700 dark:text-indigo-300">{o.preco == null ? "a definir" : brl(o.preco) + (ehKg ? " /kg" : "")}</span>
              </button>
            ))}
          </div>
        )}

        {ehKg && (
          <div>
            <label className={LBL}>Quantos kg?</label>
            <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-gray-200 dark:border-gray-800 p-1.5">
              <button type="button" aria-label="Menos 100 g" disabled={(qtd ?? 0) <= 0.1}
                className="h-11 w-11 shrink-0 grid place-items-center rounded-lg border border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-200 disabled:opacity-40 active:scale-95"
                onClick={() => setQtd(q => Math.max(0.1, +((q ?? 0) - 0.1).toFixed(2)))}><Minus size={18} /></button>
              <div className="text-center leading-none">
                <div className="text-2xl font-extrabold tabular-nums text-gray-900 dark:text-gray-100">{String(+(qtd ?? 0).toFixed(2)).replace(".", ",")}</div>
                <div className="text-[11px] text-gray-500 mt-0.5">kg{precoRef != null && (qtd ?? 0) > 0 ? ` · ${brl(precoRef * (qtd ?? 0))}` : ""}</div>
              </div>
              <button type="button" aria-label="Mais 100 g"
                className="h-11 w-11 shrink-0 grid place-items-center rounded-lg border border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-200 active:scale-95"
                onClick={() => setQtd(q => +((q ?? 0) + 0.1).toFixed(2))}><Plus size={18} /></button>
            </div>
            {sugeridos.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {sugeridos.map(v => (
                  <button key={v} type="button" onClick={() => setQtd(v)}
                    className={`h-8 px-3 rounded-full border text-sm tabular-nums ${+(qtd ?? 0).toFixed(2) === +v.toFixed(2) ? "bg-indigo-600 text-white border-indigo-600" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>
                    {v.toFixed(2).replace(".", ",")} kg
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2 mt-2">
              <span className="text-xs text-gray-500">Digitar o peso:</span>
              <NumInput value={qtd} onChange={setQtd} className={`${INP} h-9 w-24 text-right`} placeholder="10,00" />
              <span className="text-sm text-gray-500">kg</span>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button disabled={!podeAdd} onClick={() => onAdd(opcaoSel, ehKg ? (qtd ?? 0) : 1)}>Adicionar</Button>
        </div>
      </div>
    </Modal>
  );
}

function ItemAvulso({ onAdd }: { onAdd: (nome: string, preco: number | null) => void }) {
  const [n, setN] = useState(""); const [p, setP] = useState("");
  return (
    <div className="flex flex-wrap gap-2 items-end border-t border-gray-100 dark:border-gray-800 pt-3">
      <div className="flex-1 min-w-[160px]"><label className={LBL}>Item avulso</label><input className={INP} value={n} onChange={e => setN(e.target.value)} placeholder="Nome do item" /></div>
      <div className="w-24"><label className={LBL}>Preço</label><input className={INP} inputMode="decimal" value={p} onChange={e => setP(e.target.value)} /></div>
      <Button variant="secondary" onClick={() => { onAdd(n, parseNum(p)); setN(""); setP(""); }}>Adicionar</Button>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Aba Pedidos
// ════════════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════════════
//  Home (botão Novo pedido + rascunhos + lista de pedidos do evento)
// ════════════════════════════════════════════════════════════════════════════
function HomePedidos(props: {
  rid: string; me: Me; restNome: string;
  eventos: EncomendaEvento[]; eventosAtivos: EncomendaEvento[]; eventoAtivo: EncomendaEvento | null; eventoAtivoId: string; onSelEvento: (id: string) => void;
  pedidos: Encomenda[]; rascunhos: EncomendaRascunho[];
  podeLancar: boolean; podeEditar: boolean; podeCancelar: boolean; podeExcluir: boolean; podeRelatorios: boolean; podeFaturamento: boolean; podeProdutos: boolean; podeConfig: boolean;
  onNovo: () => void; onEditar: (p: Encomenda) => void; onAbrirRascunho: (r: EncomendaRascunho) => void; onIrConfig: () => void;
}) {
  const {
    me, restNome, eventos, eventosAtivos, eventoAtivo, eventoAtivoId, onSelEvento, pedidos, rascunhos,
    podeLancar, podeEditar, podeCancelar, podeExcluir, podeRelatorios, podeFaturamento, podeProdutos, podeConfig,
    onNovo, onEditar, onAbrirRascunho, onIrConfig,
  } = props;
  const [encerrar, setEncerrar] = useState(false);

  if (eventos.length === 0) {
    return (
      <div className="max-w-md mx-auto py-14 text-center space-y-3">
        <div className="flex justify-center text-gray-400"><CalendarDays size={34} /></div>
        <p className="font-medium text-gray-700 dark:text-gray-300">Nenhum evento ainda</p>
        <p className="text-sm text-gray-500">Crie um evento (ex.: "Natal 2026") e cadastre os produtos com preço pra começar a lançar pedidos.</p>
        {podeConfig && <Button onClick={onIrConfig}>Criar evento</Button>}
      </div>
    );
  }

  // Seletor de evento só aparece quando faz sentido escolher (2+ em andamento,
  // ou o selecionado está arquivado e há outros). Caso comum (1 evento) é limpo.
  const mostraSeletor = eventosAtivos.length > 1 || (eventoAtivo?.status === "arquivado" && eventos.length > 1);

  return (
    <div className="space-y-4">
      {/* Cabeçalho do evento */}
      <div className="flex flex-wrap items-center gap-2">
        {mostraSeletor ? (
          <>
            <span className={`${LBL} inline-flex items-center gap-1.5`}><CalendarDays size={14} /> Evento</span>
            <select className={`${INP} w-auto min-w-[200px]`} value={eventoAtivoId} onChange={e => onSelEvento(e.target.value)}>
              {eventos.map(ev => <option key={ev.id} value={ev.id}>{ev.nome}{ev.status === "arquivado" ? " (encerrado)" : ""}</option>)}
            </select>
          </>
        ) : (
          <div className="inline-flex items-center gap-1.5 font-semibold text-gray-900 dark:text-gray-100">
            <CalendarDays size={16} className="text-indigo-500" /> {eventoAtivo?.nome}
            {eventoAtivo?.status === "arquivado" && <span className="text-xs font-medium text-gray-500 bg-gray-100 dark:bg-gray-800 rounded-full px-2 py-0.5">encerrado</span>}
          </div>
        )}
        {podeProdutos && eventoAtivo?.status === "ativo" && (
          <Button variant="secondary" className="ml-auto" onClick={() => setEncerrar(true)}><Check size={15} /> Encerrar evento</Button>
        )}
      </div>

      {/* Botão grande de Novo pedido */}
      {podeLancar && eventoAtivo && (
        <button type="button" onClick={onNovo}
          className="w-full flex items-center justify-center gap-2 h-14 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-base shadow-sm active:scale-[0.99] transition">
          <Plus size={22} /> Novo pedido
        </button>
      )}

      {/* Rascunhos (pedidos abandonados no meio) */}
      {rascunhos.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
            <FileText size={15} className="text-amber-500" /> Rascunhos ({rascunhos.length})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {rascunhos.map(r => <RascunhoCard key={r.id} r={r} podeLancar={podeLancar} onAbrir={() => onAbrirRascunho(r)} />)}
          </div>
        </div>
      )}

      {/* Lista de pedidos do evento */}
      <PedidosTab
        pedidos={pedidos} me={me} restNome={restNome} dataPadrao={eventoAtivo?.dataPadrao || todayIso()}
        podeEditar={podeEditar} podeCancelar={podeCancelar} podeExcluir={podeExcluir} podeRelatorios={podeRelatorios} podeFaturamento={podeFaturamento}
        onEditar={onEditar}
      />

      {encerrar && eventoAtivo && (
        <Modal title="Encerrar evento" onClose={() => setEncerrar(false)} maxWidth="max-w-sm">
          <p className="text-sm text-gray-600 dark:text-gray-300">Encerrar o evento "{eventoAtivo.nome}"? Os pedidos ficam guardados e o evento sai da frente (pode ser reaberto na aba Config). Novos pedidos deixam de ser lançados nele.</p>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setEncerrar(false)}>Voltar</Button>
            <Button onClick={() => { void repo.salvarEvento({ ...eventoAtivo, status: "arquivado" }); setEncerrar(false); }}>Encerrar</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RascunhoCard({ r, podeLancar, onAbrir }: { r: EncomendaRascunho; podeLancar: boolean; onAbrir: () => void }) {
  const [confirmarExcluir, setConfirmarExcluir] = useState(false);
  const nItens = r.itens?.length || 0;
  const subtotal = (r.itens || []).reduce((s, l) => s + (l.preco || 0) * l.qtd, 0);
  const quando = r.atualizadoEm ? new Date(r.atualizadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <div className="bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 rounded-xl p-3 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-sm truncate">{r.cliente?.nome?.trim() || r.cliente?.telefone?.trim() || "Sem nome ainda"}</span>
        <span className="shrink-0 text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/50 rounded-full px-2 py-0.5">Rascunho</span>
      </div>
      <div className="text-xs text-gray-500">{nItens ? `${nItens} ${nItens === 1 ? "item" : "itens"} · ${brl(subtotal)}` : "Sem itens ainda"}{quando ? ` · ${quando}` : ""}</div>
      <div className="flex items-center gap-1.5 pt-1">
        {podeLancar && <Button variant="secondary" className="h-8 text-xs" onClick={onAbrir}>Retomar</Button>}
        <button type="button" className="ml-auto h-8 w-8 grid place-items-center rounded border border-amber-200 dark:border-amber-900 text-red-600" title="Descartar rascunho" onClick={() => setConfirmarExcluir(true)}><Trash2 size={14} /></button>
      </div>
      {confirmarExcluir && (
        <Modal title="Descartar rascunho" onClose={() => setConfirmarExcluir(false)} maxWidth="max-w-sm">
          <p className="text-sm text-gray-600 dark:text-gray-300">Descartar este rascunho? O que foi digitado será perdido.</p>
          <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={() => setConfirmarExcluir(false)}>Voltar</Button><Button variant="danger" onClick={() => { void repo.excluirRascunho(r.id); setConfirmarExcluir(false); }}>Descartar</Button></div>
        </Modal>
      )}
    </div>
  );
}

function PedidosTab(props: {
  pedidos: Encomenda[]; me: Me; restNome: string; dataPadrao: string;
  podeEditar: boolean; podeCancelar: boolean; podeExcluir: boolean; podeRelatorios: boolean; podeFaturamento: boolean;
  onEditar: (p: Encomenda) => void;
}) {
  const { pedidos, me, restNome, podeEditar, podeCancelar, podeExcluir, podeRelatorios, podeFaturamento, onEditar } = props;
  const [busca, setBusca] = useState("");
  const [statusSel, setStatusSel] = useState<Set<EncomendaStatus>>(new Set());
  const [dataSel, setDataSel] = useState<Set<string>>(new Set());

  const datasDisp = useMemo(() => {
    const s = new Set<string>();
    for (const p of pedidos) if (p.data) s.add(p.data);
    return [...s].sort();
  }, [pedidos]);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return pedidos.filter(p =>
      (statusSel.size === 0 || statusSel.has(p.status)) &&
      (dataSel.size === 0 || dataSel.has(p.data)) &&
      (!q || (p.cliente.nome + " " + (p.cliente.telefone || "") + " nº" + p.num).toLowerCase().includes(q)));
  }, [pedidos, statusSel, dataSel, busca]);

  const toggleStatus = (s: EncomendaStatus) => setStatusSel(prev => { const n = new Set(prev); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const toggleData = (d: string) => setDataSel(prev => { const n = new Set(prev); if (n.has(d)) n.delete(d); else n.add(d); return n; });
  const temFiltro = statusSel.size > 0 || dataSel.size > 0;

  const ativos = filtrados.filter(p => p.status !== "cancelado");
  const faturamento = ativos.reduce((s, p) => s + p.total, 0);
  const entregas = ativos.filter(p => p.modo === "entrega").length;
  const semPgto = ativos.filter(p => !p.pago).length;

  return (
    <div className="space-y-3">
      {/* Busca sempre primeiro */}
      <div className="relative">
        <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
        <input className="w-full h-11 pl-10 pr-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-sm" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar pedido (nome, telefone ou nº)" />
      </div>

      {/* Filtros lado a lado */}
      <div className="flex flex-wrap items-center gap-2">
        <MultiFiltro label="Status" icon={<SlidersHorizontal size={14} />}
          options={ENCOMENDA_STATUS.map(s => ({ value: s, label: ENCOMENDA_STATUS_LABEL[s] }))}
          selected={statusSel} onToggle={v => toggleStatus(v as EncomendaStatus)} onClear={() => setStatusSel(new Set())} />
        <MultiFiltro label="Data" icon={<CalendarDays size={14} />}
          options={datasDisp.map(d => ({ value: d, label: fmtData(d) }))}
          selected={dataSel} onToggle={toggleData} onClear={() => setDataSel(new Set())} vazio="Nenhuma data de pedido ainda" />
        {temFiltro && <button type="button" className="text-sm text-gray-500 hover:text-indigo-600" onClick={() => { setStatusSel(new Set()); setDataSel(new Set()); }}>limpar filtros</button>}
        <span className="text-sm text-gray-400">{filtrados.length} {filtrados.length === 1 ? "pedido" : "pedidos"}</span>
        {podeRelatorios && <Button variant="secondary" className="ml-auto" onClick={() => void exportarEncomendasXLSX(filtrados, restNome)} disabled={filtrados.length === 0}><Download size={16} /> Exportar</Button>}
      </div>

      <div className={`grid grid-cols-2 ${podeFaturamento ? "sm:grid-cols-4" : "sm:grid-cols-3"} gap-2`}>
        <Stat label="Pedidos" valor={String(ativos.length)} />
        {podeFaturamento && <Stat label="Faturamento" valor={brl(faturamento)} />}
        <Stat label="Entregas" valor={String(entregas)} />
        <Stat label="Sem pagamento" valor={String(semPgto)} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {filtrados.map(p => (
          <PedidoCard key={p.id} p={p} me={me} restNome={restNome} podeEditar={podeEditar} podeCancelar={podeCancelar} podeExcluir={podeExcluir} podeRelatorios={podeRelatorios} onEditar={onEditar} />
        ))}
        {filtrados.length === 0 && <div className="col-span-full text-sm text-gray-500 py-8 text-center">Nenhum pedido {temFiltro || busca ? "com esses filtros" : "ainda"}.</div>}
      </div>
    </div>
  );
}

// Filtro multi-seleção em popover (fecha ao clicar fora).
function MultiFiltro({ label, icon, options, selected, onToggle, onClear, vazio }: {
  label: string; icon: ReactNode;
  options: { value: string; label: string }[];
  selected: Set<string>; onToggle: (v: string) => void; onClear: () => void; vazio?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const n = selected.size;
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(o => !o)}
        className={`h-9 px-3 rounded-full border text-sm inline-flex items-center gap-1.5 ${n ? "border-indigo-500 text-indigo-700 dark:text-indigo-300 bg-indigo-50/60 dark:bg-indigo-950/20" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>
        {icon} {label}{n > 0 && <span className="text-[11px] font-bold bg-indigo-600 text-white rounded-full min-w-[18px] px-1 text-center">{n}</span>}
        <ChevronDown size={14} className={open ? "rotate-180 transition" : "transition"} />
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-56 max-h-72 overflow-auto bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl shadow-lg p-1.5">
          {options.length === 0 && <div className="px-2 py-3 text-xs text-gray-500 text-center">{vazio || "Nada disponível"}</div>}
          {options.map(o => (
            <label key={o.value} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer text-sm">
              <input type="checkbox" checked={selected.has(o.value)} onChange={() => onToggle(o.value)} /> {o.label}
            </label>
          ))}
          {n > 0 && <button type="button" className="w-full text-left px-2 py-1.5 text-xs text-gray-500 hover:text-indigo-600" onClick={onClear}>limpar {label.toLowerCase()}</button>}
        </div>
      )}
    </div>
  );
}

function Stat({ label, valor }: { label: string; valor: string }) {
  return (
    <div className="bg-gray-50/80 dark:bg-gray-800/40 border border-gray-200/70 dark:border-gray-800 rounded-2xl px-3.5 py-2.5">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="text-lg font-extrabold text-gray-900 dark:text-gray-100 tabular-nums">{valor}</div>
    </div>
  );
}

const STATUS_COR: Record<EncomendaStatus, string> = {
  novo: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  confirmado: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300",
  pronto: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  entregue: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300",
  cancelado: "bg-gray-200 text-gray-500 dark:bg-gray-800 dark:text-gray-500",
};

function PedidoCard(props: {
  p: Encomenda; me: Me; restNome: string;
  podeEditar: boolean; podeCancelar: boolean; podeExcluir: boolean; podeRelatorios: boolean;
  onEditar: (p: Encomenda) => void;
}) {
  const { p, me, restNome, podeEditar, podeCancelar, podeExcluir, podeRelatorios, onEditar } = props;
  const [confirmarCancel, setConfirmarCancel] = useState(false);
  const [confirmarExcluir, setConfirmarExcluir] = useState(false);
  const [pagModal, setPagModal] = useState(false);
  const cancelado = p.status === "cancelado";

  return (
    <div className={`bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3 flex flex-col gap-2 ${cancelado ? "opacity-60" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div><span className="font-bold">nº {p.num}</span> · {p.cliente.nome}</div>
        <span className="font-extrabold text-indigo-700 dark:text-indigo-300 whitespace-nowrap text-sm">{fmtData(p.data)} {p.hora}</span>
      </div>
      <div className="text-xs text-gray-500">
        {p.modo === "entrega" ? `Entrega · ${p.endereco?.rua || ""}${p.endereco?.numero ? ", " + p.endereco.numero : ""}` : "Retirada"}
        {p.cliente.telefone ? ` · ${p.cliente.telefone}` : ""}
      </div>
      <ul className="text-sm list-disc pl-5">{p.itens.map((l, k) => <li key={k}>{fq(l.qtd, l.unidade)} × {l.nome}</li>)}</ul>
      {p.cliente.obs && <div className="text-xs text-gray-500">Obs.: {p.cliente.obs}</div>}
      <div className="flex items-center justify-between text-sm">
        <span className="text-gray-500">Total{p.modo === "entrega" && p.frete?.cobrado ? ` c/ frete ${brl(p.frete.cobrado)}` : ""}</span>
        <b>{brl(p.total)}</b>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-dashed border-gray-200 dark:border-gray-800">
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COR[p.status]}`}>{ENCOMENDA_STATUS_LABEL[p.status]}</span>
        {podeEditar && !cancelado && (
          <select className="h-8 px-2 text-xs border border-gray-300 dark:border-gray-700 rounded bg-white dark:bg-gray-900" value={p.status}
            onChange={e => void repo.mudarStatus(p.id, e.target.value as EncomendaStatus, me)}>
            {ENCOMENDA_STATUS.filter(s => s !== "cancelado").map(s => <option key={s} value={s}>{ENCOMENDA_STATUS_LABEL[s]}</option>)}
          </select>
        )}
        {p.pago ? (
          <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300 inline-flex items-center gap-1">
            <Check size={12} /> Pago{p.formaPagamento ? ` · ${formaLabel(p.formaPagamento)}` : ""}{p.pagoEm ? ` · ${fmtData(p.pagoEm)}` : ""}
          </span>
        ) : (
          <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Aguarda pgto</span>
        )}
        {p.comprovanteUrl && <a href={p.comprovanteUrl} target="_blank" rel="noreferrer" title="Ver comprovante" className="text-xs text-indigo-600 inline-flex items-center gap-0.5"><Paperclip size={12} /> comprovante</a>}
        {podeEditar && !cancelado && <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => setPagModal(true)}>{p.pago ? "editar pgto" : "registrar pgto"}</button>}
        <div className="ml-auto flex items-center gap-1">
          {podeRelatorios && <button type="button" title="Exportar PDF" className="h-8 w-8 grid place-items-center rounded border border-gray-200 dark:border-gray-800" onClick={() => void exportarPedidoPDF(p, restNome)}><FileDown size={14} /></button>}
          {podeEditar && !cancelado && <button type="button" title="Editar" className="h-8 w-8 grid place-items-center rounded border border-gray-200 dark:border-gray-800" onClick={() => onEditar(p)}><Pencil size={14} /></button>}
          {podeCancelar && !cancelado && <button type="button" title="Cancelar" className="h-8 w-8 grid place-items-center rounded border border-gray-200 dark:border-gray-800 text-amber-600" onClick={() => setConfirmarCancel(true)}><Ban size={14} /></button>}
          {podeExcluir && <button type="button" title="Excluir" className="h-8 w-8 grid place-items-center rounded border border-gray-200 dark:border-gray-800 text-red-600" onClick={() => setConfirmarExcluir(true)}><Trash2 size={14} /></button>}
        </div>
      </div>

      {confirmarCancel && (
        <Modal title="Cancelar pedido" onClose={() => setConfirmarCancel(false)} maxWidth="max-w-sm">
          <p className="text-sm text-gray-600 dark:text-gray-300">Cancelar o pedido nº {p.num} de {p.cliente.nome}? Ele sai dos totais mas fica guardado no histórico (filtro "Cancelado").</p>
          <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={() => setConfirmarCancel(false)}>Voltar</Button><Button variant="danger" onClick={() => { void repo.cancelarEncomenda(p.id, me); setConfirmarCancel(false); }}>Cancelar pedido</Button></div>
        </Modal>
      )}
      {confirmarExcluir && (
        <Modal title="Excluir de vez" onClose={() => setConfirmarExcluir(false)} maxWidth="max-w-sm">
          <p className="text-sm text-gray-600 dark:text-gray-300">Excluir o pedido nº {p.num} definitivamente? Não dá pra desfazer. Prefira <b>cancelar</b> pra manter o registro.</p>
          <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={() => setConfirmarExcluir(false)}>Voltar</Button><Button variant="danger" onClick={() => { void repo.excluirEncomenda(p.id); setConfirmarExcluir(false); }}>Excluir</Button></div>
        </Modal>
      )}
      {pagModal && <PagamentoModal p={p} me={me} onClose={() => setPagModal(false)} />}
    </div>
  );
}

function formaLabel(f: string): string {
  return (ENCOMENDA_FORMA_PAGAMENTO_LABEL as Record<string, string>)[f] || f;
}

// Modal de pagamento: status (aguardando/pago), forma, data e comprovante.
function PagamentoModal({ p, me, onClose }: { p: Encomenda; me: Me; onClose: () => void }) {
  const [pago, setPago] = useState(p.pago);
  const [forma, setForma] = useState<EncomendaFormaPagamento | "">((p.formaPagamento as EncomendaFormaPagamento) || "");
  const [pagoEm, setPagoEm] = useState(p.pagoEm || todayIso());
  const [file, setFile] = useState<File | null>(null);
  const [compUrl, setCompUrl] = useState<string | null>(p.comprovanteUrl || null);
  const [compNome, setCompNome] = useState<string | null>(p.comprovanteNome || null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  async function salvar() {
    setErro("");
    if (pago && !forma) { setErro("Escolha a forma de pagamento."); return; }
    setSalvando(true);
    try {
      let url = compUrl; let nome = compNome;
      if (pago && file) {
        const ext = (file.name.split(".").pop() || "bin").toLowerCase();
        const path = `encomendas-comprovantes/${p.restaurantId}/${p.id}/${Date.now()}.${ext}`;
        const task = uploadBytesResumable(storageRef(storage, path), file, { contentType: file.type || "application/octet-stream" });
        await new Promise<void>((resolve, reject) => task.on("state_changed", undefined, reject, () => resolve()));
        url = await getDownloadURL(task.snapshot.ref);
        nome = file.name;
      }
      await repo.marcarPago(p.id, pago, pago ? (forma || null) : null, me,
        pago ? { pagoEm, comprovanteUrl: url ?? null, comprovanteNome: nome ?? null } : undefined);
      onClose();
    } catch (e) {
      setErro(e instanceof Error ? `Não deu pra salvar: ${e.message}` : "Não deu pra salvar.");
    } finally { setSalvando(false); }
  }

  return (
    <Modal title={`Pagamento · pedido nº ${p.num}`} onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setPago(false)}
            className={`rounded-xl border p-3 text-left ${!pago ? "border-amber-500 bg-amber-50/50 dark:bg-amber-950/20" : "border-gray-200 dark:border-gray-800"}`}>
            <div className="font-semibold text-sm">Aguardando</div><div className="text-xs text-gray-500">ainda não pago</div>
          </button>
          <button type="button" onClick={() => setPago(true)}
            className={`rounded-xl border p-3 text-left ${pago ? "border-green-500 bg-green-50/50 dark:bg-green-950/20" : "border-gray-200 dark:border-gray-800"}`}>
            <div className="font-semibold text-sm">Pago</div><div className="text-xs text-gray-500">registrar forma e data</div>
          </button>
        </div>

        {pago && (
          <>
            <div>
              <label className={LBL}>Forma de pagamento</label>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {ENCOMENDA_FORMA_PAGAMENTO.map(f => (
                  <button key={f} type="button" onClick={() => setForma(f)}
                    className={`h-9 px-3 rounded-full border text-sm ${forma === f ? "bg-indigo-600 text-white border-indigo-600" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>
                    {ENCOMENDA_FORMA_PAGAMENTO_LABEL[f]}
                  </button>
                ))}
              </div>
            </div>
            <div><label className={LBL}>Data do pagamento</label><DateField className={`${INP} max-w-[200px]`} value={pagoEm} onChange={e => setPagoEm(e.target.value)} /></div>
            <div>
              <label className={LBL}>Comprovante (opcional)</label>
              {compUrl && !file && (
                <div className="flex items-center gap-2 text-sm mt-1">
                  <a href={compUrl} target="_blank" rel="noreferrer" className="text-indigo-600 inline-flex items-center gap-1"><Paperclip size={14} /> {compNome || "comprovante"}</a>
                  <button type="button" className="text-xs text-red-600" onClick={() => { setCompUrl(null); setCompNome(null); }}>remover</button>
                </div>
              )}
              <input type="file" accept="image/*,application/pdf" className="block text-sm mt-1" onChange={e => setFile(e.target.files?.[0] || null)} />
              <p className="text-[11px] text-gray-500 mt-1">Imagem ou PDF, até 20 MB. Fica guardado no pedido.</p>
            </div>
          </>
        )}

        {erro && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</div>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button>
        </div>
      </div>
    </Modal>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Aba Produção
// ════════════════════════════════════════════════════════════════════════════
function ProducaoTab({ pedidos, restNome, dataPadrao, podeRelatorios }: { pedidos: Encomenda[]; restNome: string; dataPadrao: string; podeRelatorios: boolean }) {
  const [data, setData] = useState(dataPadrao);
  const linhas = useMemo<LinhaProducao[]>(() => {
    const m = new Map<string, LinhaProducao>();
    for (const p of pedidos) {
      if (p.data !== data || p.status === "cancelado") continue;
      for (const it of p.itens) {
        const nomeProd = it.nome + (it.opcao ? ` (${it.opcao})` : "");
        const k = nomeProd + "|" + it.unidade;
        const cur = m.get(k) || { nome: nomeProd, unidade: it.unidade, qtd: 0, pedidos: 0, destaque: !!it.destaque };
        cur.qtd += it.qtd; cur.pedidos += 1; cur.destaque = cur.destaque || !!it.destaque;
        m.set(k, cur);
      }
    }
    return [...m.values()].sort((a, b) => Number(b.destaque) - Number(a.destaque) || a.nome.localeCompare(b.nome));
  }, [pedidos, data]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <DateField className={`${INP} w-auto`} value={data} onChange={e => setData(e.target.value)} />
        <span className="text-sm text-gray-500">Soma dos itens dos pedidos do dia, sem os cancelados.</span>
        {podeRelatorios && <Button variant="secondary" className="ml-auto" onClick={() => void exportarProducaoPDF(linhas, fmtData(data), restNome)} disabled={linhas.length === 0}><Printer size={16} /> Imprimir ficha</Button>}
      </div>
      <div className="overflow-x-auto border border-gray-200 dark:border-gray-800 rounded-xl">
        <table className="w-full text-sm">
          <thead><tr className="bg-gray-50 dark:bg-gray-800/60 text-left"><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Quantidade</th><th className="px-3 py-2 text-right">Pedidos</th></tr></thead>
          <tbody>
            {linhas.map((l, k) => (
              <tr key={k} className={`border-t border-gray-100 dark:border-gray-800 ${l.destaque ? "bg-amber-50/40 dark:bg-amber-950/10" : ""}`}>
                <td className="px-3 py-2">{l.nome}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{fq(Number(l.qtd.toFixed(2)), l.unidade)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.pedidos}</td>
              </tr>
            ))}
            {linhas.length === 0 && <tr><td colSpan={3} className="px-3 py-6 text-center text-gray-500">Nenhum pedido nessa data.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Aba Config (Produtos & eventos + Frete, com permissões granulares)
// ════════════════════════════════════════════════════════════════════════════
function ConfigHub(props: {
  rid: string; me: Me; eventos: EncomendaEvento[]; catalogo: EncomendaCatalogoItem[]; cfg: EncomendaConfig;
  eventoSelId: string; onSelEvento: (id: string) => void;
  podeProdutos: boolean; podeFrete: boolean;
}) {
  const { rid, me, eventos, catalogo, cfg, eventoSelId, onSelEvento, podeProdutos, podeFrete } = props;
  type Sub = "produtos" | "frete";
  const [sub, setSub] = useState<Sub>(podeProdutos ? "produtos" : "frete");
  const subEfetiva: Sub = sub === "produtos" && !podeProdutos ? "frete" : sub === "frete" && !podeFrete ? "produtos" : sub;

  return (
    <div className="space-y-4">
      {podeProdutos && podeFrete && (
        <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-800 p-0.5 bg-gray-50 dark:bg-gray-800/40">
          <button type="button" onClick={() => setSub("produtos")}
            className={`px-3 h-8 rounded-md text-sm font-medium inline-flex items-center gap-1.5 ${subEfetiva === "produtos" ? "bg-white dark:bg-gray-900 shadow-sm text-indigo-700 dark:text-indigo-300" : "text-gray-500"}`}>
            <BookOpen size={15} /> Produtos & eventos
          </button>
          <button type="button" onClick={() => setSub("frete")}
            className={`px-3 h-8 rounded-md text-sm font-medium inline-flex items-center gap-1.5 ${subEfetiva === "frete" ? "bg-white dark:bg-gray-900 shadow-sm text-indigo-700 dark:text-indigo-300" : "text-gray-500"}`}>
            <Truck size={15} /> Frete
          </button>
        </div>
      )}

      {subEfetiva === "produtos" && podeProdutos && (
        <CatalogoTab rid={rid} me={me} eventos={eventos} catalogo={catalogo} eventoSelId={eventoSelId} onSelEvento={onSelEvento} />
      )}
      {subEfetiva === "frete" && podeFrete && (
        <ConfigTab rid={rid} cfg={cfg} />
      )}
    </div>
  );
}

function CatalogoTab(props: {
  rid: string; me: Me; eventos: EncomendaEvento[]; catalogo: EncomendaCatalogoItem[];
  eventoSelId: string; onSelEvento: (id: string) => void;
}) {
  const { rid, me, eventos, catalogo, eventoSelId, onSelEvento } = props;
  const [editItem, setEditItem] = useState<EncomendaCatalogoItem | null>(null);
  const [novoItem, setNovoItem] = useState(false);
  const [editEvento, setEditEvento] = useState<EncomendaEvento | null>(null);
  const [novoEvento, setNovoEvento] = useState(false);
  const [semeando, setSemeando] = useState(false);

  const eventoSel = eventos.find(e => e.id === eventoSelId) || null;
  const itens = useMemo(() => catalogo.filter(c => c.eventoId === eventoSelId), [catalogo, eventoSelId]);
  const porCategoria = useMemo(() => {
    const m = new Map<string, EncomendaCatalogoItem[]>();
    for (const i of itens) { const arr = m.get(i.categoria) || []; arr.push(i); m.set(i.categoria, arr); }
    return [...m.entries()];
  }, [itens]);

  async function semear() {
    if (!eventoSel) return;
    setSemeando(true);
    try { await repo.semearCatalogo(rid, eventoSel.id, CATALOGO_SEED); } finally { setSemeando(false); }
  }

  return (
    <div className="space-y-4">
      {/* Gestão de eventos */}
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${LBL} inline-flex items-center gap-1.5`}><CalendarDays size={14} /> Evento</span>
        <select className={`${INP} w-auto min-w-[200px]`} value={eventoSelId} onChange={e => onSelEvento(e.target.value)}>
          {eventos.length === 0 && <option value="">— nenhum —</option>}
          {eventos.map(ev => <option key={ev.id} value={ev.id}>{ev.nome}{ev.status === "arquivado" ? " (arquivado)" : ""}</option>)}
        </select>
        {eventoSel && <Button variant="secondary" onClick={() => setEditEvento(eventoSel)}><Pencil size={15} /> Editar evento</Button>}
        <Button onClick={() => setNovoEvento(true)}><Plus size={16} /> Novo evento</Button>
      </div>

      {!eventoSel ? (
        <div className="text-sm text-gray-500 py-10 text-center border border-dashed border-gray-300 dark:border-gray-700 rounded-xl">
          Crie um evento (ex.: "Natal 2026") pra começar a cadastrar os produtos.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setNovoItem(true)}><Plus size={16} /> Novo produto</Button>
            {itens.length === 0 && <Button variant="secondary" onClick={() => void semear()} disabled={semeando}>{semeando ? "Carregando…" : "Importar modelo do Menu de Natal"}</Button>}
            <span className="text-sm text-gray-500 ml-auto">{itens.length} produtos em {eventoSel.nome}</span>
          </div>

          {porCategoria.map(([cat, lista]) => (
            <div key={cat} className="border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
              <div className="px-3 py-2 bg-gray-50 dark:bg-gray-800/60 font-semibold text-sm flex items-center gap-2">{lista[0]?.destaque && <span className="text-amber-500">★</span>}{cat}</div>
              <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {lista.map(i => (
                  <div key={i.id} className={`px-3 py-2 flex items-center gap-2 text-sm ${!i.ativo ? "opacity-50" : ""}`}>
                    <div className="flex-1 min-w-0"><div className="font-medium">{i.nome}</div>{i.info && <div className="text-xs text-gray-500">{i.info}</div>}{(i.opcoes || []).filter(o => o.nome.trim()).length > 0 && <div className="text-xs text-gray-500">{(i.opcoes || []).filter(o => o.nome.trim()).map(o => `${o.nome}: ${o.preco == null ? "a definir" : brl(o.preco)}`).join(" · ")}</div>}</div>
                    <div className="text-right whitespace-nowrap font-semibold">{precoCard(i)}</div>
                    <button type="button" className="h-8 w-8 grid place-items-center rounded border border-gray-200 dark:border-gray-800" onClick={() => setEditItem(i)}><Pencil size={14} /></button>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {itens.length === 0 && <div className="text-sm text-gray-500 py-6 text-center">Nenhum produto neste evento. Crie produtos ou importe o modelo do Natal.</div>}
        </>
      )}

      {(novoItem || editItem) && eventoSel && (
        <CatalogoItemModal rid={rid} eventoId={eventoSel.id} item={editItem} categorias={porCategoria.map(([c]) => c)} onClose={() => { setNovoItem(false); setEditItem(null); }} />
      )}
      {(novoEvento || editEvento) && (
        <EventoModal rid={rid} me={me} evento={editEvento} onClose={() => { setNovoEvento(false); setEditEvento(null); }} onSalvou={(id) => { onSelEvento(id); setNovoEvento(false); setEditEvento(null); }} />
      )}
    </div>
  );
}

function EventoModal({ rid, me, evento, onClose, onSalvou }: { rid: string; me: Me; evento: EncomendaEvento | null; onClose: () => void; onSalvou: (id: string) => void }) {
  const [nome, setNome] = useState(evento?.nome || "");
  const [dataPadrao, setDataPadrao] = useState(evento?.dataPadrao || "");
  const [status, setStatus] = useState<EncomendaEvento["status"]>(evento?.status || "ativo");
  const [salvando, setSalvando] = useState(false);
  const [confirmarExcluir, setConfirmarExcluir] = useState(false);

  async function salvar() {
    if (!nome.trim()) return;
    setSalvando(true);
    try {
      const ev: EncomendaEvento = {
        id: evento?.id || repo.uid(), restaurantId: rid,
        nome: nome.trim(), status,
        dataPadrao: dataPadrao || undefined,
        criadoEm: evento?.criadoEm || new Date().toISOString(),
        criadoPor: evento?.criadoPor || me.id,
      };
      await repo.salvarEvento(ev);
      onSalvou(ev.id);
    } finally { setSalvando(false); }
  }

  return (
    <Modal title={evento ? "Editar evento" : "Novo evento"} onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-3">
        <div><label className={LBL}>Nome do evento</label><input className={INP} value={nome} onChange={e => setNome(e.target.value)} placeholder="Natal 2026" /></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><label className={LBL}>Data padrão (retirada/entrega)</label><DateField className="w-full" value={dataPadrao} onChange={e => setDataPadrao(e.target.value)} /></div>
          <div><label className={LBL}>Situação</label>
            <select className={INP} value={status} onChange={e => setStatus(e.target.value as EncomendaEvento["status"])}>
              <option value="ativo">Ativo</option><option value="arquivado">Arquivado</option>
            </select>
          </div>
        </div>
        <p className="text-xs text-gray-500">A data padrão já vem preenchida no lançamento (o cliente pode mudar). Arquivar tira o evento da frente sem apagar os pedidos.</p>
        <div className="flex justify-between gap-2 pt-1">
          {evento ? <Button variant="danger" onClick={() => setConfirmarExcluir(true)}><Trash2 size={15} /> Excluir</Button> : <span />}
          <div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button></div>
        </div>
      </div>
      {confirmarExcluir && evento && (
        <Modal title="Excluir evento" onClose={() => setConfirmarExcluir(false)} maxWidth="max-w-sm">
          <p className="text-sm text-gray-600 dark:text-gray-300">Excluir o evento "{evento.nome}"? Os produtos e pedidos dele deixam de aparecer. Prefira <b>arquivar</b> pra manter o histórico. Não dá pra desfazer.</p>
          <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={() => setConfirmarExcluir(false)}>Voltar</Button><Button variant="danger" onClick={() => { void repo.excluirEvento(evento.id); setConfirmarExcluir(false); onClose(); }}>Excluir</Button></div>
        </Modal>
      )}
    </Modal>
  );
}

type OpcaoDraft = { id: string; nome: string; preco: string };

function CatalogoItemModal({ rid, eventoId, item, categorias, onClose }: { rid: string; eventoId: string; item: EncomendaCatalogoItem | null; categorias: string[]; onClose: () => void }) {
  const [nome, setNome] = useState(item?.nome || "");
  const [categoria, setCategoria] = useState(item?.categoria || categorias[0] || "");
  const [novaCat, setNovaCat] = useState("");
  const [preco, setPreco] = useState(item?.preco == null ? "" : String(item.preco).replace(".", ","));
  const [unidade, setUnidade] = useState<"un" | "kg">(item?.unidade || "un");
  const [kgSugeridos, setKgSugeridos] = useState<number[]>(
    item?.kgSugeridos && item.kgSugeridos.length ? [...item.kgSugeridos] : (item?.kgSugerido != null ? [item.kgSugerido] : []));
  const [novoPeso, setNovoPeso] = useState("");
  const [info, setInfo] = useState(item?.info || "");
  const [ativo, setAtivo] = useState(item?.ativo ?? true);
  const [destaque, setDestaque] = useState(item?.destaque ?? false);
  const [opcoes, setOpcoes] = useState<OpcaoDraft[]>(
    (item?.opcoes || []).map(o => ({ id: o.id, nome: o.nome, preco: o.preco == null ? "" : String(o.preco).replace(".", ",") }))
  );
  const [salvando, setSalvando] = useState(false);

  const temOpcoes = opcoes.length > 0;

  function addOpcao() { setOpcoes(prev => [...prev, { id: repo.uid(), nome: "", preco: "" }]); }
  function setOpcao(id: string, patch: Partial<OpcaoDraft>) { setOpcoes(prev => prev.map(o => o.id === id ? { ...o, ...patch } : o)); }
  function removeOpcao(id: string) { setOpcoes(prev => prev.filter(o => o.id !== id)); }

  function addPeso() {
    const n = parseNum(novoPeso);
    if (n == null || n <= 0) return;
    const v = +n.toFixed(3);
    setKgSugeridos(prev => prev.includes(v) ? prev : [...prev, v].sort((a, b) => a - b));
    setNovoPeso("");
  }
  function removePeso(v: number) { setKgSugeridos(prev => prev.filter(x => x !== v)); }

  async function salvar() {
    const cat = (novaCat.trim() || categoria).trim();
    if (!nome.trim() || !cat) return;
    const ops: EncomendaOpcaoPreco[] = opcoes
      .filter(o => o.nome.trim())
      .map(o => ({ id: o.id, nome: o.nome.trim(), preco: parseNum(o.preco) }));
    setSalvando(true);
    try {
      const it: EncomendaCatalogoItem = {
        id: item?.id || repo.uid(), restaurantId: rid, eventoId,
        nome: nome.trim(), categoria: cat,
        preco: ops.length > 0 ? null : parseNum(preco),
        opcoes: ops.length > 0 ? ops : undefined,
        unidade, kgSugerido: undefined,
        kgSugeridos: unidade === "kg" && kgSugeridos.length ? kgSugeridos : undefined,
        info: info.trim() || undefined, ativo, destaque,
        ordem: item?.ordem ?? 999,
      };
      await repo.salvarCatalogoItem(it);
      onClose();
    } finally { setSalvando(false); }
  }

  return (
    <Modal title={item ? "Editar produto" : "Novo produto"} onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-3">
        <div><label className={LBL}>Nome</label><input className={INP} value={nome} onChange={e => setNome(e.target.value)} /></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><label className={LBL}>Categoria</label>
            <select className={INP} value={categoria} onChange={e => setCategoria(e.target.value)}>
              {categorias.map(c => <option key={c} value={c}>{c}</option>)}
              {categorias.length === 0 && <option value="">—</option>}
            </select>
          </div>
          <div><label className={LBL}>…ou nova categoria</label><input className={INP} value={novaCat} onChange={e => setNovaCat(e.target.value)} placeholder="deixe vazio pra usar a de cima" /></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={LBL}>Preço (R$)</label>
            <input className={INP} inputMode="decimal" value={temOpcoes ? "" : preco} disabled={temOpcoes}
              onChange={e => setPreco(e.target.value)}
              placeholder={temOpcoes ? "definido pelas opções" : "deixe vazio = a definir"} />
          </div>
          <div><label className={LBL}>Unidade</label>
            <select className={INP} value={unidade} onChange={e => setUnidade(e.target.value as "un" | "kg")}><option value="un">Unidade</option><option value="kg">Por kg</option></select>
          </div>
        </div>
        {unidade === "kg" && (
          <div>
            <label className={LBL}>Pesos sugeridos (kg)</label>
            {kgSugeridos.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1">
                {kgSugeridos.map(v => (
                  <span key={v} className="inline-flex items-center gap-1 h-8 pl-3 pr-1.5 rounded-full border border-gray-300 dark:border-gray-700 text-sm tabular-nums">
                    {v.toFixed(2).replace(".", ",")} kg
                    <button type="button" className="h-5 w-5 grid place-items-center rounded-full text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30" onClick={() => removePeso(v)}><Trash2 size={12} /></button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2 mt-1.5">
              <input className={`${INP} max-w-[140px]`} inputMode="decimal" value={novoPeso}
                onChange={e => setNovoPeso(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addPeso(); } }}
                placeholder="10,00" />
              <Button variant="secondary" onClick={addPeso}><Plus size={15} /> Adicionar peso</Button>
            </div>
            <p className="text-[11px] text-gray-500 mt-1">Só esses pesos aparecem como botão ao lançar. O atendente também digita um peso livre.</p>
          </div>
        )}
        {!temOpcoes && <p className="text-[11px] text-gray-500">Preço vazio = "a definir" (a equipe acerta depois).</p>}

        {/* Opções de preço (ex.: com panela / sem panela) */}
        <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className={LBL}>Opções de preço</span>
            <Button variant="secondary" onClick={addOpcao}><Plus size={14} /> Adicionar opção</Button>
          </div>
          {temOpcoes ? (
            <>
              <p className="text-[11px] text-gray-500">Com opções, o preço único acima é ignorado — o atendente escolhe uma opção ao lançar.</p>
              {opcoes.map(o => (
                <div key={o.id} className="flex items-center gap-2">
                  <input className={`${INP} flex-1`} value={o.nome} onChange={e => setOpcao(o.id, { nome: e.target.value })} placeholder="Nome (ex.: com panela)" />
                  <div className="relative w-28">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400">R$</span>
                    <input className={`${INP} pl-7`} inputMode="decimal" value={o.preco} onChange={e => setOpcao(o.id, { preco: e.target.value })} placeholder="preço" />
                  </div>
                  <button type="button" className="h-9 w-9 grid place-items-center rounded border border-gray-200 dark:border-gray-800 text-red-600" onClick={() => removeOpcao(o.id)}><Trash2 size={14} /></button>
                </div>
              ))}
            </>
          ) : (
            <p className="text-[11px] text-gray-500">Use quando o mesmo produto tem mais de um preço (ex.: peixe "com panela" / "sem panela"). Deixe vazio pra preço único.</p>
          )}
        </div>

        <div><label className={LBL}>Informação curta</label><input className={INP} value={info} onChange={e => setInfo(e.target.value)} placeholder="Serve 3 a 4 pessoas" /></div>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={destaque} onChange={e => setDestaque(e.target.checked)} /> destaque</label>
          <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={ativo} onChange={e => setAtivo(e.target.checked)} /> ativo</label>
        </div>
        <div className="flex justify-between gap-2 pt-1">
          {item ? <Button variant="danger" onClick={() => { void repo.excluirCatalogoItem(item.id); onClose(); }}><Trash2 size={15} /> Excluir</Button> : <span />}
          <div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button></div>
        </div>
      </div>
    </Modal>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Aba Frete (config)
// ════════════════════════════════════════════════════════════════════════════
// Compõe o endereço de origem (string enviada à Routes API) a partir das partes.
function comporOrigem(p: { rua?: string; numero?: string; bairro?: string; cidade?: string; uf?: string; cep?: string }): string {
  return [
    [p.rua, p.numero].filter(Boolean).join(", "),
    p.bairro, [p.cidade, p.uf].filter(Boolean).join("/"), p.cep && `CEP ${p.cep}`,
  ].filter(Boolean).join(", ");
}

function ConfigTab({ rid, cfg }: { rid: string; cfg: EncomendaConfig }) {
  const [porKm, setPorKm] = useState(String(cfg.fretePorKm));
  const [margem, setMargem] = useState(String(Math.round(cfg.freteMargem * 100)));
  const [minimo, setMinimo] = useState(String(cfg.freteMinimo));
  const [maxKm, setMaxKm] = useState(String(cfg.freteMaxKm));
  // Origem estruturada (igual ao endereço do cliente: CEP → busca → número).
  const [cep, setCep] = useState(cfg.origemCep || "");
  const [rua, setRua] = useState(cfg.origemRua || "");
  const [numero, setNumero] = useState(cfg.origemNumero || "");
  const [comp, setComp] = useState(cfg.origemComplemento || "");
  const [bairro, setBairro] = useState(cfg.origemBairro || "");
  const [cidade, setCidade] = useState(cfg.origemCidade || "");
  const [uf, setUf] = useState(cfg.origemUf || "");
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [cepMsg, setCepMsg] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [ok, setOk] = useState(false);

  const origemComposta = comporOrigem({ rua, numero, bairro, cidade, uf, cep });

  async function lookupCep() {
    setCepMsg(""); setBuscandoCep(true);
    try {
      const e = await buscarCep(cep);
      if (!e) { setCepMsg("CEP não encontrado — preencha à mão."); return; }
      setRua(e.logradouro); setBairro(e.bairro); setCidade(e.cidade); setUf(e.uf); setCep(formatarCep(e.cep));
    } finally { setBuscandoCep(false); }
  }

  async function salvar() {
    setSalvando(true); setOk(false);
    try {
      await repo.salvarConfig(rid, {
        restaurantId: rid,
        fretePorKm: parseNum(porKm) ?? cfg.fretePorKm,
        freteMargem: (parseNum(margem) ?? Math.round(cfg.freteMargem * 100)) / 100,
        freteMinimo: parseNum(minimo) ?? cfg.freteMinimo,
        freteMaxKm: parseNum(maxKm) ?? cfg.freteMaxKm,
        origemEndereco: origemComposta,
        origemCep: cep.trim() || undefined, origemRua: rua.trim() || undefined, origemNumero: numero.trim() || undefined,
        origemComplemento: comp.trim() || undefined, origemBairro: bairro.trim() || undefined,
        origemCidade: cidade.trim() || undefined, origemUf: uf.trim() || undefined,
      });
      setOk(true); setTimeout(() => setOk(false), 2500);
    } finally { setSalvando(false); }
  }

  return (
    <div className="max-w-xl space-y-4">
      <div className="text-sm text-gray-500">Parâmetros do cálculo de frete por <b>rota de carro</b> (não é linha reta). A fórmula é: <b>máximo(mínimo, km × (1 + margem) × R$/km)</b>, arredondado pra cima.</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div><label className={LBL}>R$ por km</label><input className={INP} inputMode="decimal" value={porKm} onChange={e => setPorKm(e.target.value)} /></div>
        <div><label className={LBL}>Margem de segurança (%)</label><input className={INP} inputMode="decimal" value={margem} onChange={e => setMargem(e.target.value)} /></div>
        <div><label className={LBL}>Frete mínimo (R$)</label><input className={INP} inputMode="decimal" value={minimo} onChange={e => setMinimo(e.target.value)} /></div>
        <div><label className={LBL}>Limite de km (acima: combinar)</label><input className={INP} inputMode="decimal" value={maxKm} onChange={e => setMaxKm(e.target.value)} /></div>
      </div>

      {/* Endereço de origem (de onde sai a entrega) — igual ao do cliente */}
      <div className="border-t border-gray-100 dark:border-gray-800 pt-3 space-y-3">
        <div className="text-sm font-semibold text-gray-700 dark:text-gray-300">Endereço de origem (de onde sai a entrega)</div>
        <div className="flex gap-2 items-end">
          <div className="flex-1"><label className={LBL}>CEP</label><input className={INP} inputMode="numeric" value={cep} onChange={e => setCep(formatarCep(e.target.value))} placeholder="00000-000" /></div>
          <Button variant="secondary" onClick={() => void lookupCep()} disabled={buscandoCep}>{buscandoCep ? "Buscando…" : "Buscar"}</Button>
        </div>
        {cepMsg && <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">{cepMsg}</div>}
        <div><label className={LBL}>Rua</label><input className={INP} value={rua} onChange={e => setRua(e.target.value)} /></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><label className={LBL}>Número</label><input className={INP} value={numero} onChange={e => setNumero(e.target.value)} /></div>
          <div><label className={LBL}>Complemento</label><input className={INP} value={comp} onChange={e => setComp(e.target.value)} /></div>
          <div><label className={LBL}>Bairro</label><input className={INP} value={bairro} onChange={e => setBairro(e.target.value)} /></div>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div><label className={LBL}>Cidade</label><input className={INP} value={cidade} onChange={e => setCidade(e.target.value)} /></div>
            <div><label className={LBL}>UF</label><input className={`${INP} w-16`} value={uf} onChange={e => setUf(e.target.value)} /></div>
          </div>
        </div>
        {origemComposta && <div className="text-xs text-gray-500">Origem do cálculo: <b>{origemComposta}</b></div>}
      </div>

      <div className="text-xs text-gray-500 bg-gray-50 dark:bg-gray-800/50 rounded-lg px-3 py-2">
        O cálculo automático por rota usa a Google Routes API. Enquanto a chave não estiver configurada no servidor, a equipe informa o km à mão — o automático liga sozinho quando a chave for adicionada.
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button>
        {ok && <span className="text-sm text-green-600 inline-flex items-center gap-1"><Check size={15} /> Salvo</span>}
      </div>
    </div>
  );
}
