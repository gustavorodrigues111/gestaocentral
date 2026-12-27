// ════════════════════════════════════════════════════════════════════════════
//  /api/evolution-webhook — recebe eventos da EVOLUTION API (mensagens do
//  WhatsApp device-link) e grava no Firestore (whatsappMensagens + whatsapp
//  Contatos), com o numeroId = nome da instância. Público (a Evolution chama
//  sem login) → protegido por ?token= (EVOLUTION_WEBHOOK_TOKEN).
//
//  Aponte o webhook de cada instância na Evolution pra:
//    <APP_URL>/api/evolution-webhook?token=<EVOLUTION_WEBHOOK_TOKEN>
//  com o evento MESSAGES_UPSERT ligado.
// ════════════════════════════════════════════════════════════════════════════
import { firestoreCriar, firestoreLer, firestoreAtualizar, firestoreDisponivel, subirStorage } from "./_firestoreRest.js";
import { rodarMonitor, responderPendencia } from "./_botMonitor.js";

type RotOpcao = { id?: string; rotulo?: string; pessoaId?: string; pessoaNome?: string; atalhos?: string[] };
type Roteamento = { ativo?: boolean; saudacao?: string; mensagemRoteado?: string; opcoes?: RotOpcao[] };

// maxDuration ANTES era 15s, mas baixar mídia tem timeout de 25s e a
// classificação de reserva chamava Opus — estourava → 504 → a Evolution
// REENTREGAVA o webhook → auto-respostas/menu duplicados. 60s dá folga.
export const config = { maxDuration: 60 };

type Req = { method?: string; query?: Record<string, string | string[] | undefined>; headers?: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status: (c: number) => Res; json: (b: unknown) => void; send: (b: string) => void };

type HydratedTpl = { hydratedContentText?: string; hydratedTitleText?: string; hydratedFooterText?: string };
type EvoMsg = {
  key?: { remoteJid?: string; fromMe?: boolean; id?: string };
  keyId?: string;                         // messages.update às vezes manda o id aqui
  status?: string | number;               // status de entrega (SERVER_ACK/DELIVERY_ACK/READ ou 2/3/4)
  update?: { status?: string | number };  // …ou aninhado em update
  remoteJid?: string;
  pushName?: string;
  messageType?: string;
  messageTimestamp?: number | string;
  message?: {
    conversation?: string;
    extendedTextMessage?: { text?: string };
    imageMessage?: { caption?: string; mimetype?: string };
    videoMessage?: { caption?: string };
    documentMessage?: { caption?: string; fileName?: string };
    audioMessage?: { mimetype?: string };
    stickerMessage?: { mimetype?: string };
    reactionMessage?: { text?: string; key?: { id?: string; remoteJid?: string; fromMe?: boolean } };
    protocolMessage?: { type?: string | number; key?: { id?: string } };
    locationMessage?: { degreesLatitude?: number; degreesLongitude?: number };
    contactMessage?: { displayName?: string };
    contactsArrayMessage?: unknown;
    pollCreationMessage?: { name?: string };
    templateMessage?: { hydratedTemplate?: HydratedTpl; hydratedFourRowTemplate?: HydratedTpl };
    buttonsMessage?: { contentText?: string };
    listMessage?: { description?: string };
    buttonsResponseMessage?: { selectedDisplayText?: string };
    templateButtonReplyMessage?: { selectedDisplayText?: string };
    interactiveMessage?: { body?: { text?: string } };
  };
};
type EvoBody = { event?: string; instance?: string; data?: EvoMsg | EvoMsg[] };

// Tipos de mensagem que são protocolo/bastidor do WhatsApp — não têm conteúdo
// pra mostrar na conversa (o app oficial também não exibe).
const IGNORAR_TIPOS = new Set([
  "secretEncryptedMessage", "senderKeyDistributionMessage", "messageContextInfo",
  "pollUpdateMessage", "protocolMessage", "keepInChatMessage",
]);

const soDig = (s?: string) => (s || "").replace(/\D/g, "");
// Chave normalizada BR: ignora DDI 55 e o 9º dígito de celular (DDD + 8 últimos).
// Mesma lógica do foneKey do front — pra o contato semeado casar as duas formas.
function chaveBR(raw?: string): string {
  let d = soDig(raw);
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : d;
}
function textoDe(m?: EvoMsg["message"], tipo?: string): string {
  if (!m) return tipo ? `[${tipo}]` : "";
  // Template do WhatsApp (empresas mandam notificação/marketing): o texto vive
  // no hydratedTemplate (título + corpo + rodapé).
  const tpl = m.templateMessage?.hydratedTemplate || m.templateMessage?.hydratedFourRowTemplate;
  const tplTxt = tpl ? [tpl.hydratedTitleText, tpl.hydratedContentText, tpl.hydratedFooterText].filter(Boolean).join("\n") : "";
  return m.conversation
    || m.extendedTextMessage?.text
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.documentMessage?.caption
    || tplTxt
    || m.buttonsMessage?.contentText
    || m.listMessage?.description
    || m.buttonsResponseMessage?.selectedDisplayText
    || m.templateButtonReplyMessage?.selectedDisplayText
    || m.interactiveMessage?.body?.text
    || (m.reactionMessage?.text ? `reagiu ${m.reactionMessage.text}` : "")
    || (m.stickerMessage ? "🟢 Figurinha" : "")
    || (m.documentMessage?.fileName ? `📄 ${m.documentMessage.fileName}` : "")
    || (m.imageMessage ? "🖼️ Imagem" : "")
    || (m.videoMessage ? "🎬 Vídeo" : "")
    || (m.audioMessage ? "🎤 Áudio" : "")
    || (m.locationMessage ? "📍 Localização" : "")
    || (m.contactMessage?.displayName ? `👤 Contato: ${m.contactMessage.displayName}` : "")
    || (m.contactsArrayMessage ? "👥 Contatos" : "")
    || (m.pollCreationMessage?.name ? `📊 Enquete: ${m.pollCreationMessage.name}` : "")
    || (tipo ? `[${tipo}]` : "");
}

// Citação (reply): o contextInfo fica dentro de algum nó da mensagem
// (extendedText/image/video/document…). Extrai id + trecho + autor citados.
type CtxInfo = { stanzaId?: string; participant?: string; quotedMessage?: EvoMsg["message"]; mentionedJid?: string[] };
function quotedDe(msg?: EvoMsg["message"]): { quotedId?: string; quotedTexto?: string; quotedAutor?: string } {
  if (!msg) return {};
  let ctx: CtxInfo | undefined;
  for (const v of Object.values(msg as Record<string, unknown>)) {
    const c = (v as { contextInfo?: CtxInfo } | null)?.contextInfo;
    if (c && c.stanzaId) { ctx = c; break; }
  }
  if (!ctx?.stanzaId) return {};
  const texto = ctx.quotedMessage ? textoDe(ctx.quotedMessage, undefined) : "";
  return { quotedId: ctx.stanzaId, quotedTexto: (texto || "").slice(0, 300) || undefined, quotedAutor: soDig((ctx.participant || "").split("@")[0]) || undefined };
}
// JIDs mencionados (@) em qualquer nó da mensagem — p/ o bot saber que foi chamado.
function mencoesDe(msg?: EvoMsg["message"]): string[] {
  if (!msg) return [];
  const out = new Set<string>();
  for (const v of Object.values(msg as Record<string, unknown>)) {
    const m = (v as { contextInfo?: CtxInfo } | null)?.contextInfo?.mentionedJid;
    if (Array.isArray(m)) m.forEach((j) => { if (j) out.add(String(j)); });
  }
  return [...out];
}

// Extensão a partir do mime (pro nome do arquivo no Storage).
function extDe(mime: string): string {
  const sub = (mime.split("/")[1] || "").split(";")[0].trim().toLowerCase();
  if (sub === "jpeg") return "jpg";
  if (sub === "quicktime") return "mov";
  if (sub === "vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (sub === "vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  return sub || "bin";
}

// Baixa a mídia na Evolution e SOBE pro Firebase Storage → devolve a URL
// (abre em <img>/<audio>/<a>). Qualquer tipo e tamanho (até ~20MB). Erro → null
// (fica só o rótulo).
async function baixarMidia(instancia: string, msg: EvoMsg): Promise<{ url: string; mime: string; nome?: string } | null> {
  const base = (process.env.EVOLUTION_API_URL || "").replace(/\/+$/, "");
  const key = process.env.EVOLUTION_API_KEY;
  if (!base || !key) return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 25_000);
    const resp = await fetch(`${base}/chat/getBase64FromMediaMessage/${encodeURIComponent(instancia)}`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { key: msg.key }, convertToMp4: false }),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!resp.ok) return null;
    const j = (await resp.json()) as { base64?: string; mimetype?: string } | null;
    const b64 = j?.base64 || "";
    if (!b64 || b64.length > 27_000_000) return null;   // ~20MB — evita estourar a função serverless
    const mime = j?.mimetype || "application/octet-stream";
    const id = msg.key?.id || Math.random().toString(36).slice(2);
    const nome = msg.message?.documentMessage?.fileName || undefined;
    const path = `whatsapp/${instancia}/${id}.${extDe(mime)}`;
    const url = await subirStorage(path, b64, mime);
    if (!url) return null;
    return { url, mime, nome };
  } catch { return null; }
}

// Nome (subject) + participantes do grupo na Evolution. Best-effort. Chamado só
// ao SEMEAR um grupo novo (não a cada mensagem). Participantes = números (dígitos)
// pra alimentar o "@ marcar" no app.
async function infoDoGrupo(instancia: string, jid: string): Promise<{ subject: string | null; participantes: string[] }> {
  const vazio = { subject: null, participantes: [] as string[] };
  const base = (process.env.EVOLUTION_API_URL || "").replace(/\/+$/, "");
  const key = process.env.EVOLUTION_API_KEY;
  if (!base || !key) return vazio;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8_000);
    const resp = await fetch(`${base}/group/findGroupInfos/${encodeURIComponent(instancia)}?groupJid=${encodeURIComponent(jid)}`, { headers: { apikey: key }, signal: ctrl.signal });
    clearTimeout(t);
    if (!resp.ok) return vazio;
    const j = (await resp.json()) as { subject?: string; participants?: Array<{ id?: string }> } | null;
    const participantes = (j?.participants || []).map((p) => soDig((p.id || "").split("@")[0])).filter(Boolean);
    return { subject: (j?.subject || "").trim() || null, participantes };
  } catch { return vazio; }
}

export default async function handler(req: Req, res: Res): Promise<void> {
  if (req.method === "GET") { res.status(200).send("ok"); return; }   // teste de saúde
  if (req.method !== "POST") { res.status(405).json({ error: "Método não suportado." }); return; }

  const token = String(req.query?.token || "");
  if (!process.env.EVOLUTION_WEBHOOK_TOKEN || token !== process.env.EVOLUTION_WEBHOOK_TOKEN) { res.status(401).json({ error: "token inválido" }); return; }

  // Responde 200 rápido; processa o que der.
  try {
    const body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as EvoBody | null;
    if (body && firestoreDisponivel()) await processar(body);
  } catch (e) { console.log("[evo-webhook] erro:", (e as Error)?.message); }
  res.status(200).json({ ok: true });
}

// Status de entrega do WhatsApp → nível: 1 enviada · 2 entregue · 3 lida.
function nivelStatus(s?: string | number): number {
  if (s == null) return 0;
  const t = String(s).toUpperCase();
  if (t === "READ" || t === "PLAYED" || t === "4" || t === "5") return 3;
  if (t === "DELIVERY_ACK" || t === "DELIVERED" || t === "3") return 2;
  if (t === "SERVER_ACK" || t === "SENT" || t === "1" || t === "2") return 1;
  return 0;
}

// Atualiza o tique (enviada→entregue→lida) das mensagens que ENVIAMOS. Só sobe.
async function processarStatus(numeroId: string, itens: EvoMsg[]): Promise<void> {
  for (const m of itens) {
    if (m.key?.fromMe === false) continue;   // status de mensagem do cliente não interessa
    const id = m.keyId || m.key?.id;
    if (!id) continue;
    const raw = String(m.status ?? m.update?.status ?? "").toUpperCase();
    const nivel = nivelStatus(m.status ?? m.update?.status);
    const docId = `${numeroId}_${id}`;
    try {
      const atual = await firestoreLer("whatsappMensagens", docId) as { status?: number; falhou?: boolean } | null;
      if (!atual) continue;
      if (raw === "ERROR" || raw === "0") {
        // WhatsApp REJEITOU o envio (não saiu). Marca a mensagem como falha.
        if (!atual.falhou) await firestoreAtualizar("whatsappMensagens", docId, { falhou: true });
      } else if (nivel > 0) {
        const patch: Record<string, unknown> = {};
        if (nivel > Number(atual.status || 0)) patch.status = nivel;
        if (atual.falhou) patch.falhou = false;   // veio ACK depois → recuperou, tira o ❌
        if (Object.keys(patch).length) await firestoreAtualizar("whatsappMensagens", docId, patch);
      }
    } catch (e) { console.log("[evo-webhook] status:", (e as Error)?.message); }
  }
}

async function processar(body: EvoBody): Promise<void> {
  const evento = String(body.event || "").toLowerCase();
  const numeroId = String(body.instance || "").trim();
  if (!numeroId) return;
  const itens = Array.isArray(body.data) ? body.data : (body.data ? [body.data] : []);
  if (evento.includes("messages.update") || evento.includes("messages_update")) { await processarStatus(numeroId, itens); return; }
  if (evento && !evento.includes("messages.upsert") && !evento.includes("messages_upsert")) return;

  for (const m of itens) {
    const jid = m.key?.remoteJid || "";
    if (!jid) continue;
    const ehGrupo = jid.endsWith("@g.us");                 // grupo = chave virtual "g:<id>"
    const id = m.key?.id;
    if (!id) continue;
    const baseId = soDig(jid.split("@")[0]);
    if (!baseId) continue;
    const waId = ehGrupo ? `g:${baseId}` : baseId;
    const fromMe = !!m.key?.fromMe;

    // Reação → anexa na mensagem-alvo (não vira mensagem nova). text vazio = removeu.
    const reac = m.message?.reactionMessage;
    if (reac && reac.key?.id) {
      const alvoId = `${numeroId}_${reac.key.id}`;
      try { if (await firestoreLer("whatsappMensagens", alvoId)) await firestoreAtualizar("whatsappMensagens", alvoId, { reacao: reac.text || null }); } catch (e) { console.log("[evo-webhook] reacao:", (e as Error)?.message); }
      continue;
    }
    // "Apagar pra todos" (revoke) → marca a mensagem-alvo como apagada.
    const proto = m.message?.protocolMessage;
    if (proto && proto.key?.id && (proto.type === "REVOKE" || proto.type === 0)) {
      const alvoId = `${numeroId}_${proto.key.id}`;
      try { if (await firestoreLer("whatsappMensagens", alvoId)) await firestoreAtualizar("whatsappMensagens", alvoId, { apagada: true, texto: "", midia: null }); } catch (e) { console.log("[evo-webhook] revoke:", (e as Error)?.message); }
      continue;
    }

    // Envelopes de PROTOCOLO/bastidor do WhatsApp — sem conteúdo pra exibir
    // (chaves de sessão, payloads com segredo, votos de enquete, sync). Ignora
    // pra não virar bolha "[secretEncryptedMessage]" na conversa.
    if (IGNORAR_TIPOS.has(m.messageType || "")) continue;

    const texto = textoDe(m.message, m.messageType);
    const tsNum = Number(m.messageTimestamp);
    const ts = tsNum ? new Date(tsNum * 1000).toISOString() : new Date().toISOString();
    const recente = !fromMe && !!tsNum && (Date.now() / 1000 - tsNum) < 300;

    // Reabre conversa finalizada O QUANTO ANTES (em paralelo) — não espera o
    // download de mídia (que pode levar segundos) nem a gravação da mensagem.
    // É o que move o chip de Finalizados → Pendentes/atendente padrão rápido.
    const pReabrir = recente
      ? reabrirSeFinalizada(numeroId, waId).catch((e) => console.log("[evo-webhook] reabrir:", (e as Error)?.message))
      : null;

    // Toda mídia (imagem, figurinha, áudio, vídeo, documento/PDF) sobe pro
    // Storage e a URL fica no doc — abre de verdade na conversa. Erro/grande
    // (>~20MB) cai no rótulo.
    let midia: { url: string; mime: string; nome?: string } | null = null;
    const temMidia = !!(m.message?.stickerMessage || m.message?.imageMessage || m.message?.audioMessage || m.message?.videoMessage || m.message?.documentMessage);
    // Eco fromMe de mídia ENVIADA PELO APP: o doc já existe (com a mídia) → não
    // re-baixar/re-subir (evita arquivo órfão no Storage). Mídia do APARELHO
    // (doc ainda não existe) baixa normal.
    const jaGravado = fromMe && temMidia ? await firestoreLer("whatsappMensagens", `${numeroId}_${id}`) : null;
    if (temMidia && !jaGravado) {
      midia = await baixarMidia(numeroId, m);
    }
    const quo = quotedDe(m.message);
    try {
      await firestoreCriar("whatsappMensagens", `${numeroId}_${id}`, {
        // Em grupo, `nome` (nome da conversa) NÃO é o autor — vem do nomeGrupo
        // no contato. `autorNome` guarda quem falou (aparece no balão).
        waId, nome: (ehGrupo || fromMe) ? null : (m.pushName || null), direcao: fromMe ? "out" : "in",
        tipo: m.messageType || "text", texto, timestamp: ts, recebidoEm: new Date().toISOString(),
        lido: fromMe, numeroId, messageId: id,
        autorNome: fromMe ? "via aparelho" : (ehGrupo ? (m.pushName || null) : null), viaAparelho: fromMe,
        ...(ehGrupo ? { ehGrupo: true, autor: soDig((m.key?.participant || "").split("@")[0]) || null, autorJid: m.key?.participant || null } : {}),
        ...(midia ? { midiaUrl: midia.url, mime: midia.mime, ...(midia.nome ? { midiaNome: midia.nome } : {}) } : {}),
        ...(quo.quotedId ? { quotedId: quo.quotedId, quotedTexto: quo.quotedTexto || null, quotedAutor: quo.quotedAutor || null } : {}),
      });
      // Semeia o contato na 1ª mensagem (create-if-not-exists).
      if (ehGrupo) {
        try {
          const existe = await firestoreLer("whatsappContatos", waId);
          if (!existe) {
            const info = await infoDoGrupo(numeroId, jid);
            await firestoreCriar("whatsappContatos", waId, { id: waId, waId, ehGrupo: true, nomeGrupo: info.subject || null, participantes: info.participantes, atualizadoEm: new Date().toISOString() });
          }
        } catch (e) { console.log("[evo-webhook] seed grupo:", (e as Error)?.message); }
      } else if (m.pushName && !fromMe) {
        // Só mensagem RECEBIDA carrega o pushName do contato. Em fromMe, o pushName
        // é o nome do PRÓPRIO número (ex.: "Escritório Central") → não semear.
        const ck = chaveBR(waId); await firestoreCriar("whatsappContatos", ck, { id: ck, waId, nomePush: m.pushName, atualizadoEm: new Date().toISOString() });
      }
    } catch (e) { console.log("[evo-webhook] falha ao gravar:", (e as Error)?.message); }

    // Automação: só pra mensagens RECEBIDAS e RECENTES (evita disparar no
    // replay de histórico ao reconectar). Espera a reabertura terminar antes
    // (a automação só age se a conversa ainda ficar sem responsável).
    if (recente) {
      if (pReabrir) await pReabrir;
      // Bot Planejamento.app: se esta conversa/grupo é MONITORADA, o bot trata e
      // a conversa NÃO cai no atendimento humano. Inerte se não houver monitor.
      const tratadoPorBot = await rodarMonitor({
        numeroId, waId, remoteJid: jid, msgId: id, texto,
        midia: midia ? { url: midia.url, mime: midia.mime } : null,
        autor: ehGrupo ? (m.pushName || null) : null,
        fromMe, quotedId: quo.quotedId || null, mentionedJids: mencoesDe(m.message),
      }).catch((e) => { console.log("[evo-webhook] monitor:", (e as Error)?.message); return false; });
      if (tratadoPorBot) continue;
      // Privado: resposta do responsável técnico a uma dúvida do bot (F2)?
      if (!ehGrupo && !fromMe) {
        const respondeuPend = await responderPendencia(numeroId, waId, id, texto)
          .catch((e) => { console.log("[evo-webhook] pendencia:", (e as Error)?.message); return false; });
        if (respondeuPend) continue;
      }
      // Bot de triagem NÃO age em grupo (só reabre acima, se estava finalizado).
      if (!ehGrupo) { try { await automacao(numeroId, waId, texto); } catch (e) { console.log("[evo-webhook] automacao:", (e as Error)?.message); } }
    }
  }
}

// Reabre atendimento finalizado quando o cliente volta a escrever.
// - Se o contato tem ATENDENTE PADRÃO → reabre já atribuída a ele.
// - Senão → volta pra pendentes (sem responsável) e reseta a triagem.
async function reabrirSeFinalizada(numeroId: string, waIdCru: string): Promise<void> {
  const ehGrupo = waIdCru.startsWith("g:");
  const ck = ehGrupo ? waIdCru : chaveBR(waIdCru);
  const contato = await firestoreLer("whatsappContatos", ck);
  if (!contato) return;
  // Finalizado é POR NÚMERO (estados[numeroId]); com fallback pro legado global.
  const estadosMap = (contato.estados as Record<string, { finalizadoEm?: string | null }> | undefined) || {};
  const est = estadosMap[numeroId];
  const finalizado = est && est.finalizadoEm !== undefined ? est.finalizadoEm : contato.finalizadoEm;
  if (!finalizado) return;
  // Zera o finalizado nesse número (mantém os outros) + limpa o legado de topo.
  const novosEstados = { ...estadosMap, [numeroId]: { ...(estadosMap[numeroId] || {}), finalizadoEm: null, finalizadoPor: null } };
  const base = { estados: novosEstados, finalizadoEm: null, finalizadoPor: null, atualizadoEm: new Date().toISOString() };
  // Grupo: reabre mantendo os atendentes (se houver); sem bot/menu.
  if (ehGrupo) { await firestoreAtualizar("whatsappContatos", ck, base); return; }
  const padrao = (contato.atendentePadrao as string) || null;
  if (padrao) {
    const nome = (contato.atendentePadraoNome as string) || null;
    await firestoreAtualizar("whatsappContatos", ck, { ...base, atribuidoA: padrao, atribuidoNome: nome });
    await msgSistema(numeroId, waIdCru, `🙋 Reaberta e atribuída automaticamente a ${nome || "atendente padrão"}`);
  } else {
    await firestoreAtualizar("whatsappContatos", ck, { ...base, atribuidoA: null, atribuidoNome: null, roteamentoEstado: null });
  }
}

// ── Automação: atendente padrão do contato + menu de triagem por área ──────────
async function automacao(numeroId: string, waIdCru: string, textoMsg: string): Promise<void> {
  // Resposta a um pedido de confirmação de reserva tem prioridade sobre o menu.
  try { if (await confirmacaoReserva(numeroId, waIdCru, textoMsg)) return; } catch (e) { console.log("[evo-webhook] confirmacaoReserva:", (e as Error)?.message); }

  const ck = chaveBR(waIdCru);
  const contato = await firestoreLer("whatsappContatos", ck);
  if (contato?.atribuidoA) return;   // já tem responsável → bot não age

  // 1) Atendente padrão do contato tem prioridade (pula o menu).
  if (contato?.atendentePadrao) {
    const nome = (contato.atendentePadraoNome as string) || null;
    await firestoreAtualizar("whatsappContatos", ck, { atribuidoA: contato.atendentePadrao, atribuidoNome: nome, atualizadoEm: new Date().toISOString() });
    await msgSistema(numeroId, waIdCru, `🙋 Atribuída automaticamente a ${nome || "atendente padrão"}`);
    return;
  }

  // 2) Motor de IA (concierge) — SÓ se ligado no número (assistenteWhatsapp.ativo).
  //    Desligado por padrão. Em copiloto, só RASCUNHA no thread (não envia).
  try { if (await assistenteConcierge(numeroId, waIdCru, textoMsg)) return; } catch (e) { console.log("[evo-webhook] concierge:", (e as Error)?.message); }

  // 3) Menu de triagem por área (config no número).
  const numero = await firestoreLer("whatsappNumeros", numeroId);
  const rot = (numero?.roteamento || undefined) as Roteamento | undefined;
  if (!rot || !rot.ativo || !Array.isArray(rot.opcoes) || rot.opcoes.length === 0) return;

  const estado = contato?.roteamentoEstado;
  if (estado === "roteado") return;
  if (estado === "menu_enviado") {
    const opc = matchOpcao(rot.opcoes, textoMsg);
    if (opc && opc.pessoaId) {
      await firestoreAtualizar("whatsappContatos", ck, { atribuidoA: opc.pessoaId, atribuidoNome: opc.pessoaNome || null, roteamentoEstado: "roteado", atualizadoEm: new Date().toISOString() });
      const conf = (rot.mensagemRoteado || "Perfeito! Vou te encaminhar para {atendente}. 😊").replace("{atendente}", opc.pessoaNome || "nosso time");
      await enviarTexto(numeroId, waIdCru, conf);
      await msgSistema(numeroId, waIdCru, `🤖 Triagem: cliente escolheu "${opc.rotulo}" → atribuída a ${opc.pessoaNome || "—"}`);
    } else {
      await enviarTexto(numeroId, waIdCru, "Não entendi a opção. " + montarMenu(rot));
    }
    return;
  }
  // Primeira mensagem da conversa → manda o menu.
  await enviarTexto(numeroId, waIdCru, montarMenu(rot));
  await firestoreAtualizar("whatsappContatos", ck, { roteamentoEstado: "menu_enviado", atualizadoEm: new Date().toISOString() });
}

function montarMenu(rot: Roteamento): string {
  const linhas = (rot.opcoes || []).map((o, i) => `${i + 1}. ${o.rotulo || ""}`).join("\n");
  return `${rot.saudacao || "Olá! Com qual área você quer falar?"}\n\n${linhas}\n\nResponda com o número da opção.`;
}
function matchOpcao(opcoes: RotOpcao[], texto: string): RotOpcao | null {
  const t = (texto || "").trim().toLowerCase();
  if (!t) return null;
  const soNum = t.replace(/\D/g, "");
  const n = parseInt(soNum, 10);
  if (soNum && String(n) === soNum && n >= 1 && n <= opcoes.length) return opcoes[n - 1];   // "1", "2"…
  for (const o of opcoes) {
    if ((o.atalhos || []).some(a => (a || "").toLowerCase() === t)) return o;
    if (o.rotulo && t.includes(o.rotulo.toLowerCase())) return o;
  }
  if (n >= 1 && n <= opcoes.length) return opcoes[n - 1];   // número solto no meio do texto
  return null;
}

// Envia texto pela Evolution + grava no thread (mensagem automática do sistema).
async function enviarTexto(numeroId: string, to: string, texto: string): Promise<void> {
  const base = (process.env.EVOLUTION_API_URL || "").replace(/\/+$/, "");
  const key = process.env.EVOLUTION_API_KEY;
  if (!base || !key) return;
  let mid = `auto_${Date.now()}`;
  try {
    const resp = await fetch(`${base}/message/sendText/${encodeURIComponent(numeroId)}`, {
      method: "POST", headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ number: to, text: texto }),
    });
    const j = (await resp.json().catch(() => null)) as { key?: { id?: string } } | null;
    if (j?.key?.id) mid = j.key.id;
  } catch (e) { console.log("[evo-webhook] enviarTexto:", (e as Error)?.message); }
  await firestoreCriar("whatsappMensagens", `${numeroId}_${mid}`, {
    waId: to, direcao: "out", tipo: "text", texto, timestamp: new Date().toISOString(),
    recebidoEm: new Date().toISOString(), lido: true, numeroId, autorNome: "🤖 Automático", viaAutomacao: true,
  }).catch(() => {});
}
// Mensagem de sistema no thread (não vai pro WhatsApp).
async function msgSistema(numeroId: string, to: string, texto: string): Promise<void> {
  await firestoreCriar("whatsappMensagens", `${numeroId}_sys_${Date.now()}_${Math.floor(Math.random() * 1e6)}`, {
    waId: to, numeroId, direcao: "out", tipo: "sistema", sistema: true, lido: true,
    texto, timestamp: new Date().toISOString(), recebidoEm: new Date().toISOString(),
  }).catch(() => {});
}

// ── MOTOR DE IA (CONCIERGE) — v2 ──────────────────────────────────────────────
// Ligado por número em assistenteWhatsapp/{numeroId}.ativo (DESLIGADO por padrão).
// Lê o briefing (diretrizes + infoExtra) + conhecimento do site (sitesConfig) e
// classifica a dúvida numa alçada (🟢 verde / 🟡 amarelo / 🔴 vermelho), gerando
// um rascunho de resposta. modo "copiloto" (padrão) = só rascunha no thread, NÃO
// envia. modo "automatico" = responde sozinho os temas seguros e, no que é de
// humano, manda a mensagem de espera e deixa pra equipe.
type AssistConf = {
  ativo?: boolean; restaurantId?: string | null; diretrizes?: string;
  infoExtra?: string; modo?: "copiloto" | "automatico"; mensagemEspera?: string;
};
type SiteConf = {
  endereco?: { rua?: string; numero?: string; bairro?: string; cidade?: string; uf?: string };
  horarios?: Array<{ dia?: number; fechado?: boolean; turnos?: Array<{ abre?: string; fecha?: string }> }>;
  telefone?: string; cardapioModo?: string; cardapioPdfPtUrl?: string;
  reservasModo?: string; reservasUrlExterna?: string;
};
const DIAS_SEM = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

function conhecimentoDoSite(s: SiteConf | null): string {
  if (!s) return "(sem site configurado — use só as diretrizes e informações extras)";
  const linhas: string[] = [];
  const e = s.endereco;
  if (e?.rua) linhas.push(`Endereço: ${[e.rua, e.numero].filter(Boolean).join(", ")}${e.bairro ? " — " + e.bairro : ""}${e.cidade ? ", " + e.cidade : ""}${e.uf ? "/" + e.uf : ""}`);
  if (s.telefone) linhas.push(`Telefone: ${s.telefone}`);
  const hs = s.horarios || [];
  if (hs.length) {
    const h = [0, 1, 2, 3, 4, 5, 6].map((d) => {
      const x = hs.find((y) => y.dia === d);
      if (!x || x.fechado || !(x.turnos || []).length) return `${DIAS_SEM[d]}: fechado`;
      return `${DIAS_SEM[d]}: ${(x.turnos || []).map((t) => `${t.abre}–${t.fecha}`).join(", ")}`;
    });
    linhas.push("Horário:\n" + h.join("\n"));
  }
  if (s.cardapioModo === "editor") linhas.push("Cardápio: digital no site.");
  else if (s.cardapioPdfPtUrl) linhas.push("Cardápio: PDF publicado no site.");
  if (s.reservasModo === "externo") linhas.push(`Reservas: ${s.reservasUrlExterna || "pelo WhatsApp (chamar humano)"}`);
  return linhas.join("\n") || "(site sem dados preenchidos)";
}

// Monta um resumo compacto das REGRAS DE RESERVA do restaurante (configReservas)
// pra IA fazer read-back e saber o que fere a regra (vira 🔴/humano).
function regrasDeReserva(cfg: Record<string, unknown> | null): string {
  if (!cfg) return "";
  const linhas: string[] = [];
  const janelas = Array.isArray(cfg.janelas) ? (cfg.janelas as Array<{ dia?: number; fechado?: boolean; horarios?: string[]; abre?: string; fecha?: string }>) : [];
  if (janelas.length) {
    const txt = [0, 1, 2, 3, 4, 5, 6].map((d) => {
      const j = janelas.find((x) => x.dia === d);
      if (!j || j.fechado) return `${DIAS_SEM[d]}: não aceita reserva`;
      const hs = Array.isArray(j.horarios) && j.horarios.length ? j.horarios.join(", ") : [j.abre, j.fecha].filter(Boolean).join("–");
      return `${DIAS_SEM[d]}: ${hs || "sob consulta"}`;
    });
    linhas.push("Janelas de reserva por dia:\n" + txt.join("\n"));
  }
  const capMax = cfg.capacidadeMaxPax ?? cfg.capacidadeMax;
  if (capMax) linhas.push(`Capacidade máxima por horário: ${capMax} pessoas.`);
  const pMin = cfg.paxMinPorMesaCap, pMax = cfg.paxMaxPorMesaCap;
  if (pMin || pMax) linhas.push(`Tamanho de grupo aceito por reserva automática: de ${pMin || 1} a ${pMax || "?"} pessoas (acima disso = chamar humano / evento).`);
  const ant = cfg.janelaAntecedenciaDias ?? cfg.antecedenciaDias;
  if (ant) linhas.push(`Aceita reserva com até ${ant} dias de antecedência.`);
  return linhas.join("\n");
}

// Uma chamada ao Claude → JSON { alcada, resposta, precisaHumano, motivo }.
async function conciergePensar(args: { conhecimento: string; diretrizes: string; infoExtra: string; mensagemCliente: string; restaurante: string; regrasReserva?: string }): Promise<{ alcada: "verde" | "amarelo" | "vermelho"; resposta: string; precisaHumano: boolean; motivo: string } | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const sys =
    `Você é o atendente virtual do restaurante "${args.restaurante}" no WhatsApp. Fale como um atendente humano brasileiro: simpático, direto, frases curtas, sem soar robótico. Nunca se passe por humano se perguntarem, mas também não anuncie que é um robô sem necessidade.\n\n` +
    `CONHECIMENTO (site):\n${args.conhecimento}\n\n` +
    (args.infoExtra ? `INFORMAÇÕES EXTRAS:\n${args.infoExtra}\n\n` : "") +
    (args.diretrizes ? `DIRETRIZES (obedeça SEMPRE):\n${args.diretrizes}\n\n` : "") +
    (args.regrasReserva ? `REGRAS DE RESERVA (use pra o read-back e pra saber o que foge da regra):\n${args.regrasReserva}\n\n` : "") +
    `Classifique a mensagem do cliente numa ALÇADA e rascunhe a resposta:\n` +
    `- "verde": dúvida fatual e segura que você responde com o conhecimento acima (horário, endereço, estacionamento, cardápio, formas de pagamento). Escreva a resposta.\n` +
    `- "amarelo": pedido de RESERVA/disponibilidade/remarcar DENTRO das regras. Se faltam dados (data, horário, nº de pessoas), peça só o que falta. Se já tem TODOS os dados E batem com as regras, faça o READ-BACK: repita os detalhes e peça a confirmação do cliente (ex.: "Confirmando: mesa pra 4, sábado 03/01 às 19h. Posso reservar?"). NUNCA diga que a reserva está feita/garantida — você só propõe; quem efetiva é a equipe.\n` +
    `- "vermelho": evento/grupo acima do limite, reserva que FURA a regra (dia sem reserva, fora da janela, além da antecedência, grupo grande), reclamação, desconto/cortesia, alergia/saúde, vaga de emprego, fora do conhecimento/diretrizes, ou se o cliente pedir um humano. precisaHumano=true e a resposta pode ficar vazia.\n\n` +
    `Responda SOMENTE um JSON válido, sem texto fora dele:\n{"alcada":"verde|amarelo|vermelho","precisaHumano":true|false,"resposta":"texto pro cliente (vazio se vermelho)","motivo":"1 frase curta do porquê"}`;
  try {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-haiku-4-5", max_tokens: 500, system: sys, messages: [{ role: "user", content: [{ type: "text", text: (args.mensagemCliente || "").slice(0, 1000) }] }] }),
    });
    const j = (await resp.json()) as { content?: Array<{ type?: string; text?: string }> };
    const raw = ((j.content || []).find((b) => b.type === "text")?.text || "").trim();
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const p = JSON.parse(m[0]) as { alcada?: string; resposta?: string; precisaHumano?: boolean; motivo?: string };
    const alcada = p.alcada === "verde" || p.alcada === "amarelo" || p.alcada === "vermelho" ? p.alcada : "vermelho";
    return { alcada, resposta: String(p.resposta || ""), precisaHumano: alcada === "vermelho" ? true : !!p.precisaHumano, motivo: String(p.motivo || "") };
  } catch { return null; }
}

async function assistenteConcierge(numeroId: string, waIdCru: string, textoMsg: string): Promise<boolean> {
  const conf = (await firestoreLer("assistenteWhatsapp", numeroId)) as AssistConf | null;
  if (!conf || !conf.ativo) return false;   // motor desligado → nada
  if (!(textoMsg || "").trim()) return false;
  const modo = conf.modo === "automatico" ? "automatico" : "copiloto";
  const rid = String(conf.restaurantId || "");
  const site = rid ? ((await firestoreLer("sitesConfig", rid)) as SiteConf | null) : null;
  const restaurante = rid ? String((await firestoreLer("restaurants", rid))?.nome || "") : "";
  const cfgReservas = rid ? ((await firestoreLer("configReservas", rid)) as Record<string, unknown> | null) : null;
  const pensou = await conciergePensar({
    conhecimento: conhecimentoDoSite(site), diretrizes: String(conf.diretrizes || ""),
    infoExtra: String(conf.infoExtra || ""), mensagemCliente: textoMsg, restaurante,
    regrasReserva: regrasDeReserva(cfgReservas),
  });
  if (!pensou) return false;   // sem chave/erro → deixa cair no fluxo normal (menu/humano)
  const ck = chaveBR(waIdCru);
  const selo = pensou.alcada === "verde" ? "🟢" : pensou.alcada === "amarelo" ? "🟡" : "🔴";

  if (modo === "copiloto") {
    // Só rascunha: grava sugestão no thread + no contato (pra o inbox mostrar).
    const sugestao = pensou.precisaHumano
      ? `${selo} IA sugere passar pra um humano — ${pensou.motivo || "fora do escopo seguro"}.`
      : `${selo} Rascunho da IA (copiloto) — revise e envie:\n\n${pensou.resposta}`;
    await msgSistema(numeroId, waIdCru, `🤖 ${sugestao}`);
    await firestoreAtualizar("whatsappContatos", ck, {
      rascunhoIA: pensou.precisaHumano ? null : pensou.resposta,
      rascunhoIAAlcada: pensou.alcada, rascunhoIAEm: new Date().toISOString(), precisaAtencao: true,
    }).catch(() => {});
    return true;
  }

  // modo automatico
  if (!pensou.precisaHumano && pensou.resposta.trim()) {
    await enviarTexto(numeroId, waIdCru, pensou.resposta.trim());
    await msgSistema(numeroId, waIdCru, `🤖 IA respondeu sozinha (${selo} ${pensou.alcada}).`);
    return true;
  }
  // precisa de humano → mensagem de espera + deixa em "sem dono" pra equipe pegar.
  const espera = (conf.mensagemEspera || "").trim() || "Opa! Deixa eu confirmar isso com a equipe rapidinho — já te respondo por aqui 🙏";
  await enviarTexto(numeroId, waIdCru, espera);
  await msgSistema(numeroId, waIdCru, `🤖 ${selo} IA escalou pra humano — ${pensou.motivo || "fora do escopo seguro"}. Mensagem de espera enviada.`);
  await firestoreAtualizar("whatsappContatos", ck, { precisaAtencao: true }).catch(() => {});
  return true;
}

// ── CONFIRMAÇÃO DE RESERVA (Fase 2) — IA lê a resposta e confirma/escala ──────
function renderTpl(tpl: string, v: { nome: string; restaurante: string; data: string; hora: string; pax: string; salao: string }): string {
  const [, mo, d] = (v.data || "").split("-");
  const dataFmt = d && mo ? `${d}/${mo}` : v.data;
  const primeiro = (v.nome || "").split(" ")[0] || v.nome;
  return tpl.replaceAll("{primeiro_nome}", primeiro).replaceAll("{nome}", v.nome).replaceAll("{restaurante}", v.restaurante)
    .replaceAll("{data}", dataFmt).replaceAll("{hora}", v.hora).replaceAll("{pax}", v.pax).replaceAll("{salao}", v.salao);
}

// Classifica a resposta do cliente (Claude). Falha/sem chave → "duvida" (escala humano).
async function classificarConfirmacao(texto: string): Promise<"positivo" | "negativo" | "duvida"> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return "duvida";
  const prompt =
    `Classifique a resposta de um cliente ao pedido de confirmação de uma reserva de restaurante ("Você confirma que vem?").\n` +
    `Responda com UMA palavra: positivo, negativo ou duvida.\n` +
    `- positivo: confirma que vai (ex.: "sim", "confirmado", "vou sim", "pode manter", "confirmo", 👍).\n` +
    `- negativo: não vai / quer cancelar (ex.: "não vou", "cancela", "não consigo", "desmarca").\n` +
    `- duvida: qualquer outra coisa — pergunta, quer mudar horário/nº de pessoas, incerto ou fora do assunto.\n\n` +
    `Mensagem do cliente: "${(texto || "").slice(0, 500)}"\n\nResponda só a palavra.`;
  try {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      // Haiku basta p/ sim/não/dúvida — rápido e barato DENTRO do webhook (Opus
      // + thinking era lento e ajudava a estourar o tempo da função).
      body: JSON.stringify({ model: "claude-haiku-4-5", max_tokens: 16, messages: [{ role: "user", content: [{ type: "text", text: prompt }] }] }),
    });
    const j = (await resp.json()) as { content?: Array<{ type?: string; text?: string }> };
    const out = ((j.content || []).find((b) => b.type === "text")?.text || "").toLowerCase();
    if (out.includes("positivo")) return "positivo";
    if (out.includes("negativo")) return "negativo";
    return "duvida";
  } catch { return "duvida"; }
}

// Se o remetente tem uma reserva aguardando confirmação, processa a resposta.
// Retorna true se tratou (aí a automação de menu não roda).
async function confirmacaoReserva(numeroId: string, waIdCru: string, texto: string): Promise<boolean> {
  const ck = chaveBR(waIdCru);
  const idx = await firestoreLer("reservaAguardandoConfirmacao", ck);
  if (!idx || idx.resolvido) return false;
  const reservaId = String(idx.reservaId || "");
  const marcarResolvido = () => firestoreAtualizar("reservaAguardandoConfirmacao", ck, { resolvido: true, resolvidoEm: new Date().toISOString() }).catch(() => {});
  const enviadoMs = new Date(String(idx.enviadoEm || 0)).getTime();
  if (!reservaId || (isFinite(enviadoMs) && Date.now() - enviadoMs > 48 * 3600 * 1000)) { await marcarResolvido(); return false; }
  const reserva = await firestoreLer("reservas", reservaId);
  if (!reserva || String(reserva.status || "") !== "pendente") { await marcarResolvido(); return true; }

  const rid = String(reserva.restaurantId || idx.restaurantId || "");
  const cfg = (await firestoreLer("configReservas", rid)) as { confirmacaoAuto?: { textoAgradece?: string; textoNegativo?: string } } | null;
  const ca = cfg?.confirmacaoAuto || {};
  const pii = await firestoreLer("reservasPII", reservaId);
  const restaurante = String((await firestoreLer("restaurants", rid))?.nome || "");
  const vars = {
    nome: String(pii?.clienteNomeSnapshot || reserva.clienteNomeSnapshot || ""), restaurante,
    data: String(reserva.data || ""), hora: String(reserva.horario || ""),
    pax: String(reserva.pessoas || ""), salao: String(reserva.salaoNomeSnapshot || ""),
  };
  const intent = await classificarConfirmacao(texto);
  const nowIso = new Date().toISOString();
  if (intent === "positivo") {
    await firestoreAtualizar("reservas", reservaId, { status: "confirmada", confirmadaEm: nowIso, confirmacaoRespostaEm: nowIso, confirmacaoIntent: "positivo", precisaAtencao: false });
    await enviarTexto(numeroId, waIdCru, renderTpl(ca.textoAgradece || "Perfeito, {primeiro_nome}! Sua reserva está confirmada. Te esperamos {data} às {hora} 🙌", vars));
    await msgSistema(numeroId, waIdCru, "🤖 IA confirmou a reserva (cliente respondeu que vem).");
  } else if (intent === "negativo") {
    await firestoreAtualizar("reservas", reservaId, { confirmacaoRespostaEm: nowIso, confirmacaoIntent: "negativo", precisaAtencao: true });
    await enviarTexto(numeroId, waIdCru, renderTpl(ca.textoNegativo || "Tudo bem, {primeiro_nome}, obrigado por avisar! 🙏", vars));
    await msgSistema(numeroId, waIdCru, "🤖 Cliente disse que NÃO vem — reserva marcada pra revisão (NÃO cancelada automaticamente).");
  } else {
    await firestoreAtualizar("reservas", reservaId, { confirmacaoIntent: "duvida", precisaAtencao: true });
    await msgSistema(numeroId, waIdCru, "🤖 Resposta não foi um sim/não claro — precisa de um humano responder.");
  }
  await marcarResolvido();
  return true;
}
