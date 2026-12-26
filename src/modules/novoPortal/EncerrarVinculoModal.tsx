// Encerrar o vínculo de trabalho de uma pessoa NUMA empresa (não inativa a
// pessoa inteira). Pede último dia + motivo. Modelo "ativo derivado": depois
// de encerrar, a pessoa continua ativa se tiver vínculo ativo em outra empresa.
import { useState } from "react";
import { DoorOpen, X, Building2 } from "lucide-react";
import { useAuth } from "../../core/auth/AuthContext";
import { encerrarVinculoEmpregado } from "../../core/pessoas/vinculoLifecycle";
import type { Empregado } from "../../core/types";

const MOTIVOS = ["Pediu demissão", "Desligamento", "Fim de contrato", "Transferência de empresa", "Outro"];

export default function EncerrarVinculoModal({
  emp, empresaNome, onClose, onDone,
}: {
  emp: Empregado;
  empresaNome: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { pessoa: me } = useAuth();
  const hoje = new Date().toISOString().slice(0, 10);
  const [ultimoDia, setUltimoDia] = useState(hoje);
  const [motivoSel, setMotivoSel] = useState(MOTIVOS[0]);
  const [motivoTxt, setMotivoTxt] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  async function confirmar() {
    if (!me) return;
    const motivo = motivoSel === "Outro" ? motivoTxt.trim() : motivoSel;
    if (!motivo) { setErro("Descreva o motivo."); return; }
    if (!ultimoDia) { setErro("Informe o último dia."); return; }
    setErro(""); setSalvando(true);
    try {
      await encerrarVinculoEmpregado(emp, ultimoDia, motivo, { id: me.id, nome: me.nome });
      onDone();
    } catch (e) {
      setErro("Não consegui encerrar: " + (e as Error).message);
      setSalvando(false);
    }
  }

  return (
    <div style={overlay} onClick={onClose}>
      <div style={card} onClick={(e) => e.stopPropagation()} className="np-root">
        <div style={head}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 16 }}>
            <DoorOpen size={18} /> Encerrar vínculo
          </span>
          <button onClick={onClose} style={xbtn} aria-label="Fechar"><X size={18} /></button>
        </div>

        <div style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", margin: "0 0 14px", display: "flex", alignItems: "center", gap: 6 }}>
          <Building2 size={14} /> Encerra o vínculo em <b>&nbsp;{empresaNome}&nbsp;</b> e <b>revoga o acesso</b> dela a esta empresa. A pessoa segue ativa se tiver vínculo em outra.
        </div>

        <label style={lbl}>Último dia trabalhado</label>
        <input type="date" value={ultimoDia} onChange={(e) => setUltimoDia(e.target.value)} style={input} />

        <label style={{ ...lbl, marginTop: 12 }}>Motivo</label>
        <select value={motivoSel} onChange={(e) => setMotivoSel(e.target.value)} style={input}>
          {MOTIVOS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        {motivoSel === "Outro" && (
          <input placeholder="Descreva o motivo" value={motivoTxt} onChange={(e) => setMotivoTxt(e.target.value)} style={{ ...input, marginTop: 8 }} />
        )}

        {erro && <div style={{ color: "var(--np-crit, #e11d48)", fontSize: 13, marginTop: 10 }}>{erro}</div>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 9, marginTop: 18 }}>
          <button onClick={onClose} style={btnGhost} disabled={salvando}>Cancelar</button>
          <button onClick={confirmar} style={{ ...btnCrit, opacity: salvando ? 0.6 : 1 }} disabled={salvando}>
            <DoorOpen size={15} /> {salvando ? "Encerrando…" : "Encerrar vínculo"}
          </button>
        </div>
      </div>
    </div>
  );
}

const overlay: React.CSSProperties = { position: "fixed", inset: 0, background: "rgba(10,12,16,.46)", zIndex: 260, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 };
const card: React.CSSProperties = { background: "var(--np-surface, #fff)", color: "var(--np-ink, #1a1a1a)", border: "1px solid var(--np-line, #e6dfd2)", borderRadius: 18, boxShadow: "0 18px 50px rgba(0,0,0,.28)", width: "100%", maxWidth: 420, padding: "20px 22px" };
const head: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 };
const xbtn: React.CSSProperties = { background: "transparent", border: 0, cursor: "pointer", color: "var(--np-ink-soft, #889)", padding: 4, display: "flex" };
const lbl: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 600, color: "var(--np-ink-soft, #778)", marginBottom: 6 };
const input: React.CSSProperties = { width: "100%", padding: "9px 12px", borderRadius: 10, border: "1px solid var(--np-line, #d1d5db)", background: "var(--np-surface-2, #efe9dd)", color: "var(--np-ink, #111)", fontSize: 14 };
const btnGhost: React.CSSProperties = { padding: "9px 14px", borderRadius: 10, border: "1px solid var(--np-line, #ddd)", background: "transparent", color: "var(--np-ink-soft, #667)", fontWeight: 600, fontSize: 14, cursor: "pointer" };
const btnCrit: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 7, padding: "9px 14px", borderRadius: 10, border: 0, cursor: "pointer", background: "var(--np-crit, #b23b3b)", color: "#fff", fontWeight: 600, fontSize: 14 };
