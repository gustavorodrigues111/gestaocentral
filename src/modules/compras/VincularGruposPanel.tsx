// ════════════════════════════════════════════════════════════════════════════
//  F0 · Vincular grupo de WhatsApp ↔ fornecedor + MINERAR o padrão de pedidos.
//  (1) Mapeia fornecedor → grupo (fornecedor.whatsappGrupoWaId), mesma fonte do
//      inbox (whatsappContatos ehGrupo).
//  (2) "Analisar pedidos do grupo": lê o histórico de mensagens do grupo e manda
//      pro /api/compras-minerar; a IA extrai cadência + cesta típica e salvamos
//      em comprasPadroes. É a base da sugestão preditiva (F1).
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { MessageSquare, ChevronDown, ChevronRight, Check, Search, Sparkles, Loader2, CalendarDays } from "lucide-react";
import { collection, onSnapshot, query, where, updateDoc, doc, getDocs, setDoc } from "firebase/firestore";
import { db, auth } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { semAcento } from "../../core/texto";
import type { Fornecedor, CompraPadrao } from "../../core/types";

type Grupo = { waId: string; nome: string };
const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export function VincularGruposPanel({ rid }: { rid: string }) {
  const [aberto, setAberto] = useState(false);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [padroes, setPadroes] = useState<Record<string, CompraPadrao>>({});
  const [busca, setBusca] = useState("");
  const [analisando, setAnalisando] = useState<string | null>(null);
  const [verCesta, setVerCesta] = useState<string | null>(null);
  const [erro, setErro] = useState("");

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "fornecedores"), where("restaurantId", "==", rid)), (s) =>
      setFornecedores(s.docs.map(d => ({ id: d.id, ...d.data() }) as Fornecedor).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))));
  }, [rid]);

  useEffect(() => {
    return onSnapshot(query(collection(db, "whatsappContatos"), where("ehGrupo", "==", true)), (s) =>
      setGrupos(s.docs.map(d => { const x = d.data() as Record<string, unknown>; return { waId: String(x.waId || d.id), nome: String(x.nomeManual || x.nomeGrupo || "Grupo") }; })
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))), () => setGrupos([]));
  }, []);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "comprasPadroes"), where("restaurantId", "==", rid)), (s) => {
      const m: Record<string, CompraPadrao> = {};
      s.docs.forEach(d => { const x = { id: d.id, ...d.data() } as CompraPadrao; if (x.fornecedorId) m[x.fornecedorId] = x; });
      setPadroes(m);
    }, () => setPadroes({}));
  }, [rid]);

  const nMapeados = useMemo(() => fornecedores.filter(f => f.whatsappGrupoWaId).length, [fornecedores]);
  const filtrados = useMemo(() => {
    const q = semAcento(busca.trim());
    return q ? fornecedores.filter(f => semAcento(f.nome).includes(q)) : fornecedores;
  }, [fornecedores, busca]);

  async function vincular(f: Fornecedor, waId: string) {
    const grupo = grupos.find(g => g.waId === waId);
    try {
      if (!waId) {
        await updateDoc(doc(db, "fornecedores", f.id), { whatsappGrupoWaId: "", whatsappGrupoNome: "", whatsappGrupoNumeroId: "", envioAutoGrupo: false });
        return;
      }
      // Descobre a LINHA (instância Evolution) dona do grupo pelas mensagens já capturadas.
      let numeroId = "";
      try { const s = await getDocs(query(collection(db, "whatsappMensagens"), where("waId", "==", waId))); numeroId = (s.docs.map(d => d.data() as Record<string, unknown>).find(x => x.numeroId)?.numeroId as string) || ""; } catch { /* sem msgs ainda */ }
      await updateDoc(doc(db, "fornecedores", f.id), { whatsappGrupoWaId: waId, whatsappGrupoNome: grupo?.nome || "", ...(numeroId ? { whatsappGrupoNumeroId: numeroId } : {}) });
    } catch { /* snapshot re-renderiza */ }
  }

  async function analisar(f: Fornecedor) {
    if (!f.whatsappGrupoWaId) return;
    setErro(""); setAnalisando(f.id);
    try {
      const snap = await getDocs(query(collection(db, "whatsappMensagens"), where("waId", "==", f.whatsappGrupoWaId)));
      const msgs = snap.docs.map(d => d.data() as Record<string, unknown>)
        .map(x => ({
          ts: String(x.timestamp || x.recebidoEm || x.origTimestamp || ""),
          autor: String(x.autorNome || (x.direcao === "out" ? "restaurante" : "fornecedor")),
          texto: String(x.texto || ""),
        }))
        .filter(x => x.texto.trim())
        .sort((a, b) => a.ts.localeCompare(b.ts));
      const fsMsgs = msgs.map(x => ({ data: x.ts.slice(0, 10), autor: x.autor, texto: x.texto }));
      const numeroId = (snap.docs.map(d => d.data() as Record<string, unknown>).find(x => x.numeroId)?.numeroId as string | undefined) || "";
      const token = await auth.currentUser?.getIdToken();
      // Backfill automático: histórico que a Evolution já tem guardado do grupo.
      let backMsgs: Array<{ data: string; autor: string; texto: string }> = [];
      try {
        const jid = (f.whatsappGrupoWaId || "").replace(/\D/g, "") + "@g.us";
        const br = await fetch("/api/compras-backfill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token, instancia: numeroId, jid }) });
        const bj = await br.json() as { mensagens?: Array<{ data: string; autor: string; texto: string }> };
        if (Array.isArray(bj.mensagens)) backMsgs = bj.mensagens;
      } catch { /* backfill é best-effort */ }
      // Une capturadas + histórico, dedup (data+texto), ordena e limita.
      const visto = new Set<string>(); const todas: Array<{ data: string; autor: string; texto: string }> = [];
      for (const m of [...fsMsgs, ...backMsgs]) { const k = `${m.data}|${m.texto}`; if (visto.has(k)) continue; visto.add(k); todas.push(m); }
      todas.sort((a, b) => a.data.localeCompare(b.data));
      const mensagens = todas.slice(-800);
      if (mensagens.length === 0) { setErro(`Sem mensagens no grupo de ${f.nome} (nem capturadas nem no histórico da Evolution).`); setAnalisando(null); return; }
      const r = await fetch("/api/compras-minerar", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token, fornecedorNome: f.nome, mensagens }),
      });
      const j = await r.json() as { padrao?: Partial<CompraPadrao> | null; error?: string; aviso?: string };
      if (!r.ok || !j.padrao) { setErro(j.error || j.aviso || `Não consegui extrair um padrão de ${f.nome}.`); setAnalisando(null); return; }
      const p = j.padrao;
      await setDoc(doc(db, "comprasPadroes", `${rid}__${f.id}`), sanitizeForFirestore({
        id: `${rid}__${f.id}`, restaurantId: rid, fornecedorId: f.id, fornecedorNome: f.nome,
        geradoEm: new Date().toISOString(), geradoPor: auth.currentUser?.uid || "",
        cadenciaDias: Array.isArray(p.cadenciaDias) ? p.cadenciaDias : [],
        resumo: p.resumo || "", itens: Array.isArray(p.itens) ? p.itens.slice(0, 40) : [], nPedidos: p.nPedidos || 0,
      }));
    } catch (e) { setErro(e instanceof Error ? e.message : "erro"); }
    finally { setAnalisando(null); }
  }

  return (
    <div className="mb-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
      <button type="button" onClick={() => setAberto(a => !a)} className="w-full flex items-center gap-2.5 px-3.5 py-3 text-left">
        <span className="shrink-0 w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 grid place-items-center"><MessageSquare size={18} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">Grupos de WhatsApp &amp; padrão de pedidos</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">Vincule cada fornecedor ao seu grupo e analise o histórico pra aprender como vocês pedem. {nMapeados}/{fornecedores.length} vinculados.</span>
        </span>
        {aberto ? <ChevronDown size={18} className="text-gray-400 shrink-0" /> : <ChevronRight size={18} className="text-gray-400 shrink-0" />}
      </button>

      {aberto && (
        <div className="border-t border-gray-100 dark:border-gray-800 p-3 space-y-2">
          {grupos.length === 0 && (
            <div className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/15 rounded-lg px-3 py-2">
              Nenhum grupo de WhatsApp encontrado. O número do escritório precisa estar nos grupos e ter recebido mensagem (aparece no Inbox) pra listar aqui.
            </div>
          )}
          {erro && <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-900/15 rounded-lg px-3 py-2">{erro}</div>}
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar fornecedor…"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-[32rem] overflow-y-auto">
            {filtrados.map(f => {
              const pad = padroes[f.id];
              const temGrupo = !!f.whatsappGrupoWaId;
              return (
                <div key={f.id} className="py-2">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 min-w-0 text-sm text-gray-800 dark:text-gray-100 truncate inline-flex items-center gap-1.5">
                      {temGrupo && <Check size={13} className="text-emerald-500 shrink-0" />}{f.nome}
                    </span>
                    <select
                      value={f.whatsappGrupoWaId || ""}
                      onChange={e => void vincular(f, e.target.value)}
                      className="shrink-0 max-w-[55%] h-9 text-xs px-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100"
                    >
                      <option value="">— sem grupo —</option>
                      {temGrupo && !grupos.some(g => g.waId === f.whatsappGrupoWaId) && (
                        <option value={f.whatsappGrupoWaId}>{f.whatsappGrupoNome || f.whatsappGrupoWaId}</option>
                      )}
                      {grupos.map(g => <option key={g.waId} value={g.waId}>{g.nome}</option>)}
                    </select>
                  </div>

                  {temGrupo && (
                    <div className="mt-1.5 pl-5 flex items-center gap-2 flex-wrap">
                      <button type="button" onClick={() => void analisar(f)} disabled={analisando === f.id}
                        className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 disabled:opacity-60">
                        {analisando === f.id ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                        {analisando === f.id ? "Analisando…" : pad ? "Reanalisar" : "Analisar pedidos do grupo"}
                      </button>
                      {pad && (
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 inline-flex items-center gap-1.5 flex-wrap">
                          <CalendarDays size={12} />
                          {pad.cadenciaDias && pad.cadenciaDias.length ? pad.cadenciaDias.map(d => DIAS[d] || "?").join(", ") : "sem cadência clara"}
                          <span>· {pad.nPedidos || 0} pedidos</span>
                          {pad.itens && pad.itens.length > 0 && (
                            <button type="button" onClick={() => setVerCesta(v => v === f.id ? null : f.id)} className="text-indigo-600 dark:text-indigo-400 hover:underline">
                              {verCesta === f.id ? "ocultar cesta" : `ver cesta (${pad.itens.length})`}
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  )}
                  {pad?.resumo && temGrupo && (
                    <div className="mt-1 pl-5 text-[11px] text-gray-500 dark:text-gray-400 italic">{pad.resumo}</div>
                  )}
                  {verCesta === f.id && pad?.itens && (
                    <div className="mt-1.5 pl-5 flex flex-wrap gap-1.5">
                      {pad.itens.map((it, idx) => (
                        <span key={idx} className="text-[11px] bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 rounded-full px-2 py-0.5">
                          {it.nome}{it.qtdTipica != null ? ` · ${it.qtdTipica}${it.unidade ? " " + it.unidade : ""}` : ""}{it.frequencia ? ` ×${it.frequencia}` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {filtrados.length === 0 && <div className="text-xs text-gray-400 py-3 text-center">Nenhum fornecedor.</div>}
          </div>
        </div>
      )}
    </div>
  );
}
