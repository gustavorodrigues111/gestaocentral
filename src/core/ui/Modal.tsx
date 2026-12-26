import type { ReactNode } from "react";

type Props = {
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
  maxWidth?: string;
  headerAction?: ReactNode;   // ex.: caneta de editar, ao lado do ×
  skin?: "np";                // "np" = reskin do portal novo (escopado em .np-skin)
};

export function Modal({ title, children, onClose, maxWidth = "max-w-lg", headerAction, skin }: Props) {
  const np = skin === "np";
  return (
    <div
      className={`fixed inset-0 bg-black/50 z-[200] flex items-center justify-center p-4 ${np ? "np-skin" : ""}`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-white dark:bg-gray-900 rounded-2xl shadow-xl w-full ${maxWidth} max-h-[90vh] overflow-y-auto ${np ? "np-modal-shell" : ""}`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-800">
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{title}</h2>
          <div className="flex items-center gap-1.5">
            {headerAction}
            <button
              onClick={onClose}
              className="text-2xl leading-none text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            >
              ×
            </button>
          </div>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}
