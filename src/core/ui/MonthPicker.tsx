// ════════════════════════════════════════════════════════════════════════════
//  MonthPicker — seletor de MÊS padronizado de TODO o sistema.
//
//  UM estilo só: setas ‹ › + rótulo "Junho 2026" clicável que abre um popover
//  (stepper de ano ‹ 2026 › + grade de 12 meses). Opcionalmente mostra o chip
//  de contexto (atual / passado / futuro) e um slot `extra` à direita.
//
//  API baseada em string "YYYY-MM" (competência), que é como a maioria das telas
//  já guarda o mês. Helpers em core/utils/date.ts.
// ════════════════════════════════════════════════════════════════════════════

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { nomeMes, parseAnoMes, fmtAnoMes, shiftMonth } from "../utils/date";

type Props = {
  value: string;                       // "YYYY-MM"
  onChange: (value: string) => void;   // novo "YYYY-MM"
  min?: string;                        // "YYYY-MM" — não navega antes
  max?: string;                        // "YYYY-MM" — não navega depois
  semFuturo?: boolean;                 // atalho: max = mês corrente
  chip?: boolean;                      // mostra chip atual/passado/futuro
  extra?: ReactNode;                   // slot à direita (status, filtros)
  size?: "sm" | "md";                  // md = um pouco maior (topo de página)
  className?: string;
  disabled?: boolean;
};

const MES_ABREV = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function compAtual(): string {
  const h = new Date();
  return fmtAnoMes(h.getFullYear(), h.getMonth() + 1);
}
function relacao(value: string): "atual" | "passado" | "futuro" {
  const a = value, b = compAtual();
  return a === b ? "atual" : a < b ? "passado" : "futuro";
}

export function MonthPicker({
  value, onChange, min, max, semFuturo, chip, extra, size = "sm", className = "", disabled,
}: Props) {
  const { ano, mes } = parseAnoMes(value);
  const maxEfetivo = semFuturo ? compAtual() : max;
  const [aberto, setAberto] = useState(false);
  const [anoPop, setAnoPop] = useState(ano);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { if (aberto) setAnoPop(ano); }, [aberto, ano]);
  useEffect(() => {
    if (!aberto) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [aberto]);

  const podeAnterior = !min || value > min;
  const podeProximo = !maxEfetivo || value < maxEfetivo;

  function navega(delta: number) {
    const n = shiftMonth(ano, mes, delta);
    const nv = fmtAnoMes(n.ano, n.mes);
    if (delta < 0 && min && nv < min) return;
    if (delta > 0 && maxEfetivo && nv > maxEfetivo) return;
    onChange(nv);
  }
  function escolher(m: number) {
    const nv = fmtAnoMes(anoPop, m);
    if (min && nv < min) return;
    if (maxEfetivo && nv > maxEfetivo) return;
    onChange(nv);
    setAberto(false);
  }

  const alt = size === "md" ? "h-9" : "h-8";
  const btnSeta = `${alt} w-8 grid place-items-center rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-30 shrink-0`;
  const txt = size === "md" ? "text-base font-extrabold" : "text-sm font-bold";
  // Largura fixa no rótulo pra o nome do mês (Maio vs Fevereiro) não empurrar as setas.
  const minW = size === "md" ? "min-w-[156px]" : "min-w-[136px]";

  const rel = chip ? relacao(value) : null;
  const chipCls =
    rel === "atual" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
    : rel === "passado" ? "bg-amber-200 text-amber-900 dark:bg-amber-800/60 dark:text-amber-100"
    : "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300";
  const chipLabel = rel === "atual" ? "Mês atual" : rel === "passado" ? "Mês passado" : "Mês futuro";

  return (
    <div className={`flex items-center justify-between gap-2 flex-wrap ${className}`}>
      <div className="flex items-center gap-1.5" ref={ref}>
        <button type="button" onClick={() => navega(-1)} disabled={disabled || !podeAnterior} className={btnSeta} aria-label="Mês anterior">
          <ChevronLeft size={16} />
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => !disabled && setAberto(v => !v)}
            disabled={disabled}
            className={`${alt} ${minW} px-3 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60`}
          >
            <span className={`${txt} text-gray-900 dark:text-gray-100`}>{nomeMes(mes)}</span>
            <span className={`${txt} text-gray-400`}>{ano}</span>
          </button>

          {aberto && (
            <div className="absolute z-50 mt-1 left-0 w-60 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl p-2">
              <div className="flex items-center justify-between mb-2">
                <button type="button" onClick={() => setAnoPop(a => a - 1)} className="w-7 h-7 grid place-items-center rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300"><ChevronLeft size={15} /></button>
                <span className="text-sm font-bold text-gray-900 dark:text-gray-100 tabular-nums">{anoPop}</span>
                <button type="button" onClick={() => setAnoPop(a => a + 1)} className="w-7 h-7 grid place-items-center rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300"><ChevronRight size={15} /></button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {MES_ABREV.map((mb, i) => {
                  const m = i + 1;
                  const v = fmtAnoMes(anoPop, m);
                  const fora = (min && v < min) || (maxEfetivo && v > maxEfetivo);
                  const sel = anoPop === ano && m === mes;
                  return (
                    <button
                      key={m}
                      type="button"
                      disabled={!!fora}
                      onClick={() => escolher(m)}
                      className={`h-9 rounded-lg text-sm font-semibold capitalize transition-colors ${
                        sel ? "bg-indigo-600 text-white"
                        : fora ? "text-gray-300 dark:text-gray-700 cursor-not-allowed"
                        : "text-gray-700 dark:text-gray-200 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
                      }`}
                    >
                      {mb}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <button type="button" onClick={() => navega(1)} disabled={disabled || !podeProximo} className={btnSeta} aria-label="Próximo mês">
          <ChevronRight size={16} />
        </button>

        {chip && rel && (
          <span className={`text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${chipCls}`}>
            {rel === "passado" && <TriangleAlert size={11} />}{chipLabel}
          </span>
        )}
      </div>

      {extra && <div className="flex items-center gap-2 flex-wrap">{extra}</div>}
    </div>
  );
}
