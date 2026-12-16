// Home do portal novo: uma caixa só, centralizada, com o copiloto. Clean.
// Ao enviar, a pergunta vai pro painel lateral do Copiloto (que então aparece).
import { useState, type FormEvent } from "react";
import { Sparkles, Send } from "lucide-react";
import { LogoMark } from "./Logo";

const SUGESTOES = [
  "Buscar uma pessoa",
  "Montar uma admissão",
  "O que preciso resolver hoje?",
];

export function Inicio({ nome, onAsk }: { nome?: string; onAsk: (texto: string) => void }) {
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
    <div className="np-col np-inicio">
      <div className="np-hero">
        <div className="np-hero-spark"><LogoMark size={56} /></div>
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
    </div>
  );
}
