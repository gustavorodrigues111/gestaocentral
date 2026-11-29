// ════════════════════════════════════════════════════════════════════════════
//  /api/compras-backfill — puxa o HISTÓRICO que a Evolution já guardou de um grupo
//  (chat/findMessages), pra o minerador ter mais base além do que o webhook
//  capturou. Automático: só precisa do número que MONITORA (está na Evolution e
//  nos grupos) — o número que envia pedido é irrelevante aqui.
//  Resolve a instância: usa a passada (numeroId das msgs já salvas) ou, se faltar,
//  a 1ª instância de fetchInstances. Devolve mensagens {data, autor, texto}.
// ════════════════════════════════════════════════════════════════════════════
import type { VercelRequest, VercelResponse } from "@vercel/node";

const evoBase = () => (process.env.EVOLUTION_API_URL || "").replace(/\/+$/, "");
const evoKey = () => process.env.EVOLUTION_API_KEY || "";

type Rec = { key?: { remoteJid?: string; fromMe?: boolean; id?: string }; message?: Record<string, unknown>; messageTimestamp?: number | { low?: number } | string; pushName?: string };

function textoDe(m: Rec): string {
  const msg = (m.message || {}) as Record<string, unknown>;
  const ext = msg.extendedTextMessage as { text?: string } | undefined;
  const img = msg.imageMessage as { caption?: string } | undefined;
  const vid = msg.videoMessage as { caption?: string } | undefined;
  const docm = msg.documentMessage as { caption?: string } | undefined;
  return String((msg.conversation as string) || ext?.text || img?.caption || vid?.caption || docm?.caption || "");
}
function tsDe(m: Rec): string {
  let t = m.messageTimestamp as number | { low?: number } | string | undefined;
  if (t && typeof t === "object") t = t.low;
  const n = Number(t);
  if (!n || Number.isNaN(n)) return "";
  return new Date(n * 1000).toISOString().slice(0, 10);
}

async function instanciaPadrao(base: string, key: string): Promise<string> {
  try {
    const r = await fetch(`${base}/instance/fetchInstances`, { headers: { apikey: key } });
    if (!r.ok) return "";
    const j = await r.json() as unknown;
    const arr = Array.isArray(j) ? j : ((j as { instances?: unknown[] })?.instances || []);
    const el = (arr as Array<Record<string, unknown>>)[0];
    const inner = (el?.instance || {}) as Record<string, unknown>;
    return String(el?.name || el?.instanceName || inner.instanceName || inner.name || "");
  } catch { return ""; }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }
  const base = evoBase(), key = evoKey();
  if (!base || !key) { res.status(200).json({ mensagens: [], naoConfigurado: true }); return; }
  try {
    const body = (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body) || {};
    const idToken = String(body.idToken || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "");
    const apiKey = process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY || "";
    if (!idToken || !apiKey) { res.status(401).json({ error: "não autorizado" }); return; }
    const chk = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) });
    if (!chk.ok) { res.status(401).json({ error: "sessão inválida" }); return; }

    const jid = String(body.jid || "").trim();
    if (!jid) { res.status(400).json({ error: "jid do grupo faltando" }); return; }
    let instancia = String(body.instancia || "").trim();
    if (!instancia) instancia = await instanciaPadrao(base, key);
    if (!instancia) { res.status(200).json({ mensagens: [], aviso: "Instância da Evolution não encontrada." }); return; }

    const out: Array<{ data: string; autor: string; texto: string }> = [];
    const pageSize = 100;
    for (let page = 1; page <= 8; page++) {
      let recs: Rec[] = [];
      try {
        const r = await fetch(`${base}/chat/findMessages/${encodeURIComponent(instancia)}`, {
          method: "POST", headers: { apikey: key, "Content-Type": "application/json" },
          body: JSON.stringify({ where: { key: { remoteJid: jid } }, page, offset: pageSize }),
        });
        if (!r.ok) break;
        const j = await r.json() as unknown;
        const jj = j as { messages?: { records?: Rec[] } | Rec[]; records?: Rec[] };
        recs = Array.isArray(j) ? (j as Rec[])
          : Array.isArray(jj.messages) ? jj.messages
            : (jj.messages as { records?: Rec[] })?.records || jj.records || [];
      } catch { break; }
      if (!recs.length) break;
      for (const m of recs) { const texto = textoDe(m); if (texto.trim()) out.push({ data: tsDe(m), autor: m.pushName || (m.key?.fromMe ? "restaurante" : "fornecedor"), texto }); }
      if (recs.length < pageSize) break;
    }
    // mais antigas → mais novas
    out.sort((a, b) => a.data.localeCompare(b.data));
    res.status(200).json({ mensagens: out, instancia });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "erro" });
  }
}

export const config = { maxDuration: 60 };
