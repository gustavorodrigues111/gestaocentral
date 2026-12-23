// Kiosk do Operacional — "toque no seu nome + PIN". É a CAMADA DE IDENTIDADE
// (quem está operando a estação), não autenticação: a estação já está logada
// como conta-de-máquina (ver core/auth/pareamentoMaquina). O Firebase não troca
// de usuário aqui.
//
// A LISTA é curada: só aparecem os OPERADORES cadastrados para o restaurante
// (coleção `comandaOperadores`), não todos os empregados. O PIN é validado de
// verdade contra o hash (SHA-256 + salt do id) via conferirPin.
import { useMemo, useState } from "react";
import { Delete, ArrowLeft } from "lucide-react";
import type { ComandaOperador } from "../../core/types";
import { conferirPin } from "../comandas/comandasRepo";
import { iniciais, corAvatar } from "./util";

export function OperacionalKiosk({ operadores, restaurantId, restNome, onEntrar }: {
  operadores: ComandaOperador[]; restaurantId: string | null; restNome: Record<string, string>; onEntrar: (o: ComandaOperador) => void;
}) {
  const equipe = useMemo(
    () => operadores.filter((o) => o.ativo).sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR")),
    [operadores],
  );

  const [sel, setSel] = useState<ComandaOperador | null>(null);
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState(false);
  const [checando, setChecando] = useState(false);

  function tecla(d: string) { if (pin.length < 6) { setErro(false); setPin(pin + d); } }
  function apagar() { setErro(false); setPin(pin.slice(0, -1)); }
  async function entrar() {
    if (!sel || pin.length < 4 || checando) return;
    setChecando(true); setErro(false);
    const ok = await conferirPin([sel], pin, "qualquer");
    setChecando(false);
    if (ok) onEntrar(ok);
    else { setErro(true); setPin(""); }
  }

  return (
    <div className="np-kiosk">
      <div className="np-kiosk-card">
        <div className="np-kiosk-head">
          <div className="np-kiosk-tt">Operacional {restaurantId && restNome[restaurantId] ? `· ${restNome[restaurantId]}` : ""}</div>
          <div className="np-kiosk-sub">{sel ? "Digite seu PIN" : "Toque no seu nome"}</div>
        </div>

        {!sel ? (
          <div className="np-kiosk-grid">
            {equipe.map((o) => (
              <button key={o.id} className="np-kiosk-person" onClick={() => { setSel(o); setPin(""); setErro(false); }}>
                <span className="np-kiosk-av" style={{ background: corAvatar(o.pessoaId || o.id) }}>{iniciais(o.nome)}</span>
                <span className="np-kiosk-nm">{(o.nome || "").split(" ")[0]}</span>
              </button>
            ))}
            {equipe.length === 0 && (
              <div className="np-empty" style={{ gridColumn: "1 / -1" }}>
                Nenhum operador liberado para este restaurante. Cadastre em <b>Administrativo › Operadores</b>.
              </div>
            )}
          </div>
        ) : (
          <div className="np-kiosk-pin">
            <button className="np-kiosk-back" onClick={() => { setSel(null); setPin(""); setErro(false); }}><ArrowLeft size={15} /> trocar</button>
            <div className="np-kiosk-who">
              <span className="np-kiosk-av big" style={{ background: corAvatar(sel.pessoaId || sel.id) }}>{iniciais(sel.nome)}</span>
              <b>{(sel.nome || "").split(" ").slice(0, 2).join(" ")}</b>
            </div>
            <div className={`np-kiosk-dots ${erro ? "erro" : ""}`}>
              {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={i < pin.length ? "on" : ""} />)}
            </div>
            {erro && <div className="np-kiosk-erro">PIN incorreto. Tente de novo.</div>}
            <div className="np-kiosk-pad">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <button key={d} onClick={() => tecla(d)}>{d}</button>
              ))}
              <button className="ghost" onClick={apagar}><Delete size={18} /></button>
              <button onClick={() => tecla("0")}>0</button>
              <button className="ok" disabled={pin.length < 4 || checando} onClick={entrar}>{checando ? "…" : "Entrar"}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
