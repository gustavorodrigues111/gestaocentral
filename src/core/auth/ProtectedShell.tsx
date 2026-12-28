// Shell autenticado do admin — agrega todos os módulos do admin num
// chunk só, separado do bundle do site público.
//
// App.tsx importa este arquivo via React.lazy(). Assim quando um cliente
// final abre lobozo.com.br, NÃO baixa nenhum dos módulos admin (Pessoas,
// Escala, Freelas, etc) — economia de ~600KB no first paint do mobile.
//
// Quando admin acessa admin.planejamento.app, esse chunk é puxado via
// Suspense e o usuário vê o splash bege por ~200-400ms até carregar.

import { lazy, Suspense, useEffect, useState } from "react";
import { Lock, CircleHelp, Store, Tag, ClipboardList } from "lucide-react";
import { Routes, Route, Navigate, useParams, useNavigate, useLocation } from "react-router-dom";

// Portal novo (/novo) — casca nova sobre o mesmo banco, gated a Master. Lazy pra
// não entrar no bundle de quem não usa.
const NovoPortal = lazy(() => import("../../modules/novoPortal/NovoPortal"));
import { useAuth } from "./AuthContext";
import { useTelemetria } from "../telemetry/useTelemetria";
import { RestaurantProvider, useRestaurant } from "../restaurant/RestaurantContext";
import { isComandasKioskHost, isEtiquetasKioskHost, isAdminHost, isOperacionalHost } from "../restaurant/subdomain";
import { useFilaEtiquetasCaixa } from "../../modules/estoqueValidade/filaImpressao";
import { PessoasProvider } from "../pessoas/PessoasContext";
import { LoginScreen } from "./LoginScreen";
import { AppShell } from "../layout/AppShell";
import { getCascaPref } from "../layout/cascaPref";
import { HomePage } from "../layout/HomePage";
import { ModulePlaceholder } from "../layout/ModulePlaceholder";
import { PessoasPage } from "../../modules/pessoas/PessoasPage";
import { ConfiguracoesPage } from "../../modules/configuracoes/ConfiguracoesPage";
import { EscalaPage } from "../../modules/escala/EscalaPage";
import { FreelasPage } from "../../modules/freelas/FreelasPage";
import { GorjetasPage } from "../../modules/gorjetas/GorjetasPage";
import { Beneficios2Page } from "../../modules/beneficios2/Beneficios2Page";
import { ComunicadosPage } from "../../modules/comunicados/ComunicadosPage";
import { IdeiasPage } from "../../modules/ideias/IdeiasPage";
import { ReunioesPage } from "../../modules/reunioes/ReunioesPage";
import { TrilhaPage } from "../../modules/trilha/TrilhaPage";
import { OcorrenciasPage } from "../../modules/ocorrencias/OcorrenciasPage";
import { LenteEnxutaPage } from "../../modules/planoDeAcao/LenteEnxutaPage";
import { RotinasPage } from "../../modules/rotinas/RotinasPage";
import { ChecklistsPage } from "../../modules/checklists/ChecklistsPage";
import { ReservasPage } from "../../modules/reservas/ReservasPage";
import { RedesSociaisPage } from "../../modules/redes/RedesSociaisPage";
import { HorariosPage } from "../../modules/horarios/HorariosPage";
import { ContagensPage } from "../../modules/contagens/ContagensPage";
import { ComprasPage } from "../../modules/compras/ComprasPage";
import { AbastecimentoPage } from "../../modules/abastecimento/AbastecimentoPage";
import { RecebimentoPage } from "../../modules/recebimento/RecebimentoPage";
import { AtivosPage } from "../../modules/ativos/AtivosPage";
import { FechamentoCaixaPage } from "../../modules/fechamentoCaixa/FechamentoCaixaPage";
import { RegistrosPontoPage } from "../../modules/excecoes/RegistrosPontoPage";
import { AnalisePontoPage } from "../../modules/analisePonto/AnalisePontoPage";
import { AdmissaoPage } from "../../modules/admissao/AdmissaoPage";
import { ProcessoSeletivoPage } from "../../modules/processoSeletivo/ProcessoSeletivoPage";
import { EventosPage } from "../../modules/eventos/EventosPage";
import { SitesPage } from "../../modules/sites/SitesPage";
import { CardapioPage } from "../../modules/cardapio/CardapioPage";
import { UniformesPage } from "../../modules/uniformes/UniformesPage";
import { ArquiteturaPage } from "../../modules/arquitetura/ArquiteturaPage";
import { PropostasPage } from "../../modules/propostas/PropostasPage";
import { PtrpSyncPage } from "../../modules/ptrp/PtrpSyncPage";
import { PerfisAcessoPage } from "../../modules/perfisAcesso/PerfisAcessoPage";
import { PortalPage } from "../../modules/portalEmpregado/PortalPage";
import { TarefasPage } from "../../modules/tarefas/TarefasPage";
import { MapaProjetosPage } from "../../modules/mapaProjetos/MapaProjetosPage";
import { InvestimentosPage } from "../../modules/investimentos/InvestimentosPage";
import { WikiProcessosPage } from "../../modules/wikiProcessos/WikiProcessosPage";
import { ArquivosPage } from "../../modules/arquivos/ArquivosPage";
import { DocumentosPage } from "../../modules/documentos/DocumentosPage";
import { IaGovernancaPage } from "../../modules/iaGovernanca/IaGovernancaPage";
import { PaginasPage } from "../../modules/paginas/PaginasPage";
import { WhatsappPage } from "../../modules/whatsapp/WhatsappPage";
import { VendasPage } from "../../modules/vendas/VendasPage";
import { ComandasPage } from "../../modules/comandas/ComandasPage";
import { EncomendasPage } from "../../modules/encomendas/EncomendasPage";
import { ProducaoSispPage } from "../../modules/producaoSisp/ProducaoSispPage";
import { MusicaAmbientePage } from "../../modules/musicaAmbiente/MusicaAmbientePage";
import { AppsDownloadPage } from "../../modules/appsDownload/AppsDownloadPage";
import { PainelEstacoesPage } from "../../modules/painelEstacoes/PainelEstacoesPage";
import { PainelSalaoPage } from "../../modules/painelSalao/PainelSalaoPage";
import { RelatoriosVendasPage } from "../../modules/relatoriosVendas/RelatoriosVendasPage";
import { FaturasPage } from "../../modules/faturas/FaturasPage";
import { FolhasPage } from "../../modules/folhas/FolhasPage";
import { PrazosPage } from "../../modules/prazos/PrazosPage";
import { SegurancaPage } from "../../modules/seguranca/SegurancaPage";
import { AgentesPage } from "../../modules/agentes/AgentesPage";
import { CopilotoDpPage } from "../../modules/agentes/CopilotoDpPage";
import { ConectoresPage } from "../../modules/conectores/ConectoresPage";
import { EstoqueValidadePage } from "../../modules/estoqueValidade/EstoqueValidadePage";
import { FechamentoFinPage } from "../../modules/fechamentoFin/FechamentoFinPage";
import { FichasPage } from "../../modules/fichas/FichasPage";
import { ExamesPage } from "../../modules/exames/ExamesPage";
import { DemissaoPage } from "../../modules/demissao/DemissaoPage";
import { FerramentasCredenciaisPage } from "../../modules/ferramentasCredenciais/FerramentasCredenciaisPage";
import { ChatPage } from "../../modules/chat/ChatPage";
import { AvisosProvider } from "../../modules/chat/useAvisos";
import { PrimeiroAcesso } from "./PrimeiroAcesso";
import { canUse } from "./permissions";

// Exportado pra o portal novo (/novo) montar as mesmas páginas sem duplicar o
// switch. Props opcionais sobrescrevem os params da URL (quando montado fora da
// rota /r/:rid/:moduleId).
export function ModuleRouter({ moduleId: pModuleId, rid: pRid }: { moduleId?: string; rid?: string } = {}) {
  const params = useParams<{ moduleId: string; rid: string }>();
  const moduleId = pModuleId ?? params.moduleId;
  const rid = pRid ?? params.rid;
  const { activeId, setActiveId } = useRestaurant();
  const { pessoa } = useAuth();
  const tel = useTelemetria();

  // Sincroniza activeId no contexto com o :rid da URL (URL é source of truth).
  // Usa useEffect pra não disparar setState durante render.
  useEffect(() => {
    if (rid && rid !== activeId) setActiveId(rid);
  }, [rid, activeId, setActiveId]);

  // Telemetria de uso: marca a abertura do app (1x/sessão) e de cada módulo.
  useEffect(() => {
    tel.appOpen();
    if (moduleId) tel.view(moduleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId, rid]);

  // key força remount quando muda restaurante — limpa estado interno dos forms.
  const k = rid || "";
  switch (moduleId) {
    case "pessoas":       return <PessoasPage key={k} />;
    case "configuracoes": return <ConfiguracoesPage key={k} />;
    case "dadosEmpresa":  return <ConfiguracoesPage key={k} modo="dados" />;
    case "modulos":       return <ConfiguracoesPage key={k} modo="modulos" />;
    case "escala":        return <EscalaPage key={k} />;
    case "escalaPraticada": return <EscalaPage key={k} modo="praticada" />;
    case "freelas":       return <FreelasPage key={k} />;
    case "gorjetas":      return <GorjetasPage key={k} />;
    case "beneficios2":   return <Beneficios2Page key={k} />;
    case "comunicados":   return <ComunicadosPage key={k} />;
    case "ideias":        return <IdeiasPage key={k} />;
    case "reunioes":      return <ReunioesPage key={k} />;
    case "trilha":        return <TrilhaPage key={k} />;
    case "ocorrencias":   return <OcorrenciasPage key={k} />;
    case "planoDeAcao":   return <LenteEnxutaPage key={k} />;
    case "rotinas":       return <RotinasPage key={k} />;
    case "checklists":    return <ChecklistsPage key={k} />;
    case "reservas":      return <ReservasPage key={k} />;
    case "redes":         return <RedesSociaisPage key={k} />;
    case "horarios":      return <HorariosPage key={k} />;
    case "contagens":     return <ContagensPage key={k} />;
    case "compras":       return <ComprasPage key={k} />;
    case "abastecimento": return <AbastecimentoPage key={k} />;
    case "recebimento":   return <RecebimentoPage key={k} />;
    case "ativos":        return <AtivosPage key={k} />;
    case "estoqueValidade": return <EstoqueValidadePage key={k} />;
    case "fechamentoFin": return <FechamentoFinPage key={k} />;
    case "fechamentoCaixa": return <FechamentoCaixaPage key={k} />;
    case "excecoes":      return <RegistrosPontoPage key={k} />;
    case "analise-ponto": return <AnalisePontoPage key={k} />;
    case "ptrp":          return <PtrpSyncPage key={k} />;
    case "admissao":      return <AdmissaoPage key={k} />;
    case "processoSeletivo": return <ProcessoSeletivoPage key={k} />;
    case "eventos":       return <EventosPage key={k} />;
    case "sites":         return <SitesPage key={k} />;
    case "cardapio":      return <CardapioPage key={k} />;
    case "uniformes":     return <UniformesPage key={k} />;
    // Item único "Tarefas": o MODO vem do perfil de acesso. Perfil de Gestor
    // (permissão "tarefas") → avançado; perfil simplificado (só "planoDeAcao")
    // → lente enxuta. Master sempre avançado.
    case "tarefas":       return canUse(pessoa, rid || "", "tarefas") ? <TarefasPage key={k} /> : <LenteEnxutaPage key={k} />;
    case "mapaProjetos":  return <MapaProjetosPage key={k} />;
    case "investimentos": return <InvestimentosPage key={k} />;
    case "wikiProcessos": return <WikiProcessosPage key={k} />;
    case "arquivos":      return <ArquivosPage key={k} />;
    case "documentos": return <DocumentosPage key={k} />;
    case "iaGovernanca": return <IaGovernancaPage key={k} />;
    case "paginas":       return <PaginasPage key={k} />;
    case "whatsapp": return <WhatsappPage key={k} />;
    case "vendas":        return <VendasPage key={k} />;
    case "comandas":      return <ComandasPage key={k} />;
    case "encomendas":    return <EncomendasPage key={k} />;
    case "producaoSisp":  return <ProducaoSispPage key={k} />;
    case "musicaAmbiente": return <MusicaAmbientePage key={k} />;
    case "appsDownload": return <AppsDownloadPage key={k} />;
    case "painelEstacoes": return <PainelEstacoesPage key={k} />;
    case "relatoriosVendas": return <RelatoriosVendasPage key={k} />;
    case "faturas":       return <FaturasPage key={k} />;
    case "folhas":        return <FolhasPage key={k} />;
    case "prazos":        return <PrazosPage key={k} />;
    case "seguranca":     return <SegurancaPage key={k} />;
    case "agentes":       return <AgentesPage key={k} />;
    case "copilotoDp":    return <CopilotoDpPage key={k} />;
    case "conectores":    return <ConectoresPage key={k} />;
    case "fichas":        return <FichasPage key={k} />;
    case "exames":        return <ExamesPage key={k} />;
    case "demissao":      return <DemissaoPage key={k} />;
    case "ferramentasCredenciais": return <FerramentasCredenciaisPage key={k} />;
    case "chat":          return <ChatPage key={k} />;
    default:              return <ModulePlaceholder key={k} />;
  }
}

export function ProtectedShell() {
  const { fbUser, pessoa, pessoaReal, isImpersonating, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-gray-500">
        Carregando...
      </div>
    );
  }
  if (!fbUser) return <LoginScreen />;
  if (!pessoa) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 text-center">
        <div>
          <div className="flex justify-center mb-3 text-gray-400"><Lock size={36} /></div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Conta não vinculada</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2 max-w-sm">
            Sua conta {fbUser.email} foi autenticada, mas não tem registro de Pessoa no sistema.
            Peça pro administrador criar seu cadastro.
          </p>
        </div>
      </div>
    );
  }

  // Primeiro acesso: quem entrou com senha inicial precisa confirmar CPF +
  // criar nova senha antes de usar o app. (Master impersonando não cai aqui.)
  if (pessoaReal?.mustTrocarSenha && !isImpersonating) {
    return <PrimeiroAcesso pessoa={pessoaReal} />;
  }

  // KIOSK do PDV (comandas.planejamento.app): abre SÓ o módulo Comandas, sem
  // menu nem rotas dos demais módulos. A segurança real continua nas permissões
  // da pessoa — use uma conta de PDV com só a permissão de Comandas.
  if (isComandasKioskHost()) {
    return (
      <RestaurantProvider>
        <ComandasKioskShell />
      </RestaurantProvider>
    );
  }

  // KIOSK das ETIQUETAS (maquininha Sunmi): abre SÓ Controles de Validades >
  // Etiquetas, sem admin. A segurança continua nas permissões da pessoa.
  if (isEtiquetasKioskHost()) {
    return (
      <RestaurantProvider>
        <EtiquetasKioskShell />
      </RestaurantProvider>
    );
  }

  // Superfície do portal novo, decidida pelo HOST (admin. = Administrativo,
  // operacional. = Operacional). O caminho /novo segue valendo pra teste local
  // (default adm; ?surface=op força o Operacional).
  const novoSurface: "adm" | "op" | null =
    isOperacionalHost() ? "op"
    : isAdminHost() ? "adm"
    : window.location.pathname.startsWith("/novo")
      ? (new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get("surface") === "op" ? "op" : "adm")
      : null;

  // Toggle de casca do MASTER (transição v1 → v2): se o master escolheu "v1" no
  // menu do usuário, cai no admin legado mesmo no host admin. Só afeta o master
  // (os outros seguem o rollout de betaNovaUI). Ver core/layout/cascaPref.ts.
  const prefereV1 = pessoa.isMaster && getCascaPref() === "v1";

  return (
    <RestaurantProvider>
      <SubdomainGuard>
        <PessoasProvider>
        <AvisosProvider>
        {/* Portal novo: Master SEMPRE + pessoas liberadas por rollout
            (pessoa.betaNovaUI.adm/op), dentro dos mesmos provedores (reusa o
            cache de pessoas) e FORA do AppShell (chrome próprio). Quem não está
            liberado nesses hosts/rotas cai no app normal (V1). Montamos sob um
            contexto de rota fixo "/novo" pra os módulos legados resolverem o
            :rid via <Routes location> sem tela branca (ver NovoPortal). */}
        {novoSurface && !prefereV1 && (pessoa.isMaster || !!pessoa.betaNovaUI?.[novoSurface]) ? (
          <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-sm text-gray-500">Carregando portal novo…</div>}>
            <Routes location="/novo">
              <Route path="/novo/*" element={<NovoPortal lockSurface={novoSurface} />} />
            </Routes>
          </Suspense>
        ) : (
        <AppShell>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/arquitetura" element={<ArquiteturaPage />} />
            <Route path="/propostas" element={<PropostasPage />} />
            <Route path="/ptrp" element={<PtrpSyncPage />} />
            <Route path="/perfis" element={<PerfisAcessoPage />} />
            <Route path="/portal/:rid" element={<PortalPage />} />
            <Route path="/portal/:rid/:tab" element={<PortalPage />} />
            <Route path="/r/:rid/painel" element={<PainelSalaoPage />} />
            <Route path="/r/:rid/:moduleId" element={<ModuleRouter />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppShell>
        )}
        </AvisosProvider>
        </PessoasProvider>
      </SubdomainGuard>
    </RestaurantProvider>
  );
}

// Shell do KIOSK de PDV: trava o app no módulo Comandas do restaurante ativo
// (ou o 1º que a pessoa acessa). Sem menu, sem outras rotas. Monta a rota
// /r/<rid>/comandas que o ComandasPage espera (ele lê o rid do param).
function ComandasKioskShell() {
  const { restaurants, activeId, setActiveId, loading } = useRestaurant();
  const { signOut, pessoa } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  // Restaurante escolhido pro PDV (lembrado por dispositivo). Com 1 só, usa direto.
  const [escolhido, setEscolhido] = useState<string | null>(() => { try { return localStorage.getItem("comandas_kiosk_rid"); } catch { return null; } });
  // Nonce pra "voltar pra home" do módulo ativo (remonta a página). Declarado
  // AQUI, antes de qualquer early return — hooks não podem ser condicionais.
  const [homeN, setHomeN] = useState(0);
  const escolhidoValido = escolhido && restaurants.some((r) => r.id === escolhido) ? escolhido : null;
  const rid = restaurants.length === 1 ? restaurants[0].id : (escolhidoValido || "");

  // Mantém o contexto (nome/logo) alinhado com o restaurante do kiosk.
  useEffect(() => { if (rid && activeId !== rid) setActiveId(rid); }, [rid, activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fila central de etiquetas: no app do caixa (Electron), escuta os pedidos de
  // impressão vindos de outros dispositivos e imprime na impressora daqui.
  const fila = useFilaEtiquetasCaixa(rid);

  const escolher = (id: string) => { try { localStorage.setItem("comandas_kiosk_rid", id); } catch { /* */ } setEscolhido(id); setActiveId(id); nav(`/r/${id}/comandas`, { replace: true }); };
  const trocar = () => { try { localStorage.removeItem("comandas_kiosk_rid"); } catch { /* */ } setEscolhido(null); nav("/", { replace: true }); };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-sm text-gray-500">Carregando PDV…</div>;

  if (restaurants.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 text-center bg-gray-50 dark:bg-gray-950">
        <div className="max-w-sm">
          <div className="flex justify-center mb-3 text-gray-400"><Lock size={40} /></div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Sem restaurante pra operar</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">Esta conta não tem acesso a nenhum restaurante com o PDV. Peça pro administrador liberar, ou entre com a conta certa.</p>
          <button onClick={() => void signOut()} className="mt-4 px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 dark:border-gray-700">Sair</button>
        </div>
      </div>
    );
  }

  // Multi-restaurante sem escolha → seletor.
  if (!rid) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 bg-gray-50 dark:bg-gray-950">
        <div className="w-full max-w-sm">
          <div className="text-center mb-4">
            <div className="flex justify-center mb-2 text-indigo-500"><Store size={36} /></div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Qual restaurante?</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Escolha onde você vai operar o PDV.</p>
          </div>
          <div className="space-y-2">
            {restaurants.map((r) => (
              <button key={r.id} onClick={() => escolher(r.id)} className="w-full flex items-center gap-2.5 px-4 h-14 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 font-bold text-gray-900 dark:text-gray-100 hover:border-indigo-300 dark:hover:border-indigo-700 text-left">
                <Store size={18} className="text-indigo-500 shrink-0" /> <span className="truncate">{r.nome}</span>
              </button>
            ))}
          </div>
          <button onClick={() => void signOut()} className="mt-4 w-full text-sm text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">Sair</button>
        </div>
      </div>
    );
  }

  // No caixa, além do Comandas, dá acesso às Etiquetas de Validade (mesmo login/
  // estação, mesma origem) — assim o app do caixa emite e gerencia etiquetas e,
  // no app Electron, imprime direto na impressora USB (ponte de etiqueta).
  // Respeita os módulos ligados/desligados por loja (Configurações → Módulos):
  // se a loja desativou Etiquetas/Checklists, some do PDV (mesmo pro master).
  const modsAtivos = restaurants.find((r) => r.id === rid)?.modulosAtivos || [];
  const podeValidade = !!rid && canUse(pessoa, rid, "estoqueValidade") && modsAtivos.includes("estoqueValidade");
  const podeChecklists = !!rid && canUse(pessoa, rid, "checklists") && modsAtivos.includes("checklists");
  // Launcher de módulos do painel da loja. Cada app aparece se a CONTA do caixa
  // tem a permissão dele (vínculo = permissão da pessoa, cadastrada no app admin).
  // Pra crescer (WhatsApp, Música…), basta adicionar um item aqui.
  // Cor por módulo (classes LITERAIS p/ o Tailwind não podar): ativo = cheio,
  // inativo = tinta leve, tela = tingimento de fundo da cor do módulo ativo.
  const COR = {
    comandas:   { ativo: "bg-violet-600 text-white border-violet-600", inativo: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/30 dark:text-violet-300 dark:border-violet-900/50", tela: "bg-violet-50/50 dark:bg-violet-950/20" },
    etiquetas:  { ativo: "bg-sky-600 text-white border-sky-600",       inativo: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/30 dark:text-sky-300 dark:border-sky-900/50",             tela: "bg-sky-50/50 dark:bg-sky-950/20" },
    checklists: { ativo: "bg-rose-600 text-white border-rose-600",     inativo: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-900/50",         tela: "bg-rose-50/50 dark:bg-rose-950/20" },
  } as const;
  const apps: { id: keyof typeof COR; label: string; icon: React.ReactNode; path: string; visivel: boolean; ativo: boolean }[] = [
    { id: "comandas", label: "Comandas", icon: <Store size={15} />, path: `/r/${rid}/comandas`, visivel: true, ativo: loc.pathname.includes("/comandas") },
    { id: "etiquetas", label: "Etiquetas", icon: <Tag size={15} />, path: `/r/${rid}/estoqueValidade`, visivel: podeValidade, ativo: loc.pathname.includes("/estoqueValidade") },
    { id: "checklists", label: "Checklists", icon: <ClipboardList size={15} />, path: `/r/${rid}/checklists`, visivel: podeChecklists, ativo: loc.pathname.includes("/checklists") },
  ];
  const appsVisiveis = apps.filter((a) => a.visivel);
  const appAtivo = appsVisiveis.find((a) => a.ativo) || appsVisiveis[0];
  const telaTint = appAtivo ? COR[appAtivo.id].tela : "bg-gray-50 dark:bg-gray-950";
  // Clicar no módulo ATIVO volta pra home dele (remonta a página = fecha detalhe
  // de comanda / checklist aberto). Clicar em outro módulo navega normal.
  // (homeN é declarado no topo, antes dos early returns — hook não pode ser condicional.)
  const clicarApp = (a: typeof apps[number]) => { if (a.ativo) setHomeN((n) => n + 1); else nav(a.path); };
  return (
    <div className={`min-h-screen transition-colors ${telaTint}`}>
      {/* Moldura central (o kiosk não tem o <main> do AppShell que dá margem) */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4">
        {appsVisiveis.length > 1 && (
          <div className="flex gap-2 mb-3">
            {appsVisiveis.map((a) => (
              <button key={a.id} onClick={() => clicarApp(a)} className={`flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-2 rounded-xl text-sm font-bold border shadow-sm ${a.ativo ? COR[a.id].ativo : COR[a.id].inativo}`}>{a.icon} {a.label}</button>
            ))}
          </div>
        )}
        {fila.ativo && (fila.imprimindo || fila.pendentes > 0 || fila.ultimoErro) && (
          <div className={`mb-3 text-xs rounded-lg px-3 py-2 flex items-center gap-2 ${fila.ultimoErro ? "bg-rose-50 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"}`}>
            <Tag size={14} className="shrink-0" />
            {fila.ultimoErro
              ? <span>Fila de etiquetas: {fila.ultimoErro}</span>
              : fila.imprimindo
              ? <span>Imprimindo etiqueta da fila…</span>
              : <span>{fila.pendentes} etiqueta{fila.pendentes > 1 ? "s" : ""} na fila pra imprimir.</span>}
          </div>
        )}
        <Routes>
          <Route path="/r/:rid/comandas" element={<ComandasPage key={homeN} onLogout={() => void signOut()} onSwitchRestaurant={restaurants.length > 1 ? trocar : undefined} />} />
          {podeValidade && <Route path="/r/:rid/estoqueValidade" element={<EstoqueValidadePage key={homeN} />} />}
          {podeChecklists && <Route path="/r/:rid/checklists" element={<ChecklistsPage key={homeN} soCaixa />} />}
          <Route path="*" element={<Navigate to={`/r/${rid}/comandas${typeof window !== "undefined" ? window.location.search : ""}`} replace />} />
        </Routes>
      </div>
    </div>
  );
}

// Shell do KIOSK das ETIQUETAS (maquininha Sunmi): trava o app em Controles de
// Validades > Etiquetas do restaurante ativo (ou o 1º que a pessoa acessa).
// Sem menu, sem outras rotas. A EstoqueValidadePage já abre em modo kiosk.
function EtiquetasKioskShell() {
  const { restaurants, activeId, setActiveId, loading } = useRestaurant();
  const { signOut, pessoa } = useAuth();
  const nav = useNavigate();
  const [escolhido, setEscolhido] = useState<string | null>(() => { try { return localStorage.getItem("etiq_kiosk_rid"); } catch { return null; } });
  useEffect(() => { const h = () => { try { setEscolhido(localStorage.getItem("etiq_kiosk_rid")); } catch { /* */ } }; window.addEventListener("etiq-kiosk-rid", h); return () => window.removeEventListener("etiq-kiosk-rid", h); }, []);
  const escolhidoValido = escolhido && restaurants.some((r) => r.id === escolhido) ? escolhido : null;
  const rid = restaurants.length === 1 ? restaurants[0].id : (escolhidoValido || "");
  useEffect(() => { if (rid && activeId !== rid) setActiveId(rid); }, [rid, activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const escolher = (id: string) => { try { localStorage.setItem("etiq_kiosk_rid", id); } catch { /* */ } setEscolhido(id); setActiveId(id); nav(`/r/${id}/estoqueValidade`, { replace: true }); };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-sm text-gray-500">Carregando…</div>;

  if (restaurants.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 text-center bg-gray-50 dark:bg-gray-950">
        <div className="max-w-sm">
          <div className="flex justify-center mb-3 text-gray-400"><Lock size={40} /></div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Sem restaurante pra operar</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">Esta conta não tem acesso a nenhum restaurante. Peça pro administrador liberar, ou entre com a conta certa.</p>
          <button onClick={() => void signOut()} className="mt-4 px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 dark:border-gray-700">Sair</button>
        </div>
      </div>
    );
  }

  if (!rid) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 bg-gray-50 dark:bg-gray-950">
        <div className="w-full max-w-sm">
          <div className="text-center mb-4">
            <div className="flex justify-center mb-2 text-indigo-500"><Tag size={36} /></div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Qual restaurante?</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Escolha onde vai emitir etiquetas.</p>
          </div>
          <div className="space-y-2">
            {restaurants.map((r) => (
              <button key={r.id} onClick={() => escolher(r.id)} className="w-full flex items-center gap-2.5 px-4 h-14 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 font-bold text-gray-900 dark:text-gray-100 hover:border-indigo-300 dark:hover:border-indigo-700 text-left">
                <Tag size={18} className="text-indigo-500 shrink-0" /> <span className="truncate">{r.nome}</span>
              </button>
            ))}
          </div>
          <button onClick={() => void signOut()} className="mt-4 w-full text-sm text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">Sair</button>
        </div>
      </div>
    );
  }

  const podeValidade = !!rid && canUse(pessoa, rid, "estoqueValidade");
  if (!podeValidade) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 text-center bg-gray-50 dark:bg-gray-950">
        <div className="max-w-sm">
          <div className="flex justify-center mb-3 text-gray-400"><Lock size={40} /></div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Sem acesso às Etiquetas</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">Esta conta não tem permissão de Controles de Validades neste restaurante.</p>
          <button onClick={() => void signOut()} className="mt-4 px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 dark:border-gray-700">Sair</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <div className="max-w-3xl mx-auto px-3 sm:px-5 py-4">
        <Routes>
          <Route path="/r/:rid/estoqueValidade" element={<EstoqueValidadePage />} />
          <Route path="*" element={<Navigate to={`/r/${rid}/estoqueValidade`} replace />} />
        </Routes>
      </div>
    </div>
  );
}

// Quando o user entra via subdomain (ex: lobozo.planejamento.app), guarda
// se o restaurante existe e se a pessoa tem acesso. Caso contrário,
// mostra tela amigável em vez de derrubar todo o app.
function SubdomainGuard({ children }: { children: React.ReactNode }) {
  const { subdomain, subdomainLocked, subdomainExists, loading, restaurants } = useRestaurant();

  if (!subdomain) return <>{children}</>;
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-gray-500">
        Carregando...
      </div>
    );
  }
  if (!subdomainLocked || restaurants.length === 0) {
    // Distingue 2 cenários:
    //   (a) subdomainExists = false → endereço não bate com nenhum restaurante
    //   (b) subdomainExists = true  → restaurante existe mas pessoa não tem acesso
    const enderecoErrado = !subdomainExists;
    return (
      <div className="min-h-screen flex items-center justify-center px-4 text-center bg-gray-50 dark:bg-gray-950">
        <div className="max-w-md bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-8 shadow-sm">
          <div className="flex justify-center mb-3 text-gray-400">{enderecoErrado ? <CircleHelp size={48} /> : <Lock size={48} />}</div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 mb-2">
            {enderecoErrado
              ? "Endereço não encontrado"
              : `Sem acesso a ${subdomain}`}
          </h2>
          {enderecoErrado ? (
            <>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                <strong>{subdomain}.planejamento.app</strong> não está vinculado a nenhum
                restaurante. Verifique se o endereço está certo.
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-500 mt-3">
                Não sabe o endereço do seu restaurante? Peça pro administrador.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Sua conta está logada, mas <strong>não tem permissão</strong> nesse restaurante.
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-500 mt-3">
                Peça pro administrador do restaurante verificar seu vínculo,
                ou faça logout e entre com a conta certa.
              </p>
            </>
          )}
          <a
            href="https://planejamento.app"
            className="inline-block mt-5 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors"
          >
            ← Voltar pra planejamento.app
          </a>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

// Default export pro React.lazy() pegar
export default ProtectedShell;
