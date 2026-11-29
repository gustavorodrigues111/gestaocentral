// ════════════════════════════════════════════════════════════════════════════
//  F0 · Vincular grupo de WhatsApp ↔ fornecedor.
//  É o pré-requisito do ciclo preditivo: sabendo qual grupo é de qual fornecedor,
//  o sistema pode (1) minerar o histórico de pedidos daquele grupo e (2) enviar o
//  pedido no grupo certo. Grava fornecedor.whatsappGrupoWaId (+ nome snapshot).
//  Grupos vêm de whatsappContatos (ehGrupo==true), mesma fonte do inbox.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { MessageSquare, ChevronDown, ChevronRight, Check, Search } from "lucide-react";
import { collection, onSnapshot, query, where, updateDoc, doc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import type { Fornecedor } from "../../core/types";

type Grupo = { waId: string; nome: string };

export function VincularGruposPanel({ rid }: { rid: string }) {
  const [aberto, setAberto] = useState(false);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [busca, setBusca] = useState("");

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "fornecedores"), where("restaurantId", "==", rid)), (s) =>
      setFornecedores(s.docs.map(d => ({ id: d.id, ...d.data() }) as Fornecedor).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))));
  }, [rid]);

  useEffect(() => {
    // Grupos são globais na instância (não têm restaurantId). Lista todos.
    return onSnapshot(query(collection(db, "whatsappContatos"), where("ehGrupo", "==", true)), (s) =>
      setGrupos(s.docs.map(d => { const x = d.data() as Record<string, unknown>; return { waId: String(x.waId || d.id), nome: String(x.nomeManual || x.nomeGrupo || "Grupo") }; })
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))), () => setGrupos([]));
  }, []);

  const nMapeados = useMemo(() => fornecedores.filter(f => f.whatsappGrupoWaId).length, [fornecedores]);
  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return q ? fornecedores.filter(f => f.nome.toLowerCase().includes(q)) : fornecedores;
  }, [fornecedores, busca]);

  async function vincular(f: Fornecedor, waId: string) {
    const grupo = grupos.find(g => g.waId === waId);
    try {
      await updateDoc(doc(db, "fornecedores", f.id), waId
        ? { whatsappGrupoWaId: waId, whatsappGrupoNome: grupo?.nome || "" }
        : { whatsappGrupoWaId: "", whatsappGrupoNome: "" });
    } catch { /* erro raro de rede; snapshot re-renderiza */ }
  }

  return (
    <div className="mb-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
      <button type="button" onClick={() => setAberto(a => !a)} className="w-full flex items-center gap-2.5 px-3.5 py-3 text-left">
        <span className="shrink-0 w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 grid place-items-center"><MessageSquare size={18} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">Grupos de WhatsApp dos fornecedores</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">Vincule cada fornecedor ao seu grupo — base pra sugerir e enviar os pedidos. {nMapeados}/{fornecedores.length} vinculados.</span>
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
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar fornecedor…"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100" />
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-[28rem] overflow-y-auto">
            {filtrados.map(f => (
              <div key={f.id} className="flex items-center gap-2 py-2">
                <span className="flex-1 min-w-0 text-sm text-gray-800 dark:text-gray-100 truncate inline-flex items-center gap-1.5">
                  {f.whatsappGrupoWaId && <Check size={13} className="text-emerald-500 shrink-0" />}{f.nome}
                </span>
                <select
                  value={f.whatsappGrupoWaId || ""}
                  onChange={e => void vincular(f, e.target.value)}
                  className="shrink-0 max-w-[55%] h-9 text-xs px-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100"
                >
                  <option value="">— sem grupo —</option>
                  {/* mantém o grupo salvo mesmo se sumir da lista atual */}
                  {f.whatsappGrupoWaId && !grupos.some(g => g.waId === f.whatsappGrupoWaId) && (
                    <option value={f.whatsappGrupoWaId}>{f.whatsappGrupoNome || f.whatsappGrupoWaId}</option>
                  )}
                  {grupos.map(g => <option key={g.waId} value={g.waId}>{g.nome}</option>)}
                </select>
              </div>
            ))}
            {filtrados.length === 0 && <div className="text-xs text-gray-400 py-3 text-center">Nenhum fornecedor.</div>}
          </div>
        </div>
      )}
    </div>
  );
}
