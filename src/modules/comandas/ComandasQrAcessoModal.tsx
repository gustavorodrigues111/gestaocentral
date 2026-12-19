// Modal (master) pra gerar/mostrar o QR de acesso compartilhado do Comandas.
// Fluxo: cria uma CONTA DE MÁQUINA (sem senha útil — só entra por custom token),
// vincula um Perfil "Comandas — Operação" (só ver+operar) e grava um token
// secreto em comandasQrAcesso/{rid}. O QR aponta pro kiosk com rid.token; o
// garçom escaneia e entra (ver qrLoginComandas.ts). "Gerar novo" revoga o antigo.
import { useEffect, useState, useCallback } from "react";
import QRCode from "qrcode";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { provisionarAcesso, gerarSenhaInicial } from "../../core/auth/provisionar";
import { X, Loader2, RefreshCw, QrCode as QrIcon, Copy, Check } from "lucide-react";

const KIOSK_ORIGIN = "https://comandas.planejamento.app";

function gerarToken(): string {
  const buf = new Uint32Array(5);
  crypto.getRandomValues(buf);
  return Array.from(buf).map((n) => n.toString(36).padStart(6, "0")).join("").slice(0, 28);
}

export function ComandasQrAcessoModal({ rid, nomeRest, onClose }: { rid: string; nomeRest: string; onClose: () => void }) {
  const [carregando, setCarregando] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [link, setLink] = useState("");
  const [copiado, setCopiado] = useState(false);

  const montarQr = useCallback(async (token: string) => {
    const url = `${KIOSK_ORIGIN}/?qrlogin=${rid}.${token}`;
    setLink(url);
    try { setQrDataUrl(await QRCode.toDataURL(url, { width: 360, margin: 1 })); } catch { setQrDataUrl(""); }
  }, [rid]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      setCarregando(true); setErro("");
      try {
        const snap = await getDoc(doc(db, "comandasQrAcesso", rid));
        const d = snap.data() as { token?: string; ativo?: boolean } | undefined;
        if (vivo && d?.token && d.ativo !== false) await montarQr(d.token);
      } catch { if (vivo) setErro("Não consegui ler a configuração do QR."); }
      finally { if (vivo) setCarregando(false); }
    })();
    return () => { vivo = false; };
  }, [rid, montarQr]);

  async function ensureProfile(): Promise<string> {
    const pid = `prof_${rid}_comandas_op`;
    await setDoc(doc(db, "accessProfiles", pid), {
      nome: "Comandas — Operação (garçom/caixa)",
      descricao: "Login compartilhado do PDV de mesa/garçom: libera só o módulo Comandas (ver + operar). Gestão fica atrás do PIN de master do operador.",
      builtin: false, restaurantId: rid,
      permissions: { comandas: { ver: true, operar: true } },
      criadoEm: new Date().toISOString(),
    }, { merge: true });
    return pid;
  }

  async function ensureContaMaquina(cfgEmail?: string): Promise<string> {
    if (cfgEmail) return cfgEmail;   // já existe — só rotaciona o token
    const rand = Math.random().toString(36).slice(2, 8);
    const email = `maq-comandas-${rid.slice(0, 6).toLowerCase()}-${rand}@maquina.planejamento.app`;
    const senha = gerarSenhaInicial() + gerarSenhaInicial();   // 16 chars; nunca usada (login é por token)
    const prov = await provisionarAcesso(email, senha);
    if (!prov.ok) throw new Error(prov.motivo === "email_em_uso" ? "e-mail já em uso, tente de novo" : "não consegui criar a conta de acesso");
    const pid = await ensureProfile();
    await setDoc(doc(db, "pessoas", prov.uid), {
      id: prov.uid, email, nome: `Comandas ${nomeRest}`.trim(),
      isMaster: false, temLogin: true, ehMaquina: true,
      restaurantIds: [rid], permissions: {}, profileIds: { [rid]: pid },
      ativa: true, criadoEm: new Date().toISOString(),
    }, { merge: true });
    return email;
  }

  async function gerar() {
    setGerando(true); setErro("");
    try {
      const snap = await getDoc(doc(db, "comandasQrAcesso", rid));
      const cfg = snap.data() as { loginEmail?: string } | undefined;
      const loginEmail = await ensureContaMaquina(cfg?.loginEmail);
      const token = gerarToken();
      await setDoc(doc(db, "comandasQrAcesso", rid), {
        rid, token, loginEmail, ativo: true, atualizadoEm: new Date().toISOString(),
      }, { merge: true });
      await montarQr(token);
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao gerar o QR."); }
    finally { setGerando(false); }
  }

  const copiarLink = async () => {
    try { await navigator.clipboard.writeText(link); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } catch { /* */ }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="w-full max-w-sm bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100 dark:border-gray-800">
          <QrIcon size={18} className="text-indigo-500" />
          <span className="font-bold text-gray-900 dark:text-gray-100 flex-1">QR de acesso — garçom</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-[12px] text-gray-500 dark:text-gray-400">
            O garçom escaneia este QR e entra direto no Comandas (só este módulo). Depois ele se identifica pelo PIN nas ações. Quem escanear tem acesso — se vazar, toque em “Gerar novo QR” pra revogar.
          </p>

          {carregando ? (
            <div className="py-8 text-center text-gray-400"><Loader2 size={24} className="animate-spin inline" /></div>
          ) : qrDataUrl ? (
            <>
              <div className="flex justify-center"><img src={qrDataUrl} alt="QR de acesso" className="w-60 h-60 rounded-xl border border-gray-200 dark:border-gray-800" /></div>
              <button onClick={copiarLink} className="w-full flex items-center justify-center gap-2 text-[12px] text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 truncate">
                {copiado ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />} {copiado ? "Link copiado" : "Copiar link"}
              </button>
              <button onClick={() => void gerar()} disabled={gerando} className="w-full h-10 rounded-lg border border-gray-300 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-200 inline-flex items-center justify-center gap-2 disabled:opacity-40">
                {gerando ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Gerar novo QR (revoga o atual)
              </button>
            </>
          ) : (
            <button onClick={() => void gerar()} disabled={gerando} className="w-full h-11 rounded-lg bg-indigo-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50">
              {gerando ? <><Loader2 size={16} className="animate-spin" /> Gerando…</> : <><QrIcon size={16} /> Gerar QR de acesso</>}
            </button>
          )}

          {erro && <div className="text-[12px] text-rose-600 dark:text-rose-400">{erro}</div>}
        </div>
      </div>
    </div>
  );
}
