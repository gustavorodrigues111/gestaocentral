// Home do portal novo: saudação limpa. O copiloto fica FORA desta primeira
// versão (volta quando embarcar IA) — por isso nada de caixa de pergunta aqui.
// A navegação é pelo menu à esquerda.
import { LogoMark } from "./Logo";

export function Inicio({ nome }: { nome?: string }) {
  const h = new Date().getHours();
  const saud = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  const primeiro = (nome || "").split(" ")[0];

  return (
    <div className="np-col np-inicio">
      <div className="np-hero">
        <div className="np-hero-spark"><LogoMark size={56} /></div>
        <h1>{saud}{primeiro ? `, ${primeiro}` : ""}.</h1>
        <p>Escolha uma área no menu à esquerda pra começar.</p>
      </div>
    </div>
  );
}
