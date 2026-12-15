// ════════════════════════════════════════════════════════════════════════════
//  PORTAL NOVO (/novo) — casca nova sobre o MESMO banco ao vivo, gated a Master.
//  Superfícies (Administrativo/Operacional/Empregado/Master) + cadastro único
//  (Pessoa/Empresa) + copiloto. Reusa os provedores e as PÁGINAS existentes.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { Search, Moon, CircleDot } from "lucide-react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { useTodasPessoas, usePessoasLoading } from "../../core/pessoas/PessoasContext";
import { ModuleRouter } from "../../core/auth/ProtectedShell";
import type { Cargo } from "../../core/types";
import { SURFACES, SURFACE_LABEL, type Surface, type NavItem } from "./surfaces";
import { FichaPessoa } from "./FichaPessoa";
import { FichaEmpresa } from "./FichaEmpresa";
import { Copiloto } from "./Copiloto";
import { iniciais, corAvatar } from "./util";
import "./portal.css";

const THEME_KEY = "np_theme";

export default function NovoPortal() {
  const { pessoa } = useAuth();
  const { restaurants, activeId, setActiveId } = useRestaurant();
  const pessoas = useTodasPessoas();
  const loadingPessoas = usePessoasLoading();

  const [theme, setTheme] = useState<string>(() => { try { return localStorage.getItem(THEME_KEY) || ""; } catch { return ""; } });
  const [surface, setSurface] = useState<Surface>("adm");
  const [navId, setNavId] = useState<string>("pessoas");
  const [busca, setBusca] = useState("");
  const [selPessoa, setSelPessoa] = useState<string | null>(null);

  const restNome = useMemo(() => Object.fromEntries(restaurants.map((r) => [r.id, r.nome])), [restaurants]);

  const [cargos, setCargos] = useState<Record<string, Cargo>>({});
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "cargos"), (snap) => {
      setCargos(Object.fromEntries(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() } as Cargo])));
    });
    return () => unsub();
  }, []);

  const items = SURFACES[surface];
  const item: NavItem | undefined = items.find((i) => i.id === navId) || items[0];

  function trocarSurface(s: Surface) {
    setSurface(s);
    const first = SURFACES[s][0];
    setNavId(first.id);
  }
  function aplicarTheme(next: string) {
    setTheme(next);
    try { next ? localStorage.setItem(THEME_KEY, next) : localStorage.removeItem(THEME_KEY); } catch { /* */ }
  }

  // grupos do menu (preserva ordem)
  const grupos = useMemo(() => {
    const g: { nome: string; itens: NavItem[] }[] = [];
    for (const it of items) {
      const nome = it.grupo || "";
      let bucket = g.find((x) => x.nome === nome);
      if (!bucket) { bucket = { nome, itens: [] }; g.push(bucket); }
      bucket.itens.push(it);
    }
    return g;
  }, [items]);

  return (
    <div className="np-root np-app" data-np-theme={theme || undefined}>
      {/* TOP */}
      <header className="np-top">
        <div className="np-brand"><span className="np-logo">◆</span> Gestão&nbsp;Central <small>· portal novo</small></div>
        <div className="np-seg">
          {(Object.keys(SURFACE_LABEL) as Surface[]).map((s) => (
            <button key={s} className={surface === s ? "on" : ""} onClick={() => trocarSurface(s)}>{SURFACE_LABEL[s]}</button>
          ))}
        </div>
        <div className="np-spacer" />
        <span className="np-badge-live"><CircleDot size={12} /> Banco ao vivo · teste</span>
        <button className="np-iconbtn" title="Tema" onClick={() => aplicarTheme(theme === "dark" ? "light" : (theme === "light" ? "" : "dark"))}><Moon size={16} /></button>
        <div className="np-me"><span className="np-av">{iniciais(pessoa?.nome)}</span> {(pessoa?.nome || "").split(" ")[0]}</div>
      </header>

      {/* BODY */}
      <div className="np-body" style={{ gridTemplateColumns: "220px 1fr 340px" }}>
        {/* MENU */}
        <aside className="np-col np-side">
          {grupos.map((g) => (
            <div key={g.nome}>
              {g.nome && <h4>{g.nome}</h4>}
              {g.itens.map((it) => {
                const Icon = it.icon;
                return (
                  <button key={it.id} className={`np-navitem ${item?.id === it.id ? "on" : ""}`} onClick={() => setNavId(it.id)}>
                    <Icon size={16} /> {it.label}
                  </button>
                );
              })}
            </div>
          ))}
        </aside>

        {/* CONTEÚDO */}
        <main className="np-col" style={{ overflow: "hidden", display: "flex" }}>
          {item?.kind === "fichaPessoa" ? (
            <PessoasPane
              pessoas={pessoas} loading={loadingPessoas} busca={busca} setBusca={setBusca}
              sel={selPessoa} setSel={setSelPessoa} cargos={cargos} restNome={restNome}
            />
          ) : item?.kind === "fichaEmpresa" ? (
            <EmpresaPane restaurants={restaurants} activeId={activeId} setActiveId={setActiveId} masterPessoa={pessoa} />
          ) : item?.kind === "empHome" ? (
            <div className="np-main" style={{ flex: 1, overflow: "auto" }}>
              <div className="np-empty">
                <div>
                  <div style={{ fontSize: 26, marginBottom: 8 }}>📱</div>
                  <b>{item.label}</b><br />
                  Superfície do empregado (self-service). Entra na Fase 3 — mostra escala, gorjeta, benefícios e o canal Fale com DP.
                </div>
              </div>
            </div>
          ) : (
            <div className="np-modhost">
              <ModuleRouter key={`${item?.moduleId}:${activeId}`} moduleId={item?.moduleId} rid={activeId || undefined} />
            </div>
          )}
        </main>

        {/* COPILOTO */}
        <Copiloto pessoas={pessoas} onAbrirPessoa={(id) => { setSurface("adm"); setNavId("pessoas"); setSelPessoa(id); }} />
      </div>
    </div>
  );
}

// ── Painel Pessoas: busca + lista + ficha ──
function PessoasPane({ pessoas, loading, busca, setBusca, sel, setSel, cargos, restNome }: any) {
  const lista = useMemo(() => {
    const q = (busca as string).trim().toLowerCase();
    return (pessoas as any[])
      .filter((p) => p.nome)
      .filter((p) => !q || (p.nome || "").toLowerCase().includes(q) || (p.cpf || "").replace(/\D/g, "").includes(q.replace(/\D/g, "")))
      .sort((a, b) => (a.ativa === false ? 1 : 0) - (b.ativa === false ? 1 : 0) || (a.nome || "").localeCompare(b.nome || ""))
      .slice(0, 80);
  }, [pessoas, busca]);

  useEffect(() => { if (!sel && lista[0]) setSel(lista[0].id); }, [lista, sel, setSel]);
  const selecionada = (pessoas as any[]).find((p) => p.id === sel) || null;

  return (
    <>
      <div className="np-col" style={{ width: 262, flex: "none", borderRight: "1px solid var(--np-line)", background: "var(--np-surface)", padding: "14px 10px" }}>
        <div className="np-search" style={{ marginBottom: 10 }}>
          <Search size={15} />
          <input placeholder="Buscar por nome ou CPF…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        {loading && lista.length === 0 && <div className="np-val empty" style={{ padding: "12px" }}>Carregando…</div>}
        {lista.map((p: any) => (
          <button key={p.id} className={`np-pcard ${sel === p.id ? "on" : ""}`} onClick={() => setSel(p.id)}>
            <span className="np-pav" style={{ background: corAvatar(p.id) }}>{iniciais(p.nome)}</span>
            <span style={{ minWidth: 0 }}>
              <span className="np-pn" style={{ display: "block" }}>{p.nome}</span>
              <span className="np-pm" style={{ display: "block" }}>{p.ativa === false ? "inativa · " : ""}{(p.restaurantIds || []).length} vínculo(s)</span>
            </span>
          </button>
        ))}
      </div>
      <div className="np-col np-main" style={{ flex: 1 }}>
        {selecionada
          ? <FichaPessoa pessoa={selecionada} cargos={cargos} restNome={restNome} />
          : <div className="np-empty">Selecione uma pessoa.</div>}
      </div>
    </>
  );
}

// ── Painel Empresa: seletor + ficha ──
function EmpresaPane({ restaurants, activeId, setActiveId, masterPessoa }: any) {
  const atual = (restaurants as any[]).find((r) => r.id === activeId) || restaurants[0];
  return (
    <div className="np-col np-main" style={{ flex: 1 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 18 }}>
        {(restaurants as any[]).map((r) => (
          <button key={r.id} className={`np-btn ${atual?.id === r.id ? "brand" : "ghost"}`} style={{ padding: "7px 13px" }} onClick={() => setActiveId(r.id)}>{r.nome}</button>
        ))}
      </div>
      {atual ? <FichaEmpresa rest={atual} masterPessoa={masterPessoa} /> : <div className="np-empty">Nenhuma empresa.</div>}
    </div>
  );
}
