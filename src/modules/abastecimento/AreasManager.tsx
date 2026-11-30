// Gerencia as ÁREAS (Bar, Cozinha, Limpeza…). Área é um campo do produto, então
// renomear = atualizar o campo em todos os produtos; excluir = mover os produtos
// pra outra área (aí a área some sozinha). Tudo via writeBatch.
import { useMemo, useState } from "react";
import { Tag, Pencil, Loader2 } from "lucide-react";
import { writeBatch, doc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { Insumo } from "../../core/types";

export function AreasManager({ insumos, podeConfig }: { insumos: Insumo[]; podeConfig: boolean }) {
  const [busy, setBusy] = useState(false);

  const areas = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of insumos) { const a = (i.area || "").trim(); if (a) m.set(a, (m.get(a) || 0) + 1); }
    return [...m.entries()].map(([nome, n]) => ({ nome, n })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [insumos]);

  async function reatribuir(de: string, para: string) {
    const alvo = insumos.filter(i => (i.area || "").trim() === de);
    if (!alvo.length) return;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      for (let i = 0; i < alvo.length; i += 400) {
        const b = writeBatch(db);
        for (const it of alvo.slice(i, i + 400)) b.update(doc(db, "insumos", it.id), sanitizeForFirestore({ area: para || "", atualizadoEm: now }));
        await b.commit();
      }
    } catch { /* snapshot reflete */ } finally { setBusy(false); }
  }

  function renomear(de: string) {
    const nv = prompt(`Renomear a área "${de}" para:`, de)?.trim();
    if (!nv || nv === de) return;
    const existe = areas.some(a => a.nome.toLowerCase() === nv.toLowerCase());
    if (existe && !confirm(`Já existe a área "${nv}". Unir "${de}" nela (os produtos passam pra "${nv}")?`)) return;
    void reatribuir(de, nv);
  }

  function excluir(de: string, n: number) {
    const para = prompt(`Excluir a área "${de}" movendo seus ${n} produto(s) pra qual área?\n(deixe em branco pra "sem área")`, "");
    if (para === null) return;
    const destino = para.trim();
    if (!confirm(`Mover ${n} produto(s) de "${de}" para "${destino || "(sem área)"}"? A área "${de}" deixa de existir.`)) return;
    void reatribuir(de, destino);
  }

  return (
    <div className="space-y-2">
      <div className="text-[11px] uppercase tracking-wide text-gray-400 font-semibold px-1">Áreas — Bar, Cozinha, Limpeza…</div>
      {areas.length === 0 && <div className="text-sm text-gray-400 py-2 px-1">Nenhuma área ainda. A área vem do campo "área" de cada produto (no cadastro do produto).</div>}
      {areas.map(a => (
        <div key={a.nome} className="flex items-center gap-3 rounded-xl border border-gray-200 dark:border-gray-800 p-3">
          <span className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-900/30 text-violet-600 dark:text-violet-300 grid place-items-center shrink-0"><Tag size={17} /></span>
          <span className="flex-1 min-w-0"><span className="block font-medium text-sm truncate">{a.nome}</span><span className="block text-[12px] text-gray-500">{a.n} produto(s)</span></span>
          {podeConfig && (
            <div className="flex items-center gap-3 shrink-0 text-[12px] font-medium">
              <button type="button" disabled={busy} onClick={() => renomear(a.nome)} className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 disabled:opacity-50"><Pencil size={12} /> Renomear</button>
              <button type="button" disabled={busy} onClick={() => excluir(a.nome, a.n)} className="text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50">Excluir</button>
            </div>
          )}
        </div>
      ))}
      {busy && <div className="text-[12px] text-gray-400 inline-flex items-center gap-1 px-1"><Loader2 size={12} className="animate-spin" /> salvando…</div>}
    </div>
  );
}
