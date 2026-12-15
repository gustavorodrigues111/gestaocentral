// Superfície do Empregado (self-service) — v1: Minha home (identidade + vínculos)
// e Fale com DP funcional. Mobile-first. Mostra os dados da PRÓPRIA pessoa logada.
import { useEffect, useMemo, useState } from "react";
import { Briefcase, Send, ShieldCheck } from "lucide-react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import type { Pessoa, Empregado as Emp, FaleDpCategoria } from "../../core/types";
import { FALE_DP_CATEGORIA_LABEL, FALE_DP_CATEGORIA_ICONE } from "../../core/types";
import { enviarFaleDp } from "../faleDp/repository";
import { iniciais, corAvatar } from "./util";

function useMeusVinculos(pessoaId?: string) {
  const [emps, setEmps] = useState<Emp[]>([]);
  useEffect(() => {
    if (!pessoaId) { setEmps([]); return; }
    const unsub = onSnapshot(
      query(collection(db, "empregados"), where("pessoaId", "==", pessoaId)),
      (snap) => setEmps(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Emp)),
      () => setEmps([]),
    );
    return () => unsub();
  }, [pessoaId]);
  return emps;
}

// ── Minha home ──
export function EmpregadoHome({ pessoa, restNome }: { pessoa: Pessoa; restNome: Record<string, string> }) {
  const emps = useMeusVinculos(pessoa.id);
  const h = new Date().getHours();
  const saud = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  const primeiro = (pessoa.nome || "").split(" ")[0];
  const ativos = emps.filter((e) => (e as any).demissao == null && (e as any).demitidoEm == null);

  return (
    <div className="np-col np-main np-emp">
      <div className="np-emp-hero">
        <span className="np-big" style={{ background: corAvatar(pessoa.id) }}>{iniciais(pessoa.nome)}</span>
        <div>
          <h1>{saud}, {primeiro}.</h1>
          <p>Seu espaço no planejamento.app.</p>
        </div>
      </div>

      <section className="np-block">
        <div className="np-bhead"><Briefcase size={16} /><h3>Meus vínculos</h3></div>
        <div className="np-bbody">
          {ativos.length === 0 && <div className="np-val empty" style={{ fontSize: 13 }}>Nenhum vínculo ativo encontrado.</div>}
          {ativos.map((e) => (
            <div className="np-vinc" key={e.id} style={{ marginBottom: 10 }}>
              <div className="np-vtop" style={{ marginBottom: 0 }}>
                <Briefcase size={15} style={{ color: "var(--np-ink-faint)" }} />
                <span className="np-rest">{restNome[(e as any).restaurantId] || "—"}</span>
                <span className="np-role">{(e as any).cargoNome || (e as any).cargo || ""}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="np-note">
        <ShieldCheck size={17} />
        <div>Em breve aqui: sua <b>escala</b>, sua <b>gorjeta</b> do mês, seus <b>benefícios</b> e os <b>comunicados</b> — tudo self-service, direto do seu celular.</div>
      </div>
    </div>
  );
}

// ── Fale com DP ──
const CATS: FaleDpCategoria[] = ["elogio", "reclamacao", "denuncia", "outros"];

export function FaleDpForm({ pessoa, restaurantId, restNome }: { pessoa: Pessoa; restaurantId: string | null; restNome: Record<string, string> }) {
  const emps = useMeusVinculos(pessoa.id);
  const rids = useMemo(() => {
    const s = new Set<string>();
    emps.forEach((e) => (e as any).restaurantId && s.add((e as any).restaurantId));
    (pessoa.restaurantIds || []).forEach((r) => s.add(r));
    return [...s];
  }, [emps, pessoa.restaurantIds]);

  const [rid, setRid] = useState<string>(restaurantId || rids[0] || "");
  useEffect(() => { if (!rid && rids[0]) setRid(rids[0]); }, [rids, rid]);
  const [cat, setCat] = useState<FaleDpCategoria>("outros");
  const [anonimo, setAnonimo] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [ok, setOk] = useState(false);

  async function enviar() {
    if (!texto.trim() || !rid || enviando) return;
    setEnviando(true);
    try {
      await enviarFaleDp({
        restaurantId: rid, categoria: cat, anonimo, texto,
        autorId: anonimo ? null : pessoa.id,
        autorNome: anonimo ? null : pessoa.nome,
      });
      setOk(true); setTexto("");
    } catch { /* erro silencioso só na UI */ }
    finally { setEnviando(false); }
  }

  if (ok) {
    return (
      <div className="np-col np-main np-emp">
        <div className="np-empty" style={{ minHeight: 300 }}>
          <div>
            <div style={{ fontSize: 30, marginBottom: 10 }}>✅</div>
            <b>Mensagem enviada ao DP.</b><br />
            {anonimo ? "Enviada de forma anônima." : "O DP vai receber e tratar."}
            <div style={{ marginTop: 16 }}><button className="np-btn brand" onClick={() => setOk(false)}>Enviar outra</button></div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="np-col np-main np-emp">
      <div className="np-fhead" style={{ marginBottom: 14 }}>
        <div><h1 style={{ fontSize: 22 }}>Fale com o DP</h1><div className="np-sub">Elogio, reclamação, denúncia ou dúvida — direto pro RH.</div></div>
      </div>

      <section className="np-block">
        <div className="np-bbody">
          {rids.length > 1 && (
            <div className="np-field" style={{ marginBottom: 14 }}>
              <label>Empresa</label>
              <select className="np-input" value={rid} onChange={(e) => setRid(e.target.value)}>
                {rids.map((r) => <option key={r} value={r}>{restNome[r] || r}</option>)}
              </select>
            </div>
          )}

          <label style={{ display: "block", fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em", color: "var(--np-ink-faint)", fontWeight: 700, marginBottom: 6 }}>Categoria</label>
          <div className="np-hero-chips" style={{ justifyContent: "flex-start", marginTop: 0, marginBottom: 16 }}>
            {CATS.map((c) => (
              <button key={c} className="" style={{
                padding: "8px 14px", borderRadius: 30, fontSize: 13, fontWeight: 600,
                border: "1px solid " + (cat === c ? "var(--np-brand)" : "var(--np-line)"),
                background: cat === c ? "var(--np-brand-soft)" : "var(--np-surface)",
                color: cat === c ? "var(--np-brand-ink)" : "var(--np-ink-soft)",
              }} onClick={() => setCat(c)}>{FALE_DP_CATEGORIA_ICONE[c]} {FALE_DP_CATEGORIA_LABEL[c]}</button>
            ))}
          </div>

          <textarea className="np-input" style={{ height: 130, padding: "11px 12px", resize: "vertical" }}
            placeholder="Escreva sua mensagem…" value={texto} onChange={(e) => setTexto(e.target.value)} />

          <label className="np-anon" style={{ display: "flex", alignItems: "center", gap: 9, margin: "14px 0", cursor: "pointer", fontSize: 13.5 }}>
            <input type="checkbox" checked={anonimo} onChange={(e) => setAnonimo(e.target.checked)} />
            Enviar <b>anônimo</b> — seu nome não é registrado.
          </label>

          <button className="np-btn brand" style={{ width: "100%", justifyContent: "center", padding: "11px" }} disabled={enviando || !texto.trim() || !rid} onClick={enviar}>
            {enviando ? "Enviando…" : <><Send size={15} /> Enviar ao DP</>}
          </button>
        </div>
      </section>
    </div>
  );
}
