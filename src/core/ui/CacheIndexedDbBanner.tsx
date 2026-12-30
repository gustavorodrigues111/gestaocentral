// ════════════════════════════════════════════════════════════════════════════
//  Banner global de queda do cache local (IndexedDB) do Firestore.
//
//  Fica montado uma vez no AppShell. Aparece quando qualquer parte do app
//  esbarra num erro de cache (ver erroCache.ts), seja um erro tratado que
//  chamou reportarErroCache(), seja uma promise rejeitada / erro não capturado.
//  Oferece recarregar a página, que é a única recuperação confiável quando o
//  IndexedDB cai. Não mexe no cache persistente (ele mantém as leituras baixas).
// ════════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { RefreshCw, TriangleAlert, X } from "lucide-react";
import { ehErroCacheIndexedDb, EVENTO_CACHE_CAIU } from "../firebase/erroCache";

export function CacheIndexedDbBanner() {
  const [visivel, setVisivel] = useState(false);

  useEffect(() => {
    const mostrar = () => setVisivel(true);
    const onRejection = (ev: PromiseRejectionEvent) => {
      if (ehErroCacheIndexedDb(ev.reason)) setVisivel(true);
    };
    const onError = (ev: ErrorEvent) => {
      if (ehErroCacheIndexedDb(ev.error)) setVisivel(true);
    };
    window.addEventListener(EVENTO_CACHE_CAIU, mostrar);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener(EVENTO_CACHE_CAIU, mostrar);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);

  if (!visivel) return null;

  return createPortal(
    <div className="fixed inset-x-0 bottom-0 z-[9999] flex justify-center p-3 pointer-events-none">
      <div className="pointer-events-auto flex items-start gap-3 w-full max-w-xl rounded-xl border-2 border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950 shadow-lg px-4 py-3">
        <TriangleAlert size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="flex-1 text-sm text-amber-900 dark:text-amber-100">
          <div className="font-bold">Perdi a conexão com o cache do navegador</div>
          <div className="mt-0.5">
            A sua última ação pode não ter sido salva. Recarregue a página pra continuar com segurança.
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold px-3 py-1.5 text-sm"
          >
            <RefreshCw size={14} /> Recarregar agora
          </button>
        </div>
        <button
          type="button"
          onClick={() => setVisivel(false)}
          title="Dispensar"
          className="shrink-0 text-amber-700 dark:text-amber-300 hover:opacity-70"
        >
          <X size={16} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
