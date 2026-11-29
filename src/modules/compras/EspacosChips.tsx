// ════════════════════════════════════════════════════════════════════════════
//  Definir ESPAÇOS por produto (chips). Cada produto marca em quais espaços fica
//  (Bar, Adega, Estoque seco, Câmara fria/congelada, Geladeiras de cerveja,
//  Estoque de bebidas/descartáveis, Almoxarifado…). Grava insumo.locais[].
//  É a base da contagem local-first (contar por espaço → somar).
//  A lista de espaços vem do que já existe no catálogo (o seed preencheu) + o que
//  você adicionar aqui. Agrupado por fornecedor, com "aplicar a todo o grupo".
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { MapPin, ChevronDown, ChevronRight, Search, Plus, Check, Layers } from "lucide-react";
import { collection, onSnapshot, query, where, updateDoc, doc, writeBatch } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import type { Insumo } from "../../core/types";

export function EspacosChipsPanel({ rid }: { rid: string }) {
  const [aberto, setAberto] = useState(false);
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [busca, setBusca] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [novo, setNovo] = useState("");
  const [grupoAberto, setGrupoAberto] = useState<string | null>(null);
  const [grupoSel, setGrupoSel] = useState<Record<string, Set<string>>>({});

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "insumos"), where("restaurantId", "==", rid)),
      (s) => setInsumos(s.docs.map(d => ({ id: d.id, ...d.data() }) as Insumo)), () => setInsumos([]));
  }, [rid]);

  const ativos = useMemo(() => insumos.filter(i => i.ativo !== false), [insumos]);

  // Espaços = união dos locais já usados + os adicionados aqui.
  const espacos = useMemo(() => {
    const set = new Set<string>(extras);
    for (const i of ativos) for (const l of (i.locais || [])) set.add(l);
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [ativos, extras]);

  const grupoDe = (i: Insumo): string =>
    (i.fornecedores?.find(f => f.primario)?.nome || i.fornecedores?.[0]?.nome || i.categoria || "Sem fornecedor");

  const grupos = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const m: Record<string, Insumo[]> = {};
    for (const i of ativos) {
      if (q && !i.nome.toLowerCase().includes(q) && !grupoDe(i).toLowerCase().includes(q)) continue;
      const k = grupoDe(i);
      (m[k] = m[k] || []).push(i);
    }
    return Object.entries(m)
      .map(([k, list]) => [k, list.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))] as [string, Insumo[]])
      .sort(([a], [b]) => a.localeCompare(b, "pt-BR"));
  }, [ativos, busca]);

  const semEspaco = useMemo(() => ativos.filter(i => !(i.locais && i.locais.length)).length, [ativos]);

  async function toggleLocal(i: Insumo, esp: string) {
    const cur = i.locais || [];
    const next = cur.includes(esp) ? cur.filter(x => x !== esp) : [...cur, esp];
    try { await updateDoc(doc(db, "insumos", i.id), { locais: next }); } catch { /* snapshot re-renderiza */ }
  }

  async function aplicarGrupo(grupo: string, items: Insumo[]) {
    const sel = [...(grupoSel[grupo] || new Set())];
    if (!sel.length) return;
    const b = writeBatch(db);
    for (const i of items) b.update(doc(db, "insumos", i.id), { locais: sel });
    try { await b.commit(); setGrupoSel(s => ({ ...s, [grupo]: new Set() })); } catch { /* ignora */ }
  }

  function toggleSelGrupo(grupo: string, esp: string) {
    setGrupoSel(s => {
      const cur = new Set(s[grupo] || []);
      if (cur.has(esp)) cur.delete(esp); else cur.add(esp);
      return { ...s, [grupo]: cur };
    });
  }

  function addEspaco() { const v = novo.trim(); if (v && !espacos.includes(v)) setExtras(e => [...e, v]); setNovo(""); }

  const definidos = ativos.length - semEspaco;

  return (
    <div className="mb-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
      <button type="button" onClick={() => setAberto(a => !a)} className="w-full flex items-center gap-2.5 px-3.5 py-3 text-left">
        <span className="shrink-0 w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 grid place-items-center"><MapPin size={18} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">Espaços dos produtos</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">Marque em quais espaços cada produto fica — base da contagem por espaço. {definidos}/{ativos.length} com espaço.</span>
        </span>
        {aberto ? <ChevronDown size={18} className="text-gray-400 shrink-0" /> : <ChevronRight size={18} className="text-gray-400 shrink-0" />}
      </button>

      {aberto && (
        <div className="border-t border-gray-100 dark:border-gray-800 p-3 space-y-3">
          <div className="flex gap-2 flex-wrap items-center">
            <div className="relative flex-1 min-w-[160px]">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto ou fornecedor…"
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
            </div>
            <div className="flex items-center gap-1">
              <input value={novo} onChange={e => setNovo(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addEspaco(); } }}
                placeholder="+ novo espaço" className="w-32 px-2.5 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
              <button type="button" onClick={addEspaco} className="rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-300 px-2 py-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/20"><Plus size={15} /></button>
            </div>
          </div>
          {espacos.length === 0 && <div className="text-xs text-amber-700 dark:text-amber-400">Nenhum espaço ainda. Adicione um acima (ex: Bar, Estoque seco, Câmara fria).</div>}

          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {grupos.map(([grupo, items]) => {
              const open = grupoAberto === grupo;
              const comEsp = items.filter(i => i.locais && i.locais.length).length;
              const sel = grupoSel[grupo] || new Set<string>();
              return (
                <div key={grupo} className="py-1.5">
                  <button type="button" onClick={() => setGrupoAberto(open ? null : grupo)} className="w-full flex items-center gap-2 py-1.5 text-left">
                    {open ? <ChevronDown size={15} className="text-gray-400 shrink-0" /> : <ChevronRight size={15} className="text-gray-400 shrink-0" />}
                    <span className="flex-1 min-w-0 text-sm font-semibold text-gray-800 dark:text-gray-100 truncate">{grupo}</span>
                    <span className={`text-[11px] shrink-0 ${comEsp === items.length ? "text-emerald-600 dark:text-emerald-400" : "text-gray-400"}`}>{comEsp}/{items.length}</span>
                  </button>

                  {open && (
                    <div className="pl-5 pb-2 space-y-2">
                      {/* aplicar a todo o grupo */}
                      <div className="rounded-lg bg-gray-50 dark:bg-gray-800/40 p-2">
                        <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1 inline-flex items-center gap-1"><Layers size={11} /> Aplicar a todos os {items.length} itens de {grupo}:</div>
                        <div className="flex flex-wrap gap-1">
                          {espacos.map(esp => (
                            <button key={esp} type="button" onClick={() => toggleSelGrupo(grupo, esp)}
                              className={`text-[11px] px-2 py-0.5 rounded-full border ${sel.has(esp) ? "bg-indigo-600 border-indigo-600 text-white" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300"}`}>{esp}</button>
                          ))}
                          <button type="button" disabled={sel.size === 0} onClick={() => void aplicarGrupo(grupo, items)}
                            className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-600 text-white disabled:opacity-40 ml-1">Aplicar</button>
                        </div>
                      </div>
                      {/* chips por item */}
                      {items.map(i => (
                        <div key={i.id} className="flex flex-col gap-1">
                          <div className="text-[13px] text-gray-800 dark:text-gray-100">{i.nome}{!(i.locais && i.locais.length) && <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">sem espaço</span>}</div>
                          <div className="flex flex-wrap gap-1">
                            {espacos.map(esp => {
                              const on = (i.locais || []).includes(esp);
                              return (
                                <button key={esp} type="button" onClick={() => void toggleLocal(i, esp)}
                                  className={`text-[11px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${on ? "bg-indigo-100 text-indigo-700 border-indigo-300 dark:bg-indigo-900/40 dark:text-indigo-300 dark:border-indigo-700" : "border-gray-300 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-indigo-300"}`}>
                                  {on && <Check size={10} />}{esp}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {grupos.length === 0 && <div className="text-xs text-gray-400 py-3 text-center">Nenhum produto.</div>}
          </div>
        </div>
      )}
    </div>
  );
}
