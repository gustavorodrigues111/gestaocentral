// ════════════════════════════════════════════════════════════════════════════
//  Cliente do módulo Arquivos (via /api/arquivos) — navega e organiza o Drive
//  das empresas pela conta central. Mesmas credenciais do recebimento/admissão.
//
//  O upload reaproveita centralUpload (driveCentral) — já comprime imagem e
//  respeita o limite de payload da serverless.
// ════════════════════════════════════════════════════════════════════════════
import { authHeader } from "../firebase/idToken";

export type DriveNode = {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size?: number;
  modifiedTime?: string;
  createdTime?: string;
  ownerEmail?: string;
  ownerName?: string;
  webViewLink?: string;
  md5?: string;
  iconLink?: string;
};

async function post<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 55_000);
  let resp: Response;
  try {
    resp = await fetch("/api/arquivos", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: JSON.stringify({ action, ...extra }),
      signal: ctrl.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new Error(`O Drive não respondeu a tempo (ação "${action}"). Tente de novo.`);
    throw new Error(`Sem conexão com o Drive (ação "${action}"): ${e instanceof Error ? e.message : "erro de rede"}`);
  } finally { clearTimeout(t); }
  const j = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error((j as { error?: string }).error || `Falha no Drive na ação "${action}" (HTTP ${resp.status}).`);
  return j as T;
}

let statusCache: boolean | null = null;
export async function arquivosConfigured(): Promise<boolean> {
  if (statusCache !== null) return statusCache;
  try { statusCache = !!(await post<{ configured: boolean }>("status")).configured; }
  catch { statusCache = false; }
  return statusCache;
}

export async function arqList(folderId: string): Promise<DriveNode[]> {
  return (await post<{ nodes: DriveNode[] }>("list", { folderId })).nodes || [];
}
export async function arqNode(fileId: string): Promise<DriveNode> {
  return (await post<{ node: DriveNode }>("node", { fileId })).node;
}
export type DriveHit = DriveNode & { path: string };
export async function arqSearch(rootId: string, term: string): Promise<DriveHit[]> {
  return (await post<{ results: DriveHit[] }>("search", { folderId: rootId, term })).results || [];
}
export async function arqEnsureFolder(parentId: string, name: string): Promise<string> {
  return (await post<{ folderId: string }>("ensureFolder", { parentId, name })).folderId;
}
export async function arqRename(fileId: string, newName: string): Promise<void> {
  await post("rename", { fileId, newName });
}
export async function arqMove(fileId: string, newParentId: string, newName?: string): Promise<void> {
  await post("move", { fileId, newParentId, ...(newName ? { newName } : {}) });
}
export async function arqTrash(fileId: string): Promise<void> { await post("trash", { fileId }); }
export async function arqUntrash(fileId: string): Promise<void> { await post("untrash", { fileId }); }
export async function arqAbout(): Promise<{ limit?: number; usage?: number; usageInDrive?: number }> {
  return post("about");
}
