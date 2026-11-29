import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useParams } from "react-router-dom";
import { AuthProvider, useAuth } from "./core/auth/AuthContext";
import { SignupScreen } from "./core/auth/SignupScreen";
import { WelcomePage } from "./core/layout/WelcomePage";
import { isWelcomePageHost } from "./core/restaurant/subdomain";
import { AdmissaoPublicaPage } from "./modules/admissao/AdmissaoPublicaPage";
import { ContagemPublicaPage } from "./modules/contagens/ContagemPublicaPage";
import { EventosPublicaPage } from "./modules/eventos/EventosPublicaPage";
import { TrabalhePublicaPage } from "./modules/sites/TrabalhePublicaPage";
import { VagasPublicaPage, VagaCandidaturaPage } from "./modules/processoSeletivo/VagasPublicaPage";
import { ReservasPublicaPage } from "./modules/sites/ReservasPublicaPage";
import { PoliticaPrivacidadePage } from "./modules/sites/PoliticaPrivacidadePage";
import { PrivacidadePlataformaPage } from "./modules/sites/PrivacidadePlataformaPage";
import { ExcluirDadosPage } from "./modules/sites/ExcluirDadosPage";
import { SitePublicaPage } from "./modules/sites/SitePublicaPage";
import { CardapioRedirect } from "./modules/sites/CardapioRedirect";
import { getSlugFromHost, isKnownNonSiteHost, resolveSlugFromHost } from "./modules/sites/shared/customDomain";
import { SitePreviewPage } from "./modules/sites/SitePreviewPage";
import { CardapioPdfPrintPage } from "./modules/sites/CardapioPdfPrintPage";
import { HostedPagePublic } from "./modules/paginas/HostedPagePublic";
import { PainelEstacaoPage } from "./modules/painelSalao/PainelEstacaoPage";

// ProtectedShell (admin) carregado sob demanda — não vai no bundle do
// site público. Quando o cliente final acessa lobozo.com.br, esse chunk
// nem é baixado, economizando ~600KB de JS. O Suspense fallback (splash
// bege) só aparece pra quem cai no admin/login.
const ProtectedShell = lazy(() => import("./core/auth/ProtectedShell"));

function HostedPageRoute() {
  const { slug } = useParams<{ slug: string }>();
  return <HostedPagePublic slug={slug || ""} />;
}

function PublicSignup() {
  const { fbUser, loading } = useAuth();
  if (loading) return null;
  if (fbUser) return <Navigate to="/" replace />;
  return <SignupScreen />;
}

// Splash bege enquanto o chunk do admin carrega (uma única vez por sessão)
function ShellSuspenseFallback() {
  return (
    <div style={{
      minHeight: "100vh",
      display: "flex", alignItems: "center", justifyContent: "center",
      backgroundColor: "#f7f3e9",
      color: "#666", fontFamily: "system-ui", fontSize: 13,
    }}>
      Carregando admin...
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/signup" element={<PublicSignup />} />
          {/* Página pública de admissão — sem auth, validação por token+email */}
          <Route path="/admissao/:token" element={<AdmissaoPublicaPage />} />
          {/* Contagem por link público — sem login, valida por token */}
          <Route path="/contar/:token" element={<ContagemPublicaPage />} />
          <Route path="/eventos/:rid" element={<EventosPublicaPage />} />
          <Route path="/trabalhe/:rid" element={<TrabalhePublicaPage />} />
          <Route path="/vagas/:rid" element={<VagasPublicaPage />} />
          <Route path="/vaga/:rid/:vagaId" element={<VagaCandidaturaPage />} />
          <Route path="/reservas/:rid" element={<ReservasPublicaPage />} />
          {/* Painel do Salão — estação de parede, sem login (valida por código de estação) */}
          <Route path="/painel-estacao" element={<PainelEstacaoPage />} />
          <Route path="/politica/:slug" element={<PoliticaPrivacidadePage />} />
          {/* Política de privacidade da plataforma (usada pra publicar o app do WhatsApp na Meta) */}
          <Route path="/privacidade" element={<PrivacidadePlataformaPage />} />
          <Route path="/r/excluir-dados/:rid" element={<ExcluirDadosPage />} />
          <Route path="/cardapio-pdf/:rid" element={<CardapioPdfPrintPage />} />
          <Route path="/site/:slug" element={<SitePublicaPage />} />
          <Route path="/site-preview/:rid" element={<SitePreviewPage />} />
          {/* Páginas hospedadas (HTML avulso do master) — planejamento.app/pages/<slug> */}
          <Route path="/pages/:slug" element={<HostedPageRoute />} />
          <Route path="*" element={<RootOrShell />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

// Resolução do host raiz:
//   1) Domínio próprio de restaurante (lobozo.com.br, etc) → SitePublicaPage
//      direto, sem precisar de path /site/<slug>.
//   2) planejamento.app / www.planejamento.app → tela de boas-vindas.
//   3) admin.planejamento.app (ou qualquer outro) → app normal (login admin).
function RootOrShell() {
  // 1) Fast-path síncrono: mapa fixo (lobozo, sororoca…). Instantâneo.
  const slugFixo = getSlugFromHost();
  // 2) Config-driven: pra hosts desconhecidos (nem admin, nem mapa fixo),
  //    resolve host→slug no Firestore. `undefined` = ainda resolvendo.
  const [slugDin, setSlugDin] = useState<string | null | undefined>(
    slugFixo ? slugFixo : (isKnownNonSiteHost() ? null : undefined),
  );
  useEffect(() => {
    if (slugDin !== undefined) return;   // já resolvido (fixo/admin) ou não precisa
    let vivo = true;
    resolveSlugFromHost().then((s) => { if (vivo) setSlugDin(s ?? null); });
    return () => { vivo = false; };
  }, [slugDin]);

  // Enquanto resolve um domínio desconhecido, splash curto (evita piscar o admin).
  if (slugDin === undefined) return <ShellSuspenseFallback />;

  const slugDoHost = slugDin;
  if (slugDoHost) {
    // Domínio próprio. Raiz → site; sub-path (ex: /cardapio, /eventos, /reservas)
    // → resolve o atalho (PDF do cardápio, página de eventos/reservas) ou cai no site.
    const sub = window.location.pathname.replace(/^\/+|\/+$/g, "");
    if (sub === "vagas") return <VagasPublicaPage slugFromHost={slugDoHost} />;
    if (sub) return <CardapioRedirect slug={slugDoHost} sub={sub} />;
    return <SitePublicaPage slugFromHost={slugDoHost} />;
  }
  if (isWelcomePageHost()) return <WelcomePage />;
  return (
    <Suspense fallback={<ShellSuspenseFallback />}>
      <ProtectedShell />
    </Suspense>
  );
}

export default App;
