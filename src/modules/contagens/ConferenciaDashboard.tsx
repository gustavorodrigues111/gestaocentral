// ════════════════════════════════════════════════════════════════════════════
//  Conferência da contagem — DASHBOARD AO VIVO. Estrutura área → local, com
//  barra de % por local e por área (verde a 100%), quem está contando cada local
//  (atribuição por local via contagensPublicasLog + porNome da sessão) e banner
//  "contando agora" (várias pessoas simultâneas). Permite EDITAR um valor com
//  LOG DE AUDITORIA (contagensEdicoes: de → para, quem, quando). Perm. "conferir".
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, deleteField, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { UNIDADES_ABREV } from "../../core/types";
import type { ContagemSessao, Insumo } from "../../core/types";
import { finalizarSessao, cancelarSessao } from "./sessaoLifecycle";
import { ClipboardCheck, ChevronDown, ChevronRight, Pencil, Check, X, Radio, History, Users, Ban, Save, Loader2 } from "lucide-react";

const SEM = "Sem espaço definido";
type LogEntry = { restaurantId: string; nome: string; em: string; itens?: { insumoId: string; local: string; qty: number }[] };

export function ConferenciaDashboard({ rid, podeEditar, podeCancelar = false, podeFinalizar = false, podeContinuar = false, onContinuar, ocultarAreas = [] }: { rid: string; podeEditar: boolean; podeCancelar?: boolean; podeFinalizar?: boolean; podeContinuar?: boolean; onContinuar?: () => void; ocultarAreas?: string[] }) {
  const { pessoa: me } = useAuth();
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [sessao, setSessao] = useState<ContagemSessao | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [abertoArea, setAbertoArea] = useState<string | null>(null);
  const [abertoLocal, setAbertoLocal] = useState<string | null>(null); // chave "area||local"
  const [editId, setEditId] = useState<string | null>(null);
  const [editVals, setEditVals] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "insumos"), where("restaurantId", "==", rid)),
      s => setInsumos(s.docs.map(d => ({ id: d.id, ...d.data() }) as Insumo).filter(i => i.ativo !== false)), () => setInsumos([]));
  }, [rid]);
  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemSessoes", `${rid}_live`), s => {
      const raw = s.exists() ? ({ id: s.id, ...s.data() } as ContagemSessao) : null;
      setSessao(raw && (!raw.status || raw.status === "em_andamento") ? raw : null);
    }, () => setSessao(null));
  }, [rid]);
  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "contagensPublicasLog"), where("restaurantId", "==", rid)),
      s => setLogs(s.docs.map(d => d.data() as LogEntry)), () => setLogs([]));
  }, [rid]);

  const valores = sessao?.valores || {};
  const inicio = sessao?.iniciadoEm || "";
  const insumosVis = useMemo(() => insumos.filter(i => !ocultarAreas.includes(i.area || "")), [insumos, ocultarAreas]);
  const locaisDoItem = (i: Insumo) => (i.locais && i.locais.length ? i.locais : [SEM]);
  const plOf = (i: Insumo) => valores[i.id]?.porLocal || (valores[i.id] ? { [SEM]: valores[i.id]!.qty } : {});
  const areas = useMemo(() => [...new Set(insumosVis.map(i => i.area || "Sem categoria"))].sort((a, b) => a.localeCompare(b, "pt-BR")), [insumosVis]);
  const itensDa = (a: string) => insumosVis.filter(i => (i.area || "Sem categoria") === a).sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"));
  const locaisDaArea = (a: string) => [...new Set(itensDa(a).flatMap(locaisDoItem))].sort((x, y) => x.localeCompare(y, "pt-BR"));
  const itensNoLocal = (a: string, l: string) => itensDa(a).filter(i => locaisDoItem(i).includes(l));
  const contado = (id: string) => valores[id] != null && valores[id]!.qty != null;
  const nContados = insumosVis.filter(i => contado(i.id)).length;

  // Atribuição por local (quem contou o item naquele local) — logs da sessão atual.
  const attr = useMemo(() => {
    const m: Record<string, { nome: string; em: string }> = {};
    for (const lg of logs) {
      if (inicio && lg.em < inicio) continue;
      for (const it of lg.itens || []) {
        const k = `${it.insumoId}|${it.local}`;
        if (!m[k] || lg.em > m[k].em) m[k] = { nome: lg.nome, em: lg.em };
      }
    }
    return m;
  }, [logs, inicio]);

  // Quem está contando AGORA (últimos 15 min, nesta sessão).
  const agora = useMemo(() => {
    const lim = Date.now() - 15 * 60 * 1000;
    const names = new Map<string, number>();
    for (const lg of logs) {
      if (inicio && lg.em < inicio) continue;
      const t = Date.parse(lg.em); if (isNaN(t) || t < lim) continue;
      const p = names.get(lg.nome) || 0; if (t > p) names.set(lg.nome, t);
    }
    return [...names.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  }, [logs, inicio]);

  function contribs(a: string, l: string): string[] {
    const names = new Map<string, string>();
    for (const i of itensNoLocal(a, l)) {
      if (plOf(i)[l] == null) continue;
      const at = attr[`${i.id}|${l}`];
      if (at) { const p = names.get(at.nome); if (!p || at.em > p) names.set(at.nome, at.em); }
      else { const v = valores[i.id]; if (v?.porNome) { const p = names.get(v.porNome); if (!p || (v.em || "") > p) names.set(v.porNome, v.em || ""); } }
    }
    return [...names.keys()];
  }
  function statsLocal(a: string, l: string) {
    const its = itensNoLocal(a, l);
    const fe = its.filter(i => plOf(i)[l] != null).length;
    return { total: its.length, fe, pct: its.length ? Math.round((fe / its.length) * 100) : 0, done: its.length > 0 && fe === its.length };
  }
  function statsArea(a: string) {
    let total = 0, fe = 0;
    for (const l of locaisDaArea(a)) { const s = statsLocal(a, l); total += s.total; fe += s.fe; }
    return { total, fe, pct: total ? Math.round((fe / total) * 100) : 0, done: total > 0 && fe === total };
  }

  function abrirEdicao(i: Insumo) {
    const pl = plOf(i);
    const vals: Record<string, string> = {};
    for (const l of locaisDoItem(i)) vals[l] = pl[l] != null ? String(pl[l]) : "";
    setEditVals(vals); setEditId(i.id);
  }

  const [acaoBusy, setAcaoBusy] = useState<"" | "fin" | "cancel">("");
  const [finProg, setFinProg] = useState<{ done: number; total: number } | null>(null);

  async function encerrar() {
    if (!sessao || !me || acaoBusy) return;
    if (!confirm("Abortar esta contagem ao vivo? Ela NÃO vira contagem oficial. Os valores ficam salvos em 'Canceladas' — dá pra retomar no Histórico.")) return;
    setAcaoBusy("cancel");
    try { await cancelarSessao(rid, sessao, me); } catch { /* snapshot reflete */ } finally { setAcaoBusy(""); }
  }

  async function finalizar() {
    if (!sessao || !me || acaoBusy) return;
    if (!confirm(`Finalizar a contagem? Ela vira contagem oficial (${nContados} item(ns)) e some do ao vivo.`)) return;
    setAcaoBusy("fin");
    setFinProg({ done: 0, total: nContados });
    try { await finalizarSessao(rid, sessao, insumos, me, (done, total) => setFinProg({ done, total })); }
    catch (e) { alert(e instanceof Error ? e.message : "Erro ao finalizar. Nada parcial foi gravado — pode tentar de novo."); }
    finally { setAcaoBusy(""); setFinProg(null); }
  }

  async function salvar(i: Insumo) {
    if (!me) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const antes = plOf(i);
      const porLocal: Record<string, number> = {};
      for (const [l, s] of Object.entries(editVals)) { const n = parseFloat((s || "").replace(",", ".")); if (s.trim() !== "" && !isNaN(n)) porLocal[l] = n; }
      const locs = new Set([...Object.keys(antes), ...Object.keys(porLocal)]);
      for (const l of locs) {
        const de = antes[l] ?? null, para = porLocal[l] ?? null;
        if (de === para) continue;
        await addDoc(collection(db, "contagensEdicoes"), sanitizeForFirestore({
          restaurantId: rid, insumoId: i.id, insumoNome: i.nome, local: l, de, para,
          porId: me.id, porNome: me.nome, em: now,
        }));
      }
      const qty = Object.values(porLocal).reduce((a, b) => a + b, 0);
      const ref = doc(db, "contagemSessoes", `${rid}_live`);
      if (Object.keys(porLocal).length === 0) await updateDoc(ref, { [`valores.${i.id}`]: deleteField(), atualizadoEm: now });
      else await updateDoc(ref, sanitizeForFirestore({ [`valores.${i.id}`]: { qty, porLocal, porNome: me.nome, em: now, editadoPor: me.nome }, atualizadoEm: now }));
      setEditId(null);
    } catch { /* snapshot reflete */ } finally { setSaving(false); }
  }

  if (!sessao) {
    return (
      <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-8 text-center">
        <div className="flex justify-center mb-3 text-gray-400"><ClipboardCheck size={36} /></div>
        <p className="text-gray-700 dark:text-gray-300 font-medium">Nenhuma contagem em andamento</p>
        <p className="text-sm text-gray-500 mt-1">Quando alguém começar a contar (pelo app ou pelo link), aparece aqui ao vivo.</p>
      </div>
    );
  }

  const geralPct = insumosVis.length ? Math.round((nContados / insumosVis.length) * 100) : 0;

  return (
    <div className="space-y-3">
      {/* Banner ao vivo */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-900/15 px-3 py-3 space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Radio size={15} className="text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
          <span className="text-sm text-emerald-800 dark:text-emerald-200"><strong>{nContados}</strong> de {insumosVis.length} itens · <strong>{geralPct}%</strong></span>
          {podeCancelar
            ? <button type="button" onClick={() => void encerrar()} className="ml-auto text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1"><Ban size={12} /> Abortar contagem</button>
            : <span className="text-[11px] text-emerald-600/80 dark:text-emerald-400/80 ml-auto">ao vivo</span>}
        </div>
        <div className="h-1.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 overflow-hidden">
          <div className="h-full bg-emerald-500 transition-all" style={{ width: `${geralPct}%` }} />
        </div>
        {agora.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-emerald-700 dark:text-emerald-300">
            <Users size={12} className="shrink-0" /> contando agora:
            {agora.map(n => <span key={n} className="px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 font-medium">{n}</span>)}
          </div>
        )}
      </div>

      {(podeContinuar || podeFinalizar) && (
        <div className="flex gap-2">
          {podeContinuar && (
            <button type="button" onClick={onContinuar} className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 bg-indigo-50/60 dark:bg-indigo-900/20 hover:bg-indigo-100 dark:hover:bg-indigo-900/30">
              <Pencil size={15} /> Continuar contando no app
            </button>
          )}
          {podeFinalizar && (
            <button type="button" onClick={() => void finalizar()} disabled={!!acaoBusy || nContados === 0}
              className="relative flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-80 overflow-hidden">
              {acaoBusy === "fin" && finProg && finProg.total > 0 && (
                <span className="absolute inset-0 bg-emerald-800/40 transition-all" style={{ width: `${Math.round((finProg.done / finProg.total) * 100)}%` }} />
              )}
              <span className="relative inline-flex items-center gap-1.5">
                {acaoBusy === "fin"
                  ? <><Loader2 size={15} className="animate-spin" /> {finProg ? `Gravando ${finProg.done}/${finProg.total}…` : "Finalizando…"}</>
                  : <><Save size={15} /> Finalizar contagem</>}
              </span>
            </button>
          )}
        </div>
      )}

      {areas.map(a => {
        const sa = statsArea(a);
        const openA = abertoArea === a;
        return (
          <div key={a} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 overflow-hidden">
            <button type="button" onClick={() => setAbertoArea(openA ? null : a)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left">
              {openA ? <ChevronDown size={16} className="text-gray-400 shrink-0" /> : <ChevronRight size={16} className="text-gray-400 shrink-0" />}
              <span className="flex-1 min-w-0">
                <span className="block font-semibold text-sm text-gray-900 dark:text-gray-100">{a}</span>
                <span className="mt-1 block h-1 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden"><span className={`block h-full transition-all ${sa.done ? "bg-emerald-500" : "bg-indigo-400"}`} style={{ width: `${sa.pct}%` }} /></span>
              </span>
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full shrink-0 ${sa.done ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}>{sa.pct}%</span>
            </button>

            {openA && (
              <div className="border-t border-gray-100 dark:border-gray-800 p-2 space-y-2">
                {locaisDaArea(a).map(l => {
                  const sl = statsLocal(a, l);
                  const who = contribs(a, l);
                  const openL = abertoLocal === `${a}||${l}`;
                  return (
                    <div key={l} className={`rounded-lg border overflow-hidden ${sl.done ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-900/10" : "border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/30"}`}>
                      <button type="button" onClick={() => setAbertoLocal(openL ? null : `${a}||${l}`)} className="w-full flex items-center gap-2 px-2.5 py-2 text-left">
                        {openL ? <ChevronDown size={14} className="text-gray-400 shrink-0" /> : <ChevronRight size={14} className="text-gray-400 shrink-0" />}
                        <span className="flex-1 min-w-0">
                          <span className="flex items-center gap-2"><span className="font-medium text-[13px] text-gray-800 dark:text-gray-200 truncate">{l}</span>{sl.done && <Check size={13} className="text-emerald-600 shrink-0" />}</span>
                          <span className="mt-1 block h-1 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden"><span className={`block h-full transition-all ${sl.done ? "bg-emerald-500" : "bg-indigo-400"}`} style={{ width: `${sl.pct}%` }} /></span>
                          {who.length > 0 && <span className="mt-1 block text-[10px] text-gray-500 truncate">por {who.join(", ")}</span>}
                        </span>
                        <span className="text-[11px] font-semibold tabular-nums text-gray-500 shrink-0">{sl.fe}/{sl.total}</span>
                      </button>

                      {openL && (
                        <div className="border-t border-gray-100 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800/50 bg-white dark:bg-gray-900">
                          {itensNoLocal(a, l).map(i => {
                            const pl = plOf(i);
                            const und = i.unidade === "outro" ? (i.unidadeOutroLabel || "un") : UNIDADES_ABREV[i.unidade];
                            const emEdicao = editId === i.id;
                            const temLocal = pl[l] != null;
                            const quem = attr[`${i.id}|${l}`]?.nome || valores[i.id]?.porNome;
                            return (
                              <div key={i.id} className="px-2.5 py-2">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 min-w-0">
                                    <div className="text-[13px] font-medium text-gray-900 dark:text-gray-100 truncate">{i.nome}{!temLocal && <span className="ml-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">falta</span>}</div>
                                    {temLocal && !emEdicao && (
                                      <div className="text-[11px] text-gray-500 mt-0.5 flex gap-2 flex-wrap items-center">
                                        <span>neste local <strong className="text-gray-700 dark:text-gray-200">{pl[l]}</strong> {und}</span>
                                        {locaisDoItem(i).length > 1 && <span className="text-gray-400">· total <strong className="text-gray-700 dark:text-gray-200">{valores[i.id]?.qty}</strong></span>}
                                        {quem && <span className="text-gray-400">· {quem}</span>}
                                      </div>
                                    )}
                                  </div>
                                  {podeEditar && !emEdicao && <button type="button" onClick={() => abrirEdicao(i)} className="shrink-0 text-gray-400 hover:text-indigo-600 p-1"><Pencil size={14} /></button>}
                                </div>
                                {emEdicao && (
                                  <div className="mt-2 rounded-lg bg-gray-50 dark:bg-gray-800/40 p-2 space-y-1.5">
                                    {locaisDoItem(i).map(ll => (
                                      <div key={ll} className="flex items-center gap-2">
                                        <span className="text-[12px] text-gray-600 dark:text-gray-300 flex-1 truncate">{ll}</span>
                                        <input inputMode="decimal" value={editVals[ll] ?? ""} onChange={e => setEditVals(s => ({ ...s, [ll]: e.target.value.replace(/[^\d.,]/g, "") }))}
                                          className="w-20 h-8 text-center text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 tabular-nums" placeholder="—" />
                                      </div>
                                    ))}
                                    <div className="flex justify-end gap-2 pt-1">
                                      <button type="button" onClick={() => setEditId(null)} className="text-xs px-2.5 py-1.5 rounded-lg text-gray-500 inline-flex items-center gap-1"><X size={13} /> Cancelar</button>
                                      <button type="button" disabled={saving} onClick={() => void salvar(i)} className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-indigo-600 text-white disabled:opacity-60 inline-flex items-center gap-1"><Check size={13} /> {saving ? "Salvando…" : "Salvar"}</button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      <p className="text-[11px] text-gray-400 inline-flex items-center gap-1"><History size={12} /> Toda edição aqui fica registrada (quem, de → para, quando).</p>
    </div>
  );
}
