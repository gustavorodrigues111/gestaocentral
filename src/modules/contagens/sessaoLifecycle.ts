// ════════════════════════════════════════════════════════════════════════════
//  Ciclo de vida da sessão de contagem ao vivo (contagemSessoes/{rid}_live).
//  finalizarSessao → vira contagem OFICIAL (snapshot "realizada" + 1 doc por insumo
//  em `contagens`) e apaga o live. cancelarSessao → snapshot "cancelada" (retomável
//  no Histórico) e apaga o live. Compartilhado entre o contador in-app e a Conferência.
//
//  IDEMPOTÊNCIA + VELOCIDADE (fix dez/2026): antes gravava N `addDoc` SEQUENCIAIS
//  (1 ida à rede por item → 200+ itens = lento e "no escuro"), e cada clique/retry
//  criava um snapshot "realizada" NOVO (addDoc = id aleatório) — no Wi-Fi ruim isso
//  gerava várias contagens incompletas até uma completar. Agora:
//   • writeBatch (lote atômico, ~1 ida à rede por lote de 400) → rápido;
//   • ids DETERMINÍSTICOS por (sessão) e (sessão, insumo) + set → retry/duplo-clique/
//     reconexão regravam nos MESMOS docs, nunca duplicam;
//   • o live só é apagado DEPOIS de tudo confirmado → se cair no meio, nada parcial
//     vira oficial e o retry completa sem lixo.
// ════════════════════════════════════════════════════════════════════════════
import { collection, deleteDoc, doc, getDocs, query, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { ContagemSessao, Insumo } from "../../core/types";

const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type Ator = { id: string; nome: string };

// Firestore doc-id seguro a partir de uma string (ISO date, etc.).
const idSafe = (s: string) => (s || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 64) || "x";

/**
 * Finaliza a sessão viva como contagem oficial. Retorna o nº de itens gravados.
 * Lança se vazia. `onProgress(gravados, total)` reporta o avanço (lotes).
 * Idempotente: pode ser chamada de novo após falha de rede sem duplicar.
 */
export async function finalizarSessao(
  rid: string,
  sessao: ContagemSessao,
  insumos: Insumo[],
  me: Ator,
  onProgress?: (gravados: number, total: number) => void,
): Promise<number> {
  const valores = sessao.valores || {};
  const itens = Object.entries(valores)
    .filter(([, v]) => v && !isNaN(v.qty))
    .map(([id, v]) => ({ insumoId: id, qty: v.qty, porLocal: v.porLocal, obs: v.obs?.trim() || undefined }));
  if (itens.length === 0) throw new Error("Conte pelo menos um item antes de finalizar.");
  const now = new Date().toISOString();
  const data = sessao.data || todayYmd();

  // ID determinístico da sessão oficial (idempotente por sessão viva).
  const sessaoId = `${rid}_fin_${idSafe(sessao.iniciadoEm || sessao.id || now)}`;
  const snapshotRef = doc(db, "contagemSessoes", sessaoId);
  const snapshotData = sanitizeForFirestore({
    restaurantId: rid, data, nome: sessao.nome || undefined, status: "realizada", valores,
    iniciadoPor: sessao.iniciadoPor || me.id, iniciadoPorNome: sessao.iniciadoPorNome || me.nome, iniciadoEm: sessao.iniciadoEm || now,
    finalizadaEm: now, finalizadaPor: me.id, finalizadaPorNome: me.nome, totalItens: itens.length, atualizadoEm: now,
  });

  // 1 doc por insumo — id determinístico por (sessão, insumo) → set regrava, não duplica.
  const docs = itens
    .map((it) => {
      const insumo = insumos.find((i) => i.id === it.insumoId);
      if (!insumo) return null;
      return {
        ref: doc(db, "contagens", `${sessaoId}__${idSafe(it.insumoId)}`),
        data: sanitizeForFirestore({
          restaurantId: rid, insumoId: it.insumoId, insumoNomeSnapshot: insumo.nome, unidadeSnapshot: insumo.unidade,
          qty: it.qty, porLocal: it.porLocal, data, observacao: it.obs, registradoEm: now, registradoPor: me.id, registradoNome: me.nome, sessaoId,
        }),
      };
    })
    .filter((d): d is NonNullable<typeof d> => d !== null);

  // Grava em lotes; o ÚLTIMO lote carrega o snapshot "realizada" (só é oficial
  // quando todos os itens já foram confirmados).
  const LOTE = 400;
  onProgress?.(0, docs.length);
  if (docs.length === 0) {
    const b = writeBatch(db); b.set(snapshotRef, snapshotData); await b.commit();
  } else {
    let gravados = 0;
    for (let i = 0; i < docs.length; i += LOTE) {
      const chunk = docs.slice(i, i + LOTE);
      const ultimo = i + LOTE >= docs.length;
      const batch = writeBatch(db);
      for (const d of chunk) batch.set(d.ref, d.data);
      if (ultimo) batch.set(snapshotRef, snapshotData);
      await batch.commit();
      gravados += chunk.length;
      onProgress?.(gravados, docs.length);
    }
  }

  // Só agora apaga o live — se algo acima falhar, o live permanece e o retry completa.
  await deleteDoc(doc(db, "contagemSessoes", `${rid}_live`)).catch(() => {});
  return itens.length;
}

/**
 * Descarta uma contagem FINALIZADA (incompleta/duplicada): apaga as linhas em
 * `contagens` dela em LOTES (rápido, ~1 ida à rede por 400) com progresso, e marca
 * a sessão como "descartada" (retomável). Apaga as linhas → sai do Novo pedido e
 * não polui estoque/sugestões. `onProgress(feito, total)` reporta o avanço.
 */
export async function descartarSessao(
  sessaoId: string,
  me: Ator,
  onProgress?: (feito: number, total: number) => void,
): Promise<void> {
  const now = new Date().toISOString();
  const snap = await getDocs(query(collection(db, "contagens"), where("sessaoId", "==", sessaoId)));
  const refs = snap.docs.map((d) => d.ref);
  const LOTE = 400;
  onProgress?.(0, refs.length);
  let feito = 0;
  for (let i = 0; i < refs.length; i += LOTE) {
    const chunk = refs.slice(i, i + LOTE);
    const batch = writeBatch(db);
    for (const r of chunk) batch.delete(r);
    await batch.commit();
    feito += chunk.length;
    onProgress?.(feito, refs.length);
  }
  // Só marca descartada depois que as linhas sumiram (se cair no meio, o retry completa).
  await updateDoc(doc(db, "contagemSessoes", sessaoId), sanitizeForFirestore({
    status: "descartada", descartadaEm: now, descartadaPorNome: me.nome, atualizadoEm: now, atualizadoPorNome: me.nome,
  }));
}

/** Cancela a sessão viva (guarda em "canceladas", retomável no Histórico). */
export async function cancelarSessao(rid: string, sessao: ContagemSessao, me: Ator): Promise<void> {
  const now = new Date().toISOString();
  // ID determinístico também aqui — abortar 2x (ou retry) não duplica a cancelada.
  const cancelId = `${rid}_cancel_${idSafe(sessao.iniciadoEm || sessao.id || now)}`;
  await setDoc(doc(db, "contagemSessoes", cancelId), sanitizeForFirestore({
    restaurantId: rid, data: sessao.data || todayYmd(), nome: sessao.nome || undefined, status: "cancelada", valores: sessao.valores || {},
    iniciadoPor: sessao.iniciadoPor, iniciadoPorNome: sessao.iniciadoPorNome, iniciadoEm: sessao.iniciadoEm,
    canceladaEm: now, canceladaPorNome: me.nome, totalItens: Object.keys(sessao.valores || {}).length, atualizadoEm: now,
  }));
  await deleteDoc(doc(db, "contagemSessoes", `${rid}_live`)).catch(() => {});
}
