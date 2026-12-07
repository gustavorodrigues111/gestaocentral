// Firestore do módulo Arquivos: auditoria (log completo), permissões por empresa
// e config. Tudo keyed por restaurantId.
import {
  collection, doc, onSnapshot, query, where, orderBy, limit as qlimit,
  addDoc, setDoc, type Unsubscribe,
} from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";

export type ArqAcao =
  | "upload" | "rename" | "move" | "trash" | "untrash"
  | "criarPasta" | "aplicarModelo" | "vinculo";

export type ArqAuditoria = {
  id: string;
  restaurantId: string;
  acao: ArqAcao;
  itemId?: string;
  itemNome: string;
  de?: string;            // origem (pasta/nome anterior)
  para?: string;          // destino (pasta/novo nome)
  porUid: string;
  porNome: string;
  em: string;             // ISO
};

export function ouvirAuditoria(rid: string, cb: (l: ArqAuditoria[]) => void, max = 200): Unsubscribe {
  const q = query(
    collection(db, "arquivosAuditoria"),
    where("restaurantId", "==", rid),
    orderBy("em", "desc"),
    qlimit(max),
  );
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ArqAuditoria));
  }, (e) => console.error("[arquivos] auditoria", e));
}

export async function registrar(a: Omit<ArqAuditoria, "id" | "em">): Promise<void> {
  await addDoc(collection(db, "arquivosAuditoria"), sanitizeForFirestore({ ...a, em: new Date().toISOString() }));
}

// ── Permissões por empresa ───────────────────────────────────────────────────
// Nível por usuário + áreas restritas (só quem está liberado vê/edita).
export type ArqNivel = "nenhum" | "leitor" | "editor" | "gestor" | "admin";
export type ArqPermissoes = {
  id: string;                               // = restaurantId
  usuarios: Record<string, ArqNivel>;       // uid/email → nível
  restritas?: Record<string, string[]>;     // nome da pasta → uids liberados
  atualizadoEm?: string;
};

export function ouvirPermissoes(rid: string, cb: (p: ArqPermissoes | null) => void): Unsubscribe {
  return onSnapshot(doc(db, "arquivosPermissoes", rid), (snap) => {
    cb(snap.exists() ? ({ id: snap.id, ...snap.data() } as ArqPermissoes) : null);
  }, (e) => console.error("[arquivos] permissoes", e));
}

export async function salvarPermissoes(p: ArqPermissoes): Promise<void> {
  await setDoc(doc(db, "arquivosPermissoes", p.id), sanitizeForFirestore({ ...p, atualizadoEm: new Date().toISOString() }), { merge: true });
}

// ── Config por empresa ───────────────────────────────────────────────────────
export type ArqConfig = {
  id: string;                     // = restaurantId
  modeloAplicadoEm?: string;      // última vez que o modelo foi aplicado
  atualizadoEm?: string;
};

export function ouvirConfig(rid: string, cb: (c: ArqConfig | null) => void): Unsubscribe {
  return onSnapshot(doc(db, "arquivosConfig", rid), (snap) => {
    cb(snap.exists() ? ({ id: snap.id, ...snap.data() } as ArqConfig) : null);
  }, (e) => console.error("[arquivos] config", e));
}

export async function salvarConfig(c: ArqConfig): Promise<void> {
  await setDoc(doc(db, "arquivosConfig", c.id), sanitizeForFirestore({ ...c, atualizadoEm: new Date().toISOString() }), { merge: true });
}
