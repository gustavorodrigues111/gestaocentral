// ════════════════════════════════════════════════════════════════════════════
//  /api/compras-confirmar — lê a RESPOSTA do fornecedor no grupo de WhatsApp e
//  classifica a confirmação do pedido (IA). O número do Evolution já está no
//  grupo e grava tudo em whatsappMensagens; aqui a gente pega as mensagens do
//  grupo DEPOIS do envio do pedido e a IA decide:
//    aguardando | confirmado | excecao (falta item) | diferenca (preço/qtd/troca)
//  Grava em pedido.confirmacao. A IA SÓ roda quando há mensagem nova do
//  fornecedor (barato) e NUNCA sobrescreve uma classificação corrigida à mão
//  (porIA=false), a não ser com force=true.
//
//  Dois modos:
//   • CRON (GET, header x-vercel-cron ou Bearer CRON_SECRET): varre todos os
//     pedidos "enviado" com grupo e analisa os que têm resposta nova.
//   • MANUAL (POST {pedidoId, force?}): "Verificar agora" de um pedido. Valida o
//     idToken do usuário logado (igual /api/compras-minerar).
// ════════════════════════════════════════════════════════════════════════════
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { firestoreDisponivel, firestoreLer, firestoreRunQuery, firestoreAtualizar, fEq } from "./_firestoreRest.js";

export const config = { maxDuration: 120 };

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-opus-4-8";
const MAX_IDADE_DIAS = 21;      // pedido enviado há mais tempo que isso: para de monitorar
const MAX_POR_RODADA = 40;      // teto de análises por execução do cron
const TETO_MSGS_GRUPO = 1500;   // mensagens do grupo buscadas por vez (ceiling; índice é o fix de escala)

type Estado = "aguardando" | "confirmado" | "excecao" | "diferenca";
type Msg = { direcao?: string; texto?: string; timestamp?: string; autorNome?: string };
type EdicaoAcao = "remover" | "ajustar" | "substituir";
type EdicaoItem = { insumoNome: string; acao: EdicaoAcao; novaQtd?: number | null; novaUnidade?: string | null; substituto?: string | null; nota?: string };
type Edicao = { temSugestao: boolean; itens: EdicaoItem[] };
type Classificacao = { estado: Estado; resumo: string; itensAfetados: string[]; edicao: Edicao };
type Pedido = {
  id: string; restaurantId?: string; fornecedorId?: string; fornecedorNomeSnapshot?: string;
  status?: string; enviadoEm?: string | null; criadoEm?: string; monitorWaId?: string;
  itens?: Array<{ insumoNomeSnapshot?: string; qtdPedida?: number; unidadeSnapshot?: string }>;
  confirmacao?: { estado?: Estado; porIA?: boolean; analisadoAteTs?: string | null };
};

function dias(aIso?: string | null): number {
  if (!aIso) return 0;
  const t = new Date(aIso).getTime();
  return isNaN(t) ? 0 : (Date.now() - t) / 86400000;
}

async function classificar(key: string, pedido: Pedido, fornecedorNome: string, thread: string): Promise<Classificacao | null> {
  const itensTxt = (pedido.itens || [])
    .map(it => `• ${it.insumoNomeSnapshot}: ${it.qtdPedida ?? ""} ${it.unidadeSnapshot || ""}`.trim())
    .join("\n");
  const system = `Você lê uma conversa de WHATSAPP (grupo ou conversa direta) onde um restaurante faz PEDIDOS de compra ao fornecedor "${fornecedorNome}". O restaurante ACABOU de enviar um pedido (a lista de itens vem abaixo). Sua tarefa: classificar a RESPOSTA DO FORNECEDOR a esse pedido.

Estados possíveis:
- "confirmado": o fornecedor aceitou/confirmou o pedido sem ressalvas ("ok", "anotado", "fechado", "sai amanhã", "pode deixar", 👍).
- "excecao": o fornecedor avisou que NÃO tem / FALTA algum item / não vai entregar algo / acabou o estoque / não entrega nesse dia.
- "diferenca": o fornecedor propôs uma MUDANÇA — outro preço, outra quantidade/embalagem, substituição de item, entrega parcial, ou pediu pra ajustar algo.
- "aguardando": o fornecedor ainda não respondeu de forma clara a este pedido (só conversa solta, bom dia, ou nenhuma resposta dele).

Regras:
- Olhe SÓ a resposta do fornecedor a ESTE pedido. Ignore conversa de outros assuntos.
- Se houver falta E diferença ao mesmo tempo, priorize "excecao".
- "itensAfetados": nomes dos itens do pedido (use os nomes da lista abaixo) citados na falta/diferença. Vazio se confirmado/aguardando.
- "resumo": 1 ou 2 frases curtas em português, do ponto de vista do restaurante (ex.: "Fornecedor confirmou tudo pra amanhã." / "Avisou que não tem salmão hoje; resto ok." / "Propôs caixa de 12 em vez de 10 no tomate.").

EDIÇÃO SUGERIDA ("edicao"): quando o estado for "excecao" ou "diferenca", proponha uma edição concreta do pedido pra refletir o que o fornecedor disse, item a item. Use SÓ itens da lista do pedido abaixo, pelo nome EXATO em "insumoNome". Liste só os itens que MUDAM. Ações:
- "remover": o fornecedor não tem / não entrega esse item agora → tirar do pedido.
- "ajustar": o fornecedor muda a quantidade ou a embalagem → preencha "novaQtd" (número) e, se a unidade mudar, "novaUnidade" (use o MESMO código de unidade que aparece no item, ex.: kg, un, cx).
- "substituir": o fornecedor oferece outro produto no lugar → "substituto" com o nome oferecido (não precisa bater com a lista).
Cada item pode ter "nota" (1 frase curta explicando a mudança). Se não houver edição clara a propor (ou estado confirmado/aguardando), use {"temSugestao":false,"itens":[]}.

Responda SÓ com JSON válido, sem texto fora dele:
{"estado":"aguardando|confirmado|excecao|diferenca","resumo":"...","itensAfetados":["..."],"edicao":{"temSugestao":true|false,"itens":[{"insumoNome":"...","acao":"remover|ajustar|substituir","novaQtd":null,"novaUnidade":null,"substituto":null,"nota":"..."}]}}`;

  const payload = {
    model: MODEL, max_tokens: 1200, system,
    messages: [{ role: "user", content: `ITENS DO PEDIDO ENVIADO:\n${itensTxt || "(sem itens)"}\n\nCONVERSA NO GRUPO APÓS O ENVIO (ordem cronológica; "nós" = restaurante):\n${thread.slice(0, 60000)}` }],
  };
  const r = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const j = await r.json() as { content?: Array<{ text?: string }>; error?: { message?: string } };
  if (!r.ok) throw new Error(j?.error?.message || "Falha na IA.");
  const texto = (j.content || []).map(c => c.text || "").join("");
  const m = texto.match(/\{[\s\S]*\}/);
  if (!m) return null;
  const p = JSON.parse(m[0]) as Partial<Classificacao>;
  const estado: Estado = (["aguardando", "confirmado", "excecao", "diferenca"] as Estado[]).includes(p.estado as Estado) ? p.estado as Estado : "aguardando";
  const edicao = sanearEdicao(p.edicao, estado);
  return { estado, resumo: String(p.resumo || "").slice(0, 400), itensAfetados: Array.isArray(p.itensAfetados) ? p.itensAfetados.map(String).slice(0, 20) : [], edicao };
}

// Normaliza a edição sugerida pela IA (defensivo): só mantém ações válidas e, pra
// "ajustar", exige um número > 0. Sem sugestão em confirmado/aguardando.
function sanearEdicao(e: unknown, estado: Estado): Edicao {
  const vazio: Edicao = { temSugestao: false, itens: [] };
  if (estado === "confirmado" || estado === "aguardando") return vazio;
  const raw = (e && typeof e === "object" ? (e as { itens?: unknown }).itens : null);
  if (!Array.isArray(raw)) return vazio;
  const itens: EdicaoItem[] = [];
  for (const it of raw.slice(0, 40)) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const nome = String(o.insumoNome || "").trim();
    const acao = o.acao as EdicaoAcao;
    if (!nome || !["remover", "ajustar", "substituir"].includes(acao)) continue;
    const item: EdicaoItem = { insumoNome: nome.slice(0, 120), acao, nota: String(o.nota || "").slice(0, 200) || undefined };
    if (acao === "ajustar") {
      const q = typeof o.novaQtd === "number" ? o.novaQtd : Number(o.novaQtd);
      if (!isFinite(q) || q <= 0) continue;          // ajuste sem quantidade válida → ignora
      item.novaQtd = q;
      if (o.novaUnidade) item.novaUnidade = String(o.novaUnidade).trim().slice(0, 12) || null;
    } else if (acao === "substituir") {
      item.substituto = String(o.substituto || "").slice(0, 120) || null;
    }
    itens.push(item);
  }
  return { temSugestao: itens.length > 0, itens };
}

// Analisa UM pedido. Devolve um resumo do que aconteceu (pra log). Não lança:
// erros viram {pedidoId, erro}.
async function analisarPedido(key: string, pedido: Pedido, force: boolean): Promise<Record<string, unknown>> {
  try {
    if (pedido.status !== "enviado") return { pedidoId: pedido.id, skip: "não está enviado" };
    const enviadoEm = pedido.enviadoEm || pedido.criadoEm || "";
    if (!enviadoEm) return { pedidoId: pedido.id, skip: "sem data de envio" };
    if (!force && dias(enviadoEm) > MAX_IDADE_DIAS) return { pedidoId: pedido.id, skip: "antigo demais" };

    // Respeita correção humana: não sobrescreve quem foi marcado à mão.
    if (!force && pedido.confirmacao && pedido.confirmacao.porIA === false) return { pedidoId: pedido.id, skip: "corrigido à mão" };

    const forn = pedido.fornecedorId ? await firestoreLer("fornecedores", pedido.fornecedorId) : null;
    // Conversa a monitorar: preferir o waId gravado NO ENVIO (grupo "g:<id>" ou
    // número individual em dígitos); senão cai no grupo do fornecedor (retrocompat).
    const grupoWa = String((forn as { whatsappGrupoWaId?: unknown } | null)?.whatsappGrupoWaId || "");
    const waId = String(pedido.monitorWaId || grupoWa || "");
    if (!waId) return { pedidoId: pedido.id, skip: "sem conversa monitorável (grupo/linha não configurada)" };
    const fornNome = pedido.fornecedorNomeSnapshot || String((forn as { nome?: unknown } | null)?.nome || "fornecedor");

    // Mensagens da conversa (equality em waId → índice automático, sem composto).
    // Sem orderBy: filtra e ordena em memória. Teto defensivo de mensagens.
    const todas = await firestoreRunQuery({
      from: [{ collectionId: "whatsappMensagens" }],
      where: fEq("waId", waId),
      limit: TETO_MSGS_GRUPO,
    }) as Msg[];
    const apos = todas
      .filter(m => (m.timestamp || "") > enviadoEm)
      .sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""));
    const inbound = apos.filter(m => m.direcao === "in");
    const ultimaInboundTs = inbound.length ? (inbound[inbound.length - 1].timestamp || null) : null;
    const now = new Date().toISOString();

    // Sem resposta do fornecedor ainda → aguardando (sem gastar IA).
    if (!inbound.length) {
      const jaAguardando = pedido.confirmacao?.estado === "aguardando";
      if (jaAguardando) return { pedidoId: pedido.id, skip: "sem resposta (já aguardando)" };
      await firestoreAtualizar("pedidos", pedido.id, {
        confirmacao: { estado: "aguardando", resumo: "", itensAfetados: [], edicao: { temSugestao: false, itens: [] }, analisadoEm: now, analisadoAteTs: enviadoEm, porIA: true, corrigidoPor: null },
        atualizadoEm: now,
      });
      return { pedidoId: pedido.id, estado: "aguardando", novo: true };
    }

    // Já analisamos até a última mensagem do fornecedor? Então não há novidade.
    const jaAte = pedido.confirmacao?.analisadoAteTs || "";
    if (!force && ultimaInboundTs && jaAte && ultimaInboundTs <= jaAte) return { pedidoId: pedido.id, skip: "sem novidade" };

    const thread = apos
      .map(m => `[${m.direcao === "in" ? (m.autorNome || "fornecedor/grupo") : "nós"}] ${(m.texto || "").replace(/\s+/g, " ").slice(0, 500)}`)
      .filter(l => l.replace(/^\[[^\]]*\]\s*/, "").trim().length > 0)
      .join("\n");
    if (!thread.trim()) return { pedidoId: pedido.id, skip: "sem texto pra analisar" };

    const cls = await classificar(key, pedido, fornNome, thread);
    if (!cls) return { pedidoId: pedido.id, erro: "IA não retornou JSON" };

    await firestoreAtualizar("pedidos", pedido.id, {
      confirmacao: {
        estado: cls.estado, resumo: cls.resumo, itensAfetados: cls.itensAfetados, edicao: cls.edicao,
        analisadoEm: now, analisadoAteTs: ultimaInboundTs || now, porIA: true, corrigidoPor: null,
      },
      atualizadoEm: now,
    });
    return { pedidoId: pedido.id, estado: cls.estado, resumo: cls.resumo, novo: true };
  } catch (e) {
    return { pedidoId: pedido.id, erro: e instanceof Error ? e.message : "erro" };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { res.status(500).json({ error: "ANTHROPIC_API_KEY não configurada." }); return; }
  if (!firestoreDisponivel()) { res.status(200).json({ ok: true, status: "firestore indisponível" }); return; }

  const body = (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body) || {};
  const ehCron = !!req.headers["x-vercel-cron"];
  const expected = process.env.CRON_SECRET;
  const bearerOk = !!expected && req.headers.authorization === `Bearer ${expected}`;
  // Mesma semântica do /api/reservas-confirmacao (cron que já funciona):
  // o cron roda se vier o header do Vercel, se o Bearer bater, OU se não há
  // CRON_SECRET configurado. Só barra quando há secret e a chamada não é cron.
  const chamadaAutomatica = ehCron || bearerOk;

  try {
    // ── MANUAL: POST {pedidoId} com idToken do usuário logado (não é cron) ──
    if (req.method === "POST" && body.pedidoId && !chamadaAutomatica) {
      const idToken = String(body.idToken || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "");
      const apiKey = process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY || "";
      if (!idToken || !apiKey) { res.status(401).json({ error: "não autorizado" }); return; }
      const chk = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) });
      if (!chk.ok) { res.status(401).json({ error: "sessão inválida" }); return; }
      const pedido = await firestoreLer("pedidos", String(body.pedidoId)) as Pedido | null;
      if (!pedido) { res.status(404).json({ error: "pedido não encontrado" }); return; }
      pedido.id = String(body.pedidoId);
      const r = await analisarPedido(key, pedido, true);   // manual = sempre force
      res.status(200).json({ ok: true, resultado: r });
      return;
    }

    // ── CRON: varre os pedidos "enviado" ──
    if (expected && !chamadaAutomatica) { res.status(401).json({ error: "Unauthorized" }); return; }
    const enviados = await firestoreRunQuery({
      from: [{ collectionId: "pedidos" }],
      where: fEq("status", "enviado"),
      limit: 500,
    }) as Pedido[];
    // Mais novos primeiro; corta por idade e teto.
    const alvos = enviados
      .filter(p => dias(p.enviadoEm || p.criadoEm) <= MAX_IDADE_DIAS)
      .sort((a, b) => (b.enviadoEm || b.criadoEm || "").localeCompare(a.enviadoEm || a.criadoEm || ""))
      .slice(0, MAX_POR_RODADA);

    const resultados: Array<Record<string, unknown>> = [];
    for (const p of alvos) resultados.push(await analisarPedido(key, p, false));
    const novos = resultados.filter(r => r.novo).length;
    res.status(200).json({ ok: true, varridos: alvos.length, atualizados: novos, resultados });
  } catch (e) {
    res.status(200).json({ ok: false, erro: e instanceof Error ? e.message : "erro" });
  }
}
