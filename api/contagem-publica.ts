// ════════════════════════════════════════════════════════════════════════════
//  /api/contagem-publica — contagem por LINK PÚBLICO (sem login).
//  Acesso por TOKEN (contagemLinks/{id} = {restaurantId, token, ativo}). O Firestore
//  fica fechado: a página pública NÃO escreve direto — fala só com este endpoint,
//  que grava como usuário de serviço, e só no restaurante do token, só em insumos
//  que existem naquele restaurante.
//    acao "catalogo" {token}            → { ok, restauranteNome, itens[] }
//    acao "lancar"  {token, nome, itens:[{insumoId, local, qty}]}
//                                        → merge em contagemSessoes/{rid}_live + log
//  Finalização é feita por dentro do app (admin). Token é revogável (ativo=false).
// ════════════════════════════════════════════════════════════════════════════
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomUUID } from "node:crypto";
import { firestoreConsultarUm, firestoreLer, firestoreRunQuery, firestoreCriarSeAusente, firestorePatchCampos, firestoreCriar, fEq, firestoreDisponivel } from "./_firestoreRest.js";

const hojeYmd = () => new Date().toISOString().slice(0, 10);

type ItemIn = { insumoId?: string; local?: string; qty?: number | string };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "method" }); return; }
  try {
    const body = (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body) || {};
    const token = String(body.token || "").trim();
    const acao = String(body.acao || "");

    // DIAGNÓSTICO TEMPORÁRIO — revela por que a resolução do link falha (sem
    // expor segredos nem dados). Remover após investigar.
    if (acao === "diag" && body.diag === "src-diag-27dez") {
      const out: Record<string, unknown> = { disponivel: firestoreDisponivel() };
      try { const r = await firestoreConsultarUm("restaurants", "subdomain", "sororoca"); out.restBySub = r ? { id: r.id, sub: r.subdomain, short: r.shortCode } : null; }
      catch (e) { out.restBySubErr = e instanceof Error ? e.message : String(e); }
      try { const c = await firestoreLer("contagemLinks", "ucPUFirPOjBZTU8jYbkf"); out.clink = c ? { ativo: c.ativo, restaurantId: c.restaurantId } : null; }
      catch (e) { out.clinkErr = e instanceof Error ? e.message : String(e); }
      res.status(200).json({ ok: true, diag: out }); return;
    }

    if (!token) { res.status(400).json({ ok: false, error: "token faltando" }); return; }

    // Resolve o identificador da URL → restaurante. Aceita: (a) token antigo
    // (contagemLinks.token), ou (b) APELIDO do restaurante (subdomain/shortCode),
    // ex: /contar/sororoca. Em ambos, o link precisa estar ATIVO (contagemLinks.ativo).
    let rid = "";
    const porToken = await firestoreConsultarUm("contagemLinks", "token", token).catch(() => null);
    if (porToken && porToken.ativo !== false) {
      rid = String(porToken.restaurantId || "");
    } else {
      const rest = (await firestoreConsultarUm("restaurants", "subdomain", token.toLowerCase()).catch(() => null))
        || (await firestoreConsultarUm("restaurants", "shortCode", token).catch(() => null))
        || (await firestoreConsultarUm("restaurants", "shortCode", token.toUpperCase()).catch(() => null));
      if (rest?.id) {
        const cfg = await firestoreLer("contagemLinks", String(rest.id)).catch(() => null);
        if (cfg && cfg.ativo !== false) rid = String(rest.id);
      }
    }
    if (!rid) { res.status(403).json({ ok: false, error: "Link inválido ou desativado." }); return; }

    // Catálogo do restaurante (só ativos). Exclui categorias "pedido direto"
    // (ex: Cozinha) — essas não entram na contagem, vão pelo Pedido avulso.
    const cfg = await firestoreLer("contagemConfig", rid).catch(() => null);
    const pedidoDireto = new Set(Array.isArray(cfg?.categoriasPedidoDireto) ? (cfg!.categoriasPedidoDireto as unknown[]).map(String) : []);
    const insumos = (await firestoreRunQuery({ from: [{ collectionId: "insumos" }], where: fEq("restaurantId", rid) }))
      .filter(i => i.ativo !== false && !pedidoDireto.has(String(i.area || "")));

    if (acao === "catalogo") {
      const rest = await firestoreLer("restaurants", rid).catch(() => null);
      const itens = insumos.map(i => ({
        id: String(i.id), nome: String(i.nome || ""), unidade: String(i.unidade || "un"),
        unidadeOutroLabel: i.unidadeOutroLabel ? String(i.unidadeOutroLabel) : undefined,
        area: i.area ? String(i.area) : "Sem categoria",
        locais: Array.isArray(i.locais) ? (i.locais as unknown[]).map(String) : [],
        fornecedor: Array.isArray(i.fornecedores) && (i.fornecedores as Array<{ nome?: string }>)[0]?.nome
          ? String((i.fornecedores as Array<{ nome?: string }>)[0].nome) : (i.categoria ? String(i.categoria) : ""),
      }));
      // Estado da sessão viva → a página reidrata o que já foi contado (retomar de onde parou).
      const sess = await firestoreLer("contagemSessoes", `${rid}_live`).catch(() => null);
      const valido = new Set(insumos.map(i => String(i.id)));
      const valores = (sess && typeof sess.valores === "object" && sess.valores) ? sess.valores as Record<string, { qty?: number; porLocal?: Record<string, number> }> : {};
      const contagem: Record<string, Record<string, number>> = {};
      for (const [id, v] of Object.entries(valores)) {
        if (!valido.has(id) || !v) continue;
        if (typeof v.porLocal === "object" && v.porLocal) contagem[id] = v.porLocal;
        else if (typeof v.qty === "number") contagem[id] = { "Sem espaço definido": v.qty };
      }
      res.status(200).json({ ok: true, restauranteNome: rest?.nome ? String(rest.nome) : "", itens, contagem, sessaoAtiva: !!sess });
      return;
    }

    if (acao === "lancar") {
      const nome = String(body.nome || "").trim() || "Anônimo";
      const itensIn: ItemIn[] = Array.isArray(body.itens) ? body.itens : [];
      const validos = new Set(insumos.map(i => String(i.id)));
      const now = new Date().toISOString();
      const sessionId = `${rid}_live`;

      // Garante a sessão viva (cria se não existir).
      await firestoreCriarSeAusente("contagemSessoes", sessionId, {
        restaurantId: rid, data: hojeYmd(), status: "em_andamento",
        iniciadoEm: now, iniciadoPorNome: nome, atualizadoEm: now, atualizadoPorNome: nome,
      }).catch(() => {});

      // Lê a sessão pra mesclar porLocal por item (não atropela outros locais/itens).
      const sess = await firestoreLer("contagemSessoes", sessionId).catch(() => null);
      const valores = (sess && typeof sess.valores === "object" && sess.valores) ? sess.valores as Record<string, { qty?: number; porLocal?: Record<string, number> }> : {};

      const updates: Record<string, unknown> = { atualizadoEm: now, atualizadoPorNome: nome };
      let nLancados = 0;
      for (const it of itensIn) {
        const id = String(it.insumoId || "");
        const local = String(it.local || "Sem espaço definido");
        const qty = typeof it.qty === "string" ? parseFloat(it.qty.replace(",", ".")) : Number(it.qty);
        if (!id || !validos.has(id) || isNaN(qty)) continue;
        const prev = valores[id];
        const prevPL = (prev && typeof prev.porLocal === "object" && prev.porLocal) ? { ...prev.porLocal } : {};
        prevPL[local] = qty;
        const soma = Object.values(prevPL).reduce((a, b) => a + Number(b || 0), 0);
        updates[`valores.${id}`] = { qty: soma, porLocal: prevPL, porNome: nome, em: now };
        nLancados++;
      }
      if (nLancados > 0) await firestorePatchCampos("contagemSessoes", sessionId, updates);

      // Log de auditoria (quem contou o quê, append-only).
      await firestoreCriar("contagensPublicasLog", `${rid}_${Date.now()}_${randomUUID().slice(0, 8)}`, {
        restaurantId: rid, nome, em: now, qtdItens: nLancados,
        itens: itensIn.filter(it => it.insumoId && validos.has(String(it.insumoId))).map(it => ({ insumoId: String(it.insumoId), local: String(it.local || ""), qty: Number(it.qty) || 0 })),
      }).catch(() => {});

      res.status(200).json({ ok: true, lancados: nLancados });
      return;
    }

    res.status(400).json({ ok: false, error: "ação inválida" });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "erro" });
  }
}

export const config = { maxDuration: 30 };
