// Admin dos OPERADORES do Operacional (superfície Administrativo). Define QUEM
// tem acesso ao kiosk Operacional de um restaurante — lista curada, não todos
// os empregados. Reusa a coleção `comandaOperadores` (cadastro único: o mesmo
// operador/PIN serve o kiosk Operacional E o caixa do Comandas). O PIN é
// guardado em HASH (SHA-256 + salt do id), nunca em texto puro.
import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Trash2, KeyRound, ShieldCheck, Crown, UserPlus, Check, X } from "lucide-react";
import type { ComandaOperador, Pessoa } from "../../core/types";
import { ouvirOperadores, salvarOperador, excluirOperador, hashPin, uid } from "../comandas/comandasRepo";
import { iniciais, corAvatar } from "./util";

type Papel = "comum" | "supervisor" | "master";
const papelDe = (o: ComandaOperador): Papel => (o.master ? "master" : o.supervisor ? "supervisor" : "comum");
const PAPEL_LABEL: Record<Papel, string> = { comum: "Operador", supervisor: "Supervisor", master: "Master" };

export function OperadoresAdmin({ restaurantId, pessoas, restNome }: {
  restaurantId: string | null; pessoas: Pessoa[]; restNome: Record<string, string>;
}) {
  const [operadores, setOperadores] = useState<ComandaOperador[]>([]);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    if (!restaurantId) { setOperadores([]); return; }
    const unsub = ouvirOperadores(restaurantId, setOperadores);
    return () => unsub();
  }, [restaurantId]);

  const nomePessoa = useMemo(() => Object.fromEntries(pessoas.map((p) => [p.id, p.nome])), [pessoas]);
  // pessoas já operadoras (pra não oferecer duplicado)
  const jaOperador = useMemo(() => new Set(operadores.map((o) => o.pessoaId).filter(Boolean) as string[]), [operadores]);

  async function togglePapel(o: ComandaOperador, papel: Papel) {
    await salvarOperador({ ...o, supervisor: papel !== "comum", master: papel === "master" });
  }
  async function toggleAtivo(o: ComandaOperador) { await salvarOperador({ ...o, ativo: !o.ativo }); }
  async function remover(o: ComandaOperador) {
    if (!window.confirm(`Remover ${o.nome} dos operadores? Perde o acesso ao Operacional e ao caixa.`)) return;
    await excluirOperador(o.id);
  }
  async function resetPin(o: ComandaOperador) {
    const pin = await pedirPin(`Novo PIN de ${o.nome} (4 dígitos):`);
    if (!pin) return;
    await salvarOperador({ ...o, pinHash: await hashPin(o.id, pin) });
  }

  if (!restaurantId) return <div className="np-empty">Selecione uma empresa.</div>;

  return (
    <div className="np-ops">
      <div className="np-ops-hd">
        <div>
          <h2>Operadores do Operacional</h2>
          <p>Quem pode usar o kiosk <b>{restNome[restaurantId] || "deste restaurante"}</b> (e o caixa do Comandas). Só estas pessoas aparecem na tela "toque no nome".</p>
        </div>
        <button className="np-ops-add" onClick={() => setAddOpen(true)}><UserPlus size={16} /> Adicionar operador</button>
      </div>

      {operadores.length === 0 ? (
        <div className="np-empty">Nenhum operador ainda. Clique em "Adicionar operador" pra liberar o acesso.</div>
      ) : (
        <div className="np-ops-list">
          {operadores.map((o) => {
            const papel = papelDe(o);
            return (
              <div key={o.id} className={`np-ops-row ${o.ativo ? "" : "off"}`}>
                <span className="np-pav" style={{ background: corAvatar(o.pessoaId || o.id) }}>{iniciais(o.nome)}</span>
                <span className="np-ops-nm">
                  <b>{o.nome}</b>
                  <small>{o.pessoaId && nomePessoa[o.pessoaId] ? "vinculado ao cadastro" : "sem vínculo"}{o.ativo ? "" : " · inativo"}</small>
                </span>
                <div className="np-ops-papel">
                  {(["comum", "supervisor", "master"] as Papel[]).map((p) => (
                    <button key={p} className={papel === p ? "on" : ""} onClick={() => togglePapel(o, p)} title={PAPEL_LABEL[p]}>
                      {p === "comum" ? <KeyRound size={13} /> : p === "supervisor" ? <ShieldCheck size={13} /> : <Crown size={13} />}
                      {PAPEL_LABEL[p]}
                    </button>
                  ))}
                </div>
                <button className="np-ops-mini" onClick={() => resetPin(o)} title="Trocar PIN"><KeyRound size={14} /> PIN</button>
                <button className="np-ops-mini" onClick={() => toggleAtivo(o)} title={o.ativo ? "Desativar" : "Ativar"}>
                  {o.ativo ? <X size={14} /> : <Check size={14} />} {o.ativo ? "Desativar" : "Ativar"}
                </button>
                <button className="np-ops-mini danger" onClick={() => remover(o)} title="Remover"><Trash2 size={14} /></button>
              </div>
            );
          })}
        </div>
      )}

      {addOpen && (
        <AddOperadorModal
          restaurantId={restaurantId}
          pessoas={pessoas}
          jaOperador={jaOperador}
          onClose={() => setAddOpen(false)}
        />
      )}
    </div>
  );
}

// ── Modal: escolher Pessoa (typeahead) + PIN + papel ──
function AddOperadorModal({ restaurantId, pessoas, jaOperador, onClose }: {
  restaurantId: string; pessoas: Pessoa[]; jaOperador: Set<string>; onClose: () => void;
}) {
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<Pessoa | null>(null);
  const [pin, setPin] = useState("");
  const [papel, setPapel] = useState<Papel>("comum");
  const [salvando, setSalvando] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const resultados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const qd = q.replace(/\D/g, "");
    return pessoas
      .filter((p) => p.nome && p.ativa !== false)
      .filter((p) => (p.restaurantIds || []).includes(restaurantId))
      .filter((p) => !jaOperador.has(p.id))
      .filter((p) => !q || (p.nome || "").toLowerCase().includes(q) || (qd && (p.cpf || "").replace(/\D/g, "").includes(qd)))
      .sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR"))
      .slice(0, 8);
  }, [pessoas, busca, restaurantId, jaOperador]);

  async function salvar() {
    if (!sel || pin.length !== 4) return;
    setSalvando(true);
    const id = uid();
    await salvarOperador({
      id, restaurantId, pessoaId: sel.id, nome: sel.nome,
      pinHash: await hashPin(id, pin),
      supervisor: papel !== "comum", master: papel === "master",
      ativo: true, criadoEm: new Date().toISOString(),
    });
    setSalvando(false);
    onClose();
  }

  return (
    <div className="np-modal-back" onClick={onClose}>
      <div className="np-modal" onClick={(e) => e.stopPropagation()}>
        <div className="np-modal-hd"><b>Adicionar operador</b><button onClick={onClose}><X size={16} /></button></div>

        {!sel ? (
          <>
            <div className="np-search">
              <Search size={15} />
              <input ref={inputRef} placeholder="Buscar pessoa por nome ou CPF…" value={busca} onChange={(e) => setBusca(e.target.value)} />
            </div>
            <div className="np-ops-results">
              {resultados.map((p) => (
                <button key={p.id} className="np-ops-result" onClick={() => setSel(p)}>
                  <span className="np-pav" style={{ background: corAvatar(p.id) }}>{iniciais(p.nome)}</span>
                  <span>{p.nome}</span>
                </button>
              ))}
              {busca && resultados.length === 0 && <div className="np-empty">Ninguém encontrado nesta empresa (ou já é operador).</div>}
              {!busca && <div className="np-ops-hint">Digite pra buscar entre as pessoas vinculadas a esta empresa.</div>}
            </div>
          </>
        ) : (
          <div className="np-ops-form">
            <div className="np-ops-selp">
              <span className="np-pav" style={{ background: corAvatar(sel.id) }}>{iniciais(sel.nome)}</span>
              <b>{sel.nome}</b>
              <button className="np-ops-trocar" onClick={() => { setSel(null); setPin(""); }}>trocar</button>
            </div>

            <label className="np-ops-lbl">PIN de 4 dígitos</label>
            <input
              className="np-ops-pin" inputMode="numeric" maxLength={4} placeholder="••••"
              value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            />

            <label className="np-ops-lbl">Papel</label>
            <div className="np-ops-papel big">
              {(["comum", "supervisor", "master"] as Papel[]).map((p) => (
                <button key={p} className={papel === p ? "on" : ""} onClick={() => setPapel(p)}>
                  {p === "comum" ? <KeyRound size={14} /> : p === "supervisor" ? <ShieldCheck size={14} /> : <Crown size={14} />}
                  {PAPEL_LABEL[p]}
                </button>
              ))}
            </div>
            <p className="np-ops-papeldesc">
              {papel === "comum" ? "Usa o Operacional e o caixa; ações sensíveis pedem PIN de supervisor."
                : papel === "supervisor" ? "Pode aprovar exclusões e fechar o caixa."
                : "Acesso total (gestão do Comandas inclusa)."}
            </p>

            <div className="np-modal-ft">
              <button className="np-ops-cancel" onClick={onClose}>Cancelar</button>
              <button className="np-ops-ok" disabled={pin.length !== 4 || salvando} onClick={salvar}>
                <Check size={15} /> {salvando ? "Salvando…" : "Liberar acesso"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// PIN via prompt (reset) — simples; o cadastro usa o modal acima.
async function pedirPin(msg: string): Promise<string | null> {
  const v = window.prompt(msg);
  if (v == null) return null;
  const pin = v.replace(/\D/g, "").slice(0, 4);
  if (pin.length !== 4) { window.alert("O PIN precisa ter 4 dígitos."); return null; }
  return pin;
}
