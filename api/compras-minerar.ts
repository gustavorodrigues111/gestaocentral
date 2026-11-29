// ════════════════════════════════════════════════════════════════════════════
//  /api/compras-minerar — F0 do ciclo preditivo. Recebe as mensagens de um grupo
//  de WhatsApp (onde os pedidos de UM fornecedor são feitos) e a IA extrai o
//  PADRÃO de pedidos: quais dias costuma pedir (cadência), a cesta típica (itens
//  recorrentes com unidade e quantidade típica) e um resumo. Sem estado — o
//  cliente persiste em comprasPadroes. Espelha o auth/modelo do /api/compras-ia.
// ════════════════════════════════════════════════════════════════════════════
import type { VercelRequest, VercelResponse } from "@vercel/node";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-opus-4-8";

type MsgIn = { data?: string; autor?: string; texto?: string };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { res.status(500).json({ error: "ANTHROPIC_API_KEY não configurada." }); return; }
  try {
    const body = (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body) || {};
    const idToken = String(body.idToken || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "");
    const apiKey = process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY || "";
    if (!idToken || !apiKey) { res.status(401).json({ error: "não autorizado" }); return; }
    const chk = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) });
    if (!chk.ok) { res.status(401).json({ error: "sessão inválida" }); return; }

    const fornecedorNome = String(body.fornecedorNome || "fornecedor");
    const mensagens: MsgIn[] = Array.isArray(body.mensagens) ? body.mensagens.slice(-500) : [];
    if (mensagens.length === 0) { res.status(200).json({ padrao: null, aviso: "Sem mensagens nesse grupo pra analisar." }); return; }

    const system = `Você analisa mensagens de um GRUPO DE WHATSAPP onde a equipe de um restaurante faz PEDIDOS de compra ao fornecedor "${fornecedorNome}".
Nas mensagens, procure os PEDIDOS feitos PELO restaurante (normalmente listas de itens com quantidades; ignore conversa solta, confirmações do fornecedor, bom dia, etc.).
Extraia o PADRÃO de pedidos:
- "cadenciaDias": array de inteiros 0..6 (0=domingo … 6=sábado) com os dias da semana em que o restaurante costuma pedir desse fornecedor. Vazio se não dá pra inferir.
- "itens": a CESTA TÍPICA — itens que aparecem recorrentemente nos pedidos, cada um com {nome, unidade (se aparecer), qtdTipica (quantidade mediana/usual pedida, número), frequencia (em quantos pedidos distintos apareceu, inteiro)}. No máximo 40 itens, do mais frequente pro menos.
- "nPedidos": quantos pedidos distintos você identificou (inteiro).
- "resumo": 1 a 2 frases em português descrevendo o padrão (ex.: "Pede toda segunda e quinta; cesta fixa de hortifrúti com limão, tomate e cebola").
Seja conservador: só conte como pedido o que claramente é um pedido do restaurante. Responda SÓ com JSON válido, sem texto fora dele:
{"cadenciaDias":[...],"itens":[{"nome","unidade","qtdTipica","frequencia"}],"nPedidos":N,"resumo":"..."}`;

    const linhas = mensagens.map(m => `[${m.data || "?"}]${m.autor ? ` ${m.autor}:` : ""} ${(m.texto || "").replace(/\s+/g, " ").slice(0, 600)}`).join("\n");
    const payload = {
      model: MODEL, max_tokens: 8000, system,
      messages: [{ role: "user", content: `Mensagens do grupo (ordem cronológica), uma por linha:\n${linhas.slice(0, 180000)}` }],
    };
    const r = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const j = await r.json() as { content?: Array<{ text?: string }>; error?: { message?: string } };
    if (!r.ok) { res.status(502).json({ error: j?.error?.message || "Falha na IA." }); return; }
    const texto = (j.content || []).map((c) => c.text || "").join("");
    const m = texto.match(/\{[\s\S]*\}/);
    const parsed = m ? JSON.parse(m[0]) : null;
    res.status(200).json({ padrao: parsed });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "erro" });
  }
}

export const config = { maxDuration: 60 };
