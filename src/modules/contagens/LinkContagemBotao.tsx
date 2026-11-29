// ════════════════════════════════════════════════════════════════════════════
//  Botão de COPIAR o link público de contagem — fica no topo da aba Contagens.
//  Ativo → copia /contar/<apelido>. Inativo + quem configura → "Ativar e copiar".
//  Gerenciar (ativar/desativar) via contagemLinks/{rid}.ativo. Sem token.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useState } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { Link2, Check, Power } from "lucide-react";

export function LinkContagemBotao({ rid, slug, podeConfig }: { rid: string; slug: string; podeConfig: boolean }) {
  const { pessoa: me } = useAuth();
  const [ativo, setAtivo] = useState<boolean | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemLinks", rid), s => setAtivo(s.exists() ? (s.data().ativo !== false) : false), () => setAtivo(false));
  }, [rid]);

  const apelido = (slug || rid).toLowerCase();
  const url = `${window.location.origin}/contar/${apelido}`;

  function copiar() { navigator.clipboard?.writeText(url).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 1800); }).catch(() => {}); }
  async function setAtivoDb(on: boolean) {
    setBusy(true);
    try { await setDoc(doc(db, "contagemLinks", rid), sanitizeForFirestore({ restaurantId: rid, ativo: on, slug: apelido, atualizadoEm: new Date().toISOString(), criadoPor: me?.id || "" }), { merge: true }); }
    catch { /* snapshot reflete */ } finally { setBusy(false); }
  }

  if (ativo === null) return null;   // carregando

  // Inativo e não pode configurar → não mostra nada.
  if (!ativo && !podeConfig) return null;

  const base = "w-full inline-flex items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-semibold transition-colors";

  if (!ativo) {
    return (
      <button type="button" disabled={busy} onClick={() => void setAtivoDb(true)}
        className={`${base} border-2 border-dashed border-indigo-300 dark:border-indigo-800 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 disabled:opacity-60`}>
        <Link2 size={17} /> Ativar link de contagem
      </button>
    );
  }

  return (
    <div className="space-y-1">
      <button type="button" onClick={copiar} className={`${base} bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/30`}>
        {copiado ? <Check size={17} /> : <Link2 size={17} />} {copiado ? "Link copiado!" : "Copiar link de contagem"}
      </button>
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[11px] text-gray-400 truncate font-mono">{url}</span>
        {podeConfig && <button type="button" disabled={busy} onClick={() => void setAtivoDb(false)} className="text-[11px] font-medium text-gray-400 hover:text-rose-600 inline-flex items-center gap-1 shrink-0"><Power size={11} /> desativar</button>}
      </div>
    </div>
  );
}
