// Repositório do módulo Encomendas. Coleções:
//  - encomendas          : os pedidos (fonte da verdade)
//  - encomendasCatalogo  : catálogo de produtos por empresa
//  - encomendasConfig    : 1 doc por empresa (parâmetros de frete)
//  - encomendasContador  : contador sequencial por empresa+ano (transação)
//
// Numeração: cada pedido recebe um número sequencial por empresa+ano, gerado
// DENTRO da mesma transação que grava o pedido — dois caixas lançando ao mesmo
// tempo nunca pegam o mesmo número, e um número só é consumido se o pedido
// realmente gravar.

import {
  arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, query, runTransaction,
  setDoc, updateDoc, where, type Unsubscribe,
} from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type {
  Encomenda, EncomendaCatalogoItem, EncomendaConfig, EncomendaEvento, EncomendaHistorico, EncomendaRascunho, EncomendaStatus,
} from "../../core/types";
import { inferirE164, phoneKey } from "../reservas/clienteLookup";

// Reconhece cliente recorrente pelo telefone, de graça/barato quando possível.
// 1) Reservas: doc determinístico em clientesPublicLookup (1 getDoc, sem list).
// 2) Eventos: varre os leads do restaurante e casa pelo phoneKey (só se (1)
//    não achou). Disparado só na ação explícita de começar um pedido.
export type ClienteEncontrado = { nome: string; email?: string; origem: "reservas" | "eventos" };
export async function buscarClientePorTelefone(rid: string, telefone: string): Promise<ClienteEncontrado | null> {
  const e164 = inferirE164(telefone);
  if (e164) {
    try {
      const snap = await getDoc(doc(db, "clientesPublicLookup", `${rid}_${e164.replace(/^\+/, "")}`));
      if (snap.exists()) {
        const d = snap.data() as { nome?: string; email?: string };
        if (d.nome) return { nome: d.nome, email: d.email, origem: "reservas" };
      }
    } catch { /* segue pro fallback */ }
  }
  const alvo = phoneKey(telefone);
  if (!alvo) return null;
  try {
    const qs = await getDocs(query(collection(db, "leadsEvento"), where("restaurantId", "==", rid), limit(500)));
    for (const dref of qs.docs) {
      const l = dref.data() as { cliente?: { nome?: string; whatsapp?: string; email?: string } };
      const c = l.cliente;
      if (c?.whatsapp && phoneKey(c.whatsapp) === alvo && c.nome) {
        return { nome: c.nome, email: c.email || undefined, origem: "eventos" };
      }
    }
  } catch { /* sem acesso a leads → ignora */ }
  return null;
}
import type { SeedCategoria } from "./catalogoSeed";

export const uid = () => {
  try { return crypto.randomUUID(); } catch { return "e" + Date.now() + Math.random().toString(36).slice(2); }
};

const COL = "encomendas";
const COL_CAT = "encomendasCatalogo";
const COL_CFG = "encomendasConfig";
const COL_SEQ = "encomendasContador";
const COL_EVT = "encomendasEventos";
const COL_RASC = "encomendasRascunhos";

// ── Eventos ────────────────────────────────────────────────────────────
export function ouvirEventos(rid: string, cb: (l: EncomendaEvento[]) => void): Unsubscribe {
  const q = query(collection(db, COL_EVT), where("restaurantId", "==", rid));
  return onSnapshot(q, (snap) => {
    const l = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as EncomendaEvento);
    // Ativos primeiro; dentro disso, mais recentes no topo.
    l.sort((a, b) =>
      Number(a.status === "arquivado") - Number(b.status === "arquivado") ||
      String(b.criadoEm || "").localeCompare(String(a.criadoEm || "")));
    cb(l);
  }, (e) => console.error("[encomendas] eventos", e));
}

export async function salvarEvento(ev: EncomendaEvento): Promise<void> {
  await setDoc(doc(db, COL_EVT, ev.id), sanitizeForFirestore(ev), { merge: true });
}

export async function excluirEvento(id: string): Promise<void> {
  await deleteDoc(doc(db, COL_EVT, id));
}

// ── Rascunhos (pedidos abandonados no meio) ────────────────────────────────
export function ouvirRascunhos(rid: string, cb: (l: EncomendaRascunho[]) => void): Unsubscribe {
  const q = query(collection(db, COL_RASC), where("restaurantId", "==", rid));
  return onSnapshot(q, (snap) => {
    const l = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as EncomendaRascunho);
    l.sort((a, b) => String(b.atualizadoEm || "").localeCompare(String(a.atualizadoEm || "")));
    cb(l);
  }, (e) => console.error("[encomendas] rascunhos", e));
}

export async function salvarRascunho(r: EncomendaRascunho): Promise<void> {
  await setDoc(doc(db, COL_RASC, r.id), sanitizeForFirestore(r), { merge: true });
}

export async function excluirRascunho(id: string): Promise<void> {
  try { await deleteDoc(doc(db, COL_RASC, id)); } catch (e) { console.error("[encomendas] excluirRascunho", e); }
}

// ── Pedidos ────────────────────────────────────────────────────────────
export function ouvirEncomendas(rid: string, cb: (l: Encomenda[]) => void): Unsubscribe {
  const q = query(collection(db, COL), where("restaurantId", "==", rid));
  return onSnapshot(q, (snap) => {
    const l = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Encomenda);
    // Ordena por data+hora e, dentro do mesmo horário, pelo número.
    l.sort((a, b) =>
      (a.data + (a.hora || "99:99")).localeCompare(b.data + (b.hora || "99:99")) || (a.num - b.num));
    cb(l);
  }, (e) => console.error("[encomendas] ouvir", e));
}

export type NovaEncomenda = Omit<Encomenda, "id" | "num" | "ano" | "restaurantId" | "eventoId" | "eventoNome" | "criadoEm" | "criadoPor" | "status" | "historico">;

/**
 * Cria um pedido alocando o número sequencial do EVENTO na MESMA transação.
 * Retorna o pedido gravado (com id e num). `me` identifica quem lançou.
 */
export async function criarEncomenda(
  rid: string,
  evento: { id: string; nome?: string },
  dados: NovaEncomenda,
  me: { id: string; nome?: string },
): Promise<Encomenda> {
  const ano = Number((dados.data || "").slice(0, 4)) || new Date().getFullYear();
  const id = uid();
  const agora = new Date().toISOString();
  const seqRef = doc(db, COL_SEQ, evento.id);   // contador por evento
  const pedRef = doc(db, COL, id);

  let num = 0;
  await runTransaction(db, async (tx) => {
    const s = await tx.get(seqRef);
    const atual = s.exists() ? Number((s.data() as { seq?: number }).seq || 0) : 0;
    num = atual + 1;
    tx.set(seqRef, { restaurantId: rid, eventoId: evento.id, seq: num, atualizadoEm: agora }, { merge: true });

    const pedido: Encomenda = {
      ...dados,
      id, restaurantId: rid, eventoId: evento.id, eventoNome: evento.nome, num, ano,
      status: "novo",
      criadoEm: agora, criadoPor: me.id, criadoPorNome: me.nome,
      historico: [{ em: agora, porId: me.id, porNome: me.nome, acao: `Pedido criado (nº ${num})` }],
    };
    tx.set(pedRef, sanitizeForFirestore(pedido));
  });

  return { ...dados, id, restaurantId: rid, eventoId: evento.id, eventoNome: evento.nome, num, ano, status: "novo", criadoEm: agora, criadoPor: me.id, criadoPorNome: me.nome };
}

/** Atualiza campos do pedido + adiciona uma entrada de histórico. */
export async function atualizarEncomenda(
  id: string,
  patch: Partial<Encomenda>,
  hist: EncomendaHistorico,
): Promise<void> {
  await updateDoc(doc(db, COL, id), {
    ...sanitizeForFirestore(patch),
    alteradoEm: hist.em,
    alteradoPor: hist.porId,
    historico: arrayUnion(hist),
  });
}

export async function mudarStatus(
  id: string, status: EncomendaStatus, me: { id: string; nome?: string },
): Promise<void> {
  const em = new Date().toISOString();
  const patch: Partial<Encomenda> = { status };
  if (status === "cancelado") { patch.canceladoEm = em; patch.canceladoPor = me.id; }
  await atualizarEncomenda(id, patch, { em, porId: me.id, porNome: me.nome, acao: `Status → ${status}` });
}

export async function marcarPago(
  id: string, pago: boolean, formaPagamento: string | null, me: { id: string; nome?: string },
  extra?: { pagoEm?: string | null; comprovanteUrl?: string | null; comprovanteNome?: string | null },
): Promise<void> {
  const em = new Date().toISOString();
  const patch: Partial<Encomenda> = pago
    ? { pago, formaPagamento, pagoEm: extra?.pagoEm ?? em.slice(0, 10), comprovanteUrl: extra?.comprovanteUrl ?? null, comprovanteNome: extra?.comprovanteNome ?? null }
    : { pago: false, formaPagamento: null, pagoEm: null, comprovanteUrl: null, comprovanteNome: null };
  await atualizarEncomenda(id, patch, {
    em, porId: me.id, porNome: me.nome,
    acao: pago ? `Marcado como pago${formaPagamento ? ` (${formaPagamento})` : ""}` : "Pagamento desmarcado",
  });
}

export async function cancelarEncomenda(id: string, me: { id: string; nome?: string }): Promise<void> {
  await mudarStatus(id, "cancelado", me);
}

/** Exclusão definitiva — só pra quem tem a permissão; a orientação é cancelar. */
export async function excluirEncomenda(id: string): Promise<void> {
  await deleteDoc(doc(db, COL, id));
}

// ── Catálogo ───────────────────────────────────────────────────────────
export function ouvirCatalogo(rid: string, cb: (l: EncomendaCatalogoItem[]) => void): Unsubscribe {
  const q = query(collection(db, COL_CAT), where("restaurantId", "==", rid));
  return onSnapshot(q, (snap) => {
    const l = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as EncomendaCatalogoItem);
    l.sort((a, b) =>
      Number(!!b.destaque) - Number(!!a.destaque) || (a.ordem ?? 999) - (b.ordem ?? 999) || a.nome.localeCompare(b.nome));
    cb(l);
  }, (e) => console.error("[encomendas] catalogo", e));
}

export async function salvarCatalogoItem(item: EncomendaCatalogoItem): Promise<void> {
  await setDoc(doc(db, COL_CAT, item.id), sanitizeForFirestore(item), { merge: true });
}

export async function excluirCatalogoItem(id: string): Promise<void> {
  await deleteDoc(doc(db, COL_CAT, id));
}

/** Semeia o catálogo de um EVENTO a partir do seed do protótipo (modelo Natal). */
export async function semearCatalogo(rid: string, eventoId: string, seed: SeedCategoria[]): Promise<number> {
  let ordem = 0;
  const gravacoes: Promise<void>[] = [];
  for (const cat of seed) {
    for (const it of cat.itens) {
      const item: EncomendaCatalogoItem = {
        id: uid(), restaurantId: rid, eventoId,
        nome: it.nome, categoria: cat.categoria, preco: it.preco, unidade: it.unidade,
        info: it.info, ativo: true, ordem: ordem++, destaque: !!cat.destaque,
      };
      gravacoes.push(salvarCatalogoItem(item));
    }
  }
  await Promise.all(gravacoes);
  return gravacoes.length;
}

// ── Config (frete) ─────────────────────────────────────────────────────
export function ouvirConfig(rid: string, cb: (c: EncomendaConfig | null) => void): Unsubscribe {
  return onSnapshot(doc(db, COL_CFG, rid), (snap) => {
    cb(snap.exists() ? ({ ...(snap.data() as EncomendaConfig), restaurantId: rid }) : null);
  }, (e) => console.error("[encomendas] config", e));
}

export async function salvarConfig(rid: string, cfg: EncomendaConfig): Promise<void> {
  await setDoc(doc(db, COL_CFG, rid), sanitizeForFirestore({ ...cfg, restaurantId: rid, atualizadoEm: new Date().toISOString() }), { merge: true });
}
