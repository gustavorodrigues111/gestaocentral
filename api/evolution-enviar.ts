// ════════════════════════════════════════════════════════════════════════════
//  /api/evolution-enviar — envia texto pelo WhatsApp via EVOLUTION API (número
//  plugado como dispositivo, device-link). Cada número = uma "instância".
//  Prefixa o nome de quem digitou (*Nome:*) pra identificar o atendente.
//  Exige Firebase ID token.
//
//  Env vars (Vercel):
//    EVOLUTION_API_URL   — ex.: https://evolution-api-production-1b36.up.railway.app
//    EVOLUTION_API_KEY   — a AUTHENTICATION_API_KEY da Evolution
//
//  Corpo: { instancia, to, texto, autorNome? }
// ════════════════════════════════════════════════════════════════════════════
import { requireUser, AuthError } from "./_auth.js";
import { autorizarNumero, autorizarGrupoFornecedor } from "./_whatsappAuth.js";

export const config = { maxDuration: 60 };
// Evolution/Railway sob carga (ex.: Sororoca) pode levar >20s pra devolver o
// messageId, mesmo entregando a mensagem. Damos margem generosa antes de abortar
// pra não gerar "falso timeout" (a msg sai no WhatsApp mas não volta o id).
const REQ_TIMEOUT_MS = 55_000;

type VercelReq = { method?: string; headers?: Record<string, string | string[] | undefined>; body?: unknown };
type VercelRes = { status: (code: number) => VercelRes; json: (body: unknown) => void };

// E.164 sem "+": só dígitos, DDI 55 quando faltar.
function normalizarFone(raw: string): string {
  let d = (raw || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.length <= 11) d = "55" + d;
  return d;
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  let user;
  try { user = await requireUser(req); } catch (e) {
    res.status(e instanceof AuthError ? e.status : 401).json({ error: e instanceof Error ? e.message : "Não autorizado." });
    return;
  }
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST." }); return; }

  const base = (process.env.EVOLUTION_API_URL || "").replace(/\/+$/, "");
  const key = process.env.EVOLUTION_API_KEY;
  if (!base || !key) { res.status(503).json({ error: "Evolution ainda não configurada (faltam EVOLUTION_API_URL / EVOLUTION_API_KEY nas env vars).", naoConfigurado: true }); return; }

  const body = (typeof req.body === "string" ? safeParse(req.body) : req.body) as { instancia?: string; to?: string; texto?: string; autorNome?: string; fornecedorId?: string; mentioned?: string[]; quoted?: { key?: { id?: string; remoteJid?: string; fromMe?: boolean; participant?: string }; message?: unknown } } | null;
  const instancia = (body?.instancia || "").toString().trim();
  if (!instancia) { res.status(400).json({ error: "Informe a instância (número)." }); return; }
  const toRaw = (body?.to || "").toString();
  // Grupo: JID "<id>@g.us" vai VERBATIM (não normaliza — senão perde o @g.us e
  // vira envio pra um número). JID individual completo "<num>@s.whatsapp.net":
  // o número JÁ é E.164 internacional (veio do WhatsApp) → usa os dígitos
  // verbatim, NUNCA prefixa 55 (senão abrasileira nº estrangeiro, ex.: +61 AU).
  // Só número cru (digitado à mão em outro módulo) passa pelo normalizarFone.
  const to = toRaw.endsWith("@g.us") ? toRaw
    : toRaw.endsWith("@s.whatsapp.net") ? toRaw.replace(/\D/g, "")
    : normalizarFone(toRaw);
  const mentioned = Array.isArray(body?.mentioned) ? body!.mentioned.filter((x) => typeof x === "string" && x) : [];
  // Citação (responder mensagem): { key:{id,...}, message:{conversation} }. Só usa se tiver id.
  const quoted = body?.quoted && body.quoted.key?.id ? body.quoted : null;
  const textoBase = (body?.texto || "").toString();
  const autor = (body?.autorNome || "").toString().trim();
  if (!instancia) { res.status(400).json({ error: "Informe a instância (número)." }); return; }
  if (!to) { res.status(400).json({ error: "Número (to) inválido." }); return; }
  if (!textoBase.trim()) { res.status(400).json({ error: "Texto vazio." }); return; }

  // Autorização: acesso geral à linha, OU (fallback) postar o pedido no grupo
  // exato de um fornecedor do restaurante da pessoa. Checado depois de montar
  // o `to` pra comparar o JID real do grupo com o do cadastro do fornecedor.
  const fornecedorId = (body?.fornecedorId || "").toString().trim();
  let autz = await autorizarNumero(user, instancia);
  if (!autz.permitido && fornecedorId) autz = await autorizarGrupoFornecedor(user, instancia, to, fornecedorId);
  if (!autz.permitido) { res.status(403).json({ error: autz.motivo || "Sem acesso a este número." }); return; }

  // Prefixo de autoria: "*Gustavo Rodrigues:*\n<texto>"
  const texto = autor ? `*${autor}:*\n${textoBase}` : textoBase;

  type EnvResp = { key?: { id?: string }; response?: { message?: Array<{ exists?: boolean }> } };
  const existsFalse = (j: EnvResp | null) => { const m = j?.response?.message; return Array.isArray(m) && m.some((x) => x && x.exists === false); };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
  const enviar = async (numero: string) => {
    const resp = await fetch(`${base}/message/sendText/${encodeURIComponent(instancia)}`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      // `mentioned`: JIDs (<num>@s.whatsapp.net) marcados no texto (@num) — em grupo.
      body: JSON.stringify({ number: numero, text: texto, ...(mentioned.length ? { mentioned } : {}), ...(quoted ? { quoted } : {}) }),
      signal: ctrl.signal,
    });
    const txt = await resp.text();
    return { ok: resp.ok, status: resp.status, txt, j: safeParse(txt) as EnvResp | null };
  };
  try {
    let r = await enviar(to);
    // 9º dígito BR: WhatsApp pode ter a conta com/sem o 9 depois do DDD. Se deu
    // exists:false (e não é grupo), tenta a forma alternada antes de desistir.
    if (!r.ok && existsFalse(r.j) && !to.endsWith("@g.us")) {
      const alt = altFone9(to);
      if (alt && alt !== to) { const r2 = await enviar(alt); if (r2.ok || !existsFalse(r2.j)) r = r2; else r = r2; }
    }
    if (!r.ok) {
      if (existsFalse(r.j)) { res.status(400).json({ error: "Este número não tem WhatsApp — a Evolution não achou uma conta ativa nele. Confira se o número está correto (celular BR = DDD + 9 + 8 dígitos); se o contato te mandou mensagem, pode ser o 9º dígito registrado de forma diferente.", numeroInexistente: true }); return; }
      res.status(502).json({ error: `Evolution retornou HTTP ${r.status}. ${r.txt.slice(0, 300)}` });
      return;
    }
    res.status(200).json({ ok: true, messageId: r.j?.key?.id || null, to, texto });
  } catch (e) {
    const msg = e instanceof Error && e.name === "AbortError" ? "Timeout ao falar com a Evolution." : (e instanceof Error ? e.message : "Falha ao enviar.");
    res.status(502).json({ error: msg });
  } finally { clearTimeout(timer); }
}

// Alterna o 9º dígito de um número BR (55 + DDD + número): 11 díg com o 9 na
// posição certa → remove o 9; 10 díg → adiciona o 9. Pra casar contas
// antigas/novas no WhatsApp. IMPORTANTE: só remove quando o dígito É mesmo um
// "9" (senão apagava um dígito real de um número torto e gerava outro inválido).
function altFone9(n: string): string | null {
  if (!n.startsWith("55")) return null;
  const rest = n.slice(2);
  if (rest.length === 11 && rest[2] === "9") return "55" + rest.slice(0, 2) + rest.slice(3);
  if (rest.length === 10) return "55" + rest.slice(0, 2) + "9" + rest.slice(2);
  return null;
}

function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
