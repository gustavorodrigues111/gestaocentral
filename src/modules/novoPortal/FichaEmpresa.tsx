// Ficha única da Empresa — mostra a fonte única com o dado REAL, sinaliza o que
// é legado duplicado, e deixa as 2 ações sensíveis (signatário / sócios) prontas
// pra aplicar com um clique EXPLÍCITO (nunca automático).
import { useEffect, useMemo, useState } from "react";
import { Building2, ShieldCheck, MapPin, FolderOpen, Phone, Users, PenLine, AlertTriangle } from "lucide-react";
import { collection, onSnapshot, query, where, doc, updateDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { Restaurant, Endereco, Pessoa } from "../../core/types";
import { iniciais, corAvatar } from "./util";

const ZAP_PAPEL: { campo: keyof Restaurant; papel: string }[] = [
  { campo: "whatsappFinanceiro", papel: "Financeiro" },
  { campo: "whatsappOperacional", papel: "Operacional" },
  { campo: "whatsappDP", papel: "DP" },
];

export function FichaEmpresa({ rest, masterPessoa }: { rest: Restaurant; masterPessoa: Pessoa | null }) {
  const [ends, setEnds] = useState<Endereco[]>([]);
  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, "enderecos"), where("restaurantId", "==", rest.id)),
      (snap) => setEnds(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Endereco)),
      () => setEnds([]),
    );
    return () => unsub();
  }, [rest.id]);

  // WhatsApp como catálogo (derivado dos campos atuais + eventos)
  const zaps = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const { campo, papel } of ZAP_PAPEL) {
      const n = (rest as any)[campo];
      if (n) (m[n] ||= []).push(papel);
    }
    const ev = rest.eventosConfig?.whatsappAvisos;
    if (ev) (m[ev] ||= []).push("Avisos");
    return Object.entries(m).map(([numero, papeis]) => ({ numero, papeis }));
  }, [rest]);

  const endEventos = rest.eventosConfig?.dadosContratada?.endereco;
  const enderecoStray = !!endEventos;
  const taxStray = rest.taxRate != null;

  return (
    <>
      <div className="np-fhead">
        <span className="np-big" style={{ background: corAvatar(rest.id) }}>{iniciais(rest.nome)}</span>
        <div>
          <h1>{rest.nome}</h1>
          <div className="np-sub">
            <span className={`np-pill ${rest.ativo === false ? "crit" : "ok"}`}>● {rest.ativo === false ? "Inativa" : "Ativa"}</span>
            <span className="np-pill brand">◆ Fonte única</span>
            <span className="np-mono">{rest.id.slice(0, 12)}</span>
          </div>
        </div>
      </div>

      <div className="np-note">
        <ShieldCheck size={17} />
        <div><b>Uma empresa, um cadastro.</b> CNPJ, endereços, Drive e contatos ficam aqui; contratos, admissão, eventos e fechamento puxam daqui — sem redigitar.</div>
      </div>

      {/* Cadastro */}
      <section className="np-block">
        <div className="np-bhead"><Building2 size={16} /><h3>Dados cadastrais</h3><span className="np-src">◆ fonte única</span></div>
        <div className="np-bbody"><div className="np-grid">
          <Linha label="Razão social" v={rest.razaoSocial} />
          <Linha label="CNPJ" mono v={rest.cnpj} usadoPor="Contratos · Eventos · Fechamento" />
          <Linha label="Código contábil" mono v={rest.codigoContabil} />
          <Linha label="Subdomínio" mono v={rest.subdomain ? `${rest.subdomain}.planejamento.app` : undefined} />
        </div></div>
      </section>

      {/* Endereços */}
      <section className="np-block">
        <div className="np-bhead"><MapPin size={16} /><h3>Endereços</h3><span className="np-src">coleção compartilhada</span></div>
        <div className="np-bbody">
          {ends.length === 0 && <div className="np-val empty" style={{ fontSize: 13 }}>Nenhum endereço na coleção.</div>}
          {ends.map((e) => (
            <div className="np-vinc" key={e.id} style={{ marginBottom: 8 }}>
              <div className="np-vtop" style={{ marginBottom: 0 }}>
                <MapPin size={15} style={{ color: "var(--np-ink-faint)" }} />
                <span className="np-rest">{e.apelido}</span>
                <span className="np-role">{e.logradouro || ""}</span>
                {e.ativo === false && <span className="np-pill crit" style={{ marginLeft: "auto" }}>inativo</span>}
              </div>
            </div>
          ))}
          {enderecoStray && (
            <div className="np-note" style={{ margin: "10px 0 0", background: "var(--np-warn-soft)", borderColor: "color-mix(in srgb,var(--np-warn) 30%,transparent)", color: "var(--np-warn)" }}>
              <AlertTriangle size={16} />
              <div>Cópia solta em Eventos: “{endEventos}”. Na migração, Eventos passa a ler da coleção e esta cópia some.</div>
            </div>
          )}
        </div>
      </section>

      {/* Drive + contatos */}
      <section className="np-block">
        <div className="np-bhead"><FolderOpen size={16} /><h3>Drive &amp; contatos</h3><span className="np-src">1 raiz</span></div>
        <div className="np-bbody"><div className="np-grid">
          <Linha label="Pasta raiz (Drive)" v={rest.driveRootFolderNome || (rest.driveRootFolderId ? "configurada" : undefined)} usadoPor="módulos criam subpastas aqui" />
          <Linha label="Contador" v={rest.contatosAdmissao?.contabilidade?.nome || rest.emailContabilidade} />
          <Linha label="Clínica (exames)" v={rest.contatosAdmissao?.clinicaExames?.nome || rest.clinicaExamesNome} />
          <Linha label="Financeiro/Banco" v={rest.contatosAdmissao?.financeiroBanco?.nome} />
        </div></div>
      </section>

      {/* WhatsApp catálogo */}
      <section className="np-block">
        <div className="np-bhead"><Phone size={16} /><h3>WhatsApp da empresa</h3><span className="np-src">catálogo por papel</span></div>
        <div className="np-bbody">
          {zaps.length === 0 && <div className="np-val empty" style={{ fontSize: 13 }}>Nenhum número cadastrado.</div>}
          {zaps.map((z) => (
            <div className="np-vinc" key={z.numero} style={{ marginBottom: 8 }}>
              <div className="np-vtop" style={{ marginBottom: 0 }}>
                <Phone size={15} style={{ color: "var(--np-ink-faint)" }} />
                <span className="np-rest np-mono">{z.numero}</span>
                <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                  {z.papeis.map((p) => <span className="np-pill brand" key={p}>{p}</span>)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Ações sensíveis — só por clique explícito */}
      <SignatarioCard rest={rest} />
      <SociosCard rest={rest} masterPessoa={masterPessoa} />

      {taxStray && (
        <div className="np-note" style={{ background: "var(--np-warn-soft)", borderColor: "color-mix(in srgb,var(--np-warn) 30%,transparent)", color: "var(--np-warn)" }}>
          <AlertTriangle size={16} />
          <div>Taxa de gorjeta legada ({rest.taxRate}%) ainda gravada aqui. A fonte correta é a SplitVersion (vigente por data) — some na migração.</div>
        </div>
      )}
    </>
  );
}

function Linha({ label, v, mono, usadoPor }: { label: string; v?: string; mono?: boolean; usadoPor?: string }) {
  return (
    <div className="np-field">
      <label>{label}</label>
      <div className={`np-val ${mono ? "np-mono" : ""} ${!v ? "empty" : ""}`}>{v || "—"}</div>
      {usadoPor && <div className="np-usedby">usado por <b>{usadoPor}</b></div>}
    </div>
  );
}

// ── Signatário Clicksign (ação sensível) ──
function SignatarioCard({ rest }: { rest: Restaurant }) {
  const [email, setEmail] = useState("");
  const [salvando, setSalvando] = useState(false);
  const atual = rest.clicksignEmpresaNome;
  const jaEhGustavo = (atual || "").toLowerCase().includes("gustavo");

  async function aplicar() {
    if (!email.trim()) { alert("Informe o e-mail que receberá o pedido de assinatura."); return; }
    if (!confirm(`Definir Gustavo Rodrigues da Silva como signatário de admissões de ${rest.nome} (e-mail ${email.trim()})? Isso muda quem assina os próximos contratos.`)) return;
    setSalvando(true);
    try {
      await updateDoc(doc(db, "restaurants", rest.id), sanitizeForFirestore({
        clicksignEmpresaNome: "Gustavo Rodrigues da Silva",
        clicksignEmpresaEmail: email.trim(),
      }));
      alert("Signatário atualizado.");
    } catch (e) { alert("Erro: " + (e as Error).message); }
    finally { setSalvando(false); }
  }

  return (
    <section className="np-block">
      <div className="np-bhead"><PenLine size={16} /><h3>Signatário de admissões (Clicksign)</h3><span className="np-src" style={{ color: "var(--np-warn)" }}>ação sensível</span></div>
      <div className="np-bbody">
        <div className="np-val" style={{ marginBottom: 10 }}>Hoje: <b>{atual || "—"}</b>{rest.clicksignEmpresaEmail ? ` · ${rest.clicksignEmpresaEmail}` : ""}</div>
        {jaEhGustavo ? (
          <div className="np-val empty" style={{ fontSize: 13 }}>Já é você — nada a trocar.</div>
        ) : (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input className="np-input np-mono" style={{ maxWidth: 280 }} placeholder="seu e-mail p/ assinar" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="np-btn brand" disabled={salvando} onClick={aplicar}>{salvando ? "Aplicando…" : "Me pôr como signatário"}</button>
          </div>
        )}
      </div>
    </section>
  );
}

// ── Sócios do fechamento (ação sensível) ──
function SociosCard({ rest, masterPessoa }: { rest: Restaurant; masterPessoa: Pessoa | null }) {
  const [salvando, setSalvando] = useState(false);
  const ids = rest.fechamentoSociosPessoaIds || [];
  const emails = rest.fechamentoSociosEmails || [];
  const whats = rest.fechamentoSociosWhatsapp || [];
  const temAlgo = ids.length + emails.length + whats.length > 0;

  async function soEu() {
    if (!masterPessoa) { alert("Não achei sua Pessoa."); return; }
    if (!confirm(`Deixar SÓ você recebendo o fechamento de ${rest.nome}? Os demais param de receber e-mail/WhatsApp (você readiciona depois).`)) return;
    setSalvando(true);
    try {
      await updateDoc(doc(db, "restaurants", rest.id), sanitizeForFirestore({
        fechamentoSociosPessoaIds: [masterPessoa.id],
        fechamentoSociosEmails: [],
        fechamentoSociosWhatsapp: [],
      }));
      alert("Pronto — só você recebe agora.");
    } catch (e) { alert("Erro: " + (e as Error).message); }
    finally { setSalvando(false); }
  }

  if (!temAlgo) return null;
  return (
    <section className="np-block">
      <div className="np-bhead"><Users size={16} /><h3>Sócios que recebem o fechamento</h3><span className="np-src" style={{ color: "var(--np-warn)" }}>ação sensível</span></div>
      <div className="np-bbody">
        <div className="np-val" style={{ marginBottom: 10 }}>
          Hoje: <b>{ids.length}</b> pessoa(s) + <b>{emails.length}</b> e-mail(s) avulso(s) + <b>{whats.length}</b> WhatsApp avulso(s).
        </div>
        <button className="np-btn outline" disabled={salvando} onClick={soEu}>{salvando ? "Aplicando…" : "Deixar só eu (readiciono depois)"}</button>
      </div>
    </section>
  );
}
