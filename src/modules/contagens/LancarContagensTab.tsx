import { useEffect, useMemo, useRef, useState } from "react";
import { Package, Search, Ruler, Save, Minus, Plus, Radio, Ban, ArrowLeft, WifiOff, MapPin, BarChart3 } from "lucide-react";
import { addDoc, collection, deleteDoc, deleteField, doc, onSnapshot, setDoc, updateDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { Button } from "../../core/ui/Button";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { semAcento } from "../../core/texto";
import { todayYmd } from "../../core/utils/date";
import { UNIDADES_ABREV } from "../../core/types";
import type { Contagem, ContagemSessao, Insumo } from "../../core/types";

type Props = {
  insumos: Insumo[];
  ultimaContagem: Record<string, Contagem>;
  restaurantId: string;
  podeConfig: boolean;   // = pode CONTAR (persistir). Nome mantido p/ compat.
  onSair?: () => void;
};

const SEM_ESPACO = "Sem espaço definido";
const SEP = "::";
const localKey = (id: string, esp: string) => `${id}${SEP}${esp}`;
// Espaços onde o item é contado. Sem locais → cai num espaço coringa.
const locaisDoItem = (i: Insumo): string[] => (i.locais && i.locais.length ? i.locais : [SEM_ESPACO]);

export function LancarContagensTab({ insumos, ultimaContagem, restaurantId, podeConfig, onSair }: Props) {
  const { pessoa: me } = useAuth();
  // null = seletor de espaço · "__totais__" = resumo · string = contando um espaço
  const [espaco, setEspaco] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});   // localKey → string
  const [obsDrafts, setObsDrafts] = useState<Record<string, string>>({});
  const [nome, setNome] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  const [sessao, setSessao] = useState<ContagemSessao | null>(null);
  const editandoRef = useRef<string | null>(null);
  const sessionId = `${restaurantId}_live`;
  const dataAtual = sessao?.data || todayYmd();

  // Assina a sessão viva; sincroniza o que não estou editando (ver os outros ao vivo).
  useEffect(() => {
    setDrafts({}); setObsDrafts({}); setNome(""); editandoRef.current = null;
    const ref = doc(db, "contagemSessoes", sessionId);
    return onSnapshot(ref, snap => {
      const raw = snap.exists() ? ({ id: snap.id, ...snap.data() } as ContagemSessao) : null;
      const s = raw && (!raw.status || raw.status === "em_andamento") ? raw : null;
      setSessao(s);
      const val = s?.valores || {};
      setDrafts(prev => {
        const n = { ...prev };
        for (const [id, v] of Object.entries(val)) {
          const pl = v.porLocal && Object.keys(v.porLocal).length ? v.porLocal : { [SEM_ESPACO]: v.qty };
          for (const [loc, q] of Object.entries(pl)) { const k = localKey(id, loc); if (editandoRef.current !== k) n[k] = String(q); }
        }
        for (const k of Object.keys(n)) {
          const baseId = k.includes(SEP) ? k.split(SEP)[0] : k;
          if (!(baseId in val) && editandoRef.current !== k) delete n[k];
        }
        return n;
      });
      setObsDrafts(prev => { const n = { ...prev }; for (const [id, v] of Object.entries(val)) if (editandoRef.current !== id) n[id] = v.obs || ""; return n; });
      if (editandoRef.current !== "__nome__") setNome(s?.nome || "");
    }, () => setSessao(null));
  }, [sessionId]);

  // Grava a contagem do item NAQUELE espaço; qty do item = soma dos espaços.
  async function commitEspaco(id: string, esp: string, valueStr: string | undefined) {
    if (!me || !podeConfig) return;
    const now = new Date().toISOString();
    const ref = doc(db, "contagemSessoes", sessionId);
    const meta = {
      restaurantId, data: dataAtual, status: "em_andamento" as const, atualizadoEm: now, atualizadoPorNome: me.nome,
      iniciadoPor: sessao?.iniciadoPor || me.id, iniciadoPorNome: sessao?.iniciadoPorNome || me.nome, iniciadoEm: sessao?.iniciadoEm || now,
    };
    const v0 = sessao?.valores?.[id];
    const atual: Record<string, number> = v0?.porLocal && Object.keys(v0.porLocal).length
      ? { ...v0.porLocal }
      : (v0 ? { [SEM_ESPACO]: v0.qty } : {});
    const porLocal: Record<string, number> = { ...atual };
    const q = parseFloat((valueStr || "").replace(",", "."));
    if (valueStr == null || valueStr.trim() === "" || isNaN(q)) delete porLocal[esp];
    else porLocal[esp] = q;
    const sum = Object.values(porLocal).reduce((a, b) => a + b, 0);
    try {
      if (!Object.keys(porLocal).length) {
        await setDoc(ref, sanitizeForFirestore({ ...meta, valores: { [id]: deleteField() } }), { merge: true });
      } else {
        await setDoc(ref, sanitizeForFirestore({ ...meta, valores: { [id]: { qty: sum, porLocal, obs: obsDrafts[id]?.trim() || undefined, porId: me.id, porNome: me.nome, em: now } } }), { merge: true });
      }
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro ao sincronizar"); }
  }

  async function commitNome() {
    if (!me || !podeConfig || !sessao) return;
    try { await updateDoc(doc(db, "contagemSessoes", sessionId), sanitizeForFirestore({ nome: nome.trim() || deleteField(), atualizadoEm: new Date().toISOString() })); }
    catch { /* nome é secundário */ }
  }

  const fornecedorDe = (i: Insumo): string => {
    const arr = i.fornecedores || [];
    const pref = arr.find(x => x.fornecedorId && x.fornecedorId === i.fornecedorPreferredId);
    return ((pref?.nome || arr[0]?.nome || i.categoria || "").trim()) || "Sem fornecedor";
  };

  // Espaços existentes (união dos locais). Coringa "sem espaço" só se houver item sem local.
  const espacos = useMemo(() => {
    const set = new Set<string>(); let temSem = false;
    for (const i of insumos) { const ls = i.locais || []; if (ls.length) ls.forEach(l => set.add(l)); else temSem = true; }
    const arr = [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
    if (temSem) arr.push(SEM_ESPACO);
    return arr;
  }, [insumos]);

  const itensDoEspaco = (esp: string) => insumos.filter(i => locaisDoItem(i).includes(esp));
  const valEspaco = (id: string, esp: string): number | null => { const v = drafts[localKey(id, esp)]; const n = parseFloat((v || "").replace(",", ".")); return (v != null && v.trim() !== "" && !isNaN(n)) ? n : null; };
  const totalItem = (id: string): number | null => {
    const v = sessao?.valores?.[id]; if (!v) {
      // ainda não sincronizou: soma pelos drafts
      let s = 0, any = false; for (const esp of espacos) { const x = valEspaco(id, esp); if (x != null) { s += x; any = true; } } return any ? s : null;
    }
    return v.qty ?? null;
  };
  const progressoEspaco = (esp: string) => { const its = itensDoEspaco(esp); return { total: its.length, feitos: its.filter(i => valEspaco(i.id, esp) != null).length }; };

  const nContados = useMemo(() => insumos.filter(i => totalItem(i.id) != null).length, [insumos, sessao, drafts]);   // eslint-disable-line react-hooks/exhaustive-deps

  function setDraftLocal(id: string, esp: string, v: string) { setDrafts(s => ({ ...s, [localKey(id, esp)]: v })); }
  function setObs(id: string, v: string) { setObsDrafts(s => ({ ...s, [id]: v })); }

  function valoresParaGravar(): Array<{ insumoId: string; qty: number; porLocal?: Record<string, number>; obs?: string }> {
    const val = sessao?.valores || {};
    const out: Array<{ insumoId: string; qty: number; porLocal?: Record<string, number>; obs?: string }> = [];
    for (const [id, v] of Object.entries(val)) if (v && !isNaN(v.qty)) out.push({ insumoId: id, qty: v.qty, porLocal: v.porLocal, obs: v.obs?.trim() || obsDrafts[id]?.trim() || undefined });
    return out;
  }

  async function salvarTudo() {
    if (!me) return;
    const itens = valoresParaGravar();
    if (itens.length === 0) { setErr("Conte pelo menos um item"); return; }
    // Confere espaços com itens sem contar (nem zerado) — pra ninguém esquecer.
    const parciais = espacos.map(e => { const p = progressoEspaco(e); return { e, faltam: p.total - p.feitos, feitos: p.feitos }; }).filter(p => p.feitos > 0 && p.faltam > 0);
    if (parciais.length) {
      const lista = parciais.map(p => `• ${p.e}: faltam ${p.faltam}`).join("\n");
      if (!confirm(`Alguns espaços têm itens sem contar:\n\n${lista}\n\nEsses itens ficam como "sem contagem" (fora do pedido) — não viram 0.\n\nFinalizar mesmo assim?`)) return;
    }
    setErr(""); setOkMsg(""); setSaving(true);
    try {
      const now = new Date().toISOString();
      const regRef = await addDoc(collection(db, "contagemSessoes"), sanitizeForFirestore({
        restaurantId, data: dataAtual, nome: nome.trim() || undefined, status: "realizada", valores: sessao?.valores || {},
        iniciadoPor: sessao?.iniciadoPor || me.id, iniciadoPorNome: sessao?.iniciadoPorNome || me.nome, iniciadoEm: sessao?.iniciadoEm || now,
        finalizadaEm: now, finalizadaPor: me.id, finalizadaPorNome: me.nome, totalItens: itens.length, atualizadoEm: now,
      }));
      const sessaoId = regRef.id;
      for (const it of itens) {
        const insumo = insumos.find(i => i.id === it.insumoId); if (!insumo) continue;
        await addDoc(collection(db, "contagens"), sanitizeForFirestore({
          restaurantId, insumoId: it.insumoId, insumoNomeSnapshot: insumo.nome, unidadeSnapshot: insumo.unidade,
          qty: it.qty, porLocal: it.porLocal, data: dataAtual, observacao: it.obs, registradoEm: now, registradoPor: me.id, registradoNome: me.nome, sessaoId,
        }));
      }
      await deleteDoc(doc(db, "contagemSessoes", sessionId)).catch(() => {});
      setDrafts({}); setObsDrafts({}); setOkMsg(`✓ Contagem finalizada — ${itens.length} item(ns)`); setTimeout(() => setOkMsg(""), 3000);
      onSair?.();
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro"); } finally { setSaving(false); }
  }

  async function abortar() {
    if (!me || !sessao) return;
    if (!confirm("Abortar esta contagem em andamento? Ela não vira contagem oficial.")) return;
    if (!confirm("Tem certeza? Os valores ficam em 'canceladas' (dá pra retomar no Histórico).")) return;
    setSaving(true); setErr("");
    try {
      const now = new Date().toISOString();
      await addDoc(collection(db, "contagemSessoes"), sanitizeForFirestore({
        restaurantId, data: dataAtual, nome: nome.trim() || undefined, status: "cancelada", valores: sessao.valores || {},
        iniciadoPor: sessao.iniciadoPor, iniciadoPorNome: sessao.iniciadoPorNome, iniciadoEm: sessao.iniciadoEm,
        canceladaEm: now, canceladaPorNome: me.nome, totalItens: Object.keys(sessao.valores || {}).length, atualizadoEm: now,
      }));
      await deleteDoc(doc(db, "contagemSessoes", sessionId)).catch(() => {});
      setDrafts({}); setObsDrafts({}); setOkMsg("Contagem abortada."); setTimeout(() => setOkMsg(""), 3000);
      onSair?.();
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro"); } finally { setSaving(false); }
  }

  if (insumos.length === 0) {
    return (
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-8 text-center">
        <div className="flex justify-center mb-3 text-gray-400"><Package size={40} /></div>
        <p className="text-gray-700 dark:text-gray-300 font-medium">Sem insumos ativos pra contar</p>
      </div>
    );
  }

  const bannerAoVivo = sessao && Object.keys(sessao.valores || {}).length > 0 ? (
    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-900/15 px-3 py-2 text-[12px] text-emerald-800 dark:text-emerald-200 flex items-center gap-2 flex-wrap">
      <Radio size={14} className="shrink-0 animate-pulse" />
      <span><strong>Contagem em andamento</strong> — {Object.keys(sessao!.valores).length} item(ns). Salva sozinho a cada campo; vira oficial ao <strong>Finalizar</strong>.</span>
      {podeConfig && <button type="button" onClick={() => void abortar()} className="ml-auto text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1"><Ban size={12} /> Abortar</button>}
    </div>
  ) : null;

  const offlineBanner = !online ? (
    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-200 flex items-center gap-2">
      <WifiOff size={14} className="shrink-0" /><span><strong>Sem conexão</strong> — conta normal; salva no aparelho e sincroniza quando a internet voltar.</span>
    </div>
  ) : null;

  const barraFinalizar = podeConfig && nContados > 0 ? (
    <>
      <div className="h-14" aria-hidden />
      <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-t border-gray-200 dark:border-gray-800 px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="text-[13px] text-gray-600 dark:text-gray-300 min-w-0 truncate"><strong className="text-gray-900 dark:text-gray-100">{nContados}</strong> itens contados <span className={online ? "text-emerald-500" : "text-amber-500"}>{online ? "· salvando" : "· salvo no aparelho"}</span></div>
        <Button size="sm" onClick={salvarTudo} disabled={saving}>{saving ? "Finalizando…" : <span className="inline-flex items-center gap-1.5"><Save size={15} /> Finalizar ({nContados})</span>}</Button>
      </div>
    </>
  ) : null;

  // ── SELETOR DE ESPAÇO ───────────────────────────────────────────────────────
  if (espaco == null) {
    return (
      <div className="space-y-3">
        {onSair && <button type="button" onClick={onSair} className="text-[13px] text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 inline-flex items-center gap-1"><ArrowLeft size={14} /> voltar</button>}
        {offlineBanner}
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Nome da contagem <span className="font-normal text-gray-400">(opcional)</span></label>
          <input value={nome} disabled={!podeConfig} onChange={e => setNome(e.target.value)} onFocus={() => { editandoRef.current = "__nome__"; }} onBlur={() => { editandoRef.current = null; void commitNome(); }}
            placeholder='ex: "Fechamento sexta"' className="w-full mt-1 px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100 disabled:opacity-60" />
        </div>
        {bannerAoVivo}
        <div className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold px-1">Escolha o espaço pra contar</div>
        <div className="space-y-2">
          {espacos.map(esp => {
            const { total, feitos } = progressoEspaco(esp);
            const full = feitos > 0 && feitos === total;
            return (
              <button key={esp} type="button" onClick={() => { setSearch(""); setEspaco(esp); }}
                className={`w-full text-left rounded-xl p-3.5 flex items-center gap-3 active:scale-[.99] transition ${full ? "bg-emerald-50 border border-emerald-300 dark:bg-emerald-900/15 dark:border-emerald-800" : "bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:border-indigo-400"}`}>
                <span className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${full ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300"}`}><MapPin size={19} /></span>
                <span className="flex-1 min-w-0"><span className="block font-semibold text-gray-900 dark:text-gray-100 truncate">{esp}</span><span className="block text-xs text-gray-500 dark:text-gray-400">{total} produtos neste espaço</span></span>
                <span className={`text-xs font-semibold px-2.5 py-1 rounded-full shrink-0 ${full ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"}`}>{feitos}/{total}</span>
              </button>
            );
          })}
        </div>
        {nContados > 0 && <button type="button" onClick={() => setEspaco("__totais__")} className="w-full text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 py-3 text-sm font-semibold text-indigo-600 dark:text-indigo-400 inline-flex items-center justify-center gap-1.5"><BarChart3 size={15} /> Ver totais (soma por produto)</button>}
        {err && <div className="text-sm text-rose-600">{err}</div>}
        {okMsg && <div className="text-sm text-emerald-700 dark:text-emerald-400 font-medium">{okMsg}</div>}
        {barraFinalizar}
      </div>
    );
  }

  // ── TOTAIS ──────────────────────────────────────────────────────────────────
  if (espaco === "__totais__") {
    const comValor = insumos.filter(i => totalItem(i.id) != null).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => setEspaco(null)} className="text-[13px] text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 inline-flex items-center gap-1"><ArrowLeft size={14} /> espaços</button>
        <div className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold px-1">Soma por produto (todos os espaços)</div>
        {comValor.map(i => {
          const v = sessao?.valores?.[i.id]; const pl = v?.porLocal || {};
          const und = i.unidade === "outro" ? (i.unidadeOutroLabel || "un") : UNIDADES_ABREV[i.unidade];
          return (
            <div key={i.id} className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3">
              <div className="flex items-center justify-between gap-2"><span className="font-medium text-sm">{i.nome}</span><span className="font-bold text-sm tabular-nums">{totalItem(i.id)} <span className="text-[11px] text-gray-400 font-semibold">{und}</span></span></div>
              {Object.keys(pl).length > 0 && <div className="text-[11px] text-gray-500 mt-1 flex gap-2 flex-wrap">{Object.entries(pl).map(([l, q]) => <span key={l}>{l} <strong>{q}</strong></span>)}</div>}
            </div>
          );
        })}
        {barraFinalizar}
      </div>
    );
  }

  // ── CONTANDO UM ESPAÇO ──────────────────────────────────────────────────────
  // Busca por nome, fornecedor, categoria OU local (aceita várias palavras: todas precisam casar).
  const termos = semAcento(search.trim()).split(/\s+/).filter(Boolean);
  const casaBusca = (i: Insumo) => {
    if (!termos.length) return true;
    const hay = semAcento([i.nome, i.categoria, fornecedorDe(i), ...locaisDoItem(i)].join(" "));
    return termos.every(t => hay.includes(t));
  };
  const itens = itensDoEspaco(espaco).filter(casaBusca);
  const byForn: Record<string, Insumo[]> = {};
  for (const i of itens) { const k = fornecedorDe(i); (byForn[k] = byForn[k] || []).push(i); }
  const grupos = Object.entries(byForn).sort(([a], [b]) => a.localeCompare(b, "pt-BR"));
  const { total, feitos } = progressoEspaco(espaco);

  return (
    <div className="space-y-3">
      <button type="button" onClick={() => { setEspaco(null); setSearch(""); }} className="text-[13px] text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 inline-flex items-center gap-1"><ArrowLeft size={14} /> espaços</button>
      {offlineBanner}
      <div className="rounded-xl bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300 px-3 py-2 font-bold inline-flex items-center gap-2 w-full"><MapPin size={16} /> Contando: {espaco} <span className="ml-auto text-xs font-semibold">{feitos}/{total}</span></div>
      {!podeConfig && <div className="text-xs text-gray-500 italic">Sem permissão pra salvar — você vê mas não persiste.</div>}
      <div className="relative">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por item, fornecedor, categoria ou local…" className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
      </div>
      <div className="space-y-3 pb-2">
        {grupos.map(([grupo, list]) => (
          <div key={grupo} className={grupos.length > 1 ? "rounded-xl bg-gray-100/60 dark:bg-white/[0.03] p-2.5" : ""}>
            <h3 className="text-xs uppercase tracking-wider font-semibold text-gray-500 dark:text-gray-400 mb-1.5 px-1">{grupo}</h3>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {list.map(i => {
                const k = localKey(i.id, espaco);
                const draft = drafts[k] || "";
                const ult = ultimaContagem[i.id];
                const outros = locaisDoItem(i).filter(l => l !== espaco);
                const und = i.unidade === "outro" ? (i.unidadeOutroLabel || "un") : UNIDADES_ABREV[i.unidade];
                const tot = totalItem(i.id);
                const vEsp = valEspaco(i.id, espaco);
                return (
                  <div key={i.id} className={`bg-white dark:bg-gray-900 border rounded-xl p-3 ${draft ? "border-emerald-300 dark:border-emerald-800" : "border-gray-200 dark:border-gray-800"}`}>
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-gray-900 dark:text-gray-100 truncate">{i.nome}</div>
                        <div className="text-xs text-gray-500 mt-0.5 flex gap-2.5 flex-wrap">
                          <span className="inline-flex items-center gap-1"><Ruler size={12} /> {und}</span>
                          {ult && <span>última <strong>{ult.qty}</strong></span>}
                          {outros.length > 0 && <span className="text-indigo-500 dark:text-indigo-400">também: {outros.map(o => { const v = valEspaco(i.id, o); return v != null ? `${o} ${v}` : o; }).join(" · ")}</span>}
                          {draft && outros.length > 0 && tot != null && <span className="text-emerald-600 dark:text-emerald-400">total {tot}</span>}
                        </div>
                      </div>
                      <Stepper value={draft} onChange={v => setDraftLocal(i.id, espaco, v)} onCommit={v => void commitEspaco(i.id, espaco, v)}
                        onFocus={() => { editandoRef.current = k; }} onBlur={() => { editandoRef.current = null; void commitEspaco(i.id, espaco, drafts[k]); }}
                        disabled={!podeConfig} destaque={!!draft} />
                    </div>
                    {podeConfig && (vEsp == null || vEsp === 0) && (
                      <button type="button" onClick={() => { setDraftLocal(i.id, espaco, "0"); void commitEspaco(i.id, espaco, "0"); }}
                        className={`mt-2 text-[11px] font-medium inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-colors ${vEsp === 0 ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-300" : "border-gray-200 dark:border-gray-700 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"}`}>
                        <Ban size={12} /> {vEsp === 0 ? "Não tem — confirmado" : "Não tem / zerado"}
                      </button>
                    )}
                    {!!draft && (
                      <input type="text" value={obsDrafts[i.id] || ""} onChange={e => setObs(i.id, e.target.value)} onFocus={() => { editandoRef.current = i.id; }} onBlur={() => { editandoRef.current = null; void commitEspaco(i.id, espaco, drafts[k]); }}
                        disabled={!podeConfig} placeholder="observação (opcional)" className="mt-2 w-full px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40 disabled:opacity-60" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {itens.length === 0 && <div className="text-sm text-gray-400 py-6 text-center">Nenhum item neste espaço{search ? " pra essa busca" : ""}.</div>}
      </div>
      {err && <div className="text-sm text-rose-600">{err}</div>}
      {barraFinalizar}
    </div>
  );
}

function Stepper({ value, onChange, onCommit, onFocus, onBlur, disabled, destaque }: { value: string; onChange: (v: string) => void; onCommit?: (v: string) => void; onFocus?: () => void; onBlur?: () => void; disabled?: boolean; destaque?: boolean }) {
  const num = parseFloat(value);
  const passo = (d: number) => { const v = String(Math.max(0, (isNaN(num) ? 0 : num) + d)); onChange(v); onCommit?.(v); };
  const btn = "w-10 h-10 rounded-lg inline-flex items-center justify-center select-none disabled:opacity-40 shrink-0 active:scale-95 transition-transform";
  const campo = destaque ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-900/10 text-emerald-700 dark:text-emerald-300" : "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900";
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <button type="button" disabled={disabled} onClick={() => passo(-1)} aria-label="Diminuir" className={`${btn} border border-gray-300 dark:border-gray-700 text-gray-500`}><Minus size={17} /></button>
      <input type="number" inputMode="decimal" step="any" min={0} value={value} onChange={e => onChange(e.target.value)} onFocus={onFocus} onBlur={onBlur} disabled={disabled} placeholder="0"
        className={`w-16 h-10 text-center text-base font-medium rounded-lg border tabular-nums disabled:opacity-60 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${campo}`} />
      <button type="button" disabled={disabled} onClick={() => passo(1)} aria-label="Aumentar" className={`${btn} border border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-300`}><Plus size={17} /></button>
    </div>
  );
}
