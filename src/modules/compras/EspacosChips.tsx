// ════════════════════════════════════════════════════════════════════════════
//  Definir ESPAÇOS dos produtos. Dois jeitos (toggle):
//   • POR ESTOQUE (padrão): escolhe o estoque → marca quais produtos ficam nele
//     (checklist, busca, "marcar todos do fornecedor"). Mais prático.
//   • POR PRODUTO: cada produto com os espaços como chips.
//  Grava insumo.locais[]. Base da contagem por espaço.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { MapPin, ChevronDown, ChevronRight, Search, Plus, Check, Boxes, Tag, Trash2, TriangleAlert, Pencil, LayoutGrid } from "lucide-react";
import { collection, onSnapshot, query, where, updateDoc, doc, writeBatch, deleteDoc, setDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { semAcento } from "../../core/texto";
import type { Insumo } from "../../core/types";

// Espaços padrão do Sororoca (aparecem mesmo vazios); + o que já existe + os add.
const BASE_ESPACOS = ["Bar", "Adega", "Estoque seco", "Geladeiras de cerveja", "Congelador do bar", "Câmara fria", "Câmara congelada", "Estoque de bebidas", "Estoque de descartáveis", "Almoxarifado"];
export const BASE_AREAS = ["Bar", "Vinhos", "Cervejas", "Cozinha", "Limpeza", "Salão"];

// Áreas efetivas de um produto (retrocompat: `area` única vira lista de 1).
// Produto pode estar em mais de uma área (como já acontece com `locais`).
export function insumoAreas(i: { areas?: string[]; area?: string }): string[] {
  if (Array.isArray(i.areas) && i.areas.length) return i.areas;
  return i.area ? [i.area] : [];
}

export function EspacosChipsPanel({ rid }: { rid: string }) {
  const [aberto, setAberto] = useState(false);
  const [view, setView] = useState<"estoque" | "produto" | "categoria">("estoque");
  const [catSel, setCatSel] = useState<string>("");
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [busca, setBusca] = useState("");
  const [espacosExtras, setEspacosExtras] = useState<string[]>([]);   // espaços criados à mão (persistidos)
  const [espacosOcultos, setEspacosOcultos] = useState<string[]>([]); // padrões renomeados/excluídos (somem do seletor)
  const [areasExtras, setAreasExtras] = useState<string[]>([]);       // áreas criadas à mão (gerenciadas na aba Áreas)
  const [areasOcultas, setAreasOcultas] = useState<string[]>([]);     // áreas-base renomeadas/excluídas
  const [novo, setNovo] = useState("");
  const [estoqueSel, setEstoqueSel] = useState<string>("");
  const [grupoAberto, setGrupoAberto] = useState<string | null>(null);
  const [soSemDef, setSoSemDef] = useState(false);

  const areaOpts = useMemo(() => {
    const set = new Set<string>([...BASE_AREAS, ...areasExtras, ...insumos.map(i => i.area).filter((a): a is string => !!a)]);
    for (const o of areasOcultas) set.delete(o);
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [insumos, areasExtras, areasOcultas]);
  // Liga/desliga uma ÁREA do produto (pode ter várias). Mantém `area` = 1ª da lista
  // pra retrocompat das telas que ainda leem o campo único.
  async function toggleArea(i: Insumo, area: string) {
    const atuais = insumoAreas(i);
    const novas = atuais.includes(area) ? atuais.filter(a => a !== area) : [...atuais, area];
    try { await updateDoc(doc(db, "insumos", i.id), sanitizeForFirestore({ areas: novas, area: novas[0] || "" })); } catch { /* snapshot */ }
  }
  async function excluir(i: Insumo) { if (!confirm(`Excluir "${i.nome}" do catálogo? Não dá pra desfazer.`)) return; try { await deleteDoc(doc(db, "insumos", i.id)); } catch { /* ignora */ } }

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "insumos"), where("restaurantId", "==", rid)),
      (s) => setInsumos(s.docs.map(d => ({ id: d.id, ...d.data() }) as Insumo).filter(i => i.ativo !== false)), () => setInsumos([]));
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemConfig", rid), s => {
      const d = (s.exists() ? s.data() : {}) as Record<string, unknown>;
      setEspacosExtras(Array.isArray(d.espacosExtras) ? (d.espacosExtras as unknown[]).map(String) : []);
      setEspacosOcultos(Array.isArray(d.espacosOcultos) ? (d.espacosOcultos as unknown[]).map(String) : []);
      setAreasExtras(Array.isArray(d.areasExtras) ? (d.areasExtras as unknown[]).map(String) : []);
      setAreasOcultas(Array.isArray(d.areasOcultas) ? (d.areasOcultas as unknown[]).map(String) : []);
    }, () => { setEspacosExtras([]); setEspacosOcultos([]); setAreasExtras([]); setAreasOcultas([]); });
  }, [rid]);

  async function persistConfig(patch: Record<string, unknown>) {
    try {
      await setDoc(doc(db, "contagemConfig", rid), sanitizeForFirestore({ restaurantId: rid, ...patch, atualizadoEm: new Date().toISOString() }), { merge: true });
    } catch { /* snapshot reidrata */ }
  }

  const espacos = useMemo(() => {
    const set = new Set<string>([...BASE_ESPACOS, ...espacosExtras]);
    for (const i of insumos) for (const l of (i.locais || [])) set.add(l);
    for (const o of espacosOcultos) set.delete(o);
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [insumos, espacosExtras, espacosOcultos]);

  const grupoDe = (i: Insumo): string => (i.fornecedores?.find(f => f.primario)?.nome || i.fornecedores?.[0]?.nome || i.categoria || "Sem fornecedor");

  const filtrados = useMemo(() => {
    const q = semAcento(busca.trim());
    let arr = insumos;
    if (soSemDef) arr = arr.filter(i => !i.area || !(i.locais && i.locais.length));
    if (q) arr = arr.filter(i => semAcento(i.nome).includes(q) || semAcento(grupoDe(i)).includes(q));
    return arr;
  }, [insumos, busca, soSemDef]);

  const grupos = useMemo(() => {
    const m: Record<string, Insumo[]> = {};
    for (const i of filtrados) { const k = grupoDe(i); (m[k] = m[k] || []).push(i); }
    return Object.entries(m)
      .map(([k, list]) => [k, list.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))] as [string, Insumo[]])
      .sort(([a], [b]) => a.localeCompare(b, "pt-BR"));
  }, [filtrados]);

  const naoDefinidos = useMemo(() => insumos.filter(i => !(i.locais && i.locais.length)).length, [insumos]);
  const noEstoque = (sel: string) => insumos.filter(i => (i.locais || []).includes(sel)).length;

  // ── Por categoria: quais locais cada categoria usa (vincular/desvincular em lote) ──
  const categoriasList = useMemo(() => {
    const set = new Set<string>([...BASE_AREAS, ...areasExtras]);
    for (const o of areasOcultas) set.delete(o);
    let temSem = false;
    for (const i of insumos) { const as = insumoAreas(i); if (as.length) as.forEach(a => set.add(a)); else temSem = true; }
    const arr = [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
    return temSem ? [...arr, "(sem categoria)"] : arr;
  }, [insumos, areasExtras, areasOcultas]);
  const produtosDaCat = (cat: string) => insumos.filter(i => { const as = insumoAreas(i); return cat === "(sem categoria)" ? as.length === 0 : as.includes(cat); });
  const countCatLocal = (cat: string, l: string) => produtosDaCat(cat).filter(i => (i.locais || []).includes(l)).length;

  // Vincula (on=true) ou desvincula (on=false) um local de TODOS os produtos da categoria.
  async function setCatLocal(cat: string, l: string, on: boolean) {
    const prods = produtosDaCat(cat);
    const alvo = on ? prods.filter(i => !(i.locais || []).includes(l)) : prods.filter(i => (i.locais || []).includes(l));
    if (!alvo.length) { if (on) alert(`"${cat}" não tem produto pra vincular em "${l}".`); return; }
    const txt = on
      ? `Vincular o local "${l}" a "${cat}"? ${alvo.length} produto(s) de ${cat} passam a ter esse local (aparece na contagem).`
      : `Desvincular o local "${l}" de "${cat}"? ${alvo.length} produto(s) de ${cat} saem desse local (some da contagem dessa categoria).`;
    if (!confirm(txt)) return;
    const b = writeBatch(db);
    for (const i of alvo) b.update(doc(db, "insumos", i.id), { locais: on ? [...new Set([...(i.locais || []), l])] : (i.locais || []).filter(x => x !== l) });
    try { await b.commit(); } catch { /* ignora */ }
  }

  async function setLocal(i: Insumo, esp: string, on: boolean) {
    const cur = i.locais || [];
    const has = cur.includes(esp);
    if (on === has) return;
    const next = on ? [...cur, esp] : cur.filter(x => x !== esp);
    try { await updateDoc(doc(db, "insumos", i.id), { locais: next }); } catch { /* snapshot */ }
  }
  async function toggleLocal(i: Insumo, esp: string) { await setLocal(i, esp, !(i.locais || []).includes(esp)); }

  async function marcarGrupo(items: Insumo[], esp: string, on: boolean) {
    if (!esp) return;
    const b = writeBatch(db);
    for (const i of items) {
      const cur = i.locais || []; const has = cur.includes(esp);
      if (on === has) continue;
      b.update(doc(db, "insumos", i.id), { locais: on ? [...cur, esp] : cur.filter(x => x !== esp) });
    }
    try { await b.commit(); } catch { /* ignora */ }
  }
  async function addEspaco() {
    const v = novo.trim(); setNovo("");
    if (!v) return;
    if (espacos.includes(v)) { setEstoqueSel(v); return; }   // já existe → só seleciona
    // cria (e desesconde, caso seja um padrão que havia sido excluído)
    await persistConfig({ espacosExtras: [...new Set([...espacosExtras, v])], espacosOcultos: espacosOcultos.filter(x => x !== v) });
    setEstoqueSel(v);
  }

  // Renomeia um espaço (daqui pra frente): reescreve locais[] em todos os produtos.
  async function renomearEspaco(old: string) {
    const nv = (window.prompt(`Renomear o espaço "${old}" para:\n(se o nome já existir, os produtos são UNIDOS nesse espaço)`, old) || "").trim();
    if (!nv || nv === old) return;
    if (espacos.includes(nv) && !confirm(`Já existe o espaço "${nv}". Unir "${old}" a "${nv}"? Os produtos de "${old}" passam para "${nv}".`)) return;
    const afetados = insumos.filter(i => (i.locais || []).includes(old));
    if (afetados.length) {
      const b = writeBatch(db);
      for (const i of afetados) b.update(doc(db, "insumos", i.id), { locais: [...new Set((i.locais || []).map(l => l === old ? nv : l))] });
      try { await b.commit(); } catch { /* ignora */ }
    }
    const oldEhBase = BASE_ESPACOS.includes(old);
    const nvEhBase = BASE_ESPACOS.includes(nv);
    await persistConfig({
      espacosExtras: [...new Set([...espacosExtras.filter(x => x !== old), ...(nvEhBase ? [] : [nv])])],
      espacosOcultos: [...new Set([...espacosOcultos.filter(x => x !== nv), ...(oldEhBase ? [old] : [])])],
    });
    if (estoqueSel === old) setEstoqueSel(nv);
  }

  // Exclui um espaço: tira de locais[] em todos os produtos e some do seletor.
  async function excluirEspaco(nome: string) {
    const afetados = insumos.filter(i => (i.locais || []).includes(nome));
    if (!confirm(`Excluir o espaço "${nome}"?${afetados.length ? ` ${afetados.length} produto(s) deixam de ter esse espaço.` : ""}`)) return;
    if (afetados.length) {
      const b = writeBatch(db);
      for (const i of afetados) b.update(doc(db, "insumos", i.id), { locais: (i.locais || []).filter(l => l !== nome) });
      try { await b.commit(); } catch { /* ignora */ }
    }
    await persistConfig({
      espacosExtras: espacosExtras.filter(x => x !== nome),
      espacosOcultos: BASE_ESPACOS.includes(nome) ? [...new Set([...espacosOcultos, nome])] : espacosOcultos,
    });
    if (estoqueSel === nome) setEstoqueSel("");
  }

  const definidos = insumos.length - naoDefinidos;

  return (
    <div className="mb-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
      <button type="button" onClick={() => setAberto(a => !a)} className="w-full flex items-center gap-2.5 px-3.5 py-3 text-left">
        <span className="shrink-0 w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 grid place-items-center"><MapPin size={18} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">Espaços dos produtos</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">Em quais estoques cada produto fica — base da contagem por espaço. {definidos}/{insumos.length} com espaço.</span>
        </span>
        {aberto ? <ChevronDown size={18} className="text-gray-400 shrink-0" /> : <ChevronRight size={18} className="text-gray-400 shrink-0" />}
      </button>

      {aberto && (
        <div className="border-t border-gray-100 dark:border-gray-800 p-3 space-y-3">
          {/* toggle de modo */}
          <div className="flex bg-gray-100 dark:bg-gray-800/60 rounded-xl p-1">
            {([["categoria", "Por categoria", LayoutGrid], ["estoque", "Por estoque", Boxes], ["produto", "Por produto", Tag]] as const).map(([k, label, Ico]) => (
              <button key={k} type="button" onClick={() => setView(k)}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition-colors ${view === k ? "bg-white dark:bg-gray-900 text-indigo-600 dark:text-indigo-300 shadow-sm" : "text-gray-500 dark:text-gray-400"}`}>
                <Ico size={15} /> {label}
              </button>
            ))}
          </div>

          {/* adicionar espaço */}
          <div className="flex items-center gap-1">
            <input value={novo} onChange={e => setNovo(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void addEspaco(); } }}
              placeholder="+ novo espaço" className="flex-1 px-2.5 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
            <button type="button" onClick={() => void addEspaco()} className="rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-300 px-2 py-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/20"><Plus size={15} /></button>
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
            <input type="checkbox" checked={soSemDef} onChange={e => setSoSemDef(e.target.checked)} className="accent-amber-600" />
            <TriangleAlert size={13} className="text-amber-500 shrink-0" /> Mostrar só os sem categoria/espaço <span className="text-gray-400">(produtos soltos/duplicados)</span>
          </label>

          {view === "estoque" ? (
            <>
              {/* escolhe o estoque */}
              <div>
                <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1.5">1. Escolha o estoque</div>
                <div className="flex gap-1.5 flex-wrap">
                  {espacos.map(esp => (
                    <button key={esp} type="button" onClick={() => setEstoqueSel(esp)}
                      className={`text-xs font-medium px-2.5 py-1.5 rounded-full border inline-flex items-center gap-1 ${estoqueSel === esp ? "bg-indigo-600 border-indigo-600 text-white" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-indigo-300"}`}>
                      {esp} <span className={estoqueSel === esp ? "text-white/80" : "text-gray-400"}>{noEstoque(esp)}</span>
                    </button>
                  ))}
                </div>
                {estoqueSel && espacos.includes(estoqueSel) && (
                  <div className="flex items-center gap-3 mt-2 pl-0.5">
                    <button type="button" onClick={() => void renomearEspaco(estoqueSel)} className="text-[11px] text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 inline-flex items-center gap-1"><Pencil size={12} /> Renomear</button>
                    <button type="button" onClick={() => void excluirEspaco(estoqueSel)} className="text-[11px] text-gray-400 hover:text-rose-500 inline-flex items-center gap-1"><Trash2 size={12} /> Excluir espaço</button>
                  </div>
                )}
              </div>

              {estoqueSel && (
                <>
                  <div className="relative">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto/fornecedor…"
                      className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
                  </div>
                  <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">2. Marque o que fica em <span className="text-indigo-600 dark:text-indigo-400">{estoqueSel}</span></div>
                  <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-[30rem] overflow-y-auto">
                    {grupos.map(([grupo, items]) => {
                      const marcados = items.filter(i => (i.locais || []).includes(estoqueSel)).length;
                      return (
                        <div key={grupo} className="py-2">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-[12px] font-bold text-gray-600 dark:text-gray-300 truncate">{grupo} <span className="font-normal text-gray-400">{marcados}/{items.length}</span></span>
                            <span className="flex gap-2 text-[11px] shrink-0">
                              <button type="button" onClick={() => void marcarGrupo(items, estoqueSel, true)} className="text-indigo-600 dark:text-indigo-400 hover:underline">todos</button>
                              <button type="button" onClick={() => void marcarGrupo(items, estoqueSel, false)} className="text-gray-400 hover:text-gray-600">limpar</button>
                            </span>
                          </div>
                          {items.map(i => {
                            const on = (i.locais || []).includes(estoqueSel);
                            const outros = (i.locais || []).filter(l => l !== estoqueSel);
                            return (
                              <label key={i.id} className="flex items-center gap-2.5 py-1.5 cursor-pointer">
                                <input type="checkbox" checked={on} onChange={() => void toggleLocal(i, estoqueSel)} className="w-4 h-4 accent-indigo-600 shrink-0" />
                                <span className="flex-1 min-w-0 text-sm text-gray-800 dark:text-gray-100 truncate">{i.nome}{outros.length > 0 && <span className="text-[10px] text-gray-400 ml-1.5">tbm: {outros.join(", ")}</span>}</span>
                              </label>
                            );
                          })}
                        </div>
                      );
                    })}
                    {grupos.length === 0 && <div className="text-xs text-gray-400 py-3 text-center">Nenhum produto.</div>}
                  </div>
                </>
              )}
              {!estoqueSel && <div className="text-xs text-gray-400">Escolha um estoque acima pra marcar os produtos.</div>}
            </>
          ) : view === "categoria" ? (
            // POR CATEGORIA: quais locais cada categoria usa
            <>
              <div>
                <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1.5">1. Escolha a categoria</div>
                <div className="flex gap-1.5 flex-wrap">
                  {categoriasList.map(cat => (
                    <button key={cat} type="button" onClick={() => setCatSel(cat)}
                      className={`text-xs font-medium px-2.5 py-1.5 rounded-full border inline-flex items-center gap-1 ${catSel === cat ? "bg-indigo-600 border-indigo-600 text-white" : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-indigo-300"}`}>
                      {cat} <span className={catSel === cat ? "text-white/80" : "text-gray-400"}>{produtosDaCat(cat).length}</span>
                    </button>
                  ))}
                </div>
              </div>
              {catSel ? (
                <>
                  <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">2. Locais usados por <span className="text-indigo-600 dark:text-indigo-400">{catSel}</span> — toque pra vincular / desvincular</div>
                  <div className="flex gap-1.5 flex-wrap">
                    {espacos.map(l => {
                      const n = countCatLocal(catSel, l);
                      const on = n > 0;
                      return (
                        <button key={l} type="button" onClick={() => void setCatLocal(catSel, l, !on)}
                          className={`text-xs font-medium px-2.5 py-1.5 rounded-full border inline-flex items-center gap-1 ${on ? "bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-700" : "border-gray-300 dark:border-gray-700 text-gray-400 dark:text-gray-500 hover:border-indigo-300"}`}>
                          {on && <Check size={11} />}{l} {on && <span className="text-emerald-600/70 dark:text-emerald-400/70">{n}</span>}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-gray-400">Verde = a categoria usa esse local (nº de produtos). Tocar num verde <strong>desvincula</strong> de todos os produtos da categoria; tocar num apagado <strong>vincula</strong> todos.</p>
                </>
              ) : <div className="text-xs text-gray-400">Escolha uma categoria acima pra ver e ajustar os locais dela.</div>}
            </>
          ) : (
            // POR PRODUTO (chips)
            <>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto/fornecedor…"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
              </div>
              <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-[30rem] overflow-y-auto">
                {grupos.map(([grupo, items]) => {
                  const open = grupoAberto === grupo;
                  const comEsp = items.filter(i => i.locais && i.locais.length).length;
                  return (
                    <div key={grupo} className="py-1.5">
                      <button type="button" onClick={() => setGrupoAberto(open ? null : grupo)} className="w-full flex items-center gap-2 py-1.5 text-left">
                        {open ? <ChevronDown size={15} className="text-gray-400 shrink-0" /> : <ChevronRight size={15} className="text-gray-400 shrink-0" />}
                        <span className="flex-1 min-w-0 text-sm font-semibold text-gray-800 dark:text-gray-100 truncate">{grupo}</span>
                        <span className={`text-[11px] shrink-0 ${comEsp === items.length ? "text-emerald-600 dark:text-emerald-400" : "text-gray-400"}`}>{comEsp}/{items.length}</span>
                      </button>
                      {open && (
                        <div className="pl-5 pb-2 space-y-2">
                          {items.map(i => (
                            <div key={i.id} className="flex flex-col gap-1 border-b border-gray-50 dark:border-gray-800/40 pb-2">
                              <div className="flex items-center gap-2">
                                <span className="flex-1 min-w-0 text-[13px] text-gray-800 dark:text-gray-100 truncate">{i.nome}{(insumoAreas(i).length === 0 || !(i.locais && i.locais.length)) && <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">{insumoAreas(i).length === 0 ? "sem área" : "sem espaço"}</span>}</span>
                                <button type="button" onClick={() => void excluir(i)} title="Excluir produto (duplicado/solto)" className="text-gray-300 hover:text-rose-500 p-1 shrink-0"><Trash2 size={13} /></button>
                              </div>
                              <div className="flex flex-wrap gap-1 items-center">
                                <span className="text-[10px] text-gray-400 mr-0.5 shrink-0">Áreas:</span>
                                {areaOpts.map(a => {
                                  const on = insumoAreas(i).includes(a);
                                  return (
                                    <button key={a} type="button" onClick={() => void toggleArea(i, a)}
                                      className={`text-[11px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${on ? "bg-violet-100 text-violet-700 border-violet-300 dark:bg-violet-900/40 dark:text-violet-300 dark:border-violet-700" : "border-gray-300 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-violet-300"}`}>
                                      {on && <Check size={10} />}{a}
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="flex flex-wrap gap-1 items-center">
                                <span className="text-[10px] text-gray-400 mr-0.5 shrink-0">Espaços:</span>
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
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
