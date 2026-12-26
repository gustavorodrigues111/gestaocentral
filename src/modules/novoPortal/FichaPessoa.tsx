// Ficha única da Pessoa — identidade é fonte única; Empregado é só o vínculo.
import { useEffect, useState } from "react";
import { ShieldCheck, Users, Building2, Pencil, Check, X, ArrowUpRight, Settings2, DoorOpen } from "lucide-react";
import { collection, onSnapshot, query, where, doc, updateDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { Pessoa, Empregado, Cargo } from "../../core/types";
import { iniciais, corAvatar } from "./util";
import { PessoaModal } from "../pessoas/PessoaModal";
import EncerrarVinculoModal from "./EncerrarVinculoModal";

const VINCULO_LABEL: Record<string, string> = {
  clt: "CLT", estagiario: "Estagiário", freela: "Freela",
  prestadorAdm: "Prestador (Adm.)", diretoria: "Diretoria",
  registrado: "CLT", provisorio: "Freela", terceirizado: "Terceirizado",
};

export function FichaPessoa({
  pessoa, cargos, restNome, restaurantId,
}: {
  pessoa: Pessoa;
  cargos: Record<string, Cargo>;
  restNome: Record<string, string>;
  restaurantId?: string | null;
}) {
  // Editor completo (vínculos, acesso, permissões): reusa o PessoaModal testado.
  const [gerenciar, setGerenciar] = useState(false);
  const [encerrarEmp, setEncerrarEmp] = useState<Empregado | null>(null);
  const [vinculos, setVinculos] = useState<Empregado[]>([]);
  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, "empregados"), where("pessoaId", "==", pessoa.id)),
      (snap) => setVinculos(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Empregado)),
      () => setVinculos([]),
    );
    return () => unsub();
  }, [pessoa.id]);

  const [editando, setEditando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [form, setForm] = useState({ nome: "", cpf: "", email: "", whatsapp: "", pix: "" });
  useEffect(() => {
    setForm({
      nome: pessoa.nome || "", cpf: pessoa.cpf || "", email: pessoa.email || "",
      whatsapp: pessoa.whatsapp || "", pix: pessoa.pix || "",
    });
    setEditando(false);
  }, [pessoa]);

  async function salvar() {
    setSalvando(true);
    try {
      await updateDoc(doc(db, "pessoas", pessoa.id), sanitizeForFirestore({
        nome: form.nome.trim(),
        cpf: form.cpf.trim() || null,
        email: form.email.trim(),
        whatsapp: form.whatsapp.trim() || null,
        pix: form.pix.trim() || null,
      }));
      setEditando(false);
    } catch (e) {
      alert("Não consegui salvar: " + (e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <>
      <div className="np-fhead">
        <span className="np-big" style={{ background: corAvatar(pessoa.id) }}>{iniciais(pessoa.nome)}</span>
        <div>
          <h1>{pessoa.nome}</h1>
          <div className="np-sub">
            <span className={`np-pill ${pessoa.ativa === false ? "crit" : "ok"}`}>● {pessoa.ativa === false ? "Inativa" : "Ativa"}</span>
            <span className="np-pill brand">◆ Fonte única</span>
            <span className="np-mono">{pessoa.id.slice(0, 12)}</span>
          </div>
        </div>
      </div>

      <div className="np-note">
        <ShieldCheck size={17} />
        <div><b>Uma pessoa, um cadastro.</b> Nome, CPF, contato e PIX ficam aqui e só aqui. Escala, gorjeta, folha, benefícios e documentos leem destes campos — não guardam cópia.</div>
      </div>

      {/* Identidade */}
      <section className="np-block">
        <div className="np-bhead">
          <h3>Identidade &amp; contato</h3>
          <span className="np-src">◆ fonte única</span>
          {!editando ? (
            <button className="np-btn ghost" style={{ marginLeft: 8, padding: "6px 11px" }} onClick={() => setEditando(true)}><Pencil size={13} /> Editar</button>
          ) : (
            <span style={{ marginLeft: 8, display: "flex", gap: 6 }}>
              <button className="np-btn ghost" style={{ padding: "6px 11px" }} onClick={() => setEditando(false)}><X size={13} /> Cancelar</button>
              <button className="np-btn brand" style={{ padding: "6px 12px" }} disabled={salvando} onClick={salvar}><Check size={13} /> {salvando ? "Salvando…" : "Salvar"}</button>
            </span>
          )}
        </div>
        <div className="np-bbody">
          <div className="np-grid">
            <Campo label="Nome completo" valor={pessoa.nome} editando={editando} v={form.nome} on={(v) => setForm((f) => ({ ...f, nome: v }))} />
            <Campo label="CPF" mono valor={pessoa.cpf} editando={editando} v={form.cpf} on={(v) => setForm((f) => ({ ...f, cpf: v }))} />
            <Campo label="E-mail" valor={pessoa.email} editando={editando} v={form.email} on={(v) => setForm((f) => ({ ...f, email: v }))} usadoPor="Avisos · Admissão · Fechamento" />
            <Campo label="WhatsApp" mono valor={pessoa.whatsapp} editando={editando} v={form.whatsapp} on={(v) => setForm((f) => ({ ...f, whatsapp: v }))} usadoPor="Avisos · Admissão" />
            <Campo label="Chave PIX" mono valor={pessoa.pix} editando={editando} v={form.pix} on={(v) => setForm((f) => ({ ...f, pix: v }))} usadoPor="Freelas · Benefícios · Reembolsos" />
            <div className="np-field">
              <label>Acesso ao sistema</label>
              <div className="np-val">{pessoa.temLogin ? "Sim" : "Não"}{pessoa.isMaster ? " · Master" : ""}</div>
            </div>
            <div className="np-field">
              <label>Dispositivo compartilhado</label>
              <button
                type="button"
                onClick={async () => {
                  try { await updateDoc(doc(db, "pessoas", pessoa.id), { contaCompartilhada: !pessoa.contaCompartilhada }); } catch { /* */ }
                }}
                title="Máquina de uso comum do restaurante: o Operacional pede 'toque no seu nome + PIN'. No login pessoal, não."
                style={{
                  display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer",
                  padding: "6px 12px", borderRadius: 999, fontSize: 13, fontWeight: 600,
                  border: "1px solid var(--np-line)",
                  background: pessoa.contaCompartilhada ? "var(--np-brand)" : "transparent",
                  color: pessoa.contaCompartilhada ? "#fff" : "var(--np-ink-soft)",
                }}
              >
                {pessoa.contaCompartilhada ? "Sim · pede operador" : "Não · conta pessoal"}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Vínculos */}
      <section className="np-block">
        <div className="np-bhead">
          <Users size={16} /><h3>Vínculos de trabalho</h3>
          <span className="np-src" style={{ color: "var(--np-ink-faint)" }}>{vinculos.length} empresa(s)</span>
          {restaurantId && (
            <button className="np-btn brand" style={{ marginLeft: "auto", padding: "6px 12px" }} onClick={() => setGerenciar(true)}>
              <Settings2 size={13} /> Gerenciar cadastro
            </button>
          )}
        </div>
        <div className="np-bbody">
          {vinculos.length === 0 && <div className="np-val empty" style={{ fontSize: 13 }}>Nenhum vínculo de trabalho encontrado para esta pessoa.</div>}
          {vinculos.map((emp) => {
            const cargo = cargos[emp.cargoId];
            const vinc = pessoa.vinculos?.[emp.restaurantId] || cargo?.tipoVinculo || "—";
            const hs = (emp.workSchedules || []).length;
            return (
              <div className="np-vinc" key={emp.id}>
                <div className="np-vtop">
                  <Building2 size={16} style={{ color: "var(--np-ink-faint)" }} />
                  <span className="np-rest">{restNome[emp.restaurantId] || emp.restaurantId}</span>
                  <span className="np-role">{cargo?.nome || emp.cargoId}{cargo?.area ? ` · ${cargo.area}` : ""}</span>
                  <span className={`np-pill ${emp.estaAtivo ? "ok" : "crit"}`} style={{ marginLeft: "auto" }}>{emp.estaAtivo ? "ativa" : "encerrada"}</span>
                  {emp.estaAtivo !== false && restaurantId && (
                    <button
                      className="np-btn ghost"
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      title="Encerrar o vínculo nesta empresa (não inativa a pessoa)"
                      onClick={() => setEncerrarEmp(emp)}
                    >
                      <DoorOpen size={12} /> Encerrar
                    </button>
                  )}
                </div>
                <div className="np-vgrid">
                  <Mini label="Vínculo" v={VINCULO_LABEL[String(vinc)] || String(vinc)} />
                  <Mini label="Cargo" v={cargo?.nome || emp.cargoId} refCatalogo />
                  <Mini label="Horários" v={hs ? `${hs} cadastrado(s)` : "—"} />
                  <Mini label="Benefícios" v={[emp.vtAtivo && "VT", emp.vrAtivo && "VR"].filter(Boolean).join(" + ") || "—"} />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Acesso */}
      <section className="np-block">
        <div className="np-bhead"><h3>Acesso &amp; permissões</h3><span className="np-src">1 perfil por empresa</span></div>
        <div className="np-bbody">
          <div className="np-grid">
            {(pessoa.restaurantIds || []).length === 0 && <div className="np-val empty" style={{ fontSize: 13 }}>Sem empresa vinculada.</div>}
            {(pessoa.restaurantIds || []).map((rid) => (
              <div className="np-field" key={rid}>
                <label>{restNome[rid] || rid}</label>
                <div className="np-val">Perfil: <b>{pessoa.profileIds?.[rid] || (pessoa.permissions?.[rid] ? "permissões legadas" : "—")}</b></div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {gerenciar && restaurantId && (
        <PessoaModal pessoa={pessoa} restaurantId={restaurantId} skin="np" onClose={() => setGerenciar(false)} />
      )}

      {encerrarEmp && (
        <EncerrarVinculoModal
          emp={encerrarEmp}
          empresaNome={restNome[encerrarEmp.restaurantId] || encerrarEmp.restaurantId}
          onClose={() => setEncerrarEmp(null)}
          onDone={() => setEncerrarEmp(null)}
        />
      )}
    </>
  );
}

function Campo({ label, valor, mono, editando, v, on, usadoPor }: {
  label: string; valor?: string; mono?: boolean; editando: boolean; v: string; on: (v: string) => void; usadoPor?: string;
}) {
  return (
    <div className="np-field">
      <label>{label}</label>
      {editando
        ? <input className={`np-input ${mono ? "np-mono" : ""}`} value={v} onChange={(e) => on(e.target.value)} />
        : <div className={`np-val ${mono ? "np-mono" : ""} ${!valor ? "empty" : ""}`}>{valor || "—"}</div>}
      {usadoPor && !editando && <div className="np-usedby">usado por <b>{usadoPor}</b></div>}
    </div>
  );
}

function Mini({ label, v, refCatalogo }: { label: string; v: string; refCatalogo?: boolean }) {
  return (
    <div className="np-mini">
      <label>{label}</label>
      <div className="np-v" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {v}{refCatalogo && <span className="np-ref"><ArrowUpRight size={10} /> catálogo</span>}
      </div>
    </div>
  );
}
