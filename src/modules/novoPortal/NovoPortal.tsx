// ════════════════════════════════════════════════════════════════════════════
//  PORTAL NOVO (/novo) — casca nova sobre o MESMO banco ao vivo, gated a Master.
//  Superfícies (Administrativo/Operacional/Empregado/Master) + cadastro único
//  (Pessoa/Empresa). Reusa os provedores e as PÁGINAS existentes. O copiloto
//  está FORA desta primeira versão (volta quando embarcar IA).
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { Search, Moon, CircleDot, Menu, LogOut, UserPlus, ArrowLeftRight } from "lucide-react";
import { Routes, Route } from "react-router-dom";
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
import { EmpresaSelect } from "./EmpresaSelect";
import { Inicio } from "./Inicio";
import { EmpregadoHome, FaleDpForm } from "./Empregado";
import { OperacionalKiosk } from "./OperacionalKiosk";
import { OperadoresAdmin } from "./OperadoresAdmin";
import ModulosOpAdmin from "./ModulosOpAdmin";
import { ouvirModulosOp } from "./modulosOp";
import { PessoaModal } from "../pessoas/PessoaModal";
import NovaPessoaCpf from "./NovaPessoaCpf";
import { ouvirOperadores } from "../comandas/comandasRepo";
import { LogoMark } from "./Logo";
import type { ComandaOperador } from "../../core/types";
import { iniciais, corAvatar } from "./util";
import { setCascaPref } from "../../core/layout/cascaPref";
import { APP_VERSION_LABEL } from "../../core/version";
import "./portal.css";

const THEME_KEY = "np_theme";
const NAV_KEY = "np_nav";   // lembra superfície + módulo aberto entre refreshes

export default function NovoPortal({ lockSurface }: { lockSurface?: Surface } = {}) {
  const { pessoa, signOut } = useAuth();
  const { restaurants, activeId, setActiveId } = useRestaurant();
  const pessoas = useTodasPessoas();
  const loadingPessoas = usePessoasLoading();
  const [meOpen, setMeOpen] = useState(false);   // menu do usuário (versão + sair)

  const [theme, setTheme] = useState<string>(() => { try { return localStorage.getItem(THEME_KEY) || ""; } catch { return ""; } });
  // Restaura o módulo/superfície do último acesso, pra o refresh cair no mesmo lugar.
  const navSalvo = useMemo<{ surface?: Surface; navId?: string }>(() => {
    try { return JSON.parse(localStorage.getItem(NAV_KEY) || "{}"); } catch { return {}; }
  }, []);
  const surfInicial: Surface = lockSurface ?? (navSalvo.surface && SURFACES[navSalvo.surface] ? navSalvo.surface : "adm");
  const [surface, setSurface] = useState<Surface>(surfInicial);
  const [navId, setNavId] = useState<string>(() => {
    const its = SURFACES[surfInicial] || [];
    return navSalvo.navId && its.some((i) => i.id === navSalvo.navId) ? navSalvo.navId : (its[0]?.id ?? "inicio");
  });
  const [busca, setBusca] = useState("");
  const [selPessoa, setSelPessoa] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);   // gaveta do menu (mobile)
  const [operador, setOperador] = useState<ComandaOperador | null>(null); // kiosk do Operacional: quem está operando
  const [operadores, setOperadores] = useState<ComandaOperador[]>([]);     // operadores liberados do restaurante ativo

  const restNome = useMemo(() => Object.fromEntries(restaurants.map((r) => [r.id, r.nome])), [restaurants]);
  const activeRest = useMemo(() => restaurants.find((r) => r.id === activeId) || restaurants[0] || null, [restaurants, activeId]);
  // Copiloto FORA desta primeira versão (nem home, nem lateral) — volta quando embarcar IA.

  // Grava o módulo aberto a cada troca, pra refresh/reabrir cair no mesmo lugar.
  // A superfície é fixada pelo host (lockSurface) e cada host é uma origem
  // separada (localStorage isolado), então basta lembrar o módulo (navId).
  useEffect(() => {
    try { localStorage.setItem(NAV_KEY, JSON.stringify({ surface, navId })); } catch { /* */ }
  }, [surface, navId]);

  const [cargos, setCargos] = useState<Record<string, Cargo>>({});
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "cargos"), (snap) => {
      setCargos(Object.fromEntries(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() } as Cargo])));
    });
    return () => unsub();
  }, []);

  // Operadores liberados do restaurante ativo (acesso ao kiosk Operacional).
  useEffect(() => {
    if (!activeId) { setOperadores([]); return; }
    const unsub = ouvirOperadores(activeId, setOperadores);
    return () => unsub();
  }, [activeId]);

  // Módulos do Operacional desativados neste restaurante (config por empresa,
  // editável na tela adm "Módulos"). Padrão = nenhum desativado = tudo ligado.
  const [opDesativados, setOpDesativados] = useState<string[]>([]);
  useEffect(() => {
    if (!activeId) { setOpDesativados([]); return; }
    const unsub = ouvirModulosOp(activeId, setOpDesativados);
    return () => unsub();
  }, [activeId]);

  // Quem é EMPREGADO (tem vínculo de trabalho) e em quais empresas — mesma fonte
  // que a ficha (coleção `empregados`). Um listener só, aqui no topo da casca.
  const [empRestsByPessoa, setEmpRestsByPessoa] = useState<Record<string, string[]>>({});
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "empregados"), (snap) => {
      const m: Record<string, string[]> = {};
      snap.docs.forEach((d) => {
        const e = d.data() as { pessoaId?: string; restaurantId?: string };
        if (!e.pessoaId || !e.restaurantId) return;
        (m[e.pessoaId] ||= []).push(e.restaurantId);
      });
      setEmpRestsByPessoa(m);
    }, () => setEmpRestsByPessoa({}));
    return () => unsub();
  }, []);

  // No Operacional, esconde os módulos que o restaurante desativou (config
  // "Módulos" no adm). Nas outras superfícies, lista cheia.
  const items = useMemo(
    () => (surface === "op" ? SURFACES.op.filter((i) => !opDesativados.includes(i.id)) : SURFACES[surface]),
    [surface, opDesativados],
  );
  const item: NavItem | undefined = items.find((i) => i.id === navId) || items[0];
  // kiosk: só a CONTA DE DISPOSITIVO COMPARTILHADO (máquina de uso comum) pede
  // "toque no seu nome + PIN". No login pessoal o sistema já sabe quem é você.
  const ehContaCompartilhada = !!pessoa?.contaCompartilhada;
  const locked = surface === "op" && ehContaCompartilhada && !operador;

  function trocarSurface(s: Surface) {
    setSurface(s);
    const first = SURFACES[s][0];
    setNavId(first.id);
    if (s !== "op") setOperador(null);   // sair do Operacional re-tranca o kiosk
  }
  function abrirNav(id: string) { setNavId(id); setMenuOpen(false); }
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
        <button className="np-iconbtn np-drawerbtn menu" title="Menu" onClick={() => setMenuOpen((v) => !v)}><Menu size={16} /></button>
        <div className="np-brand"><LogoMark size={28} /> <span className="np-brand-nm">planejamento<span className="dot">.</span>app</span> <small>· {lockSurface ? SURFACE_LABEL[lockSurface] : "portal novo"}</small></div>
        {!lockSurface && (
          <div className="np-seg">
            {(Object.keys(SURFACE_LABEL) as Surface[]).map((s) => (
              <button key={s} className={surface === s ? "on" : ""} onClick={() => trocarSurface(s)}>{SURFACE_LABEL[s]}</button>
            ))}
          </div>
        )}
        <div className="np-spacer" />
        <span className="np-badge-live"><CircleDot size={12} /> Banco ao vivo</span>
        <button className="np-iconbtn" title="Tema" onClick={() => aplicarTheme(theme === "dark" ? "light" : (theme === "light" ? "" : "dark"))}><Moon size={16} /></button>
        <div className="np-mewrap">
          <button className="np-me" onClick={() => setMeOpen((v) => !v)} title={pessoa?.nome || ""}>
            <span className="np-av">{iniciais(pessoa?.nome)}</span>
            <span className="np-me-nm">{(pessoa?.nome || "").split(" ")[0]}</span>
          </button>
          {meOpen && (
            <>
              <div className="np-menu-backdrop" onClick={() => setMeOpen(false)} />
              <div className="np-memenu">
                <div className="np-memenu-hd">
                  <span className="np-av">{iniciais(pessoa?.nome)}</span>
                  <span>
                    <b>{pessoa?.nome || "—"}</b>
                    <small>{pessoa?.email || ""}</small>
                  </span>
                </div>
                {pessoa?.isMaster && (
                  <button
                    onClick={() => { setMeOpen(false); setCascaPref("v1"); window.location.reload(); }}
                    style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "9px 12px", background: "none", border: "none", borderTop: "1px solid var(--np-line)", cursor: "pointer", font: "inherit", fontSize: 13, color: "var(--np-text)", textAlign: "left" }}
                    title="Voltar pra casca antiga (admin v1). Dá pra voltar pro portal novo pelo mesmo menu."
                  >
                    <ArrowLeftRight size={15} /> Usar versão antiga (v1)
                  </button>
                )}
                <button className="np-memenu-sair" onClick={() => { setMeOpen(false); void signOut(); }}>
                  <LogOut size={15} /> Sair
                </button>
                <div className="np-memenu-ver">{APP_VERSION_LABEL}</div>
              </div>
            </>
          )}
        </div>
      </header>

      {/* BODY */}
      <div className="np-body np-body--nocop">
        {/* backdrop da gaveta do menu (mobile) */}
        <div className={`np-backdrop ${menuOpen ? "show" : ""}`} onClick={() => setMenuOpen(false)} />
        {/* MENU */}
        <aside className={`np-col np-side ${menuOpen ? "open" : ""}`}>
          {/* empresa ativa — manda em toda a superfície */}
          {restaurants.length > 1 && (
            <div className="np-side-emp">
              <label>Empresa</label>
              <EmpresaSelect restaurants={restaurants} activeId={activeId} setActiveId={setActiveId} />
            </div>
          )}
          {/* switcher de superfície (só mobile) — escondido quando travado por host */}
          {!lockSurface && (
            <div className="np-side-surfaces">
              {(Object.keys(SURFACE_LABEL) as Surface[]).map((s) => (
                <button key={s} className={surface === s ? "on" : ""} onClick={() => trocarSurface(s)}>{SURFACE_LABEL[s]}</button>
              ))}
            </div>
          )}
          {grupos.map((g) => (
            <div key={g.nome}>
              {g.nome && <h4>{g.nome}</h4>}
              {g.itens.map((it) => {
                const Icon = it.icon;
                return (
                  <button key={it.id} className={`np-navitem ${item?.id === it.id ? "on" : ""}`} onClick={() => abrirNav(it.id)}>
                    <Icon size={16} /> {it.label}
                  </button>
                );
              })}
            </div>
          ))}
        </aside>

        {/* CONTEÚDO */}
        <main className="np-col np-content">
          {locked ? (
            <OperacionalKiosk operadores={operadores} restaurantId={activeId} restNome={restNome} onEntrar={setOperador} />
          ) : (
          <>
          {surface === "op" && operador && (
            <div className="np-opbar">
              <span><span className="np-av sm">{iniciais(operador.nome)}</span> Operando: <b>{(operador.nome || "").split(" ")[0]}</b></span>
              <button onClick={() => setOperador(null)}>Trocar operador</button>
            </div>
          )}
          {item?.kind === "home" ? (
            <Inicio nome={pessoa?.nome} />
          ) : item?.kind === "fichaPessoa" ? (
            <PessoasPane
              pessoas={pessoas} loading={loadingPessoas} busca={busca} setBusca={setBusca}
              sel={selPessoa} setSel={setSelPessoa} cargos={cargos} restNome={restNome} activeId={activeId}
              empRestsByPessoa={empRestsByPessoa}
            />
          ) : item?.moduleId === "configuracoes" ? (
            <div className="np-modhost">
              <div className="np-main">
                {activeRest ? <FichaEmpresa rest={activeRest} masterPessoa={pessoa} /> : <div className="np-empty">Selecione uma empresa.</div>}
              </div>
              <ModuloEmbed moduleId="configuracoes" rid={activeId} />
            </div>
          ) : item?.kind === "operadores" ? (
            <div className="np-modhost"><div className="np-main"><OperadoresAdmin restaurantId={activeId} pessoas={pessoas} restNome={restNome} /></div></div>
          ) : item?.kind === "modulosOp" ? (
            <ModulosOpAdmin restaurantId={activeId} restNome={restNome} />
          ) : item?.kind === "empHome" ? (
            pessoa ? (
              item.id === "faleDp"
                ? <FaleDpForm pessoa={pessoa} restaurantId={activeId} restNome={restNome} />
                : <EmpregadoHome pessoa={pessoa} restNome={restNome} />
            ) : <div className="np-empty">Carregando…</div>
          ) : (
            <div className="np-modhost">
              <ModuloEmbed moduleId={item?.moduleId} rid={activeId} />
            </div>
          )}
          </>
          )}
        </main>
      </div>
    </div>
  );
}

// Host de módulo pro /novo. As páginas legadas (Escala, Gorjetas, Benefícios…)
// leem o restaurante do :rid da URL via useParams — e o /novo não tem esse param
// na barra. NÃO dá pra aninhar um <Router> dentro do BrowserRouter da app (React
// Router lança e a tela fica branca). Em vez disso usamos o prop `location` do
// <Routes> pra casar um caminho SINTÉTICO (/novo/r/:rid/:moduleId) sem mexer na
// URL real nem aninhar Router — assim useParams().rid devolve a empresa ativa.
// O NovoPortal está sob a rota "/novo/*", então o path aqui é relativo a /novo.
function ModuloEmbed({ moduleId, rid }: { moduleId?: string; rid?: string | null }) {
  if (!rid) return <ModuleRouter moduleId={moduleId} rid={undefined} />;
  return (
    <Routes location={`/novo/r/${rid}/${moduleId || ""}`}>
      <Route path="r/:rid/:moduleId" element={<ModuleRouter />} />
      <Route path="*" element={<ModuleRouter moduleId={moduleId} rid={rid} />} />
    </Routes>
  );
}

// ── Painel Pessoas: escopo por empresa + busca + lista + ficha ──
function PessoasPane({ pessoas, loading, busca, setBusca, sel, setSel, cargos, restNome, activeId, empRestsByPessoa }: any) {
  const [escopo, setEscopo] = useState<"empresa" | "todas">("empresa");
  const [tipo, setTipo] = useState<"todos" | "emp" | "outros">("todos");
  const [mostrarInativos, setMostrarInativos] = useState(false);
  const [criando, setCriando] = useState(false);     // passo 1: CPF-first
  const [criarCpf, setCriarCpf] = useState<string | null>(null);   // CPF novo → PessoaModal(null)
  const [abrirId, setAbrirId] = useState<string | null>(null);     // existente → PessoaModal(pessoa)

  // é empregado (tem vínculo de trabalho) no escopo corrente?
  const ehEmpregado = (p: any) => {
    const rids: string[] = empRestsByPessoa?.[p.id] || [];
    return escopo === "empresa" && activeId ? rids.includes(activeId) : rids.length > 0;
  };

  const lista = useMemo(() => {
    const q = (busca as string).trim().toLowerCase();
    const qd = q.replace(/\D/g, "");
    return (pessoas as any[])
      .filter((p) => p.nome)
      .filter((p) => escopo === "todas" || !activeId || (p.restaurantIds || []).includes(activeId))
      .filter((p) => mostrarInativos || p.ativa !== false)   // regra: só ativos, salvo toggle
      .filter((p) => tipo === "todos" || (tipo === "emp" ? ehEmpregado(p) : !ehEmpregado(p)))
      .filter((p) => !q || (p.nome || "").toLowerCase().includes(q) || (qd && (p.cpf || "").replace(/\D/g, "").includes(qd)))
      .sort((a, b) => (a.ativa === false ? 1 : 0) - (b.ativa === false ? 1 : 0) || (a.nome || "").localeCompare(b.nome || ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pessoas, busca, escopo, activeId, tipo, mostrarInativos, empRestsByPessoa]);

  // mantém uma seleção válida dentro da lista corrente
  useEffect(() => {
    if (lista.length === 0) return;
    if (!sel || !lista.some((p: any) => p.id === sel)) setSel(lista[0].id);
  }, [lista, sel, setSel]);
  const selecionada = (pessoas as any[]).find((p) => p.id === sel) || null;

  return (
    <>
      <div className="np-col np-pplist" style={{ width: 268, flex: "none", borderRight: "1px solid var(--np-line)", background: "var(--np-surface)", padding: "14px 10px" }}>
        {activeId && (
          <button
            className="np-btn brand"
            style={{ width: "100%", justifyContent: "center", padding: "9px 12px", marginBottom: 10 }}
            onClick={() => setCriando(true)}
          >
            <UserPlus size={15} /> Nova pessoa
          </button>
        )}
        <div className="np-scope">
          <button className={escopo === "empresa" ? "on" : ""} onClick={() => setEscopo("empresa")}>Desta empresa</button>
          <button className={escopo === "todas" ? "on" : ""} onClick={() => setEscopo("todas")}>Todas</button>
        </div>
        <div className="np-search" style={{ marginBottom: 10 }}>
          <Search size={15} />
          <input placeholder="Buscar por nome ou CPF…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <div className="np-filtros">
          <button className={tipo === "todos" ? "on" : ""} onClick={() => setTipo("todos")}>Todos</button>
          <button className={tipo === "emp" ? "on" : ""} onClick={() => setTipo("emp")}>Empregados</button>
          <button className={tipo === "outros" ? "on" : ""} onClick={() => setTipo("outros")}>Outros vínculos</button>
        </div>
        <label className="np-inativos">
          <input type="checkbox" checked={mostrarInativos} onChange={(e) => setMostrarInativos(e.target.checked)} />
          Mostrar inativos
        </label>
        <div className="np-ppcount">{loading && lista.length === 0 ? "Carregando…" : `${lista.length} pessoa${lista.length === 1 ? "" : "s"}`}</div>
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
          ? <FichaPessoa pessoa={selecionada} cargos={cargos} restNome={restNome} restaurantId={activeId} />
          : <div className="np-empty">Nenhuma pessoa nesta empresa. Tente “Todas”.</div>}
      </div>

      {/* Passo 1 — começa pelo CPF (novo cadastro vs vínculo de já existente) */}
      {criando && activeId && (
        <NovaPessoaCpf
          restaurantId={activeId}
          restNome={restNome}
          onClose={() => setCriando(false)}
          onCriarNova={(cpf) => { setCriando(false); setCriarCpf(cpf); }}
          onAbrirExistente={(id) => { setCriando(false); setSel(id); setAbrirId(id); }}
        />
      )}

      {/* Passo 2a — cadastro novo com CPF pré-preenchido */}
      {criarCpf !== null && activeId && (
        <PessoaModal
          pessoa={null}
          restaurantId={activeId}
          initialCpf={criarCpf}
          skin="np"
          onClose={() => setCriarCpf(null)}
        />
      )}

      {/* Passo 2b — gerenciar pessoa já existente (recém-vinculada ou não) */}
      {abrirId && activeId && (() => {
        const p = (pessoas as any[]).find((x) => x.id === abrirId);
        return p ? (
          <PessoaModal pessoa={p} restaurantId={activeId} skin="np" onClose={() => setAbrirId(null)} />
        ) : null;
      })()}
    </>
  );
}
