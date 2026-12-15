// Kiosk do Operacional — "toque no seu nome + PIN". É a CAMADA DE IDENTIDADE
// (quem está operando a estação), não autenticação: a estação já está logada
// como conta-de-máquina (ver core/auth/pareamentoMaquina). O Firebase não troca
// de usuário aqui.
//
// ⚠️ MODO PREVIEW: o PIN ainda NÃO é validado nem armazenado. Validação real
// depende de decisão de segurança (endpoint server-side recomendado — nunca PIN
// em texto puro em `pessoas`, que é lido por todo cliente). Enquanto isso, a
// tela só identifica o operador localmente.
import { useMemo, useState } from "react";
import { Delete, ArrowLeft } from "lucide-react";
import type { Pessoa } from "../../core/types";
import { iniciais, corAvatar } from "./util";

export function OperacionalKiosk({ pessoas, restaurantId, restNome, onEntrar }: {
  pessoas: Pessoa[]; restaurantId: string | null; restNome: Record<string, string>; onEntrar: (p: Pessoa) => void;
}) {
  const equipe = useMemo(() => {
    const comNome = pessoas.filter((p) => p.nome);
    const daEmpresa = restaurantId ? comNome.filter((p) => (p.restaurantIds || []).includes(restaurantId)) : comNome;
    const base = daEmpresa.length ? daEmpresa : comNome;
    return [...base].sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR"));
  }, [pessoas, restaurantId]);

  const [sel, setSel] = useState<Pessoa | null>(null);
  const [pin, setPin] = useState("");

  function tecla(d: string) { if (pin.length < 6) setPin(pin + d); }
  function apagar() { setPin(pin.slice(0, -1)); }
  function entrar() { if (sel && pin.length >= 4) onEntrar(sel); }

  return (
    <div className="np-kiosk">
      <div className="np-kiosk-card">
        <div className="np-kiosk-head">
          <div className="np-kiosk-tt">Operacional {restaurantId && restNome[restaurantId] ? `· ${restNome[restaurantId]}` : ""}</div>
          <div className="np-kiosk-sub">{sel ? "Digite seu PIN" : "Toque no seu nome"}</div>
        </div>

        {!sel ? (
          <div className="np-kiosk-grid">
            {equipe.map((p) => (
              <button key={p.id} className="np-kiosk-person" onClick={() => { setSel(p); setPin(""); }}>
                <span className="np-kiosk-av" style={{ background: corAvatar(p.id) }}>{iniciais(p.nome)}</span>
                <span className="np-kiosk-nm">{(p.nome || "").split(" ")[0]}</span>
              </button>
            ))}
            {equipe.length === 0 && <div className="np-empty" style={{ gridColumn: "1 / -1" }}>Nenhuma pessoa vinculada a esta empresa.</div>}
          </div>
        ) : (
          <div className="np-kiosk-pin">
            <button className="np-kiosk-back" onClick={() => { setSel(null); setPin(""); }}><ArrowLeft size={15} /> trocar</button>
            <div className="np-kiosk-who">
              <span className="np-kiosk-av big" style={{ background: corAvatar(sel.id) }}>{iniciais(sel.nome)}</span>
              <b>{(sel.nome || "").split(" ").slice(0, 2).join(" ")}</b>
            </div>
            <div className="np-kiosk-dots">
              {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={i < pin.length ? "on" : ""} />)}
            </div>
            <div className="np-kiosk-pad">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <button key={d} onClick={() => tecla(d)}>{d}</button>
              ))}
              <button className="ghost" onClick={apagar}><Delete size={18} /></button>
              <button onClick={() => tecla("0")}>0</button>
              <button className="ok" disabled={pin.length < 4} onClick={entrar}>Entrar</button>
            </div>
            <div className="np-kiosk-preview">Modo preview — o PIN ainda não é validado. Qualquer PIN com 4+ dígitos entra.</div>
          </div>
        )}
      </div>
    </div>
  );
}
