// Copiloto embarcado — painel + framework de aprovação. Age COM a permissão do
// operador (recebe a pessoa logada). O "cérebro" (LLM) conecta no próximo passo
// via endpoint; aqui já está a casca: conversa, roteador de intenções simples e
// os CARDS DE APROVAÇÃO (nenhuma ação sensível dispara sem o seu clique).
import { useEffect, useRef, useState } from "react";
import { Sparkles, Send, Check, SlidersHorizontal } from "lucide-react";
import type { Pessoa } from "../../core/types";

type Msg = { de: "me" | "cop"; txt: string };

export function Copiloto({ pessoas, onAbrirPessoa, open, seed, onSeedConsumed }: {
  pessoas: Pessoa[]; onAbrirPessoa: (id: string) => void; open?: boolean;
  seed?: string | null; onSeedConsumed?: () => void;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([
    { de: "cop", txt: "Oi! Eu opero o sistema com a sua permissão. Peça pra buscar alguém, criar/editar cadastro, montar uma admissão — toda ação sensível vira um card pra você aprovar." },
  ]);
  const [txt, setTxt] = useState("");
  const [card, setCard] = useState<null | "admissao">(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  function responder(user: string) {
    const q = user.trim().toLowerCase();
    // roteador local simples (placeholder do motor LLM)
    if (q.startsWith("buscar ") || q.startsWith("busca ") || q.startsWith("achar ")) {
      const termo = user.replace(/^\s*(buscar|busca|achar)\s+/i, "").trim().toLowerCase();
      const achados = pessoas.filter((p) => (p.nome || "").toLowerCase().includes(termo)).slice(0, 5);
      if (achados.length === 0) return `Não achei ninguém com “${termo}”.`;
      if (achados.length === 1) { onAbrirPessoa(achados[0].id); return `Abri a ficha de ${achados[0].nome}.`; }
      return `Achei ${achados.length}: ${achados.map((a) => a.nome).join(", ")}. Clique na lista à esquerda pra abrir.`;
    }
    if (q.includes("admiss") || q.includes("admitir") || q.includes("contratar")) {
      setCard("admissao");
      return "Montei uma admissão de exemplo — confira os pontos legais e aprove abaixo. (A leitura da Convenção/CLT e o preenchimento real entram quando o motor conectar.)";
    }
    return "Entendi. O motor que interpreta linguagem livre e opera de ponta a ponta conecta no próximo passo; por ora eu já busco pessoas (ex.: “buscar Mariana”) e demonstro o card de aprovação (ex.: “admitir garçonete”).";
  }

  function enviar() {
    const u = txt.trim();
    if (!u) return;
    const resp = responder(u);
    setMsgs((m) => [...m, { de: "me", txt: u }, { de: "cop", txt: resp }]);
    setTxt("");
    requestAnimationFrame(() => scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight));
  }

  // pergunta disparada de fora (ex.: campo da home)
  useEffect(() => {
    const u = (seed || "").trim();
    if (!u) return;
    const resp = responder(u);
    setMsgs((m) => [...m, { de: "me", txt: u }, { de: "cop", txt: resp }]);
    onSeedConsumed?.();
    requestAnimationFrame(() => scrollRef.current?.scrollTo(0, scrollRef.current?.scrollHeight || 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  return (
    <div className={`np-cop ${open ? "open" : ""}`}>
      <div className="np-cop-head">
        <span className="np-spark"><Sparkles size={16} /></span>
        <div><h3>Copiloto</h3><small>opera com a sua permissão · confere CLT + Convenção</small></div>
      </div>
      <div className="np-cop-scroll" ref={scrollRef}>
        {msgs.map((m, i) => (
          <div key={i} className={`np-bubble ${m.de === "me" ? "me" : "them"}`}>{m.txt}</div>
        ))}
        {card === "admissao" && (
          <div className="np-actcard">
            <div className="ah"><Sparkles size={13} /> Admissão · exemplo</div>
            <div className="ab">
              <div className="np-arow"><span className="k">Cargo</span><span className="v">Garçonete</span></div>
              <div className="np-arow"><span className="k">Jornada</span><span className="v">42h · 6×1</span></div>
              <div className="np-chk"><span className="i ok">✓</span><div>Jornada 42h dentro do teto<cite>CLT art. 58</cite></div></div>
              <div className="np-chk"><span className="i ok">✓</span><div>Intervalo de 1h previsto<cite>CLT art. 71</cite></div></div>
              <div className="np-chk"><span className="i warn">!</span><div>Revisar piso da Convenção SP<cite>CCT Sinthoresp</cite></div></div>
            </div>
            <div className="np-actbtns">
              <button className="np-btn ghost" style={{ flex: 1, justifyContent: "center" }} onClick={() => setCard(null)}><SlidersHorizontal size={13} /> Ajustar</button>
              <button className="np-btn ai" style={{ flex: 1, justifyContent: "center" }} onClick={() => { setCard(null); setMsgs((m) => [...m, { de: "cop", txt: "Aprovado (exemplo). Com o motor conectado, eu criaria a Pessoa + vínculo e geraria o contrato na Fábrica." }]); }}><Check size={13} /> Aprovar</button>
            </div>
          </div>
        )}
      </div>
      <div className="np-cop-ask">
        <Sparkles size={15} style={{ color: "var(--np-ai)" }} />
        <input value={txt} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => e.key === "Enter" && enviar()} placeholder="Peça algo ao copiloto…" />
        <button className="send" onClick={enviar}><Send size={14} /></button>
      </div>
    </div>
  );
}
