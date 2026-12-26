// ════════════════════════════════════════════════════════════════════════════
//  WeekNav — navegador de SEMANA padronizado (Tarefas, Agenda, Chat).
//
//  Mesmo chrome do MonthPicker: setas ‹ › + faixa da semana no meio + "Hoje".
//  Opcionalmente a faixa vira um atalho pra pular pra qualquer data (overlay
//  invisível de DateField). A lógica de semana fica na tela; aqui só o visual.
//  (O seletor de DIA dentro da semana, em grade, é o SeletorSemana.)
// ════════════════════════════════════════════════════════════════════════════

import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, CalendarDays } from "lucide-react";
import { DateField } from "./DateField";

type Props = {
  label: ReactNode;
  onPrev: () => void;
  onNext: () => void;
  onHoje?: () => void;                 // mostra o botão "Hoje" quando fornecido
  onPickDate?: (v: string) => void;    // faixa clicável abre date-picker pra pular
  dateValue?: string;                  // valor atual do atalho de data
  icon?: boolean;                      // ícone de calendário na faixa
  className?: string;
};

export function WeekNav({ label, onPrev, onNext, onHoje, onPickDate, dateValue, icon, className = "" }: Props) {
  const seta = "w-8 h-8 grid place-items-center text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800";
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <div className="inline-flex items-center rounded-lg border border-gray-300 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-900">
        <button type="button" onClick={onPrev} title="Semana anterior" className={seta}><ChevronLeft size={16} /></button>
        <div className="relative">
          <span className="flex items-center justify-center gap-1.5 px-2.5 h-8 min-w-[136px] text-sm font-semibold text-gray-700 dark:text-gray-200 border-x border-gray-200 dark:border-gray-700 whitespace-nowrap pointer-events-none">
            {icon && <CalendarDays size={13} className="text-gray-400" />}{label}
          </span>
          {onPickDate && (
            <DateField
              value={dateValue || ""}
              onChange={(e) => e.target.value && onPickDate(e.target.value)}
              title="Ir para uma data"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          )}
        </div>
        <button type="button" onClick={onNext} title="Próxima semana" className={seta}><ChevronRight size={16} /></button>
      </div>
      {onHoje && <button type="button" onClick={onHoje} className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 px-2 py-1.5 hover:underline">Hoje</button>}
    </div>
  );
}
