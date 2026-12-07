// ════════════════════════════════════════════════════════════════════════════
//  /api/arquivos — módulo Arquivos: navega e organiza o Drive das empresas pela
//  CONTA CENTRAL (o operador não conecta o próprio Google).
//
//  Ações (POST { action, ... }):
//    status       → { configured }
//    list         → { nodes }                 (pastas + arquivos, campos ricos)
//    node         → { node }                   (metadados de 1 item)
//    ensureFolder → { folderId }               (cria/reaproveita subpasta — Tier 1)
//    rename       → { ok }                      (renomeia; id não muda — Tier 1)
//    move         → { ok }                      (move p/ outro pai; id não muda — Tier 2)
//    trash        → { ok }                      (lixeira, REVERSÍVEL — nunca apaga)
//    untrash      → { ok }                      (restaura da lixeira)
//    upload       → { id, name, webViewLink }   (sobe arquivo via base64)
//    about        → { limit, usage }            (cota de armazenamento)
//
//  Exige usuário logado (Firebase ID token). Credenciais 100% no servidor.
// ════════════════════════════════════════════════════════════════════════════
import { requireUser, AuthError } from "./_auth.js";
import {
  isCentralConfigured, getCentralAccessToken,
  listRich, getNode, ensureSubfolder, renameItem, moveFolder, setTrashed,
  uploadMultipart, getAbout, searchInTree,
} from "./_googleDrive.js";

type VercelReq = { method?: string; headers?: Record<string, string | string[] | undefined>; body?: unknown };
type VercelRes = { status: (code: number) => VercelRes; json: (body: unknown) => void };

export const config = { maxDuration: 60 };

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  try { await requireUser(req); } catch (e) {
    res.status(e instanceof AuthError ? e.status : 401).json({ error: e instanceof Error ? e.message : "Não autorizado." });
    return;
  }
  if ((req.method || "GET") !== "POST") { res.status(405).json({ error: "Use POST." }); return; }

  const b = (req.body || {}) as {
    action?: string; folderId?: string; parentId?: string; name?: string; newName?: string;
    fileId?: string; newParentId?: string; mimeType?: string; data?: string; term?: string;
  };
  const action = String(b.action || "");

  if (action === "status") { res.status(200).json({ configured: isCentralConfigured() }); return; }
  if (!isCentralConfigured()) {
    res.status(503).json({ error: "Conta central do Drive não configurada (faltam env vars na Vercel).", configured: false });
    return;
  }

  try {
    const token = await getCentralAccessToken();

    if (action === "list") {
      if (!b.folderId) { res.status(400).json({ error: "Falta folderId." }); return; }
      const nodes = await listRich(String(b.folderId), token);
      res.status(200).json({ nodes });
      return;
    }
    if (action === "node") {
      if (!b.fileId) { res.status(400).json({ error: "Falta fileId." }); return; }
      const node = await getNode(String(b.fileId), token);
      res.status(200).json({ node });
      return;
    }
    if (action === "search") {
      const term = String(b.term || "").trim();
      if (!b.folderId) { res.status(400).json({ error: "Falta folderId (raiz da empresa)." }); return; }
      if (term.length < 2) { res.status(200).json({ results: [] }); return; }
      const results = await searchInTree(String(b.folderId), term, token);
      res.status(200).json({ results });
      return;
    }
    if (action === "ensureFolder") {
      if (!b.parentId || !b.name) { res.status(400).json({ error: "Faltam parentId/name." }); return; }
      const sub = await ensureSubfolder(String(b.parentId), String(b.name), token);
      res.status(200).json({ folderId: sub.id });
      return;
    }
    if (action === "rename") {
      if (!b.fileId || !b.newName) { res.status(400).json({ error: "Faltam fileId/newName." }); return; }
      await renameItem(String(b.fileId), String(b.newName), token);
      res.status(200).json({ ok: true });
      return;
    }
    if (action === "move") {
      if (!b.fileId || !b.newParentId) { res.status(400).json({ error: "Faltam fileId/newParentId." }); return; }
      await moveFolder(String(b.fileId), String(b.newParentId), token, b.newName ? String(b.newName) : undefined);
      res.status(200).json({ ok: true });
      return;
    }
    if (action === "trash" || action === "untrash") {
      if (!b.fileId) { res.status(400).json({ error: "Falta fileId." }); return; }
      await setTrashed(String(b.fileId), action === "trash", token);
      res.status(200).json({ ok: true });
      return;
    }
    if (action === "upload") {
      if (!b.parentId || !b.name || !b.data) { res.status(400).json({ error: "Faltam parentId/name/data." }); return; }
      const f = await uploadMultipart(String(b.parentId), String(b.name), String(b.mimeType || "application/octet-stream"), String(b.data), token);
      res.status(200).json(f);
      return;
    }
    if (action === "about") {
      const a = await getAbout(token);
      res.status(200).json(a);
      return;
    }
    res.status(400).json({ error: `Ação desconhecida: ${action}` });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "Erro no Drive (Arquivos)." });
  }
}
