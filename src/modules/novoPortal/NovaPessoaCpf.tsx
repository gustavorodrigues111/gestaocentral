// Passo 1 do cadastro no /novo: COMEÇA PELO CPF.
// Identifica na hora se a pessoa já existe (em qualquer restaurante):
//   - não existe → criar nova (abre PessoaModal com o CPF já preenchido)
//   - existe e já está nesta empresa → abrir cadastro
//   - existe em outra empresa → vincular a esta empresa + abrir cadastro
// Assim "novo cadastro" vs "vínculo de alguém já cadastrado" vira uma decisão
// automática pelo CPF, não uma pergunta que o usuário precisa adivinhar.
import { useState } from "react";
import { UserPlus, Search, Building2, Link2, ArrowRight, X } from "lucide-react";
import { collection, getDocs, query, where, limit, doc, updateDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import type { Pessoa } from "../../core/types";
import { iniciais, corAvatar } from "./util";

const soDigitos = (s: string) => s.replace(/\D/g, "");
function fmtCpf(s: string): string {
  const d = soDigitos(s).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

type Achada = { pessoa: Pessoa; jaNaEmpresa: boolean } | "nenhuma" | null;

export default function NovaPessoaCpf({
  restaurantId, restNome, onClose, onCriarNova, onAbrirExistente,
}: {
  restaurantId: string;
  restNome: Record<string, string>;
  onClose: () => void;
  onCriarNova: (cpf: string) => void;          // CPF novo → criar
  onAbrirExistente: (pessoaId: string) => void; // já existe → abrir cadastro
}) {
  const { pessoa: me } = useAuth();
  const [cpf, setCpf] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [vinculando, setVinculando] = useState(false);
  const [achada, setAchada] = useState<Achada>(null);
  const [erro, setErro] = useState("");

  const digits = soDigitos(cpf);
  const cpfValido = digits.length === 11;

  async function buscar() {
    setErro(""); setAchada(null);
    if (!cpfValido) { setErro("CPF precisa de 11 dígitos."); return; }
    setBuscando(true);
    try {
      const snap = await getDocs(query(collection(db, "pessoas"), where("cpf", "==", digits), limit(1)));
      if (snap.empty) { setAchada("nenhuma"); return; }
      const p = { id: snap.docs[0].id, ...snap.docs[0].data() } as Pessoa;
      setAchada({ pessoa: p, jaNaEmpresa: (p.restaurantIds || []).includes(restaurantId) });
    } catch (e) {
      setErro("Não consegui buscar: " + (e as Error).message);
    } finally {
      setBuscando(false);
    }
  }

  async function vincular() {
    if (achada === null || achada === "nenhuma" || !me) return;
    setVinculando(true);
    try {
      const p = achada.pessoa;
      const rids = Array.from(new Set([...(p.restaurantIds || []), restaurantId]));
      const novos = Array.from(new Set([...(p.novosRestaurantes || []), restaurantId]));
      await updateDoc(doc(db, "pessoas", p.id), { restaurantIds: rids, novosRestaurantes: novos });
      onAbrirExistente(p.id);   // abre o cadastro pra definir cargo/acesso nesta empresa
    } catch (e) {
      setErro("Não consegui vincular: " + (e as Error).message);
      setVinculando(false);
    }
  }

  const empresaNome = restNome[restaurantId] || "esta empresa";

  return (
    <div style={overlay} onClick={onClose}>
      <div style={card} onClick={(e) => e.stopPropagation()} className="np-root">
        <div style={head}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 16 }}>
            <UserPlus size={18} /> Nova pessoa ou vínculo
          </span>
          <button onClick={onClose} style={xbtn} aria-label="Fechar"><X size={18} /></button>
        </div>

        <p style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", margin: "0 0 14px" }}>
          Comece pelo <b>CPF</b>. Se a pessoa já estiver cadastrada (mesmo em outro restaurante),
          dá pra vincular a <b>{empresaNome}</b> em vez de criar de novo.
        </p>

        <label style={{ fontSize: 12, fontWeight: 600, color: "var(--np-ink-soft, #778)" }}>CPF</label>
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <input
            autoFocus
            inputMode="numeric"
            placeholder="000.000.000-00"
            value={fmtCpf(cpf)}
            onChange={(e) => { setCpf(e.target.value); setAchada(null); setErro(""); }}
            onKeyDown={(e) => { if (e.key === "Enter" && cpfValido && !buscando) buscar(); }}
            style={input}
            className="np-mono"
          />
          <button onClick={buscar} disabled={!cpfValido || buscando} style={{ ...btnBrand, opacity: (!cpfValido || buscando) ? 0.5 : 1 }}>
            <Search size={15} /> {buscando ? "Buscando…" : "Verificar"}
          </button>
        </div>

        {erro && <div style={{ color: "var(--np-crit, #e11d48)", fontSize: 13, marginTop: 10 }}>{erro}</div>}

        {/* Resultado: não existe */}
        {achada === "nenhuma" && (
          <div style={resultBox}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 2 }}>Ninguém com esse CPF ✦</div>
            <div style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", marginBottom: 12 }}>
              É um cadastro novo. Vou abrir a ficha com o CPF já preenchido.
            </div>
            <button onClick={() => onCriarNova(digits)} style={btnBrand}>
              <UserPlus size={15} /> Criar pessoa nova <ArrowRight size={14} />
            </button>
          </div>
        )}

        {/* Resultado: existe */}
        {achada && achada !== "nenhuma" && (
          <div style={resultBox}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
              <span style={{ ...avatar, background: corAvatar(achada.pessoa.id) }}>{iniciais(achada.pessoa.nome)}</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{achada.pessoa.nome}</div>
                <div style={{ fontSize: 12, color: "var(--np-ink-soft, #778)", display: "flex", alignItems: "center", gap: 5 }}>
                  <Building2 size={12} /> {(achada.pessoa.restaurantIds || []).map((r) => restNome[r] || r).join(" · ") || "sem empresa"}
                </div>
              </div>
            </div>

            {achada.jaNaEmpresa ? (
              <>
                <div style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", marginBottom: 12 }}>
                  Já está em <b>{empresaNome}</b>. Abra o cadastro pra ajustar cargo, acesso ou permissões.
                </div>
                <button onClick={() => onAbrirExistente(achada.pessoa.id)} style={btnBrand}>
                  Abrir cadastro <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <>
                <div style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", marginBottom: 12 }}>
                  Já existe em outro restaurante. Posso <b>vincular a {empresaNome}</b> reaproveitando o mesmo
                  cadastro (CPF, contato, PIX). Depois você define cargo e acesso aqui.
                </div>
                <button onClick={vincular} disabled={vinculando} style={{ ...btnBrand, opacity: vinculando ? 0.6 : 1 }}>
                  <Link2 size={15} /> {vinculando ? "Vinculando…" : `Vincular a ${empresaNome}`} <ArrowRight size={14} />
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// estilos inline (np look, independente de Tailwind). Vars reais do portal.css:
// --np-brand (destaque), --np-surface / --np-surface-2 (fundos), --np-ink*, --np-line, --np-crit.
const overlay: React.CSSProperties = { position: "fixed", inset: 0, background: "rgba(10,12,16,.46)", zIndex: 250, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 };
const card: React.CSSProperties = { background: "var(--np-surface, #fff)", color: "var(--np-ink, #1a1a1a)", border: "1px solid var(--np-line, #e6dfd2)", borderRadius: 18, boxShadow: "0 18px 50px rgba(0,0,0,.28)", width: "100%", maxWidth: 460, padding: "20px 22px" };
const head: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 };
const xbtn: React.CSSProperties = { background: "transparent", border: 0, cursor: "pointer", color: "var(--np-ink-soft, #889)", padding: 4, display: "flex" };
const input: React.CSSProperties = { flex: 1, padding: "9px 12px", borderRadius: 10, border: "1px solid var(--np-line, #d1d5db)", background: "var(--np-surface-2, #efe9dd)", color: "var(--np-ink, #111)", fontSize: 15 };
const btnBrand: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 7, padding: "9px 14px", borderRadius: 10, border: 0, cursor: "pointer", background: "var(--np-brand, #2563eb)", color: "#fff", fontWeight: 600, fontSize: 14 };
const resultBox: React.CSSProperties = { marginTop: 14, padding: 14, borderRadius: 12, border: "1px solid var(--np-line, #e5e7eb)", background: "var(--np-surface-2, #fafafa)" };
const avatar: React.CSSProperties = { width: 36, height: 36, borderRadius: "50%", flex: "none", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 700, fontSize: 13 };
