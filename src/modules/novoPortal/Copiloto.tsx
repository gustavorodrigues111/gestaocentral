// Copiloto embarcado — painel ancorado na direita. Fala com o motor real
// (/api/agente, config "copiloto": todas as leituras, dados ao vivo). Só-leitura
// por ora; ações que mudam dados viram card de aprovação (próximo passo).
import { useEffect, useRef, useState } from "react";
import { Sparkles, Send, Loader2 } from "lucide-react";
import { useAuth } from "../../core/auth/AuthContext";
import { authHeader } from "../../core/firebase/idToken";

type Msg = { de: "me" | "cop"; txt: string; tools?: string[] };

const INTRO = "Oi! Sou o copiloto. Pergunta o que quiser sobre a operação — pessoas, escala, gorjeta, ponto, vendas, caixa… Eu consulto os dados reais. (Alterações ainda viram card de aprovação.)";

export function Copiloto({ open, seed, onSeedConsumed }: {
  open?: boolean; seed?: string | null; onSeedConsumed?: () => void;
}) {
  const { pessoa } = useAuth();
  const [msgs, setMsgs] = useState<Msg[]>([{ de: "cop", txt: INTRO }]);
  const [txt, setTxt] = useState("");
  const [enviando, setEnviando] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bump = () => requestAnimationFrame(() => scrollRef.current?.scrollTo(0, scrollRef.current?.scrollHeight || 0));

  async function enviarMsg(entrada: string) {
    const msg = (entrada || "").trim();
    if (!msg || enviando) return;
    const historico = msgs.map((m) => ({ role: m.de === "me" ? "user" : "assistant", texto: m.txt }));
    setMsgs((m) => [...m, { de: "me", txt: msg }]);
    setTxt("");
    setEnviando(true);
    bump();
    try {
      const r = await fetch("/api/agente", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ agenteId: "copiloto", mensagem: msg, historico, pessoaNome: pessoa?.nome || "" }),
      });
      const raw = await r.text();
      let j: { resposta?: string; toolCalls?: { tool: string; resumo: string }[]; error?: string } = {};
      try { j = raw ? JSON.parse(raw) : {}; } catch { j = { error: `O servidor demorou pra responder (HTTP ${r.status}).` }; }
      if (!r.ok) setMsgs((m) => [...m, { de: "cop", txt: "⚠️ " + (j.error || "Falha na resposta.") }]);
      else setMsgs((m) => [...m, { de: "cop", txt: j.resposta || "(sem resposta)", tools: (j.toolCalls || []).map((t) => t.resumo).filter(Boolean) }]);
    } catch (e) {
      setMsgs((m) => [...m, { de: "cop", txt: "⚠️ " + (e instanceof Error ? e.message : "Erro de rede.") }]);
    } finally {
      setEnviando(false);
      bump();
    }
  }

  function enviar() { enviarMsg(txt); }

  // pergunta disparada de fora (campo da home)
  useEffect(() => {
    const u = (seed || "").trim();
    if (!u) return;
    enviarMsg(u);
    onSeedConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  return (
    <div className={`np-cop ${open ? "open" : ""}`}>
      <div className="np-cop-head">
        <span className="np-spark"><Sparkles size={16} /></span>
        <div><h3>Copiloto</h3><small>opera com a sua permissão · dados ao vivo</small></div>
      </div>
      <div className="np-cop-scroll" ref={scrollRef}>
        {msgs.map((m, i) => (
          <div key={i}>
            <div className={`np-bubble ${m.de === "me" ? "me" : "them"}`}>{m.txt}</div>
            {m.tools && m.tools.length > 0 && <div className="np-cop-tools">🔎 {m.tools.join(" · ")}</div>}
          </div>
        ))}
        {enviando && <div className="np-bubble them np-cop-think"><Loader2 size={14} className="np-spin" /> consultando os dados…</div>}
      </div>
      <div className="np-cop-ask">
        <Sparkles size={15} style={{ color: "var(--np-ai)" }} />
        <input value={txt} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => e.key === "Enter" && enviar()} placeholder="Peça algo ao copiloto…" disabled={enviando} />
        <button className="send" onClick={enviar} disabled={enviando}><Send size={14} /></button>
      </div>
    </div>
  );
}
