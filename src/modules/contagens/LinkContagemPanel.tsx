// ════════════════════════════════════════════════════════════════════════════
//  Ativar / desativar o LINK PÚBLICO de contagem. A URL é amigável:
//  /contar/<apelido> (subdomain ou shortCode do restaurante) — nada de token.
//  contagemLinks/{rid}.ativo liga/desliga. Desativar para todos os links na hora.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useState } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { Link2, Copy, Check, Power } from "lucide-react";

export function LinkContagemPanel({ rid, slug }: { rid: string; slug: string }) {
  const { pessoa: me } = useAuth();
  const [ativo, setAtivo] = useState<boolean | null>(null);   // null = ainda não carregou/nunca ativado
  const [copiado, setCopiado] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemLinks", rid), s => setAtivo(s.exists() ? (s.data().ativo !== false) : false), () => setAtivo(false));
  }, [rid]);

  const apelido = (slug || rid).toLowerCase();
  const url = `${window.location.origin}/contar/${apelido}`;

  async function set(on: boolean) {
    setBusy(true);
    try { await setDoc(doc(db, "contagemLinks", rid), sanitizeForFirestore({ restaurantId: rid, ativo: on, slug: apelido, atualizadoEm: new Date().toISOString(), criadoPor: me?.id || "" }), { merge: true }); }
    catch { /* snapshot reflete */ } finally { setBusy(false); }
  }
  function copiar() { navigator.clipboard?.writeText(url).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 1600); }).catch(() => {}); }

  return (
    <div className="mb-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="shrink-0 w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 grid place-items-center"><Link2 size={18} /></span>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">Link de contagem (sem login)</div>
          <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Mande esse link pro pessoal contar sem conta. Você finaliza por dentro do sistema.</div>
        </div>
      </div>

      {ativo === false ? (
        <button type="button" disabled={busy} onClick={() => void set(true)} className="mt-3 w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold py-2.5 disabled:opacity-60">Ativar link de contagem</button>
      ) : ativo ? (
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2">
            <span className="flex-1 min-w-0 text-[13px] truncate text-gray-700 dark:text-gray-200 font-mono">{url}</span>
            <button type="button" onClick={copiar} className="shrink-0 text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 text-xs font-semibold">{copiado ? <Check size={14} /> : <Copy size={14} />}{copiado ? "copiado" : "copiar"}</button>
          </div>
          <button type="button" disabled={busy} onClick={() => void set(false)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/20"><Power size={13} /> Desativar link</button>
        </div>
      ) : (
        <div className="mt-3 text-xs text-gray-400">Carregando…</div>
      )}
    </div>
  );
}
