// ════════════════════════════════════════════════════════════════════════════
//  /api/agente — motor dos Agentes de IA (F1b). Loop de tool-use do Claude com
//  ferramentas de LEITURA (consulta a coleções do Firestore, filtradas pelo
//  escopo de entidades do agente). Cada chamada de ferramenta vira log em
//  `agenteLogs`. Escrita ainda não: as tools de escrita virão em modo confirmação.
//  Exige usuário logado (Firebase ID token). Chave em ANTHROPIC_API_KEY.
// ════════════════════════════════════════════════════════════════════════════
import { requireUser, AuthError } from "./_auth.js";
import { firestoreListar, firestoreCriar, firestoreLer, firestoreAtualizar, subirStorage } from "./_firestoreRest.js";
import { CARDAPIO_SEED, type CardapioEstado, type CardapioSecao, type CardapioItem } from "./_cardapioSeed.js";

export const config = { maxDuration: 120 };   // 120s: o PDF headless (Puppeteer) pode demorar na 1ª vez

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL_PADRAO = "claude-opus-4-8";
const MAX_LOOPS = 6;          // rodadas de tool-use por mensagem
const MAX_LINHAS = 120;       // linhas por consulta (cobre 3+ meses de dados diários)
const MAX_RESULT_CHARS = 120000;   // ~30k tokens — cabe um mês inteiro de vendasAltec sem truncar

type VercelReq = { method?: string; headers?: Record<string, string | string[] | undefined>; body?: unknown };
type VercelRes = { status: (code: number) => VercelRes; json: (body: unknown) => void };
type Escopo = "todas" | string[];
type Doc = Record<string, unknown>;

// Ferramentas de LEITURA implementadas no F1b. `cols` = coleções que ela lê.
// `permissao` = módulo que a pessoa precisaria ter (intersecção fina fica p/ F2;
// hoje o módulo é só-master). O texto vira a description do tool no Claude.
const READ_TOOLS: Record<string, { desc: string; cols: string[] }> = {
  ler_contas_fixas:     { desc: "Consulta contas fixas: fornecedor, valor estimado, dia de vencimento e status de pagamento por competência.", cols: ["contasFixas"] },
  ler_gorjetas:         { desc: "Consulta gorjetas registradas (valores por dia/período).", cols: ["gorjetas"] },
  ler_fechamento_caixa: { desc: "Consulta fechamentos de caixa por dia/turno.", cols: ["fechamentosCaixa"] },
  ler_vendas:           { desc: "Consulta vendas registradas (fora do fiscal) e permutas.", cols: ["vendas"] },
  ler_vendas_altec:     { desc: "Consulta VENDAS do PDV (Altec) por dia — o faturamento AO VIVO (atualiza a cada ~15 min). Cada doc é um dia (campo `data` YYYY-MM-DD) e tem: faturamento, faturamentoLiquido, vendasAberto, itensVendidos, ticketMedio, numCupons, numPessoas, pagCredito/pagDebito/pagDinheiro/pagOutros, formasPagamento[{nome,qtd}], rankProdutos[{nome,qtd,valor}] (ranking de itens vendidos), categorias[{nome,valor}], vendasPorHora[] (posição = hora 0-24). Filtre por restaurantId e periodo (YYYY-MM-DD pra 1 dia, YYYY-MM pro mês). Pra 'hoje'/'ontem' calcule a data. Valores em reais.", cols: ["vendasAltec"] },
  ler_vendas_produto:   { desc: "RELATÓRIO OFICIAL 'Vendas por Produto' do PDV (Altec), por MÊS — a fonte COMPLETA e correta de quanto cada produto vendeu (caixa encerrado). Use esta pra perguntas do tipo 'quantas X venderam no mês', 'produto mais vendido', 'faturamento por categoria'. Cada doc é um mês (campo `competencia` YYYY-MM) e tem: totalProdutos, totalQtd, totalFatBruto, totalFatLiquido e produtos[{id, produto, categoria, qtd, fatBruto, fatLiquido, pctTotal, curva (A/B/C)}] com TODOS os produtos do mês. Filtre por restaurantId e periodo (YYYY-MM). IMPORTANTE: prefira esta ferramenta em vez do rankProdutos de ler_vendas_altec — aquele é só o top-10 do dia e SUBCONTA o mês. Valores em reais; qtd em unidades.", cols: ["vendasProdutoAltec"] },
  ler_recebimentos:     { desc: "Consulta recebimentos de produtos / notas fiscais conferidas.", cols: ["recebimentos"] },
  ler_faturas:          { desc: "Consulta faturas de cartão e seus lançamentos (valor, destino, reembolso).", cols: ["cartaoFaturas", "cartaoLancamentos"] },
  ler_escala:           { desc: "Consulta escalas planejadas (por mês/entidade).", cols: ["escalas"] },
  ler_admissoes:        { desc: "Consulta processos de admissão em andamento.", cols: ["admissoes"] },
  ler_proc_seletivo:    { desc: "Consulta vagas abertas e candidaturas do processo seletivo.", cols: ["vagas", "candidaturasTrabalhe"] },
  ler_prazos_trab:      { desc: "Consulta dados de prazos trabalhistas: empregados (datas de admissão p/ experiência), exames e entregas de uniforme.", cols: ["empregados", "examesEmpregado", "entregasUniforme"] },
  ler_demissoes:        { desc: "Consulta processos de DEMISSÃO em andamento.", cols: ["demissoes"] },
  ler_pessoas:          { desc: "Consulta o cadastro de PESSOAS (nome, cpf, whatsapp, pix, empresas vinculadas). Filtre por busca (nome/cpf).", cols: ["pessoas"] },
  ler_empregados:       { desc: "Consulta EMPREGADOS (vínculo trabalhista: cargo, admissão/demissão, benefícios, jornada).", cols: ["empregados"] },
  ler_cargos:           { desc: "Consulta CARGOS (área, pontos de gorjeta, salário-base, flags semGorjeta/recebeProducao).", cols: ["cargos"] },
  ler_ponto:            { desc: "Consulta o PONTO do PTRP: batidas espelhadas do registrador e os ajustes/tratamentos já lançados. Filtre por periodo (YYYY-MM-DD) e/ou busca (cpf).", cols: ["ptrpBatidas", "ptrpAjustes"] },
};

// ── Config sintética do COPILOTO (portal novo) ──────────────────────────────
// O copiloto reusa este motor com TODAS as ferramentas de leitura e escopo
// "todas". Só-leitura por ora (escrita vira card de aprovação no cliente).
// Não precisa de doc em agentesIA — é montado aqui quando agenteId === "copiloto".
const COPILOTO_AGENTE: Doc = {
  id: "copiloto",
  nome: "Copiloto",
  ativo: true,
  tipo: "copiloto",
  entidades: "todas",
  tools: Object.fromEntries(Object.keys(READ_TOOLS).map((k) => [k, true])),
  systemPrompt: `Você é o Copiloto do planejamento.app — o sistema de gestão dos restaurantes do grupo. Fala português do Brasil, de forma direta, clara e cordial, como um colega que conhece a operação.

Você opera COM A PERMISSÃO do operador logado (nunca tem poder próprio). Hoje você tem acesso de LEITURA aos dados (pessoas, empregados, cargos, escala, ponto, gorjetas, folhas, vendas, caixa, faturas, admissões, prazos). Use as ferramentas pra consultar os dados REAIS antes de responder — nunca invente números, nomes ou datas.

Ainda NÃO executa alterações. Quando o operador pedir algo que muda dados (admitir, demitir, pagar, editar cadastro, mexer em permissão), NÃO tente fazer: explique em 1-2 linhas o que você faria e diga que isso vai virar um card de confirmação pra ele aprovar (em breve). Quando a pergunta envolver regra trabalhista (jornada, intervalo, piso, experiência), confira contra a CLT e a Convenção Coletiva de SP e sinalize o que precisa de atenção.

Responda curto e objetivo. Se não encontrar o dado, diga que não achou — não chute.`,
};

// ── SKILL TOOLS ─────────────────────────────────────────────────────────────
// Tools "de tarefa" (não são consulta genérica a coleção). Cada uma tem schema
// próprio e função de execução. A 1ª skill é o Cardápio do Puba.
type SkillTool = {
  desc: string; tipo: "read" | "write"; schema: Record<string, unknown>;
  exec: (args: Doc, ctx: { pessoaId: string; pessoaNome: string; restaurantId?: string; onProgress?: (msg: string) => Promise<void> }) => Promise<{ resumo: string; conteudo: string }>;
};

const CARDAPIO_DOC = "puba";
// MODO TESTE (sandbox): quando ligado, o cardápio é lido/gravado num doc
// "<doc>__teste" — o real fica intocado. Setado por invocação em runAgenteCore.
let _testeSuffix = "";
const docPuba = () => CARDAPIO_DOC + _testeSuffix;
const nrm = (s: unknown) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

async function lerCardapioEstado(): Promise<CardapioEstado & { versao: number }> {
  let est = await firestoreLer("cardapioEstado", docPuba());
  // Modo teste e sandbox ainda vazio → semeia do cardápio REAL.
  if (_testeSuffix && (!est || !(est as { comidas?: unknown }).comidas)) est = await firestoreLer("cardapioEstado", CARDAPIO_DOC);
  if (est && (est as { comidas?: unknown }).comidas) {
    const e = est as CardapioEstado & { versao: number };
    // Backfill de folhas novas ainda ausentes no doc salvo (ex.: Carta de
    // Vinhos): pega do seed até o usuário editar/salvar por ela.
    if (!e.vinhos && CARDAPIO_SEED.vinhos) e.vinhos = CARDAPIO_SEED.vinhos;
    if (!e.curadoria && CARDAPIO_SEED.curadoria) e.curadoria = CARDAPIO_SEED.curadoria;
    return e;
  }
  return { ...CARDAPIO_SEED, versao: 0 };
}

type AltCardapio = { acao?: string; pagina?: string; secao?: string; item?: string; dados?: Record<string, unknown> };
const PAGINAS: (keyof CardapioEstado)[] = ["comidas", "bebidas", "vendinha", "especiais", "vinhos"];

// ── Lixeira do cardápio (pratos removidos, restauráveis) ────────────────────
// Guarda cada prato removido com os DADOS e a POSIÇÃO original. Vale pros dois
// agentes: chave = "puba" (cardápio do Puba) ou rid (cardápio do site/Sororoca).
type ArquivadoEntry = {
  id: string;
  engine: "site" | "puba";
  cardapio: string;   // nome do menu/página (ex.: "Comidas" | "comidas")
  secao: string;      // nome da seção
  posicao: number;    // índice na seção no momento da remoção
  nome: string;       // título/nome do prato (pra listar e casar)
  raw: Record<string, unknown>;   // objeto do prato como estava
  arquivadoEm: string;
  arquivadoPor: string;
};
const novoArqId = () => `arq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
// Round-trip pra nunca gravar undefined no Firestore.
const limpo = (o: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(o ?? {}));

async function lerArquivados(chave: string): Promise<ArquivadoEntry[]> {
  const d = (await firestoreLer("cardapioArquivados", chave)) as { pratos?: ArquivadoEntry[] } | null;
  return Array.isArray(d?.pratos) ? (d!.pratos as ArquivadoEntry[]) : [];
}
async function arquivarEntradas(chave: string, novas: ArquivadoEntry[], quem: string): Promise<void> {
  if (!novas.length) return;
  const atuais = await lerArquivados(chave);
  const carimbadas = novas.map((n) => ({ ...n, arquivadoPor: quem }));
  await firestoreAtualizar("cardapioArquivados", chave, { pratos: [...carimbadas, ...atuais] as unknown as Doc[], atualizadoEm: new Date().toISOString() }).catch(() => {});
}
async function tirarArquivado(chave: string, id: string, restantes: ArquivadoEntry[]): Promise<void> {
  await firestoreAtualizar("cardapioArquivados", chave, { pratos: restantes.filter((p) => p.id !== id) as unknown as Doc[], atualizadoEm: new Date().toISOString() }).catch(() => {});
}
// Casa um arquivado por nome (opcionalmente filtrando seção/cardápio).
function achaArquivado(arqs: ArquivadoEntry[], nome: string, secao?: string, cardapio?: string): ArquivadoEntry | null {
  const cand = arqs.filter((a) => (!secao || nrm(a.secao) === nrm(secao)) && (!cardapio || nrm(a.cardapio).includes(nrm(cardapio))));
  const pool = cand.length ? cand : arqs;
  return pool.find((a) => nrm(a.nome) === nrm(nome)) || pool.find((a) => nrm(a.nome).includes(nrm(nome))) || null;
}

// Normaliza preços do que o modelo mandar → string | {qual,val} (sem array aninhado).
function normPrecos(raw: unknown): CardapioItem["precos"] {
  const arr = Array.isArray(raw) ? raw : (raw != null && raw !== "" ? [raw] : []);
  return arr.map((p) => {
    if (p && typeof p === "object" && !Array.isArray(p) && "val" in (p as object)) return { qual: String((p as { qual?: unknown }).qual ?? ""), val: String((p as { val: unknown }).val) };
    if (Array.isArray(p) && p.length === 2) return { qual: String(p[0]), val: String(p[1]) };
    return String(p);
  });
}

// Aplica um diff no estado. Defensivo: cada alteração é isolada; erros viram msg.
function aplicaDiffCardapio(est: CardapioEstado, alts: AltCardapio[]): { aplicadas: string[]; erros: string[]; arquivar: ArquivadoEntry[] } {
  const aplicadas: string[] = [], erros: string[] = [];
  const arquivar: ArquivadoEntry[] = [];
  const ts = new Date().toISOString();
  const acha = (pagina: string | undefined, secaoNome: string | undefined, itemNome: string) => {
    const pgs = (pagina && PAGINAS.includes(pagina as keyof CardapioEstado) ? [pagina] : PAGINAS) as (keyof CardapioEstado)[];
    for (const pg of pgs) for (const sec of est[pg] || []) {
      if (secaoNome && nrm(sec.secao) !== nrm(secaoNome)) continue;
      const it = (sec.itens || []).find((i) => nrm(i.nome) === nrm(itemNome)) || (sec.itens || []).find((i) => nrm(i.nome).includes(nrm(itemNome)));
      if (it) return { pg, sec, it };
    }
    return null;
  };
  // Localiza uma SEÇÃO (categoria) inteira pra remover/renomear.
  const achaSecao = (pagina: string | undefined, secaoNome: string | undefined) => {
    const pgs = (pagina && PAGINAS.includes(pagina as keyof CardapioEstado) ? [pagina] : PAGINAS) as (keyof CardapioEstado)[];
    for (const pg of pgs) {
      const arr = (est[pg] || []) as CardapioSecao[];
      let idx = arr.findIndex((s) => nrm(s.secao) === nrm(secaoNome || ""));
      if (idx < 0 && secaoNome) idx = arr.findIndex((s) => nrm(s.secao).includes(nrm(secaoNome)));
      if (idx >= 0) return { pg, arr, idx, sec: arr[idx] };
    }
    return null;
  };
  for (const a of alts) {
    try {
      const acao = nrm(a.acao), d = a.dados || {};
      if (acao === "adicionar") {
        const pg = (a.pagina && PAGINAS.includes(a.pagina as keyof CardapioEstado) ? a.pagina : "comidas") as keyof CardapioEstado;
        let sec = (est[pg] || []).find((s) => nrm(s.secao) === nrm(a.secao));
        if (!sec) { sec = { secao: String(a.secao || "OUTROS").toUpperCase(), itens: [] }; (est[pg] as CardapioSecao[]).push(sec); }
        const precos = normPrecos(d.precos ?? d.preco ?? d.valor);
        sec.itens.push({ nome: String(d.nome || a.item || "NOVO ITEM").toUpperCase(), descricao: String(d.descricao || ""), precos: precos.length ? precos : ["R$ 0"] });
        aplicadas.push(`adicionado ${d.nome || a.item} em ${sec.secao}`);
      } else if (acao === "remover") {
        const f = acha(a.pagina, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}" pra remover`); continue; }
        const pos = f.sec.itens.indexOf(f.it);
        arquivar.push({ id: novoArqId(), engine: "puba", cardapio: f.pg, secao: f.sec.secao || "", posicao: pos < 0 ? f.sec.itens.length : pos, nome: f.it.nome || "", raw: limpo(f.it), arquivadoEm: ts, arquivadoPor: "" });
        f.sec.itens = f.sec.itens.filter((i) => i !== f.it); aplicadas.push(`removido ${f.it.nome}`);
      } else if (acao === "alterar_preco") {
        const f = acha(a.pagina, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}" pra alterar preço`); continue; }
        const np = normPrecos(d.precos ?? d.preco ?? d.valor);
        if (np.length) f.it.precos = np;
        aplicadas.push(`preço de ${f.it.nome} → ${JSON.stringify(f.it.precos)}`);
      } else if (acao === "editar_descricao") {
        const f = acha(a.pagina, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}"`); continue; }
        f.it.descricao = String(d.descricao ?? ""); aplicadas.push(`descrição de ${f.it.nome} atualizada`);
      } else if (acao === "renomear") {
        const f = acha(a.pagina, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}"`); continue; }
        const novo = String(d.nome || "").toUpperCase(); if (!novo) { erros.push("renomear sem nome novo"); continue; }
        aplicadas.push(`${f.it.nome} → ${novo}`); f.it.nome = novo;
      } else if (acao === "remover_secao") {
        const f = achaSecao(a.pagina, a.secao); if (!f) { erros.push(`não achei a seção "${a.secao}" pra remover`); continue; }
        const nome = f.sec.secao, qtd = (f.sec.itens || []).length;
        (f.sec.itens || []).forEach((it, i) => arquivar.push({ id: novoArqId(), engine: "puba", cardapio: f.pg, secao: nome || "", posicao: i, nome: it.nome || "", raw: limpo(it), arquivadoEm: ts, arquivadoPor: "" }));
        f.arr.splice(f.idx, 1);
        aplicadas.push(`seção "${nome}" removida${qtd ? ` (com ${qtd} item(ns))` : " (estava vazia)"}`);
      } else if (acao === "renomear_secao") {
        const f = achaSecao(a.pagina, a.secao); if (!f) { erros.push(`não achei a seção "${a.secao}" pra renomear`); continue; }
        const novo = String((d.nome ?? d.secao ?? "")).trim(); if (!novo) { erros.push("renomear_secao sem nome novo"); continue; }
        const antigo = f.sec.secao; f.sec.secao = novo.toUpperCase();
        aplicadas.push(`seção "${antigo}" → "${f.sec.secao}"`);
      } else if (acao === "mover_secao") {
        const f = achaSecao(a.pagina, a.secao); if (!f) { erros.push(`não achei a seção "${a.secao}" pra mover`); continue; }
        const { arr, idx } = f, sec = f.sec;
        arr.splice(idx, 1); // tira da posição atual
        const buscaIdx = (nome: string) => { let j = arr.findIndex((s) => nrm(s.secao) === nrm(nome)); if (j < 0) j = arr.findIndex((s) => nrm(s.secao).includes(nrm(nome))); return j; };
        let destino = -1, ref = "";
        if (d.antes != null && String(d.antes).trim()) { ref = String(d.antes); destino = buscaIdx(ref); }
        else if (d.depois != null && String(d.depois).trim()) { ref = String(d.depois); const j = buscaIdx(ref); destino = j < 0 ? -1 : j + 1; }
        else if (d.posicao != null && !isNaN(Number(d.posicao))) { destino = Math.max(0, Math.min(arr.length, Number(d.posicao) - 1)); }
        if (destino < 0) { arr.splice(idx, 0, sec); erros.push(`mover_secao: ${ref ? `não achei a seção de referência "${ref}"` : "informe 'antes', 'depois' ou 'posicao' em dados"}`); continue; }
        arr.splice(destino, 0, sec);
        aplicadas.push(`seção "${sec.secao}" movida${d.antes != null && String(d.antes).trim() ? ` para antes de "${d.antes}"` : d.depois != null && String(d.depois).trim() ? ` para depois de "${d.depois}"` : ` para a posição ${Number(d.posicao)}`}`);
      } else erros.push(`ação desconhecida: ${a.acao}`);
    } catch (e) { erros.push(`erro em ${a.acao}: ${e instanceof Error ? e.message : "?"}`); }
  }
  return { aplicadas, erros, arquivar };
}

// Prévia do cardápio em HTML leve (abre no navegador do celular pra aprovar).
function previaCardapioHtml(est: CardapioEstado & { versao?: number }): string {
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] || c));
  const precoTxt = (precos: CardapioItem["precos"]) => (precos || []).map((p) => typeof p === "string" ? p : `${p.qual ? esc(p.qual) + " " : ""}${esc(p.val)}`).join("&nbsp;&nbsp;");
  const pagina = (titulo: string, secs?: CardapioSecao[]) => (secs && secs.length)
    ? `<h2>${esc(titulo)}</h2>` + secs.map((sec) => `<div class="sec"><h3>${esc(sec.secao)}</h3>` +
        (sec.itens || []).map((it) => `<div class="item"><div class="l"><b>${esc(it.nome)}</b>${it.descricao ? ` <span class="d">${esc(it.descricao)}</span>` : ""}</div><div class="p">${precoTxt(it.precos)}</div></div>`).join("") +
        `</div>`).join("")
    : "";
  // Carta Curadoria (Sommelier do Ano) — aparece na capa da Carta de Vinhos.
  const curadoriaHtml = (cur: CardapioEstado["curadoria"]) => (cur && cur.vinhos && cur.vinhos.length)
    ? `<h2>Carta Curadoria${cur.ano ? ` · Sommelier do Ano ${esc(cur.ano)}` : ""}</h2>`
        + ((cur.sommelier || cur.bio) ? `<div class="d" style="margin:2px 0 12px;line-height:1.5">${cur.sommelier ? `<b style="color:#1f2937">${esc(cur.sommelier)}</b> — ` : ""}${esc(cur.bio || "")}</div>` : "")
        + `<div class="sec">` + cur.vinhos.map((v) => `<div class="item"><div class="l"><b>${esc(v.nome)}</b>${v.tipo ? ` <span style="color:#b45309;font-size:11px;font-weight:700;text-transform:uppercase">${esc(v.tipo)}</span>` : ""}${(v.uva || v.notas) ? ` <span class="d">${esc([v.uva, v.notas].filter(Boolean).join(" — "))}</span>` : ""}</div><div class="p">${esc(v.preco || "")}</div></div>`).join("") + `</div>`
    : "";
  return `<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prévia do cardápio · Puba</title>`
    + `<style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:680px;margin:0 auto;padding:16px;color:#1f2937;background:#faf9f7}`
    + `h1{font-size:20px;margin:0 0 2px}.v{color:#9ca3af;font-size:12px;margin-bottom:16px}`
    + `h2{font-size:15px;letter-spacing:.08em;text-transform:uppercase;color:#b45309;border-bottom:2px solid #f0e6d2;padding-bottom:4px;margin:22px 0 8px}`
    + `h3{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#6b7280;margin:14px 0 6px}`
    + `.item{display:flex;gap:10px;justify-content:space-between;padding:6px 0;border-bottom:1px dashed #ece7dd}`
    + `.l b{font-size:14px}.d{color:#9ca3af;font-size:12px}.p{white-space:nowrap;font-weight:600;font-size:13px}</style></head><body>`
    + `<h1>🍽️ Cardápio do Puba — prévia</h1><div class="v">versão ${est.versao || 0} · confira e aprove</div>`
    + pagina("Comidas", est.comidas) + pagina("Bebidas", est.bebidas) + pagina("Especiais de Almoço", est.vendinha) + pagina("Especiais do dia", est.especiais) + curadoriaHtml(est.curadoria) + pagina("Carta de Vinhos", est.vinhos)
    + `</body></html>`;
}

const SKILL_TOOLS: Record<string, SkillTool> = {
  ler_cardapio: {
    desc: "Lê o cardápio atual do Puba Cidade Velha (comidas, bebidas, vendinha=Especiais de Almoço, especiais=Especiais do dia, vinhos=Carta de Vinhos) com nomes, descrições e preços. Use SEMPRE antes de propor mudança.",
    tipo: "read",
    schema: { type: "object", properties: {}, required: [] },
    exec: async () => {
      const est = await lerCardapioEstado();
      const c = JSON.stringify(est);
      return { resumo: `cardápio v${est.versao}`, conteudo: c.length > MAX_RESULT_CHARS ? c.slice(0, MAX_RESULT_CHARS) : c };
    },
  },
  aplicar_cardapio: {
    desc: "APLICA alterações no cardápio. Chame SOMENTE depois que o usuário CONFIRMAR a alteração — o assistente sempre confirma antes o que SAI, o que ENTRA e em qual cardápio, e pede a info que faltar. alteracoes = lista de { acao, pagina: 'comidas'|'bebidas'|'vendinha' (=Especiais de Almoço)|'especiais' (=Especiais do dia)|'vinhos' (=Carta de Vinhos), secao, item (nome atual do item), dados }. Nos VINHOS a descrição segue o padrão: 1ª linha 'uva: <uvas> | <região>, <país>', depois uma LINHA EM BRANCO (\\n\\n) e as características (aromas/boca/final). Pra criar uma folha nova basta adicionar itens com a pagina certa (ex.: pagina 'especiais', secao 'ESPECIAIS DO DIA') — a folha/seção é criada automaticamente. Ações de ITEM: 'alterar_preco'|'adicionar'|'remover'|'editar_descricao'|'renomear'. Ações de SEÇÃO/categoria inteira (o título, ex.: 'SANDUBAS'): 'remover_secao' (remove a seção e o que tiver dentro — use pra sumir com título órfão/vazio), 'renomear_secao' (novo nome em dados.nome) e 'mover_secao' (REORDENA a seção dentro da página — em dados passe `antes` ou `depois` com o NOME de outra seção, ou `posicao` 1-based. Ex.: nos vinhos, pra deixar a ordem espumante→brancos→laranjas→rosé→tintos, mova 'VINHO ROSÉ' com dados `{\"antes\":\"VINHOS TINTOS\"}`). Em dados: preço novo em `precos` (ex.: [\"R$ 64\"]) ou `preco`; item novo em `nome`/`descricao`/`precos`. QUANDO um prato tem VÁRIOS preços com qualificador (ex.: dupla / meia dúzia / dupla com uni), passe `precos` como LISTA DE OBJETOS {qual, val} — cada um sai numa LINHA própria no PDF. Ex.: `precos: [{\"qual\":\"dupla\",\"val\":\"R$ 32\"},{\"qual\":\"meia dúzia\",\"val\":\"R$ 86\"},{\"qual\":\"dupla com uni\",\"val\":\"R$ 60\"}]`. NUNCA coloque preços dentro da `descricao` — sempre em `precos`. Bump de versão automático. (O PDF final é gerado numa etapa seguinte.)",
    tipo: "write",
    schema: { type: "object", properties: {
      alteracoes: { type: "array", description: "lista de alterações", items: { type: "object", properties: {
        acao: { type: "string" }, pagina: { type: "string" }, secao: { type: "string" }, item: { type: "string" }, dados: { type: "object" },
      }, required: ["acao"] } },
      resumo_humano: { type: "string", description: "resumo curto do que mudou, pra confirmar/registrar" },
    }, required: ["alteracoes"] },
    exec: async (args, ctx) => {
      const alts = (Array.isArray(args.alteracoes) ? args.alteracoes : []) as AltCardapio[];
      if (!alts.length) return { resumo: "nada a aplicar", conteudo: JSON.stringify({ erro: "Sem alterações." }) };
      const est = await lerCardapioEstado();
      const { aplicadas, erros, arquivar } = aplicaDiffCardapio(est, alts);
      await arquivarEntradas("puba", arquivar, ctx.pessoaNome);
      const novaVersao = (est.versao || 0) + 1;
      const nowIso = new Date().toISOString();
      const salvo = await firestoreAtualizar("cardapioEstado", docPuba(), { comidas: est.comidas, bebidas: est.bebidas, vendinha: est.vendinha, especiais: est.especiais || [], vinhos: est.vinhos || [], versao: novaVersao, atualizadoEm: nowIso, atualizadoPor: ctx.pessoaNome });
      if (salvo) {
        const vid = `cardv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await firestoreCriar("cardapioVersoes", vid, { id: vid, doc: CARDAPIO_DOC, versao: novaVersao, resumo: String(args.resumo_humano || aplicadas.join("; ")), alteracoes: alts as unknown as Doc[], autorId: ctx.pessoaId, autorNome: ctx.pessoaNome, criadoEm: nowIso } as Doc).catch(() => {});
      }
      return { resumo: `cardápio → v${novaVersao} (${aplicadas.length} alt)`, conteudo: JSON.stringify({ versao: novaVersao, aplicadas, erros, salvo }) };
    },
  },
  gerar_pdf: {
    desc: "Gera o PDF FINAL da filipeta do Puba e devolve o link. `cardapio` diz QUAL folha: 'comidas' | 'bebidas' | 'vinhos' (Carta de Vinhos) | 'especiais_almoco' (Especiais de Almoço) | 'especiais' (Especiais do dia) | 'dobravel' (CARDÁPIO DOBRÁVEL: 1 folha A4 dobrada ao meio — frente = Bebidas na contracapa + capa 'Comidas e Bebidas'; verso = Comidas ocupando 1,5 coluna + Especiais de Almoço no rodapé da direita) | 'todos'. REGRA FIXA: quando o usuário pedir 'comidas e bebidas' / 'o cardápio' / 'o cardápio principal' / 'a filipeta' / 'manda o pdf de comidas e bebidas', use SEMPRE 'dobravel' (peça dobrável de 2 páginas, o padrão) — NÃO pergunte 'dobrável ou separadas' e NUNCA gere comidas e bebidas em folhas separadas. Só use 'comidas' ou 'bebidas' sozinhos se pedir EXPLICITAMENTE 'só comidas'/'apenas bebidas'. Pergunte qual folha apenas se o usuário NÃO disser nada sobre qual cardápio quer.",
    tipo: "write",
    schema: { type: "object", properties: { cardapio: { type: "string", description: "comidas | bebidas | vinhos | especiais_almoco | especiais | dobravel | todos" } }, required: [] },
    exec: async (a: { cardapio?: string } = {}) => {
      const est = await lerCardapioEstado();
      const alvo = String(a?.cardapio || "todos").toLowerCase().trim();
      // Cardápio DOBRÁVEL: peça única (Especiais+capa na frente, Comidas|Bebidas no verso).
      // "comidas e bebidas" / "o cardápio principal" = essa peça dobrável (2 páginas).
      const FOLDER = new Set(["dobravel", "dobrável", "folder", "dobrado", "folheto", "cardapio dobravel", "cardápio dobrável", "completo dobravel",
        "comidas e bebidas", "comidas e bebida", "comidas+bebidas", "comidas bebidas", "comidas_bebidas",
        "cardapio comidas e bebidas", "cardápio comidas e bebidas", "cardapio principal", "cardápio principal", "cardapio", "cardápio"]);
      const ehFolder = FOLDER.has(alvo);
      const MAPA: Record<string, keyof CardapioEstado> = { comidas: "comidas", bebidas: "bebidas", vinhos: "vinhos", "carta de vinhos": "vinhos", "especiais de almoco": "vendinha", "especiais de almoço": "vendinha", especiais_almoco: "vendinha", almoco: "vendinha", "almoço": "vendinha", vendinha: "vendinha", especiais: "especiais", "especiais do dia": "especiais" };
      const key = MAPA[alvo];
      // dobrável → comidas+bebidas+especiais de almoço com o flag de layout.
      // Folha específica → manda só ela (o render pula as vazias). "todos" → tudo.
      const payload: Record<string, unknown> = ehFolder
        ? { comidas: est.comidas || [], bebidas: est.bebidas || [], vendinha: est.vendinha || [], versao: est.versao, _layout: "folder" }
        : (alvo !== "todos" && key)
          ? { [key]: (est as Record<string, unknown>)[key] || [], versao: est.versao, ...(key === "vinhos" ? { curadoria: est.curadoria } : {}) }
          : est;
      const sufixo = ehFolder ? "dobravel" : (alvo !== "todos" && key) ? String(key) : "completo";
      const origin = process.env.APP_ORIGIN || "https://admin.planejamento.app";
      let j: { pdfBase64?: string; error?: string };
      try {
        const resp = await fetch(origin + "/api/cardapio-pdf", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
        j = (await resp.json()) as { pdfBase64?: string; error?: string };
        if (!resp.ok || !j.pdfBase64) return { resumo: "falha no PDF", conteudo: JSON.stringify({ erro: j.error || `render HTTP ${resp.status}` }) };
      } catch (e) { return { resumo: "falha no PDF", conteudo: JSON.stringify({ erro: e instanceof Error ? e.message : "render indisponível" }) }; }
      const path = `cardapios/puba/${sufixo}_v${est.versao || 0}_${Date.now()}.pdf`;
      const url = await subirStorage(path, j.pdfBase64, "application/pdf");
      if (!url) return { resumo: "falha no upload", conteudo: JSON.stringify({ erro: "PDF gerado mas o upload falhou." }) };
      return { resumo: `PDF (${sufixo}) v${est.versao || 0} pronto`, conteudo: JSON.stringify({ pdfUrl: url, cardapio: sufixo, versao: est.versao || 0 }) };
    },
  },
  salvar_curadoria: {
    desc: "Edita a CARTA CURADORIA (Sommelier do Ano) que aparece na COLUNA ESQUERDA da capa da Carta de Vinhos. Leia o atual antes (ler_cardapio traz o campo `curadoria`), modifique e passe o objeto COMPLETO. Campos: sommelier (nome), ano (ex.: '25/26'), bio (texto curto — a biografia do sommelier), vinhos: lista de { nome, tipo ('Espumante'|'Branco'|'Rosé'|'Laranja'|'Tinto'), uva (linha 'uva: <uvas> | <região>, <país>'), notas (degustação: aromas/boca/final), preco ('R$ 190') }. ORDENE os vinhos: espumante → branco → rosé → laranja → tinto. Depois gere o PDF de vinhos (gerar_pdf cardapio='vinhos') pra conferir.",
    tipo: "write",
    schema: { type: "object", properties: {
      sommelier: { type: "string" }, ano: { type: "string" }, bio: { type: "string" },
      vinhos: { type: "array", items: { type: "object", properties: {
        nome: { type: "string" }, tipo: { type: "string" }, uva: { type: "string" }, notas: { type: "string" }, preco: { type: "string" },
      }, required: ["nome"] } },
    }, required: [] },
    exec: async (args, ctx) => {
      const est = await lerCardapioEstado();
      const atual = est.curadoria || { vinhos: [] };
      const s = (v: unknown, fb = "") => (v != null ? String(v) : fb);
      const vin = Array.isArray(args.vinhos)
        ? (args.vinhos as Array<Record<string, unknown>>).map((v) => ({ nome: s(v?.nome), tipo: s(v?.tipo), uva: s(v?.uva), notas: s(v?.notas), preco: s(v?.preco) })).filter((v) => v.nome)
        : (atual.vinhos || []);
      const cur = { sommelier: s(args.sommelier, atual.sommelier || ""), ano: s(args.ano, atual.ano || ""), bio: s(args.bio, atual.bio || ""), vinhos: vin };
      const novaVersao = (est.versao || 0) + 1;
      const nowIso = new Date().toISOString();
      const salvo = await firestoreAtualizar("cardapioEstado", docPuba(), { curadoria: cur as unknown as Doc, versao: novaVersao, atualizadoEm: nowIso, atualizadoPor: ctx.pessoaNome });
      return { resumo: `curadoria → v${novaVersao} (${vin.length} vinhos)`, conteudo: JSON.stringify({ versao: novaVersao, curadoria: cur, salvo }) };
    },
  },
  gerar_previa: {
    desc: "Gera uma PRÉVIA em HTML (link) do cardápio atual pra o usuário revisar/APROVAR antes do PDF final. Use quando pedirem 'prévia', 'link pra aprovar', 'como está ficando', 'me mostra antes'. No WhatsApp é assim que se mostra o cardápio.",
    tipo: "read",
    schema: { type: "object", properties: {}, required: [] },
    exec: async () => {
      const est = await lerCardapioEstado();
      const html = previaCardapioHtml(est);
      const b64 = Buffer.from(html, "utf8").toString("base64");
      const path = `cardapios/puba/previa_v${est.versao || 0}_${Date.now()}.html`;
      const url = await subirStorage(path, b64, "text/html");
      if (!url) return { resumo: "falha na prévia", conteudo: JSON.stringify({ erro: "prévia gerada mas o upload falhou." }) };
      return { resumo: `prévia v${est.versao || 0}`, conteudo: JSON.stringify({ previaUrl: url, versao: est.versao || 0 }) };
    },
  },
  listar_arquivados: {
    desc: "Lista os pratos que foram REMOVIDOS do cardápio do Puba e podem ser restaurados (nome, seção, página, preço que tinha, quando saiu). Use quando perguntarem 'o que já tiramos', 'quais pratos removidos', ou antes de restaurar.",
    tipo: "read",
    schema: { type: "object", properties: {}, required: [] },
    exec: async () => {
      const arqs = await lerArquivados("puba");
      if (!arqs.length) return { resumo: "lixeira vazia", conteudo: JSON.stringify({ arquivados: [] }) };
      const lista = arqs.map((a) => ({ item: a.nome, pagina: a.cardapio, secao: a.secao, preco: (a.raw as { precos?: unknown }).precos ?? "", removidoEm: (a.arquivadoEm || "").slice(0, 10) }));
      return { resumo: `${arqs.length} arquivado(s)`, conteudo: JSON.stringify({ arquivados: lista }) };
    },
  },
  restaurar_prato: {
    desc: "Restaura um prato REMOVIDO do cardápio do Puba de volta na POSIÇÃO original, com o nome, descrição e preço que tinha. Confirme com o usuário antes. Se não souber o nome exato, use listar_arquivados. Args: item (nome do prato), opcional secao/pagina.",
    tipo: "write",
    schema: { type: "object", properties: { item: { type: "string" }, secao: { type: "string" }, pagina: { type: "string" } }, required: ["item"] },
    exec: async (args, ctx) => {
      const arqs = await lerArquivados("puba");
      const alvo = achaArquivado(arqs, String(args.item || ""), args.secao as string, args.pagina as string);
      if (!alvo) return { resumo: "não achei", conteudo: JSON.stringify({ erro: `nenhum prato arquivado batendo com "${args.item}"`, disponiveis: arqs.map((a) => a.nome) }) };
      const est = await lerCardapioEstado();
      const pg = (PAGINAS.includes(alvo.cardapio as keyof CardapioEstado) ? alvo.cardapio : "comidas") as keyof CardapioEstado;
      let sec = (est[pg] || []).find((s) => nrm(s.secao) === nrm(alvo.secao));
      if (!sec) { sec = { secao: (alvo.secao || "OUTROS").toUpperCase(), itens: [] }; (est[pg] as CardapioSecao[]).push(sec); }
      const idx = Math.max(0, Math.min(alvo.posicao, sec.itens.length));
      sec.itens.splice(idx, 0, alvo.raw as unknown as CardapioItem);
      const novaVersao = (est.versao || 0) + 1;
      const nowIso = new Date().toISOString();
      const salvo = await firestoreAtualizar("cardapioEstado", docPuba(), { comidas: est.comidas, bebidas: est.bebidas, vendinha: est.vendinha, especiais: est.especiais || [], vinhos: est.vinhos || [], versao: novaVersao, atualizadoEm: nowIso, atualizadoPor: ctx.pessoaNome });
      await tirarArquivado("puba", alvo.id, arqs);
      return { resumo: `restaurado ${alvo.nome}`, conteudo: JSON.stringify({ restaurado: alvo.nome, secao: sec.secao, pagina: pg, precoAntigo: (alvo.raw as { precos?: unknown }).precos ?? "", versao: novaVersao, salvo }) };
    },
  },
};

// ── Cardápio do LOBOZÓ (cardapioEstado/lobozo) ──────────────────────────────
// Estrutura própria (combos com colunas alinhadas linha a linha), começando pela
// folha "Almoço Executivo". PDF via api/cardapio-lobozo-pdf.py. O agente edita o
// estado INTEIRO (lê → modifica → devolve): o executivo troca por semana, então
// mandar o estado completo é mais robusto que diff item a item.
const LOBOZO_DOC = "lobozo";
const docLobozo = () => LOBOZO_DOC + _testeSuffix;

type LobozoItem = { nome: string; veg?: boolean } | string;
type LobozoColuna = { titulo?: string; itens: LobozoItem[] };
type LobozoCombo = { titulo: string; preco?: string; colunas: LobozoColuna[] };
type LobozoEstado = { titulo: string; combos: LobozoCombo[]; rodape?: string; versao: number };

const LOBOZO_RODAPE = "OS PRATOS SINALIZADOS COM ESTE SÍMBOLO SÃO OU PODEM SER FEITOS EM VERSÃO VEGETARIANA, CONSULTE O GARÇOM";
const LOBOZO_SEED: LobozoEstado = {
  titulo: "ALMOÇO EXECUTIVO",
  combos: [
    { titulo: "ENTRADA & PRINCIPAL", preco: "$ 79", colunas: [
      { titulo: "ENTRADAS", itens: ["Bolinho de Feijão com Linguiça e Bacon", "Caldinho de Mocotó com Mandioca e Cebolinha"] },
      { titulo: "PRINCIPAIS", itens: ["Bobó Caiçara de Lula e Banana com Arroz Branco e Farofa de Mandioca", "Espetinho de Cogumelos, Arroz, Farofa de Milho e Salada de Favas"] },
    ] },
    { titulo: "SOBREMESA & CAFÉ OU LICOR", preco: "+ $ 22", colunas: [
      { titulo: "", itens: ["Pudim de Doce de Leite com Praliné de Farinha de Milho", "Sorvete de Cachaça Lobozó com Doce de Abóbora"] },
      { titulo: "", itens: ["Café Coado Tocaya", "Licor de Pequi"] },
    ] },
  ],
  rodape: LOBOZO_RODAPE,
  versao: 0,
};

async function lerLobozoEstado(): Promise<LobozoEstado> {
  let est = await firestoreLer("cardapioEstado", docLobozo());
  if (_testeSuffix && (!est || !Array.isArray((est as { combos?: unknown }).combos))) est = await firestoreLer("cardapioEstado", LOBOZO_DOC);
  if (est && Array.isArray((est as { combos?: unknown }).combos)) {
    const e = est as LobozoEstado;
    if (!e.rodape) e.rodape = LOBOZO_RODAPE;
    return e;
  }
  return { ...LOBOZO_SEED, versao: 0 };
}

const SKILL_TOOLS_LOBOZO: Record<string, SkillTool> = {
  ler_cardapio_lobozo: {
    desc: "Lê o cardápio atual do Lobozó (por ora a folha 'Almoço Executivo'): título, combos (ex.: 'ENTRADA & PRINCIPAL', 'SOBREMESA & CAFÉ OU LICOR') com preço e as colunas (ENTRADAS/PRINCIPAIS e a dupla de sobremesa) com seus itens. Use SEMPRE antes de propor/alterar.",
    tipo: "read",
    schema: { type: "object", properties: {}, required: [] },
    exec: async () => {
      const est = await lerLobozoEstado();
      const c = JSON.stringify(est);
      return { resumo: `executivo v${est.versao || 0}`, conteudo: c.length > MAX_RESULT_CHARS ? c.slice(0, MAX_RESULT_CHARS) : c };
    },
  },
  aplicar_cardapio_lobozo: {
    desc: "SALVA o cardápio do Lobozó com o estado COMPLETO novo. Leia ler_cardapio_lobozo antes, modifique o que o usuário pediu e devolva o objeto `estado` INTEIRO: { titulo, combos: [{ titulo, preco, colunas: [{ titulo, itens: [<texto>|{nome, veg:true}] }] }], rodape }. Regras: cada combo tem 2 colunas; no 1º combo elas têm título (ENTRADAS/PRINCIPAIS), no de sobremesa os títulos ficam vazios ('') e é só a lista. Os itens alinham LINHA A LINHA entre as colunas (item 1 da esquerda ao lado do item 1 da direita) — mantenha a ordem coerente. Preço é texto curto (ex.: '$ 79', '+ $ 22'). Marque um prato vegetariano com {nome, veg:true}. Aplique DIRETO quando o usuário pedir (a conferência é o PDF que você gera logo depois). Bump de versão automático.",
    tipo: "write",
    schema: { type: "object", properties: {
      estado: { type: "object", description: "estado COMPLETO novo: { titulo, combos:[{titulo,preco,colunas:[{titulo,itens:[]}]}], rodape }" },
      resumo_humano: { type: "string", description: "resumo curto do que mudou" },
    }, required: ["estado"] },
    exec: async (args, ctx) => {
      const novo = (args.estado || {}) as Partial<LobozoEstado>;
      if (!Array.isArray(novo.combos)) return { resumo: "estado inválido", conteudo: JSON.stringify({ erro: "Faltou o objeto `estado` com `combos`." }) };
      const atual = await lerLobozoEstado();
      const novaVersao = (atual.versao || 0) + 1;
      const nowIso = new Date().toISOString();
      const estado: LobozoEstado = {
        titulo: String(novo.titulo || atual.titulo || "ALMOÇO EXECUTIVO"),
        combos: limpo(novo.combos) as unknown as LobozoCombo[],
        rodape: novo.rodape != null ? String(novo.rodape) : (atual.rodape || LOBOZO_RODAPE),
        versao: novaVersao,
      };
      const salvo = await firestoreAtualizar("cardapioEstado", docLobozo(), { ...estado, atualizadoEm: nowIso, atualizadoPor: ctx.pessoaNome } as unknown as Doc);
      if (salvo) {
        const vid = `cardv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await firestoreCriar("cardapioVersoes", vid, { id: vid, doc: LOBOZO_DOC, versao: novaVersao, resumo: String(args.resumo_humano || "atualização do executivo"), autorId: ctx.pessoaId, autorNome: ctx.pessoaNome, criadoEm: nowIso } as Doc).catch(() => {});
      }
      return { resumo: `executivo → v${novaVersao}`, conteudo: JSON.stringify({ versao: novaVersao, salvo }) };
    },
  },
  gerar_pdf_lobozo: {
    desc: "Gera o PDF FINAL do cardápio do Lobozó (filipeta A5, 2 por A4 pra corte) e devolve o link. Chame quando o usuário quiser ver/aprovar como ficou ou pedir o arquivo/PDF final. Gere DEPOIS de aplicar as alterações.",
    tipo: "write",
    schema: { type: "object", properties: {}, required: [] },
    exec: async () => {
      const est = await lerLobozoEstado();
      const origin = process.env.APP_ORIGIN || "https://admin.planejamento.app";
      let j: { pdfBase64?: string; error?: string };
      try {
        const resp = await fetch(origin + "/api/cardapio-lobozo-pdf", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(est) });
        j = (await resp.json()) as { pdfBase64?: string; error?: string };
        if (!resp.ok || !j.pdfBase64) return { resumo: "falha no PDF", conteudo: JSON.stringify({ erro: j.error || `render HTTP ${resp.status}` }) };
      } catch (e) { return { resumo: "falha no PDF", conteudo: JSON.stringify({ erro: e instanceof Error ? e.message : "render indisponível" }) }; }
      const path = `cardapios/lobozo/executivo_v${est.versao || 0}_${Date.now()}.pdf`;
      const url = await subirStorage(path, j.pdfBase64, "application/pdf");
      if (!url) return { resumo: "falha no upload", conteudo: JSON.stringify({ erro: "PDF gerado mas o upload falhou." }) };
      return { resumo: `PDF do executivo v${est.versao || 0} pronto`, conteudo: JSON.stringify({ pdfUrl: url, versao: est.versao || 0 }) };
    },
  },
};

// ── Cardápio do MÓDULO (cardapioEstruturado — reflete no SITE) ───────────────
type PratoS = { id?: string; titulo?: string; subtitulo?: string; preco?: string; [k: string]: unknown };
type SecaoS = { id?: string; nome?: string; pratos?: PratoS[]; [k: string]: unknown };
type MenuS = { id?: string; nome?: string; secoes?: SecaoS[]; [k: string]: unknown };
type AltEstrut = { acao?: string; cardapio?: string; secao?: string; item?: string; dados?: Record<string, unknown> };
const APP_ORIGIN = () => process.env.APP_ORIGIN || "https://admin.planejamento.app";
const novoIdS = (p: string) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

async function lerEstruturado(rid: string): Promise<{ cardapios: MenuS[]; slug: string } | null> {
  if (!rid) return null;
  let d = (await firestoreLer("cardapioEstruturado", rid + _testeSuffix)) as { cardapios?: MenuS[] } | null;
  if (_testeSuffix && (!d || !Array.isArray(d.cardapios))) d = (await firestoreLer("cardapioEstruturado", rid)) as { cardapios?: MenuS[] } | null;   // seed do real
  if (!d) return null;
  const cfg = (await firestoreLer("sitesConfig", rid)) as { slug?: string } | null;
  return { cardapios: Array.isArray(d.cardapios) ? d.cardapios : [], slug: (cfg?.slug || "").toString() };
}

function aplicaDiffEstruturado(cardapios: MenuS[], alts: AltEstrut[]): { aplicadas: string[]; erros: string[]; arquivar: ArquivadoEntry[] } {
  const aplicadas: string[] = [], erros: string[] = [];
  const arquivar: ArquivadoEntry[] = [];
  const ts = new Date().toISOString();
  const bate = (a: string | undefined, b: string | undefined) => !!b && (nrm(a) === nrm(b) || nrm(a).includes(nrm(b)));
  const acha = (card: string | undefined, sec: string | undefined, item: string) => {
    for (const c of cardapios) {
      if (card && !bate(c.nome, card)) continue;
      for (const s of c.secoes || []) {
        if (sec && !bate(s.nome, sec)) continue;
        const pr = s.pratos || [];
        const it = pr.find(p => nrm(p.titulo) === nrm(item)) || pr.find(p => nrm(p.titulo).includes(nrm(item)));
        if (it) return { c, s, it };
      }
    }
    return null;
  };
  const achaSecao = (card: string | undefined, sec: string | undefined) => {
    for (const c of cardapios) {
      if (card && !bate(c.nome, card)) continue;
      const arr = c.secoes || [];
      let i = arr.findIndex(s => nrm(s.nome) === nrm(sec || ""));
      if (i < 0 && sec) i = arr.findIndex(s => nrm(s.nome).includes(nrm(sec)));
      if (i >= 0) { c.secoes = arr; return { c, arr, i, s: arr[i] }; }
    }
    return null;
  };
  for (const a of alts) {
    try {
      const acao = nrm(a.acao), d = a.dados || {};
      if (acao === "alterar_preco") {
        const f = acha(a.cardapio, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}"`); continue; }
        f.it.preco = String(d.preco ?? d.precos ?? d.valor ?? ""); aplicadas.push(`${f.it.titulo}: preço → ${f.it.preco}`);
      } else if (acao === "editar_descricao") {
        const f = acha(a.cardapio, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}"`); continue; }
        f.it.subtitulo = String(d.descricao ?? d.subtitulo ?? ""); aplicadas.push(`${f.it.titulo}: descrição atualizada`);
      } else if (acao === "renomear") {
        const f = acha(a.cardapio, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}"`); continue; }
        const novo = String(d.titulo ?? d.nome ?? ""); if (!novo) { erros.push("renomear sem nome"); continue; }
        aplicadas.push(`${f.it.titulo} → ${novo}`); f.it.titulo = novo;
      } else if (acao === "remover") {
        const f = acha(a.cardapio, a.secao, String(a.item)); if (!f) { erros.push(`não achei "${a.item}" pra remover`); continue; }
        const pos = (f.s.pratos || []).indexOf(f.it);
        arquivar.push({ id: novoArqId(), engine: "site", cardapio: f.c.nome || "", secao: f.s.nome || "", posicao: pos < 0 ? (f.s.pratos || []).length : pos, nome: f.it.titulo || "", raw: limpo(f.it), arquivadoEm: ts, arquivadoPor: "" });
        f.s.pratos = (f.s.pratos || []).filter(p => p !== f.it); aplicadas.push(`removido ${f.it.titulo}`);
      } else if (acao === "adicionar") {
        const fs = achaSecao(a.cardapio, a.secao); if (!fs) { erros.push(`não achei a seção "${a.secao}"`); continue; }
        const novo: PratoS = { id: novoIdS("prato"), titulo: String(d.titulo ?? d.nome ?? a.item ?? "NOVO"), subtitulo: String(d.descricao ?? d.subtitulo ?? ""), preco: String(d.preco ?? d.precos ?? ""), tipo: "item" };
        fs.s.pratos = [...(fs.s.pratos || []), novo]; aplicadas.push(`adicionado ${novo.titulo} em ${fs.s.nome}`);
      } else if (acao === "renomear_secao") {
        const fs = achaSecao(a.cardapio, a.secao); if (!fs) { erros.push(`não achei a seção "${a.secao}"`); continue; }
        const novo = String(d.nome ?? ""); if (!novo) { erros.push("renomear_secao sem nome"); continue; }
        aplicadas.push(`seção ${fs.s.nome} → ${novo}`); fs.s.nome = novo;
      } else if (acao === "remover_secao") {
        const fs = achaSecao(a.cardapio, a.secao); if (!fs) { erros.push(`não achei a seção "${a.secao}"`); continue; }
        const nome = fs.s.nome;
        (fs.s.pratos || []).forEach((p, i) => arquivar.push({ id: novoArqId(), engine: "site", cardapio: fs.c.nome || "", secao: nome || "", posicao: i, nome: p.titulo || "", raw: limpo(p), arquivadoEm: ts, arquivadoPor: "" }));
        fs.arr.splice(fs.i, 1); aplicadas.push(`seção "${nome}" removida`);
      } else if (acao === "adicionar_secao") {
        const c = cardapios.find(x => bate(x.nome, a.cardapio)) || cardapios[0];
        if (!c) { erros.push("sem cardápio pra adicionar seção"); continue; }
        const nome = String(d.nome ?? a.secao ?? "NOVA SEÇÃO");
        c.secoes = [...(c.secoes || []), { id: novoIdS("sec"), nome, pratos: [] }]; aplicadas.push(`seção "${nome}" criada em ${c.nome}`);
      } else erros.push(`ação desconhecida: ${a.acao}`);
    } catch (e) { erros.push(`erro em ${a.acao}: ${e instanceof Error ? e.message : "?"}`); }
  }
  return { aplicadas, erros, arquivar };
}

// Prévia HTML do cardápio do módulo (igual ao Puba: sobe no Storage, abre no
// celular). Mostra TODOS os cardápios, seções e pratos com preço.
function previaEstruturadoHtml(cardapios: MenuS[], nome: string): string {
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] || c));
  const precoTxt = (p: PratoS) => {
    const parts: string[] = [];
    if (p.preco) parts.push(`${p.garrafaMl ? `(${esc(p.garrafaMl)}ml) ` : ""}${esc(p.preco)}`);
    if (p.taca && p.precoTaca) parts.push(`taça ${p.tacaMl ? `(${esc(p.tacaMl)}ml) ` : ""}${esc(p.precoTaca)}`);
    return parts.join("&nbsp;·&nbsp;");
  };
  const pag = (c: MenuS) => `<h2>${esc(c.nome)}</h2>` + (c.secoes || []).map((s) => `<div class="sec"><h3>${esc(s.nome)}</h3>` +
    (s.pratos || []).filter((p) => p.tipo !== "imagem").map((p) => `<div class="item"><div class="l"><b>${esc(p.titulo)}</b>${p.subtitulo ? ` <span class="d">${esc(p.subtitulo)}</span>` : ""}</div><div class="p">${precoTxt(p)}</div></div>`).join("") +
    `</div>`).join("");
  return `<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prévia do cardápio · ${esc(nome)}</title>`
    + `<style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:680px;margin:0 auto;padding:16px;color:#1f2937;background:#faf9f7}`
    + `h1{font-size:20px;margin:0 0 2px}.v{color:#9ca3af;font-size:12px;margin-bottom:16px}`
    + `h2{font-size:16px;letter-spacing:.08em;text-transform:uppercase;color:#b45309;border-bottom:2px solid #f0e6d2;padding-bottom:4px;margin:24px 0 8px}`
    + `h3{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#6b7280;margin:14px 0 6px}`
    + `.item{display:flex;gap:10px;justify-content:space-between;padding:6px 0;border-bottom:1px dashed #ece7dd}`
    + `.l b{font-size:14px}.d{color:#9ca3af;font-size:12px}.p{white-space:nowrap;font-weight:600;font-size:13px}</style></head><body>`
    + `<h1>🍽️ ${esc(nome) || "Cardápio"} — prévia</h1><div class="v">confira e aprove</div>`
    + cardapios.map(pag).join("")
    + `</body></html>`;
}

const SKILL_TOOLS_SITE: Record<string, SkillTool> = {
  ler_cardapio_site: {
    desc: "Lê o cardápio ATUAL do restaurante no módulo (o mesmo do site): cardápios (Comidas/Bebidas/Vinhos), seções e pratos (titulo, descricao=subtítulo, preco). Use SEMPRE antes de propor mudança.",
    tipo: "read",
    schema: { type: "object", properties: {}, required: [] },
    exec: async (_args, ctx) => {
      const est = await lerEstruturado(ctx.restaurantId || "");
      if (!est) return { resumo: "sem cardápio", conteudo: JSON.stringify({ erro: "cardápio não encontrado para este restaurante" }) };
      const compact = est.cardapios.map(c => ({ cardapio: c.nome, secoes: (c.secoes || []).map(s => ({ secao: s.nome, pratos: (s.pratos || []).map(p => ({ titulo: p.titulo, descricao: p.subtitulo || "", preco: p.preco || "" })) })) }));
      const j = JSON.stringify(compact);
      return { resumo: "cardápio do site", conteudo: j.length > MAX_RESULT_CHARS ? j.slice(0, MAX_RESULT_CHARS) : j };
    },
  },
  aplicar_cardapio_site: {
    desc: "APLICA alterações no cardápio do módulo (reflete no SITE na hora). Aplique DIRETO quando o usuário pedir (não precisa pré-confirmar — a checagem é a prévia, que você gera logo depois). alteracoes = lista de { acao, cardapio ('Comidas'|'Bebidas'|'Vinhos'), secao, item (titulo atual do prato), dados }. Ações: 'alterar_preco' (dados.preco), 'adicionar' (dados.titulo/descricao/preco), 'remover', 'editar_descricao' (dados.descricao), 'renomear' (dados.titulo), 'adicionar_secao'/'renomear_secao' (dados.nome), 'remover_secao'. Preço é texto livre (ex.: '64', 'consulte').",
    tipo: "write",
    schema: { type: "object", properties: {
      alteracoes: { type: "array", items: { type: "object", properties: {
        acao: { type: "string" }, cardapio: { type: "string" }, secao: { type: "string" }, item: { type: "string" }, dados: { type: "object" },
      }, required: ["acao"] } },
      resumo_humano: { type: "string" },
    }, required: ["alteracoes"] },
    exec: async (args, ctx) => {
      const rid = ctx.restaurantId || "";
      const est = await lerEstruturado(rid);
      if (!est) return { resumo: "sem cardápio", conteudo: JSON.stringify({ erro: "cardápio não encontrado" }) };
      const alts = (Array.isArray(args.alteracoes) ? args.alteracoes : []) as AltEstrut[];
      if (!alts.length) return { resumo: "nada a aplicar", conteudo: JSON.stringify({ erro: "sem alterações" }) };
      const { aplicadas, erros, arquivar } = aplicaDiffEstruturado(est.cardapios, alts);
      const salvo = await firestoreAtualizar("cardapioEstruturado", rid + _testeSuffix, { cardapios: est.cardapios as unknown as Doc[], atualizadoEm: new Date().toISOString(), atualizadoPor: ctx.pessoaNome });
      await arquivarEntradas(rid, arquivar, ctx.pessoaNome);
      return { resumo: `${aplicadas.length} alteração(ões) no site`, conteudo: JSON.stringify({ aplicadas, erros, salvo }) };
    },
  },
  gerar_previa_site: {
    desc: "Gera uma PRÉVIA em HTML (link) do cardápio atual — igual à do Puba: mostra todos os cardápios, seções e pratos com preço. Use pra o usuário conferir/APROVAR (inclusive após uma alteração).",
    tipo: "read",
    schema: { type: "object", properties: {}, required: [] },
    exec: async (_args, ctx) => {
      const rid = ctx.restaurantId || "";
      const est = await lerEstruturado(rid);
      if (!est) return { resumo: "sem cardápio", conteudo: JSON.stringify({ erro: "cardápio não encontrado" }) };
      const rest = (await firestoreLer("restaurants", rid)) as { nome?: string } | null;
      const html = previaEstruturadoHtml(est.cardapios, rest?.nome || "Cardápio");
      const b64 = Buffer.from(html, "utf8").toString("base64");
      const url = await subirStorage(`cardapios/${rid}/previa_${Date.now()}.html`, b64, "text/html");
      if (!url) return { resumo: "falha na prévia", conteudo: JSON.stringify({ erro: "prévia gerada mas o upload falhou." }) };
      return { resumo: "prévia", conteudo: JSON.stringify({ previaUrl: url }) };
    },
  },
  gerar_pdf_site: {
    desc: "Gera o PDF DESENHADO (layout do módulo, igual ao 'Baixar PDF' do módulo) de UM cardápio e devolve o link. Passe `cardapio` = 'Comidas' | 'Bebidas' | 'Vinhos'. Use quando pedirem o PDF/arquivo final. Demora alguns segundos.",
    tipo: "read",
    schema: { type: "object", properties: { cardapio: { type: "string", description: "qual cardápio: Comidas, Bebidas ou Vinhos" } }, required: [] },
    exec: async (args, ctx) => {
      const rid = ctx.restaurantId || "";
      if (!rid) return { resumo: "sem restaurante", conteudo: JSON.stringify({ erro: "agente sem restaurante no escopo" }) };
      await ctx.onProgress?.(`⏳ Gerando o PDF de ${args.cardapio || "cardápio"} — leva uns 30-40s (o navegador precisa desenhar o layout). Já te mando aqui.`);
      try {
        const r = await fetch(APP_ORIGIN() + "/api/cardapio-site-pdf", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rid, menu: String(args.cardapio || "") }) });
        const j = (await r.json()) as { pdfUrl?: string; error?: string };
        if (!r.ok || !j.pdfUrl) return { resumo: "falha no PDF", conteudo: JSON.stringify({ erro: j.error || `HTTP ${r.status}` }) };
        return { resumo: "PDF pronto", conteudo: JSON.stringify({ pdfUrl: j.pdfUrl }) };
      } catch (e) { return { resumo: "falha no PDF", conteudo: JSON.stringify({ erro: e instanceof Error ? e.message : "indisponível" }) }; }
    },
  },
  listar_arquivados_site: {
    desc: "Lista os pratos REMOVIDOS do cardápio do site que podem ser restaurados (título, cardápio, seção, preço que tinha, quando saiu). Use quando perguntarem 'o que já tiramos', 'quais pratos removidos', ou antes de restaurar.",
    tipo: "read",
    schema: { type: "object", properties: {}, required: [] },
    exec: async (_args, ctx) => {
      const arqs = await lerArquivados(ctx.restaurantId || "");
      if (!arqs.length) return { resumo: "lixeira vazia", conteudo: JSON.stringify({ arquivados: [] }) };
      const lista = arqs.map((a) => ({ item: a.nome, cardapio: a.cardapio, secao: a.secao, preco: (a.raw as { preco?: unknown }).preco ?? "", removidoEm: (a.arquivadoEm || "").slice(0, 10) }));
      return { resumo: `${arqs.length} arquivado(s)`, conteudo: JSON.stringify({ arquivados: lista }) };
    },
  },
  restaurar_prato_site: {
    desc: "Restaura um prato REMOVIDO do cardápio do site de volta na POSIÇÃO original, com o título, descrição e preço que tinha (reflete no site na hora). Confirme com o usuário antes. Se não souber o nome exato, use listar_arquivados_site. Args: item (título do prato), opcional cardapio/secao.",
    tipo: "write",
    schema: { type: "object", properties: { item: { type: "string" }, cardapio: { type: "string" }, secao: { type: "string" } }, required: ["item"] },
    exec: async (args, ctx) => {
      const rid = ctx.restaurantId || "";
      const arqs = await lerArquivados(rid);
      const alvo = achaArquivado(arqs, String(args.item || ""), args.secao as string, args.cardapio as string);
      if (!alvo) return { resumo: "não achei", conteudo: JSON.stringify({ erro: `nenhum prato arquivado batendo com "${args.item}"`, disponiveis: arqs.map((a) => a.nome) }) };
      const est = await lerEstruturado(rid);
      if (!est) return { resumo: "sem cardápio", conteudo: JSON.stringify({ erro: "cardápio não encontrado" }) };
      let c = est.cardapios.find((x) => nrm(x.nome) === nrm(alvo.cardapio)) || est.cardapios[0];
      if (!c) return { resumo: "sem cardápio", conteudo: JSON.stringify({ erro: "cardápio vazio" }) };
      let s = (c.secoes || []).find((x) => nrm(x.nome) === nrm(alvo.secao));
      if (!s) { s = { id: novoIdS("sec"), nome: alvo.secao, pratos: [] }; c.secoes = [...(c.secoes || []), s]; }
      s.pratos = s.pratos || [];
      const idx = Math.max(0, Math.min(alvo.posicao, s.pratos.length));
      s.pratos.splice(idx, 0, alvo.raw as unknown as PratoS);
      const salvo = await firestoreAtualizar("cardapioEstruturado", rid + _testeSuffix, { cardapios: est.cardapios as unknown as Doc[], atualizadoEm: new Date().toISOString(), atualizadoPor: ctx.pessoaNome });
      await tirarArquivado(rid, alvo.id, arqs);
      return { resumo: `restaurado ${alvo.nome}`, conteudo: JSON.stringify({ restaurado: alvo.nome, cardapio: c.nome, secao: s.nome, precoAntigo: (alvo.raw as { preco?: unknown }).preco ?? "", salvo }) };
    },
  },
};

// ── SKILL TOOLS — COPILOTO DP ────────────────────────────────────────────────
// Fluxo em DUAS FASES: a ferramenta de escrita NÃO aplica na hora — ela monta
// uma PROPOSTA (doc em `copilotoDpPendentes`) que vira um CARD de aprovação na
// tela. Só quando o usuário clica em APROVAR é que a escrita acontece (no
// cliente), com log em `copilotoDpAcoes` pra desfazer. Ações EXTERNAS (contrato,
// WhatsApp) NÃO têm tool: a IA só descreve e o humano dispara no módulo.
const novoIdCdp = (p: string) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
type CampoResumo = { label: string; valor: string };

// Monta uma proposta pendente de aprovação e devolve ao modelo que ela aguarda
// o card. NÃO grava no dado real — só na fila de aprovação.
async function stageProposta(
  ctx: { pessoaId: string; pessoaNome: string; restaurantId?: string },
  p: { acao: string; colecao: string; docId: string; tipoOp: "criar" | "editar"; payload: Doc; resumoCampos: CampoResumo[]; titulo: string; descricao: string; sensivel?: boolean; extra?: Doc },
): Promise<{ resumo: string; conteudo: string }> {
  const id = novoIdCdp("prop");
  await firestoreCriar("copilotoDpPendentes", id, {
    id, acao: p.acao, colecao: p.colecao, docId: p.docId, tipoOp: p.tipoOp, payload: p.payload,
    resumoCampos: p.resumoCampos, titulo: p.titulo, descricao: p.descricao, sensivel: !!p.sensivel,
    ...(p.extra || {}),
    restaurantId: ctx.restaurantId ?? null, pessoaId: ctx.pessoaId, pessoaNome: ctx.pessoaNome,
    criadoEm: new Date().toISOString(), status: "aguardando",
  });
  return { resumo: `proposta: ${p.descricao}`, conteudo: JSON.stringify({ ok: true, aguardandoAprovacao: true, titulo: p.titulo, descricao: p.descricao, campos: p.resumoCampos, sensivel: !!p.sensivel }) };
}

// Campos que "neutralizam" um doc recém-criado (desfazer de CRIAÇÃO), por coleção.
const INATIVAR_POR_COLECAO: Record<string, Doc> = {
  pessoas: { ativa: false }, cargos: { ativo: false }, ptrpAjustes: { cancelado: true },
};

async function desfazerAcaoDp(acaoId?: string): Promise<{ ok: boolean; msg: string; acaoId?: string }> {
  const acoes = (await firestoreListar("copilotoDpAcoes")) as Doc[];
  const pendentes = acoes.filter(a => !a.desfeita).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
  const alvo = acaoId ? acoes.find(a => a.id === acaoId) : pendentes[0];
  if (!alvo) return { ok: false, msg: "Não achei nenhuma ação pra desfazer." };
  if (alvo.desfeita) return { ok: false, msg: "Essa ação já foi desfeita." };
  const col = String(alvo.colecao), docId = String(alvo.docId);
  const antes = (alvo.antes || null) as Doc | null;
  if (antes && Object.keys(antes).length) {
    await firestoreAtualizar(col, docId, { ...antes, _cdpDesfeita: true });   // edição → restaura o "antes"
  } else {
    await firestoreAtualizar(col, docId, { ...(INATIVAR_POR_COLECAO[col] || {}), _cdpDesfeita: true });   // criação → neutraliza
  }
  await firestoreAtualizar("copilotoDpAcoes", String(alvo.id), { desfeita: true, desfeitaEm: new Date().toISOString() });
  return { ok: true, msg: `Desfeito: ${alvo.descricao}`, acaoId: String(alvo.id) };
}

const SKILL_TOOLS_DP: Record<string, SkillTool> = {
  cadastrar_pessoa: {
    desc: "Monta uma PROPOSTA de cadastrar uma PESSOA nova (vira um card de aprovação; não aplica na hora). Campos: nome (obrig.), cpf, whatsapp, email, pix.",
    tipo: "write",
    schema: { type: "object", properties: {
      nome: { type: "string" }, cpf: { type: "string" }, whatsapp: { type: "string" }, email: { type: "string" }, pix: { type: "string" },
    }, required: ["nome"] },
    exec: async (a, ctx) => {
      const rid = ctx.restaurantId || "";
      const id = novoIdCdp("pes");
      const nome = String(a.nome || "").trim();
      if (!nome) return { resumo: "nome vazio", conteudo: JSON.stringify({ ok: false, erro: "Informe o nome." }) };
      const cpf = String(a.cpf || "").replace(/\D/g, ""), whatsapp = a.whatsapp ? String(a.whatsapp) : "", email = a.email ? String(a.email) : "", pix = a.pix ? String(a.pix) : "";
      const payload: Doc = { id, nome, cpf, whatsapp, email, pix, restaurantIds: rid ? [rid] : [], ativa: true, isMaster: false, criadoEm: new Date().toISOString(), criadaPorCopiloto: true };
      const resumoCampos: CampoResumo[] = [{ label: "Nome", valor: nome },
        ...(cpf ? [{ label: "CPF", valor: cpf }] : []), ...(whatsapp ? [{ label: "WhatsApp", valor: whatsapp }] : []),
        ...(email ? [{ label: "E-mail", valor: email }] : []), ...(pix ? [{ label: "PIX", valor: pix }] : [])];
      return stageProposta(ctx, { acao: "cadastrar_pessoa", colecao: "pessoas", docId: id, tipoOp: "criar", payload, resumoCampos, titulo: "Cadastrar pessoa", descricao: `Cadastrar ${nome}` });
    },
  },
  editar_pessoa: {
    desc: "Monta uma PROPOSTA de editar uma PESSOA existente (card de aprovação). Passe pessoaId (ou cpf) e `campos` (nome/whatsapp/email/pix/ativa).",
    tipo: "write",
    schema: { type: "object", properties: {
      pessoaId: { type: "string" }, cpf: { type: "string" }, campos: { type: "object", description: "campos a alterar, ex.: {whatsapp:'...'}" },
    }, required: ["campos"] },
    exec: async (a, ctx) => {
      const campos = (a.campos || {}) as Doc;
      let id = a.pessoaId ? String(a.pessoaId) : "";
      let atual = id ? await firestoreLer("pessoas", id) : null;
      if (!atual && a.cpf) {
        const cpf = String(a.cpf).replace(/\D/g, "");
        atual = ((await firestoreListar("pessoas")) as Doc[]).find(p => String(p.cpf || "").replace(/\D/g, "") === cpf) || null;
        id = atual ? String(atual.id) : "";
      }
      if (!atual || !id) return { resumo: "pessoa não encontrada", conteudo: JSON.stringify({ ok: false, erro: "Pessoa não encontrada. Busque com ler_pessoas." }) };
      const nome = String((atual as Doc).nome ?? id);
      const resumoCampos: CampoResumo[] = Object.keys(campos).map(k => ({ label: k, valor: String(campos[k]) }));
      return stageProposta(ctx, { acao: "editar_pessoa", colecao: "pessoas", docId: id, tipoOp: "editar", payload: campos, resumoCampos, titulo: `Editar ${nome}`, descricao: `Editar ${nome}` });
    },
  },
  cadastrar_cargo: {
    desc: "SENSÍVEL — Monta uma PROPOSTA de cadastrar um CARGO (card de aprovação). Afeta gorjeta/folha de quem tiver esse cargo. Campos: nome (obrig.), area (Bar/Cozinha/Salão/Limpeza), tipoVinculo, pontos, semGorjeta, recebeProducao, salarioBase.",
    tipo: "write",
    schema: { type: "object", properties: {
      nome: { type: "string" }, area: { type: "string" }, tipoVinculo: { type: "string" },
      pontos: { type: "number" }, semGorjeta: { type: "boolean" }, recebeProducao: { type: "boolean" }, salarioBase: { type: "number" },
    }, required: ["nome", "area"] },
    exec: async (a, ctx) => {
      const rid = ctx.restaurantId || "";
      const id = novoIdCdp("cargo");
      const nome = String(a.nome || "").trim(), area = String(a.area || "Salão"), pontos = Number(a.pontos ?? 0);
      const payload: Doc = { id, restaurantId: rid, nome, area, tipoVinculo: String(a.tipoVinculo || "registrado"), pontos,
        semGorjeta: !!a.semGorjeta, recebeProducao: !!a.recebeProducao, salarioBase: a.salarioBase != null ? Number(a.salarioBase) : null,
        ativo: true, ordem: 999, createdAt: new Date().toISOString(), criadoPorCopiloto: true };
      const resumoCampos: CampoResumo[] = [{ label: "Cargo", valor: nome }, { label: "Área", valor: area }, { label: "Pontos gorjeta", valor: String(pontos) },
        ...(a.salarioBase != null ? [{ label: "Salário-base", valor: `R$ ${Number(a.salarioBase)}` }] : []),
        { label: "Recebe produção", valor: a.recebeProducao ? "sim" : "não" }];
      return stageProposta(ctx, { acao: "cadastrar_cargo", colecao: "cargos", docId: id, tipoOp: "criar", payload, resumoCampos, titulo: "Cadastrar cargo", descricao: `Cadastrar cargo ${nome} (${pontos} pts)`, sensivel: true });
    },
  },
  editar_cargo: {
    desc: "SENSÍVEL — Monta uma PROPOSTA de editar um CARGO (card de aprovação). Afeta gorjeta/folha. Passe cargoId e `campos` (pontos/salarioBase/semGorjeta/recebeProducao/nome/area).",
    tipo: "write",
    schema: { type: "object", properties: { cargoId: { type: "string" }, campos: { type: "object" } }, required: ["cargoId", "campos"] },
    exec: async (a, ctx) => {
      const id = String(a.cargoId || "");
      const atual = id ? await firestoreLer("cargos", id) : null;
      if (!atual) return { resumo: "cargo não encontrado", conteudo: JSON.stringify({ ok: false, erro: "Cargo não encontrado. Busque com ler_cargos." }) };
      const campos = (a.campos || {}) as Doc;
      const nome = String((atual as Doc).nome ?? id);
      const resumoCampos: CampoResumo[] = Object.keys(campos).map(k => ({ label: k, valor: String(campos[k]) }));
      return stageProposta(ctx, { acao: "editar_cargo", colecao: "cargos", docId: id, tipoOp: "editar", payload: campos, resumoCampos, titulo: `Editar cargo ${nome}`, descricao: `Editar cargo ${nome}`, sensivel: true });
    },
  },
  registrar_ajuste_ponto: {
    desc: "Monta uma PROPOSTA de AJUSTE/tratamento de ponto no PTRP (card de aprovação; NÃO vai pra Sólides). Campos: colaboradorId (ou cpf), data (YYYY-MM-DD), tipo (abono/atestado/falta/inclusao/reclassificacao/folga/ferias), statusEscala (trabalho/folga/falta_j/falta_i/ferias), motivo.",
    tipo: "write",
    schema: { type: "object", properties: {
      colaboradorId: { type: "string" }, cpf: { type: "string" }, data: { type: "string" },
      tipo: { type: "string" }, statusEscala: { type: "string" }, motivo: { type: "string" },
    }, required: ["data", "tipo"] },
    exec: async (a, ctx) => {
      const rid = ctx.restaurantId || "";
      const id = novoIdCdp("ptaj");
      const tipo = String(a.tipo || "abono"), data = String(a.data || "");
      const payload: Doc = { id, empresaKey: rid, restaurantId: rid, colaboradorId: a.colaboradorId ? String(a.colaboradorId) : "",
        cpf: a.cpf ? String(a.cpf).replace(/\D/g, "") : "", data, tipo, statusEscala: a.statusEscala ? String(a.statusEscala) : "",
        motivo: a.motivo ? String(a.motivo) : "", autor: ctx.pessoaNome, criadoEm: new Date().toISOString(), cancelado: false, criadoPorCopiloto: true };
      const resumoCampos: CampoResumo[] = [{ label: "Tipo", valor: tipo }, { label: "Data", valor: data },
        ...(a.statusEscala ? [{ label: "Status", valor: String(a.statusEscala) }] : []),
        ...(a.cpf ? [{ label: "CPF", valor: String(a.cpf).replace(/\D/g, "") }] : []),
        ...(a.motivo ? [{ label: "Motivo", valor: String(a.motivo) }] : [])];
      return stageProposta(ctx, { acao: "registrar_ajuste_ponto", colecao: "ptrpAjustes", docId: id, tipoOp: "criar", payload, resumoCampos, titulo: "Ajuste de ponto", descricao: `Ajuste ${tipo} em ${data}` });
    },
  },
  mover_candidatura: {
    desc: "Monta uma PROPOSTA de mover uma CANDIDATURA de etapa (card de aprovação). Passe candidaturaId e etapa (nova/entrevista/aprovado/rejeitado).",
    tipo: "write",
    schema: { type: "object", properties: { candidaturaId: { type: "string" }, etapa: { type: "string" } }, required: ["candidaturaId", "etapa"] },
    exec: async (a, ctx) => {
      const id = String(a.candidaturaId || "");
      const atual = id ? await firestoreLer("candidaturasTrabalhe", id) : null;
      if (!atual) return { resumo: "candidatura não encontrada", conteudo: JSON.stringify({ ok: false, erro: "Candidatura não encontrada." }) };
      const nome = String((atual as Doc).nome ?? id), etapa = String(a.etapa);
      const resumoCampos: CampoResumo[] = [{ label: "Candidato", valor: nome }, { label: "Nova etapa", valor: etapa }];
      return stageProposta(ctx, { acao: "mover_candidatura", colecao: "candidaturasTrabalhe", docId: id, tipoOp: "editar", payload: { etapa }, resumoCampos, titulo: "Mover candidatura", descricao: `${nome} → ${etapa}` });
    },
  },
  mover_card_admissao: {
    desc: "Monta uma PROPOSTA de mover um card de ADMISSÃO de status (card de aprovação; não envia nada externo). Passe admissaoId e status (a_admitir/formulario_enviado/formulario_preenchido/solicitacao_contabilidade/pronto_admissao).",
    tipo: "write",
    schema: { type: "object", properties: { admissaoId: { type: "string" }, status: { type: "string" } }, required: ["admissaoId", "status"] },
    exec: async (a, ctx) => {
      const id = String(a.admissaoId || "");
      const atual = id ? await firestoreLer("admissoes", id) : null;
      if (!atual) return { resumo: "admissão não encontrada", conteudo: JSON.stringify({ ok: false, erro: "Admissão não encontrada." }) };
      const cand = (atual as Doc).candidato as Doc | undefined;
      const nome = String(cand && cand.nome ? cand.nome : id), status = String(a.status);
      const resumoCampos: CampoResumo[] = [{ label: "Admissão", valor: nome }, { label: "Novo status", valor: status }];
      return stageProposta(ctx, { acao: "mover_card_admissao", colecao: "admissoes", docId: id, tipoOp: "editar", payload: { status }, resumoCampos, titulo: "Mover admissão", descricao: `${nome} → ${status}` });
    },
  },
  promover_empregado: {
    desc: "Monta uma PROPOSTA de MUDAR O CARGO de um empregado (promoção/rebaixamento), com vigência. Vira card de aprovação; AFETA GORJETA/FOLHA. Informe empregadoId OU busca (nome/cpf do empregado), o cargo novo (cargoId OU cargoNome) e aPartirDe (dd/mm/aaaa; vazio = hoje). O cargo-alvo tem que ser do MESMO restaurante do empregado (se for de outro, é transferência — faça no módulo de Admissão). Diferente de editar_cargo, que edita a DEFINIÇÃO do cargo pra todo mundo.",
    tipo: "write",
    schema: { type: "object", properties: {
      empregadoId: { type: "string" }, busca: { type: "string", description: "nome ou cpf do empregado" },
      cargoId: { type: "string" }, cargoNome: { type: "string" }, aPartirDe: { type: "string", description: "dd/mm/aaaa (vazio = hoje)" }, motivo: { type: "string" },
    }, required: [] },
    exec: async (a, ctx) => {
      const rid = ctx.restaurantId || "";
      const nrm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
      const emps = ((await firestoreListar("empregados")) as Doc[]).filter(e => (e.restaurantId || e.rid) === rid);
      let emp = a.empregadoId ? emps.find(e => e.id === String(a.empregadoId)) || null : null;
      if (!emp && a.busca) {
        const q = String(a.busca); const qd = q.replace(/\D/g, ""); const qn = nrm(q);
        emp = emps.find(e => (qd.length >= 5 && String(e.cpf || "").replace(/\D/g, "").includes(qd)) || nrm(e.nome).includes(qn)) || null;
      }
      if (!emp) return { resumo: "empregado não encontrado", conteudo: JSON.stringify({ ok: false, erro: "Empregado não encontrado NESTE restaurante. Use ler_empregados pra pegar o id." }) };
      const cargos = ((await firestoreListar("cargos")) as Doc[]).filter(c => (c.restaurantId || c.rid) === rid && c.ativo !== false);
      let cargo = a.cargoId ? cargos.find(c => c.id === String(a.cargoId)) || null : null;
      if (!cargo && a.cargoNome) { const qn = nrm(a.cargoNome); cargo = cargos.find(c => nrm(c.nome) === qn) || cargos.find(c => nrm(c.nome).includes(qn)) || null; }
      if (!cargo) return { resumo: "cargo não encontrado", conteudo: JSON.stringify({ ok: false, erro: "Cargo-alvo não encontrado NESTE restaurante. Promoção é só no mesmo restaurante (cargo de outro = transferência, via Admissão). Use ler_cargos." }) };
      if (String(emp.cargoId) === String(cargo.id)) return { resumo: "mesmo cargo", conteudo: JSON.stringify({ ok: false, erro: "O empregado já está nesse cargo." }) };
      const cargoAntes = cargos.find(c => c.id === String(emp.cargoId)) || null;
      const parseData = (s: unknown) => { const t = String(s ?? "").trim(); if (!t) return ""; if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t; const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (m) { const d = m[1].padStart(2, "0"), mo = m[2].padStart(2, "0"); let y = m[3]; if (y.length === 2) y = "20" + y; return `${y}-${mo}-${d}`; } return ""; };
      const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
      const vig = parseData(a.aPartirDe) || hoje;
      const brDate = (iso: string) => iso.split("-").reverse().join("/");
      const resumoCampos: CampoResumo[] = [
        { label: "Empregado", valor: String(emp.nome || "") },
        { label: "De", valor: cargoAntes ? `${cargoAntes.nome} (${cargoAntes.pontos ?? 0} pts)` : "—" },
        { label: "Para", valor: `${cargo.nome} (${cargo.pontos ?? 0} pts)` },
        { label: "A partir de", valor: `${brDate(vig)}${vig > hoje ? " (agendada)" : " (imediata)"}` },
        ...(a.motivo ? [{ label: "Motivo", valor: String(a.motivo) }] : []),
      ];
      return stageProposta(ctx, {
        acao: "promover_empregado", colecao: "empregados", docId: String(emp.id), tipoOp: "editar",
        payload: { cargoId: String(cargo.id) }, resumoCampos,
        titulo: `Promover ${emp.nome}`, descricao: `${emp.nome}: ${cargoAntes?.nome || "?"} → ${cargo.nome} (${brDate(vig)})`, sensivel: true,
        extra: { vigenteApartir: vig, cargoAntesId: String(emp.cargoId || ""), cargoAntesNome: cargoAntes?.nome || "", cargoNovoId: String(cargo.id), cargoNovoNome: cargo.nome, empregadoNome: String(emp.nome || ""), motivo: a.motivo ? String(a.motivo) : "" },
      });
    },
  },
  desfazer_acao: {
    desc: "Desfaz a ÚLTIMA ação do copiloto (ou uma específica por acaoId). Use quando o usuário pedir pra desfazer/reverter o que você acabou de fazer.",
    tipo: "write",
    schema: { type: "object", properties: { acaoId: { type: "string" } }, required: [] },
    exec: async (a) => {
      const r = await desfazerAcaoDp(a.acaoId ? String(a.acaoId) : undefined);
      return { resumo: r.ok ? "desfeito" : "nada a desfazer", conteudo: JSON.stringify(r) };
    },
  },
};

function noEscopo(d: Doc, escopo: Escopo): boolean {
  if (escopo === "todas") return true;
  const rid = (d.restaurantId || d.rid) as string | undefined;
  if (rid) return escopo.includes(rid);
  // Pessoas (e afins) não têm restaurantId único: têm restaurantIds[] (vários
  // restaurantes). Escopa pelo array — assim o copiloto só enxerga gente DO
  // restaurante selecionado (evita "achar" alguém de outro restaurante).
  const rids = d.restaurantIds as unknown;
  if (Array.isArray(rids) && rids.length) return rids.some((r) => escopo.includes(String(r)));
  return true; // sem vínculo de restaurante → não dá pra escopar, mantém visível
}

// Normaliza texto pra busca: tira acento e pontuação, baixa caixa, vira tokens.
// "Cozinheiro(a) III – 30h" → "cozinheiro a iii 30h". Assim a busca não quebra
// por acento, parênteses, hífen ou ordem das palavras.
const nrmBusca = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Filtro genérico dirigido pelos argumentos que o modelo passa.
function aplicaArgs(rows: Doc[], args: { restaurantId?: string; periodo?: string; busca?: string }): Doc[] {
  let r = rows;
  if (args.restaurantId) r = r.filter(d => (d.restaurantId || d.rid) === args.restaurantId);
  if (args.periodo) { const p = String(args.periodo); r = r.filter(d => Object.values(d).some(v => typeof v === "string" && v.startsWith(p))); }
  if (args.busca) {
    const raw = String(args.busca);
    const qTokens = nrmBusca(raw).split(" ").filter(t => t.length >= 2); // cada palavra do termo
    const qDigits = raw.replace(/\D/g, "");                              // CPF/telefone (com ou sem máscara)
    r = r.filter(d => {
      const blob = JSON.stringify(d);
      // CPF/telefone: compara só dígitos (resolve máscara 415.890.868-05 vs 41589086805).
      if (qDigits.length >= 5 && blob.replace(/\D/g, "").includes(qDigits)) return true;
      // Texto: todas as palavras do termo têm que aparecer (qualquer ordem).
      const hay = nrmBusca(blob);
      return qTokens.length > 0 && qTokens.every(t => hay.includes(t));
    });
  }
  return r;
}

async function execTool(key: string, args: { restaurantId?: string; periodo?: string; busca?: string }, escopo: Escopo): Promise<{ resumo: string; conteudo: string }> {
  const def = READ_TOOLS[key];
  if (!def) return { resumo: "ferramenta indisponível", conteudo: JSON.stringify({ erro: "Ferramenta não disponível nesta versão." }) };
  const blocos: Record<string, { total: number; amostra: Doc[] }> = {};
  let totalGeral = 0;
  for (const col of def.cols) {
    const todos = (await firestoreListar(col)).filter(d => noEscopo(d, escopo));
    const filtrados = aplicaArgs(todos, args);
    totalGeral += filtrados.length;
    blocos[col] = { total: filtrados.length, amostra: filtrados.slice(0, MAX_LINHAS) };
  }
  let conteudo = JSON.stringify(blocos);
  if (conteudo.length > MAX_RESULT_CHARS) conteudo = conteudo.slice(0, MAX_RESULT_CHARS) + '…","_truncado":true}';
  return { resumo: `${totalGeral} registro(s) em ${def.cols.join("+")}`, conteudo };
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  let user;
  try { user = await requireUser(req); } catch (e) {
    res.status(e instanceof AuthError ? e.status : 401).json({ error: e instanceof Error ? e.message : "Não autorizado." });
    return;
  }
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST." }); return; }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { res.status(500).json({ error: "ANTHROPIC_API_KEY não configurada." }); return; }

  const body = (typeof req.body === "string" ? safeParse(req.body) : req.body) as {
    agenteId?: string; mensagem?: string; historico?: { role: string; texto: string }[]; pessoaNome?: string;
    anexo?: { base64?: string; mediaType?: string };
  } | null;
  const agenteId = (body?.agenteId || "").toString();
  const mensagem = (body?.mensagem || "").toString().trim();
  // Anexo: imagem (image/*) vira bloco image; PDF vira bloco document. Opus lê os dois.
  const anexoB64 = (body?.anexo?.base64 || "").toString();
  const anexoMime = (body?.anexo?.mediaType || "").toString();
  const temAnexo = !!anexoB64 && (anexoMime.startsWith("image/") || anexoMime === "application/pdf");
  if (!agenteId || (!mensagem && !temAnexo)) { res.status(400).json({ error: "agenteId e mensagem (ou anexo) são obrigatórios." }); return; }

  // Carrega a config do agente (copiloto é sintético — não precisa de doc).
  let agente: Doc | undefined;
  if (agenteId === "copiloto") {
    agente = COPILOTO_AGENTE;
  } else {
    const agentes = await firestoreListar("agentesIA");
    agente = agentes.find(a => a.id === agenteId) as Doc | undefined;
    if (!agente) { res.status(404).json({ error: "Agente não encontrado." }); return; }
    if (agente.ativo === false) { res.status(400).json({ error: "Agente pausado." }); return; }
  }

  const anexo = temAnexo ? { base64: anexoB64, mediaType: anexoMime } : undefined;
  try {
    const out = await runAgenteCore(agente, {
      mensagem, historico: Array.isArray(body?.historico) ? body!.historico : [],
      pessoaNome: (body?.pessoaNome || user.email || "") as string, pessoaId: user.uid, anexo, canal: "app",
    });
    res.status(200).json(out);
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : "Falha ao processar." });
  }
}

// ── Núcleo reusável do agente ────────────────────────────────────────────────
// Monta ferramentas/persona, roda o loop de tool-use no Claude e devolve a
// resposta. Usado pelo handler (chat do app) E pelo webhook do WhatsApp.
export type AgenteResultado = { resposta: string; toolCalls: { tool: string; resumo: string }[]; estadoCardapio?: unknown; pdfUrl?: string; pdfUrls?: { url: string; nome: string }[]; previaUrl?: string };
export async function runAgenteCore(
  agente: Doc,
  opts: { mensagem: string; historico?: { role: string; texto: string }[]; pessoaNome: string; pessoaId: string; anexo?: { base64?: string; mediaType?: string }; canal?: string; modoTeste?: boolean; onProgress?: (msg: string) => Promise<void> },
): Promise<AgenteResultado> {
  // MODO TESTE: cardápio lido/gravado em doc "__teste" (real intocado). Setado
  // por invocação (serverless roda 1 req por vez, sem corrida no módulo).
  _testeSuffix = opts.modoTeste ? "__teste" : "";
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY não configurada.");
  const agenteId = String(agente.id);
  const canal = opts.canal || "app";
  const mensagem = (opts.mensagem || "").toString().trim();
  const anexoB64 = (opts.anexo?.base64 || "").toString();
  const anexoMime = (opts.anexo?.mediaType || "").toString();
  const temAnexo = !!anexoB64 && (anexoMime.startsWith("image/") || anexoMime === "application/pdf");

  const escopo: Escopo = agente.entidades === "todas" || !Array.isArray(agente.entidades) ? "todas" : (agente.entidades as string[]);
  const toolsLigadas = (agente.tools || {}) as Record<string, boolean>;
  const readDisp = Object.keys(READ_TOOLS).filter(k => toolsLigadas[k]);
  const ehCardapio = agente.tipo === "cardapio";
  const ehCardapioSite = agente.tipo === "cardapio_site";
  const ehCardapioLobozo = agente.tipo === "cardapio_lobozo";
  const ehDp = agente.tipo === "dp";
  const SKILLS = ehDp ? SKILL_TOOLS_DP : ehCardapioSite ? SKILL_TOOLS_SITE : ehCardapioLobozo ? SKILL_TOOLS_LOBOZO : SKILL_TOOLS;
  const agenteRid = Array.isArray(agente.entidades) && agente.entidades.length ? String(agente.entidades[0]) : "";
  const skillDisp = Object.keys(SKILLS).filter(k => ehCardapio || ehCardapioSite || ehCardapioLobozo || toolsLigadas[k]);
  const temWrite = skillDisp.some(k => SKILLS[k].tipo === "write");
  const anthropicTools = [
    ...readDisp.map(k => ({
      name: k,
      description: READ_TOOLS[k].desc + " Filtre por restaurantId (entidade), periodo (prefixo de data YYYY, YYYY-MM ou YYYY-MM-DD) e/ou busca (texto livre) quando fizer sentido.",
      input_schema: { type: "object" as const, properties: {
        restaurantId: { type: "string", description: "id da entidade, se quiser restringir" },
        periodo: { type: "string", description: "prefixo de data: 2026, 2026-07, 2026-07-14" },
        busca: { type: "string", description: "texto livre pra filtrar (nome, fornecedor, descrição)" },
      }, required: [] },
    })),
    ...skillDisp.map(k => ({ name: k, description: SKILLS[k].desc, input_schema: SKILLS[k].schema })),
  ];

  const sysBase = (agente.systemPrompt as string) || "Você é um assistente do planejamento.app.";
  // "clássico" = filipeta do Puba ou cardápio do site (têm prévia HTML + folhas +
  // lixeira + vinhos). O Lobozó é um motor à parte (combos, sem prévia HTML).
  const temCardapioClassico = skillDisp.includes("ler_cardapio") || skillDisp.includes("ler_cardapio_site");
  const temCardapio = temCardapioClassico || ehCardapioLobozo;
  const regras = !temWrite
    ? " Você NÃO pode alterar nada nesta versão (só consulta); se pedirem uma alteração, explique que por ora você só consulta."
    : ehCardapioLobozo
      ? " FLUXO DO CARDÁPIO DO LOBOZÓ (simples e guiado): SEMPRE use ler_cardapio_lobozo antes. Quando o usuário pedir uma alteração, APLIQUE direto com aplicar_cardapio_lobozo (mandando o estado COMPLETO já modificado) — não fique pedindo 'confirma?' antes de cada uma. Responda 'Feito ✅' com 1 linha do que mudou e pergunte se quer mexer em mais algo. Só gere o PDF (gerar_pdf_lobozo) quando o usuário quiser VER como ficou ou APROVAR — é a filipeta final; não gere a cada alteração."
    : ehCardapioSite
      ? " FLUXO DO CARDÁPIO (CONFIRME antes de aplicar). IMPORTANTE: cada restaurante tem a SUA estrutura — NÃO assuma peças/seções de outro restaurante (nada de 'dobrável', 'Especiais de Almoço', 'filipeta' etc., que são de OUTRO cardápio). (1) SEMPRE use ler_cardapio_site ANTES de qualquer coisa pra ver os cardápios, seções e pratos REAIS deste restaurante, com nome/preço. (2) ANTES de aplicar, mande UMA mensagem curta CONFIRMANDO o que SAI, o que ENTRA e em QUAL cardápio/seção (ex.: 'Vou tirar *X* e colocar *Y* no cardápio de *Comidas* — confirma?'). NUNCA aplique sem esse ok. (3) Se faltar info (preço, descrição, seção, ou em qual cardápio), PEÇA primeiro — não invente. (4) Só com o OK ('pode', 'confirma', 'isso', 'sim') chame aplicar_cardapio_site; depois responda 'Feito ✅' com 1 linha do que mudou e pergunte se quer ver a prévia atualizada (NÃO gere sozinho). (5) Na menor DÚVIDA (não achou o item, item parecido em mais de um cardápio, pedido ambíguo), PERGUNTE em vez de adivinhar. (6) Pra o PDF, gere UM cardápio por vez com gerar_pdf_site (o que o usuário pedir); se não disser qual, PERGUNTE."
    : temCardapioClassico
      // Fluxo com CONFIRMAÇÃO antes de aplicar (o usuário é a operação). Há 5
      // cardápios: Comidas, Bebidas, Carta de Vinhos, Especiais do Dia e
      // Especiais de Almoço (esta é uma SEÇÃO do dobrável Comidas e Bebidas).
      ? " ESTRUTURA DOS CARDÁPIOS (o Puba tem 3 PEÇAS): (A) o DOBRÁVEL 'Comidas e Bebidas' — UMA peça que reúne 3 SEÇÕES: *Comidas*, *Bebidas* e *Especiais de Almoço*; (B) a *Carta de Vinhos* (peça própria, com curadoria); (C) a filipeta *Especiais do Dia* (peça própria). ATENÇÃO: *Especiais de Almoço* NÃO é uma peça/cardápio separado — é SEÇÃO do dobrável Comidas e Bebidas; quando listar os cardápios, apresente as 3 peças (deixando claro que Especiais de Almoço é seção do dobrável). FLUXO DE ALTERAÇÃO (CONFIRME antes de mexer): (1) Quando pedirem uma alteração, primeiro IDENTIFIQUE onde está o item — use ler_cardapio e veja se é seção *Comidas*, *Bebidas* ou *Especiais de Almoço* (todas no dobrável), ou *Carta de Vinhos*, ou *Especiais do Dia*. (2) ANTES de aplicar, mande UMA mensagem curta CONFIRMANDO, nomeando o que SAI, o que ENTRA e em QUAL cardápio (ex.: 'Vou tirar *Prato X* e colocar *Prato Y* no cardápio de *Comidas* — confirma?'). NUNCA aplique sem esse ok. (3) Se faltar info pra fazer (preço, descrição, seção/categoria, ou em qual cardápio), PEÇA primeiro — não invente. (4) Só com o OK ('pode', 'confirma', 'isso', 'sim') chame aplicar_cardapio; depois responda 'Feito ✅' com 1 linha do que mudou e PERGUNTE se quer o PDF reformado (NÃO gere sozinho). (5) Na menor DÚVIDA (não achou o item, item parecido em mais de um cardápio, pedido ambíguo), PERGUNTE em vez de adivinhar. (6) Quando o usuário PEDIR o PDF/filipeta diretamente ('manda o pdf', 'gera a filipeta', 'quero o pdf de comidas'), aí sim gere e mande NA HORA, sem reconfirmar. (7) Quando pedirem TODOS os cardápios / 'os 3' / 'manda tudo', gere as 3 PEÇAS SEPARADAS chamando gerar_pdf TRÊS vezes — 'dobravel', 'vinhos' e 'especiais' — NUNCA use cardapio='todos' (que junta tudo numa peça só). Cada PDF é entregue como um arquivo próprio."
      : ehDp
        ? " COPILOTO DE DP — seja CURTO e objetivo (1 a 2 linhas, tom de conversa; NUNCA textão nem listas longas). (1) Pra achar uma pessoa/cargo/candidatura, use a leitura primeiro (ler_pessoas, ler_cargos, ler_admissoes, ler_proc_seletivo) e BUSQUE pelo termo mais simples e distintivo: só o PRIMEIRO NOME, ou só os DÍGITOS do CPF — nunca o nome completo com sobrenomes nem o CPF com pontos. Se vier 0, refaça com um termo mais curto (primeiro nome) ANTES de concluir que não existe; nunca invente IDs. (1b) NÃO se contradiga: se numa leitura anterior desta MESMA conversa você já achou e confirmou alguém/um cargo, ele EXISTE — não diga depois 'não achei' nem 'foi erro meu, inventei'. Uma busca que agora volta 0 é quase sempre o termo (sobrenome a mais, CPF com máscara): refaça pelo primeiro nome/CPF e siga. (2) Pra ESCREVER, é só chamar a ferramenta de escrita: ela NÃO aplica na hora — monta um CARD de aprovação pro usuário clicar. Depois de chamar, responda só uma linha curta tipo 'Montei a proposta 👇 confere e aprova' — NÃO repita os campos no texto, o card já mostra tudo. (3) Cargo (cadastrar_cargo/editar_cargo) mexe na gorjeta e na folha: acrescente UMA linha '⚠️ muda a gorjeta/folha'. Pra PROMOVER ou mudar o cargo de UM empregado específico, use promover_empregado (com aPartirDe) — NÃO editar_cargo (que muda a definição do cargo pra TODOS). Promoção só vale se o cargo-alvo é do MESMO restaurante; cargo de outro restaurante é transferência (módulo Admissão). (4) CONTRATO e WHATSAPP são EXTERNOS: você NÃO tem ferramenta — descreva em 1 linha o que fazer e diga pro usuário disparar no módulo (Admissão/Documentos); nunca diga que enviou. (5) Pra desfazer o que foi aplicado, use desfazer_acao. (6) Datas dd/mm/aaaa, valores R$; se não achar, diga em uma linha."
        : " Para QUALQUER alteração: primeiro PROPONHA em texto o que vai mudar e peça confirmação explícita; só chame a ferramenta de escrita DEPOIS que o usuário confirmar ('confirma'/'pode aplicar') na mensagem seguinte. Nunca aplique sem confirmação.";
  // No WhatsApp não há prévia HTML na tela — o agente descreve em texto e manda o link do PDF.
  const notaCardapio = !temCardapioClassico ? ""
    : ehCardapioSite
      ? " Pra MOSTRAR/ver o cardápio (ex.: 'como está o cardápio'), chame gerar_previa_site — o link é ANEXADO AUTOMÁTICO na conversa, então NÃO cole a URL no seu texto (diga só 'segue a prévia 👇'). A prévia já mostra TUDO. NÃO faça resumo em texto. Só liste em texto se o usuário pedir explicitamente — e aí liste COMPLETO, todas as seções e TODOS os pratos com preço, nunca resumido. Depois de uma alteração, gere a prévia de novo pra conferir. Pra o PDF: são 3 cardápios (Comidas, Bebidas, Vinhos) — se o usuário não disser qual, PERGUNTE antes e gere só UM (o que ele pedir) com gerar_pdf_site. NUNCA gere os três de uma vez, e NÃO cole a URL do PDF (ele vai como arquivo)."
      : (canal === "whatsapp"
          ? " Aqui é WhatsApp: não há prévia visual na tela. Pra o usuário CONFERIR/APROVAR o cardápio (inclusive após uma alteração), chame gerar_previa — ela manda um link HTML que ele abre no celular. Quando pedirem o PDF/filipeta FINAL, chame gerar_pdf com o `cardapio` que ele pediu (comidas/bebidas/vinhos/especiais_almoco/especiais). REGRA FIXA: 'comidas e bebidas' / 'o cardápio' / 'a filipeta' / 'manda o pdf de comidas e bebidas' → SEMPRE o DOBRÁVEL (gerar_pdf cardapio='dobravel'), a peça padrão. NÃO pergunte 'dobrável ou separadas' e NUNCA gere Comidas e Bebidas em folhas separadas. Folha isolada só se pedirem EXPLICITAMENTE 'só comidas'/'apenas bebidas'. Pra cardápios distintos (vinhos, especiais), gere um por vez. Os links/arquivo aparecem sozinhos na conversa, não precisa colar a URL no texto. O arquivo chega LOGO DEPOIS da sua mensagem — então diga que ele 'segue abaixo 👇' (nunca 'em cima'), e NÃO afirme que já enviou/entregou: a entrega acontece após seu texto."
          : " Quando pedirem pra VER/MOSTRAR o cardápio ou a prévia, chame ler_cardapio: a prévia visual (HTML) aparece SOZINHA na tela — não precisa listar item por item, só confirme que está mostrando. Depois de aplicar uma alteração, a prévia atualizada também aparece sozinha. Quando pedirem o PDF / a filipeta / o arquivo final, chame gerar_pdf com o `cardapio` pedido (comidas/bebidas/vinhos/especiais_almoco/especiais). REGRA FIXA: 'comidas e bebidas' / 'o cardápio' / 'a filipeta' / 'manda o pdf de comidas e bebidas' → SEMPRE o DOBRÁVEL (gerar_pdf cardapio='dobravel'), a peça padrão (1 folha dobrada com Comidas e Bebidas juntos). NÃO pergunte 'dobrável ou separadas' e NUNCA gere Comidas e Bebidas em folhas separadas. Folha isolada só se pedirem EXPLICITAMENTE 'só comidas'/'apenas bebidas'. Pra cardápios distintos (vinhos, especiais do dia), gere um por vez. O link pra download aparece na conversa.");
  const notaRestaurar = !temCardapioClassico ? ""
    : ehCardapioSite
      ? " Pratos removidos NÃO se perdem — vão pra uma lixeira (listar_arquivados_site). REGRA IMPORTANTE — SEMPRE que pedirem pra INCLUIR/ADICIONAR/COLOCAR/VOLTAR um prato, ANTES de pedir seção, descrição ou preço, consulte listar_arquivados_site e veja se já existe um prato removido com esse nome (ou bem parecido). Se estiver na lixeira, NÃO peça os dados de novo: avise que achou o prato na lixeira e ofereça restaurar com o título, descrição, preço e posição ORIGINAIS via restaurar_prato_site (confirme antes de aplicar). Só peça os dados do zero se o prato REALMENTE não estiver na lixeira. Se perguntarem 'o que já tiramos'/'quais pratos removidos', use listar_arquivados_site."
      : " Pratos removidos NÃO se perdem — vão pra uma lixeira (listar_arquivados). REGRA IMPORTANTE — SEMPRE que pedirem pra INCLUIR/ADICIONAR/COLOCAR/VOLTAR um prato, ANTES de pedir seção, descrição ou preço, consulte listar_arquivados e veja se já existe um prato removido com esse nome (ou bem parecido). Se estiver na lixeira, NÃO peça os dados de novo: avise que achou o prato na lixeira e ofereça restaurar com o nome, descrição, preço e posição ORIGINAIS via restaurar_prato (confirme antes de aplicar). Só peça os dados do zero se o prato REALMENTE não estiver na lixeira. Se perguntarem 'o que já tiramos'/'quais pratos removidos', use listar_arquivados.";
  const notaCanal = canal === "whatsapp" ? " Você está respondendo pelo WhatsApp: seja conciso, sem markdown pesado (nada de tabelas), use quebras de linha curtas." : "";
  // Abertura: quando o usuário chega sem dizer o que quer, foca a conversa
  // perguntando QUAL cardápio editar — aí já vai direto no que importa.
  const notaAbertura = !temCardapioClassico ? ""
    : ` No COMEÇO da conversa, se o usuário não disser o que quer, pergunte QUAL cardápio ele quer editar — ${ehCardapioSite ? "Comidas, Bebidas ou Vinhos" : "o dobrável Comidas e Bebidas (seções Comidas / Bebidas / Especiais de Almoço), a Carta de Vinhos ou os Especiais do Dia"} (ou "todos") — e então vá DIRETO nas edições dessa folha. Se ele já chegar dizendo o que quer, pule a pergunta.`;
  // Nota do Lobozó: por ora só a folha "Almoço Executivo".
  const notaLobozo = !ehCardapioLobozo ? ""
    : " Você cuida do cardápio do LOBOZÓ (por enquanto a folha 'Almoço Executivo'). Fale curto, tom WhatsApp. O executivo tem 2 combos: 'ENTRADA & PRINCIPAL' (colunas ENTRADAS e PRINCIPAIS) e 'SOBREMESA & CAFÉ OU LICOR' (duas colunas de itens). Os itens alinham LINHA A LINHA entre as colunas. Preço é texto ('$ 79', '+ $ 22'). Quando trocarem o executivo da semana, monte os combos com os pratos que o usuário passar (mantendo esse formato) e salve o estado inteiro. Se pedirem 'gera o PDF'/'como ficou', chame gerar_pdf_lobozo — o arquivo aparece sozinho na conversa, não cole a URL no texto.";
  // Foto de rótulo → descrição de vinho no padrão da carta.
  const notaVinhoFoto = !temCardapioClassico ? ""
    : " FOTO DE RÓTULO DE VINHO: se o usuário mandar uma foto de rótulo pedindo pra incluir o vinho na carta, LEIA o rótulo (produtor, nome, região, safra, uva quando aparece) e monte a descrição no PADRÃO dos vinhos — 1ª linha 'uva: <uvas> | <região>, <país>', depois uma LINHA EM BRANCO, e então as características organolépticas (aromas/boca/final) — usando o rótulo + seu conhecimento. NÃO invente: marque com '(confirmar)' o que não tiver certeza. Se faltar o preço ou a seção (Espumante/Branco/Rosé/Tinto), pergunte. Mostre a sugestão; com o ok, adicione na Carta de Vinhos na seção certa e gere a prévia.";
  // Data de HOJE (horário de Brasília, UTC-3) — sem isso o modelo inventa a data
  // e consulta o dia errado (ex.: "hoje" virava 2025 no WhatsApp).
  const hojeBR = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10).split("-").reverse().join("/");
  const system = `Hoje é ${hojeBR} (horário de Brasília). Use SEMPRE esta data como referência de "hoje"/"ontem"/"agora" — nunca invente a data atual.\n\n` + sysBase + "\n\nVocê só sabe o que suas ferramentas retornam — nunca invente dados; se não achar, diga que não encontrou. Responda em português, direto, com valores em R$ e datas em dd/mm/aaaa." + regras + notaAbertura + notaCardapio + notaRestaurar + notaVinhoFoto + notaLobozo + notaCanal;

  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [];
  for (const h of (opts.historico || []).slice(-10)) {
    // Pula mensagens VAZIAS — o Claude rejeita conteúdo vazio (HTTP 400).
    if (h && (h.role === "user" || h.role === "assistant") && typeof h.texto === "string" && h.texto.trim()) messages.push({ role: h.role, content: h.texto.trim() });
  }
  if (temAnexo) {
    const bloco = anexoMime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: anexoB64 } }
      : { type: "image", source: { type: "base64", media_type: anexoMime, data: anexoB64 } };
    messages.push({ role: "user", content: [bloco, { type: "text", text: mensagem || "Segue um arquivo. Leia com atenção e me ajude com base nele." }] });
  } else {
    messages.push({ role: "user", content: mensagem });
  }

  const toolCalls: { tool: string; resumo: string }[] = [];
  let tocouCardapio = false;
  let pdfUrl: string | null = null;
  const pdfs: { url: string; nome: string }[] = [];   // TODOS os PDFs gerados no turno
  let previaUrl: string | null = null;
  for (let loop = 0; loop < MAX_LOOPS; loop++) {
    const payload = { model: (agente.model as string) || MODEL_PADRAO, max_tokens: 2000, system, messages, tools: anthropicTools };
    const resp = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const raw = await resp.text();
    if (!resp.ok) throw new Error(`Claude HTTP ${resp.status}. ${raw.slice(0, 300)}`);
    const j = JSON.parse(raw) as { stop_reason?: string; content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }> };
    const blocks = j.content || [];

    if (j.stop_reason !== "tool_use") {
      const texto = blocks.filter(b => b.type === "text").map(b => b.text || "").join("").trim();
      const out: AgenteResultado = { resposta: texto || "(sem resposta)", toolCalls };
      if (tocouCardapio) out.estadoCardapio = await lerCardapioEstado();
      if (pdfUrl) out.pdfUrl = pdfUrl;
      if (pdfs.length) out.pdfUrls = pdfs;
      if (previaUrl) out.previaUrl = previaUrl;
      return out;
    }

    messages.push({ role: "assistant", content: blocks });
    const results: Array<{ type: "tool_result"; tool_use_id: string; content: string }> = [];
    for (const b of blocks) {
      if (b.type !== "tool_use" || !b.name || !b.id) continue;
      const input = (b.input || {}) as Doc;
      const skill = SKILLS[b.name];
      if (b.name === "ler_cardapio" || b.name === "aplicar_cardapio") tocouCardapio = true;
      const { resumo, conteudo } = skill
        ? await skill.exec(input, { pessoaId: opts.pessoaId, pessoaNome: opts.pessoaNome, restaurantId: agenteRid, onProgress: opts.onProgress })
        : await execTool(b.name, input as { restaurantId?: string; periodo?: string; busca?: string }, escopo);
      toolCalls.push({ tool: b.name, resumo });
      if (b.name === "gerar_pdf" || b.name === "gerar_pdf_site" || b.name === "gerar_pdf_lobozo") { try { const p = JSON.parse(conteudo) as { pdfUrl?: string; cardapio?: string }; if (p.pdfUrl) { pdfUrl = p.pdfUrl; const NOMES: Record<string, string> = { dobravel: "Comidas e Bebidas", vinhos: "Carta de Vinhos", especiais: "Especiais do Dia", vendinha: "Especiais de Almoço", especiais_almoco: "Especiais de Almoço", comidas: "Comidas", bebidas: "Bebidas", completo: "Cardápio" }; const nome = NOMES[String(p.cardapio || "").toLowerCase()] || "Cardápio"; if (!pdfs.some(x => x.url === p.pdfUrl)) pdfs.push({ url: p.pdfUrl, nome }); } } catch { /* ignore */ } }
      if (b.name === "gerar_previa" || b.name === "gerar_previa_site") { try { const p = JSON.parse(conteudo) as { previaUrl?: string }; if (p.previaUrl) previaUrl = p.previaUrl; } catch { /* ignore */ } }
      results.push({ type: "tool_result", tool_use_id: b.id, content: conteudo });
      try {
        const logId = `alog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await firestoreCriar("agenteLogs", logId, {
          id: logId, agenteId, pessoaId: opts.pessoaId, pessoaNome: opts.pessoaNome,
          tool: b.name, tipo: skill ? skill.tipo : "read", args: input, resumo, canal, criadoEm: new Date().toISOString(),
        });
      } catch { /* log é best-effort */ }
    }
    messages.push({ role: "user", content: results });
  }
  return { resposta: "Precisei de muitas consultas e parei por segurança. Pode refazer a pergunta de forma mais específica?", toolCalls };
}

function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
