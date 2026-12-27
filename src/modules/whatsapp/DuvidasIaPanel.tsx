// Painel de Dúvidas (v1) — leitura AO VIVO do que o motor de IA está classificando
// nas conversas (whatsappContatos.rascunhoIAAlcada / precisaAtencao). Mostra o
// balanço por alçada e a fila de conversas que a IA marcou pra atenção humana.
//
// PENDENTE (v2): ranking histórico de temas mais frequentes (classificar o que
// chega e ranquear) + "promover tema → alçada" com 1 clique. Precisa de um job de
// classificação sobre o histórico — fica pra uma fatia dedicada.
import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { Bot } from "lucide-react";
import type { WhatsappContato } from "../../core/types";

const hhmm = (iso?: string | null) => { if (!iso) return ""; const d = new Date(iso); return isNaN(d.getTime()) ? "" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };

export function DuvidasIaPanel() {
  const [contatos, setContatos] = useState<WhatsappContato[]>([]);
  useEffect(() => {
    const u = onSnapshot(collection(db, "whatsappContatos"), (snap) => {
      setContatos(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WhatsappContato));
    }, () => setContatos([]));
    return () => u();
  }, []);

  const { verde, amarelo, vermelho, atencao } = useMemo(() => {
    let v = 0, a = 0, r = 0;
    const at: WhatsappContato[] = [];
    for (const c of contatos) {
      const al = c.rascunhoIAAlcada;
      if (al === "verde") v++; else if (al === "amarelo") a++; else if (al === "vermelho") r++;
      if (c.precisaAtencao || (c.rascunhoIA || "").trim()) at.push(c);
    }
    at.sort((x, y) => (y.rascunhoIAEm || "").localeCompare(x.rascunhoIAEm || ""));
    return { verde: v, amarelo: a, vermelho: r, atencao: at };
  }, [contatos]);

  const Card = ({ cor, selo, label, n }: { cor: string; selo: string; label: string; n: number }) => (
    <div className={`flex-1 rounded-xl border p-3 ${cor}`}>
      <div className="text-2xl font-bold leading-none">{selo} {n}</div>
      <div className="text-[11px] mt-1 opacity-80">{label}</div>
    </div>
  );

  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">Balanço ao vivo do que a IA classificou nas conversas. A fila abaixo é o que ela marcou pra um humano olhar (rascunho pendente ou escalada).</p>
      <div className="flex gap-2">
        <Card cor="border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300" selo="🟢" label="IA responderia" n={verde} />
        <Card cor="border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300" selo="🟡" label="reserva / com regra" n={amarelo} />
        <Card cor="border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300" selo="🔴" label="precisa de humano" n={vermelho} />
      </div>

      <div>
        <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1.5 inline-flex items-center gap-1.5"><Bot size={13} /> Precisa de atenção ({atencao.length})</div>
        {atencao.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 dark:border-gray-700 p-6 text-center text-sm text-gray-500">Nada na fila da IA agora. Rascunhos e escaladas aparecem aqui quando o motor estiver ligado num número.</div>
        ) : (
          <div className="rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            {atencao.map((c) => {
              const al = c.rascunhoIAAlcada;
              const selo = al === "verde" ? "🟢" : al === "amarelo" ? "🟡" : al === "vermelho" ? "🔴" : "🤖";
              return (
                <div key={c.id} className="px-3 py-2.5 flex items-start gap-3">
                  <span className="text-lg leading-none mt-0.5">{selo}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{c.nomeManual || c.nomePush || c.waId || c.id}</div>
                    {(c.rascunhoIA || "").trim() && <div className="text-[12.5px] text-gray-500 dark:text-gray-400 line-clamp-2">Rascunho: {c.rascunhoIA}</div>}
                  </div>
                  <span className="text-[10px] text-gray-400 shrink-0">{hhmm(c.rascunhoIAEm)}</span>
                </div>
              );
            })}
          </div>
        )}
        <p className="text-[11px] text-gray-400 mt-2">Em breve: ranking dos temas mais frequentes por número e <b>promover um tema → alçada</b> com 1 clique.</p>
      </div>
    </div>
  );
}
