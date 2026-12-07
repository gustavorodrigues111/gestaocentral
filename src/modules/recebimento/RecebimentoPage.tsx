// ════════════════════════════════════════════════════════════════════════════
//  Recebimento de produtos — conferência de notas fiscais.
//
//  Fluxo: o usuário anexa a nota (foto via câmera/galeria ou PDF), marca se
//  recebeu tudo nos conformes ou se houve divergência (descreve + foto opcional),
//  confere os dados da nota (emissor, valor, data de emissão) e salva. O arquivo
//  da nota sobe pro Drive, na subpasta da SEMANA do recebimento (seg→dom,
//  "dd.mm.aa a dd.mm.aa"), dentro da pasta configurada nas Configurações.
//
//  Os lançamentos ficam organizados aqui na tabela (por data/hora de recebimento),
//  com export PDF/XLSX. OCR (pré-preenche os campos) entra como Fase 2.
// ════════════════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { addDoc, collection, deleteDoc, deleteField, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { useCanAcao } from "../../core/auth/useCanAcao";
import { Button } from "../../core/ui/Button";
import { Modal } from "../../core/ui/Modal";
import { ReceiptText, CreditCard, Banknote, Zap, ClipboardList, Settings, Download, CheckSquare, Trash2, FileText, TriangleAlert, Package, CalendarDays, Search, Plus, Camera, Image as ImageIcon, Pencil, Calculator, Check, Lock, FolderOpen, Lightbulb, Paperclip, Sparkles, SlidersHorizontal, type LucideIcon } from "lucide-react";
import type { BoletoNota, DuplicataNota, FormaPagamento, ItemNota, RecebimentoNota, TipoDocumento, Pedido, PedidoItem, PedidoStatus, Fornecedor, RecebimentoMatchIA, RecebimentoMatchItem } from "../../core/types";
import { FORMA_PAGAMENTO_LABEL, TIPO_DOCUMENTO_LABEL, CONTA_FIXA_CATEGORIAS } from "../../core/types";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { montarCandidatos } from "./matchPedido";
import { requestAccessToken } from "../../core/google/driveClient";
import { findOrCreateSubfolder, uploadFileToFolder } from "../../core/google/driveShared";
import { centralConfigured } from "../../core/google/driveCentral";
import { ensureDestino } from "../arquivos/caminhos";
import { authHeader } from "../../core/firebase/idToken";

// Pasta do módulo dentro da pasta-raiz do restaurante:
// {root}/planejamento.app/Recebimento/. A raiz é o Drive pessoal de quem
// configurou → sempre fluxo do navegador (driveClient).
const MODULO = "Recebimento";
async function subirArquivo(parentId: string, file: File): Promise<{ id: string; webViewLink?: string; name: string }> {
  const s = await uploadFileToFolder(parentId, file);
  return { id: s.id, name: s.name, ...(s.webViewLink ? { webViewLink: s.webViewLink } : {}) };
}
import { exportarRecebimentosPDF, exportarRecebimentosXLSX } from "./exportRecebimentos";
import { PadronizarFornecedoresModal } from "./PadronizarFornecedoresModal";
import { criarPendentesEntrada } from "../estoqueValidade/entradasPendentes";
import { PageContainer } from "../../core/ui/PageContainer";
import { useTabPersistida } from "../../core/hooks/useTabPersistida";

// Chama o leitor de nota (OCR) com TIMEOUT de cliente — sem isto, se o servidor
// ou a rede pendurar, o spinner "lendo…" gira PRA SEMPRE (usuário fica travado).
// Em timeout, lança um erro claro pro chamador mostrar em vez de travar.
async function postOcr(body: unknown, timeoutMs = 65_000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch("/api/ocr-nota", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify(body), signal: ctrl.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new Error("A leitura da nota demorou demais e foi cancelada. Tente de novo ou preencha os dados manualmente.");
    throw e;
  } finally { clearTimeout(t); }
}

// Arquivo → base64 (sem o prefixo data:...;base64,).
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || "").split(",")[1] || "");
    r.onerror = () => reject(new Error("Falha ao ler o arquivo."));
    r.readAsDataURL(file);
  });
}

// createImageBitmap com timeout: em navegador/arquivo problemático ele pode
// nunca resolver → sem isto a preparação da imagem trava a tela. Rejeita em 15s
// pro chamador cair no fallback (mandar o original) em vez de pendurar.
function bitmapComTimeout(file: File, ms = 15_000): Promise<ImageBitmap> {
  return Promise.race([
    createImageBitmap(file),
    new Promise<ImageBitmap>((_, rej) => setTimeout(() => rej(new Error("timeout ao decodificar a imagem")), ms)),
  ]);
}

// Bloco pro OCR: imagens são redimensionadas/comprimidas (canvas) pra não
// estourar o limite de payload da função serverless (Vercel ~4,5 MB) quando há
// várias páginas. PDFs vão sem alteração. O arquivo ORIGINAL é o que sobe pro Drive.
async function paraOcrBlock(file: File): Promise<{ data: string; mediaType: string }> {
  if (!file.type.startsWith("image/")) {
    return { data: await fileToBase64(file), mediaType: file.type || "application/pdf" };
  }
  try {
    const bitmap = await bitmapComTimeout(file);
    const maxLado = 1600; // suficiente pra OCR; reduz bastante o tamanho
    const escala = Math.min(1, maxLado / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * escala));
    const h = Math.max(1, Math.round(bitmap.height * escala));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("sem contexto 2d");
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
    const b64 = dataUrl.split(",")[1] || "";
    if (b64) return { data: b64, mediaType: "image/jpeg" };
  } catch { /* fallback abaixo: manda o original */ }
  return { data: await fileToBase64(file), mediaType: file.type || "image/jpeg" };
}

// Processa a imagem antes de subir: opcionalmente aplica filtro "scanner"
// (cinza + contraste, pra ficar legível como documento) e carimba um selo no
// rodapé (quem recebeu + data/hora). Devolve um novo File JPEG. PDFs voltam
// sem alteração.
async function carimbarImagem(file: File, linhas: string[], scan = false): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  if (!linhas.length && !scan) return file;
  try {
    const bitmap = await bitmapComTimeout(file);
    const maxLado = 2400; // resolução maior pra leitura humana do documento
    const escala = Math.min(1, maxLado / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * escala));
    const h = Math.max(1, Math.round(bitmap.height * escala));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    // Filtro "scanner": cinza de alto contraste — fundo branco, texto preto.
    if (scan) {
      try {
        const img = ctx.getImageData(0, 0, w, h);
        const px = img.data;
        const contraste = 1.7, brilho = 10;
        for (let i = 0; i < px.length; i += 4) {
          let g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          g = (g - 128) * contraste + 128 + brilho;
          g = g < 0 ? 0 : g > 255 ? 255 : g;
          px[i] = px[i + 1] = px[i + 2] = g;
        }
        ctx.putImageData(img, 0, 0);
      } catch { /* getImageData pode falhar; segue sem o filtro */ }
    }
    if (!linhas.length) {
      const blob0: Blob | null = await new Promise((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.82));
      if (blob0) return new File([blob0], file.name.replace(/\.[a-z0-9]+$/i, "") + ".jpg", { type: "image/jpeg" });
      return file;
    }
    const fonte = Math.max(13, Math.round(w / 48));
    const pad = Math.round(fonte * 0.45);
    const alturaBox = (fonte + pad) * linhas.length + pad;
    ctx.fillStyle = "rgba(0,0,0,0.58)";
    ctx.fillRect(0, h - alturaBox, w, alturaBox);
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${fonte}px -apple-system, Helvetica, Arial, sans-serif`;
    ctx.textBaseline = "top";
    linhas.forEach((linha, i) => ctx.fillText(linha, pad, h - alturaBox + pad + i * (fonte + pad)));
    const blob: Blob | null = await new Promise((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.85));
    if (!blob) return file;
    const nome = file.name.replace(/\.[a-z0-9]+$/i, "") + ".jpg";
    return new File([blob], nome, { type: "image/jpeg" });
  } catch { return file; }
}

const pad = (n: number) => String(n).padStart(2, "0");
const fmtBRL = (v?: number) => v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtDataHora = (iso: string) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDataBR = (ymd?: string) => ymd ? ymd.split("-").reverse().join("/") : "—";

// Vencimentos das faturas (mais cedo primeiro), só as datas YYYY-MM-DD.
function vencimentosDe(n: RecebimentoNota): string[] {
  return [...(n.duplicatas || [])]
    .filter((d) => d.vencimento)
    .sort((a, b) => (a.vencimento || "").localeCompare(b.vencimento || ""))
    .map((d) => d.vencimento as string);
}

// Semana de segunda a domingo que contém a data, com rótulo "dd.mm.aa a dd.mm.aa".
function semanaDe(d: Date): { label: string } {
  const day = d.getDay();                 // 0=dom … 6=sáb
  const diffSeg = day === 0 ? -6 : 1 - day;
  const seg = new Date(d); seg.setDate(d.getDate() + diffSeg); seg.setHours(0, 0, 0, 0);
  const dom = new Date(seg); dom.setDate(seg.getDate() + 6);
  const f = (x: Date) => `${pad(x.getDate())}.${pad(x.getMonth() + 1)}.${String(x.getFullYear()).slice(2)}`;
  return { label: `${f(seg)} a ${f(dom)}` };
}

const FORMAS_PAGAMENTO: FormaPagamento[] = ["boleto", "cartao", "dinheiro", "pix"];
const FORMA_PAGAMENTO_LUCIDE: Record<FormaPagamento, LucideIcon> = { boleto: ReceiptText, cartao: CreditCard, dinheiro: Banknote, pix: Zap };

// Seletor de forma de pagamento (chips). Clicar no selecionado limpa (volta a opcional).
function FormaPagamentoSelector({ value, onChange }: { value?: FormaPagamento; onChange: (v?: FormaPagamento) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {FORMAS_PAGAMENTO.map((f) => {
        const ativo = value === f;
        return (
          <button key={f} type="button" onClick={() => onChange(ativo ? undefined : f)}
            className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border ${ativo ? "border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-300" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>
            {(() => { const Ic = FORMA_PAGAMENTO_LUCIDE[f]; return <><Ic size={13} /> {FORMA_PAGAMENTO_LABEL[f]}</>; })()}
          </button>
        );
      })}
    </div>
  );
}

// "R$ 1.234,56" / "1234,56" / "1234.56" → 1234.56
function parseBRL(s: string): number | undefined {
  const t = (s || "").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : undefined;
}

export function RecebimentoPage() {
  const { pessoa: me } = useAuth();
  const { restaurants } = useRestaurant();
  const { rid: ridParam } = useParams<{ rid: string }>();
  const rid = ridParam || "";
  const restaurant = restaurants.find((r) => r.id === rid) || null;
  const { can, canModulo, loading: permLoading } = useCanAcao(rid);
  const podeReceber = can("recebimento", "receber");
  const podeVer = can("recebimento", "ver");
  const podeEditar = can("recebimento", "editar");
  const podeConfig = can("recebimento", "configurar");
  const temAcesso = canModulo("recebimento");

  const [tab, setTab] = useTabPersistida<"receber" | "notas" | "config">("recebimento", "receber");
  const [padronizando, setPadronizando] = useState(false);
  const [buscaNota, setBuscaNota] = useState("");
  const [filtroConf, setFiltroConf] = useState<"todas" | "conforme" | "divergente">("todas");
  const [filtroTipo, setFiltroTipo] = useState<"" | TipoDocumento>("");
  const [filtroPag, setFiltroPag] = useState<"" | FormaPagamento>("");
  const [filtroAberto, setFiltroAberto] = useState(false);
  const [reproc, setReproc] = useState<{ feitos: number; total: number } | null>(null);
  const [detalheHist, setDetalheHist] = useState<RecebimentoNota | null>(null);
  const [notas, setNotas] = useState<RecebimentoNota[]>([]);
  const [novo, setNovo] = useState(false);
  const [escolhendoTipo, setEscolhendoTipo] = useState(false);
  const [escolhendoFonte, setEscolhendoFonte] = useState(false);
  const [arquivoInicial, setArquivoInicial] = useState<File | null>(null);
  const [tipoSel, setTipoSel] = useState<TipoDocumento>("nota_fiscal");
  const [categoriaSel, setCategoriaSel] = useState<string>("");
  const [erro, setErro] = useState("");
  const [exportando, setExportando] = useState<"" | "pdf" | "xlsx">("");
  // Iniciar recebimento a partir de um PEDIDO (ou avulso).
  const [escolhendoPedido, setEscolhendoPedido] = useState(false);
  const [pedidoAlvo, setPedidoAlvo] = useState<Pedido | null>(null);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "recebimentos"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      setNotas(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RecebimentoNota));
    });
    return () => unsub();
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const unsubP = onSnapshot(query(collection(db, "pedidos"), where("restaurantId", "==", rid)),
      (snap) => setPedidos(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Pedido)), () => setPedidos([]));
    return () => unsubP();
  }, [rid]);

  const ordenadasTodas = useMemo(
    () => [...notas].sort((a, b) => (b.recebidoEm || "").localeCompare(a.recebidoEm || "")),
    [notas],
  );
  const ordenadas = useMemo(() => ordenadasTodas.filter((n) => !n.excluidoEm), [ordenadasTodas]);      // não-excluídas (export)
  // Notas INCOMPLETAS (falta emissor, data OU valor) que TÊM arquivo salvo pra
  // reler — só essas o OCR consegue preencher. Sem arquivo → editar na mão.
  const temArquivoNota = (n: RecebimentoNota) => !!(n.notaDriveFileId || n.notaPaginas?.length);
  const incompletas = useMemo(
    () => ordenadas.filter((n) => (!n.emissor || n.valorTotal == null || !n.dataEmissao) && temArquivoNota(n)),
    [ordenadas],
  );

  // Reprocessa o OCR das notas incompletas NO SERVIDOR (segundo plano). Dispara e
  // pode sair da tela — a função continua rodando e as notas atualizam ao vivo.
  async function reprocessarIncompletas() {
    if (incompletas.length === 0) { setErro("Nenhuma nota incompleta com arquivo pra reler."); return; }
    if (!window.confirm(`Reprocessar o OCR de ${incompletas.length} nota(s) incompleta(s) (sem emissor, data ou valor) em segundo plano?\n\nPode sair da tela — elas vão sendo preenchidas sozinhas.`)) return;
    setErro(""); setReproc({ feitos: 0, total: incompletas.length });
    try {
      const r = await fetch("/api/recebimento-reprocessar", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify({ notaIds: incompletas.map((n) => n.id) }) });
      const j = await r.json().catch(() => ({})) as { atualizados?: number; restantes?: number; error?: string; semArquivo?: number; baixaFalhou?: number; ocrFalhou?: number; nadaNovo?: number };
      if (!r.ok) { setErro(j.error || "Falha ao iniciar o reprocessamento."); return; }
      const partes: string[] = [];
      if (j.semArquivo) partes.push(`${j.semArquivo} sem imagem salva pra reler`);
      if (j.ocrFalhou) partes.push(`${j.ocrFalhou} a IA não conseguiu ler`);
      if (j.baixaFalhou) partes.push(`${j.baixaFalhou} falha ao baixar do Drive`);
      if (j.nadaNovo) partes.push(`${j.nadaNovo} sem campos novos na nota`);
      const motivo = partes.length ? ` (${partes.join(", ")})` : "";
      if ((j.restantes ?? 0) > 0) setErro(`Preencheu ${j.atualizados ?? 0}. Faltaram ${j.restantes} por limite de tempo — clique de novo${motivo}.`);
      else setErro(`Pronto — preencheu ${j.atualizados ?? 0} nota(s)${motivo}.`);
    } catch { setErro("O reprocessamento foi disparado no servidor; as notas atualizam sozinhas."); }
    finally { setReproc(null); }
  }
  const pendentes = useMemo(() => ordenadas.filter((n) => !n.conferidoEm), [ordenadas]);               // a conferir (lista principal)
  // Busca (emissor/produto/valor/NF) + filtros (conformidade, tipo, pagamento).
  const passaFiltro = useMemo(() => {
    const q = buscaNota.trim().toLowerCase();
    return (n: RecebimentoNota) => {
      if (filtroConf === "conforme" && !n.conforme) return false;
      if (filtroConf === "divergente" && n.conforme) return false;
      if (filtroTipo && n.tipoDocumento !== filtroTipo) return false;
      if (filtroPag && n.formaPagamento !== filtroPag) return false;
      if (!q) return true;
      return (n.emissor || "").toLowerCase().includes(q)
        || (n.numeroNota || "").toLowerCase().includes(q)
        || fmtBRL(n.valorTotal).toLowerCase().includes(q)
        || String(n.valorTotal ?? "").includes(q.replace(",", "."))
        || (n.itens || []).some((it) => (it.descricao || "").toLowerCase().includes(q));
    };
  }, [buscaNota, filtroConf, filtroTipo, filtroPag]);
  const pendentesFiltradas = useMemo(() => pendentes.filter(passaFiltro), [pendentes, passaFiltro]);
  const filtrando = !!(buscaNota.trim() || filtroConf !== "todas" || filtroTipo || filtroPag);
  const conferidas = useMemo(() => ordenadas.filter((n) => n.conferidoEm).sort((a, b) => (b.conferidoEm || "").localeCompare(a.conferidoEm || "")), [ordenadas]);
  const conferidasFiltradas = useMemo(() => conferidas.filter(passaFiltro), [conferidas, passaFiltro]);
  const excluidas = useMemo(() => ordenadasTodas.filter((n) => n.excluidoEm).sort((a, b) => (b.excluidoEm || "").localeCompare(a.excluidoEm || "")), [ordenadasTodas]);
  const purgandoRef = useRef<Set<string>>(new Set());

  // Purga automática: excluídas há mais de 60 dias somem de vez (registro apagado; arquivos no Drive permanecem).
  useEffect(() => {
    const limite = Date.now() - 60 * 24 * 60 * 60 * 1000;
    for (const n of excluidas) {
      if (!n.excluidoEm || new Date(n.excluidoEm).getTime() > limite) continue;
      if (purgandoRef.current.has(n.id)) continue;
      purgandoRef.current.add(n.id);
      deleteDoc(doc(db, "recebimentos", n.id)).catch(() => purgandoRef.current.delete(n.id));
    }
  }, [excluidas]);

  async function exportar(tipo: "pdf" | "xlsx") {
    if (!ordenadas.length) return;
    setErro(""); setExportando(tipo);
    try {
      if (tipo === "pdf") await exportarRecebimentosPDF(ordenadas, restaurant?.nome || "");   // inclui pendentes + conferidas
      else await exportarRecebimentosXLSX(ordenadas, restaurant?.nome || "");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao exportar.");
    } finally { setExportando(""); }
  }

  // Conferido pelo escritório → vai pro histórico de Conferidos (nunca apaga). Reversível.
  async function conferir(n: RecebimentoNota) {
    try { await updateDoc(doc(db, "recebimentos", n.id), { conferidoEm: new Date().toISOString(), conferidoPor: { id: me?.id || "", nome: me?.nome || "?" } }); }
    catch (e) { setErro(e instanceof Error ? e.message : "Falha ao conferir."); }
  }
  // Desfaz a conferência → volta pra lista de pendentes.
  async function desconferir(n: RecebimentoNota) {
    try { await updateDoc(doc(db, "recebimentos", n.id), { conferidoEm: deleteField(), conferidoPor: deleteField() }); }
    catch (e) { setErro(e instanceof Error ? e.message : "Falha ao desfazer conferência."); }
  }

  // Soft delete: vai pra "Excluídos" (restaurável). Os arquivos no Drive ficam onde estão.
  async function excluir(n: RecebimentoNota) {
    if (!window.confirm(`Mover o recebimento de ${n.emissor || "nota sem emissor"} (${fmtDataHora(n.recebidoEm)}) para Excluídos?`)) return;
    try { await updateDoc(doc(db, "recebimentos", n.id), { excluidoEm: new Date().toISOString(), excluidoPor: { id: me?.id || "", nome: me?.nome || "?" } }); }
    catch (e) { setErro(e instanceof Error ? e.message : "Falha ao excluir."); }
  }

  // Restaura uma nota excluída.
  async function restaurar(n: RecebimentoNota) {
    try { await updateDoc(doc(db, "recebimentos", n.id), { excluidoEm: deleteField(), excluidoPor: deleteField() }); }
    catch (e) { setErro(e instanceof Error ? e.message : "Falha ao restaurar."); }
  }

  // Exclusão definitiva (só config): apaga o doc. Os arquivos ficam no Drive.
  async function excluirDefinitivo(n: RecebimentoNota) {
    if (!window.confirm(`Excluir DEFINITIVAMENTE o recebimento de ${n.emissor || "nota sem emissor"} (${fmtDataHora(n.recebidoEm)})?\n\nO registro é apagado; os arquivos (nota, páginas, boletos) permanecem no Drive. Não dá pra desfazer.`)) return;
    try {
      await deleteDoc(doc(db, "recebimentos", n.id));
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao excluir definitivamente."); }
  }

  if (!restaurant) return <div className="text-gray-500">Selecione um restaurante.</div>;
  if (permLoading) return <div className="text-gray-400 py-12 text-center text-sm">Carregando…</div>;
  if (!temAcesso) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center">
        <div className="flex justify-center mb-3 text-gray-400"><Lock size={40} /></div>
        <p className="text-gray-600 dark:text-gray-400">Você não tem acesso ao Recebimento.</p>
      </div>
    );
  }

  // Abas disponíveis conforme permissão; a efetiva é a 1ª válida.
  const abas: Array<"receber" | "notas" | "config"> = [];
  if (podeReceber) abas.push("receber");
  if (podeVer) abas.push("notas");
  if (podeConfig) abas.push("config");
  const abaEfetiva = abas.includes(tab) ? tab : (abas[0] || "receber");

  const abrirNovo = (arquivo: File | null) => { setErro(""); setArquivoInicial(arquivo); setEscolhendoFonte(false); setNovo(true); };

  const TabBtn = ({ k, label }: { k: "receber" | "notas" | "config"; label: ReactNode }) => (
    <button type="button" onClick={() => setTab(k)}
      className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${abaEfetiva === k ? "border-indigo-600 text-indigo-700 dark:text-indigo-300" : "border-transparent text-gray-500"}`}>
      {label}
    </button>
  );

  return (
    <PageContainer className="space-y-4">
      {/* Abas */}
      <div className="flex items-center gap-1 border-b border-gray-200 dark:border-gray-800 overflow-x-auto overflow-y-hidden whitespace-nowrap">
        {podeReceber && <TabBtn k="receber" label={<span className="inline-flex items-center gap-1.5"><ReceiptText size={15} /> Recebimento</span>} />}
        {podeVer && <TabBtn k="notas" label={<span className="inline-flex items-center gap-1.5"><ClipboardList size={15} /> Notas recebidas</span>} />}
        {podeConfig && <TabBtn k="config" label={<span className="inline-flex items-center gap-1.5"><Settings size={15} /> Configurações</span>} />}
        {podeConfig && abaEfetiva === "notas" && (
          <div className="ml-auto shrink-0 flex items-center gap-3 px-2">
            {incompletas.length > 0 && <button type="button" disabled={!!reproc} onClick={() => void reprocessarIncompletas()} className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline disabled:opacity-60">{reproc ? "Reprocessando (pode sair da tela)…" : `Reprocessar incompletas (${incompletas.length})`}</button>}
            <button type="button" onClick={() => setPadronizando(true)} className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline">Padronizar fornecedores</button>
          </div>
        )}
      </div>

      {erro && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</div>}

      {padronizando && <PadronizarFornecedoresModal recebimentos={notas} onClose={() => setPadronizando(false)} />}

      {/* Aba Recebimento — botão grande "Novo recebimento" */}
      {abaEfetiva === "receber" && podeReceber && (
        <div className="flex flex-col items-center justify-center py-16 gap-4">
          <button type="button" onClick={() => { setErro(""); setEscolhendoPedido(true); }}
            className="flex flex-col items-center justify-center gap-3 w-full max-w-sm py-10 rounded-2xl border-2 border-dashed border-indigo-300 dark:border-indigo-700 bg-indigo-50/50 dark:bg-indigo-950/20 hover:bg-indigo-100/60 dark:hover:bg-indigo-950/40 transition">
            <ReceiptText size={48} className="text-indigo-500" />
            <span className="text-lg font-semibold text-indigo-700 dark:text-indigo-300">Novo recebimento</span>
            <span className="text-xs text-gray-500 dark:text-gray-400">A partir de um pedido ou avulso</span>
          </button>
        </div>
      )}

      {abaEfetiva === "config" && podeConfig && <RecebimentoConfig restaurant={restaurant} />}

      {abaEfetiva === "notas" && podeVer && (
        <div className="space-y-3">
          {ordenadas.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <input
                value={buscaNota}
                onChange={(e) => setBuscaNota(e.target.value)}
                placeholder="🔍 Buscar por fornecedor, produto, valor ou NF…"
                className="flex-1 min-w-[220px] px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
              />
              <div className="relative">
                <button type="button" onClick={() => setFiltroAberto((v) => !v)} className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg border ${filtrando ? "border-indigo-400 text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/20" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>
                  <SlidersHorizontal size={14} /> Filtros
                  {(() => { const nAtivos = (filtroConf !== "todas" ? 1 : 0) + (filtroTipo ? 1 : 0) + (filtroPag ? 1 : 0); return nAtivos > 0 ? <span className="text-[10px] font-bold bg-indigo-500 text-white rounded-full w-4 h-4 grid place-items-center">{nAtivos}</span> : null; })()}
                </button>
                {filtroAberto && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setFiltroAberto(false)} />
                    <div className="absolute right-0 mt-1 z-20 w-64 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-lg p-3 space-y-3">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-1">Status</div>
                        <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 w-full">
                          {([["todas", "Todas"], ["conforme", "Conformes"], ["divergente", "Divergentes"]] as const).map(([k, lbl]) => (
                            <button key={k} type="button" onClick={() => setFiltroConf(k)} className={`flex-1 px-1.5 py-1 text-[11px] font-medium rounded-md ${filtroConf === k ? "bg-white dark:bg-gray-900 text-indigo-700 dark:text-indigo-300 shadow-sm" : "text-gray-500"}`}>{lbl}</button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-1">Tipo de documento</div>
                        <select value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value as "" | TipoDocumento)} className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200">
                          <option value="">Todos</option>
                          {(Object.keys(TIPO_DOCUMENTO_LABEL) as TipoDocumento[]).map((t) => <option key={t} value={t}>{TIPO_DOCUMENTO_LABEL[t]}</option>)}
                        </select>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-1">Forma de pagamento</div>
                        <select value={filtroPag} onChange={(e) => setFiltroPag(e.target.value as "" | FormaPagamento)} className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200">
                          <option value="">Todas</option>
                          {(Object.keys(FORMA_PAGAMENTO_LABEL) as FormaPagamento[]).map((p) => <option key={p} value={p}>{FORMA_PAGAMENTO_LABEL[p]}</option>)}
                        </select>
                      </div>
                      {filtrando && <button type="button" onClick={() => { setFiltroConf("todas"); setFiltroTipo(""); setFiltroPag(""); setBuscaNota(""); }} className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline">Limpar filtros</button>}
                    </div>
                  </>
                )}
              </div>
              <Button size="sm" variant="secondary" disabled={!!exportando} onClick={() => void exportar("xlsx")}>
                {exportando === "xlsx" ? "Gerando…" : <span className="inline-flex items-center gap-1.5"><Download size={14} /> XLSX</span>}
              </Button>
              <Button size="sm" variant="secondary" disabled={!!exportando} onClick={() => void exportar("pdf")}>
                {exportando === "pdf" ? "Gerando…" : <span className="inline-flex items-center gap-1.5"><Download size={14} /> PDF</span>}
              </Button>
            </div>
          )}
          {filtrando && <div className="text-[11px] text-gray-400">{pendentesFiltradas.length} de {pendentes.length} nota(s) a conferir{conferidas.length > 0 ? ` · ${conferidasFiltradas.length} conferida(s)` : ""}</div>}
          <RecebimentoTabela notas={pendentesFiltradas} restaurant={restaurant} podeEditar={podeEditar} podeConfig={podeConfig} por={{ id: me?.id || "", nome: me?.nome || "?" }} onExcluir={excluir} onConferir={podeEditar ? conferir : undefined} />

          {/* Histórico de conferidas (abaixo da lista, colapsável) */}
          {conferidas.length > 0 && (
            <details open={filtrando} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 mt-4">
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 flex items-center gap-2"><CheckSquare size={16} /> Conferidas <span className="text-gray-400 font-normal">({filtrando ? `${conferidasFiltradas.length} de ${conferidas.length}` : conferidas.length})</span> <span className="text-[11px] font-normal text-gray-400">— histórico permanente</span></summary>
              <div className="px-3 pb-3 space-y-2">
                {conferidasFiltradas.map((n) => (
                  <div key={n.id} className="bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-800 rounded-xl p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-gray-800 dark:text-gray-100 truncate max-w-[260px]" title={n.emissor || ""}>{n.emissor || "— sem emissor —"}</span>
                        <span className="tabular-nums font-semibold text-gray-700 dark:text-gray-200">{fmtBRL(n.valorTotal)}</span>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-0.5">{tipoLabelDe(n)}{n.numeroNota ? ` · NF ${n.numeroNota}` : ""} · ✓ conferido {n.conferidoEm ? fmtDataHora(n.conferidoEm) : ""}{n.conferidoPor?.nome ? ` · ${n.conferidoPor.nome}` : ""}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => setDetalheHist(n)} className="text-[12px] text-indigo-600 hover:underline px-1">detalhes</button>
                      {podeEditar && <Button size="sm" variant="secondary" onClick={() => void desconferir(n)}>↩ Desfazer</Button>}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}

          {/* Histórico de excluídos (abaixo, colapsável, só config) */}
          {podeConfig && excluidas.length > 0 && (
            <details className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 flex items-center gap-2"><Trash2 size={16} /> Excluídos <span className="text-gray-400 font-normal">({excluidas.length})</span> <span className="text-[11px] font-normal text-gray-400">— somem em 60 dias</span></summary>
              <div className="px-3 pb-3 space-y-2">
                <p className="text-[11px] text-gray-400 px-1">Podem ser <strong>restaurados</strong>. Somem sozinhos depois de <strong>60 dias</strong> (registro apagado; arquivos no Drive permanecem). "Excluir definitivo" apaga o registro na hora; os arquivos ficam no Drive.</p>
                {excluidas.map((n) => (
                  <div key={n.id} className="bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-800 rounded-xl p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-gray-800 dark:text-gray-100 truncate max-w-[260px]" title={n.emissor || ""}>{n.emissor || "— sem emissor —"}</span>
                        <span className="tabular-nums font-semibold text-gray-700 dark:text-gray-200">{fmtBRL(n.valorTotal)}</span>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-0.5">{tipoLabelDe(n)}{n.numeroNota ? ` · NF ${n.numeroNota}` : ""} · excluído {n.excluidoEm ? fmtDataHora(n.excluidoEm) : ""}{n.excluidoPor?.nome ? ` · ${n.excluidoPor.nome}` : ""}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button size="sm" variant="secondary" onClick={() => void restaurar(n)}>↩ Restaurar</Button>
                      <button type="button" onClick={() => void excluirDefinitivo(n)} title="Excluir definitivamente"
                        className="text-[12px] text-rose-600 hover:text-rose-700 hover:underline px-1">Excluir definitivo</button>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}

      {detalheHist && <DetalheModal nota={detalheHist} podeEditar={podeEditar} onClose={() => setDetalheHist(null)} onEditar={() => setDetalheHist(null)} />}

      {escolhendoPedido && (
        <SelecionarPedidoModal
          pedidos={pedidos}
          onEscolher={(p) => { setPedidoAlvo(p); setEscolhendoPedido(false); setEscolhendoTipo(true); }}
          onAvulso={() => { setPedidoAlvo(null); setEscolhendoPedido(false); setEscolhendoTipo(true); }}
          onClose={() => setEscolhendoPedido(false)}
        />
      )}

      {escolhendoTipo && (
        <EscolhaTipoModal
          onClose={() => setEscolhendoTipo(false)}
          onConfirm={(tipo, categoria) => { setTipoSel(tipo); setCategoriaSel(categoria); setEscolhendoTipo(false); setEscolhendoFonte(true); }}
        />
      )}

      {escolhendoFonte && (
        <EscolhaFonteModal
          onClose={() => setEscolhendoFonte(false)}
          onArquivo={(f) => abrirNovo(f)}
          onManual={() => abrirNovo(null)}
        />
      )}

      {novo && (
        <NovoRecebimentoModal
          rid={rid}
          restaurant={restaurant}
          por={{ id: me?.id || "", nome: me?.nome || "?" }}
          arquivoInicial={arquivoInicial}
          tipoDocumento={tipoSel}
          contaCategoria={categoriaSel}
          pedidoAlvo={pedidoAlvo}
          onClose={() => { setNovo(false); setArquivoInicial(null); setPedidoAlvo(null); }}
          onSalvo={() => { setNovo(false); setArquivoInicial(null); setPedidoAlvo(null); }}
        />
      )}
    </PageContainer>
  );
}

// ─── Modal: receber A PARTIR DE um pedido (ou avulso na última opção) ───────
function SelecionarPedidoModal({ pedidos, onEscolher, onAvulso, onClose }: {
  pedidos: Pedido[];
  onEscolher: (p: Pedido) => void;
  onAvulso: () => void;
  onClose: () => void;
}) {
  const [busca, setBusca] = useState("");
  const base = useMemo(() => pedidos.filter((p) => (p.status === "enviado" || p.status === "aprovado") && !p.recebimentoNotaId), [pedidos]);
  const abertos = useMemo(() => {
    const s = busca.trim().toLowerCase();
    return base
      .filter((p) => !s || p.fornecedorNomeSnapshot.toLowerCase().includes(s))
      .sort((a, b) => (b.enviadoEm || b.criadoEm || "").localeCompare(a.enviadoEm || a.criadoEm || ""));
  }, [base, busca]);
  const fmtDia = (s?: string | null) => s ? (s.length <= 10 ? s.split("-").reverse().join("/") : new Date(s).toLocaleDateString("pt-BR")) : "—";

  return (
    <Modal title={<span className="inline-flex items-center gap-2"><Package size={18} /> Receber a partir de…</span>} onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-2">
        <p className="text-[13px] text-gray-500 dark:text-gray-400">Escolha o pedido que está chegando — ou dê entrada avulsa (o sistema tenta casar com um pedido depois).</p>
        {base.length > 4 && (
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar fornecedor…"
              className="w-full pl-8 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100" />
          </div>
        )}
        <div className="max-h-[52vh] overflow-y-auto space-y-1.5 -mx-1 px-1">
          {abertos.length === 0 && (
            <div className="text-center text-[13px] text-gray-400 py-4">{base.length === 0 ? "Nenhum pedido aberto pra receber." : "Nenhum pedido com esse nome."} Use a entrada avulsa abaixo.</div>
          )}
          {abertos.map((p) => (
            <button key={p.id} type="button" onClick={() => onEscolher(p)}
              className="w-full text-left rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:border-indigo-300 dark:hover:border-indigo-700 hover:bg-indigo-50/40 dark:hover:bg-indigo-900/10 px-3 py-2.5 transition-colors">
              <div className="font-semibold text-[14px] text-gray-900 dark:text-gray-100 flex items-center gap-1.5"><Package size={14} className="text-gray-400 shrink-0" /> <span className="min-w-0 break-words">{p.fornecedorNomeSnapshot}</span></div>
              <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 flex items-center gap-2.5 flex-wrap">
                <span className="inline-flex items-center gap-1"><CalendarDays size={11} /> {fmtDia(p.enviadoEm || p.criadoEm)}</span>
                <span>{p.itens.length} {p.itens.length === 1 ? "item" : "itens"}</span>
                {p.totalEstimado != null && p.totalEstimado > 0 && <span className="inline-flex items-center gap-1"><Banknote size={11} /> R$ {p.totalEstimado.toFixed(2)}</span>}
              </div>
            </button>
          ))}

          <button type="button" onClick={onAvulso}
            className="w-full text-left rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-indigo-400 hover:bg-indigo-50/40 dark:hover:bg-indigo-900/10 px-3 py-2.5 transition-colors">
            <div className="font-semibold text-[14px] text-gray-700 dark:text-gray-200 flex items-center gap-1.5"><ReceiptText size={14} className="text-gray-400 shrink-0" /> Recebimento avulso</div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">Sem pedido — o sistema sugere o match se encontrar um.</div>
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ─── Modal: escolher o tipo do documento (1º passo) ─────────────────────────
function EscolhaTipoModal({ onClose, onConfirm }: {
  onClose: () => void;
  onConfirm: (tipo: TipoDocumento, categoria: string) => void;
}) {
  const [tipo, setTipo] = useState<TipoDocumento | null>(null);
  const [categoria, setCategoria] = useState("");
  const Opcao = ({ icon: Icon, label, t }: { icon: LucideIcon; label: string; t: TipoDocumento }) => (
    <button type="button" onClick={() => { if (t === "conta_fixa") setTipo("conta_fixa"); else onConfirm(t, ""); }}
      className={`flex flex-col items-center justify-center gap-2 py-6 rounded-2xl border transition ${tipo === t ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950/30" : "border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800"}`}>
      <Icon size={28} className="text-gray-700 dark:text-gray-200" />
      <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{label}</span>
    </button>
  );
  return (
    <Modal title="O que você vai dar entrada?" onClose={onClose} maxWidth="max-w-sm">
      <div className="grid grid-cols-2 gap-3">
        <Opcao icon={ReceiptText} label="DANFE" t="nota_fiscal" />
        <Opcao icon={Calculator} label="Cupom fiscal" t="cupom_fiscal" />
        <Opcao icon={Package} label="Romaneio" t="romaneio" />
        <Opcao icon={Lightbulb} label="Conta fixa" t="conta_fixa" />
      </div>
      {tipo === "conta_fixa" && (
        <div className="mt-4 space-y-2">
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block">Qual conta?</label>
          <div className="flex flex-wrap gap-2">
            {CONTA_FIXA_CATEGORIAS.map((c) => (
              <button key={c} type="button" onClick={() => setCategoria(c)}
                className={`text-xs font-medium px-3 py-1.5 rounded-lg border ${categoria === c ? "border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-300" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>
                {c}
              </button>
            ))}
          </div>
          <div className="flex justify-end pt-1">
            <Button size="sm" disabled={!categoria} onClick={() => onConfirm("conta_fixa", categoria)}>Continuar →</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ─── Modal: escolher fonte (câmera / galeria / arquivo / manual) ─────────────
// `semManual` esconde a opção Manual — usado ao adicionar páginas extras.
function EscolhaFonteModal({ titulo, semManual, onClose, onArquivo, onManual }: {
  titulo?: string;
  semManual?: boolean;
  onClose: () => void;
  onArquivo: (f: File) => void;
  onManual?: () => void;
}) {
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const Opcao = ({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}
      className="flex flex-col items-center justify-center gap-2 py-6 rounded-2xl border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 transition">
      <Icon size={28} className="text-gray-700 dark:text-gray-200" />
      <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{label}</span>
    </button>
  );
  return (
    <Modal title={titulo || "Como você quer dar entrada?"} onClose={onClose} maxWidth="max-w-sm">
      <div className={`grid ${semManual ? "grid-cols-3" : "grid-cols-2"} gap-3`}>
        <Opcao icon={Camera} label="Câmera" onClick={() => camRef.current?.click()} />
        <Opcao icon={ImageIcon} label="Galeria" onClick={() => galRef.current?.click()} />
        <Opcao icon={FileText} label="Arquivo (PDF)" onClick={() => pdfRef.current?.click()} />
        {!semManual && <Opcao icon={Pencil} label="Manual" onClick={() => onManual?.()} />}
      </div>
      <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.currentTarget.value = ""; if (f) onArquivo(f); }} />
      <input ref={galRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.currentTarget.value = ""; if (f) onArquivo(f); }} />
      <input ref={pdfRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.currentTarget.value = ""; if (f) onArquivo(f); }} />
      {!semManual && <p className="text-[11px] text-gray-400 mt-3 text-center">Câmera, galeria e PDF fazem a leitura automática. "Manual" abre o formulário em branco.</p>}
    </Modal>
  );
}

// ─── Configurações: pasta do Drive ──────────────────────────────────────────
// A pasta é derivada da pasta-raiz única do restaurante (Configurações › Google
// Drive). O módulo grava em {raiz}/planejamento.app/Recebimento/<semana>/.
function RecebimentoConfig({ restaurant }: { restaurant: { nome?: string; driveRootFolderId?: string; driveRootFolderNome?: string } }) {
  return (
    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3 max-w-2xl">
      <h3 className="font-semibold text-gray-900 dark:text-gray-100">Pasta do Drive pras notas</h3>
      <p className="text-sm text-gray-500 dark:text-gray-400">
        As notas recebidas são arquivadas na pasta-raiz do restaurante, em <code>planejamento.app/Recebimento/</code>. O sistema cria automaticamente subpastas por semana (segunda→domingo), nomeadas <code>dd.mm.aa a dd.mm.aa</code>.
      </p>
      {restaurant.driveRootFolderId
        ? <p className="text-sm text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5"><FolderOpen size={14} /> {restaurant.driveRootFolderNome || "pasta-raiz configurada"}</p>
        : <p className="text-sm text-amber-600">Defina a pasta raiz do restaurante em Configurações › Google Drive.</p>}
    </div>
  );
}

// ─── Tabela de recebimentos ─────────────────────────────────────────────────
// Chaves de ordenação: as fixas + "venc:<i>" (coluna de vencimento dinâmica).
type SortKey = "recebido" | "tipo" | "emissao" | "nf" | "emissor" | "valor" | "recebeu" | "conforme" | "pgto" | `venc:${number}`;
const tipoLabelDe = (n: RecebimentoNota): string => n.tipoDocumento
  ? TIPO_DOCUMENTO_LABEL[n.tipoDocumento] + (n.tipoDocumento === "conta_fixa" && n.contaCategoria ? ` · ${n.contaCategoria}` : "")
  : "—";
// Sombreamento da linha: divergência = vermelho (prioridade), romaneio aguardando
// nota = amarelo, documento fiscal (DANFE/cupom/conta fixa) = verde.
function tintLinha(n: RecebimentoNota): string {
  if (!n.conforme) return "bg-rose-50/50 dark:bg-rose-950/10 hover:bg-rose-50 dark:hover:bg-rose-950/20";
  if (n.tipoDocumento === "romaneio") return "bg-amber-50/70 dark:bg-amber-950/15 hover:bg-amber-100/70 dark:hover:bg-amber-950/25";
  return "bg-emerald-50/50 dark:bg-emerald-950/10 hover:bg-emerald-50 dark:hover:bg-emerald-950/20";
}
function tintCard(n: RecebimentoNota): string {
  if (!n.conforme) return "bg-rose-50/60 dark:bg-rose-950/15 border-rose-200 dark:border-rose-900/40";
  if (n.tipoDocumento === "romaneio") return "bg-amber-50/70 dark:bg-amber-950/15 border-amber-200 dark:border-amber-900/40";
  return "bg-emerald-50/50 dark:bg-emerald-950/12 border-emerald-200 dark:border-emerald-900/40";
}
function RecebimentoTabela({ notas, restaurant, podeEditar, podeConfig, por, onExcluir, onConferir }: {
  notas: RecebimentoNota[];
  restaurant: { driveRootFolderId?: string };
  podeEditar: boolean;
  podeConfig: boolean;
  por: { id: string; nome: string };
  onExcluir: (n: RecebimentoNota) => void;
  onConferir?: (n: RecebimentoNota) => void;
}) {
  const temAcoes = !!onConferir || podeConfig;
  const [detalhe, setDetalhe] = useState<RecebimentoNota | null>(null);
  const [editar, setEditar] = useState<RecebimentoNota | null>(null);
  const [incluirDanfe, setIncluirDanfe] = useState<RecebimentoNota | null>(null);
  const ehRomaneio = (n: RecebimentoNota) => n.tipoDocumento === "romaneio";
  const [sortKey, setSortKey] = useState<SortKey>("recebido");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  function ordenarPor(k: SortKey) {
    if (k === sortKey) { setSortDir((d) => (d === "asc" ? "desc" : "asc")); return; }
    setSortKey(k);
    // Vencimento e datas com texto: padrão crescente p/ venc (mais próximo 1º); desc p/ recebido/emissão/valor.
    setSortDir(k === "recebido" || k === "emissao" || k === "valor" ? "desc" : "asc");
  }

  const ordenadas = useMemo(() => {
    const val = (n: RecebimentoNota): string | number => {
      if (sortKey.startsWith("venc:")) {
        const i = parseInt(sortKey.slice(5), 10);
        // Sem essa parcela → joga pro fim (sentinela alta).
        return vencimentosDe(n)[i] || "9999-12-31";
      }
      switch (sortKey) {
        case "recebido": return n.recebidoEm || "";
        case "tipo": return tipoLabelDe(n);
        case "emissao": return n.dataEmissao || "";
        case "nf": { const x = parseInt((n.numeroNota || "").replace(/\D/g, ""), 10); return Number.isFinite(x) ? x : -1; }
        case "emissor": return (n.emissor || "").toLowerCase();
        case "valor": return n.valorTotal ?? -1;
        case "recebeu": return (n.recebidoPor?.nome || "").toLowerCase();
        case "conforme": return n.conforme ? 1 : 0;
        case "pgto": return n.formaPagamento ? FORMA_PAGAMENTO_LABEL[n.formaPagamento] : "~";
        default: return "";
      }
    };
    const arr = [...notas];
    arr.sort((a, b) => {
      const va = val(a), vb = val(b);
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "pt-BR");
      return sortDir === "asc" ? c : -c;
    });
    return arr;
  }, [notas, sortKey, sortDir]);

  if (notas.length === 0) {
    return <div className="text-center text-sm text-gray-400 py-12">Tudo conferido! Nenhuma nota pendente.</div>;
  }

  const seta = (k: SortKey) => sortKey === k ? (sortDir === "asc" ? " ▲" : " ▼") : "";
  const Th = ({ k, label, alinhar }: { k: SortKey; label: string; alinhar?: "right" | "center" }) => (
    <th className={`px-2.5 py-2.5 ${alinhar === "right" ? "text-right" : alinhar === "center" ? "text-center" : ""}`}>
      <button type="button" onClick={() => ordenarPor(k)}
        className={`font-medium hover:text-gray-700 dark:hover:text-gray-200 ${sortKey === k ? "text-gray-800 dark:text-gray-100 font-semibold" : ""}`}>
        {label}{seta(k)}
      </button>
    </th>
  );

  return (
    <>
    {/* Desktop: tabela */}
    <div className="hidden sm:block bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-gray-400 border-b border-gray-200 dark:border-gray-800">
            <Th k="emissor" label="Emissor" />
            <Th k="emissao" label="Emissão" />
            <Th k="valor" label="Valor" alinhar="right" />
            <Th k="conforme" label="Conforme?" alinhar="center" />
            <Th k="venc:0" label="Vencimento" />
            <Th k="pgto" label="Pgto" />
            <th className="px-2.5 py-2.5 font-medium text-center">Nota</th>
            {temAcoes && <th className="px-2.5 py-2.5 font-medium text-right">Ações</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {ordenadas.map((n) => { const vs = vencimentosDe(n); return (
            <tr key={n.id} className={`group transition-colors ${tintLinha(n)}`}>
              {/* Emissor — clicável abre detalhes; tipo · NF · recebido em na sublinha */}
              <td className="px-2.5 py-3">
                <button type="button" onClick={() => setDetalhe(n)} className="flex flex-col items-start text-left max-w-[200px] group/btn">
                  <span className="font-semibold text-gray-800 dark:text-gray-100 truncate max-w-[200px] group-hover/btn:text-indigo-600 dark:group-hover/btn:text-indigo-400" title={n.emissor || ""}>{n.emissor || "— sem emissor —"}</span>
                  <span className="text-[11px] text-gray-400 truncate max-w-[200px]">
                    {tipoLabelDe(n)}{n.numeroNota ? ` · NF ${n.numeroNota}${n.serieNota ? `/${n.serieNota}` : ""}` : ""} · {fmtDataHora(n.recebidoEm)}
                  </span>
                </button>
              </td>
              <td className="px-2.5 py-3 tabular-nums text-gray-500 whitespace-nowrap">{fmtDataBR(n.dataEmissao) || "—"}</td>
              <td className="px-2.5 py-3 text-right tabular-nums font-semibold text-gray-800 dark:text-gray-100 whitespace-nowrap">{fmtBRL(n.valorTotal)}</td>
              <td className="px-2.5 py-3 text-center">
                {n.conforme
                  ? <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"><Check size={12} /> Sim</span>
                  : <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300" title={n.divergencia || ""}><span className="inline-flex items-center gap-1"><TriangleAlert size={12} /> Não</span></span>}
              </td>
              <td className="px-2.5 py-3 tabular-nums text-gray-500 whitespace-nowrap">
                {vs.length === 0 ? "—" : (
                  <>{fmtDataBR(vs[0])}{vs.length > 1 && <span className="ml-1.5 text-[10px] text-gray-400" title={`${vs.length} parcelas: ${vs.map(fmtDataBR).join(", ")}`}>+{vs.length - 1}</span>}</>
                )}
              </td>
              <td className="px-2.5 py-3 whitespace-nowrap text-gray-600 dark:text-gray-300">{n.formaPagamento ? (() => { const Ic = FORMA_PAGAMENTO_LUCIDE[n.formaPagamento!]; return <span className="inline-flex items-center gap-1"><Ic size={13} /> {FORMA_PAGAMENTO_LABEL[n.formaPagamento!]}</span>; })() : "—"}</td>
              <td className="px-2.5 py-3 text-center">
                {n.notaDriveUrl ? (
                  <span className="inline-flex items-center gap-1">
                    <a href={n.notaDriveUrl} target="_blank" rel="noreferrer" title="Abrir nota no Drive"
                      className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition-colors">
                      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></svg>
                    </a>
                    {n.notaPaginas && n.notaPaginas.length > 1 && <span className="text-[10px] text-gray-400" title={`${n.notaPaginas.length} páginas`}><FileText size={11} className="inline align-[-1px]" />{n.notaPaginas.length}</span>}
                    {n.boletos && n.boletos.length > 0 && <span className="text-[10px] text-gray-400" title={`${n.boletos.length} boleto(s) anexado(s)`}><ReceiptText size={11} className="inline align-[-1px]" />{n.boletos.length}</span>}
                  </span>
                ) : <span className="text-gray-300">—</span>}
              </td>
              {temAcoes && (
                <td className="px-2.5 py-3">
                  <div className="flex items-center justify-end gap-1.5">
                    {podeEditar && ehRomaneio(n) && (
                      <button type="button" onClick={() => setIncluirDanfe(n)} title="Incluir a DANFE recebida deste romaneio"
                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors">
                        <FileText size={16} />
                      </button>
                    )}
                    {onConferir && (
                      <button type="button" onClick={() => setDetalhe(n)} title="Abrir pra conferir"
                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                      </button>
                    )}
                    {podeConfig && (
                      <button type="button" onClick={() => onExcluir(n)} title="Excluir recebimento"
                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/30 transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /></svg>
                      </button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ); })}
        </tbody>
      </table>
    </div>
    {/* Mobile: cards */}
    <div className="sm:hidden space-y-2">
      {ordenadas.map((n) => { const vs = vencimentosDe(n); return (
        <div key={n.id} className={`rounded-xl border p-3 ${tintCard(n)}`}>
          <button type="button" onClick={() => setDetalhe(n)} className="w-full flex items-start justify-between gap-3 text-left">
            <div className="min-w-0">
              <div className="font-semibold text-gray-800 dark:text-gray-100 truncate" title={n.emissor || ""}>{n.emissor || "— sem emissor —"}</div>
              <div className="text-[11px] text-gray-400 truncate">{tipoLabelDe(n)}{n.numeroNota ? ` · NF ${n.numeroNota}${n.serieNota ? `/${n.serieNota}` : ""}` : ""}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="font-bold text-gray-800 dark:text-gray-100 tabular-nums">{fmtBRL(n.valorTotal)}</div>
              {n.conforme
                ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 inline-flex items-center gap-1"><Check size={11} /> Conforme</span>
                : <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300 inline-flex items-center gap-1"><TriangleAlert size={11} /> Divergência</span>}
            </div>
          </button>
          <div className="flex items-center justify-between mt-2 pt-2 border-t border-gray-100 dark:border-gray-800 text-[12px] text-gray-500">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="tabular-nums inline-flex items-center gap-1"><CalendarDays size={12} /> emissão {fmtDataBR(n.dataEmissao) || "—"}</span>
              {vs.length > 0 && <span className="tabular-nums inline-flex items-center gap-1"><CreditCard size={12} /> venc. {fmtDataBR(vs[0])}{vs.length > 1 ? ` +${vs.length - 1}` : ""}</span>}
              {n.formaPagamento && (() => { const Ic = FORMA_PAGAMENTO_LUCIDE[n.formaPagamento!]; return <span className="inline-flex items-center gap-1"><Ic size={13} /> {FORMA_PAGAMENTO_LABEL[n.formaPagamento!]}</span>; })()}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {podeEditar && ehRomaneio(n) && (
                <button type="button" onClick={() => setIncluirDanfe(n)} title="Incluir a DANFE recebida deste romaneio"
                  className="inline-flex items-center gap-1 px-3 h-9 rounded-lg text-[13px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 active:bg-amber-100 transition-colors">
                  <FileText size={15} /> DANFE
                </button>
              )}
              {onConferir && (
                <button type="button" onClick={() => setDetalhe(n)} title="Abrir pra conferir"
                  className="inline-flex items-center gap-1 px-3 h-9 rounded-lg text-[13px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 active:bg-emerald-100 transition-colors">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                  Conferir
                </button>
              )}
              {n.notaDriveUrl && (
                <a href={n.notaDriveUrl} target="_blank" rel="noreferrer" title="Abrir nota no Drive"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-gray-500 bg-gray-50 dark:bg-gray-800 hover:text-indigo-600 active:bg-indigo-50 transition-colors">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></svg>
                </a>
              )}
              {podeConfig && (
                <button type="button" onClick={() => onExcluir(n)} title="Excluir recebimento"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-gray-400 bg-gray-50 dark:bg-gray-800 hover:text-rose-600 active:bg-rose-50 transition-colors">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /></svg>
                </button>
              )}
            </div>
          </div>
        </div>
      ); })}
    </div>
    <p className="text-[11px] text-gray-400 mt-2 px-1">Versão resumida. Baixe <strong>XLSX</strong> ou <strong>PDF</strong> para a tabela completa (CNPJ, quem recebeu, divergência, todas as parcelas e semana).</p>
    {detalhe && <DetalheModal nota={detalhe} podeEditar={podeEditar} onClose={() => setDetalhe(null)} onEditar={(n) => { setDetalhe(null); setEditar(n); }} onConferir={onConferir} onIncluirDanfe={podeEditar ? (n) => { setDetalhe(null); setIncluirDanfe(n); } : undefined} />}
    {editar && <EditarRecebimentoModal nota={editar} restaurant={restaurant} onClose={() => setEditar(null)} onSaved={() => setEditar(null)} />}
    {incluirDanfe && <IncluirDanfeModal nota={incluirDanfe} restaurant={restaurant} por={por} onClose={() => setIncluirDanfe(null)} onSaved={() => setIncluirDanfe(null)} />}
    </>
  );
}

// ─── Modal: detalhes de um recebimento ──────────────────────────────────────
function DetalheModal({ nota, podeEditar, onClose, onEditar, onConferir, onIncluirDanfe }: { nota: RecebimentoNota; podeEditar: boolean; onClose: () => void; onEditar: (n: RecebimentoNota) => void; onConferir?: (n: RecebimentoNota) => void; onIncluirDanfe?: (n: RecebimentoNota) => void }) {
  const [repro, setRepro] = useState(false);
  const [reproMsg, setReproMsg] = useState("");
  const temArquivo = !!(nota.notaDriveFileId || nota.notaPaginas?.length);
  async function reprocessar() {
    if (!window.confirm("Reprocessar esta nota pela IA? Relê o arquivo e sobrescreve emissor, valor e data.")) return;
    setRepro(true); setReproMsg("");
    try {
      const r = await fetch("/api/recebimento-reprocessar", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify({ notaIds: [nota.id], force: true }) });
      const j = await r.json().catch(() => ({})) as { atualizados?: number; semArquivo?: number; ocrFalhou?: number; baixaFalhou?: number; nadaNovo?: number; error?: string };
      if (!r.ok) setReproMsg(j.error || "Falha no reprocessamento.");
      else if (j.atualizados) setReproMsg("✓ Nota atualizada — feche e reabra pra ver os campos novos.");
      else if (j.semArquivo) setReproMsg("Esta nota não tem imagem/PDF salvo pra reler — edite na mão.");
      else if (j.ocrFalhou) setReproMsg("A IA não conseguiu ler o arquivo desta nota.");
      else if (j.baixaFalhou) setReproMsg("Falha ao baixar o arquivo do Drive.");
      else setReproMsg("Releu o arquivo, mas não achou emissor/valor/data pra preencher.");
    } catch { setReproMsg("Disparado no servidor — os campos atualizam sozinhos."); }
    setRepro(false);
  }
  const linha = (label: string, valor?: string | number | null) => (valor != null && valor !== "") ? (
    <div className="flex justify-between gap-3 py-1 border-b border-gray-100 dark:border-gray-800 text-sm">
      <span className="text-gray-500 dark:text-gray-400">{label}</span>
      <span className="text-right text-gray-800 dark:text-gray-200 break-all">{valor}</span>
    </div>
  ) : null;
  return (
    <Modal title={<span className="inline-flex items-center gap-2"><ReceiptText size={18} /> Detalhes do recebimento</span>} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-1">
        {linha("Recebido em", fmtDataHora(nota.recebidoEm))}
        {nota.tipoDocumento && linha("Tipo", tipoLabelDe(nota))}
        {linha("Recebido por", nota.recebidoPor?.nome)}
        {nota.formaPagamento && linha("Forma de pagamento", FORMA_PAGAMENTO_LABEL[nota.formaPagamento])}
        {linha("Emissor", nota.emissor)}
        {linha("CNPJ", nota.cnpjEmissor)}
        {linha("Nº NF / série", nota.numeroNota ? `${nota.numeroNota}${nota.serieNota ? "/" + nota.serieNota : ""}` : null)}
        {linha("Chave de acesso", nota.chaveAcesso)}
        {linha("Data de emissão", fmtDataBR(nota.dataEmissao))}
        {linha("Valor dos produtos", nota.valorProdutos != null ? fmtBRL(nota.valorProdutos) : null)}
        {linha("Impostos", nota.valorImpostos != null ? fmtBRL(nota.valorImpostos) : null)}
        {linha("Valor total", nota.valorTotal != null ? fmtBRL(nota.valorTotal) : null)}
        {linha("Conforme?", nota.conforme ? "Sim" : "Não")}
        {!nota.conforme && linha("Divergência", nota.divergencia)}
      </div>
      {nota.itens && nota.itens.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1">Itens ({nota.itens.length})</div>
          <div className="max-h-60 overflow-auto rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            {nota.itens.map((it, i) => (
              <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                <span className="flex-1">{it.descricao || "—"}</span>
                <span className="shrink-0 tabular-nums text-gray-500">{it.quantidade ?? "—"}{it.unidade ? ` ${it.unidade}` : ""}</span>
                <span className="shrink-0 tabular-nums text-gray-500">{it.valorUnitario != null ? `× ${fmtBRL(it.valorUnitario)}` : ""}</span>
                <span className="shrink-0 tabular-nums w-20 text-right">{it.valorTotal != null ? fmtBRL(it.valorTotal) : "—"}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {nota.duplicatas && nota.duplicatas.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1">Faturas / duplicatas ({nota.duplicatas.length})</div>
          <div className="max-h-48 overflow-auto rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            {nota.duplicatas.map((d, i) => (
              <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                <span className="flex-1">{d.numero ? `Parcela ${d.numero}` : `Parcela ${i + 1}`}</span>
                <span className="shrink-0 tabular-nums text-gray-500">{d.vencimento ? `vence ${fmtDataBR(d.vencimento)}` : "—"}</span>
                <span className="shrink-0 tabular-nums w-20 text-right">{d.valor != null ? fmtBRL(d.valor) : "—"}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {nota.notaPaginas && nota.notaPaginas.length > 1 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1">Páginas da nota ({nota.notaPaginas.length})</div>
          <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            {nota.notaPaginas.map((p, i) => (
              <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                <span className="truncate flex-1 inline-flex items-center gap-1"><FileText size={12} className="shrink-0" /> {p.nome}</span>
                {p.driveUrl && <a href={p.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-indigo-600 hover:underline">abrir ↗</a>}
              </div>
            ))}
          </div>
        </div>
      )}
      {nota.comprovantes && nota.comprovantes.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1">Comprovantes ({nota.comprovantes.length})</div>
          <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            {nota.comprovantes.map((c, i) => (
              <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                <span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> {c.nome}</span>
                {c.driveUrl && <a href={c.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-indigo-600 hover:underline">abrir ↗</a>}
              </div>
            ))}
          </div>
        </div>
      )}
      {nota.boletos && nota.boletos.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1">Boletos ({nota.boletos.length})</div>
          <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            {nota.boletos.map((b, i) => (
              <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                <span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> {b.nome}</span>
                {b.driveUrl && <a href={b.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-indigo-600 hover:underline">abrir ↗</a>}
              </div>
            ))}
          </div>
        </div>
      )}
      {nota.romaneioPaginas && nota.romaneioPaginas.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1 inline-flex items-center gap-1.5"><Package size={13} /> Romaneio original ({nota.romaneioPaginas.length}) <span className="font-normal text-gray-400">— substituído pela DANFE</span></div>
          <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            {nota.romaneioPaginas.map((p, i) => (
              <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                <span className="truncate flex-1 inline-flex items-center gap-1"><Package size={12} className="shrink-0" /> {p.nome}</span>
                {p.driveUrl && <a href={p.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-indigo-600 hover:underline">abrir ↗</a>}
              </div>
            ))}
          </div>
        </div>
      )}
      {nota.romaneioConvertidoEm && (
        <div className="mt-3 text-[12px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/40 rounded-lg px-3 py-2"><FileText size={12} className="inline align-[-1px] mr-1" />DANFE incluída em {fmtDataHora(nota.romaneioConvertidoEm)}{nota.romaneioConvertidoPor?.nome ? ` por ${nota.romaneioConvertidoPor.nome}` : ""} — recebido originalmente como romaneio.</div>
      )}
      {nota.conferidoEm && (
        <div className="mt-3 text-[12px] text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-900/40 rounded-lg px-3 py-2">✓ Conferido em {fmtDataHora(nota.conferidoEm)}{nota.conferidoPor?.nome ? ` por ${nota.conferidoPor.nome}` : ""}</div>
      )}
      {reproMsg && <div className="mt-3 text-[12px] text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2">{reproMsg}</div>}
      {nota.tipoDocumento !== "conta_fixa" && <VincularPedidoBlock nota={nota} podeEditar={podeEditar} />}
      <div className="flex justify-end items-center gap-2 pt-3 flex-wrap">
        {nota.notaDriveUrl && <a href={nota.notaDriveUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300">↗ Abrir nota no Drive</a>}
        {onIncluirDanfe && nota.tipoDocumento === "romaneio" && (
          <button type="button" onClick={() => onIncluirDanfe(nota)}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 hover:bg-amber-100 dark:hover:bg-amber-900/40"><span className="inline-flex items-center gap-1.5"><FileText size={13} /> Incluir DANFE recebida</span></button>
        )}
        {podeEditar && temArquivo && <Button size="sm" variant="secondary" disabled={repro} onClick={() => void reprocessar()}><span className="inline-flex items-center gap-1.5"><Sparkles size={14} /> {repro ? "Reprocessando…" : "Reprocessar (IA)"}</span></Button>}
        {podeEditar && <Button size="sm" variant="secondary" onClick={() => onEditar(nota)}><span className="inline-flex items-center gap-1.5"><Pencil size={14} /> Editar</span></Button>}
        <Button size="sm" variant="secondary" onClick={onClose}>Fechar</Button>
        {onConferir && !nota.conferidoEm && (
          <button type="button" onClick={() => { onConferir(nota); onClose(); }}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
            Conferir
          </button>
        )}
      </div>
    </Modal>
  );
}

// ─── Vínculo NF ⇄ Pedido de compra (baixa + conferência item-a-item) ─────────
// Camada 1 (código) sugere o pedido mais provável; camada 2 (IA) confere item a
// item e o resultado fica cacheado na NF (matchIA). Ao vincular, dá baixa no
// pedido (bidirecional) e sugere o status conforme/divergente.
const normNome = (s?: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

function VincularPedidoBlock({ nota, podeEditar }: { nota: RecebimentoNota; podeEditar: boolean }) {
  const { pessoa: me } = useAuth();
  const rid = nota.restaurantId;
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [alvoId, setAlvoId] = useState<string>("");
  const [analisando, setAnalisando] = useState(false);
  const [erro, setErro] = useState("");
  const [statusOverride, setStatusOverride] = useState<PedidoStatus | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [expandido, setExpandido] = useState(false);
  const analisadoParaRef = useRef<string>("");

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "pedidos"), where("restaurantId", "==", rid)),
      (snap) => setPedidos(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Pedido)), () => setPedidos([]));
  }, [rid]);
  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "fornecedores"), where("restaurantId", "==", rid)),
      (snap) => setFornecedores(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Fornecedor)), () => setFornecedores([]));
  }, [rid]);

  const vinculado = useMemo(() => nota.pedidoVinculadoId ? pedidos.find(p => p.id === nota.pedidoVinculadoId) || null : null, [nota.pedidoVinculadoId, pedidos]);
  const candidatos = useMemo(() => vinculado ? [] : montarCandidatos(nota, pedidos, fornecedores), [vinculado, nota, pedidos, fornecedores]);

  // Alvo = pedido vinculado, ou o escolhido, ou o melhor candidato.
  useEffect(() => {
    if (vinculado) { setAlvoId(vinculado.id); return; }
    if (!alvoId && candidatos.length > 0) setAlvoId(candidatos[0].pedido.id);
  }, [vinculado, candidatos, alvoId]);

  const alvo = useMemo(() => pedidos.find(p => p.id === alvoId) || null, [pedidos, alvoId]);
  const temItensNota = (nota.itens?.length || 0) > 0;

  const analisar = useCallback(async (pedido: Pedido) => {
    if (!temItensNota) return;   // sem itens lidos não dá pra conferir quantidade
    setAnalisando(true); setErro("");
    try {
      const r = await fetch("/api/recebimento-match-ia", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({
          nota: { emissor: nota.emissor, valorTotal: nota.valorTotal ?? nota.valorProdutos, dataEmissao: nota.dataEmissao || nota.recebidoEm?.slice(0, 10) },
          pedido: { fornecedor: pedido.fornecedorNomeSnapshot, totalEstimado: pedido.totalEstimado, enviadoEm: pedido.enviadoEm || pedido.criadoEm },
          itensNota: (nota.itens || []).map(it => ({ descricao: it.descricao, quantidade: it.quantidade, unidade: it.unidade, valorTotal: it.valorTotal })),
          itensPedido: pedido.itens.map(it => ({ nome: it.insumoNomeSnapshot, qtdPedida: it.qtdPedida, unidade: it.unidadeSnapshot })),
        }),
      });
      const j = await r.json() as { resumo?: string; statusSugerido?: "recebido_ok" | "recebido_div"; itens?: RecebimentoMatchItem[]; error?: string };
      if (!r.ok) { setErro(j.error || "Falha ao conferir com a IA."); return; }
      const matchIA: RecebimentoMatchIA = {
        pedidoId: pedido.id, analisadoEm: new Date().toISOString(),
        resumo: j.resumo || "", statusSugerido: j.statusSugerido === "recebido_div" ? "recebido_div" : "recebido_ok",
        itens: Array.isArray(j.itens) ? j.itens : [],
      };
      await updateDoc(doc(db, "recebimentos", nota.id), sanitizeForFirestore({ matchIA }));
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro na conferência."); }
    finally { setAnalisando(false); }
  }, [nota, temItensNota]);

  // Conferência automática (uma vez por pedido-alvo), cacheada na NF.
  useEffect(() => {
    if (!podeEditar || vinculado || !alvo || analisando) return;
    const jaTem = nota.matchIA?.pedidoId === alvo.id;
    if (jaTem || analisadoParaRef.current === alvo.id) return;
    analisadoParaRef.current = alvo.id;
    void analisar(alvo);
  }, [podeEditar, vinculado, alvo, nota.matchIA, analisando, analisar]);

  const match = nota.matchIA && alvo && nota.matchIA.pedidoId === alvo.id ? nota.matchIA : null;
  const statusFinal: PedidoStatus = statusOverride || match?.statusSugerido || "recebido_ok";

  async function vincular() {
    if (!me || !alvo) return;
    setSalvando(true); setErro("");
    try {
      const now = new Date().toISOString();
      // Mapa nome→diff pra preencher qtdRecebida item a item.
      const porNome: Record<string, RecebimentoMatchItem> = {};
      for (const it of match?.itens || []) if (it.insumoNomePedido) porNome[normNome(it.insumoNomePedido)] = it;
      const itensRec: PedidoItem[] = alvo.itens.map(it => {
        const d = porNome[normNome(it.insumoNomeSnapshot)];
        const qtdRecebida = d ? (d.status === "faltou" ? 0 : (d.qtdNota ?? it.qtdPedida)) : it.qtdPedida;
        return { ...it, qtdRecebida };
      });
      await updateDoc(doc(db, "pedidos", alvo.id), sanitizeForFirestore({
        itens: itensRec, status: statusFinal, recebidoEm: now, recebidoPor: me.id,
        recebimentoNotaId: nota.id, recebimentoVinculadoEm: now, recebimentoVinculadoPor: me.id,
        observacaoRecebimento: match?.resumo || undefined, atualizadoEm: now,
      }));
      await updateDoc(doc(db, "recebimentos", nota.id), sanitizeForFirestore({
        pedidoVinculadoId: alvo.id, pedidoVinculadoEm: now, pedidoVinculadoPor: { id: me.id, nome: me.nome },
        conforme: statusFinal === "recebido_ok",
        divergencia: statusFinal === "recebido_div" ? (match?.resumo || "Divergência no recebimento") : deleteField(),
      }));
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao vincular."); }
    finally { setSalvando(false); }
  }

  async function desvincular() {
    if (!me || !vinculado) return;
    if (!window.confirm("Desvincular esta nota do pedido? O pedido volta para 'Enviado' (aguardando recebimento).")) return;
    setSalvando(true); setErro("");
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, "pedidos", vinculado.id), sanitizeForFirestore({
        status: "enviado", recebidoEm: deleteField(), recebidoPor: deleteField(),
        recebimentoNotaId: deleteField(), recebimentoVinculadoEm: deleteField(), recebimentoVinculadoPor: deleteField(),
        atualizadoEm: now,
      }));
      await updateDoc(doc(db, "recebimentos", nota.id), sanitizeForFirestore({
        pedidoVinculadoId: deleteField(), pedidoVinculadoEm: deleteField(), pedidoVinculadoPor: deleteField(),
      }));
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao desvincular."); }
    finally { setSalvando(false); }
  }

  const fmtDia = (s?: string | null) => s ? (s.length <= 10 ? s.split("-").reverse().join("/") : fmtDataBR(s.slice(0, 10))) : "—";
  const pedidoLabel = (p: Pedido) => `${p.fornecedorNomeSnapshot} · ${fmtDia(p.enviadoEm || p.criadoEm)} · ${fmtBRL(p.totalEstimado)} · ${p.itens.length} itens`;

  const STATUS_ITEM: Record<RecebimentoMatchItem["status"], { label: string; cls: string; dot: string }> = {
    ok:        { label: "OK",         cls: "text-emerald-700 dark:text-emerald-300", dot: "bg-emerald-500" },
    qtd_menor: { label: "veio menos", cls: "text-amber-700 dark:text-amber-300",     dot: "bg-amber-500" },
    qtd_maior: { label: "veio mais",  cls: "text-amber-700 dark:text-amber-300",     dot: "bg-amber-500" },
    faltou:    { label: "faltou",     cls: "text-red-700 dark:text-red-300",         dot: "bg-red-500" },
    extra:     { label: "extra",      cls: "text-indigo-700 dark:text-indigo-300",   dot: "bg-indigo-400" },
  };

  // ── Já vinculado ──
  if (vinculado) {
    const m = nota.matchIA?.pedidoId === vinculado.id ? nota.matchIA : null;
    return (
      <div className="mt-3 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-900/15 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800 dark:text-emerald-200"><Package size={15} /> Vinculada a um pedido</span>
          {podeEditar && <button type="button" onClick={() => void desvincular()} disabled={salvando} className="text-[11px] text-gray-500 hover:text-red-600 hover:underline">desvincular</button>}
        </div>
        <div className="text-[12px] text-gray-600 dark:text-gray-300 mt-1">{pedidoLabel(vinculado)}</div>
        {m && (
          <>
            {m.resumo && <div className="text-[12px] text-gray-600 dark:text-gray-300 mt-1.5 italic">{m.resumo}</div>}
            <MatchItens itens={m.itens} statusMap={STATUS_ITEM} />
          </>
        )}
        {erro && <div className="text-[11px] text-red-600 mt-1">{erro}</div>}
      </div>
    );
  }

  // ── Sem pedidos abertos ──
  if (candidatos.length === 0) {
    return (
      <div className="mt-3 rounded-xl border border-gray-200 dark:border-gray-800 px-3 py-2.5 text-[12px] text-gray-500">
        <span className="inline-flex items-center gap-1.5 font-medium text-gray-600 dark:text-gray-300"><Package size={14} /> Vincular a um pedido</span>
        <div className="mt-1">Nenhum pedido aberto (enviado/aprovado) pra vincular. Crie e envie o pedido no módulo Compras.</div>
      </div>
    );
  }

  // ── Não vinculado: sugestão + escolha + conferência ──
  const top = candidatos[0];
  return (
    <div className="mt-3 rounded-xl border border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-900/10 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-800 dark:text-indigo-200"><Package size={15} /> Vincular a um pedido</span>
        {top.forte && alvoId === top.pedido.id && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">sugestão forte</span>}
      </div>

      {/* Escolha do pedido */}
      <div className="mt-2">
        <label className="block text-[11px] text-gray-500 mb-1">Pedido</label>
        <select value={alvoId} onChange={e => { setAlvoId(e.target.value); setStatusOverride(null); }}
          className="w-full text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1.5">
          {candidatos.map(c => (
            <option key={c.pedido.id} value={c.pedido.id}>{pedidoLabel(c.pedido)}{c.motivos.length ? ` — ${c.motivos.join(", ")}` : ""}</option>
          ))}
        </select>
      </div>

      {/* Conferência item-a-item (IA) */}
      {!temItensNota && (
        <div className="mt-2 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-2 py-1.5">Esta nota não tem itens lidos — dá pra vincular e dar baixa, mas não dá pra conferir item a item. (Reprocesse pela IA pra extrair os itens.)</div>
      )}
      {temItensNota && analisando && <div className="mt-2 text-[12px] text-gray-500 inline-flex items-center gap-1.5"><Sparkles size={13} className="animate-pulse" /> Conferindo itens com a IA…</div>}
      {temItensNota && match && (
        <div className="mt-2">
          {match.resumo && <div className="text-[12px] text-gray-700 dark:text-gray-300 italic">{match.resumo}</div>}
          <MatchItens itens={match.itens} statusMap={STATUS_ITEM} expandido={expandido} onToggle={() => setExpandido(v => !v)} />
          <button type="button" onClick={() => alvo && void analisar(alvo)} disabled={analisando} className="text-[11px] text-indigo-600 hover:underline mt-1 inline-flex items-center gap-1"><Sparkles size={11} /> Reanalisar</button>
        </div>
      )}

      {/* Status + confirmar */}
      {podeEditar && (
        <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-gray-300 dark:border-gray-700 overflow-hidden text-[12px]">
            {(["recebido_ok", "recebido_div"] as PedidoStatus[]).map(s => (
              <button key={s} type="button" onClick={() => setStatusOverride(s)}
                className={`px-2.5 py-1 font-medium transition-colors ${statusFinal === s ? (s === "recebido_ok" ? "bg-emerald-600 text-white" : "bg-amber-500 text-white") : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"}`}>
                {s === "recebido_ok" ? "Recebido OK" : "Com divergência"}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void vincular()} disabled={salvando || !alvo}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-colors">
            <Check size={15} /> {salvando ? "Vinculando…" : "Vincular e dar baixa"}
          </button>
        </div>
      )}
      {erro && <div className="text-[11px] text-red-600 mt-1.5">{erro}</div>}
    </div>
  );
}

function MatchItens({ itens, statusMap, expandido = true, onToggle }: {
  itens: RecebimentoMatchItem[];
  statusMap: Record<RecebimentoMatchItem["status"], { label: string; cls: string; dot: string }>;
  expandido?: boolean; onToggle?: () => void;
}) {
  if (!itens.length) return null;
  const divergentes = itens.filter(it => it.status !== "ok");
  const nOk = itens.length - divergentes.length;
  return (
    <div className="mt-1.5">
      {onToggle && (
        <button type="button" onClick={onToggle} className="text-[11px] text-gray-500 hover:text-gray-700 dark:hover:text-gray-300">
          {nOk} conferem{divergentes.length ? ` · ${divergentes.length} divergência(s)` : ""} — {expandido ? "ocultar" : "ver itens"}
        </button>
      )}
      {expandido && (
        <div className="mt-1 rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 max-h-56 overflow-auto">
          {itens.map((it, i) => {
            const st = statusMap[it.status];
            return (
              <div key={i} className="px-2 py-1.5 text-[12px] flex items-center gap-2">
                <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${st.dot}`} />
                <span className="min-w-0 flex-1 truncate text-gray-800 dark:text-gray-200">{it.insumoNomePedido || it.descricaoNota || "—"}</span>
                <span className="shrink-0 tabular-nums text-gray-500">
                  {it.qtdPedida != null ? `ped ${it.qtdPedida}` : ""}{it.qtdPedida != null && it.qtdNota != null ? " · " : ""}{it.qtdNota != null ? `nf ${it.qtdNota}` : ""}{it.unidade ? ` ${it.unidade}` : ""}
                </span>
                <span className={`shrink-0 font-semibold ${st.cls}`}>{st.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Modal: editar um recebimento já salvo ──────────────────────────────────
// Corrige os campos da nota (emissor, valores, data, conformidade e faturas) sem
// re-anexar arquivos. Salva via updateDoc; campos esvaziados são removidos.
function EditarRecebimentoModal({ nota, restaurant, onClose, onSaved }: {
  nota: RecebimentoNota;
  restaurant: { driveRootFolderId?: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const toBR = (v?: number) => v == null ? "" : String(v).replace(".", ",");
  const [emissor, setEmissor] = useState(nota.emissor || "");
  const [cnpjEmissor, setCnpjEmissor] = useState(nota.cnpjEmissor || "");
  const [numeroNota, setNumeroNota] = useState(nota.numeroNota || "");
  const [serieNota, setSerieNota] = useState(nota.serieNota || "");
  const [chaveAcesso, setChaveAcesso] = useState(nota.chaveAcesso || "");
  const [valorProdutos, setValorProdutos] = useState(toBR(nota.valorProdutos));
  const [valorImpostos, setValorImpostos] = useState(toBR(nota.valorImpostos));
  const [valor, setValor] = useState(toBR(nota.valorTotal));
  const [dataEmissao, setDataEmissao] = useState(nota.dataEmissao || "");
  const [conforme, setConforme] = useState(nota.conforme);
  const [divergencia, setDivergencia] = useState(nota.divergencia || "");
  const [formaPagamento, setFormaPagamento] = useState<FormaPagamento | undefined>(nota.formaPagamento);
  const [dups, setDups] = useState<DuplicataNota[]>((nota.duplicatas || []).map((d) => ({ ...d })));
  const [boletosNovos, setBoletosNovos] = useState<File[]>([]); // boletos a anexar agora
  const [addBoleto, setAddBoleto] = useState(false);
  const [lendoBoleto, setLendoBoleto] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  function setDup(i: number, campo: keyof DuplicataNota, valor: string) {
    setDups((prev) => prev.map((d, j) => j !== i ? d : { ...d, [campo]: campo === "valor" ? (parseBRL(valor) ?? undefined) : (valor || undefined) }));
  }

  // Anexa um boleto agora: lê valor/vencimento e mescla nas faturas (por valor).
  async function aoAnexarBoletoEdit(file: File) {
    setAddBoleto(false);
    setBoletosNovos((prev) => [...prev, file]);
    setLendoBoleto(true);
    try {
      const bloco = await paraOcrBlock(file);
      const resp = await postOcr({ files: [bloco], tipo: "boleto" });
      const j = await resp.json().catch(() => ({}));
      if (resp.ok && Array.isArray(j.duplicatas) && j.duplicatas.length) {
        const novas = j.duplicatas as DuplicataNota[];
        setDups((prev) => {
          const cents = (d: DuplicataNota) => d.valor != null ? Math.round(d.valor * 100) : null;
          const result = prev.map((d) => ({ ...d }));
          for (const nova of novas) {
            const c = cents(nova);
            const alvo = c != null ? result.find((d) => cents(d) === c) : undefined;
            if (alvo) { if (!alvo.vencimento && nova.vencimento) alvo.vencimento = nova.vencimento; if (!alvo.numero && nova.numero) alvo.numero = nova.numero; }
            else result.push(nova);
          }
          return result;
        });
      }
    } catch { /* best-effort */ }
    finally { setLendoBoleto(false); }
  }

  const somaDuplicatas = dups.reduce((s, d) => s + (d.valor || 0), 0);
  const totalNum = parseBRL(valor);
  const faturasNaoBatem = totalNum != null && dups.length > 0 && Math.abs(somaDuplicatas - totalNum) > 0.01;

  async function salvar() {
    setErro("");
    if (!conforme && !divergencia.trim()) { setErro("Descreva a divergência."); return; }
    if (boletosNovos.length && !restaurant.driveRootFolderId) { setErro("Defina a pasta raiz do restaurante em Configurações › Google Drive."); return; }
    setSalvando(true);
    try {
      const dupsLimpas = dups
        .filter((d) => d.valor != null || d.vencimento || d.numero)
        .map((d) => ({
          ...(d.numero ? { numero: d.numero } : {}),
          ...(d.valor != null ? { valor: d.valor } : {}),
          ...(d.vencimento ? { vencimento: d.vencimento } : {}),
        }));
      // Sobe os boletos novos pro Drive (mesma semana da nota) e junta aos existentes.
      let boletosFinais: BoletoNota[] | undefined = nota.boletos ? [...nota.boletos] : undefined;
      if (boletosNovos.length) {
        if (!(await centralConfigured())) await requestAccessToken();
        const label = nota.semanaLabel || semanaDe(new Date()).label;
        const base = await ensureDestino(restaurant.driveRootFolderId as string, "", "recebimentoApp");
        const semanaId = await findOrCreateSubfolder(base, label);
        const boletosFolderId = await findOrCreateSubfolder(semanaId, `boletos da semana ${label}`);
        const fornecedorSlug = (emissor.trim() || "fornecedor").replace(/[\\/]/g, "-");
        const dataSlug = dataEmissao ? dataEmissao.split("-").reverse().join(".") : "";
        const baseNome = `${fornecedorSlug} ${dataSlug}`.trim();
        const jaExistentes = nota.boletos?.length || 0;
        const carimbo = [`Recebido por ${nota.recebidoPor?.nome || "?"}`, fmtDataHora(new Date().toISOString())];
        const acc: BoletoNota[] = [];
        for (let i = 0; i < boletosNovos.length; i++) {
          const bf = boletosNovos[i];
          const ext = (bf.name.match(/\.[a-z0-9]+$/i) || [""])[0] || (bf.type.includes("pdf") ? ".pdf" : ".jpg");
          const alvo = await carimbarImagem(new File([bf], `${baseNome} boleto${jaExistentes + i + 1}${ext}`, { type: bf.type }), carimbo, false);
          const s = await subirArquivo(boletosFolderId, alvo);
          acc.push({ driveFileId: s.id, nome: alvo.name, ...(s.webViewLink ? { driveUrl: s.webViewLink } : {}) });
        }
        boletosFinais = [...(boletosFinais || []), ...acc];
      }
      const patch: Record<string, unknown> = {
        emissor: emissor.trim() || deleteField(),
        cnpjEmissor: cnpjEmissor.replace(/\D/g, "") || deleteField(),
        numeroNota: numeroNota.trim() || deleteField(),
        serieNota: serieNota.trim() || deleteField(),
        chaveAcesso: chaveAcesso.replace(/\D/g, "") || deleteField(),
        valorProdutos: parseBRL(valorProdutos) ?? deleteField(),
        valorImpostos: parseBRL(valorImpostos) ?? deleteField(),
        valorTotal: parseBRL(valor) ?? deleteField(),
        dataEmissao: dataEmissao || deleteField(),
        conforme,
        divergencia: (!conforme && divergencia.trim()) ? divergencia.trim() : deleteField(),
        formaPagamento: formaPagamento || deleteField(),
        duplicatas: dupsLimpas.length ? dupsLimpas : deleteField(),
        ...(boletosFinais && boletosFinais.length ? { boletos: boletosFinais } : {}),
      };
      await updateDoc(doc(db, "recebimentos", nota.id), patch);
      onSaved();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao salvar as alterações.");
    } finally { setSalvando(false); }
  }

  const inputCls = "w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100";
  return (
    <Modal title={<span className="inline-flex items-center gap-2"><Pencil size={18} /> Editar recebimento</span>} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-3">
        {erro && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</div>}
        <p className="text-[11px] text-gray-400">Os arquivos no Drive (nota, páginas e boletos) não mudam — aqui você corrige só os dados.</p>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Emissor</label>
            <input value={emissor} onChange={(e) => setEmissor(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">CNPJ do emissor</label>
            <input value={cnpjEmissor} onChange={(e) => setCnpjEmissor(e.target.value)} className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Nº NF</label>
              <input value={numeroNota} onChange={(e) => setNumeroNota(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Série</label>
              <input value={serieNota} onChange={(e) => setSerieNota(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div className="col-span-2">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Chave de acesso</label>
            <input value={chaveAcesso} onChange={(e) => setChaveAcesso(e.target.value)} className={`${inputCls} tabular-nums`} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Valor dos produtos</label>
            <input value={valorProdutos} onChange={(e) => setValorProdutos(e.target.value)} inputMode="decimal" className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Impostos / tributos</label>
            <input value={valorImpostos} onChange={(e) => setValorImpostos(e.target.value)} inputMode="decimal" className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Valor total</label>
            <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Data de emissão</label>
            <input type="date" value={dataEmissao} onChange={(e) => setDataEmissao(e.target.value)} className={`${inputCls} [color-scheme:light] dark:[color-scheme:dark]`} />
          </div>
        </div>

        {/* Faturas / duplicatas — editáveis */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Faturas / duplicatas</label>
            <button type="button" className="text-[11px] text-indigo-600 hover:underline" onClick={() => setDups((prev) => [...prev, {}])}>+ adicionar</button>
          </div>
          {dups.length === 0 && <p className="text-[11px] text-gray-400">Nenhuma fatura.</p>}
          <div className="space-y-2">
            {dups.map((d, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={d.numero || ""} onChange={(e) => setDup(i, "numero", e.target.value)} placeholder={`Parcela ${i + 1}`} className={`${inputCls} flex-1`} />
                <input type="date" value={d.vencimento || ""} onChange={(e) => setDup(i, "vencimento", e.target.value)} className={`${inputCls} w-[150px] [color-scheme:light] dark:[color-scheme:dark]`} />
                <input value={d.valor != null ? String(d.valor).replace(".", ",") : ""} onChange={(e) => setDup(i, "valor", e.target.value)} inputMode="decimal" placeholder="R$" className={`${inputCls} w-24`} />
                <button type="button" className="shrink-0 text-gray-400 hover:text-rose-600" title="Remover" onClick={() => setDups((prev) => prev.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
          </div>
          {dups.length > 1 && <p className="text-[11px] text-gray-500 mt-1">Soma das faturas: <strong>{fmtBRL(somaDuplicatas)}</strong></p>}
          {faturasNaoBatem && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1"><TriangleAlert size={12} className="inline align-[-1px] mr-1" />A soma das faturas ({fmtBRL(somaDuplicatas)}) não bate com o total da nota ({fmtBRL(totalNum ?? undefined)}).</p>
          )}
        </div>

        {/* Boletos — existentes + anexar novos */}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Boletos</label>
          {(nota.boletos && nota.boletos.length > 0) && (
            <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 mb-2">
              {nota.boletos.map((b, i) => (
                <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                  <span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> {b.nome}</span>
                  {b.driveUrl && <a href={b.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-indigo-600 hover:underline">abrir ↗</a>}
                </div>
              ))}
            </div>
          )}
          {boletosNovos.length > 0 && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 divide-y divide-emerald-100 dark:divide-emerald-900 mb-2">
              {boletosNovos.map((b, i) => (
                <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                  <span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> {b.name} <span className="text-emerald-600">(novo)</span></span>
                  <button type="button" className="shrink-0 text-gray-400 hover:text-rose-600" onClick={() => setBoletosNovos((prev) => prev.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
            </div>
          )}
          {lendoBoleto && <p className="text-[11px] text-indigo-600 dark:text-indigo-300 mb-1"><Search size={12} className="inline align-[-1px] mr-1" />Lendo o boleto…</p>}
          <Button variant="secondary" size="sm" disabled={lendoBoleto} onClick={() => setAddBoleto(true)}><span className="inline-flex items-center gap-1.5"><Plus size={14} /> Anexar boleto</span></Button>
        </div>

        {/* Forma de pagamento */}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Forma de pagamento <span className="font-normal text-gray-400">— opcional</span></label>
          <FormaPagamentoSelector value={formaPagamento} onChange={setFormaPagamento} />
        </div>

        {/* Conformidade */}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Conferência</label>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConforme(true)} className={`flex-1 text-sm font-medium px-3 py-2 rounded-lg border ${conforme ? "border-emerald-400 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-gray-300 dark:border-gray-700 text-gray-600"}`}><span className="inline-flex items-center gap-1.5"><Check size={14} /> Tudo nos conformes</span></button>
            <button type="button" onClick={() => setConforme(false)} className={`flex-1 text-sm font-medium px-3 py-2 rounded-lg border ${!conforme ? "border-rose-400 bg-rose-50 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300" : "border-gray-300 dark:border-gray-700 text-gray-600"}`}><span className="inline-flex items-center gap-1.5"><TriangleAlert size={14} /> Houve divergência</span></button>
          </div>
        </div>
        {!conforme && (
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Qual a divergência?</label>
            <textarea value={divergencia} onChange={(e) => setDivergencia(e.target.value)} rows={2} className={inputCls} />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" size="sm" disabled={salvando} onClick={onClose}>Cancelar</Button>
          <Button size="sm" disabled={salvando || lendoBoleto} onClick={() => void salvar()}>{salvando ? "Salvando…" : "Salvar alterações"}</Button>
        </div>

        {addBoleto && (
          <EscolhaFonteModal
            titulo="Anexar boleto"
            semManual
            onClose={() => setAddBoleto(false)}
            onArquivo={(f) => void aoAnexarBoletoEdit(f)}
          />
        )}
      </div>
    </Modal>
  );
}

// ─── Modal: incluir DANFE sobre um romaneio ─────────────────────────────────
// O fornecedor entregou com romaneio e mandou a nota fiscal depois. Aqui o
// usuário anexa a DANFE (ou cupom fiscal) + boleto: o OCR pré-preenche os dados
// fiscais, o romaneio original é preservado e o tipo do recebimento é promovido.
function IncluirDanfeModal({ nota, restaurant, por, onClose, onSaved }: {
  nota: RecebimentoNota;
  restaurant: { driveRootFolderId?: string };
  por: { id: string; nome: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const toBR = (v?: number) => v == null ? "" : String(v).replace(".", ",");
  const [tipoFiscal, setTipoFiscal] = useState<"nota_fiscal" | "cupom_fiscal">("nota_fiscal");
  const [danfeFiles, setDanfeFiles] = useState<File[]>([]);
  const [boletoFiles, setBoletoFiles] = useState<File[]>([]);
  const [emissor, setEmissor] = useState(nota.emissor || "");
  const [cnpjEmissor, setCnpjEmissor] = useState(nota.cnpjEmissor || "");
  const [numeroNota, setNumeroNota] = useState(nota.numeroNota || "");
  const [serieNota, setSerieNota] = useState(nota.serieNota || "");
  const [chaveAcesso, setChaveAcesso] = useState(nota.chaveAcesso || "");
  const [valorProdutos, setValorProdutos] = useState(toBR(nota.valorProdutos));
  const [valorImpostos, setValorImpostos] = useState(toBR(nota.valorImpostos));
  const [valor, setValor] = useState(toBR(nota.valorTotal));
  const [dataEmissao, setDataEmissao] = useState(nota.dataEmissao || "");
  const [itens, setItens] = useState<ItemNota[]>(nota.itens ? nota.itens.map((i) => ({ ...i })) : []);
  const [dups, setDups] = useState<DuplicataNota[]>((nota.duplicatas || []).map((d) => ({ ...d })));
  const [formaPagamento, setFormaPagamento] = useState<FormaPagamento | undefined>(nota.formaPagamento);
  const [addDanfe, setAddDanfe] = useState(false);
  const [addBoleto, setAddBoleto] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [lendoBoleto, setLendoBoleto] = useState(false);
  const [leuOcr, setLeuOcr] = useState(false);
  const [ocrErro, setOcrErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const leituraSeq = useRef(0);

  function setDup(i: number, campo: keyof DuplicataNota, v: string) {
    setDups((prev) => prev.map((d, j) => j !== i ? d : { ...d, [campo]: campo === "valor" ? (parseBRL(v) ?? undefined) : (v || undefined) }));
  }
  // Mescla faturas lidas (boleto/DANFE) por valor em centavos — completa em vez de duplicar.
  function mesclarDups(novas: DuplicataNota[]) {
    setDups((prev) => {
      const cents = (d: DuplicataNota) => d.valor != null ? Math.round(d.valor * 100) : null;
      const result = prev.map((d) => ({ ...d }));
      for (const nova of novas) {
        const c = cents(nova);
        const alvo = c != null ? result.find((d) => cents(d) === c) : undefined;
        if (alvo) { if (!alvo.vencimento && nova.vencimento) alvo.vencimento = nova.vencimento; if (!alvo.numero && nova.numero) alvo.numero = nova.numero; }
        else result.push(nova);
      }
      return result;
    });
  }

  // Anexa página(s) da DANFE e relê todas juntas pra pré-preencher os dados fiscais.
  async function lerDanfe(files: File[]) {
    if (!files.length) return;
    const seq = ++leituraSeq.current;
    setLendo(true); setLeuOcr(false); setOcrErro("");
    try {
      const blocos = await Promise.all(files.map(paraOcrBlock));
      const resp = await postOcr({ files: blocos });
      const j = await resp.json().catch(() => ({}));
      if (seq !== leituraSeq.current) return;
      if (resp.ok) {
        // Preenche só o que está vazio — não sobrescreve o que veio do romaneio/usuário.
        if (j.emissor) setEmissor((p) => p || j.emissor);
        if (j.cnpjEmissor) setCnpjEmissor((p) => p || j.cnpjEmissor);
        if (j.numeroNota) setNumeroNota((p) => p || j.numeroNota);
        if (j.serieNota) setSerieNota((p) => p || j.serieNota);
        if (j.chaveAcesso) setChaveAcesso((p) => p || j.chaveAcesso);
        if (j.valorProdutos != null) setValorProdutos((p) => p || String(j.valorProdutos).replace(".", ","));
        if (j.valorImpostos != null) setValorImpostos((p) => p || String(j.valorImpostos).replace(".", ","));
        if (j.valorTotal != null) setValor((p) => p || String(j.valorTotal).replace(".", ","));
        if (j.dataEmissao) setDataEmissao((p) => p || j.dataEmissao);
        if (Array.isArray(j.itens) && j.itens.length) setItens((p) => p.length ? p : (j.itens as ItemNota[]));
        if (Array.isArray(j.duplicatas) && j.duplicatas.length) { mesclarDups(j.duplicatas as DuplicataNota[]); setFormaPagamento((prev) => prev ?? "boleto"); }
        setLeuOcr(true);
      } else {
        setOcrErro((j as { error?: string }).error || `Leitura indisponível (HTTP ${resp.status}).`);
      }
    } catch (e) {
      if (seq === leituraSeq.current) setOcrErro(e instanceof Error ? e.message : "Falha ao ler a DANFE.");
    } finally { if (seq === leituraSeq.current) setLendo(false); }
  }
  function aoAnexarDanfe(...fs: File[]) { if (!fs.length) return; setAddDanfe(false); setDanfeFiles((prev) => { const todos = [...prev, ...fs]; void lerDanfe(todos); return todos; }); }

  async function aoAnexarBoleto(file: File) {
    setAddBoleto(false);
    setBoletoFiles((prev) => [...prev, file]);
    setFormaPagamento((prev) => prev ?? "boleto");
    setLendoBoleto(true);
    try {
      const bloco = await paraOcrBlock(file);
      const resp = await postOcr({ files: [bloco], tipo: "boleto" });
      const j = await resp.json().catch(() => ({}));
      if (resp.ok && Array.isArray(j.duplicatas) && j.duplicatas.length) mesclarDups(j.duplicatas as DuplicataNota[]);
    } catch { /* best-effort */ }
    finally { setLendoBoleto(false); }
  }

  const somaDuplicatas = dups.reduce((s, d) => s + (d.valor || 0), 0);
  const totalNum = parseBRL(valor);
  const faturasNaoBatem = totalNum != null && dups.length > 0 && Math.abs(somaDuplicatas - totalNum) > 0.01;
  const podeSalvar = danfeFiles.length > 0 || numeroNota.trim() !== "" || chaveAcesso.trim() !== "";

  async function salvar() {
    setErro("");
    if (!podeSalvar) { setErro("Anexe a DANFE (ou informe o nº da nota / chave de acesso)."); return; }
    if ((danfeFiles.length || boletoFiles.length) && !restaurant.driveRootFolderId) { setErro("Defina a pasta raiz do restaurante em Configurações › Google Drive."); return; }
    setSalvando(true);
    try {
      const temArquivos = danfeFiles.length > 0 || boletoFiles.length > 0;
      if (temArquivos && !(await centralConfigured())) await requestAccessToken();
      const agora = new Date();
      const label = nota.semanaLabel || semanaDe(agora).label; // mantém os arquivos junto do romaneio
      const base = temArquivos ? await ensureDestino(restaurant.driveRootFolderId as string, "", "recebimentoApp") : "";
      const semanaId = temArquivos ? await findOrCreateSubfolder(base, label) : "";
      const fornecedorSlug = (emissor.trim() || "fornecedor").replace(/[\\/]/g, "-");
      const dataSlug = dataEmissao ? dataEmissao.split("-").reverse().join(".") : `${pad(agora.getDate())}.${pad(agora.getMonth() + 1)}.${String(agora.getFullYear()).slice(2)}`;
      const baseNome = `${fornecedorSlug} ${dataSlug}`;
      const ext = (f: File, fb: string) => (f.name.match(/\.[a-z0-9]+$/i) || [""])[0] || (f.type.includes("pdf") ? ".pdf" : fb);
      const carimbo = [`DANFE incluída por ${por.nome}`, fmtDataHora(agora.toISOString())];

      // Páginas da DANFE → viram as novas notaPaginas.
      const danfePaginas: BoletoNota[] = [];
      for (let i = 0; i < danfeFiles.length; i++) {
        const df = danfeFiles[i];
        const sufixo = danfeFiles.length > 1 ? `nota${i + 1}` : "nota";
        const alvo = await carimbarImagem(new File([df], `${baseNome} ${sufixo}${ext(df, ".jpg")}`, { type: df.type }), carimbo, false);
        const s = await subirArquivo(semanaId, alvo);
        danfePaginas.push({ driveFileId: s.id, nome: alvo.name, ...(s.webViewLink ? { driveUrl: s.webViewLink } : {}) });
      }
      // Boletos → subpasta "boletos da semana <label>", anexados aos já existentes.
      let boletosFinais: BoletoNota[] | undefined = nota.boletos ? [...nota.boletos] : undefined;
      if (boletoFiles.length) {
        const boletosFolderId = await findOrCreateSubfolder(semanaId, `boletos da semana ${label}`);
        const jaExistentes = nota.boletos?.length || 0;
        const acc: BoletoNota[] = [];
        for (let i = 0; i < boletoFiles.length; i++) {
          const bf = boletoFiles[i];
          const alvo = await carimbarImagem(new File([bf], `${baseNome} boleto${jaExistentes + i + 1}${ext(bf, ".jpg")}`, { type: bf.type }), carimbo, false);
          const s = await subirArquivo(boletosFolderId, alvo);
          acc.push({ driveFileId: s.id, nome: alvo.name, ...(s.webViewLink ? { driveUrl: s.webViewLink } : {}) });
        }
        boletosFinais = [...(boletosFinais || []), ...acc];
      }

      // Romaneio original preservado; DANFE assume o lugar de "nota".
      const romaneioPaginasExist = nota.notaPaginas && nota.notaPaginas.length ? nota.notaPaginas : (nota.notaDriveFileId ? [{ driveFileId: nota.notaDriveFileId, nome: nota.notaNome || "romaneio", ...(nota.notaDriveUrl ? { driveUrl: nota.notaDriveUrl } : {}) }] : []);
      const danfePrincipal = danfePaginas[0];
      const dupsLimpas = dups
        .filter((d) => d.valor != null || d.vencimento || d.numero)
        .map((d) => ({ ...(d.numero ? { numero: d.numero } : {}), ...(d.valor != null ? { valor: d.valor } : {}), ...(d.vencimento ? { vencimento: d.vencimento } : {}) }));

      const patch: Record<string, unknown> = {
        tipoDocumento: tipoFiscal,
        romaneioConvertidoEm: agora.toISOString(),
        romaneioConvertidoPor: por,
        ...(romaneioPaginasExist.length ? { romaneioPaginas: romaneioPaginasExist } : {}),
        ...(danfePrincipal
          ? { notaDriveFileId: danfePrincipal.driveFileId, notaNome: danfePrincipal.nome, notaPaginas: danfePaginas, ...(danfePrincipal.driveUrl ? { notaDriveUrl: danfePrincipal.driveUrl } : { notaDriveUrl: deleteField() }) }
          : {}),
        emissor: emissor.trim() || deleteField(),
        cnpjEmissor: cnpjEmissor.replace(/\D/g, "") || deleteField(),
        numeroNota: numeroNota.trim() || deleteField(),
        serieNota: serieNota.trim() || deleteField(),
        chaveAcesso: chaveAcesso.replace(/\D/g, "") || deleteField(),
        valorProdutos: parseBRL(valorProdutos) ?? deleteField(),
        valorImpostos: parseBRL(valorImpostos) ?? deleteField(),
        valorTotal: parseBRL(valor) ?? deleteField(),
        dataEmissao: dataEmissao || deleteField(),
        itens: itens.length ? itens : deleteField(),
        duplicatas: dupsLimpas.length ? dupsLimpas : deleteField(),
        formaPagamento: formaPagamento || deleteField(),
        ...(boletosFinais && boletosFinais.length ? { boletos: boletosFinais } : {}),
      };
      await updateDoc(doc(db, "recebimentos", nota.id), patch);
      onSaved();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao incluir a DANFE.");
    } finally { setSalvando(false); }
  }

  const inputCls = "w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100";
  return (
    <Modal title={<span className="inline-flex items-center gap-2"><FileText size={18} /> Incluir DANFE do romaneio</span>} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-3">
        {erro && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</div>}
        <div className="text-[12px] text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-800 rounded-lg px-3 py-2">
          <Package size={13} className="inline align-[-1px] mr-1" />Romaneio de <strong>{nota.emissor || "fornecedor"}</strong>{nota.valorTotal != null ? ` · ${fmtBRL(nota.valorTotal)}` : ""} · recebido {fmtDataHora(nota.recebidoEm)}.
          O romaneio original fica preservado; ao salvar, o recebimento passa a ser a nota fiscal.
        </div>

        {/* Tipo do documento fiscal */}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Tipo do documento fiscal</label>
          <div className="flex gap-2">
            <button type="button" onClick={() => setTipoFiscal("nota_fiscal")} className={`flex-1 text-sm font-medium px-3 py-2 rounded-lg border ${tipoFiscal === "nota_fiscal" ? "border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-300" : "border-gray-300 dark:border-gray-700 text-gray-600"}`}><span className="inline-flex items-center gap-1.5"><ReceiptText size={14} /> DANFE</span></button>
            <button type="button" onClick={() => setTipoFiscal("cupom_fiscal")} className={`flex-1 text-sm font-medium px-3 py-2 rounded-lg border ${tipoFiscal === "cupom_fiscal" ? "border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-300" : "border-gray-300 dark:border-gray-700 text-gray-600"}`}><span className="inline-flex items-center gap-1.5"><Calculator size={14} /> Cupom fiscal</span></button>
          </div>
        </div>

        {/* Anexar DANFE */}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Documento fiscal</label>
          {danfeFiles.length > 0 && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 divide-y divide-emerald-100 dark:divide-emerald-900 mb-2">
              {danfeFiles.map((f, i) => (
                <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2">
                  <span className="truncate flex-1 inline-flex items-center gap-1"><FileText size={12} className="shrink-0" /> {f.name}</span>
                  <button type="button" className="shrink-0 text-gray-400 hover:text-rose-600" onClick={() => setDanfeFiles((prev) => prev.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
            </div>
          )}
          {lendo && <p className="text-[11px] text-indigo-600 dark:text-indigo-300 mb-1"><Search size={12} className="inline align-[-1px] mr-1" />Lendo a DANFE…</p>}
          {leuOcr && !lendo && <p className="text-[11px] text-emerald-600 dark:text-emerald-300 mb-1">✓ Dados pré-preenchidos pela leitura — confira abaixo.</p>}
          {ocrErro && <p className="text-[11px] text-amber-600 dark:text-amber-400 mb-1"><TriangleAlert size={12} className="inline align-[-1px] mr-1" />{ocrErro} Você pode preencher manualmente.</p>}
          <Button variant="secondary" size="sm" onClick={() => setAddDanfe(true)}>{danfeFiles.length ? <span className="inline-flex items-center gap-1.5"><Plus size={14} /> Adicionar página</span> : <span className="inline-flex items-center gap-1.5"><Camera size={14} /> Anexar DANFE</span>}</Button>
        </div>

        {/* Dados fiscais */}
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Emissor</label>
            <input value={emissor} onChange={(e) => setEmissor(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">CNPJ do emissor</label>
            <input value={cnpjEmissor} onChange={(e) => setCnpjEmissor(e.target.value)} className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Nº NF</label>
              <input value={numeroNota} onChange={(e) => setNumeroNota(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Série</label>
              <input value={serieNota} onChange={(e) => setSerieNota(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div className="col-span-2">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Chave de acesso</label>
            <input value={chaveAcesso} onChange={(e) => setChaveAcesso(e.target.value)} className={`${inputCls} tabular-nums`} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Valor dos produtos</label>
            <input value={valorProdutos} onChange={(e) => setValorProdutos(e.target.value)} inputMode="decimal" className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Impostos / tributos</label>
            <input value={valorImpostos} onChange={(e) => setValorImpostos(e.target.value)} inputMode="decimal" className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Valor total</label>
            <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Data de emissão</label>
            <input type="date" value={dataEmissao} onChange={(e) => setDataEmissao(e.target.value)} className={`${inputCls} [color-scheme:light] dark:[color-scheme:dark]`} />
          </div>
        </div>

        {/* Faturas / duplicatas */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Faturas / duplicatas</label>
            <button type="button" className="text-[11px] text-indigo-600 hover:underline" onClick={() => setDups((prev) => [...prev, {}])}>+ adicionar</button>
          </div>
          {dups.length === 0 && <p className="text-[11px] text-gray-400">Nenhuma fatura.</p>}
          <div className="space-y-2">
            {dups.map((d, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={d.numero || ""} onChange={(e) => setDup(i, "numero", e.target.value)} placeholder={`Parcela ${i + 1}`} className={`${inputCls} flex-1`} />
                <input type="date" value={d.vencimento || ""} onChange={(e) => setDup(i, "vencimento", e.target.value)} className={`${inputCls} w-[150px] [color-scheme:light] dark:[color-scheme:dark]`} />
                <input value={d.valor != null ? String(d.valor).replace(".", ",") : ""} onChange={(e) => setDup(i, "valor", e.target.value)} inputMode="decimal" placeholder="R$" className={`${inputCls} w-24`} />
                <button type="button" className="shrink-0 text-gray-400 hover:text-rose-600" title="Remover" onClick={() => setDups((prev) => prev.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
          </div>
          {faturasNaoBatem && <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1"><TriangleAlert size={12} className="inline align-[-1px] mr-1" />A soma das faturas ({fmtBRL(somaDuplicatas)}) não bate com o total ({fmtBRL(totalNum ?? undefined)}).</p>}
        </div>

        {/* Boletos */}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Boletos</label>
          {(nota.boletos && nota.boletos.length > 0) && (
            <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 mb-2">
              {nota.boletos.map((b, i) => (
                <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2"><span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> {b.nome}</span>{b.driveUrl && <a href={b.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-indigo-600 hover:underline">abrir ↗</a>}</div>
              ))}
            </div>
          )}
          {boletoFiles.length > 0 && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 divide-y divide-emerald-100 dark:divide-emerald-900 mb-2">
              {boletoFiles.map((b, i) => (
                <div key={i} className="px-2 py-1.5 text-[11px] flex items-center gap-2"><span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> {b.name} <span className="text-emerald-600">(novo)</span></span><button type="button" className="shrink-0 text-gray-400 hover:text-rose-600" onClick={() => setBoletoFiles((prev) => prev.filter((_, j) => j !== i))}>✕</button></div>
              ))}
            </div>
          )}
          {lendoBoleto && <p className="text-[11px] text-indigo-600 dark:text-indigo-300 mb-1"><Search size={12} className="inline align-[-1px] mr-1" />Lendo o boleto…</p>}
          <Button variant="secondary" size="sm" disabled={lendoBoleto} onClick={() => setAddBoleto(true)}><span className="inline-flex items-center gap-1.5"><Plus size={14} /> Anexar boleto</span></Button>
        </div>

        {/* Forma de pagamento */}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Forma de pagamento <span className="font-normal text-gray-400">— opcional</span></label>
          <FormaPagamentoSelector value={formaPagamento} onChange={setFormaPagamento} />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" size="sm" disabled={salvando} onClick={onClose}>Cancelar</Button>
          <Button size="sm" disabled={salvando || lendo || lendoBoleto || !podeSalvar} onClick={() => void salvar()}>{salvando ? "Incluindo…" : "Incluir DANFE"}</Button>
        </div>

        {addDanfe && <EscolhaFonteModal titulo="Anexar DANFE" semManual onClose={() => setAddDanfe(false)} onArquivo={(f) => aoAnexarDanfe(f)} />}
        {addBoleto && <EscolhaFonteModal titulo="Anexar boleto" semManual onClose={() => setAddBoleto(false)} onArquivo={(f) => void aoAnexarBoleto(f)} />}
      </div>
    </Modal>
  );
}

// ─── Modal: novo recebimento ────────────────────────────────────────────────
function NovoRecebimentoModal({ rid, restaurant, por, arquivoInicial, tipoDocumento, contaCategoria, pedidoAlvo, onClose, onSalvo }: {
  rid: string;
  restaurant: { driveRootFolderId?: string };
  por: { id: string; nome: string };
  arquivoInicial?: File | null;
  tipoDocumento?: TipoDocumento;
  contaCategoria?: string;
  pedidoAlvo?: Pedido | null;
  onClose: () => void;
  onSalvo: () => void;
}) {
  const [notaFiles, setNotaFiles] = useState<File[]>([]);
  const [boletoFiles, setBoletoFiles] = useState<File[]>([]);
  const [lendoBoleto, setLendoBoleto] = useState(false);
  // Conta fixa já é um documento único com o boleto embutido → pagamento = boleto.
  const [formaPagamento, setFormaPagamento] = useState<FormaPagamento | undefined>(tipoDocumento === "conta_fixa" ? "boleto" : undefined);
  const [conforme, setConforme] = useState(true);
  const [divergencia, setDivergencia] = useState("");
  const [fotoDivFile, setFotoDivFile] = useState<File | null>(null);
  const [emissor, setEmissor] = useState("");
  const [cnpjEmissor, setCnpjEmissor] = useState("");
  const [numeroNota, setNumeroNota] = useState("");
  const [serieNota, setSerieNota] = useState("");
  const [chaveAcesso, setChaveAcesso] = useState("");
  const [valorProdutos, setValorProdutos] = useState("");
  const [valorImpostos, setValorImpostos] = useState("");
  const [itens, setItens] = useState<ItemNota[]>([]);
  const [duplicatas, setDuplicatas] = useState<DuplicataNota[]>([]);
  const [valor, setValor] = useState("");
  const [dataEmissao, setDataEmissao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [leuOcr, setLeuOcr] = useState(false);
  const [ocrErro, setOcrErro] = useState("");
  const [erro, setErro] = useState("");
  // Wizard guiado: páginas → dados → boleto → conferência/salvar → sucesso.
  const [etapa, setEtapa] = useState<"paginas" | "dados" | "boleto" | "final">("paginas");
  const [salvo, setSalvo] = useState(false);
  const [addPagina, setAddPagina] = useState(false); // seletor de fonte p/ folha extra
  const [addBoletoWiz, setAddBoletoWiz] = useState(false); // seletor de fonte p/ boleto no wizard
  const [recebeuBoleto, setRecebeuBoleto] = useState<boolean | null>(null);
  const [comprovanteFiles, setComprovanteFiles] = useState<File[]>([]);
  const [addComprovante, setAddComprovante] = useState(false);
  const [semComprovante, setSemComprovante] = useState(false); // cartão pago online, sem comprovante
  const leituraSeq = useRef(0);

  // Ao anexar a nota: arquiva no state e dispara o OCR pra pré-preencher os campos.
  // Lê TODAS as páginas juntas (uma nota pode ter várias). Confere antes de salvar.
  async function lerNota(files: File[]) {
    if (!files.length) return;
    const seq = ++leituraSeq.current; // ignora respostas de leituras antigas
    setLendo(true); setLeuOcr(false); setOcrErro("");
    try {
      const blocos = await Promise.all(files.map(paraOcrBlock));
      const resp = await postOcr({ files: blocos });
      const j = await resp.json().catch(() => ({}));
      if (seq !== leituraSeq.current) return; // chegou uma leitura mais nova — descarta esta
      if (resp.ok) {
        // Preenche só campos AINDA vazios — não sobrescreve o que o usuário digitou
        // enquanto a leitura rodava em segundo plano.
        if (j.emissor) setEmissor((p) => p || j.emissor);
        if (j.cnpjEmissor) setCnpjEmissor((p) => p || j.cnpjEmissor);
        if (j.numeroNota) setNumeroNota((p) => p || j.numeroNota);
        if (j.serieNota) setSerieNota((p) => p || j.serieNota);
        if (j.chaveAcesso) setChaveAcesso((p) => p || j.chaveAcesso);
        if (j.valorProdutos != null) setValorProdutos((p) => p || String(j.valorProdutos).replace(".", ","));
        if (j.valorImpostos != null) setValorImpostos((p) => p || String(j.valorImpostos).replace(".", ","));
        if (j.valorTotal != null) setValor((p) => p || String(j.valorTotal).replace(".", ","));
        if (j.dataEmissao) setDataEmissao((p) => p || j.dataEmissao);
        // Itens/faturas são prévia (não editáveis aqui) → recebem o agregado da leitura.
        if (Array.isArray(j.itens) && j.itens.length) setItens(j.itens as ItemNota[]);
        if (Array.isArray(j.duplicatas)) {
          setDuplicatas((p) => p.length ? p : (j.duplicatas as DuplicataNota[]));
          if (j.duplicatas.length) setFormaPagamento((prev) => prev ?? "boleto");
        }
        setLeuOcr(true);
      } else {
        setOcrErro((j as { error?: string }).error || `Leitura indisponível (HTTP ${resp.status}).`);
      }
    } catch (e) {
      if (seq === leituraSeq.current) setOcrErro(e instanceof Error ? e.message : "Falha ao chamar o leitor de nota.");
    } finally { if (seq === leituraSeq.current) setLendo(false); }
  }
  // Anexa página(s) e relê a nota inteira (todas as páginas) pra agregar os itens.
  function aoAnexar(...fs: File[]) { if (!fs.length) return; setNotaFiles((prev) => { const todos = [...prev, ...fs]; void lerNota(todos); return todos; }); }

  // Arquivo vindo do seletor de fonte (câmera/galeria/PDF) → anexa + lê na abertura.
  useEffect(() => { if (arquivoInicial) aoAnexar(arquivoInicial); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ao anexar um boleto: arquiva no state e lê valor/vencimento via OCR, mesclando
  // nas faturas/duplicatas (preenche o que não veio na nota; não duplica).
  async function lerBoleto(file: File) {
    setLendoBoleto(true);
    try {
      const bloco = await paraOcrBlock(file);
      const resp = await postOcr({ files: [bloco], tipo: "boleto" });
      const j = await resp.json().catch(() => ({}));
      if (resp.ok && Array.isArray(j.duplicatas) && j.duplicatas.length) {
        const novas = j.duplicatas as DuplicataNota[];
        setDuplicatas((prev) => {
          // Mesmo VALOR (em centavos) = mesma parcela já lida na nota — funde os
          // campos (completa vencimento/número) em vez de criar linha duplicada.
          const cents = (d: DuplicataNota) => d.valor != null ? Math.round(d.valor * 100) : null;
          const result = prev.map((d) => ({ ...d }));
          for (const nova of novas) {
            const c = cents(nova);
            const alvo = c != null ? result.find((d) => cents(d) === c) : undefined;
            if (alvo) {
              if (!alvo.vencimento && nova.vencimento) alvo.vencimento = nova.vencimento;
              if (!alvo.numero && nova.numero) alvo.numero = nova.numero;
            } else {
              result.push(nova);
            }
          }
          return result;
        });
      }
    } catch { /* best-effort; o usuário pode lançar manualmente */ }
    finally { setLendoBoleto(false); }
  }
  function aoAnexarBoleto(f: File) {
    setBoletoFiles((prev) => [...prev, f]);
    // Anexou boleto → forma de pagamento vira "Boleto" (se ainda não escolheu outra).
    setFormaPagamento((prev) => prev ?? "boleto");
    void lerBoleto(f);
  }

  async function salvar() {
    setErro("");
    const temNota = notaFiles.length > 0;
    const temArquivos = temNota || boletoFiles.length > 0 || comprovanteFiles.length > 0 || (!conforme && !!fotoDivFile);
    if (!temNota && !emissor.trim() && parseBRL(valor) == null) { setErro("Anexe a nota ou preencha ao menos emissor/valor."); return; }
    if (!conforme && !divergencia.trim()) { setErro("Descreva a divergência."); return; }
    if (temArquivos && !restaurant.driveRootFolderId) { setErro("Defina a pasta raiz do restaurante em Configurações › Google Drive."); return; }
    setSalvando(true);
    let etapa = "iniciar o recebimento";   // rótulo pro erro dizer ONDE falhou
    try {
      // Arquivos vão pra {raiz}/planejamento.app/Recebimento/<semana>/ — fluxo do
      // navegador (a raiz é o Drive pessoal de quem configurou).
      etapa = "conectar ao Google Drive";
      if (temArquivos && !(await centralConfigured())) await requestAccessToken();
      const agora = new Date();
      const recebidoEm = agora.toISOString();
      const { label } = semanaDe(agora);
      etapa = "criar a pasta do recebimento no Drive";
      const base = temArquivos ? await ensureDestino(restaurant.driveRootFolderId as string, "", "recebimentoApp") : "";
      const semanaId = temArquivos ? await findOrCreateSubfolder(base, label) : "";
      // Nome dos arquivos: "<fornecedor> <data emissão> nota" (e ...boleto / boleto1, boleto2…).
      const fornecedorSlug = (emissor.trim() || "fornecedor").replace(/[\\/]/g, "-");
      const dataSlug = dataEmissao
        ? dataEmissao.split("-").reverse().join(".")
        : `${pad(agora.getDate())}.${pad(agora.getMonth() + 1)}.${String(agora.getFullYear()).slice(2)}`;
      const baseNome = `${fornecedorSlug} ${dataSlug}`;
      const ext = (f: File, fallback: string) => (f.name.match(/\.[a-z0-9]+$/i) || [""])[0] || (f.type.includes("pdf") ? ".pdf" : fallback);
      // Carimbo (selo) gravado nas imagens antes de subir: quem recebeu + data/hora.
      const carimbo = [`Recebido por ${por.nome}`, fmtDataHora(recebidoEm)];
      // Páginas da nota: "<base> nota" se 1 só; "<base> nota1/2/3…" se mais de uma.
      etapa = "enviar a nota pro Drive";
      const notaPaginas: BoletoNota[] = [];
      for (let i = 0; i < notaFiles.length; i++) {
        const nf = notaFiles[i];
        const sufixo = notaFiles.length > 1 ? `nota${i + 1}` : "nota";
        const alvo = await carimbarImagem(new File([nf], `${baseNome} ${sufixo}${ext(nf, ".jpg")}`, { type: nf.type }), carimbo, false);
        const s = await subirArquivo(semanaId, alvo);
        notaPaginas.push({ driveFileId: s.id, nome: alvo.name, ...(s.webViewLink ? { driveUrl: s.webViewLink } : {}) });
      }
      const subidaNota = notaPaginas[0];
      // Boletos: subpasta "boletos da semana <label>" dentro da pasta da semana.
      const boletos: BoletoNota[] = [];
      if (boletoFiles.length) {
        etapa = "enviar o boleto pro Drive";
        const boletosFolderId = await findOrCreateSubfolder(semanaId, `boletos da semana ${label}`);
        for (let i = 0; i < boletoFiles.length; i++) {
          const bf = boletoFiles[i];
          const sufixo = boletoFiles.length > 1 ? `boleto${i + 1}` : "boleto";
          const alvo = await carimbarImagem(new File([bf], `${baseNome} ${sufixo}${ext(bf, ".jpg")}`, { type: bf.type }), carimbo, false);
          const s = await subirArquivo(boletosFolderId, alvo);
          boletos.push({ driveFileId: s.id, nome: alvo.name, ...(s.webViewLink ? { driveUrl: s.webViewLink } : {}) });
        }
      }
      // Comprovantes (ex: cartão): "<base> comprovante" / comprovante1, 2…
      const comprovantes: BoletoNota[] = [];
      if (comprovanteFiles.length) etapa = "enviar o comprovante pro Drive";
      for (let i = 0; i < comprovanteFiles.length; i++) {
        const cf = comprovanteFiles[i];
        const sufixo = comprovanteFiles.length > 1 ? `comprovante${i + 1}` : "comprovante";
        const alvo = await carimbarImagem(new File([cf], `${baseNome} ${sufixo}${ext(cf, ".jpg")}`, { type: cf.type }), carimbo, false);
        const s = await subirArquivo(semanaId, alvo);
        comprovantes.push({ driveFileId: s.id, nome: alvo.name, ...(s.webViewLink ? { driveUrl: s.webViewLink } : {}) });
      }
      let fotoDiv: { id: string; url?: string } | null = null;
      if (!conforme && fotoDivFile) {
        etapa = "enviar a foto da divergência pro Drive";
        const extFoto = (fotoDivFile.name.match(/\.[a-z0-9]+$/i) || [".jpg"])[0];
        const alvo = await carimbarImagem(new File([fotoDivFile], `${baseNome} - divergencia${extFoto}`, { type: fotoDivFile.type }), carimbo);
        const s = await subirArquivo(semanaId, alvo);
        fotoDiv = { id: s.id, url: s.webViewLink };
      }
      const nota: Omit<RecebimentoNota, "id"> = {
        restaurantId: rid,
        recebidoEm,
        recebidoPor: por,
        conforme,
        semanaLabel: label,
        ...(tipoDocumento ? { tipoDocumento } : {}),
        ...(tipoDocumento === "conta_fixa" && contaCategoria ? { contaCategoria } : {}),
        ...(subidaNota ? { notaDriveFileId: subidaNota.driveFileId, notaNome: subidaNota.nome, notaPaginas, ...(subidaNota.driveUrl ? { notaDriveUrl: subidaNota.driveUrl } : {}) } : {}),
        ...(emissor.trim() ? { emissor: emissor.trim() } : {}),
        ...(cnpjEmissor.trim() ? { cnpjEmissor: cnpjEmissor.replace(/\D/g, "") } : {}),
        ...(numeroNota.trim() ? { numeroNota: numeroNota.trim() } : {}),
        ...(serieNota.trim() ? { serieNota: serieNota.trim() } : {}),
        ...(chaveAcesso.trim() ? { chaveAcesso: chaveAcesso.replace(/\D/g, "") } : {}),
        ...(parseBRL(valorProdutos) != null ? { valorProdutos: parseBRL(valorProdutos) } : {}),
        ...(parseBRL(valorImpostos) != null ? { valorImpostos: parseBRL(valorImpostos) } : {}),
        ...(parseBRL(valor) != null ? { valorTotal: parseBRL(valor) } : {}),
        ...(dataEmissao ? { dataEmissao } : {}),
        ...(itens.length ? { itens } : {}),
        ...(duplicatas.length ? { duplicatas } : {}),
        ...(!conforme && divergencia.trim() ? { divergencia: divergencia.trim() } : {}),
        ...(formaPagamento ? { formaPagamento } : {}),
        ...(boletos.length ? { boletos } : {}),
        ...(comprovantes.length ? { comprovantes } : {}),
        ...(fotoDiv ? { fotoDivergenciaDriveFileId: fotoDiv.id, ...(fotoDiv.url ? { fotoDivergenciaUrl: fotoDiv.url } : {}) } : {}),
        ...(pedidoAlvo ? { pedidoVinculadoId: pedidoAlvo.id, pedidoVinculadoEm: recebidoEm, pedidoVinculadoPor: por } : {}),
      };
      etapa = "gravar o recebimento";
      const ref = await addDoc(collection(db, "recebimentos"), nota);
      setSalvo(true);
      // Iniciado a partir de um pedido → dá baixa no pedido (vínculo mão dupla).
      if (pedidoAlvo) {
        const nowP = new Date().toISOString();
        const statusPed: PedidoStatus = conforme ? "recebido_ok" : "recebido_div";
        await updateDoc(doc(db, "pedidos", pedidoAlvo.id), sanitizeForFirestore({
          status: statusPed, recebidoEm: nowP, recebidoPor: por.id,
          recebimentoNotaId: ref.id, recebimentoVinculadoEm: nowP, recebimentoVinculadoPor: por.id,
          itens: pedidoAlvo.itens.map((it) => ({ ...it, qtdRecebida: it.qtdRecebida ?? it.qtdPedida })),
          ...(!conforme && divergencia.trim() ? { observacaoRecebimento: divergencia.trim() } : {}),
          atualizadoEm: nowP,
        })).catch(() => {});
      }
      // Alimenta o Estoques e Validades com rascunhos de entrada (idempotente).
      void criarPendentesEntrada(rid, ref.id, emissor.trim(), itens).catch(() => {});
    } catch (e) {
      setErro(`Falhou ao ${etapa}: ${e instanceof Error ? e.message : "erro desconhecido"}`);
    } finally { setSalvando(false); }
  }

  // Conferência: a soma das faturas deve bater com o total da nota.
  const somaDuplicatas = duplicatas.reduce((s, d) => s + (d.valor || 0), 0);
  const totalNum = parseBRL(valor);
  const faturasNaoBatem = totalNum != null && duplicatas.length > 0 && Math.abs(somaDuplicatas - totalNum) > 0.01;

  // Conta fixa = documento único com boleto embutido → pula o passo de Pagamento.
  const passos: Array<"paginas" | "dados" | "boleto" | "final"> = tipoDocumento === "conta_fixa"
    ? ["paginas", "dados", "final"]
    : ["paginas", "dados", "boleto", "final"];
  const idxPasso = Math.max(0, passos.indexOf(etapa));
  const stepNum = idxPasso + 1;
  const totalPassos = passos.length;
  const tituloPasso = { paginas: "Documento", dados: "Conferir dados", boleto: "Pagamento", final: "Conferência" }[etapa];
  const lendoAlgo = lendo || lendoBoleto; // leitura em segundo plano (não bloqueia)
  const voltar = () => { if (idxPasso > 0) setEtapa(passos[idxPasso - 1]); };
  const avancar = () => { if (idxPasso < passos.length - 1) setEtapa(passos[idxPasso + 1]); };
  return (
    <Modal title={<span className="inline-flex items-center gap-2"><ReceiptText size={18} /> Novo recebimento</span>} onClose={onClose} maxWidth="max-w-lg">
      {pedidoAlvo && !salvo && (
        <div className="mb-3 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-900/20 px-3 py-2 text-[12px] text-indigo-800 dark:text-indigo-200 flex items-center gap-1.5">
          <Package size={14} className="shrink-0" /> Recebendo o pedido de <strong>{pedidoAlvo.fornecedorNomeSnapshot}</strong> · {pedidoAlvo.itens.length} {pedidoAlvo.itens.length === 1 ? "item" : "itens"}
        </div>
      )}
      {salvo ? (
        <div className="py-10 flex flex-col items-center text-center gap-3">
          <CheckSquare size={48} className="text-emerald-500" />
          <div className="text-lg font-semibold text-emerald-700 dark:text-emerald-300">Recebimento salvo!</div>
          <p className="text-sm text-gray-500 dark:text-gray-400">Está tudo certo — a nota foi registrada{notaFiles.length ? " e arquivada no Drive" : ""}.</p>
          <Button onClick={onSalvo}>Concluir</Button>
        </div>
      ) : (
      <div className="space-y-3">
        {erro && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{erro}</div>}
        <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Passo {stepNum} de {totalPassos} · {tituloPasso}</div>

        {/* Passo 1 — folha(s) da nota */}
        {etapa === "paginas" && (
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Folhas da nota <span className="font-normal text-gray-400">— anexe todas as páginas</span></label>
          {notaFiles.length > 0 && (
            <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 mb-2">
              {notaFiles.map((f, i) => (
                <div key={i} className="px-2 py-1.5 text-sm flex items-center gap-2">
                  <span className="truncate flex-1 inline-flex items-center gap-1"><Paperclip size={12} className="shrink-0" /> {notaFiles.length > 1 ? `Página ${i + 1}` : "Nota"} · {f.name}</span>
                  <button type="button" className="text-[11px] text-gray-500 hover:underline" onClick={() => { const restantes = notaFiles.filter((_, j) => j !== i); setNotaFiles(restantes); if (restantes.length) void lerNota(restantes); else { setLeuOcr(false); setOcrErro(""); } }}>remover</button>
                </div>
              ))}
            </div>
          )}
          {lendo && <p className="text-[11px] text-indigo-600 dark:text-indigo-300 mt-1"><Search size={12} className="inline align-[-1px] mr-1" />Lendo a nota… os campos vão ser pré-preenchidos.</p>}
          {leuOcr && !lendo && <p className="text-[11px] text-emerald-600 dark:text-emerald-300 mt-1">✓ Li a nota e pré-preenchi os campos.</p>}
          {ocrErro && !lendo && <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1"><TriangleAlert size={12} className="inline align-[-1px] mr-1" />Não consegui ler a nota automaticamente ({ocrErro}). Preencha manualmente.</p>}
          <div className="mt-3 flex flex-col items-center gap-2 py-5 border border-dashed border-gray-200 dark:border-gray-800 rounded-xl">
            <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{notaFiles.length ? "Tem outra folha desta nota?" : "Adicione a 1ª folha da nota"}</p>
            <Button variant="secondary" size="sm" onClick={() => setAddPagina(true)}><span className="inline-flex items-center gap-1.5"><Plus size={14} /> {notaFiles.length ? "Adicionar outra folha" : "Adicionar folha"}</span></Button>
            {notaFiles.length > 0 && <p className="text-[11px] text-gray-400 text-center">Se não tem mais, toque em "Continuar →" abaixo.</p>}
          </div>
        </div>
        )}

        {/* Passo 2 — conferir dados */}
        {etapa === "dados" && (<>
        {/* Dados da nota (o OCR pré-preenche; confira/corrija) */}
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Emissor</label>
            <input value={emissor} onChange={(e) => setEmissor(e.target.value)} placeholder="Fornecedor / emissor da nota"
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">CNPJ do emissor</label>
            <input value={cnpjEmissor} onChange={(e) => setCnpjEmissor(e.target.value)} placeholder="00.000.000/0000-00"
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Nº NF</label>
              <input value={numeroNota} onChange={(e) => setNumeroNota(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Série</label>
              <input value={serieNota} onChange={(e) => setSerieNota(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
            </div>
          </div>
          <div className="col-span-2">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Chave de acesso</label>
            <input value={chaveAcesso} onChange={(e) => setChaveAcesso(e.target.value)} placeholder="44 dígitos"
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100 tabular-nums" />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Valor dos produtos</label>
            <input value={valorProdutos} onChange={(e) => setValorProdutos(e.target.value)} inputMode="decimal" placeholder="R$ 0,00"
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Impostos / tributos</label>
            <input value={valorImpostos} onChange={(e) => setValorImpostos(e.target.value)} inputMode="decimal" placeholder="R$ 0,00"
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Valor total</label>
            <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder="R$ 0,00"
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Data de emissão</label>
            <input type="date" value={dataEmissao} onChange={(e) => setDataEmissao(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100 [color-scheme:light] dark:[color-scheme:dark]" />
          </div>
        </div>

        {/* Itens lidos da nota */}
        {itens.length > 0 && (
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Itens da nota ({itens.length})</label>
            <div className="max-h-40 overflow-auto rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
              {itens.map((it, i) => (
                <div key={i} className="px-2 py-1 text-[11px] flex items-center gap-2">
                  <span className="flex-1 truncate">{it.descricao || "—"}</span>
                  <span className="shrink-0 tabular-nums text-gray-500">{it.quantidade ?? "—"}{it.unidade ? ` ${it.unidade}` : ""}</span>
                  <span className="shrink-0 tabular-nums">{it.valorTotal != null ? it.valorTotal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"}</span>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-gray-400 mt-0.5">Lidos pelo OCR — a lista completa fica salva no recebimento.</p>
          </div>
        )}

        {/* Faturas / duplicatas (vencimentos) */}
        {duplicatas.length > 0 && (
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Faturas / duplicatas ({duplicatas.length})</label>
            <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
              {duplicatas.map((d, i) => (
                <div key={i} className="px-2 py-1 text-[11px] flex items-center gap-2">
                  <span className="flex-1">{d.numero ? `Parcela ${d.numero}` : `Parcela ${i + 1}`}</span>
                  <span className="shrink-0 tabular-nums text-gray-500">{d.vencimento ? `vence ${d.vencimento.split("-").reverse().join("/")}` : "—"}</span>
                  <span className="shrink-0 tabular-nums w-20 text-right">{d.valor != null ? d.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"}</span>
                  <button type="button" className="shrink-0 text-gray-400 hover:text-rose-600" title="Remover fatura" onClick={() => setDuplicatas((prev) => prev.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
              {duplicatas.length > 1 && (
                <div className="px-2 py-1 text-[11px] flex items-center gap-2 font-semibold bg-gray-50 dark:bg-gray-800/40">
                  <span className="flex-1">Soma das faturas</span>
                  <span className="shrink-0 tabular-nums w-20 text-right">{fmtBRL(somaDuplicatas)}</span>
                </div>
              )}
            </div>
            {faturasNaoBatem && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                <TriangleAlert size={12} className="inline align-[-1px] mr-1" />A soma das faturas ({fmtBRL(somaDuplicatas)}) não bate com o total da nota ({fmtBRL(totalNum ?? undefined)}).
                Pode ter boleto lido em duplicidade ou parcela faltando — confira antes de salvar.
              </p>
            )}
          </div>
        )}
        </>)}

        {/* Passo 3 — pagamento (boleto sim/não → forma → comprovante) */}
        {etapa === "boleto" && (
        <div className="space-y-3">
          {/* Pergunta principal */}
          <div className="text-center">
            <p className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">Recebeu boleto (físico) pra anexar?</p>
            <div className="flex gap-2 justify-center">
              <button type="button" onClick={() => { setRecebeuBoleto(true); setFormaPagamento("boleto"); if (!boletoFiles.length) setAddBoletoWiz(true); }}
                className={`flex-1 max-w-[160px] text-sm font-medium px-3 py-2.5 rounded-xl border ${recebeuBoleto === true ? "border-emerald-400 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}><span className="inline-flex items-center gap-1.5"><Check size={14} /> Sim</span></button>
              <button type="button" onClick={() => { setRecebeuBoleto(false); setBoletoFiles([]); }}
                className={`flex-1 max-w-[160px] text-sm font-medium px-3 py-2.5 rounded-xl border ${recebeuBoleto === false ? "border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-300" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>Não</button>
            </div>
          </div>

          {/* Sim → anexa boleto(s) */}
          {recebeuBoleto === true && (
            <>
              {boletoFiles.length > 0 && (
                <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
                  {boletoFiles.map((b, i) => (
                    <div key={i} className="px-2 py-1.5 text-sm flex items-center gap-2">
                      <span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> {boletoFiles.length > 1 ? `Boleto ${i + 1}` : "Boleto"} · {b.name}</span>
                      <button type="button" className="text-[11px] text-gray-500 hover:underline" onClick={() => setBoletoFiles((prev) => prev.filter((_, j) => j !== i))}>remover</button>
                    </div>
                  ))}
                </div>
              )}
              {lendoBoleto && <p className="text-[11px] text-indigo-600 dark:text-indigo-300"><Search size={12} className="inline align-[-1px] mr-1" />Lendo o boleto… valor e vencimento entram nas faturas.</p>}
              <div className="flex flex-col items-center gap-2 py-4 border border-dashed border-gray-200 dark:border-gray-800 rounded-xl">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{boletoFiles.length ? "Tem outro boleto?" : "Anexe o boleto"}</p>
                <Button variant="secondary" size="sm" onClick={() => setAddBoletoWiz(true)}><span className="inline-flex items-center gap-1.5"><Plus size={14} /> {boletoFiles.length ? "Adicionar outro boleto" : "Adicionar boleto"}</span></Button>
              </div>
            </>
          )}

          {/* Não → escolhe forma de pagamento */}
          {recebeuBoleto === false && (
            <>
              <div>
                <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Selecione a forma de pagamento</label>
                <FormaPagamentoSelector value={formaPagamento} onChange={(v) => { setFormaPagamento(v); setSemComprovante(false); if (v !== "cartao") setComprovanteFiles([]); }} />
              </div>
              {formaPagamento === "cartao" && (
                <div className="space-y-2">
                  {comprovanteFiles.length > 0 && (
                    <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
                      {comprovanteFiles.map((c, i) => (
                        <div key={i} className="px-2 py-1.5 text-sm flex items-center gap-2">
                          <span className="truncate flex-1 inline-flex items-center gap-1"><ReceiptText size={12} className="shrink-0" /> Comprovante {comprovanteFiles.length > 1 ? i + 1 : ""} · {c.name}</span>
                          <button type="button" className="text-[11px] text-gray-500 hover:underline" onClick={() => setComprovanteFiles((prev) => prev.filter((_, j) => j !== i))}>remover</button>
                        </div>
                      ))}
                    </div>
                  )}
                  {comprovanteFiles.length > 0 ? (
                    <div className="flex flex-col items-center gap-2 py-3 border border-dashed border-gray-200 dark:border-gray-800 rounded-xl">
                      <Button variant="secondary" size="sm" onClick={() => setAddComprovante(true)}><span className="inline-flex items-center gap-1.5"><Plus size={14} /> Adicionar outro comprovante</span></Button>
                    </div>
                  ) : semComprovante ? (
                    <p className="text-[12px] text-emerald-600 dark:text-emerald-400 text-center py-2">✓ Pago antecipado — sem comprovante. <button type="button" className="underline" onClick={() => setSemComprovante(false)}>mudar</button></p>
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-4 border border-dashed border-gray-200 dark:border-gray-800 rounded-xl">
                      <p className="text-sm font-medium text-gray-700 dark:text-gray-200">Tem comprovante do pagamento?</p>
                      <div className="flex gap-2 flex-wrap justify-center">
                        <Button size="sm" onClick={() => setAddComprovante(true)}><span className="inline-flex items-center gap-1.5"><Plus size={14} /> Anexar comprovante</span></Button>
                        <Button variant="secondary" size="sm" onClick={() => setSemComprovante(true)}>Pago antecipado, sem comprovante</Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {formaPagamento && formaPagamento !== "cartao" && (
                <p className="text-[12px] text-gray-500 dark:text-gray-400 text-center py-2">{formaPagamento === "boleto" ? "Boleto com envio online" : FORMA_PAGAMENTO_LABEL[formaPagamento]} — sem nada pra anexar. Toque em "Continuar →".</p>
              )}
            </>
          )}
        </div>
        )}

        {/* Passo 4 — conferência final */}
        {etapa === "final" && (<>
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">Conferência</label>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConforme(true)} className={`flex-1 text-sm font-medium px-3 py-2 rounded-lg border ${conforme ? "border-emerald-400 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-gray-300 dark:border-gray-700 text-gray-600"}`}><span className="inline-flex items-center gap-1.5"><Check size={14} /> Tudo nos conformes</span></button>
            <button type="button" onClick={() => setConforme(false)} className={`flex-1 text-sm font-medium px-3 py-2 rounded-lg border ${!conforme ? "border-rose-400 bg-rose-50 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300" : "border-gray-300 dark:border-gray-700 text-gray-600"}`}><span className="inline-flex items-center gap-1.5"><TriangleAlert size={14} /> Houve divergência</span></button>
          </div>
        </div>

        {!conforme && (
          <div className="space-y-2">
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-0.5">Qual a divergência?</label>
              <textarea value={divergencia} onChange={(e) => setDivergencia(e.target.value)} rows={2} placeholder="Ex: faltaram 2 caixas; produto vencido; valor diferente do pedido…"
                className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
            </div>
            <div className="flex items-center gap-2 text-sm">
              {fotoDivFile
                ? <><span className="truncate flex-1 inline-flex items-center gap-1"><Paperclip size={12} className="shrink-0" /> {fotoDivFile.name}</span><button type="button" className="text-[11px] text-gray-500 hover:underline" onClick={() => setFotoDivFile(null)}>remover</button></>
                : <label className="text-xs font-medium px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 inline-flex items-center gap-1"><Camera size={13} /> Foto da divergência (opcional)
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.currentTarget.value = ""; if (f) setFotoDivFile(f); }} />
                  </label>}
            </div>
          </div>
        )}

        {/* Resumo final */}
        <div className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40 px-3 py-2 text-[12px] space-y-0.5">
          {tipoDocumento && <div className="flex justify-between"><span className="text-gray-500">Tipo</span><span className="font-medium">{TIPO_DOCUMENTO_LABEL[tipoDocumento]}{tipoDocumento === "conta_fixa" && contaCategoria ? ` · ${contaCategoria}` : ""}</span></div>}
          <div className="flex justify-between"><span className="text-gray-500">Emissor</span><span className="font-medium truncate ml-2">{emissor.trim() || "—"}</span></div>
          <div className="flex justify-between"><span className="text-gray-500">Valor total</span><span className="font-medium">{parseBRL(valor) != null ? fmtBRL(parseBRL(valor)) : "—"}</span></div>
          <div className="flex justify-between"><span className="text-gray-500">Folhas / boletos</span><span className="font-medium">{notaFiles.length} / {boletoFiles.length}</span></div>
          {formaPagamento && <div className="flex justify-between"><span className="text-gray-500">Pagamento</span><span className="font-medium">{FORMA_PAGAMENTO_LABEL[formaPagamento]}</span></div>}
          <div className="flex justify-between"><span className="text-gray-500">Conferência</span><span className={`font-medium ${conforme ? "text-emerald-600" : "text-rose-600"}`}>{conforme ? "Tudo nos conformes" : "Divergência"}</span></div>
        </div>
        </>)}

        {/* Navegação do wizard */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
          <Button variant="secondary" size="sm" disabled={salvando} onClick={etapa === "paginas" ? onClose : voltar}>
            {etapa === "paginas" ? "Cancelar" : "← Voltar"}
          </Button>
          {lendoAlgo && <span className="text-[11px] text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-1"><Search size={12} /> Lendo em 2º plano…</span>}
          {etapa === "final" ? (
            <Button size="sm" disabled={salvando} onClick={() => void salvar()}>{salvando ? "Salvando…" : "Salvar recebimento"}</Button>
          ) : (
            <Button size="sm" disabled={etapa === "boleto" && recebeuBoleto === null} onClick={avancar}>Continuar →</Button>
          )}
        </div>

        {addPagina && (
          <EscolhaFonteModal
            titulo="Adicionar folha da nota"
            semManual
            onClose={() => setAddPagina(false)}
            onArquivo={(f) => { setAddPagina(false); aoAnexar(f); }}
          />
        )}
        {addBoletoWiz && (
          <EscolhaFonteModal
            titulo="Adicionar boleto"
            semManual
            onClose={() => setAddBoletoWiz(false)}
            onArquivo={(f) => { setAddBoletoWiz(false); aoAnexarBoleto(f); }}
          />
        )}
        {addComprovante && (
          <EscolhaFonteModal
            titulo="Anexar comprovante"
            semManual
            onClose={() => setAddComprovante(false)}
            onArquivo={(f) => { setAddComprovante(false); setSemComprovante(false); setComprovanteFiles((prev) => [...prev, f]); }}
          />
        )}
      </div>
      )}
    </Modal>
  );
}
