// Login por QR do Comandas (acesso compartilhado dos garçons, sem senha).
//
// O garçom abre o link do QR (comandas.planejamento.app/?qrlogin=<rid>.<token>).
// O aparelho entra ANÔNIMO numa 2ª instância do Firebase (a primária fica
// deslogada, então a tela de login não sai do ar), cria um pedido em
// `pareamentosMaquina` com o próprio uid anônimo + o token do QR. A Cloud
// Function valida o token contra `comandasQrAcesso/{rid}` (secret só legível no
// servidor), cunha um custom token da CONTA DE MÁQUINA e grava no doc. O
// aparelho (dono do doc) lê o token e faz signInWithCustomToken na instância
// PRIMÁRIA → fica logado como a conta compartilhada do Comandas (só-comandas).
// Revogação: o master gera um QR novo (troca o token da config) e o antigo para.
import { initializeApp, deleteApp } from "firebase/app";
import { getAuth, signInAnonymously, signInWithCustomToken } from "firebase/auth";
import { getFirestore, addDoc, collection, onSnapshot } from "firebase/firestore";
import { initializeAppCheck, ReCaptchaV3Provider } from "firebase/app-check";
import { app, auth as primaryAuth } from "../firebase/config";

function deviceIdLocal(): string {
  try {
    let id = localStorage.getItem("etiq_device_id");
    if (!id) { id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; localStorage.setItem("etiq_device_id", id); }
    return id;
  } catch { return "dev_tmp"; }
}

// Lê o parâmetro do QR da URL (?qrlogin=<rid>.<token>). Retorna null se ausente/inválido.
export function lerQrLoginDaUrl(): { rid: string; token: string } | null {
  try {
    const raw = new URLSearchParams(window.location.search).get("qrlogin");
    if (!raw) return null;
    const i = raw.indexOf(".");
    if (i <= 0) return null;
    const rid = raw.slice(0, i).trim();
    const token = raw.slice(i + 1).trim();
    if (!rid || !token) return null;
    return { rid, token };
  } catch { return null; }
}

// Remove o parâmetro do QR da URL (pra não ficar o secret na barra/histórico).
export function limparQrLoginDaUrl(): void {
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete("qrlogin");
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  } catch { /* ignore */ }
}

export type QrLoginOpts = {
  onErro: (msg: string) => void;
  onSucesso: () => void;   // já logou na instância primária
};

/** Executa o login por QR. Retorna uma função pra cancelar. */
export async function loginPorQr(rid: string, token: string, opts: QrLoginOpts): Promise<() => void> {
  const secApp = initializeApp(app.options, `qr-${Date.now()}`);
  let unsub: (() => void) | null = null;
  let encerrado = false;
  const limpar = async () => {
    if (unsub) { unsub(); unsub = null; }
    try { await deleteApp(secApp); } catch { /* ok */ }
  };
  const cancelar = () => { if (!encerrado) { encerrado = true; void limpar(); } };

  try {
    const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY;
    if (siteKey) { try { initializeAppCheck(secApp, { provider: new ReCaptchaV3Provider(siteKey), isTokenAutoRefreshEnabled: false }); } catch { /* ok */ } }

    const secAuth = getAuth(secApp);
    try {
      await signInAnonymously(secAuth);
    } catch (e) {
      const code = (e as { code?: string })?.code || "";
      await limpar();
      if (code === "auth/operation-not-allowed") opts.onErro("O 'Login anônimo' não está ligado no Firebase. Avise o suporte.");
      else opts.onErro("Não consegui iniciar o acesso. Verifique a internet.");
      return cancelar;
    }
    const anonUid = secAuth.currentUser?.uid || "";

    const secDb = getFirestore(secApp);
    const ref = await addDoc(collection(secDb, "pareamentosMaquina"), {
      anonUid, deviceId: deviceIdLocal(), status: "aguardando",
      qrToken: token, qrRid: rid, criadoEm: new Date().toISOString(),
    });
    if (encerrado) { await limpar(); return cancelar; }

    unsub = onSnapshot(ref, async (snap) => {
      const dd = snap.data() as { status?: string; customToken?: string; rid?: string; erro?: string } | undefined;
      if (!dd || encerrado) return;
      if (dd.status === "pronto" && dd.customToken) {
        encerrado = true;
        if (unsub) { unsub(); unsub = null; }
        try {
          try { localStorage.setItem("comandas_kiosk_rid", dd.rid || rid); } catch { /* sem storage */ }
          await signInWithCustomToken(primaryAuth, dd.customToken);
          await limpar();
          opts.onSucesso();
        } catch {
          await limpar();
          opts.onErro("Não deu pra entrar com este QR (pode ter expirado). Peça um QR novo.");
        }
      } else if (dd.status === "erro") {
        encerrado = true;
        await limpar();
        opts.onErro(dd.erro || "Falha no acesso por QR.");
      }
    }, async () => { encerrado = true; await limpar(); opts.onErro("Erro ao acompanhar o acesso."); });

    return cancelar;
  } catch (e) {
    await limpar();
    opts.onErro(e instanceof Error ? e.message : "Falha no acesso por QR.");
    return cancelar;
  }
}
