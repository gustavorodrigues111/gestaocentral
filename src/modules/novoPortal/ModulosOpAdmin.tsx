// Tela ADMINISTRATIVA → "Módulos" (seção Operacional).
// Liga/desliga, por restaurante, cada módulo que aparece no kiosk do
// Operacional. Padrão = tudo ligado (ver modulosOp.ts). O restaurante é o
// ativo no seletor de empresa do topo do portal.
import { useEffect, useMemo, useState } from "react";
import { SURFACES, type NavItem } from "./surfaces";
import { ouvirModulosOp, salvarModulosOp } from "./modulosOp";

export default function ModulosOpAdmin({ restaurantId, restNome }: { restaurantId: string | null; restNome: Record<string, string> }) {
  const [desativados, setDesativados] = useState<string[]>([]);
  const [salvando, setSalvando] = useState<string | null>(null);

  useEffect(() => {
    if (!restaurantId) { setDesativados([]); return; }
    const unsub = ouvirModulosOp(restaurantId, setDesativados);
    return () => unsub();
  }, [restaurantId]);

  // Módulos do Operacional agrupados (preserva a ordem de surfaces.tsx).
  const grupos = useMemo(() => {
    const g: { nome: string; itens: NavItem[] }[] = [];
    for (const it of SURFACES.op) {
      const nome = it.grupo || "";
      let bucket = g.find((x) => x.nome === nome);
      if (!bucket) { bucket = { nome, itens: [] }; g.push(bucket); }
      bucket.itens.push(it);
    }
    return g;
  }, []);

  const ativo = (id: string) => !desativados.includes(id);
  const ativosCount = SURFACES.op.length - desativados.length;

  async function toggle(id: string) {
    if (!restaurantId) return;
    const prox = ativo(id) ? [...new Set([...desativados, id])] : desativados.filter((x) => x !== id);
    setDesativados(prox);            // otimista
    setSalvando(id);
    try { await salvarModulosOp(restaurantId, prox); }
    finally { setSalvando(null); }
  }

  if (!restaurantId) return <div className="np-empty">Selecione uma empresa no topo.</div>;

  return (
    <div className="np-modhost">
      <div className="np-main" style={{ maxWidth: 640 }}>
        <div style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Módulos do Operacional</h2>
          <p style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", margin: "4px 0 0" }}>
            Escolha o que aparece no portal <b>Operacional</b> de <b>{restNome[restaurantId] || "—"}</b>.
            Desmarcados somem do kiosk desse restaurante. <b>{ativosCount}</b> de {SURFACES.op.length} ativos.
          </p>
        </div>

        {grupos.map((g) => (
          <div key={g.nome} style={{ marginBottom: 18 }}>
            {g.nome && <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".04em", color: "var(--np-ink-soft, #889)", margin: "0 0 6px" }}>{g.nome}</div>}
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {g.itens.map((it) => {
                const on = ativo(it.id);
                const Icon = it.icon;
                return (
                  <button
                    key={it.id}
                    onClick={() => toggle(it.id)}
                    disabled={salvando === it.id}
                    style={{
                      display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left",
                      padding: "10px 12px", borderRadius: 10, cursor: "pointer",
                      border: "1px solid var(--np-line, #e5e7eb)",
                      background: on ? "var(--np-surface, #fff)" : "transparent",
                      opacity: on ? 1 : 0.6,
                    }}
                  >
                    <Icon size={17} style={{ flex: "none", color: on ? "var(--np-accent, #2563eb)" : "var(--np-ink-soft, #99a)" }} />
                    <span style={{ flex: 1, fontSize: 14, fontWeight: 500 }}>{it.label}</span>
                    {/* mini-switch */}
                    <span aria-hidden style={{
                      width: 38, height: 22, borderRadius: 999, flex: "none", position: "relative",
                      background: on ? "var(--np-accent, #2563eb)" : "var(--np-line, #cbd5e1)",
                      transition: "background .15s",
                    }}>
                      <span style={{
                        position: "absolute", top: 2, left: on ? 18 : 2, width: 18, height: 18, borderRadius: "50%",
                        background: "#fff", transition: "left .15s", boxShadow: "0 1px 2px rgba(0,0,0,.2)",
                      }} />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
