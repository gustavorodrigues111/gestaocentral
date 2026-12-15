// Seletor de empresa da coluna esquerda: ordenado A→Z, com favoritas no topo
// (estrela por empresa, guardadas no localStorage deste dispositivo).
import { useEffect, useMemo, useRef, useState } from "react";
import { Star, ChevronDown, Check } from "lucide-react";
import type { Restaurant } from "../../core/types";
import { iniciais, corAvatar } from "./util";

const FAV_KEY = "np_fav_empresas";

export function EmpresaSelect({ restaurants, activeId, setActiveId }: {
  restaurants: Restaurant[]; activeId: string | null; setActiveId: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [favs, setFavs] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); } catch { return []; }
  });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  function toggleFav(id: string) {
    setFavs((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem(FAV_KEY, JSON.stringify(next)); } catch { /* */ }
      return next;
    });
  }

  const { favoritas, outras } = useMemo(() => {
    const sorted = [...restaurants].sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR"));
    return {
      favoritas: sorted.filter((r) => favs.includes(r.id)),
      outras: sorted.filter((r) => !favs.includes(r.id)),
    };
  }, [restaurants, favs]);

  const atual = restaurants.find((r) => r.id === activeId);

  function linha(r: Restaurant) {
    const fav = favs.includes(r.id);
    return (
      <div key={r.id} className={`np-empsel-row ${r.id === activeId ? "on" : ""}`} onClick={() => { setActiveId(r.id); setOpen(false); }} role="button">
        <span className="np-empsel-av sm" style={{ background: corAvatar(r.id) }}>{iniciais(r.nome)}</span>
        <span className="np-empsel-nm">{r.nome}</span>
        {r.id === activeId && <Check size={14} className="np-empsel-ck" />}
        <span className={`np-empsel-star ${fav ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); toggleFav(r.id); }} title={fav ? "Desfavoritar" : "Favoritar"}>
          <Star size={14} />
        </span>
      </div>
    );
  }

  return (
    <div className="np-empsel-wrap" ref={ref}>
      <button className="np-empsel" onClick={() => setOpen((v) => !v)}>
        <span className="np-empsel-av" style={{ background: corAvatar(atual?.id || "x") }}>{iniciais(atual?.nome)}</span>
        <span className="np-empsel-nm">{atual?.nome || "Selecione"}</span>
        <ChevronDown size={15} className="np-empsel-chev" />
      </button>
      {open && (
        <div className="np-empsel-pop">
          {favoritas.length > 0 && <div className="np-empsel-sec"><Star size={10} /> Favoritas</div>}
          {favoritas.map(linha)}
          {favoritas.length > 0 && outras.length > 0 && <div className="np-empsel-div" />}
          {outras.map(linha)}
        </div>
      )}
    </div>
  );
}
