import { useEffect, useState, useMemo, useRef } from "react";
import { Navigate } from "react-router-dom";
import { Globe, Trash2, Settings, ChevronDown, FolderKanban, Eye, Search, Plus, AlarmClock, ListTodo } from "lucide-react";
import { useAuth } from "../../core/auth/AuthContext";
import { useCanAcao } from "../../core/auth/useCanAcao";
import { useAccessProfiles } from "../../core/auth/useAccessProfiles";
import { canAcao } from "../../core/auth/permissions";
import { aplicarPerfisNaPessoa } from "../../core/auth/profileToLegacy";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { Button } from "../../core/ui/Button";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { ouvirProjetos, ouvirSubprojetos, ouvirTarefasDeUsuario, ouvirTarefasDeProjeto, ouvirLixeira, ouvirTodasTarefas, migrarGruposParaPrivadoLegado, aposentarCaixaPessoal, limparSubprojetosPrazos, reorganizarGestorTarefas } from "./repository";
import { type Tarefa, type TarefaProjeto, type TarefaSubprojeto, type AccessProfile, type Pessoa, type Prazo, type PrazoTipo } from "../../core/types";
import { usePrazos } from "../prazos/usePrazos";
import { ListaUnificada } from "./ListaUnificada";
import { PrazoInline } from "./PrazoInline";
import { resolverPrazo, podeResolver, hojeYmd } from "../prazos/logic";
import { setDoc, updateDoc } from "firebase/firestore";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { requestAccessToken } from "../../core/google/driveClient";
import { uploadFileToFolder } from "../../core/google/driveShared";
import { centralConfigured } from "../../core/google/driveCentral";
import { ensureDestino } from "../arquivos/caminhos";
import { podeVerTarefa, podeVerProjeto } from "./visibilidade";
import { type Tab, type ViewMode, ViewSwitcher, ehAreaPrazos, semOrfasPrazo } from "./helpers";
import { CalendarioView, KanbanView, LixeiraView, MinhasTarefasView, ProjetoView, ProjetosTopBar } from "./views";
import { AdminView } from "./admin";
import { DetalheModal, NovaTarefaModal, SemPermissaoModal } from "./modais";
import { CaixaDeIdeias, CaixaIdeiasFaixa } from "./CaixaDeIdeias";
import { PageContainer } from "../../core/ui/PageContainer";

export function TarefasPage() {
  const { pessoa: pessoaReal } = useAuth();
  const { restaurants, activeId: ridAtivo, setActiveId } = useRestaurant();
  const { perfis: perfisAcesso, loading: perfisLoading } = useAccessProfiles();
  // Gate de acesso: pessoa sem permissão "tarefas.verProprias" cai pra
  // HomePage (que pode redirecionar pro Portal do Empregado se aplicável).
  // Master sempre passa. Hook precisa rodar — usamos no JSX, não early-return.
  const { can: canAcaoRid } = useCanAcao(ridAtivo || "");

  // ── "Ver como…" (master only) ────────────────────────────────────────
  // Master pode visualizar o Gestor de Tarefas com a permissão de outra
  // pessoa pra entender o que ela vê. State guarda o id; carrega o doc
  // completo do Firestore. `pessoa` efetiva é a impersonada (com isMaster
  // forçado a false pra realmente simular permissões reais).
  const [viewingAsId, setViewingAsId] = useState<string | null>(null);
  const [viewingAsData, setViewingAsData] = useState<Pessoa | null>(null);
  useEffect(() => {
    if (!viewingAsId) { setViewingAsData(null); return; }
    let cancel = false;
    (async () => {
      try {
        const [pessoaSnap, perfisSnap] = await Promise.all([
          getDoc(doc(db, "pessoas", viewingAsId)),
          getDocs(collection(db, "accessProfiles")),
        ]);
        if (cancel || !pessoaSnap.exists()) return;
        const raw = { id: pessoaSnap.id, ...pessoaSnap.data() } as Pessoa;
        const perfis = perfisSnap.docs.map(d => ({ id: d.id, ...d.data() }) as AccessProfile);
        // Hidrata permissions a partir de profileIds + perfis (mesmo bridge
        // do AuthContext). Força isMaster = false pra simular permissões reais.
        const enriquecida = aplicarPerfisNaPessoa(raw, perfis);
        setViewingAsData({ ...enriquecida, isMaster: false });
      } catch (e) {
        console.warn("[ver-como] falha ao carregar pessoa:", e);
      }
    })();
    return () => { cancel = true; };
  }, [viewingAsId]);
  // Pessoa "efetiva" usada em toda a página — substitui o user logado
  // quando o master está visualizando como outro.
  const pessoa = viewingAsData || pessoaReal;
  const isViewingAs = !!viewingAsData;
  // Entry point fixo: ao abrir o módulo, sempre cai em Minhas tarefas +
  // Calendário. Preferência do user dentro da sessão funciona normal,
  // mas ao sair e voltar, reseta — é o "home" do gestor. View de projeto
  // continua em "lista" como default (que abre rara — só ao clicar num
  // projeto da sidebar, e aí faz sentido lista).
  const [tab, setTab] = useState<Tab>("minhas");
  const [viewMinhas, setViewMinhas] = useState<ViewMode>("calendario");
  const [viewProjeto, setViewProjeto] = useState<ViewMode>("calendario");

  // ── Prazos dentro do módulo "Tarefas e Prazos" ───────────────────────
  // Coleção separada (prazos é dono da sua máquina: laudo/agendamento/histórico);
  // aqui só LEMOS e mostramos junto. Filtro: só tarefas · só prazos · ambos.
  const isMasterTP = !!pessoa?.isMaster;
  const meRestsTP = useMemo(() => (pessoa?.restaurantIds || []).filter(Boolean).slice(0, 10), [pessoa?.restaurantIds]);
  // Módulo "todos os restaurantes": prazos de TODAS as empresas que a pessoa
  // acessa (não só a logada). Cada item mostra/edita a empresa pelo chip.
  const prazos = usePrazos(ridAtivo || undefined, { isMaster: isMasterTP, meRests: meRestsTP, todasEmpresas: true });
  const [filtroTipo, setFiltroTipo] = useState<"tarefas" | "prazos" | "ambos">("ambos");
  const SUF_PRAZO: Record<PrazoTipo, string> = { conta: "Conta", tecnico: "Tecnico", trabalhista: "Trabalhista", avulso: "Avulso" };
  const podeCriarPrazo = isMasterTP || (["conta", "tecnico", "trabalhista", "avulso"] as PrazoTipo[]).some((t) => canAcaoRid("prazos", `gerir${SUF_PRAZO[t]}`));
  const prazosMinhas = useMemo(() => prazos.filter((p) => p.responsavelId === pessoa?.id), [prazos, pessoa?.id]);
  // Abrir/criar prazo no MODAL inline (mesmo módulo). null = criar novo.
  const [prazoModal, setPrazoModal] = useState<{ prazo: Prazo | null; modo?: "ver" | "editar" } | null>(null);
  const [novoMenuAberto, setNovoMenuAberto] = useState(false);
  const abrirPrazo = (p: Prazo) => setPrazoModal({ prazo: p, modo: "ver" });
  const activeRest = restaurants.find((r) => r.id === ridAtivo);
  const laudoInputRef = useRef<HTMLInputElement | null>(null);
  const laudoAlvo = useRef<Prazo | null>(null);
  // Concluir prazo direto da lista. Se exige laudo e não tem → abre o seletor de
  // arquivo pra anexar o laudo primeiro. Recorrente → arquiva o atual e nasce um novo.
  const resolverPrazoDireto = async (p: Prazo) => {
    if (!podeResolver(p)) {   // exige laudo e não tem → anexar antes
      if (!activeRest?.driveRootFolderId) { abrirPrazo(p); return; }
      laudoAlvo.current = p; laudoInputRef.current?.click(); return;
    }
    if (!window.confirm(`Concluir "${p.titulo}" com data de hoje?`)) return;
    const { arquivado, proximo } = resolverPrazo(p, { em: hojeYmd(), por: pessoa?.id || null, porNome: pessoa?.nome || null });
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, "prazos", arquivado.id), sanitizeForFirestore({ ...arquivado, atualizadoEm: now }), { merge: true });
      if (proximo) await setDoc(doc(db, "prazos", proximo.id), sanitizeForFirestore({ ...proximo, atualizadoEm: now }), { merge: true });
    } catch (e) { alert("Falha ao concluir: " + (e instanceof Error ? e.message : "erro")); }
  };
  // Upload de laudo no Drive (mesmo fluxo do módulo Prazos) — dispara pelo concluir.
  const onLaudoEscolhido = async (file: File) => {
    const p = laudoAlvo.current; const rootId = activeRest?.driveRootFolderId;
    if (!p || !rootId) return;
    try {
      const ext = file.name.split(".").pop() || "pdf";
      const nome = `laudo-${p.titulo.toLowerCase().replace(/[^\w]+/g, "-").slice(0, 40)}-${p.vencimento.replace(/-/g, "")}.${ext}`;
      const renomeado = new File([file], nome, { type: file.type });
      if (!(await centralConfigured())) await requestAccessToken();
      const folderId = await ensureDestino(rootId, "", "prazosApp", [], activeRest?.id);
      const up = await uploadFileToFolder(folderId, renomeado);
      await updateDoc(doc(db, "prazos", p.id), sanitizeForFirestore({ laudo: { driveFileId: up.id, driveUrl: (up as { webViewLink?: string }).webViewLink || null, nome, anexadoEm: new Date().toISOString(), anexadoPor: pessoa?.id || null, anexadoPorNome: pessoa?.nome || null }, atualizadoEm: new Date().toISOString() }));
      alert("Laudo anexado. Clique em concluir de novo pra fechar o prazo.");
    } catch (e) { alert("Falha ao subir o laudo: " + (e instanceof Error ? e.message : "erro")); }
  };
  // Experiência (45/90 dias): renovar = conclui só este marco (mantém o próximo);
  // não renovar = encerra os DOIS prazos de experiência do empregado.
  const decidirExperiencia = async (p: Prazo, renovar: boolean) => {
    const empId = p.dados?.empregadoId;
    const msg = renovar
      ? `Renovar a experiência?\n\n"${p.titulo}"\nConclui este marco e mantém o próximo prazo em aberto.`
      : `NÃO renovar a experiência?\n\n"${p.titulo}"\nEncerra os DOIS prazos (45 e 90 dias) deste empregado.`;
    if (!window.confirm(msg)) return;
    const now = new Date().toISOString();
    const marcar = async (id: string) => { try { await updateDoc(doc(db, "prazos", id), sanitizeForFirestore({ status: "resolvido", resolvidoEm: hojeYmd(), resolvidoPor: pessoa?.id || null, resolvidoPorNome: pessoa?.nome || null, atualizadoEm: now })); } catch { /* doc ausente, ignora */ } };
    await marcar(p.id);
    if (!renovar && empId) {
      const outroId = `prazo_trab_${empId}_${p.dados?.subtipoTrab === "exp45" ? "exp90" : "exp45"}`;
      if (outroId !== p.id) await marcar(outroId);
    }
  };
  // Agendar a data de EXECUÇÃO (planejamento) — distinta do vencimento.
  const agendarPrazoDireto = async (p: Prazo) => {
    const atual = p.agendamento?.data || p.vencimento || "";
    const s = window.prompt(`Agendar execução de "${p.titulo}" (dd/mm/aaaa):`, atual ? atual.split("-").reverse().join("/") : "");
    if (!s) return;
    const [d, m, a] = s.split("/");
    const ymd = a && m && d ? `${a}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) { alert("Data inválida — use dd/mm/aaaa."); return; }
    try {
      await updateDoc(doc(db, "prazos", p.id), sanitizeForFirestore({ status: "agendado", agendamento: { data: ymd, agendadoEm: new Date().toISOString(), agendadoPor: pessoa?.id || null }, atualizadoEm: new Date().toISOString() }));
    } catch (e) { alert("Falha ao agendar: " + (e instanceof Error ? e.message : "erro")); }
  };

  const [projetos, setProjetos] = useState<TarefaProjeto[]>([]);
  const [subprojetos, setSubprojetos] = useState<TarefaSubprojeto[]>([]);

  // Categoria do prazo → ÁREA (projeto de tarefas de mesmo nome). A visibilidade
  // do prazo HERDA a da área: NÃO-sensível (Operação/Diretoria) segue a
  // visibilidade do projeto; SENSÍVEL (Financeiro/Pessoas) só via master/dono/
  // autorizado — nunca por "escritório/público" (não vaza valor/PIX/trabalhista).
  // A permissão antiga (verConta…) continua valendo como fallback → ninguém perde.
  const AREA_DE: Record<PrazoTipo, string> = { conta: "Financeiro", tecnico: "Operação", trabalhista: "Pessoas", avulso: "Diretoria" };
  const SENSIVEL_PRAZO: Record<PrazoTipo, boolean> = { conta: true, trabalhista: true, tecnico: false, avulso: false };
  const normNome = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const projetoDaArea = (t: PrazoTipo) => projetos.find((p) => normNome(p.nome) === normNome(AREA_DE[t]));
  const podeVerTipoPrazo = (t: PrazoTipo): boolean => {
    if (isMasterTP) return true;
    if (canAcaoRid("prazos", `ver${SUF_PRAZO[t]}`)) return true;   // permissão antiga (fallback)
    const proj = projetoDaArea(t);
    if (!proj) return false;
    if (SENSIVEL_PRAZO[t]) return proj.dono === pessoa?.id || (proj.usuariosAutorizados || []).includes(pessoa?.id || "");
    return podeVerProjeto(proj, pessoa);
  };
  const prazosVis = useMemo(() => prazos.filter((p) => podeVerTipoPrazo(p.tipo)), [prazos, projetos, pessoa, isMasterTP]);            // eslint-disable-line react-hooks/exhaustive-deps
  const prazosMinhasVis = useMemo(() => prazosMinhas.filter((p) => podeVerTipoPrazo(p.tipo)), [prazosMinhas, projetos, pessoa, isMasterTP]); // eslint-disable-line react-hooks/exhaustive-deps
  const [minhas, setMinhas] = useState<Tarefa[]>([]);
  const [projetoFiltro, setProjetoFiltro] = useState<string>("");
  // subFiltro vive aqui (não no ProjetoView) pra a sidebar conseguir mostrar
  // os subprojetos como accordion dentro do próprio projeto selecionado.
  // subFiltro é MULTI: uma lista de subprojetos selecionados (aditivo). Clicar
  // num chip adiciona/remove; vazio = mostra a área inteira (todos os subs).
  const [subFiltro, setSubFiltro] = useState<string[]>([]);
  const [tarefasProjeto, setTarefasProjeto] = useState<Tarefa[]>([]);
  const [lixeira, setLixeira] = useState<Tarefa[]>([]);
  const [todasTarefas, setTodasTarefas] = useState<Tarefa[]>([]);
  const [gerenciarMenuAberto, setGerenciarMenuAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const filtrar = (ts: Tarefa[]) => { const q = busca.trim().toLowerCase(); return q ? ts.filter(t => (t.titulo || "").toLowerCase().includes(q) || (t.descricao || "").toLowerCase().includes(q)) : ts; };
  // A busca também filtra PRAZOS (senão, ao buscar uma tarefa, os prazos —
  // exames, contas — continuavam aparecendo e parecia que a busca não funcionava).
  const filtrarP = (ps: Prazo[]) => { const q = busca.trim().toLowerCase(); return q ? ps.filter(p => (p.titulo || "").toLowerCase().includes(q) || (p.responsavelNome || "").toLowerCase().includes(q)) : ps; };
  const buscaInput = (
    <div className="flex items-center gap-1.5 flex-1 min-w-[160px] max-w-[380px] rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-2.5 py-1.5">
      <span className="text-gray-400 inline-flex"><Search size={15} /></span>
      <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar tarefa…" className="flex-1 bg-transparent text-sm outline-none text-gray-800 dark:text-gray-100 placeholder:text-gray-400" />
      {busca && <button type="button" onClick={() => setBusca("")} className="text-gray-400 hover:text-gray-600 text-sm">✕</button>}
    </div>
  );
  // Modal de nova tarefa. Aceita pré-preenchimento de prazo, projeto e
  // subprojeto pra fluxos diferentes (botão por dia, "+ Nova tarefa" dentro
  // de um projeto, etc.).
  const [novaAberta, setNovaAberta] = useState<{ prazo?: string; projetoId?: string; subprojetoId?: string; titulo?: string; descricao?: string; puxando?: { tipo: "ideia" | "ocorrencia"; id: string; titulo: string } } | null>(null);
  const [detalheId, setDetalheId] = useState<string | null>(null);

  // Ouvir projetos + subprojetos.
  // Filtra a área legada "Prazos" na fonte — ninguém no gestor deve mais vê-la
  // (criar/editar/mover), já que prazos agora vivem no módulo Prazos dedicado.
  useEffect(() => {
    const u1 = ouvirProjetos((lista) => setProjetos(lista.filter(p => !ehAreaPrazos(p))));
    const u2 = ouvirSubprojetos(setSubprojetos);
    return () => { u1(); u2(); };
  }, []);

  // Migração 1x: converte docs legados em "grupo_*" para "privado".
  // Master-only e idempotente — flag no localStorage evita rodar de novo.
  useEffect(() => {
    if (!pessoaReal?.isMaster) return;
    const FLAG = "tarefas_migrou_grupos_v2";
    try { if (localStorage.getItem(FLAG) === "1") return; } catch {}
    migrarGruposParaPrivadoLegado()
      .then(r => {
        console.log("[tarefas] migração de grupos legados:", r);
        try { localStorage.setItem(FLAG, "1"); } catch {}
        if (r.projetos > 0 || r.tarefas > 0) {
          alert(`Permissões migradas: ${r.projetos} área(s) e ${r.tarefas} tarefa(s) viraram "Privado". Adicione as pessoas autorizadas em cada uma conforme necessário.`);
        }
      })
      .catch(e => console.warn("[tarefas] migração falhou:", e));
  }, [pessoaReal?.isMaster]);

  // Cleanup 1x: desativa os subprojetos que viraram prazos derivados
  // (experiência, prazos do empregado, contas fixas mensais). Não apaga tarefas.
  useEffect(() => {
    if (!pessoaReal?.isMaster) return;
    const FLAG = "tarefas_limpou_subprazos_v2";
    try { if (localStorage.getItem(FLAG) === "1") return; } catch { /* ignore */ }
    limparSubprojetosPrazos()
      .then(r => {
        try { localStorage.setItem(FLAG, "1"); } catch { /* ignore */ }
        if (r.length) {
          const comTarefas = r.filter(x => x.tarefas > 0);
          console.log("[tarefas] subprojetos de prazos apagados:", r);
          const base = `✅ Limpeza: ${r.length} subprojeto(s) de prazos apagados (viraram cards derivados no grupo Prazos).`;
          const aviso = comTarefas.length
            ? `\n\n⚠️ ${comTarefas.map(x => `"${x.nome}" ainda tinha ${x.tarefas} tarefa(s)`).join("; ")} — elas continuam na área (em "todos os projetos"), só perderam a referência ao projeto. Nenhuma tarefa foi apagada.`
            : " Nenhuma tarefa foi afetada.";
          alert(base + aviso);
        }
      })
      .catch(e => console.warn("[tarefas] limpeza de subprazos falhou:", e));
  }, [pessoaReal?.isMaster]);

  // Reorganização 1x: destrava rotinas recorrentes, apaga event-driven sem
  // sentido no Gestor, e mescla Eventos → Operação.
  useEffect(() => {
    if (!pessoaReal?.isMaster) return;
    const FLAG = "tarefas_reorganizou_v1";
    try { if (localStorage.getItem(FLAG) === "1") return; } catch { /* ignore */ }
    reorganizarGestorTarefas(pessoaReal?.id || "")
      .then(r => {
        try { localStorage.setItem(FLAG, "1"); } catch { /* ignore */ }
        console.log("[tarefas] reorganização:", r);
        const partes: string[] = [];
        if (r.destravados) partes.push(`${r.destravados} rotina(s) destravada(s) (agora editáveis)`);
        if (r.apagados.length) {
          const comT = r.apagados.filter(x => x.tarefas > 0);
          partes.push(`${r.apagados.length} projeto(s) event-driven removido(s)${comT.length ? ` (${comT.map(x => `"${x.nome}" tinha ${x.tarefas} tarefa(s), continuam na área`).join("; ")})` : ""}`);
        }
        if (r.eventos) partes.push(`Eventos mesclado em ${r.eventos.operacao}: ${r.eventos.subs} projeto(s) + ${r.eventos.tarefas} tarefa(s) movidas`);
        if (partes.length) alert("✅ Reorganização do Gestor:\n\n• " + partes.join("\n• ") + "\n\nNenhuma tarefa foi apagada.");
      })
      .catch(e => console.warn("[tarefas] reorganização falhou:", e));
  }, [pessoaReal?.isMaster, pessoaReal?.id]);

  // Migração 1x: remove projeto "Caixa Pessoal" (substituído por Banco de Ideias).
  useEffect(() => {
    if (!pessoaReal?.isMaster) return;
    const FLAG = "tarefas_aposentou_caixa_pessoal";
    try { if (localStorage.getItem(FLAG) === "1") return; } catch {}
    aposentarCaixaPessoal()
      .then(r => {
        try { localStorage.setItem(FLAG, "1"); } catch {}
        if (r.removido) {
          if (r.tarefasMexidas > 0) {
            alert(`Caixa Pessoal aposentado. ${r.tarefasMexidas} tarefa(s) ficaram órfãs na área removida. Você pode editá-las e movê-las pra outra área, ou usar o Banco de Ideias dali pra frente.`);
          } else {
            console.log("[tarefas] Caixa Pessoal removido (estava vazio)");
          }
        }
      })
      .catch(e => console.warn("[tarefas] aposentar caixa pessoal falhou:", e));
  }, [pessoaReal?.isMaster]);

  // Minhas tarefas
  useEffect(() => {
    if (!pessoa?.id) return;
    const u = ouvirTarefasDeUsuario(pessoa.id, (ts) => setMinhas(semOrfasPrazo(ts)));
    return () => u();
  }, [pessoa?.id]);

  // Recuperação de rotinas: correntes de recorrência que quebraram (a pessoa
  // deixou de concluir por uns dias) não voltavam sozinhas. Ao abrir Tarefas,
  // 1×/dia, garante a ocorrência do período atual. Idempotente (recorrenciaKey).
  // Roda ~3s após montar (NÃO no 1º snapshot parcial — "minhas" chega em 4
  // listeners; disparar cedo perdia séries que ainda não tinham emitido).
  const minhasRef = useRef<Tarefa[]>([]);
  useEffect(() => { minhasRef.current = minhas; }, [minhas]);
  const catchupRef = useRef(false);
  useEffect(() => {
    if (!pessoa?.id) return;
    const chaveDia = `recCatchup-${pessoa.id}-${hojeYmd()}`;
    try { if (localStorage.getItem(chaveDia)) return; } catch { /* ignore */ }
    const t = setTimeout(async () => {
      if (catchupRef.current) return; catchupRef.current = true;
      try {
        const { gerarRecorrenciasPendentes } = await import("./generator");
        const n = await gerarRecorrenciasPendentes(minhasRef.current, { id: pessoa.id!, nome: pessoa.nome || "—" });
        try { localStorage.setItem(chaveDia, "1"); } catch { /* ignore */ }
        if (n) console.info(`[tarefas] rotinas recuperadas: ${n}`);
      } catch (e) { console.error("[tarefas] catch-up de recorrência falhou:", e); }
    }, 3000);
    return () => clearTimeout(t);
  }, [pessoa?.id, pessoa?.nome]);

  // Tarefas do projeto filtrado
  useEffect(() => {
    if (tab !== "projeto" || !projetoFiltro) { setTarefasProjeto([]); return; }
    const u = ouvirTarefasDeProjeto(projetoFiltro, (ts) => setTarefasProjeto(semOrfasPrazo(ts)));
    return () => u();
  }, [tab, projetoFiltro]);

  // Lixeira
  useEffect(() => {
    if (tab !== "lixeira") return;
    const u = ouvirLixeira(setLixeira);
    return () => u();
  }, [tab]);

  // Todas as tarefas — ouve nas abas "Tudo" (todo mundo, filtrado por
  // visibilidade) e "Todas" (master). Só assina com a aba aberta.
  useEffect(() => {
    if (tab !== "todas" && tab !== "tudo") return;
    const u = ouvirTodasTarefas((ts) => setTodasTarefas(semOrfasPrazo(ts)));
    return () => u();
  }, [tab]);

  // Tarefas do projeto filtrado, restritas ao que a pessoa pode ver.
  const tarefasProjetoVisiveis = useMemo(
    () => tarefasProjeto.filter((t) => podeVerTarefa(t, projetos.find((p) => p.id === t.projetoId), pessoa)),
    [tarefasProjeto, projetos, pessoa],
  );

  // "Tudo" = tarefas de TODAS as pessoas que eu posso ver (não só as minhas).
  const todasTarefasVisiveis = useMemo(
    () => todasTarefas.filter((t) => podeVerTarefa(t, projetos.find((p) => p.id === t.projetoId), pessoa)),
    [todasTarefas, projetos, pessoa],
  );

  // `isMaster` reflete o USER REAL (não a pessoa impersonada). Permissão de
  // master pra usar AdminView/Lixeira/Ver-como vem da identidade autêntica.
  // Mas `pessoa` usada nos filtros de visibilidade É a impersonada — pra
  // simular o que ela vê.
  const isMaster = !!pessoaReal?.isMaster;
  // Enquanto o modal de detalhe está aberto, SEGURA a última tarefa conhecida.
  // Assim, se ela sair do filtro atual (ex.: eu troquei a ÁREA da tarefa dentro
  // do modal), o modal NÃO fecha — só some da lista quando eu fechar de fato.
  const detalheHeldRef = useRef<Tarefa | null>(null);
  const tarefaSelecionada = useMemo(() => {
    if (!detalheId) { detalheHeldRef.current = null; return null; }
    const found = [...minhas, ...tarefasProjeto, ...todasTarefas].find(t => t.id === detalheId);
    if (found) { detalheHeldRef.current = found; return found; }
    return detalheHeldRef.current?.id === detalheId ? detalheHeldRef.current : null;
  }, [detalheId, minhas, tarefasProjeto, todasTarefas]);

  // Projetos que esta pessoa pode ver na sidebar. Master vê todos;
  // demais veem só os com visibilidade "publico"/"escritorio", os de que
  // são donos, e aqueles em que estão na lista de usuariosAutorizados.
  // Subprojetos herdam: se o projeto pai não está visível, o sub também não.
  const projetosVisiveis = useMemo(
    () => projetos.filter(p => podeVerProjeto(p, pessoa)),
    [projetos, pessoa],
  );
  const idsProjetosVisiveis = useMemo(
    () => new Set(projetosVisiveis.map(p => p.id)),
    [projetosVisiveis],
  );
  const subprojetosVisiveis = useMemo(
    () => subprojetos.filter(s => idsProjetosVisiveis.has(s.projetoId)),
    [subprojetos, idsProjetosVisiveis],
  );

  // Gate de acesso: sem permissão "tarefas.verProprias" cai pra HomePage.
  // A permissão é POR RESTAURANTE — se o restaurante ativo não tem, mas OUTRO
  // dos restaurantes da pessoa tem, troca pra ele em vez de redirecionar (senão
  // a pessoa via o módulo no menu mas ele "piscava" e voltava pra Central).
  const ridsComTarefas = useMemo(
    () => (pessoaReal?.restaurantIds || []).filter(rid => canAcao(pessoaReal, rid, "tarefas", "verProprias", perfisAcesso)),
    [pessoaReal, perfisAcesso],
  );
  useEffect(() => {
    if (isMaster || !ridAtivo) return;
    if (!canAcaoRid("tarefas", "verProprias") && ridsComTarefas.length > 0 && !ridsComTarefas.includes(ridAtivo)) {
      setActiveId(ridsComTarefas[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ridAtivo, ridsComTarefas, isMaster]);
  // NÃO avalia o gate enquanto os perfis de acesso ainda estão carregando — senão
  // canAcao retorna false por um instante e o <Navigate> redireciona à toa (o
  // "pisca e volta pra Central"). Espera carregar pra decidir com dado real.
  if (perfisLoading || !pessoaReal) return null;
  const temAcessoTarefas = isMaster || (ridAtivo && canAcaoRid("tarefas", "verProprias"));
  if (!temAcessoTarefas && ridAtivo) {
    // Tem acesso em outro restaurante → aguarda a troca (não redireciona).
    if (ridsComTarefas.length > 0) return null;
    return <Navigate to="/" replace />;
  }

  // Ações fixas (na linha do seletor de visão): Nova tarefa + Gerenciar (master).
  const acoesHeader = (
    <div className="flex items-center gap-1.5 shrink-0">
      <div className="relative">
        <Button size="sm" onClick={() => setNovoMenuAberto((v) => !v)} title="Novo"><span className="sm:hidden inline-flex"><Plus size={16} /></span><span className="hidden sm:inline-flex items-center gap-1">+ Novo <ChevronDown size={13} /></span></Button>
        {novoMenuAberto && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setNovoMenuAberto(false)} />
            <div className="absolute right-0 mt-1 z-20 w-44 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-lg py-1 text-sm">
              <button type="button" onClick={() => { setNovoMenuAberto(false); setNovaAberta({}); }} className="w-full flex items-center gap-2 text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200"><ListTodo size={15} /> Nova tarefa</button>
              {podeCriarPrazo && <button type="button" onClick={() => { setNovoMenuAberto(false); setPrazoModal({ prazo: null }); }} className="w-full flex items-center gap-2 text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200"><AlarmClock size={15} /> Novo prazo</button>}
            </div>
          </>
        )}
      </div>
      {isMaster && (
        <div className="relative">
          <button type="button" onClick={() => setGerenciarMenuAberto((v) => !v)} title="Gerenciar" className="inline-flex items-center gap-1 text-xs font-medium px-2 sm:px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"><Settings size={14} /><span className="hidden sm:inline"> Gerenciar </span><ChevronDown size={13} className="hidden sm:inline" /></button>
          {gerenciarMenuAberto && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setGerenciarMenuAberto(false)} />
              <div className="absolute right-0 mt-1 z-20 w-60 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-lg py-1 text-sm">
                <div className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">Tarefas</div>
                <button type="button" onClick={() => { setGerenciarMenuAberto(false); setTab("todas"); }} className="w-full flex items-center gap-2 text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200"><Globe size={15} /> Todas as tarefas</button>
                <button type="button" onClick={() => { setGerenciarMenuAberto(false); setTab("lixeira"); }} className="w-full flex items-center gap-2 text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200"><Trash2 size={15} /> Lixeira</button>
                <button type="button" onClick={() => { setGerenciarMenuAberto(false); setTab("admin"); }} className="w-full flex items-center gap-2 text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200"><FolderKanban size={15} /> Áreas e projetos</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <PageContainer>

      {/* Banner "Visualizando como…" — só renderiza quando master ativou
          a impersonação. Indica claramente que o conteúdo abaixo é o que
          a outra pessoa veria, e dá saída rápida. */}
      {isViewingAs && viewingAsData && (
        <div className="mb-3 flex items-center gap-2 flex-wrap px-3 py-2 rounded-lg bg-amber-100 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          <Eye size={15} className="shrink-0" />
          <span>
            Visualizando como <strong>{viewingAsData.nome}</strong> (sem o bypass de master).
            O que ela enxerga no Gestor de Tarefas é o que aparece aqui.
          </span>
          <button
            type="button"
            onClick={() => setViewingAsId(null)}
            className="ml-auto text-amber-900 dark:text-amber-200 hover:underline font-medium"
          >
            ← voltar pro meu perfil
          </button>
        </div>
      )}

      {/* "Ver como…" saiu daqui — acessível pelo cadastro da Pessoa. */}

      {/* Layout 2 colunas no desktop: sidebar lateral leve (estilo Asana —
          Minhas tarefas no topo + lista de projetos como favoritos clicáveis)
          + área principal com tabs e views. Mobile colapsa: sidebar some,
          tabs ficam por cima. */}
      <div>
        <ProjetosTopBar
          tabAtual={tab}
          filtroTipo={filtroTipo}
          onFiltroTipo={setFiltroTipo}
          projetoFiltroAtual={tab === "projeto" ? projetoFiltro : ""}
          subFiltroAtual={subFiltro}
          minhasPendentes={minhas.filter(t => t.status !== "concluida" && t.status !== "cancelada").length}
          resumo={(() => {
            const arr = tab === "minhas" ? minhas : tab === "tudo" ? todasTarefasVisiveis : tab === "projeto" ? tarefasProjetoVisiveis : null;
            if (!arr) return undefined;
            const ativas = arr.filter(t => t.status !== "concluida" && t.status !== "cancelada").length;
            return `${arr.length} tarefa(s) · ${ativas} ativas`;
          })()}
          projetos={projetosVisiveis}
          subprojetos={subprojetosVisiveis}
          tarefasProjeto={tarefasProjeto}
          onAbrirMinhas={() => setTab("minhas")}
          onAbrirTudo={() => setTab("tudo")}
          onAbrirProjeto={(pid) => {
            if (tab === "projeto" && projetoFiltro === pid) { setTab("minhas"); setSubFiltro([]); }
            else { setTab("projeto"); setProjetoFiltro(pid); setSubFiltro([]); }
          }}
          onAbrirSubprojeto={(pid, sid) => {
            setTab("projeto");
            if (pid !== projetoFiltro) { setProjetoFiltro(pid); setSubFiltro([sid]); }
            else setSubFiltro(prev => prev.includes(sid) ? prev.filter(x => x !== sid) : [...prev, sid]);
          }}
        />

        <div className="min-w-0">

      {tab === "minhas" && (
        <div>
          {/* Título igual ao do ProjetoView, pra padronizar — "Minhas tarefas"
              é tratado conceitualmente como um pseudo-projeto: a caixa pessoal. */}
          {/* Uma linha só: busca … Calendário/Lista/Kanban + Nova tarefa + Gerenciar */}
          <div className="mb-4 flex items-center gap-x-3 gap-y-2 flex-wrap">
            {buscaInput}
            <div className="flex-1" />
            <div className="[&>div]:!mb-0"><ViewSwitcher value={viewMinhas} onChange={setViewMinhas} /></div>
            {/* No mobile+calendário o +/engrenagem vão pra frente do seletor de semana (dentro do CalendarioView), então some daqui. */}
            <div className={viewMinhas === "calendario" ? "hidden sm:block" : "contents"}>{acoesHeader}</div>
          </div>
          {viewMinhas === "calendario" && (
            <>
              <CalendarioView
                tarefas={filtroTipo === "prazos" ? [] : filtrar(minhas)}
                prazos={filtroTipo === "tarefas" ? [] : filtrarP(prazosMinhasVis)}
                onAbrirPrazo={abrirPrazo}
                projetos={projetos}
                subprojetos={subprojetos}
                onAbrir={setDetalheId}
                autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }}
                onNovaTarefaNoDia={(prazo) => setNovaAberta({ prazo })}
                onIdeiaNoDia={(i, prazo) => setNovaAberta({ titulo: i.titulo, descricao: i.descricao || "", prazo, puxando: { tipo: "ideia", id: i.id, titulo: i.titulo } })}
                acoes={acoesHeader}
              />
              <CaixaIdeiasFaixa
                rids={pessoa?.restaurantIds || []}
                ridAtivo={ridAtivo || ""}
                meId={pessoa?.id || ""}
                isMaster={!!pessoa?.isMaster}
                restaurants={restaurants}
                podePrivadas={!!pessoa?.isMaster || canAcaoRid("ideias", "privadas")}
                onVerTodas={() => setTab("ideias")}
                onVirarTarefa={(i) => setNovaAberta({ titulo: i.titulo, descricao: i.descricao || "", puxando: { tipo: "ideia", id: i.id, titulo: i.titulo } })}
              />
            </>
          )}
          {viewMinhas === "lista" && (
            <ListaUnificada
              tarefas={filtroTipo === "prazos" ? [] : filtrar(minhas)}
              prazos={filtroTipo === "tarefas" ? [] : filtrarP(prazosMinhasVis)}
              projetos={projetos}
              restaurants={restaurants}
              podeVerTipo={podeVerTipoPrazo}
              onAbrirTarefa={setDetalheId}
              onAbrirPrazo={abrirPrazo}
              onResolver={(p) => void resolverPrazoDireto(p)}
              onAgendar={(p) => void agendarPrazoDireto(p)}
            />
          )}
          {viewMinhas === "kanban" && (
            <KanbanView
              tarefas={filtrar(minhas)}
              projetos={projetos}
              autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }}
              onAbrir={setDetalheId}
            />
          )}
        </div>
      )}

      {tab === "tudo" && (
        <div>
          <div className="mb-4 flex items-center gap-x-3 gap-y-2 flex-wrap">
            {buscaInput}
            <div className="flex-1" />
            <div className="[&>div]:!mb-0"><ViewSwitcher value={viewMinhas} onChange={setViewMinhas} /></div>
            {/* No mobile+calendário o +/engrenagem vão pra frente do seletor de semana (dentro do CalendarioView), então some daqui. */}
            <div className={viewMinhas === "calendario" ? "hidden sm:block" : "contents"}>{acoesHeader}</div>
          </div>
          {viewMinhas === "calendario" && <CalendarioView tarefas={filtroTipo === "prazos" ? [] : filtrar(todasTarefasVisiveis)} prazos={filtroTipo === "tarefas" ? [] : filtrarP(prazosVis)} onAbrirPrazo={abrirPrazo} projetos={projetos} subprojetos={subprojetos} onAbrir={setDetalheId} autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }} onNovaTarefaNoDia={(prazo) => setNovaAberta({ prazo })} onIdeiaNoDia={(i, prazo) => setNovaAberta({ titulo: i.titulo, descricao: i.descricao || "", prazo, puxando: { tipo: "ideia", id: i.id, titulo: i.titulo } })} acoes={acoesHeader} />}
          {viewMinhas === "lista" && (
            <ListaUnificada
              tarefas={filtroTipo === "prazos" ? [] : filtrar(todasTarefasVisiveis)}
              prazos={filtroTipo === "tarefas" ? [] : filtrarP(prazosVis)}
              projetos={projetos}
              restaurants={restaurants}
              podeVerTipo={podeVerTipoPrazo}
              onAbrirTarefa={setDetalheId}
              onAbrirPrazo={abrirPrazo}
              onResolver={(p) => void resolverPrazoDireto(p)}
              onAgendar={(p) => void agendarPrazoDireto(p)}
            />
          )}
          {viewMinhas === "kanban" && <KanbanView tarefas={filtrar(todasTarefasVisiveis)} projetos={projetos} autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }} onAbrir={setDetalheId} />}
        </div>
      )}

      {tab === "ideias" && (
        <CaixaDeIdeias
          rids={pessoa?.restaurantIds || []}
          ridAtivo={ridAtivo || ""}
          meId={pessoa?.id || ""}
          isMaster={!!pessoa?.isMaster}
          restaurants={restaurants}
          podePrivadas={!!pessoa?.isMaster || canAcaoRid("ideias", "privadas")}
          onVoltar={() => setTab("minhas")}
          onVirarTarefa={(i) => setNovaAberta({ titulo: i.titulo, descricao: i.descricao || "", puxando: { tipo: "ideia", id: i.id, titulo: i.titulo } })}
        />
      )}

      {tab === "todas" && isMaster && (
        <div>
          <div className="mb-2.5 flex items-center gap-x-3 gap-y-2 flex-wrap">
            <h2 className="inline-flex items-center gap-1.5 text-base sm:text-xl font-bold text-gray-900 dark:text-gray-100"><Globe size={20} /> Todas as tarefas</h2>
            <span className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">{todasTarefas.length} tarefa(s) · {todasTarefas.filter(t => t.status !== "concluida" && t.status !== "cancelada").length} ativas</span>
            <button type="button" onClick={() => setTab("minhas")} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800">← Minhas</button>
            <div className="flex-1" />
            <div className="[&>div]:!mb-0"><ViewSwitcher value={viewMinhas} onChange={setViewMinhas} /></div>
          </div>
          <div className="mb-4 flex items-center gap-x-3 gap-y-2 flex-wrap">
            {buscaInput}
            <div className="flex-1" />
            {acoesHeader}
          </div>
          {viewMinhas === "calendario" && (
            <CalendarioView tarefas={filtrar(todasTarefas)} projetos={projetos} subprojetos={subprojetos} onAbrir={setDetalheId} autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }} onNovaTarefaNoDia={(prazo) => setNovaAberta({ prazo })} />
          )}
          {viewMinhas === "lista" && (
            <MinhasTarefasView tarefas={filtrar(todasTarefas)} projetos={projetos} subprojetos={subprojetos} onAbrir={setDetalheId} pessoaId={pessoa?.id || ""} pessoaNome={pessoa?.nome || ""} />
          )}
          {viewMinhas === "kanban" && (
            <KanbanView tarefas={filtrar(todasTarefas)} projetos={projetos} autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }} onAbrir={setDetalheId} />
          )}
        </div>
      )}

      {tab === "projeto" && (
        <>
          {/* Picker de projeto/sub no mobile — no desktop a sidebar lateral
              cuida disso, mas no mobile ela some (hidden md:block). */}
          <div className="md:hidden mb-3 grid grid-cols-1 gap-2">
            <select
              value={projetoFiltro}
              onChange={(e) => { setProjetoFiltro(e.target.value); setSubFiltro([]); }}
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
            >
              <option value="">— Escolha uma área —</option>
              {projetosVisiveis.map(p => (
                <option key={p.id} value={p.id}>{p.emoji || "📁"} {p.nome}</option>
              ))}
            </select>
            {projetoFiltro && (
              <select
                value={subFiltro[0] || ""}
                onChange={(e) => setSubFiltro(e.target.value ? [e.target.value] : [])}
                className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="">— Todos os projetos —</option>
                {subprojetosVisiveis
                  .filter(s => s.projetoId === projetoFiltro)
                  .map(s => (
                    <option key={s.id} value={s.id}>
                      {s.bloqueadoCriacaoManual ? "🔒 " : ""}{s.nome}
                    </option>
                  ))}
              </select>
            )}
          </div>

          <ProjetoView
            projetos={projetos}
            subprojetos={subprojetos}
            projetoFiltro={projetoFiltro}
            subFiltro={subFiltro}
            tarefas={filtrar(tarefasProjetoVisiveis)}
            onAbrir={setDetalheId}
            view={viewProjeto}
            onChangeView={setViewProjeto}
            autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }}
            onNovaTarefa={(opts) => setNovaAberta(opts)}
            acoes={acoesHeader}
            busca={buscaInput}
          />
        </>
      )}

      {tab === "admin" && isMaster && (
        <AdminView
          projetos={projetos}
          subprojetos={subprojetos}
          pessoaId={pessoa?.id || ""}
          onVoltar={() => setTab("minhas")}
        />
      )}

      {tab === "lixeira" && isMaster && (
        <LixeiraView
          tarefas={lixeira.filter(t => podeVerTarefa(t, projetos.find(p => p.id === t.projetoId), pessoa))}
          projetos={projetos}
          autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }}
        />
      )}

      {novaAberta && (
        <NovaTarefaModal
          onClose={() => setNovaAberta(null)}
          projetos={projetos}
          subprojetos={subprojetos}
          restaurantes={restaurants}
          pessoaId={pessoa?.id || ""}
          pessoaNome={pessoa?.nome || ""}
          prazoInicial={novaAberta.prazo}
          projetoIdInicial={novaAberta.projetoId}
          subprojetoIdInicial={novaAberta.subprojetoId}
          tituloInicial={novaAberta.titulo}
          descricaoInicial={novaAberta.descricao}
          puxandoInicial={novaAberta.puxando || null}
        />
      )}

        </div> {/* fecha .min-w-0 (área de conteúdo principal) */}
      </div> {/* fecha grid sidebar+content */}

      {tarefaSelecionada && (
        podeVerTarefa(tarefaSelecionada, projetos.find(p => p.id === tarefaSelecionada.projetoId), pessoa) ? (
          <DetalheModal
            tarefa={tarefaSelecionada}
            projetos={projetos}
            subprojetos={subprojetos}
            autor={{ id: pessoa?.id || "", nome: pessoa?.nome || "" }}
            onClose={() => setDetalheId(null)}
          />
        ) : (
          <SemPermissaoModal onClose={() => setDetalheId(null)} />
        )
      )}

      {prazoModal && <PrazoInline rid={ridAtivo || ""} prazo={prazoModal.prazo} modo={prazoModal.modo} onClose={() => setPrazoModal(null)} onResolver={(p) => void resolverPrazoDireto(p)} onAgendar={(p) => void agendarPrazoDireto(p)} onRenovarExp={(p, r) => void decidirExperiencia(p, r)} />}
      <input ref={laudoInputRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onLaudoEscolhido(f); }} />

    </PageContainer>
  );
}

