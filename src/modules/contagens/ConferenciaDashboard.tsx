// ════════════════════════════════════════════════════════════════════════════
//  Conferência da contagem — AO VIVO. Mostra, por categoria/local/item, o que já
//  foi contado × falta e quem contou (inclui o que entra pelo link público, que
//  cai na mesma sessão viva). Permite EDITAR um valor com LOG DE AUDITORIA
//  (contagensEdicoes: de → para, quem, quando). Permissão "conferir" (líderes).
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, deleteField, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { UNIDADES_LABEL } from "../../core/types";
import type { ContagemSessao, Insumo } from "../../core/types";
import { ClipboardCheck, ChevronDown, ChevronRight, Pencil, Check, X, Radio, History } from "lucide-react";

const SEM = "Sem espaço definido";

export function ConferenciaDashboard({ rid, podeEditar, ocultarAreas = [] }: { rid: string; podeEditar: boolean; ocultarAreas?: string[] }) {
  const { pessoa: me } = useAuth();
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [sessao, setSessao] = useState<ContagemSessao | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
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

  const valores = sessao?.valores || {};
  const insumosVis = useMemo(() => insumos.filter(i => !ocultarAreas.includes(i.area || "")), [insumos, ocultarAreas]);
  const locaisDoItem = (i: Insumo) => (i.locais && i.locais.length ? i.locais : [SEM]);
  const areas = useMemo(() => [...new Set(insumosVis.map(i => i.area || "Sem categoria"))].sort((a, b) => a.localeCompare(b, "pt-BR")), [insumosVis]);
  const itensDa = (a: string) => insumosVis.filter(i => (i.area || "Sem categoria") === a).sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"));
  const contado = (id: string) => valores[id] != null && valores[id].qty != null;
  const nContados = insumosVis.filter(i => contado(i.id)).length;

  function abrirEdicao(i: Insumo) {
    const pl = valores[i.id]?.porLocal || (valores[i.id] ? { [SEM]: valores[i.id].qty } : {});
    const vals: Record<string, string> = {};
    for (const l of locaisDoItem(i)) vals[l] = pl[l] != null ? String(pl[l]) : "";
    setEditVals(vals); setEditId(i.id);
  }

  async function salvar(i: Insumo) {
    if (!me) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const antes = valores[i.id]?.porLocal || (valores[i.id] ? { [SEM]: valores[i.id].qty } : {});
      const porLocal: Record<string, number> = {};
      for (const [l, s] of Object.entries(editVals)) { const n = parseFloat((s || "").replace(",", ".")); if (s.trim() !== "" && !isNaN(n)) porLocal[l] = n; }
      // auditoria: registra cada local que mudou (de → para)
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

  if (!sessao || nContados === 0) {
    return (
      <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-8 text-center">
        <div className="flex justify-center mb-3 text-gray-400"><ClipboardCheck size={36} /></div>
        <p className="text-gray-700 dark:text-gray-300 font-medium">Nenhuma contagem em andamento</p>
        <p className="text-sm text-gray-500 mt-1">Quando alguém começar a contar (pelo app ou pelo link), aparece aqui ao vivo.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-900/15 px-3 py-2.5 flex items-center gap-2 flex-wrap">
        <Radio size={15} className="text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
        <span className="text-sm text-emerald-800 dark:text-emerald-200"><strong>{nContados}</strong> de {insumosVis.length} itens contados · ao vivo</span>
        {sessao.atualizadoPorNome && <span className="text-[11px] text-emerald-600/80 dark:text-emerald-400/80 ml-auto">última: {sessao.atualizadoPorNome}</span>}
      </div>

      {areas.map(a => {
        const its = itensDa(a);
        const fe = its.filter(i => contado(i.id)).length;
        const open = aberto === a;
        return (
          <div key={a} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 overflow-hidden">
            <button type="button" onClick={() => setAberto(open ? null : a)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left">
              {open ? <ChevronDown size={16} className="text-gray-400 shrink-0" /> : <ChevronRight size={16} className="text-gray-400 shrink-0" />}
              <span className="flex-1 min-w-0 font-semibold text-sm text-gray-900 dark:text-gray-100">{a}</span>
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full shrink-0 ${fe === its.length ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}>{fe}/{its.length}</span>
            </button>
            {open && (
              <div className="border-t border-gray-100 dark:border-gray-800 divide-y divide-gray-50 dark:divide-gray-800/50">
                {its.map(i => {
                  const v = valores[i.id];
                  const pl = v?.porLocal || (v ? { [SEM]: v.qty } : {});
                  const und = i.unidade === "outro" ? (i.unidadeOutroLabel || "un") : UNIDADES_LABEL[i.unidade];
                  const emEdicao = editId === i.id;
                  return (
                    <div key={i.id} className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{i.nome}{!contado(i.id) && <span className="ml-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">falta</span>}</div>
                          {contado(i.id) && !emEdicao && (
                            <div className="text-[11px] text-gray-500 mt-0.5 flex gap-2 flex-wrap items-center">
                              {locaisDoItem(i).map(l => <span key={l}>{l} <strong className={pl[l] != null ? "text-gray-700 dark:text-gray-200" : "text-amber-500"}>{pl[l] != null ? pl[l] : "—"}</strong></span>)}
                              <span className="text-gray-400">· total <strong className="text-gray-700 dark:text-gray-200">{v?.qty}</strong> {und}</span>
                              {v?.porNome && <span className="text-gray-400">· {v.porNome}</span>}
                            </div>
                          )}
                        </div>
                        {podeEditar && !emEdicao && <button type="button" onClick={() => abrirEdicao(i)} className="shrink-0 text-gray-400 hover:text-indigo-600 p-1"><Pencil size={14} /></button>}
                      </div>
                      {emEdicao && (
                        <div className="mt-2 rounded-lg bg-gray-50 dark:bg-gray-800/40 p-2 space-y-1.5">
                          {locaisDoItem(i).map(l => (
                            <div key={l} className="flex items-center gap-2">
                              <span className="text-[12px] text-gray-600 dark:text-gray-300 flex-1 truncate">{l}</span>
                              <input inputMode="decimal" value={editVals[l] ?? ""} onChange={e => setEditVals(s => ({ ...s, [l]: e.target.value.replace(/[^\d.,]/g, "") }))}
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
      <p className="text-[11px] text-gray-400 inline-flex items-center gap-1"><History size={12} /> Toda edição aqui fica registrada (quem, de → para, quando).</p>
    </div>
  );
}
