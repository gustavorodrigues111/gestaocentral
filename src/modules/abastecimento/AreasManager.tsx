// Gerencia as ÁREAS (Bar, Cozinha, Limpeza…). Área é um campo do produto, então
// renomear = atualizar o campo em todos os produtos; excluir = mover os produtos
// pra outra área. Áreas criadas à mão (sem produto ainda) ficam em
// contagemConfig/{rid}.areasExtras; áreas-base renomeadas/excluídas em areasOcultas
// — mesma mecânica dos Espaços, pra a área nova aparecer no seletor do produto.
import { useEffect, useMemo, useState } from "react";
import { Tag, Pencil, Loader2, Plus, Trash2 } from "lucide-react";
import { writeBatch, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { semAcento } from "../../core/texto";
import { BASE_AREAS, insumoAreas } from "../compras/EspacosChips";
import type { Insumo } from "../../core/types";

export function AreasManager({ rid, insumos, podeConfig }: { rid: string; insumos: Insumo[]; podeConfig: boolean }) {
  const [busy, setBusy] = useState(false);
  const [novo, setNovo] = useState("");
  const [areasExtras, setAreasExtras] = useState<string[]>([]);
  const [areasOcultas, setAreasOcultas] = useState<string[]>([]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemConfig", rid), s => {
      const d = (s.exists() ? s.data() : {}) as Record<string, unknown>;
      setAreasExtras(Array.isArray(d.areasExtras) ? (d.areasExtras as unknown[]).map(String) : []);
      setAreasOcultas(Array.isArray(d.areasOcultas) ? (d.areasOcultas as unknown[]).map(String) : []);
    }, () => { setAreasExtras([]); setAreasOcultas([]); });
  }, [rid]);

  async function persistConfig(patch: Record<string, unknown>) {
    try {
      await setDoc(doc(db, "contagemConfig", rid), sanitizeForFirestore({ restaurantId: rid, ...patch, atualizadoEm: new Date().toISOString() }), { merge: true });
    } catch { /* snapshot reidrata */ }
  }

  // Lista de áreas = base + criadas à mão + em uso nos produtos − ocultas. Com contagem.
  // Produto pode estar em várias áreas (insumoAreas), então conta em cada uma.
  const areas = useMemo(() => {
    const emUso = new Map<string, number>();
    for (const i of insumos) for (const a of insumoAreas(i)) { const t = a.trim(); if (t) emUso.set(t, (emUso.get(t) || 0) + 1); }
    const nomes = new Set<string>([...BASE_AREAS, ...areasExtras, ...emUso.keys()]);
    for (const o of areasOcultas) nomes.delete(o);
    return [...nomes].map(nome => ({ nome, n: emUso.get(nome) || 0 })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [insumos, areasExtras, areasOcultas]);

  // Reescreve o array `areas` dos produtos: troca `de` por `para` (="" remove a área).
  // Mantém `area` = 1ª da lista pra retrocompat. Dedup.
  async function reatribuir(de: string, para: string) {
    const alvo = insumos.filter(i => insumoAreas(i).includes(de));
    if (!alvo.length) return;
    const now = new Date().toISOString();
    for (let i = 0; i < alvo.length; i += 400) {
      const b = writeBatch(db);
      for (const it of alvo.slice(i, i + 400)) {
        const novas = [...new Set(insumoAreas(it).map(a => a === de ? para : a).filter(Boolean))];
        b.update(doc(db, "insumos", it.id), sanitizeForFirestore({ areas: novas, area: novas[0] || "", atualizadoEm: now }));
      }
      await b.commit();
    }
  }

  async function addArea() {
    const v = novo.trim(); setNovo("");
    if (!v) return;
    if (areas.some(a => semAcento(a.nome) === semAcento(v))) return;   // já existe
    setBusy(true);
    try {
      // cria (e desesconde, caso fosse uma base que havia sido excluída)
      await persistConfig({ areasExtras: [...new Set([...areasExtras, v])], areasOcultas: areasOcultas.filter(x => x !== v) });
    } finally { setBusy(false); }
  }

  async function renomear(de: string) {
    const nv = (window.prompt(`Renomear a área "${de}" para:\n(se o nome já existir, os produtos são UNIDOS nessa área)`, de) || "").trim();
    if (!nv || nv === de) return;
    const existe = areas.some(a => semAcento(a.nome) === semAcento(nv) && a.nome !== de);
    if (existe && !confirm(`Já existe a área "${nv}". Unir "${de}" nela (os produtos passam pra "${nv}")?`)) return;
    setBusy(true);
    try {
      await reatribuir(de, nv);
      const nvEhBase = BASE_AREAS.some(b => semAcento(b) === semAcento(nv));
      const deEhBase = BASE_AREAS.some(b => semAcento(b) === semAcento(de));
      await persistConfig({
        areasExtras: [...new Set([...areasExtras.filter(x => x !== de), ...(nvEhBase ? [] : [nv])])],
        areasOcultas: [...new Set([...areasOcultas.filter(x => x !== nv), ...(deEhBase ? [de] : [])])],
      });
    } catch { /* snapshot */ } finally { setBusy(false); }
  }

  async function excluir(de: string, n: number) {
    if (!confirm(`Excluir a área "${de}"?${n > 0 ? ` ${n} produto(s) deixam de ter essa área (as outras áreas deles continuam).` : ""}`)) return;
    setBusy(true);
    try {
      if (n > 0) await reatribuir(de, "");   // remove a área do array dos produtos
      await persistConfig({
        areasExtras: areasExtras.filter(x => x !== de),
        areasOcultas: BASE_AREAS.some(b => semAcento(b) === semAcento(de)) ? [...new Set([...areasOcultas, de])] : areasOcultas,
      });
    } catch { /* snapshot */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-2">
      <div className="text-[11px] uppercase tracking-wide text-gray-400 font-semibold px-1">Áreas — Bar, Cozinha, Limpeza…</div>

      {podeConfig && (
        <div className="flex items-center gap-2">
          <input value={novo} onChange={e => setNovo(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void addArea(); } }}
            placeholder="+ nova área (ex: Sushi bar)" className="flex-1 px-2.5 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          <button type="button" disabled={busy || !novo.trim()} onClick={() => void addArea()} className="rounded-lg border border-violet-300 dark:border-violet-700 text-violet-600 dark:text-violet-300 px-2 py-2 hover:bg-violet-50 dark:hover:bg-violet-900/20 disabled:opacity-50"><Plus size={15} /></button>
        </div>
      )}

      {areas.length === 0 && <div className="text-sm text-gray-400 py-2 px-1">Nenhuma área ainda. Crie acima, ou defina a área no cadastro de cada produto.</div>}
      {areas.map(a => (
        <div key={a.nome} className="flex items-center gap-3 rounded-xl border border-gray-200 dark:border-gray-800 p-3">
          <span className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-900/30 text-violet-600 dark:text-violet-300 grid place-items-center shrink-0"><Tag size={17} /></span>
          <span className="flex-1 min-w-0"><span className="block font-medium text-sm truncate">{a.nome}</span><span className="block text-[12px] text-gray-500">{a.n} produto(s)</span></span>
          {podeConfig && (
            <div className="flex items-center gap-3 shrink-0 text-[12px] font-medium">
              <button type="button" disabled={busy} onClick={() => renomear(a.nome)} className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 disabled:opacity-50"><Pencil size={12} /> Renomear</button>
              <button type="button" disabled={busy} onClick={() => excluir(a.nome, a.n)} className="text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 disabled:opacity-50"><Trash2 size={12} /> Excluir</button>
            </div>
          )}
        </div>
      ))}
      {busy && <div className="text-[12px] text-gray-400 inline-flex items-center gap-1 px-1"><Loader2 size={12} className="animate-spin" /> salvando…</div>}
    </div>
  );
}
