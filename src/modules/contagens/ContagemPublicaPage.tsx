// ════════════════════════════════════════════════════════════════════════════
//  /contar/:token — contagem por LINK PÚBLICO (sem login). Wizard:
//  nome → categoria → local → conta item por item → soma → "contar mais?" → obrigado.
//  Lê o catálogo e grava via /api/contagem-publica (usuário de serviço). Finalização
//  é feita por dentro do app (admin).
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { MapPin, Loader2, ClipboardList, Download } from "lucide-react";
import { gerarContagemPublicaPDF } from "./contagemPublicaPDF";

type Item = { id: string; nome: string; unidade: string; unidadeOutroLabel?: string; area: string; locais: string[]; fornecedor?: string };
const SEM = "Sem espaço definido";

export function ContagemPublicaPage() {
  const { token } = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState("");
  const [restauranteNome, setRestauranteNome] = useState("");
  const [itens, setItens] = useState<Item[]>([]);
  const [nome, setNome] = useState<string>(() => { try { return (JSON.parse(localStorage.getItem(`contar:${token}`) || "{}").nome as string) || ""; } catch { return ""; } });
  const [tela, setTela] = useState<"nome" | "cat" | "local" | "contar" | "mais" | "obrigado">("nome");
  const [cat, setCat] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});   // `${id}|${local}` → string
  const [finalizados, setFinalizados] = useState<Set<string>>(() => { try { const f = (JSON.parse(localStorage.getItem(`contar:${token}`) || "{}").finalizados as unknown); return new Set(Array.isArray(f) ? f.map(String) : []); } catch { return new Set(); } });   // `${cat}|${local}` finalizados no botão
  const [enviando, setEnviando] = useState(false);
  const [baixandoPdf, setBaixandoPdf] = useState(false);

  async function baixarPDF() {
    if (baixandoPdf) return;
    setBaixandoPdf(true);
    try {
      const ok = await gerarContagemPublicaPDF({ restauranteNome, nome: nome.trim(), itens, counts });
      if (!ok) alert("Nada contado neste aparelho ainda.");
    } catch { alert("Não consegui gerar o PDF agora. Tente de novo."); }
    finally { setBaixandoPdf(false); }
  }
  const temContagem = Object.values(counts).some(v => v !== "");

  useEffect(() => {
    if (!token) { setErro("Link inválido."); setLoading(false); return; }
    (async () => {
      try {
        const r = await fetch("/api/contagem-publica", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, acao: "catalogo" }) });
        const j = await r.json() as { ok?: boolean; error?: string; restauranteNome?: string; itens?: Item[]; contagem?: Record<string, Record<string, number>> };
        if (!r.ok || !j.ok) { setErro(j.error || "Não foi possível abrir a contagem."); }
        else {
          setItens(j.itens || []); setRestauranteNome(j.restauranteNome || "");
          // Retoma de onde parou: valores já contados (do servidor) + nome/finalizados (deste aparelho).
          const c: Record<string, string> = {};
          for (const [id, pl] of Object.entries(j.contagem || {})) for (const [l, q] of Object.entries(pl || {})) c[`${id}|${l}`] = String(q);
          if (Object.keys(c).length) setCounts(c);   // nome/finalizados já vêm do localStorage (init do state)
        }
      } catch { setErro("Falha de conexão."); }
      finally { setLoading(false); }
    })();
  }, [token]);

  // Guarda nome + locais finalizados neste aparelho (retomar após fechar o navegador).
  useEffect(() => {
    if (!token) return;
    try { localStorage.setItem(`contar:${token}`, JSON.stringify({ nome, finalizados: [...finalizados] })); } catch { /* ignora */ }
  }, [token, nome, finalizados]);

  const categorias = useMemo(() => [...new Set(itens.map(i => i.area || "Sem categoria"))].sort((a, b) => a.localeCompare(b, "pt-BR")), [itens]);
  const locaisDoItem = (i: Item) => (i.locais && i.locais.length ? i.locais : [SEM]);
  const locaisDaCat = (c: string) => [...new Set(itens.filter(i => (i.area || "Sem categoria") === c).flatMap(locaisDoItem))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const itensDo = (c: string, l: string) => itens.filter(i => (i.area || "Sem categoria") === c && locaisDoItem(i).includes(l));
  const key = (id: string, l: string) => `${id}|${l}`;
  const feitoLocal = (c: string, l: string) => { const its = itensDo(c, l); const fe = its.filter(i => counts[key(i.id, l)] != null && counts[key(i.id, l)] !== "").length; return { total: its.length, feitos: fe, done: fe === its.length && its.length > 0 }; };
  // Status de um local: "fin" = finalizado no botão (verde); "aberto" = tem contagem mas não finalizou (amarelo); "" = intocado.
  const localStatus = (c: string, l: string): "fin" | "aberto" | "" => finalizados.has(`${c}|${l}`) ? "fin" : (feitoLocal(c, l).feitos > 0 ? "aberto" : "");
  const catStatus = (c: string): "fin" | "aberto" | "" => { const ls = locaisDaCat(c); if (ls.length > 0 && ls.every(l => finalizados.has(`${c}|${l}`))) return "fin"; return ls.some(l => localStatus(c, l) !== "") ? "aberto" : ""; };

  async function enviarLocal(c: string, l: string) {
    const its = itensDo(c, l);
    const payload = its.map(i => ({ insumoId: i.id, local: l, qty: counts[key(i.id, l)] })).filter(x => x.qty != null && x.qty !== "");
    if (!payload.length) return;
    setEnviando(true);
    try {
      await fetch("/api/contagem-publica", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, acao: "lancar", nome: nome.trim(), itens: payload.map(p => ({ insumoId: p.insumoId, local: p.local, qty: Number(String(p.qty).replace(",", ".")) })) }) });
    } catch { /* o resumo final tenta de novo */ }
    finally { setEnviando(false); }
  }

  // Salva UM item na hora (ao vivo) — pra aparecer na Conferência conforme conta.
  async function lancarUm(insumoId: string, local: string, valueStr: string) {
    const qty = Number(String(valueStr).replace(",", "."));
    if (valueStr.trim() === "" || isNaN(qty)) return;
    try { await fetch("/api/contagem-publica", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, acao: "lancar", nome: nome.trim(), itens: [{ insumoId, local, qty }] }) }); } catch { /* o Concluir reenvia */ }
  }

  const btn = "w-full rounded-xl py-3.5 text-[15px] font-bold transition active:scale-[.98]";
  const btnP = `${btn} bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40`;
  const btnS = `${btn} bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-100`;

  if (loading) return <Tela><div className="flex flex-col items-center gap-3 py-16 text-gray-400"><Loader2 className="animate-spin" size={28} /> Abrindo contagem…</div></Tela>;
  if (erro) return <Tela><div className="text-center py-16"><p className="text-rose-600 font-semibold">{erro}</p><p className="text-sm text-gray-500 mt-2">Peça um link novo ao responsável.</p></div></Tela>;

  // NOME
  if (tela === "nome") return (
    <Tela sub={restauranteNome}>
      <div className="text-[11px] uppercase tracking-wider text-gray-400 font-bold mb-2">Passo 1 de 3</div>
      <h2 className="text-2xl font-bold tracking-tight">Quem está contando?</h2>
      <p className="text-gray-500 text-sm mt-1 mb-5">Só pra registrar quem fez. Sem senha.</p>
      <input autoFocus value={nome} onChange={e => setNome(e.target.value)} placeholder="Seu nome"
        className="w-full px-4 py-3.5 text-base rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900" />
      <button className={`${btnP} mt-4`} disabled={!nome.trim()} onClick={() => setTela("cat")}>Começar →</button>
    </Tela>
  );

  // CATEGORIA
  if (tela === "cat") return (
    <Tela sub={restauranteNome}>
      <div className="text-[11px] uppercase tracking-wider text-gray-400 font-bold mb-2">Olá, {nome.split(" ")[0]} 👋</div>
      <h2 className="text-2xl font-bold tracking-tight mb-1">O que vai contar?</h2>
      <p className="text-gray-500 text-sm mb-5">Escolha a categoria. Dá pra contar várias, uma de cada vez.</p>
      <div className="space-y-2.5">
        {categorias.map(c => { const st = catStatus(c); return (
          <button key={c} onClick={() => { setCat(c); setTela("local"); }} className={`w-full text-left border rounded-2xl p-4 flex items-center gap-3 active:scale-[.99] ${st === "fin" ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-900/15 dark:border-emerald-800" : st === "aberto" ? "border-amber-400 bg-amber-50 dark:bg-amber-900/15 dark:border-amber-800" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800"}`}>
            <span className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300 grid place-items-center shrink-0"><ClipboardList size={20} /></span>
            <span className="flex-1 min-w-0"><span className="block font-bold text-[16px]">{c}</span><span className="block text-xs text-gray-500">{locaisDaCat(c).length} local(is)</span></span>
            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${st === "fin" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" : st === "aberto" ? "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}>{st === "fin" ? "✓ contado" : st === "aberto" ? "em aberto" : "contar"}</span>
          </button>
        ); })}
      </div>
      {Object.values(counts).some(v => v !== "") && <button className={`${btnS} mt-4`} onClick={() => setTela("obrigado")}>Terminei tudo</button>}
    </Tela>
  );

  // LOCAL
  if (tela === "local" && cat) return (
    <Tela sub={cat} onBack={() => setTela("cat")}>
      <h2 className="text-2xl font-bold tracking-tight mb-1">Em quais locais?</h2>
      <p className="text-gray-500 text-sm mb-5">Conte em cada local. O sistema soma automaticamente.</p>
      <div className="space-y-2.5">
        {locaisDaCat(cat).map(l => { const p = feitoLocal(cat, l); const st = localStatus(cat, l); return (
          <button key={l} onClick={() => { setLocal(l); setTela("contar"); }} className={`w-full text-left border rounded-2xl p-4 flex items-center gap-3 active:scale-[.99] ${st === "fin" ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-900/15 dark:border-emerald-800" : st === "aberto" ? "border-amber-400 bg-amber-50 dark:bg-amber-900/15 dark:border-amber-800" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800"}`}>
            <span className="w-11 h-11 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-500 grid place-items-center shrink-0"><MapPin size={19} /></span>
            <span className="flex-1 min-w-0"><span className="block font-bold text-[16px]">{l}</span><span className="block text-xs text-gray-500">{st === "aberto" ? "em aberto — toque p/ finalizar" : `${p.total} produtos`}</span></span>
            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${st === "fin" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" : st === "aberto" ? "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}>{st === "fin" ? "✓" : `${p.feitos}/${p.total}`}</span>
          </button>
        ); })}
      </div>
      <button className={`${btnP} mt-4`} onClick={() => setTela("mais")}>Concluir {cat}</button>
    </Tela>
  );

  // CONTAR — LISTA do estoque (todos os produtos visíveis, salva ao vivo)
  if (tela === "contar" && cat && local) {
    const its = itensDo(cat, local);
    const feitos = its.filter(i => { const v = counts[key(i.id, local)]; return v != null && v !== ""; }).length;
    return (
      <Tela sub={`${cat} · ${local}`} onBack={() => setTela("local")}>
        <div className="text-[11px] uppercase tracking-wider text-gray-400 font-bold mb-1">{local} · {feitos}/{its.length}</div>
        <h2 className="text-xl font-bold tracking-tight mb-1">Conte este estoque</h2>
        <p className="text-gray-500 text-sm mb-4">Salva sozinho a cada item. Produto que fica em outro estoque soma depois.</p>
        <div className="space-y-2 mb-4">
          {its.map(it => {
            const k = key(it.id, local); const v = counts[k] ?? "";
            const outros = locaisDoItem(it).filter(x => x !== local);
            const und = it.unidade === "outro" ? (it.unidadeOutroLabel || "un") : it.unidade;
            const setV = (val: string) => { setCounts(s => ({ ...s, [k]: val })); setFinalizados(s => { const fk = `${cat}|${local}`; if (!s.has(fk)) return s; const n = new Set(s); n.delete(fk); return n; }); };
            const commit = (val: string) => { setV(val); void lancarUm(it.id, local, val); };
            const bump = (d: number) => commit(String(Math.max(0, (parseFloat(v) || 0) + d)));
            const feito = v !== "";
            return (
              <div key={it.id} className={`rounded-2xl border p-3 flex items-center gap-3 bg-white dark:bg-gray-900 ${feito ? "border-emerald-300 dark:border-emerald-800" : "border-gray-200 dark:border-gray-800"}`}>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[15px] truncate">{it.nome}</div>
                  <div className="text-[11px] text-gray-500 mt-0.5 flex gap-2 flex-wrap"><span>{und}</span>{outros.length > 0 && <span className="text-indigo-500">tbm: {outros.join(", ")}</span>}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button onClick={() => bump(-1)} className="w-10 h-10 rounded-xl border border-gray-300 dark:border-gray-700 text-gray-500 text-xl grid place-items-center active:scale-95">−</button>
                  <input type="number" inputMode="decimal" value={v} placeholder="0" onChange={e => setV(e.target.value)} onBlur={e => void lancarUm(it.id, local, e.target.value)}
                    className={`w-14 h-10 text-center text-base font-bold rounded-xl border tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none ${feito ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-900/10 text-emerald-700 dark:text-emerald-300" : "border-gray-300 dark:border-gray-700"}`} />
                  <button onClick={() => bump(1)} className="w-10 h-10 rounded-xl border border-indigo-400 text-indigo-600 text-xl grid place-items-center active:scale-95">+</button>
                </div>
              </div>
            );
          })}
          {its.length === 0 && <div className="text-sm text-gray-400 py-6 text-center">Nenhum produto neste estoque.</div>}
        </div>
        <button className={btnP} disabled={enviando} onClick={() => { void enviarLocal(cat, local); setFinalizados(s => new Set(s).add(`${cat}|${local}`)); setTela("local"); }}>{enviando ? "Salvando…" : `Concluir ${local} ✓`}</button>
      </Tela>
    );
  }

  // MAIS?
  if (tela === "mais" && cat) return (
    <Tela sub={restauranteNome}>
      <div className="text-center py-6">
        <div className="w-20 h-20 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300 grid place-items-center text-4xl mx-auto mb-3">✓</div>
        <h2 className="text-2xl font-bold">{cat} contado!</h2>
        <p className="text-gray-500 text-sm mt-1 mb-5">Quer contar mais alguma categoria?</p>
        <div className="flex gap-2.5">
          <button className={btnS} onClick={() => setTela("obrigado")}>Não, terminei</button>
          <button className={btnP} onClick={() => { setCat(null); setLocal(null); setTela("cat"); }}>Sim, contar mais</button>
        </div>
      </div>
    </Tela>
  );

  // OBRIGADO
  return (
    <Tela sub={restauranteNome}>
      <div className="text-center py-8">
        <div className="w-20 h-20 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-300 grid place-items-center text-4xl mx-auto mb-3">🙏</div>
        <h2 className="text-2xl font-bold">Obrigado, {nome.split(" ")[0] || "você"}!</h2>
        <p className="text-gray-500 text-sm mt-1">Sua contagem foi enviada. Um responsável finaliza por dentro do sistema.</p>
      </div>
      {temContagem && (
        <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-900/15 p-4 text-center">
          <p className="text-[13px] text-indigo-900 dark:text-indigo-200 font-semibold">Salve uma cópia de segurança</p>
          <p className="text-[12px] text-indigo-700/80 dark:text-indigo-300/80 mt-0.5 mb-3">Se a internet falhar, você ainda tem o que contou pra reconferir.</p>
          <button className={btnP} disabled={baixandoPdf} onClick={() => void baixarPDF()}>
            <span className="inline-flex items-center justify-center gap-2">{baixandoPdf ? <Loader2 className="animate-spin" size={18} /> : <Download size={18} />} {baixandoPdf ? "Gerando…" : "Salvar PDF da minha contagem"}</span>
          </button>
        </div>
      )}
    </Tela>
  );
}

function Tela({ children, sub, onBack }: { children: ReactNode; sub?: string; onBack?: () => void }) {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100 flex flex-col items-center">
      <div className="w-full max-w-md px-4 py-5">
        <div className="flex items-center gap-2.5 mb-5">
          {onBack && <button onClick={onBack} className="w-9 h-9 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-500 grid place-items-center">‹</button>}
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">Contagem{sub ? ` · ${sub}` : ""}</div>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
