// ════════════════════════════════════════════════════════════════════════════
//  Google Drive pela CONTA CENTRAL (server-side) — sem o navegador do operador.
//
//  Usa um refresh token de UMA conta Google (Workspace) guardado em env var pra
//  mintar access tokens e arquivar as notas de recebimento. Assim qualquer
//  operador com permissão "receber" sobe nota sem conectar o próprio Drive.
//
//  Os BYTES dos arquivos NÃO passam por aqui (limite de 4,5 MB da Vercel): o
//  backend só inicia uma sessão de upload "resumable" e devolve a URL; o
//  navegador faz o PUT direto no Google. Credenciais ficam 100% no servidor.
//
//  Env vars necessárias (Vercel):
//    GOOGLE_OAUTH_CLIENT_ID      — client id de um OAuth Web client
//    GOOGLE_OAUTH_CLIENT_SECRET  — client secret desse client
//    GOOGLE_DRIVE_REFRESH_TOKEN  — refresh token da conta central (scope drive)
//    GOOGLE_DRIVE_RECEBIMENTOS_ROOT (opcional) — id da pasta/Shared Drive raiz
//
//  Prefixo "_" → a Vercel não expõe como rota.
// ════════════════════════════════════════════════════════════════════════════

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";
// supportsAllDrives cobre My Drive e Shared Drives (Workspace).
const ALL_DRIVES = "supportsAllDrives=true";

export function isCentralConfigured(): boolean {
  return !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET && process.env.GOOGLE_DRIVE_REFRESH_TOKEN);
}

// Cache do access token em memória do lambda (vale enquanto o container vive).
let tokenCache: { token: string; exp: number } | null = null;

export async function getCentralAccessToken(): Promise<string> {
  const now = Date.now();
  if (tokenCache && tokenCache.exp > now + 60_000) return tokenCache.token;
  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID || "",
    client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || "",
    refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN || "",
    grant_type: "refresh_token",
  });
  const resp = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const txt = await resp.text();
  if (!resp.ok) {
    // invalid_grant = refresh token revogado/expirado (ex.: OAuth app em modo
    // "Testing" expira o refresh token em 7 dias). Erro acionável pro operador.
    if (txt.includes("invalid_grant")) {
      throw new Error("A conta central do Google Drive precisa ser reconectada (autorização expirou ou foi revogada). Gere um novo GOOGLE_DRIVE_REFRESH_TOKEN e publique o app OAuth em produção. (invalid_grant)");
    }
    throw new Error(`Falha ao renovar token do Drive central (HTTP ${resp.status}). ${txt.slice(0, 200)}`);
  }
  const j = JSON.parse(txt) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new Error("Resposta do Google sem access_token.");
  tokenCache = { token: j.access_token, exp: now + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

async function driveFetch(url: string, init: RequestInit, token: string): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let msg = `Erro do Google Drive (HTTP ${res.status}).`;
    try { const j = (await res.json()) as { error?: { message?: string } }; if (j?.error?.message) msg = j.error.message; } catch { /* ignora */ }
    throw new Error(msg);
  }
  return res;
}

// Acha (ou cria) uma subpasta por nome dentro de um pai. Idempotente.
export async function ensureSubfolder(parentId: string, name: string, token: string): Promise<{ id: string }> {
  const q = encodeURIComponent(
    `'${parentId}' in parents and name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
  );
  const found = await driveFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id)&includeItemsFromAllDrives=true&${ALL_DRIVES}`,
    { method: "GET" }, token,
  );
  const data = (await found.json()) as { files?: { id: string }[] };
  if (data.files && data.files.length > 0) return { id: data.files[0].id };
  const meta: Record<string, unknown> = { name, mimeType: "application/vnd.google-apps.folder", parents: [parentId] };
  const created = await driveFetch(
    `${DRIVE_API}/files?fields=id&${ALL_DRIVES}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(meta) }, token,
  );
  return { id: ((await created.json()) as { id: string }).id };
}

// Pasta de topo (dentro do ROOT opcional ou My Drive). Genérico — usado pra
// "Recebimentos — X" e "Empregados Ativos — X".
export async function ensureTopFolder(name: string, token: string): Promise<{ id: string; url: string }> {
  const root = process.env.GOOGLE_DRIVE_RECEBIMENTOS_ROOT;
  const parentId = root || "root";
  const { id } = await ensureSubfolder(parentId, name.trim(), token);
  return { id, url: `https://drive.google.com/drive/folders/${id}` };
}

// Baixa um arquivo como base64 (pra reenviar a outro serviço, ex: Clicksign).
export async function downloadFileBase64(fileId: string, token: string): Promise<string> {
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&${ALL_DRIVES}`, { method: "GET" }, token);
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.toString("base64");
}

// Move uma pasta (ou arquivo) pra dentro de outro pai. O id NÃO muda.
// newName opcional renomeia na mesma operação.
export async function moveFolder(folderId: string, newParentId: string, token: string, newName?: string): Promise<void> {
  const cur = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=parents&${ALL_DRIVES}`, { method: "GET" }, token);
  const data = (await cur.json()) as { parents?: string[] };
  const removeParents = (data.parents || []).join(",");
  const url = `${DRIVE_API}/files/${encodeURIComponent(folderId)}?addParents=${encodeURIComponent(newParentId)}`
    + (removeParents ? `&removeParents=${encodeURIComponent(removeParents)}` : "")
    + `&fields=id,parents&${ALL_DRIVES}`;
  await driveFetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(newName ? { name: newName } : {}) }, token);
}

// Lista arquivos (não-pasta, não-lixeira) dentro de uma pasta.
export async function listFolder(folderId: string, token: string): Promise<Array<{ id: string; name: string; webViewLink?: string }>> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const res = await driveFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,webViewLink)&orderBy=name&includeItemsFromAllDrives=true&${ALL_DRIVES}`,
    { method: "GET" }, token,
  );
  const data = (await res.json()) as { files?: Array<{ id: string; name: string; webViewLink?: string }> };
  return data.files ?? [];
}

// Lista só as SUBPASTAS (mimeType folder) diretas de um pai. Usado pelo módulo
// Arquivos pra casar por nome normalizado (reusar pasta existente mesmo com
// grafia diferente) em vez de criar duplicata por match exato.
export async function listSubfolders(parentId: string, token: string): Promise<Array<{ id: string; name: string }>> {
  const q = encodeURIComponent(`'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const res = await driveFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name)&orderBy=name&pageSize=1000&includeItemsFromAllDrives=true&${ALL_DRIVES}`,
    { method: "GET" }, token,
  );
  const data = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return data.files ?? [];
}

// Upload direto (multipart) pela conta central — recebe base64 do front e sobe
// pro Google. Evita CORS do resumable no navegador. Limitado a ~4,5 MB (limite
// de payload da serverless) — o front comprime imagens antes de mandar.
export async function uploadMultipart(parentId: string, name: string, mimeType: string, base64: string, token: string): Promise<{ id: string; name: string; webViewLink?: string }> {
  const boundary = "gc_boundary_" + base64.length.toString(36) + name.length.toString(36);
  const meta = JSON.stringify({ name, parents: [parentId] });
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\nContent-Type: ${mimeType || "application/octet-stream"}\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64}\r\n` +
    `--${boundary}--`;
  const resp = await fetch(
    `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,name,webViewLink&${ALL_DRIVES}`,
    { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` }, body },
  );
  const txt = await resp.text();
  if (!resp.ok) throw new Error(`Falha no upload (HTTP ${resp.status}). ${txt.slice(0, 200)}`);
  return JSON.parse(txt) as { id: string; name: string; webViewLink?: string };
}

// Inicia um upload resumable e devolve a URL de sessão (pro browser dar PUT).
export async function initResumableUpload(parentId: string, name: string, mimeType: string, token: string): Promise<string> {
  const meta = { name, parents: [parentId] };
  const resp = await fetch(
    `${DRIVE_UPLOAD}/files?uploadType=resumable&fields=id,name,webViewLink&${ALL_DRIVES}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(meta),
    },
  );
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    throw new Error(`Falha ao iniciar upload (HTTP ${resp.status}). ${txt.slice(0, 200)}`);
  }
  const location = resp.headers.get("location") || resp.headers.get("Location");
  if (!location) throw new Error("Google não devolveu a URL de upload (location).");
  return location;
}

// ── Módulo Arquivos: listagem rica + renomear + lixeira (soft-delete) ────────

export type DriveNode = {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size?: number;              // bytes (arquivos; pastas não têm)
  modifiedTime?: string;      // ISO
  createdTime?: string;       // ISO
  ownerEmail?: string;        // dono (pra marcar externos)
  ownerName?: string;
  webViewLink?: string;
  md5?: string;               // só arquivos binários — base da dedup
  iconLink?: string;
};

type RawFile = {
  id: string; name: string; mimeType: string; size?: string;
  modifiedTime?: string; createdTime?: string; webViewLink?: string;
  md5Checksum?: string; iconLink?: string;
  owners?: Array<{ emailAddress?: string; displayName?: string }>;
};

function toNode(f: RawFile): DriveNode {
  const isFolder = f.mimeType === "application/vnd.google-apps.folder";
  const owner = f.owners && f.owners[0];
  return {
    id: f.id, name: f.name, mimeType: f.mimeType, isFolder,
    ...(f.size ? { size: Number(f.size) } : {}),
    ...(f.modifiedTime ? { modifiedTime: f.modifiedTime } : {}),
    ...(f.createdTime ? { createdTime: f.createdTime } : {}),
    ...(owner?.emailAddress ? { ownerEmail: owner.emailAddress } : {}),
    ...(owner?.displayName ? { ownerName: owner.displayName } : {}),
    ...(f.webViewLink ? { webViewLink: f.webViewLink } : {}),
    ...(f.md5Checksum ? { md5: f.md5Checksum } : {}),
    ...(f.iconLink ? { iconLink: f.iconLink } : {}),
  };
}

// Lista filhos (pastas + arquivos) de uma pasta, com campos ricos. Pagina até o
// fim (pageSize 1000) — confiável, sem o problema de relevância do listFolder.
export async function listRich(folderId: string, token: string): Promise<DriveNode[]> {
  const fields = "nextPageToken,files(id,name,mimeType,size,modifiedTime,createdTime,webViewLink,md5Checksum,iconLink,owners(emailAddress,displayName))";
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const out: DriveNode[] = [];
  let pageToken: string | undefined;
  do {
    const url = `${DRIVE_API}/files?q=${q}&fields=${encodeURIComponent(fields)}&orderBy=folder,name&pageSize=1000&includeItemsFromAllDrives=true&${ALL_DRIVES}`
      + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
    const res = await driveFetch(url, { method: "GET" }, token);
    const data = (await res.json()) as { files?: RawFile[]; nextPageToken?: string };
    (data.files || []).forEach((f) => out.push(toNode(f)));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out;
}

// Busca por nome (arquivos + pastas) ESCOPADA à árvore de uma empresa (rootId).
// O Drive não filtra subárvore nativamente: faz `name contains` amplo (tudo que a
// conta central vê) e, pra cada acerto, sobe a cadeia de pais até achar rootId —
// descarta o que não é dessa empresa (privacidade entre empresas) e monta o caminho.
export async function searchInTree(
  rootId: string, term: string, token: string, max = 40,
): Promise<Array<DriveNode & { path: string }>> {
  const safe = term.replace(/[\\']/g, "\\$&");
  const fields = "nextPageToken,files(id,name,mimeType,size,modifiedTime,createdTime,webViewLink,md5Checksum,iconLink,owners(emailAddress,displayName),parents)";
  const q = encodeURIComponent(`name contains '${safe}' and trashed = false`);
  const hits: Array<RawFile & { parents?: string[] }> = [];
  let pageToken: string | undefined;
  do {
    const url = `${DRIVE_API}/files?q=${q}&fields=${encodeURIComponent(fields)}&orderBy=folder,name&pageSize=100&includeItemsFromAllDrives=true&${ALL_DRIVES}`
      + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
    const res = await driveFetch(url, { method: "GET" }, token);
    const data = (await res.json()) as { files?: Array<RawFile & { parents?: string[] }>; nextPageToken?: string };
    (data.files || []).forEach((f) => hits.push(f));
    pageToken = data.nextPageToken;
  } while (pageToken && hits.length < 500);

  // Cache de pai → {name, parents} (muitos acertos compartilham a mesma área/subpasta).
  const cache = new Map<string, { name: string; parents?: string[] }>();
  async function meta(id: string): Promise<{ name: string; parents?: string[] }> {
    const c = cache.get(id); if (c) return c;
    const r = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}?fields=id,name,parents&${ALL_DRIVES}`, { method: "GET" }, token);
    const j = (await r.json()) as { name?: string; parents?: string[] };
    const m = { name: j.name || "?", parents: j.parents };
    cache.set(id, m);
    return m;
  }

  const out: Array<DriveNode & { path: string }> = [];
  for (const f of hits) {
    if (out.length >= max) break;
    const chain: string[] = [];
    let cur: string | undefined = (f.parents || [])[0];
    let achou = false, guard = 0;
    while (cur && guard++ < 25) {
      if (cur === rootId) { achou = true; break; }
      const m = await meta(cur);
      chain.unshift(m.name);
      cur = (m.parents || [])[0];
    }
    if (!achou) continue;                                   // não é dessa empresa
    out.push({ ...toNode(f), path: chain.join(" › ") });
  }
  return out;
}

// Metadados de um item só (pra conferir pasta/dono antes de agir).
export async function getNode(fileId: string, token: string): Promise<DriveNode> {
  const fields = "id,name,mimeType,size,modifiedTime,createdTime,webViewLink,md5Checksum,iconLink,owners(emailAddress,displayName)";
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}&${ALL_DRIVES}`, { method: "GET" }, token);
  return toNode((await res.json()) as RawFile);
}

// Renomeia um item (pasta ou arquivo). O id NÃO muda — links continuam valendo.
export async function renameItem(fileId: string, newName: string, token: string): Promise<void> {
  await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id&${ALL_DRIVES}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newName }) }, token,
  );
}

// Lixeira (soft-delete, REVERSÍVEL): trashed=true. Nunca apaga de verdade.
export async function setTrashed(fileId: string, trashed: boolean, token: string): Promise<void> {
  await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id&${ALL_DRIVES}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed }) }, token,
  );
}

// ── appProperties: carimbo invisível de "dono" da pasta (empresaId) ──────────
// appProperties são pares chave→valor privados do app (não aparecem pro usuário
// no Drive). Usamos pra gravar `gcEmpresaId` na pasta raiz de cada empresa e
// barrar, no upload, que documentos de uma empresa caiam na pasta de outra.

// Lê os appProperties de um item (pasta/arquivo). {} se não houver nenhum.
export async function getAppProperties(fileId: string, token: string): Promise<Record<string, string>> {
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=appProperties&${ALL_DRIVES}`, { method: "GET" }, token);
  const j = (await res.json()) as { appProperties?: Record<string, string> };
  return j.appProperties || {};
}

// Mescla appProperties (PATCH mescla chaves; valor null removeria a chave).
export async function setAppProperties(fileId: string, props: Record<string, string>, token: string): Promise<void> {
  await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id&${ALL_DRIVES}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appProperties: props }) }, token,
  );
}

// Cota de armazenamento da conta central (pra avaliar espaço antes de copiar).
export async function getAbout(token: string): Promise<{ limit?: number; usage?: number; usageInDrive?: number }> {
  const res = await driveFetch(`${DRIVE_API}/about?fields=storageQuota`, { method: "GET" }, token);
  const data = (await res.json()) as { storageQuota?: { limit?: string; usage?: string; usageInDrive?: string } };
  const q = data.storageQuota || {};
  return {
    ...(q.limit ? { limit: Number(q.limit) } : {}),
    ...(q.usage ? { usage: Number(q.usage) } : {}),
    ...(q.usageInDrive ? { usageInDrive: Number(q.usageInDrive) } : {}),
  };
}
