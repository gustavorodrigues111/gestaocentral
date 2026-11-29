// ════════════════════════════════════════════════════════════════════════════
//  Gerar / revogar o LINK PÚBLICO de contagem (token). 1 por restaurante
//  (contagemLinks/{rid}). O link abre /contar/<token> sem login. Revogar = ativo
//  false (links velhos param); "Gerar novo" troca o token.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useState } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { Link2, Copy, Check, RefreshCw, Power } from "lucide-react";

export function LinkContagemPanel({ rid }: { rid: string }) {
  const { pessoa: me } = useAuth();
  const [link, setLink] = useState<{ token?: string; ativo?: boolean } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemLinks", rid), s => setLink(s.exists() ? (s.data() as { token?: string; ativo?: boolean }) : null), () => setLink(null));
  }, [rid]);

  const url = link?.token ? `${window.location.origin}/contar/${link.token}` : "";
  const ativo = !!link?.token && link.ativo !== false;

  async function gerar(novoToken: boolean) {
    setBusy(true);
    try {
      const token = novoToken || !link?.token
        ? (window.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).replace(/-/g, "")
        : link.token;
      await setDoc(doc(db, "contagemLinks", rid), sanitizeForFirestore({ restaurantId: rid, token, ativo: true, criadoEm: new Date().toISOString(), criadoPor: me?.id || "" }), { merge: true });
    } catch { /* snapshot re-renderiza */ } finally { setBusy(false); }
  }
  async function toggleAtivo() {
    if (!link?.token) return;
    setBusy(true);
    try { await setDoc(doc(db, "contagemLinks", rid), { ativo: !ativo }, { merge: true }); } catch { /* ignora */ } finally { setBusy(false); }
  }
  function copiar() {
    if (!url) return;
    navigator.clipboard?.writeText(url).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 1600); }).catch(() => {});
  }

  return (
    <div className="mb-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="shrink-0 w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 grid place-items-center"><Link2 size={18} /></span>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">Link de contagem (sem login)</div>
          <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Quem tem o link conta por aqui só dizendo o nome. Você finaliza por dentro do sistema.</div>
        </div>
      </div>

      {!link?.token ? (
        <button type="button" disabled={busy} onClick={() => void gerar(true)} className="mt-3 w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold py-2.5 disabled:opacity-60">Gerar link de contagem</button>
      ) : (
        <div className="mt-3 space-y-2">
          <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${ativo ? "border-gray-300 dark:border-gray-700" : "border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-900/10"}`}>
            <span className="flex-1 min-w-0 text-[12px] truncate text-gray-700 dark:text-gray-200 font-mono">{url}</span>
            {!ativo && <span className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400 shrink-0">desativado</span>}
            <button type="button" onClick={copiar} disabled={!ativo} className="shrink-0 text-indigo-600 dark:text-indigo-400 disabled:opacity-40 inline-flex items-center gap-1 text-xs font-semibold">{copiado ? <Check size={14} /> : <Copy size={14} />}{copiado ? "copiado" : "copiar"}</button>
          </div>
          <div className="flex gap-2 text-xs">
            <button type="button" disabled={busy} onClick={() => void toggleAtivo()} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium ${ativo ? "text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/20" : "text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20"}`}><Power size={13} /> {ativo ? "Desativar link" : "Reativar"}</button>
            <button type="button" disabled={busy} onClick={() => { if (confirm("Gerar um link NOVO? O link atual para de funcionar na hora.")) void gerar(true); }} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"><RefreshCw size={13} /> Gerar novo (revoga o atual)</button>
          </div>
        </div>
      )}
    </div>
  );
}
