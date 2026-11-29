// ════════════════════════════════════════════════════════════════════════════
//  Ciclo de vida da sessão de contagem ao vivo (contagemSessoes/{rid}_live).
//  finalizarSessao → vira contagem OFICIAL (snapshot "realizada" + 1 doc por insumo
//  em `contagens`) e apaga o live. cancelarSessao → snapshot "cancelada" (retomável
//  no Histórico) e apaga o live. Compartilhado entre o contador in-app e a Conferência.
// ════════════════════════════════════════════════════════════════════════════
import { addDoc, collection, deleteDoc, doc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { ContagemSessao, Insumo } from "../../core/types";

const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type Ator = { id: string; nome: string };

/** Finaliza a sessão viva como contagem oficial. Retorna o nº de itens gravados. Lança se vazia. */
export async function finalizarSessao(rid: string, sessao: ContagemSessao, insumos: Insumo[], me: Ator): Promise<number> {
  const valores = sessao.valores || {};
  const itens = Object.entries(valores)
    .filter(([, v]) => v && !isNaN(v.qty))
    .map(([id, v]) => ({ insumoId: id, qty: v.qty, porLocal: v.porLocal, obs: v.obs?.trim() || undefined }));
  if (itens.length === 0) throw new Error("Conte pelo menos um item antes de finalizar.");
  const now = new Date().toISOString();
  const data = sessao.data || todayYmd();
  const regRef = await addDoc(collection(db, "contagemSessoes"), sanitizeForFirestore({
    restaurantId: rid, data, nome: sessao.nome || undefined, status: "realizada", valores,
    iniciadoPor: sessao.iniciadoPor || me.id, iniciadoPorNome: sessao.iniciadoPorNome || me.nome, iniciadoEm: sessao.iniciadoEm || now,
    finalizadaEm: now, finalizadaPor: me.id, finalizadaPorNome: me.nome, totalItens: itens.length, atualizadoEm: now,
  }));
  const sessaoId = regRef.id;
  for (const it of itens) {
    const insumo = insumos.find(i => i.id === it.insumoId); if (!insumo) continue;
    await addDoc(collection(db, "contagens"), sanitizeForFirestore({
      restaurantId: rid, insumoId: it.insumoId, insumoNomeSnapshot: insumo.nome, unidadeSnapshot: insumo.unidade,
      qty: it.qty, porLocal: it.porLocal, data, observacao: it.obs, registradoEm: now, registradoPor: me.id, registradoNome: me.nome, sessaoId,
    }));
  }
  await deleteDoc(doc(db, "contagemSessoes", `${rid}_live`)).catch(() => {});
  return itens.length;
}

/** Cancela a sessão viva (guarda em "canceladas", retomável no Histórico). */
export async function cancelarSessao(rid: string, sessao: ContagemSessao, me: Ator): Promise<void> {
  const now = new Date().toISOString();
  await addDoc(collection(db, "contagemSessoes"), sanitizeForFirestore({
    restaurantId: rid, data: sessao.data || todayYmd(), nome: sessao.nome || undefined, status: "cancelada", valores: sessao.valores || {},
    iniciadoPor: sessao.iniciadoPor, iniciadoPorNome: sessao.iniciadoPorNome, iniciadoEm: sessao.iniciadoEm,
    canceladaEm: now, canceladaPorNome: me.nome, totalItens: Object.keys(sessao.valores || {}).length, atualizadoEm: now,
  }));
  await deleteDoc(doc(db, "contagemSessoes", `${rid}_live`)).catch(() => {});
}
