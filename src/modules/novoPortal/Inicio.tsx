// Home do portal novo: saudação + copiloto minimalista (campo que joga a
// pergunta no Copiloto) + atalhos + cards de avisos reais (useAvisos) e números
// de relance. Objetivo: dar um ponto de partida vivo em vez de cair numa lista.
import { useState, type FormEvent } from "react";
import { Sparkles, Send, Users, Building2, Bell, ArrowRight } from "lucide-react";
import { useAvisos } from "../chat/useAvisos";

const SUGESTOES = [
  "Buscar uma pessoa",
  "Montar uma admissão",
  "O que preciso resolver hoje?",
];

export function Inicio({ nome, pessoasAtivas, empresas, onAsk, onIrAvisos }: {
  nome?: string; pessoasAtivas: number; empresas: number;
  onAsk: (texto: string) => void; onIrAvisos?: () => void;
}) {
  const avisos = useAvisos();
  const [txt, setTxt] = useState("");
  const h = new Date().getHours();
  const saud = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  const primeiro = (nome || "").split(" ")[0];

  function enviar(e: FormEvent) {
    e.preventDefault();
    const u = txt.trim();
    if (!u) return;
    onAsk(u);
    setTxt("");
  }

  return (
    <div className="np-main np-inicio">
      {/* hero + copiloto */}
      <div className="np-hero">
        <div className="np-hero-spark"><Sparkles size={18} /></div>
        <h1>{saud}{primeiro ? `, ${primeiro}` : ""}.</h1>
        <p>No que posso ajudar? Peça pra buscar alguém, montar uma admissão ou ver o que está pendente.</p>
        <form className="np-hero-ask" onSubmit={enviar}>
          <Sparkles size={16} />
          <input value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Escreva pro copiloto…" autoFocus />
          <button type="submit" aria-label="Enviar"><Send size={15} /></button>
        </form>
        <div className="np-hero-chips">
          {SUGESTOES.map((s) => (
            <button key={s} onClick={() => onAsk(s)}>{s}</button>
          ))}
        </div>
      </div>

      {/* números de relance */}
      <div className="np-tiles">
        <div className="np-tile">
          <span className="ic"><Users size={16} /></span>
          <div><b>{pessoasAtivas}</b><small>pessoas nesta empresa</small></div>
        </div>
        <div className="np-tile">
          <span className="ic"><Building2 size={16} /></span>
          <div><b>{empresas}</b><small>empresas</small></div>
        </div>
        <div className="np-tile">
          <span className="ic ai"><Bell size={16} /></span>
          <div><b>{avisos.length}</b><small>avisos pra você</small></div>
        </div>
      </div>

      {/* avisos */}
      <section className="np-block" style={{ marginTop: 6 }}>
        <div className="np-bhead">
          <Bell size={16} /><h3>Avisos</h3>
          {avisos.length > 0 && onIrAvisos && (
            <button className="np-src" style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4 }} onClick={onIrAvisos}>
              ver todos <ArrowRight size={12} />
            </button>
          )}
        </div>
        <div className="np-bbody">
          {avisos.length === 0 ? (
            <div className="np-empty" style={{ padding: "22px 0" }}>Tudo em dia — nenhum aviso pendente. 🎉</div>
          ) : (
            <div className="np-avisos">
              {avisos.slice(0, 6).map((a) => (
                <div className="np-aviso" key={a.id}>
                  <span className="np-aviso-ic">{a.icone || "🔔"}</span>
                  <div className="np-aviso-tx">
                    <b>{a.titulo}</b>
                    {a.descricao && <span>{a.descricao}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
