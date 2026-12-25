// ════════════════════════════════════════════════════════════════════════════
//  DateField / DateRange — campos de DATA padronizados de todo o sistema.
//
//  Drop-in pra <input type="date">: mesma aparência do Input (px-3 py-2, borda,
//  dark mode) + color-scheme coerente no dark pra o calendário nativo não ficar
//  branco. DateRange junta De/Até no padrão mobile (coluna → par no sm).
// ════════════════════════════════════════════════════════════════════════════

import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";

const BASE =
  "px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100 shadow-sm " +
  "[color-scheme:light] dark:[color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500";

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label?: ReactNode;
  error?: string;
};

// Campo único de data. className do caller é concatenado (pode definir largura).
export const DateField = forwardRef<HTMLInputElement, FieldProps>(
  ({ label, error, className = "", id, ...rest }, ref) => {
    const inputId = id || `date-${Math.random().toString(36).slice(2, 8)}`;
    const input = (
      <input
        ref={ref}
        id={inputId}
        type="date"
        {...rest}
        className={`${BASE} ${error ? "!border-red-500" : ""} ${className}`}
      />
    );
    if (!label && !error) return input;
    return (
      <div className="flex flex-col gap-1">
        {label && <label htmlFor={inputId} className="text-xs font-semibold text-gray-600 dark:text-gray-400">{label}</label>}
        {input}
        {error && <p className="text-xs text-red-500">{error}</p>}
      </div>
    );
  }
);
DateField.displayName = "DateField";

type RangeProps = {
  de: string;
  ate: string;
  onDe: (v: string) => void;
  onAte: (v: string) => void;
  labelDe?: ReactNode;
  labelAte?: ReactNode;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
};

// Par De/Até padronizado. Mobile: empilha; sm+: lado a lado.
export function DateRange({
  de, ate, onDe, onAte, labelDe = "De", labelAte = "Até", min, max, disabled, className = "",
}: RangeProps) {
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${className}`}>
      <DateField label={labelDe} value={de} onChange={(e) => onDe(e.target.value)} min={min} max={ate || max} disabled={disabled} className="w-full" />
      <DateField label={labelAte} value={ate} onChange={(e) => onAte(e.target.value)} min={de || min} max={max} disabled={disabled} className="w-full" />
    </div>
  );
}
