import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import {
  FolderOpen, Folder, FileText, Upload, Sparkles, ChevronRight, Check, X,
  Link2, Settings, ShieldCheck, Trash2, History, LayoutGrid, AlertTriangle,
  CalendarClock, Copy, RotateCcw, Loader2, ExternalLink, Home, FolderPlus, Map as MapIcon, Search,
} from "lucide-react";
import { doc, updateDoc, collection, getDocs } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { useCanAcao } from "../../core/auth/useCanAcao";
import { PageContainer } from "../../core/ui/PageContainer";
import { centralUpload, parseDriveFolderId } from "../../core/google/driveCentral";
import {
  arquivosConfigured, arqList, arqEnsureFolder, arqRename, arqTrash, arqUntrash,
  arqMove, arqNode, arqSearch,
  type DriveNode, type DriveHit,
} from "../../core/google/driveArquivos";
import {
  AREAS_MODELO, areaDaPasta, nomeAreaEmpresa, normNome, baseAreaNorm,
  sugerirDestino, nomePadronizado, type Sugestao,
} from "./model";
import { ensureCaminho } from "./caminhos";
import { listSubfolders } from "../../core/google/driveShared";
import {
  ouvirAuditoria, registrar, ouvirConfig, salvarConfig,
  ouvirPermissoes, salvarPermissoes,
  type ArqAuditoria, type ArqPermissoes,
} from "./repository";
import { useTodasPessoas, usePessoasPorId } from "../../core/pessoas/PessoasContext";

const DOMINIO_INTERNO = "@quibebe.com.br";

const fmtBytes = (n?: number) => {
  if (!n || n <= 0) return "";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
};
const fmtData = (iso?: string) => iso ? new Date(iso).toLocaleDateString("pt-BR") : "";
const ehExterno = (email?: string) => !!email && !email.toLowerCase().endsWith(DOMINIO_INTERNO);

// Accent por empresa (mesmas cores do mockup). Fallback = teal.
const ACCENTS: { re: RegExp; cor: string }[] = [
  { re: /paraty/, cor: "#1E6091" },
  { re: /peixaria/, cor: "#0e7490" },
  { re: /sororoca/, cor: "#0f766e" },
  { re: /lobo[zs]/, cor: "#B45309" },
  { re: /quibebe/, cor: "#3b5ba5" },
  { re: /s[aã]o paulo|\bsp\b/, cor: "#4d7c0f" },
  { re: /puba|bel[eé]m/, cor: "#15803d" },
];
function accentDaEmpresa(nome: string): string {
  const n = (nome || "").toLowerCase();
  for (const a of ACCENTS) if (a.re.test(n)) return a.cor;
  return "#0f766e";
}
// hex (#rrggbb) → rgba com alpha, pra tints do accent.
function hexA(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const BTN = "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50";
const BTN_PRI = `${BTN} bg-violet-600 text-white hover:bg-violet-700`;
const BTN_SEC = `${BTN} border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800`;
const CARD = "rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900";

type Cripto = { id: string; name: string };
type ScanResult = {
  aOrganizar: DriveNode[];               // arquivos soltos (raiz + direto em área)
  duplicados: DriveNode[][];             // grupos por md5
  foraPadrao: { tipo: "area-faltando" | "area-nome" | "sub-extra"; nome: string; sugestao?: string }[];
  externos: DriveNode[];                 // itens de dono externo (gmail)
  vencimentos: DriveNode[];              // fundação (vazio por ora)
};

export function ArquivosPage() {
  const { rid: ridParam } = useParams<{ rid: string }>();
  const { activeRestaurant, activeId } = useRestaurant();
  const rid = ridParam || activeId || "";
  const { pessoa } = useAuth();
  const { can } = useCanAcao(rid);
  const podeConfig = can("arquivos", "configurar");
  const podeEditar = can("arquivos", "editar") || podeConfig;

  const empresa = activeRestaurant;
  const rootId = empresa?.driveRootFolderId || "";
  const empresaNome = empresa?.nome || "";
  const accent = accentDaEmpresa(empresaNome);
  const accentWeak = hexA(accent, 0.12);

  const [central, setCentral] = useState<boolean | null>(null);
  const [tab, setTab] = useState<"mapa" | "config">("mapa");
  const [overlay, setOverlay] = useState<null | "organizar" | "vencimentos" | "padrao">(null);

  useEffect(() => { arquivosConfigured().then(setCentral); }, []);

  // ── Permissões: pastas restritas (gate de confidencial) ────────────────────
  // Uma pasta marcada como restrita some do Mapa pra quem não está liberado.
  // Master sempre vê. Casa por nome normalizado, ignorando o sufixo "| Empresa".
  const [perm, setPerm] = useState<ArqPermissoes | null>(null);
  useEffect(() => ouvirPermissoes(rid, setPerm), [rid]);
  const podeVerPasta = useCallback((nome: string) => {
    if (pessoa?.isMaster) return true;
    const restr = perm?.restritas || {};
    const base = baseAreaNorm(nome);
    const chave = Object.keys(restr).find((k) => normNome(k) === base);
    if (!chave) return true;                       // pasta não restrita → todos veem
    return (restr[chave] || []).includes(pessoa?.id || "");
  }, [perm, pessoa]);

  // ── Navegação do mapa ──────────────────────────────────────────────────────
  const [pilha, setPilha] = useState<Cripto[]>([]);   // breadcrumb (sem a raiz)
  const [nodes, setNodes] = useState<DriveNode[]>([]);
  const [areaSubs, setAreaSubs] = useState<Record<string, DriveNode[]>>({}); // folderId da área → subpastas
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");
  const pastaAtual = pilha.length ? pilha[pilha.length - 1].id : rootId;

  const carregar = useCallback(async (folderId: string, ehRaiz: boolean) => {
    if (!folderId) { setNodes([]); return; }
    setCarregando(true); setErro("");
    try {
      const lista = await arqList(folderId);
      setNodes(lista);
      // No topo: busca as subpastas de cada área pra montar os cards.
      if (ehRaiz) {
        const subs: Record<string, DriveNode[]> = {};
        await Promise.all(lista.filter((n) => n.isFolder).map(async (a) => {
          try { subs[a.id] = (await arqList(a.id)); } catch { subs[a.id] = []; }
        }));
        setAreaSubs(subs);
      }
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao listar."); setNodes([]); }
    finally { setCarregando(false); }
  }, []);

  // Reseta ao trocar de empresa.
  useEffect(() => { setPilha([]); }, [rootId]);
  useEffect(() => { if (tab === "mapa") carregar(pastaAtual, pilha.length === 0); }, [tab, pastaAtual, pilha.length, carregar]);

  const abrirPasta = (n: DriveNode) => { if (n.isFolder) setPilha((p) => [...p, { id: n.id, name: n.name }]); };
  const irPara = (idx: number) => setPilha((p) => p.slice(0, idx));   // breadcrumb

  // ── Scan leve (2 níveis) pros badges ────────────────────────────────────────
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const scanToken = useRef(0);

  const analisar = useCallback(async () => {
    if (!rootId) return;
    const tk = ++scanToken.current;
    setScanning(true);
    try {
      const raiz = await arqList(rootId);
      const areasReais = raiz.filter((n) => n.isFolder);
      const aOrganizar: DriveNode[] = raiz.filter((n) => !n.isFolder);
      const externos: DriveNode[] = raiz.filter((n) => ehExterno(n.ownerEmail));
      const porMd5 = new Map<string, DriveNode[]>();
      const foraPadrao: ScanResult["foraPadrao"] = [];

      // Áreas do modelo que não aparecem
      for (const a of AREAS_MODELO) {
        const existe = areasReais.some((r) => areaDaPasta(r.name)?.chave === a.chave);
        if (!existe) foraPadrao.push({ tipo: "area-faltando", nome: nomeAreaEmpresa(a, empresaNome) });
      }
      // Áreas reais: nome fora do padrão + desce 1 nível
      for (const area of areasReais) {
        const modelo = areaDaPasta(area.name);
        if (modelo) {
          const esperado = nomeAreaEmpresa(modelo, empresaNome);
          if (area.name !== esperado && !modelo.semSufixo) {
            foraPadrao.push({ tipo: "area-nome", nome: area.name, sugestao: esperado });
          }
        }
        let filhos: DriveNode[] = [];
        try { filhos = await arqList(area.id); } catch { /* segue */ }
        if (tk !== scanToken.current) return;        // empresa trocou — aborta
        for (const f of filhos) {
          if (ehExterno(f.ownerEmail)) externos.push(f);
          if (!f.isFolder) {
            aOrganizar.push(f);                        // arquivo solto direto na área
            if (f.md5) { const g = porMd5.get(f.md5) || []; g.push(f); porMd5.set(f.md5, g); }
          } else if (modelo && modelo.subpastas.length) {
            const casa = modelo.subpastas.some((s) => normNome(s) === normNome(f.name));
            if (!casa && modelo.chave !== "contabil") {
              foraPadrao.push({ tipo: "sub-extra", nome: `${area.name} › ${f.name}` });
            }
          }
        }
      }
      if (tk !== scanToken.current) return;
      const duplicados = [...porMd5.values()].filter((g) => g.length > 1);
      setScan({ aOrganizar, duplicados, foraPadrao, externos, vencimentos: [] });
    } catch (e) {
      console.error("[arquivos] scan", e);
    } finally {
      if (tk === scanToken.current) setScanning(false);
    }
  }, [rootId, empresaNome]);

  useEffect(() => { setScan(null); if (rootId && central) analisar(); }, [rootId, central, analisar]);

  const nPadrao = (scan?.foraPadrao.length || 0) + (scan?.duplicados.length || 0) + (scan?.externos.length || 0);

  // ── Upload com sugestão da IA ────────────────────────────────────────────────
  const fileRef = useRef<HTMLInputElement>(null);
  const [arqSel, setArqSel] = useState<File | null>(null);
  const [sug, setSug] = useState<(Sugestao & { nome: string }) | null>(null);
  const [areaEscolhida, setAreaEscolhida] = useState("");
  const [subEscolhida, setSubEscolhida] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState("");

  const onFile = (f: File | null) => {
    setArqSel(f); setMsg("");
    if (!f) { setSug(null); return; }
    const s = sugerirDestino(f.name);
    setSug({ ...s, nome: nomePadronizado(f.name) });
    setAreaEscolhida(s.area); setSubEscolhida(s.sub);
  };

  // Resolve a pasta destino (cria área/subpasta se preciso) e devolve o id.
  const resolverDestino = async (areaNome: string, subNome: string): Promise<string> => {
    const raiz = await arqList(rootId);
    const modelo = AREAS_MODELO.find((a) => normNome(a.nome) === normNome(areaNome));
    const alvoArea = raiz.find((n) => n.isFolder && areaDaPasta(n.name)?.chave === modelo?.chave)
      || raiz.find((n) => n.isFolder && normNome(n.name) === normNome(areaNome));
    const areaId = alvoArea?.id
      || await arqEnsureFolder(rootId, modelo ? nomeAreaEmpresa(modelo, empresaNome) : areaNome);
    if (!subNome) return areaId;
    return arqEnsureFolder(areaId, subNome);
  };

  const confirmarEnvio = async () => {
    if (!arqSel || !rootId) return;
    setEnviando(true); setMsg("");
    try {
      const destinoId = await resolverDestino(areaEscolhida, subEscolhida);
      const r = await centralUpload(destinoId, arqSel);
      // Nome padronizado: renomeia depois (o id não muda) se diferir do original.
      if (sug?.nome && sug.nome !== r.name) {
        try { await arqRename(r.id, sug.nome); r.name = sug.nome; } catch { /* mantém nome original */ }
      }
      await registrar({
        restaurantId: rid, acao: "upload", itemId: r.id, itemNome: r.name,
        para: `${areaEscolhida}${subEscolhida ? " › " + subEscolhida : ""}`,
        porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?",
      });
      setMsg(`✓ "${r.name}" salvo em ${areaEscolhida}${subEscolhida ? " › " + subEscolhida : ""}.`);
      setArqSel(null); setSug(null); if (fileRef.current) fileRef.current.value = "";
      carregar(pastaAtual, pilha.length === 0); analisar();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Falha ao enviar.");
    } finally { setEnviando(false); }
  };

  // ── Ações na PASTA ATUAL (pedido da equipe: subir/criar onde eu estou navegando) ─
  // Resolve a limitação de só escolher 1 subpasta: navega até a pasta exata (ex.:
  // Folha de Pagamento › 2026 › 11 – Novembro › Pagamento) e sobe/cria ali direto.
  const aquiRef = useRef<HTMLInputElement>(null);
  const [aquiBusy, setAquiBusy] = useState(false);
  const caminhoAtual = [empresaNome, ...pilha.map((p) => p.name)].join(" › ");

  const enviarNaPastaAtual = async (f: File | null) => {
    if (!f || !pastaAtual) return;
    setAquiBusy(true); setMsg("");
    try {
      // Destino escolhido na mão → mantém o nome do arquivo como está (sem padronizar).
      const r = await centralUpload(pastaAtual, f);
      await registrar({ restaurantId: rid, acao: "upload", itemId: r.id, itemNome: r.name, para: caminhoAtual, porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?" });
      setMsg(`✓ "${r.name}" salvo em ${caminhoAtual}.`);
      carregar(pastaAtual, pilha.length === 0); analisar();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Falha ao enviar."); }
    finally { setAquiBusy(false); if (aquiRef.current) aquiRef.current.value = ""; }
  };

  const criarPastaAqui = async () => {
    if (!pastaAtual) return;
    const ondeNome = pilha.length ? pilha[pilha.length - 1].name : empresaNome;
    const nome = prompt(`Nova pasta dentro de "${ondeNome}":`)?.trim();
    if (!nome) return;
    setAquiBusy(true); setMsg("");
    try {
      await arqEnsureFolder(pastaAtual, nome);
      await registrar({ restaurantId: rid, acao: "criarPasta", itemNome: nome, para: caminhoAtual, porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?" });
      setMsg(`✓ Pasta "${nome}" criada em ${caminhoAtual}.`);
      carregar(pastaAtual, pilha.length === 0); analisar();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Falha ao criar pasta."); }
    finally { setAquiBusy(false); }
  };

  // ── Busca de documentos (escopada à árvore da empresa) ───────────────────────
  const [busca, setBusca] = useState("");
  const [hits, setHits] = useState<DriveHit[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const buscaTk = useRef(0);
  useEffect(() => {
    const term = busca.trim();
    if (term.length < 2 || !rootId) { setHits(null); setBuscando(false); return; }
    const tk = ++buscaTk.current;
    setBuscando(true);
    const h = setTimeout(async () => {
      try {
        const r = await arqSearch(rootId, term);
        if (tk === buscaTk.current) setHits(r.filter((x) => podeVerPasta((x.path.split(" › ")[0]) || x.name)));
      } catch { if (tk === buscaTk.current) setHits([]); }
      finally { if (tk === buscaTk.current) setBuscando(false); }
    }, 450);
    return () => clearTimeout(h);
  }, [busca, rootId, podeVerPasta]);

  // ── Sem conta central / sem vínculo ──────────────────────────────────────────
  if (central === false) {
    return <PageContainer><Aviso icon={<Link2 />} titulo="Conta central do Drive não configurada"
      texto="Faltam as variáveis da conta central na Vercel (GOOGLE_OAUTH_CLIENT_ID / SECRET / GOOGLE_DRIVE_REFRESH_TOKEN). O módulo Arquivos usa a mesma conta do Recebimento e da Admissão." /></PageContainer>;
  }

  return (
    <PageContainer>
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-lg grid place-items-center" style={{ backgroundColor: accentWeak, color: accent }}><FolderOpen size={18} /></div>
          <div>
            <h1 className="text-lg font-bold leading-tight">Arquivos</h1>
            <p className="text-xs text-gray-500">{empresaNome || "—"}</p>
          </div>
        </div>
        <div className="flex-1" />
        {/* Badges do monitor documental */}
        <div className="flex items-center gap-2">
          <Badge icon={<LayoutGrid size={14} />} label="A organizar" n={scan?.aOrganizar.length} loading={scanning} onClick={() => setOverlay("organizar")} tone="amber" />
          <Badge icon={<CalendarClock size={14} />} label="Vencimentos" n={scan?.vencimentos.length} loading={scanning} onClick={() => setOverlay("vencimentos")} tone="rose" />
          <Badge icon={<AlertTriangle size={14} />} label="Duplicados & padrão" n={nPadrao} loading={scanning} onClick={() => setOverlay("padrao")} tone="violet" />
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-gray-200 dark:border-gray-800 mb-4">
        <TabBtn active={tab === "mapa"} onClick={() => setTab("mapa")} icon={<MapIcon size={15} />} accent={accent}>Mapa</TabBtn>
        <TabBtn active={tab === "config"} onClick={() => setTab("config")} icon={<Settings size={15} />} accent={accent}>Config</TabBtn>
      </div>

      {!rootId ? (
        <Aviso icon={<Link2 />} titulo="Esta empresa ainda não tem pasta raiz vinculada"
          texto="Vincule a pasta do Drive desta empresa em Config › Vínculos & conexão pra navegar e organizar os arquivos aqui." />
      ) : tab === "mapa" ? (
        <div className="space-y-4">
          {/* Busca de documentos (em toda a árvore da empresa) */}
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar documento ou pasta nesta empresa…"
              className="w-full pl-9 pr-9 py-2 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-sm focus:outline-none focus:border-gray-400 dark:focus:border-gray-600"
            />
            {busca && <button onClick={() => setBusca("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"><X size={15} /></button>}
          </div>

          {/* Barra de salvar com IA */}
          {podeEditar && (
            <div className={`${CARD} p-3`}>
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles size={16} className="shrink-0" style={{ color: accent }} />
                <span className="text-sm font-semibold">O que você quer salvar?</span>
                <input ref={fileRef} type="file" className="hidden" onChange={(e) => onFile(e.target.files?.[0] || null)} />
                <button className={BTN_SEC} onClick={() => fileRef.current?.click()}><Upload size={15} />Escolher arquivo</button>
                {arqSel && <span className="text-sm text-gray-500 truncate max-w-[220px]">{arqSel.name}</span>}
              </div>
              {sug && arqSel && (
                <div className="mt-3 rounded-lg border p-3 space-y-3" style={{ backgroundColor: accentWeak, borderColor: hexA(accent, 0.3) }}>
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide" style={{ color: accent }}>
                    <Sparkles size={13} /> Sugestão {sug.confianca === "alta" ? "(alta confiança)" : sug.confianca === "media" ? "(confirme a subpasta)" : "(confirme — não tenho certeza)"}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Campo label="Área">
                      <select className={SEL} value={areaEscolhida} onChange={(e) => { setAreaEscolhida(e.target.value); setSubEscolhida(""); }}>
                        {AREAS_MODELO.map((a) => <option key={a.chave} value={a.nome}>{a.nome}</option>)}
                      </select>
                    </Campo>
                    <Campo label="Subpasta">
                      <select className={SEL} value={subEscolhida} onChange={(e) => setSubEscolhida(e.target.value)}>
                        <option value="">(raiz da área)</option>
                        {(AREAS_MODELO.find((a) => a.nome === areaEscolhida)?.subpastas || []).map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </Campo>
                    <Campo label="Nome padronizado">
                      <input className={SEL} value={sug.nome} onChange={(e) => setSug({ ...sug, nome: e.target.value })} />
                    </Campo>
                  </div>
                  <div className="flex items-center gap-2">
                    <button className={`${BTN} text-white`} style={{ backgroundColor: accent }} disabled={enviando} onClick={confirmarEnvio}>
                      {enviando ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                      Salvar aqui
                    </button>
                    <button className={BTN_SEC} disabled={enviando} onClick={() => onFile(null)}><X size={15} />Cancelar</button>
                  </div>
                </div>
              )}
              {msg && <p className={`mt-2 text-sm ${msg.startsWith("✓") ? "text-emerald-600" : "text-rose-600"}`}>{msg}</p>}
            </div>
          )}

          {hits !== null ? (
            /* RESULTADOS DA BUSCA (no lugar do mapa) */
            <div className="space-y-2">
              {buscando ? (
                <div className={`${CARD} p-6 text-center text-gray-400 text-sm`}><Loader2 className="inline animate-spin" size={16} /> Buscando…</div>
              ) : hits.length === 0 ? (
                <div className={`${CARD} p-6 text-center text-gray-400 text-sm`}>Nada encontrado pra "{busca.trim()}".</div>
              ) : (
                <>
                  <div className="text-xs text-gray-500">{hits.length} resultado(s) pra "<b>{busca.trim()}</b>"</div>
                  <div className={CARD}>
                    <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                      {hits.map((h) => (
                        <li key={h.id} className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800/50">
                          {h.isFolder ? (
                            <button className="flex items-center gap-3 flex-1 text-left min-w-0" onClick={() => { setBusca(""); setPilha([{ id: h.id, name: h.name }]); }}>
                              <Folder size={18} className="shrink-0" style={{ color: accent }} />
                              <span className="min-w-0"><span className="font-medium truncate block">{h.name}</span><span className="text-[11px] text-gray-400 truncate block">{empresaNome}{h.path ? " › " + h.path : ""}</span></span>
                            </button>
                          ) : (
                            <a className="flex items-center gap-3 flex-1 text-left min-w-0" href={h.webViewLink} target="_blank" rel="noreferrer">
                              <FileText size={18} className="text-gray-400 shrink-0" />
                              <span className="min-w-0"><span className="truncate block">{h.name}</span><span className="text-[11px] text-gray-400 truncate block">{empresaNome}{h.path ? " › " + h.path : ""}</span></span>
                              <ExternalLink size={13} className="text-gray-300 shrink-0" />
                            </a>
                          )}
                          {ehExterno(h.ownerEmail) && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 shrink-0">externo</span>}
                          <span className="text-xs text-gray-400 shrink-0 hidden sm:inline">{fmtBytes(h.size)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>
          ) : (<>
          {/* Nesta pasta: enviar/criar onde estou (pedido da equipe) */}
          {podeEditar && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-500">Nesta pasta (<b>{pilha.length ? pilha[pilha.length - 1].name : empresaNome}</b>):</span>
              <input ref={aquiRef} type="file" className="hidden" onChange={(e) => enviarNaPastaAtual(e.target.files?.[0] || null)} />
              <button className={BTN_SEC} disabled={aquiBusy} onClick={() => aquiRef.current?.click()}>{aquiBusy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}Enviar arquivo aqui</button>
              <button className={BTN_SEC} disabled={aquiBusy} onClick={criarPastaAqui}><FolderPlus size={15} />Nova pasta</button>
            </div>
          )}

          {/* Breadcrumb */}
          <div className="flex items-center gap-1 text-sm flex-wrap">
            <button className="inline-flex items-center gap-1 font-semibold" style={{ color: pilha.length ? accent : undefined }} onClick={() => setPilha([])}><Home size={14} />{empresaNome}</button>
            {pilha.map((p, i) => (
              <span key={p.id} className="inline-flex items-center gap-1">
                <ChevronRight size={14} className="text-gray-400" />
                {i === pilha.length - 1
                  ? <b className="truncate max-w-[200px]">{p.name}</b>
                  : <button className="font-semibold" style={{ color: accent }} onClick={() => irPara(i + 1)}>{p.name}</button>}
              </span>
            ))}
          </div>

          {carregando ? (
            <div className={`${CARD} p-8 text-center text-gray-400`}><Loader2 className="inline animate-spin" size={18} /> Carregando…</div>
          ) : erro ? (
            <div className={`${CARD} p-6 text-center text-rose-600 text-sm`}>{erro}</div>
          ) : pilha.length === 0 ? (
            /* TOPO: grade de cards por área (igual ao mockup) */
            nodes.filter((n) => n.isFolder && podeVerPasta(n.name)).length === 0 ? (
              <div className={`${CARD} p-8 text-center text-gray-400 text-sm`}>Nenhuma área ainda. Use <b>Config › Modelo</b> → "Aplicar modelo" pra criar a estrutura-padrão.</div>
            ) : (
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Áreas <span className="font-medium normal-case text-gray-400">· toque numa subpasta pra abrir</span></h2>
                <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))" }}>
                  {nodes.filter((n) => n.isFolder && podeVerPasta(n.name)).map((area) => {
                    const filhos = areaSubs[area.id] || [];
                    const subs = filhos.filter((s) => s.isFolder && podeVerPasta(s.name));
                    const arqs = filhos.filter((s) => !s.isFolder);
                    return (
                      <div key={area.id} className={`${CARD} p-4`}>
                        <div className="flex items-center gap-2 mb-3">
                          <div className="w-7 h-7 rounded-lg grid place-items-center shrink-0" style={{ backgroundColor: accentWeak, color: accent }}><Folder size={15} /></div>
                          <button className="font-semibold text-sm text-left truncate flex-1 hover:underline" onClick={() => abrirPasta(area)}>{area.name}</button>
                          <span className="text-[11px] text-gray-400 tabular-nums">{filhos.length}</span>
                        </div>
                        <div className="space-y-0.5 max-h-72 overflow-auto">
                          {subs.map((s) => (
                            <button key={s.id} onClick={() => abrirPasta(s)} className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[13px] text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 text-left">
                              <Folder size={14} className="text-gray-400 shrink-0" />
                              <span className="flex-1 truncate">{s.name}</span>
                              {ehExterno(s.ownerEmail) && <span className="text-[9px] px-1 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">ext</span>}
                            </button>
                          ))}
                          {arqs.map((f) => (
                            <a key={f.id} href={f.webViewLink} target="_blank" rel="noreferrer" className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[13px] text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800">
                              <FileText size={14} className="text-gray-300 shrink-0" /><span className="flex-1 truncate">{f.name}</span>
                            </a>
                          ))}
                          {!filhos.length && <p className="text-xs text-gray-400 px-2 py-1">vazia</p>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          ) : nodes.filter((n) => podeVerPasta(n.name)).length === 0 ? (
            <div className={`${CARD} p-8 text-center text-gray-400 text-sm`}>Pasta vazia.</div>
          ) : (
            /* DENTRO de uma pasta: lista */
            <div className={CARD}>
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {nodes.filter((n) => podeVerPasta(n.name)).map((n) => (
                  <li key={n.id} className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800/50">
                    {n.isFolder
                      ? <button className="flex items-center gap-3 flex-1 text-left min-w-0" onClick={() => abrirPasta(n)}>
                          <Folder size={18} className="shrink-0" style={{ color: accent }} />
                          <span className="font-medium truncate">{n.name}</span>
                        </button>
                      : <a className="flex items-center gap-3 flex-1 text-left min-w-0" href={n.webViewLink} target="_blank" rel="noreferrer">
                          <FileText size={18} className="text-gray-400 shrink-0" />
                          <span className="truncate">{n.name}</span>
                          <ExternalLink size={13} className="text-gray-300 shrink-0" />
                        </a>}
                    {ehExterno(n.ownerEmail) && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 shrink-0">externo</span>}
                    <span className="text-xs text-gray-400 shrink-0 hidden sm:inline">{fmtBytes(n.size)}</span>
                    <span className="text-xs text-gray-400 shrink-0 hidden md:inline w-20 text-right">{fmtData(n.modifiedTime)}</span>
                    {podeEditar && !n.isFolder && (
                      <button title="Mover pra lixeira" className="text-gray-300 hover:text-rose-500 shrink-0"
                        onClick={async () => {
                          if (!confirm(`Mover "${n.name}" pra lixeira? (reversível)`)) return;
                          await arqTrash(n.id);
                          await registrar({ restaurantId: rid, acao: "trash", itemId: n.id, itemNome: n.name, de: pilha.map((p) => p.name).join(" › "), porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?" });
                          carregar(pastaAtual, pilha.length === 0);
                        }}><Trash2 size={15} /></button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          </>)}
        </div>
      ) : (
        <ConfigTab rid={rid} empresa={empresa} empresaNome={empresaNome}
          podeConfig={podeConfig} pessoa={pessoa} onAplicou={analisar} />
      )}

      {/* Overlays dos badges */}
      {overlay && (
        <Overlay titulo={overlay === "organizar" ? "A organizar" : overlay === "vencimentos" ? "Vencimentos" : "Duplicados & fora do padrão"} onClose={() => setOverlay(null)}>
          {overlay === "organizar" && <ListaNodes vazio="Nada solto — tudo está dentro de uma subpasta." nodes={scan?.aOrganizar || []} />}
          {overlay === "vencimentos" && (
            <p className="text-sm text-gray-500">
              Em breve: o monitor vai acompanhar validade de documentos (contratos, laudos, licenças, exames) e avisar o que está perto de vencer.
              Hoje essas datas ainda não estão cadastradas por documento — essa é a próxima camada do módulo.
            </p>
          )}
          {overlay === "padrao" && (
            <div className="space-y-4">
              <Secao titulo={`Fora do padrão (${scan?.foraPadrao.length || 0})`}>
                {(scan?.foraPadrao || []).map((f, i) => (
                  <div key={i} className="text-sm py-1 flex items-center gap-2">
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-500">{f.tipo === "area-faltando" ? "área faltando" : f.tipo === "area-nome" ? "nome" : "extra"}</span>
                    <span>{f.nome}{f.sugestao && <span className="text-gray-400"> → {f.sugestao}</span>}</span>
                  </div>
                ))}
                {!scan?.foraPadrao.length && <p className="text-sm text-gray-400">Tudo no padrão.</p>}
              </Secao>
              <Secao titulo={`Duplicados por conteúdo (${scan?.duplicados.length || 0})`}>
                {(scan?.duplicados || []).map((g, i) => (
                  <div key={i} className="text-sm py-1"><Copy size={13} className="inline mr-1 text-gray-400" />{g.map((x) => x.name).join("  ·  ")}</div>
                ))}
                {!scan?.duplicados.length && <p className="text-sm text-gray-400">Nenhum arquivo idêntico encontrado nos níveis analisados.</p>}
              </Secao>
              <Secao titulo={`Dono externo (${scan?.externos.length || 0})`}>
                {(scan?.externos || []).map((x) => (
                  <div key={x.id} className="text-sm py-1 flex items-center gap-2">
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">{x.ownerEmail}</span>
                    {x.isFolder ? <Folder size={13} className="text-violet-500" /> : <FileText size={13} className="text-gray-400" />}{x.name}
                  </div>
                ))}
                {!scan?.externos.length && <p className="text-sm text-gray-400">Nenhum item de conta externa.</p>}
              </Secao>
            </div>
          )}
        </Overlay>
      )}
    </PageContainer>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Config
// ════════════════════════════════════════════════════════════════════════════
const SEL = "w-full h-9 px-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400/40";

type ConfigProps = {
  rid: string;
  empresa: ReturnType<typeof useRestaurant>["activeRestaurant"];
  empresaNome: string;
  podeConfig: boolean;
  pessoa: ReturnType<typeof useAuth>["pessoa"];
  onAplicou: () => void;
};

function ConfigTab({ rid, empresa, empresaNome, podeConfig, pessoa, onAplicou }: ConfigProps) {
  const [sub, setSub] = useState<"vinculos" | "modelo" | "mover" | "permissoes" | "auditoria" | "lixeira">("vinculos");
  if (!podeConfig) return <Aviso icon={<ShieldCheck />} titulo="Sem permissão" texto="Você não tem permissão pra configurar o módulo Arquivos nesta empresa." />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1">
        {([["vinculos", "Vínculos & conexão"], ["modelo", "Modelo & padronização"], ["mover", "Mover pro modelo"], ["permissoes", "Permissões"], ["auditoria", "Auditoria"], ["lixeira", "Lixeira"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setSub(k)} className={`h-8 px-3 rounded-lg text-xs font-semibold ${sub === k ? "bg-violet-600 text-white" : "border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800"}`}>{l}</button>
        ))}
      </div>
      {sub === "vinculos" && <Vinculos empresa={empresa} />}
      {sub === "modelo" && <Modelo rid={rid} empresa={empresa} empresaNome={empresaNome} pessoa={pessoa} onAplicou={onAplicou} />}
      {sub === "mover" && <Mover rid={rid} empresa={empresa} empresaNome={empresaNome} pessoa={pessoa} />}
      {sub === "permissoes" && <PermissoesArquivos rid={rid} />}
      {sub === "auditoria" && <Auditoria rid={rid} modo="tudo" />}
      {sub === "lixeira" && <Auditoria rid={rid} modo="lixeira" />}
    </div>
  );
}

// ── Permissões: pastas restritas (confidencial) por pessoa ───────────────────
// Granular por pasta: cada pasta restrita tem sua lista de pessoas liberadas.
// Pasta não listada = visível a quem tem acesso ao módulo. Master sempre vê.
// Enforcement no Mapa via podeVerPasta (casa por nome normalizado).
const CONFIDENCIAIS_SUGERIDAS = ["RH Confidencial", "Documentos dos Sócios", "Administrativo Sócios", "Senhas"];

function PermissoesArquivos({ rid }: { rid: string }) {
  const [perm, setPerm] = useState<ArqPermissoes | null>(null);
  useEffect(() => ouvirPermissoes(rid, setPerm), [rid]);
  const pessoas = useTodasPessoas().filter((p) => p.ativa !== false && p.nome && (p.restaurantIds || []).includes(rid));
  const porId = usePessoasPorId();
  const restritas = perm?.restritas || {};
  const [novaPasta, setNovaPasta] = useState("");
  const [busca, setBusca] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  async function salvar(next: Record<string, string[]>) {
    setSalvando(true);
    try { await salvarPermissoes({ id: rid, usuarios: perm?.usuarios || {}, restritas: next }); }
    finally { setSalvando(false); }
  }
  const addPasta = (nome: string) => {
    const n = nome.trim(); if (!n) return;
    if (Object.keys(restritas).some((k) => normNome(k) === normNome(n))) { setNovaPasta(""); return; }
    salvar({ ...restritas, [n]: [] }); setNovaPasta("");
  };
  const removePasta = (k: string) => { const n = { ...restritas }; delete n[k]; salvar(n); };
  const addPessoa = (k: string, pid: string) => {
    const atual = restritas[k] || []; if (atual.includes(pid)) return;
    salvar({ ...restritas, [k]: [...atual, pid] }); setBusca((b) => ({ ...b, [k]: "" }));
  };
  const removePessoa = (k: string, pid: string) => salvar({ ...restritas, [k]: (restritas[k] || []).filter((x) => x !== pid) });

  const todasOpcoes: string[] = [];
  for (const a of AREAS_MODELO) { todasOpcoes.push(a.nome); for (const s of a.subpastas) todasOpcoes.push(s); }
  const jaNorm = new Set(Object.keys(restritas).map(normNome));
  const disponiveis = todasOpcoes.filter((o) => !jaNorm.has(normNome(o)));
  const sugeridas = CONFIDENCIAIS_SUGERIDAS.filter((s) => !jaNorm.has(normNome(s)));
  const chaves = Object.keys(restritas).sort((a, b) => a.localeCompare(b));

  return (
    <div className="space-y-4">
      <div className={`${CARD} p-4 space-y-1`}>
        <p className="font-semibold text-sm flex items-center gap-2"><ShieldCheck size={16} className="text-violet-500" /> Pastas restritas (confidencial)</p>
        <p className="text-xs text-gray-500">Uma pasta marcada aqui <b>some do Mapa</b> pra quem não estiver na lista. <b>Master (donos) sempre vê.</b> Pastas não listadas ficam visíveis pra qualquer um com acesso ao módulo. A regra vale por nome — ex.: "RH Confidencial" protege essa pasta em qualquer empresa.</p>
      </div>

      <div className={`${CARD} p-4 space-y-3`}>
        <p className="font-semibold text-sm">Tornar uma pasta restrita</p>
        {sugeridas.length > 0 && (
          <div className="flex flex-wrap gap-1.5 items-center">
            <span className="text-[11px] text-gray-400">Sugeridas:</span>
            {sugeridas.map((s) => (
              <button key={s} onClick={() => addPasta(s)} className="text-xs px-2 py-1 rounded-lg border border-amber-200 text-amber-700 dark:border-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/20">+ {s}</button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <select className={`${SEL} max-w-xs`} value={novaPasta} onChange={(e) => setNovaPasta(e.target.value)}>
            <option value="">— escolher pasta do modelo —</option>
            {disponiveis.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          <button className={BTN_SEC} disabled={!novaPasta} onClick={() => addPasta(novaPasta)}><ShieldCheck size={14} /> Tornar restrita</button>
        </div>
      </div>

      {chaves.length === 0 ? (
        <div className={`${CARD} p-6 text-center text-gray-400 text-sm`}>Nenhuma pasta restrita. Tudo visível pra quem tem acesso ao módulo.</div>
      ) : chaves.map((k) => {
        const ids = restritas[k] || [];
        const b = (busca[k] || "").toLowerCase();
        const matches = b ? pessoas.filter((p) => !ids.includes(p.id) && (p.nome || "").toLowerCase().includes(b)).slice(0, 6) : [];
        return (
          <div key={k} className={`${CARD} p-4 space-y-3`}>
            <div className="flex items-center gap-2">
              <Folder size={15} className="text-violet-500 shrink-0" />
              <span className="font-semibold text-sm flex-1 truncate">{k}</span>
              <button className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1" onClick={() => removePasta(k)}><Trash2 size={13} /> Deixar de restringir</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ids.length === 0 && <span className="text-xs text-gray-400">Só master vê. Adicione abaixo quem mais pode ver.</span>}
              {ids.map((pid) => (
                <span key={pid} className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300">
                  {porId[pid]?.nome || pid}
                  <button onClick={() => removePessoa(k, pid)} className="hover:text-rose-600"><X size={12} /></button>
                </span>
              ))}
            </div>
            <div className="max-w-sm">
              <div className="flex items-center gap-2">
                <Search size={14} className="text-gray-400 shrink-0" />
                <input className={`${SEL} flex-1`} placeholder="buscar pessoa pra liberar…" value={busca[k] || ""} onChange={(e) => setBusca((prev) => ({ ...prev, [k]: e.target.value }))} />
              </div>
              {matches.length > 0 && (
                <div className="mt-1 border border-gray-100 dark:border-gray-800 rounded-lg overflow-hidden">
                  {matches.map((p) => (
                    <button key={p.id} onClick={() => addPessoa(k, p.id)} className="w-full text-left text-sm px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800">{p.nome}</button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {salvando && <p className="text-xs text-gray-400">Salvando…</p>}
    </div>
  );
}

function Vinculos({ empresa }: { empresa: ConfigProps["empresa"] }) {
  const [edit, setEdit] = useState("");
  const [salvando, setSalvando] = useState(false);
  if (!empresa) return <Aviso icon={<AlertTriangle />} titulo="Sem empresa ativa" texto="Selecione uma empresa pra vincular a pasta do Drive." />;
  const salvar = async () => {
    const fid = parseDriveFolderId(edit || "");
    if (!fid) { alert("Cole um link de pasta do Drive ou um id válido."); return; }
    setSalvando(true);
    try { await updateDoc(doc(db, "restaurants", empresa.id), { driveRootFolderId: fid }); setEdit(""); }
    catch (e) { alert(e instanceof Error ? e.message : "Falha ao salvar."); }
    finally { setSalvando(false); }
  };
  return (
    <div className={CARD}>
      <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 text-sm text-gray-500">
        Pasta raiz do Drive <b>desta empresa</b>. É daqui que o módulo lê e organiza. (campo <code>driveRootFolderId</code> do cadastro)
      </div>
      <div className="px-4 py-3 flex flex-wrap items-center gap-3">
        <span className="font-medium w-40 shrink-0">{empresa.nome}</span>
        {empresa.driveRootFolderId ? (
          <a className="text-xs text-violet-600 inline-flex items-center gap-1" href={`https://drive.google.com/drive/folders/${empresa.driveRootFolderId}`} target="_blank" rel="noreferrer">
            <Check size={13} /> vinculada <ExternalLink size={11} />
          </a>
        ) : <span className="text-xs text-amber-600 inline-flex items-center gap-1"><AlertTriangle size={13} /> sem pasta</span>}
        <div className="flex-1" />
        <input className={`${SEL} max-w-xs`} placeholder="colar link/id da pasta" value={edit} onChange={(e) => setEdit(e.target.value)} />
        <button className={BTN_SEC} disabled={salvando || !edit} onClick={salvar}>
          {salvando ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />} {empresa.driveRootFolderId ? "Trocar" : "Vincular"}
        </button>
      </div>
    </div>
  );
}

function Modelo({ rid, empresa, empresaNome, pessoa, onAplicou }: { rid: string; empresa: ConfigProps["empresa"]; empresaNome: string; pessoa: ConfigProps["pessoa"]; onAplicou: () => void }) {
  const rootId = empresa?.driveRootFolderId || "";
  const [cfg, setCfg] = useState<{ modeloAplicadoEm?: string } | null>(null);
  const [rodando, setRodando] = useState(false);
  const [prog, setProg] = useState("");
  useEffect(() => ouvirConfig(rid, (c) => setCfg(c)), [rid]);

  const aplicar = async () => {
    if (!rootId) { alert("Vincule a pasta raiz desta empresa primeiro."); return; }
    if (!confirm(`Criar as pastas-modelo que faltam em ${empresaNome}?\n\nSó cria o que não existe (áreas + subpastas de 1º nível). Nada é movido nem apagado.`)) return;
    setRodando(true); setProg("");
    try {
      let criadas = 0;
      const raiz = await arqList(rootId);
      for (const a of AREAS_MODELO) {
        setProg(`Área: ${a.nome}…`);
        const existente = raiz.find((n) => n.isFolder && areaDaPasta(n.name)?.chave === a.chave);
        const areaId = existente?.id || await arqEnsureFolder(rootId, nomeAreaEmpresa(a, empresaNome));
        if (!existente) criadas++;
        for (const s of a.subpastas) { await arqEnsureFolder(areaId, s); }
      }
      await salvarConfig({ id: rid, modeloAplicadoEm: new Date().toISOString() });
      await registrar({ restaurantId: rid, acao: "aplicarModelo", itemNome: empresaNome, para: `${criadas} área(s) nova(s) + subpastas`, porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?" });
      setProg(`✓ Modelo aplicado. ${criadas} área(s) criada(s) (as que faltavam) + subpastas.`);
      onAplicou();
    } catch (e) {
      setProg(e instanceof Error ? e.message : "Falha ao aplicar modelo.");
    } finally { setRodando(false); }
  };

  return (
    <div className="space-y-4">
      <div className={`${CARD} p-4`}>
        <div className="flex flex-wrap items-center gap-3">
          <FolderPlus size={18} className="text-violet-500" />
          <div className="flex-1 min-w-[200px]">
            <p className="font-semibold text-sm">Aplicar o modelo do grupo em {empresaNome}</p>
            <p className="text-xs text-gray-500">Cria só o que falta (áreas + subpastas). Não move nem apaga nada. {cfg?.modeloAplicadoEm && `Última vez: ${fmtData(cfg.modeloAplicadoEm)}.`}</p>
          </div>
          <button className={BTN_PRI} disabled={rodando} onClick={aplicar}>{rodando ? <Loader2 size={15} className="animate-spin" /> : <FolderPlus size={15} />}Aplicar modelo</button>
        </div>
        {prog && <p className={`mt-2 text-sm ${prog.startsWith("✓") ? "text-emerald-600" : prog.includes("Falha") ? "text-rose-600" : "text-gray-500"}`}>{prog}</p>}
      </div>
      <div className={`${CARD} p-4`}>
        <p className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Modelo canônico ({AREAS_MODELO.length} áreas)</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {AREAS_MODELO.map((a) => (
            <div key={a.chave} className="rounded-lg border border-gray-100 dark:border-gray-800 p-3">
              <p className="font-semibold text-sm">{a.semSufixo ? a.nome : `${a.nome} | ${empresaNome}`}</p>
              <p className="text-xs text-gray-500 mt-1">{a.chave === "contabil" ? "por ano / mês / tributo (criado sob demanda)" : a.subpastas.join(" · ") || "—"}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Tier 2: mover uma pasta pro lugar certo do modelo (conta central) ────────
// O id da pasta NÃO muda ao mover, então arquivos e links de dentro continuam.
function Mover({ rid, empresa, empresaNome, pessoa }: { rid: string; empresa: ConfigProps["empresa"]; empresaNome: string; pessoa: ConfigProps["pessoa"] }) {
  const rootId = empresa?.driveRootFolderId || "";
  const { restaurants } = useRestaurant();
  // Empresas com pasta "Empregados Ativos" (Admissão) a organizar pro modelo.
  const candEmp = restaurants.filter((r) => r.driveRootFolderId && r.driveEmpregadosAtivosFolderId);
  // Projetos de investimento com pasta central (puxados da base) a organizar.
  const [invProjs, setInvProjs] = useState<{ rid: string; nome: string; pastaId: string }[]>([]);
  useEffect(() => {
    let vivo = true;
    getDocs(collection(db, "investProjetos")).then((snap) => {
      if (!vivo) return;
      const lista: { rid: string; nome: string; pastaId: string }[] = [];
      snap.forEach((d) => {
        const x = d.data() as { restaurantId?: string; nome?: string; pastaDriveId?: string; pastaDriveCentral?: boolean };
        if (x.restaurantId && x.pastaDriveId && x.pastaDriveCentral) lista.push({ rid: x.restaurantId, nome: x.nome || "Projeto", pastaId: x.pastaDriveId });
      });
      setInvProjs(lista);
    }).catch(() => { /* sem projetos / sem acesso */ });
  }, []);
  const candInv = invProjs.filter((p) => restaurants.some((r) => r.id === p.rid && r.driveRootFolderId));
  const totalLote = candEmp.length + candInv.length;
  const [loteRodando, setLoteRodando] = useState(false);
  const [loteMsg, setLoteMsg] = useState("");
  const [src, setSrc] = useState("");
  const [node, setNode] = useState<DriveNode | null>(null);
  const [resolvendo, setResolvendo] = useState(false);
  const [areaCh, setAreaCh] = useState(AREAS_MODELO[0].chave);
  const [sub, setSub] = useState("");
  const [movendo, setMovendo] = useState(false);
  const [msg, setMsg] = useState("");
  const area = AREAS_MODELO.find((a) => a.chave === areaCh) || AREAS_MODELO[0];
  const destLabel = [area.semSufixo ? area.nome : `${area.nome} | ${empresaNome}`, ...(sub ? [sub] : [])].join(" › ");

  // Lote: organiza as pastas antigas no modelo, 1 clique, sem colar link.
  // Empregados → Pessoas › Empregados › Empregados Ativos. PULA quem já está no
  // lugar (não arranca pasta já aninhada e pareada com "Demitidos") e NÃO cria
  // duplicata quando já existe um "Empregados Ativos" diferente no destino.
  async function organizarTudo() {
    if (!totalLote) { setLoteMsg("Nada a organizar (sem pastas de Empregados nem projetos com pasta central)."); return; }
    const resumo = [
      ...candEmp.map((r) => `• [Empregados] ${r.nome}`),
      ...candInv.map((p) => `• [Investimento] ${restaurants.find((r) => r.id === p.rid)?.nome}: ${p.nome}`),
    ].join("\n");
    if (!confirm(`Organizar até ${totalLote} pasta(s) pro modelo?\n\n• Empregados Ativos → Pessoas › Empregados › Empregados Ativos\n• Projetos → Administrativo › Comprovantes de Investimento\n\nO que já estiver no lugar é PULADO (nada é arrancado de onde está certo). Os ids não mudam (links/arquivos seguem). Dá pra reverter.\n\n${resumo}`)) return;
    setLoteRodando(true); setLoteMsg("");
    let ok = 0, pulados = 0; const falhas: string[] = [];
    // 1) Empregados Ativos → dentro do contêiner "Empregados" da área Pessoas.
    for (const r of candEmp) {
      const ativosId = r.driveEmpregadosAtivosFolderId as string;
      try {
        setLoteMsg(`Empregados: ${r.nome}…`);
        const containerId = await ensureCaminho(r.driveRootFolderId as string, r.nome || "", ["Pessoas", "Empregados"]);
        const filhos = await listSubfolders(containerId);
        if (filhos.some((f) => f.id === ativosId)) { pulados++; continue; } // já no lugar
        const conflito = filhos.find((f) => normNome(f.name) === "empregados ativos" && f.id !== ativosId);
        if (conflito) { falhas.push(`${r.nome}: já existe um "Empregados Ativos" diferente no destino — não mesclei pra não misturar. Revise manualmente.`); continue; }
        await arqMove(ativosId, containerId, "Empregados Ativos");
        await registrar({ restaurantId: r.id, acao: "move", itemId: ativosId, itemNome: `Empregados Ativos — ${r.nome}`, para: "Pessoas › Empregados › Empregados Ativos", porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?" });
        ok++;
      } catch (e) { falhas.push(`${r.nome} (empregados): ${e instanceof Error ? e.message : "erro"}`); }
    }
    // 2) Projetos de investimento (mantêm o nome do projeto).
    for (const p of candInv) {
      const r = restaurants.find((x) => x.id === p.rid);
      if (!r?.driveRootFolderId) continue;
      try {
        setLoteMsg(`Investimento: ${p.nome}…`);
        const destId = await ensureCaminho(r.driveRootFolderId, r.nome || "", ["Administrativo", "Comprovantes de Investimento"]);
        const filhos = await listSubfolders(destId);
        if (filhos.some((f) => f.id === p.pastaId)) { pulados++; continue; } // já no lugar
        await arqMove(p.pastaId, destId);
        await registrar({ restaurantId: r.id, acao: "move", itemId: p.pastaId, itemNome: p.nome, para: "Administrativo › Comprovantes de Investimento", porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?" });
        ok++;
      } catch (e) { falhas.push(`${p.nome} (investimento): ${e instanceof Error ? e.message : "erro"}`); }
    }
    setLoteRodando(false);
    setLoteMsg(`✓ ${ok} movida(s)${pulados ? ` · ${pulados} já no lugar` : ""}${falhas.length ? ` · ${falhas.length} falha(s): ${falhas.join(" | ")}` : ""}.`);
  }

  async function resolver() {
    const fid = parseDriveFolderId(src || "");
    if (!fid) { setMsg("Cole um link ou id de pasta do Drive válido."); return; }
    setResolvendo(true); setMsg("");
    try { setNode(await arqNode(fid)); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Não localizei essa pasta (a conta central tem acesso a ela?)."); setNode(null); }
    finally { setResolvendo(false); }
  }

  async function mover() {
    if (!node) return;
    if (!confirm(`Mover "${node.name}" para:\n${destLabel}?\n\nO id da pasta não muda — arquivos e links de dentro continuam. Dá pra reverter movendo de volta.`)) return;
    setMovendo(true); setMsg("");
    try {
      const destId = await ensureCaminho(rootId, empresaNome, [area.nome, ...(sub ? [sub] : [])]);
      await arqMove(node.id, destId);
      await registrar({ restaurantId: rid, acao: "move", itemId: node.id, itemNome: node.name, para: destLabel, porUid: pessoa?.id || "?", porNome: pessoa?.nome || "?" });
      setMsg(`✓ "${node.name}" movida para ${destLabel}.`);
      setNode(null); setSrc("");
    } catch (e) { setMsg(e instanceof Error ? e.message : "Falha ao mover."); }
    finally { setMovendo(false); }
  }

  return (
    <div className="space-y-4">
      {/* Lote automático: 1 clique, todas as empresas */}
      <div className={`${CARD} p-4 space-y-2`}>
        <div className="flex flex-wrap items-center gap-3">
          <Sparkles size={18} className="text-violet-500" />
          <div className="flex-1 min-w-[200px]">
            <p className="font-semibold text-sm">Organizar pastas antigas de todas as empresas</p>
            <p className="text-xs text-gray-500">Move, de uma vez e sem colar link: <b>Empregados Ativos</b> → Pessoas › Empregados › Empregados Ativos ({candEmp.length}) e <b>projetos de investimento</b> → Administrativo › Comprovantes de Investimento ({candInv.length}). O que já está no lugar é pulado.</p>
          </div>
          <button className={BTN_PRI} disabled={loteRodando || !totalLote} onClick={organizarTudo}>{loteRodando ? <Loader2 size={15} className="animate-spin" /> : <FolderPlus size={15} />} Organizar tudo ({totalLote})</button>
        </div>
        {loteMsg && <p className={`text-sm ${loteMsg.startsWith("✓") ? "text-emerald-600" : loteMsg.includes("falha") || loteMsg.includes("Nenhuma") ? "text-amber-600" : "text-gray-500"}`}>{loteMsg}</p>}
      </div>

      {!rootId ? (
        <Aviso icon={<AlertTriangle />} titulo="Mover pasta avulsa precisa da raiz" texto="Pra colar o link de uma pasta e mover pro modelo, vincule antes a pasta raiz desta empresa em Vínculos & conexão. O botão acima (todas as empresas) funciona mesmo assim." />
      ) : (
      <div className={`${CARD} p-4 space-y-3`}>
        <div>
          <p className="font-semibold text-sm">Mover uma pasta pro modelo</p>
          <p className="text-xs text-gray-500">Cola o link (ou id) de uma pasta do Drive e escolhe o destino. Serve pras pastas antigas que ficaram fora da estrutura (projetos de investimento, "Empregados Ativos" etc.). A pasta inteira vai pro lugar; o id não muda.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${SEL} max-w-md`} placeholder="colar link/id da pasta a mover" value={src} onChange={(e) => { setSrc(e.target.value); setNode(null); }} />
          <button className={BTN_SEC} disabled={resolvendo || !src} onClick={resolver}>{resolvendo ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />} Localizar</button>
        </div>
        {node && (
          <div className="rounded-lg border border-gray-100 dark:border-gray-800 p-3 space-y-3">
            <p className="text-sm"><FolderOpen size={14} className="inline mr-1 text-violet-500" />Pasta: <b>{node.name}</b></p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] uppercase tracking-wide text-gray-500">Área</label>
                <select className={SEL} value={areaCh} onChange={(e) => { setAreaCh(e.target.value); setSub(""); }}>
                  {AREAS_MODELO.map((a) => <option key={a.chave} value={a.chave}>{a.semSufixo ? a.nome : `${a.nome} | ${empresaNome}`}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] uppercase tracking-wide text-gray-500">Subpasta</label>
                <select className={SEL} value={sub} onChange={(e) => setSub(e.target.value)}>
                  <option value="">— direto na área —</option>
                  {area.subpastas.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            </div>
            <p className="text-xs text-gray-500">Destino: <b>{destLabel}</b> <span className="text-gray-400">(cria a pasta se faltar)</span></p>
            <button className={BTN_PRI} disabled={movendo} onClick={mover}>{movendo ? <Loader2 size={15} className="animate-spin" /> : <FolderPlus size={15} />} Mover pra cá</button>
          </div>
        )}
        {msg && <p className={`text-sm ${msg.startsWith("✓") ? "text-emerald-600" : msg.includes("Falha") || msg.includes("não") || msg.includes("Não") ? "text-rose-600" : "text-gray-500"}`}>{msg}</p>}
      </div>
      )}
    </div>
  );
}

function Auditoria({ rid, modo }: { rid: string; modo: "tudo" | "lixeira" }) {
  const [logs, setLogs] = useState<ArqAuditoria[]>([]);
  useEffect(() => ouvirAuditoria(rid, setLogs), [rid]);
  const lista = modo === "lixeira" ? logs.filter((l) => l.acao === "trash") : logs;
  const [restaurando, setRestaurando] = useState("");
  const ACAO_LABEL: Record<string, string> = { upload: "Enviou", rename: "Renomeou", move: "Moveu", trash: "Pra lixeira", untrash: "Restaurou", criarPasta: "Criou pasta", aplicarModelo: "Aplicou modelo", vinculo: "Vinculou" };
  return (
    <div className={CARD}>
      {modo === "lixeira" && <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 text-sm text-gray-500">Itens mandados pra lixeira pelo módulo. Nada é apagado de verdade — dá pra restaurar aqui (volta pro lugar de origem no Drive).</div>}
      {lista.length === 0 ? (
        <div className="p-8 text-center text-gray-400 text-sm"><History className="inline mr-1" size={16} />Sem registros ainda.</div>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
          {lista.map((l) => (
            <li key={l.id} className="px-4 py-2.5 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-500 w-24 text-center shrink-0">{ACAO_LABEL[l.acao] || l.acao}</span>
              <span className="font-medium truncate max-w-[220px]">{l.itemNome}</span>
              {l.para && <span className="text-xs text-gray-400">→ {l.para}</span>}
              <div className="flex-1" />
              <span className="text-xs text-gray-400">{l.porNome} · {new Date(l.em).toLocaleString("pt-BR")}</span>
              {modo === "lixeira" && l.itemId && (
                <button className={BTN_SEC} disabled={restaurando === l.id} onClick={async () => {
                  setRestaurando(l.id);
                  try { await arqUntrash(l.itemId!); await registrar({ restaurantId: rid, acao: "untrash", itemId: l.itemId, itemNome: l.itemNome, porUid: l.porUid, porNome: l.porNome }); }
                  finally { setRestaurando(""); }
                }}>{restaurando === l.id ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}Restaurar</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Pequenos componentes
// ════════════════════════════════════════════════════════════════════════════
function TabBtn({ active, onClick, icon, children, accent }: { active: boolean; onClick: () => void; icon: ReactNode; children: ReactNode; accent: string }) {
  return <button onClick={onClick} className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold border-b-2 -mb-px"
    style={active ? { borderColor: accent, color: accent } : { borderColor: "transparent" }}>{icon}{children}</button>;
}
function Badge({ icon, label, n, loading, onClick, tone }: { icon: ReactNode; label: string; n?: number; loading?: boolean; onClick: () => void; tone: "amber" | "rose" | "violet" }) {
  const tones: Record<string, string> = {
    amber: "border-amber-200 text-amber-700 dark:border-amber-800 dark:text-amber-300",
    rose: "border-rose-200 text-rose-700 dark:border-rose-800 dark:text-rose-300",
    violet: "border-violet-200 text-violet-700 dark:border-violet-800 dark:text-violet-300",
  };
  return (
    <button onClick={onClick} className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-semibold bg-white dark:bg-gray-900 ${tones[tone]}`}>
      {icon}<span className="hidden sm:inline">{label}</span>
      <span className="min-w-[18px] text-center">{loading ? <Loader2 size={11} className="animate-spin inline" /> : (n ?? 0)}</span>
    </button>
  );
}
function Campo({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">{label}</span><div className="mt-1">{children}</div></label>;
}
function Aviso({ icon, titulo, texto }: { icon: ReactNode; titulo: string; texto: string }) {
  return (
    <div className={`${CARD} p-6 text-center`}>
      <div className="w-10 h-10 mx-auto rounded-lg bg-gray-100 dark:bg-gray-800 grid place-items-center text-gray-400 mb-2">{icon}</div>
      <p className="font-semibold">{titulo}</p>
      <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">{texto}</p>
    </div>
  );
}
function Overlay({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 sm:p-10 bg-black/40" onClick={onClose}>
      <div className={`${CARD} w-full max-w-2xl max-h-[80vh] overflow-auto`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-gray-800 sticky top-0 bg-white dark:bg-gray-900">
          <h3 className="font-bold">{titulo}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}
function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <div><p className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-1">{titulo}</p><div className="divide-y divide-gray-50 dark:divide-gray-800/50">{children}</div></div>;
}
function ListaNodes({ nodes, vazio }: { nodes: DriveNode[]; vazio: string }) {
  if (!nodes.length) return <p className="text-sm text-gray-400">{vazio}</p>;
  return (
    <ul className="divide-y divide-gray-50 dark:divide-gray-800/50">
      {nodes.map((n) => (
        <li key={n.id} className="py-2 flex items-center gap-2 text-sm">
          <FileText size={14} className="text-gray-400 shrink-0" />
          <a className="truncate hover:text-violet-600" href={n.webViewLink} target="_blank" rel="noreferrer">{n.name}</a>
          <div className="flex-1" />
          <span className="text-xs text-gray-400">{fmtBytes(n.size)}</span>
        </li>
      ))}
    </ul>
  );
}
