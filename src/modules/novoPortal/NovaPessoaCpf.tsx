// Passo 1 do cadastro no /novo: BUSCAR (nome ou CPF) ou CRIAR.
// - Digita nome OU CPF → lista quem já está cadastrado (em qualquer restaurante).
//     · já nesta empresa → abrir cadastro
//     · em outra empresa → vincular a esta empresa + abrir cadastro
// - Ninguém serve → "cadastrar nova pessoa", que SEMPRE começa pelo CPF
//   (identidade única). Assim "novo" vs "vínculo de já cadastrado" é uma escolha
//   natural: você procura primeiro; só cria se não achar.
import { useMemo, useState } from "react";
import { UserPlus, Search, Building2, Link2, ArrowRight, X, ChevronRight } from "lucide-react";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useTodasPessoas } from "../../core/pessoas/PessoasContext";
import type { Pessoa } from "../../core/types";
import { iniciais, corAvatar } from "./util";

const soDigitos = (s: string) => s.replace(/\D/g, "");
const nrm = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function fmtCpf(d: string): string {
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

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
  const todas = useTodasPessoas();
  const [termo, setTermo] = useState("");
  const [vinculandoId, setVinculandoId] = useState<string | null>(null);
  const [erro, setErro] = useState("");

  const digits = soDigitos(termo);
  const termoNome = nrm(termo.trim());
  const buscandoPorCpf = digits.length >= 3 && nrm(termo).replace(/[\d.\-\s]/g, "") === "";

  const matches = useMemo(() => {
    const t = termo.trim();
    if (t.length < 2) return [];
    const temDigitos = digits.length >= 2;
    return (todas as Pessoa[])
      .filter((p) => {
        const pc = soDigitos(p.cpf || "");
        if (buscandoPorCpf) return temDigitos && pc.includes(digits);
        return nrm(p.nome).includes(termoNome) || (temDigitos && pc.includes(digits));
      })
      .sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR"))
      .slice(0, 8);
  }, [todas, termo, digits, termoNome, buscandoPorCpf]);

  const empresaNome = restNome[restaurantId] || "esta empresa";
  const cpfValido = digits.length === 11;
  const semResultado = termo.trim().length >= 2 && matches.length === 0;

  async function vincular(p: Pessoa) {
    if (!me) return;
    setVinculandoId(p.id); setErro("");
    try {
      const rids = Array.from(new Set([...(p.restaurantIds || []), restaurantId]));
      const novos = Array.from(new Set([...(p.novosRestaurantes || []), restaurantId]));
      await updateDoc(doc(db, "pessoas", p.id), { restaurantIds: rids, novosRestaurantes: novos });
      onAbrirExistente(p.id);
    } catch (e) {
      setErro("Não consegui vincular: " + (e as Error).message);
      setVinculandoId(null);
    }
  }

  function abrirOuVincular(p: Pessoa) {
    if ((p.restaurantIds || []).includes(restaurantId)) onAbrirExistente(p.id);
    else vincular(p);
  }

  return (
    <div style={overlay} onClick={onClose}>
      <div style={card} onClick={(e) => e.stopPropagation()} className="np-root">
        <div style={head}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 16 }}>
            <UserPlus size={18} /> Nova pessoa ou vínculo
          </span>
          <button onClick={onClose} style={xbtn} aria-label="Fechar"><X size={18} /></button>
        </div>

        <p style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", margin: "0 0 12px" }}>
          Procure por <b>nome ou CPF</b>. Se já estiver cadastrada (mesmo em outro restaurante),
          dá pra vincular a <b>{empresaNome}</b>. Se não achar, você cadastra uma nova.
        </p>

        <div style={{ position: "relative" }}>
          <Search size={16} style={{ position: "absolute", left: 12, top: 11, color: "var(--np-ink-faint, #99a)" }} />
          <input
            autoFocus
            placeholder="Nome ou CPF…"
            value={buscandoPorCpf ? fmtCpf(digits) : termo}
            onChange={(e) => { setTermo(e.target.value); setErro(""); }}
            style={{ ...input, paddingLeft: 36 }}
          />
        </div>

        {erro && <div style={{ color: "var(--np-crit, #e11d48)", fontSize: 13, marginTop: 10 }}>{erro}</div>}

        {/* Resultados (typeahead) */}
        {matches.length > 0 && (
          <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
            {matches.map((p) => {
              const jaNaEmpresa = (p.restaurantIds || []).includes(restaurantId);
              const empresas = (p.restaurantIds || []).map((r) => restNome[r] || r).join(" · ") || "sem empresa";
              return (
                <button key={p.id} onClick={() => abrirOuVincular(p)} disabled={vinculandoId === p.id} style={row}>
                  <span style={{ ...avatar, background: corAvatar(p.id) }}>{iniciais(p.nome)}</span>
                  <span style={{ minWidth: 0, flex: 1, textAlign: "left" }}>
                    <span style={{ display: "block", fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.nome}</span>
                    <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--np-ink-soft, #778)" }}>
                      <Building2 size={11} /> {empresas}
                    </span>
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 600, color: jaNaEmpresa ? "var(--np-ink-soft, #778)" : "var(--np-brand, #2563eb)", flex: "none" }}>
                    {vinculandoId === p.id ? "Vinculando…" : jaNaEmpresa ? "Abrir" : <><Link2 size={12} /> Vincular</>}
                    <ChevronRight size={14} />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Criar nova — sempre pelo CPF */}
        {semResultado && (
          <div style={resultBox}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 2 }}>Ninguém encontrado ✦</div>
            {cpfValido ? (
              <>
                <div style={{ fontSize: 13, color: "var(--np-ink-soft, #667)", marginBottom: 12 }}>
                  É um cadastro novo. Vou abrir a ficha com o CPF já preenchido.
                </div>
                <button onClick={() => onCriarNova(digits)} style={btnBrand}>
                  <UserPlus size={15} /> Criar pessoa nova <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <div style={{ fontSize: 13, color: "var(--np-ink-soft, #667)" }}>
                Pra cadastrar uma pessoa nova, digite o <b>CPF completo</b> (11 dígitos) aqui em cima — o cadastro começa pelo CPF.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// estilos inline (np look). Vars reais: --np-brand, --np-surface/-2, --np-ink*, --np-line, --np-crit.
const overlay: React.CSSProperties = { position: "fixed", inset: 0, background: "rgba(10,12,16,.46)", zIndex: 250, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 };
const card: React.CSSProperties = { background: "var(--np-surface, #fff)", color: "var(--np-ink, #1a1a1a)", border: "1px solid var(--np-line, #e6dfd2)", borderRadius: 18, boxShadow: "0 18px 50px rgba(0,0,0,.28)", width: "100%", maxWidth: 460, padding: "20px 22px" };
const head: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 };
const xbtn: React.CSSProperties = { background: "transparent", border: 0, cursor: "pointer", color: "var(--np-ink-soft, #889)", padding: 4, display: "flex" };
const input: React.CSSProperties = { width: "100%", padding: "9px 12px", borderRadius: 10, border: "1px solid var(--np-line, #d1d5db)", background: "var(--np-surface-2, #efe9dd)", color: "var(--np-ink, #111)", fontSize: 15 };
const btnBrand: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 7, padding: "9px 14px", borderRadius: 10, border: 0, cursor: "pointer", background: "var(--np-brand, #2563eb)", color: "#fff", fontWeight: 600, fontSize: 14 };
const resultBox: React.CSSProperties = { marginTop: 14, padding: 14, borderRadius: 12, border: "1px solid var(--np-line, #e5e7eb)", background: "var(--np-surface-2, #fafafa)" };
const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "8px 10px", borderRadius: 12, border: "1px solid var(--np-line, #e5e7eb)", background: "var(--np-surface, #fff)", cursor: "pointer" };
const avatar: React.CSSProperties = { width: 34, height: 34, borderRadius: "50%", flex: "none", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 700, fontSize: 12 };
