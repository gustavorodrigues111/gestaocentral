// Badge 🤖 de PROVENIÊNCIA — primitivo de plataforma. Marca toda ação feita por
// IA (resposta no WhatsApp, reserva confirmada, sugestão aceita…). Ao passar o
// mouse / focar, abre um cartão com origem, quando, modelo e se houve edição
// humana. Começou no módulo WhatsApp (v2); reusar em qualquer tela.
import { Bot } from "lucide-react";
import type { ReactNode } from "react";

export type BadgeIAProps = {
  rotulo?: string;              // texto curto ao lado do robô (ex.: "Rascunho da IA")
  origem?: string;              // de onde veio (ex.: "Assistente · Sororoca Bar")
  quando?: string;              // ISO ou texto já formatado
  acao?: string;                // o que a IA fez (ex.: "classificou como 🟢 e rascunhou")
  modelo?: string;              // ex.: "Claude · haiku"
  editadoPor?: string | null;   // nome de quem editou antes de enviar (null = sem edição)
  tom?: "ai" | "ok" | "warn";   // cor do selo
  children?: ReactNode;         // links extras no rodapé do cartão (ex.: "ver conversa")
};

const COR = {
  ai:   "bg-[#F6E7DE] text-[#8C4E33] dark:bg-[#35231A] dark:text-[#ECB69B]",
  ok:   "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  warn: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
};

function quandoFmt(q?: string): string {
  if (!q) return "—";
  const d = new Date(q);
  if (isNaN(d.getTime())) return q;
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function BadgeIA({ rotulo = "Feito pela IA", origem, quando, acao, modelo, editadoPor, tom = "ai", children }: BadgeIAProps) {
  return (
    <span className="relative inline-flex group/badgeia align-middle">
      <span tabIndex={0} className={`inline-flex items-center gap-1 rounded-full pl-1 pr-2 py-0.5 text-[11px] font-semibold cursor-help outline-none ring-0 focus:ring-2 focus:ring-[#BA7153]/50 ${COR[tom]}`}>
        <Bot size={12} /> {rotulo}
      </span>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-[calc(100%+8px)] left-0 z-50 w-72 max-w-[78vw] rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl p-3 text-left opacity-0 invisible translate-y-1 transition-all duration-150 group-hover/badgeia:opacity-100 group-hover/badgeia:visible group-hover/badgeia:translate-y-0 group-focus-within/badgeia:opacity-100 group-focus-within/badgeia:visible group-focus-within/badgeia:translate-y-0"
      >
        <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#8C4E33] dark:text-[#ECB69B] mb-2"><Bot size={13} /> Feito pela IA</span>
        <span className="block space-y-1 text-[12px] text-gray-700 dark:text-gray-200">
          <Linha k="Origem" v={origem} />
          <Linha k="Quando" v={quandoFmt(quando)} />
          <Linha k="Ação" v={acao} />
          <Linha k="Modelo" v={modelo} />
          <Linha k="Edição" v={editadoPor ? `ajustado por ${editadoPor}` : "sem edição humana"} />
        </span>
        {children && <span className="mt-2 pt-2 border-t border-gray-100 dark:border-gray-800 flex gap-3 text-[11.5px]">{children}</span>}
      </span>
    </span>
  );
}

function Linha({ k, v }: { k: string; v?: string }) {
  if (!v) return null;
  return (
    <span className="flex gap-2">
      <span className="shrink-0 w-14 font-mono text-[10px] uppercase tracking-wide text-gray-400 pt-0.5">{k}</span>
      <span className="flex-1">{v}</span>
    </span>
  );
}
