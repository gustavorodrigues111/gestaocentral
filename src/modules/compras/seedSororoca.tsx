// ════════════════════════════════════════════════════════════════════════════
//  SEED PROVISÓRIO — Importa o catálogo de insumos do Sororoca a partir dos dois
//  formulários JotForm (Bar/Vinhos + Salão/Limpeza) que a equipe usa hoje.
//
//  COMO REMOVER (depois de rodar 1x e conferir):
//    1. apague este arquivo (src/modules/compras/seedSororoca.tsx)
//    2. remova o import e o <SeedSororocaButton .../> em ComprasPage.tsx
//  Não deixa resíduo: os fornecedores/insumos criados são dados normais do app.
//
//  É IDEMPOTENTE: IDs determinísticos + pula o que já existe. Clicar 2x não duplica.
//  NÃO define estoque mínimo (os formulários não têm) — definir depois em Produtos.
//  A contagem multi-local em si é build seguinte; aqui só marcamos `locais`.
// ════════════════════════════════════════════════════════════════════════════
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { collection, getDocs, query, where, writeBatch, doc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { Insumo, Fornecedor, UnidadeMedida } from "../../core/types";

// ── Catálogo bruto (fiel aos formulários) ────────────────────────────────────
// Cada grupo = 1 fornecedor (como a equipe pede hoje) + a equipe que conta + os
// locais de contagem. Os nomes vêm literais; a unidade/fator saem do parse.
type Grupo = { fornecedor: string; area: string; locais: string[]; itens: string[] };

export const SEED_SOROROCA: Grupo[] = [
  // ─────────── FORM 1 · VINHOS (Equipe Salão) · Adega + Estoque ───────────
  { fornecedor: "JfcTradbras Sakê", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Sake Hakushika Josen Kuromatsu Suave 720ml", "Sake Hakushika Namachozo 300ml" ] },
  { fornecedor: "Mega Sakê", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Sake Niida Shizenshu Kan Atsurae Kimoto Junmai" ] },
  { fornecedor: "Vinhos Berkeman", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Matias Riccitelli, Kung Fu Pet Nat" ] },
  { fornecedor: "Vinhos Diasa", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Viña Alta, Esencial Naranjo" ] },
  { fornecedor: "Vinhos Grapy", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Castelo D'Alba Branco, Rui Roboredo Madeira", "Les Gallinetes Tinto, Joseph Foraster", "Brisat del Coster" ] },
  { fornecedor: "Vinhos Tanyno", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Calcarius Chablis" ] },
  { fornecedor: "Vinhos VM", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Arniston Bay", "Henri Kieffer & Fils, Riesling", "Naudin Doudet Chardonnay", "Rocamadre Criolla Blanca", "Krontiras Cosmic Laranja" ] },
  { fornecedor: "Vinhos World Wine", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Gerard Berthrand, Papilou" ] },
  { fornecedor: "Vinhos Maximo Boschi", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "Vezzi Brut" ] },
  { fornecedor: "Vinhos Zahil", area: "Salão", locais: ["Adega", "Estoque"], itens: [
    "La Guita Manzanilla", "Rutini Cepa Tradicional Semillon", "Quinta de Azevedo, Loureiro e Alvarinho",
    "Abbotts e Delaunay, Grenach Blanc", "The Stump Jump Riesling", "Domaine la Haute Fevrie",
    "Quinta de Azevedo, Escolha Loureiro", "Lagar de Cervera, Albariño", "Garage Wine Co., Old Wine Pale Rose",
    "Garage Wine Co., Pais 215 BC", "Carpene Malvilti Proseco Treviso DOC" ] },

  // ─────────── FORM 1 · INSUMOS DO BAR (Equipe Bar) · Bar + Estoque ───────────
  { fornecedor: "Agro Bonfim", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Amora - BANDEJA", "Caju - BANDEJA", "Jabuticaba - KG", "Kiwi - UND", "Laranja Bahia - KG",
    "Limão Cravo - KG", "Limão Siciliano - KG", "Limão Tahiti - KG", "Manga - UND", "Maracujá - KG",
    "Melão - UND", "Seriguela", "Tangerina" ] },
  { fornecedor: "APTK", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Vermouth Circollo - CAIXA COM 6 UND" ] },
  { fornecedor: "Eden Coco", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Água de coco - CX com 15 UND" ] },
  { fornecedor: "FG7 Bebidas", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Aperol - UND", "Bitter Angostura - UND", "Campari - UND", "Cinzano Rosso - UND",
    "Licor 43 Diego Zamora 750ml - UND", "Licor Cointreau 700ml - UND", "Licor Frangelico 750ml - UND",
    "Licor de Café Tia Maria 750ml - UND", "Noilly Prat - UND", "Rum Havana 3 750ml - UND",
    "Rum Havana 7 750ml - UND", "Salton Brut - UND", "Suco de Tomate Raiola 1L - UND",
    "Tequila El Jimador branca 750ml - UND", "Vodka absolut 1L - UND", "Vodka Smirnoff 998ml - UND",
    "Whisky Dewar's - UND", "Whisky Glenlivet - UND", "Whisky Jack Daniel`s 1L - UND", "Whisky Jim Beam - UND",
    "Whisky Maker's Mark - UND", "Whisky Old Parr - UND" ] },
  { fornecedor: "Heineken", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Agua com gas Mamba - UND", "Agua sem gas Mamba / Sao Lourenco - UND", "Agua tonica Vys - UND",
    "Agua tonica Vys zero - UND", "Baer mate - UND", "Heineken Long Neck - UND", "Heineken Zero Long Neck - UND",
    "Heineken Ultra Long Neck - UND", "Lagunitas IPA - UND", "Praya Classica - UND", "Praya Lager sem Gluten - UND" ] },
  { fornecedor: "Singlefin", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Bergamoncello - UND", "Singlefin Gin - UND", "Gin Ocean - UND", "Gin - Refil - UND" ] },
  { fornecedor: "Bebidas Lobozó", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Cachaça Lobozó Branca - UND", "Cachaça Lobozó Envelhecida - UND" ] },
  { fornecedor: "Princesa Isabel", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Cachaça Jiquitaia branca - UND" ] },
  { fornecedor: "Remanso do Peixe", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Cachaça de Jambu Remanso" ] },
  { fornecedor: "Tocaya", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Café em grãos - KG" ] },
  { fornecedor: "Icy Code", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Gelo translúcido - PACOTE" ] },
  { fornecedor: "Especiais", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Azeitona Asaro - UND", "Flor de sal Cimsal", "Óleo de coco - UND", "Pimenta Caiena BR Spices - UND", "Tucupi preto - UND" ] },
  { fornecedor: "Matury", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Cajuina organica - 1L", "Cajuina organica - 310ml" ] },
  { fornecedor: "Bicudo", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Seriguela - KG", "Graviola - KG", "Cupuaçu - KG", "Cambuci - KG" ] },
  { fornecedor: "Combu", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Polpa de cupuaçu integral para sobremesa - KG", "Polpa de Bacuri - KG" ] },
  { fornecedor: "Gelo Top", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Gelo 5 KG - PACOTE" ] },
  { fornecedor: "Alibec", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Amendoim torrado sem sal e sem Pele - UND" ] },
  { fornecedor: "Terra da Serra", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Molho inglês 5L - GL" ] },
  { fornecedor: "Mega G", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Biscoito champagne - PCT", "Cacau em pó - KG", "Creme de leite - 200g", "Gelatina em pó - SACHE",
    "Leite - LT", "Leite condensado - LATA", "Mate Tostado - UND", "Pó de café funcionario - KG", "Tabasco - UND" ] },
  { fornecedor: "Sobremesas", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Pave de Cupuaçu - UND" ] },
  { fornecedor: "Utensílios", area: "Bar", locais: ["Bar", "Estoque"], itens: [
    "Medidor de Vinho - UND", "Palito para drink em inox", "Tampa garrafa de suco aluminio long neck 27mm dourada - 100 UND" ] },

  // ─────────── FORM 2 · LIMPEZA (Equipe Limpeza) · Estoque ───────────
  { fornecedor: "DISTUDO", area: "Limpeza", locais: ["Estoque"], itens: [
    "Álcool 70 Líquido - LITRO", "Álcool gel para as mãos - GALÃO 5 LT", "Avental PVC branco - UND",
    "Bobina picotada 20X28", "Bobina picotada 30X38", "Bobina picotada 40X48", "Cloro - GALÃO 5 LT",
    "Desincrustante - GALÃO 5 LT", "Desinfetante Eucalipto - GALÃO 5 LT", "Detergente Limpol - GALÃO 5 LT",
    "Espanador - UND", "Esponja Dupla Face Scoth Brite - PCT", "Fibraço Scoth Brite - PCT",
    "Filtro de café 103 Melita - UND", "Fosforo paraná - UND", "Luva de limpeza amarela G",
    "Luva de vinil Talge M", "Luva de vinil Talge G", "Luva termica - UND", "Máscara descartável - PCT",
    "Papel aluminio - UND", "Pano de Chao azul - UND", "Papel higiênico Neve Folha Tripla - UND",
    "Papel interfolhado Elite Folha dupla - FARDO", "Papel interfolhado premium Toppape - FARDO",
    "Papel manteiga - UND", "Perfex Descartável Azul - ROLO", "Perfex Descartavel Branco - ROLO",
    "Perfex Descartável Verde - ROLO", "Plástico filme 30cm - UND", "Plástico filme 40cm - UND",
    "Plástico filme 60cm - UND", "Refil Mop Twister - UND", "Removedor - UND", "Sabonete antiseptico - GALÃO 5 LT",
    "Sabonete liquido erva doce - GALÃO 5 LT", "Saco de banheiro - PCT", "Saco leitoso 40 LT - PCT",
    "Saco preto super reforçado 100 LT - PCT", "Saco preto super reforçado 200 LT - PCT",
    "Saco preto super reforçado 400 LT - PCT", "Saco transparente 60 LT - PCT", "Sanitizante - UND",
    "Soda Cáustica - UND", "Touca descartavel G Dejamaro - PCT", "Pá cabo longo - UND",
    "Rodo borracha dupla - UND", "Rodo Limpa Vidro - UND", "Vassoura nylon - UND", "Vassoura piaçava - UND", "Detergente" ] },
  { fornecedor: "Soluções Máquinas", area: "Limpeza", locais: ["Estoque"], itens: [
    "Detergente lava louça grande", "Secante lava louça grande", "Detergente lava louça pequena", "Secante lava louça pequena" ] },

  // ─────────── FORM 2 · SALÃO / ESCRITÓRIO (Equipe Salão) · Estoque ───────────
  { fornecedor: "DISTUDO Salão", area: "Salão", locais: ["Estoque"], itens: [
    "Açúcar Refinado Premium União sachê - CAIXA", "Adoçante sachê Sucralose LINEA - CAIXA",
    "Canudo biodegradavel embalado - PCT", "Copo descartável com tampa 300 ml papel - PCT",
    "Guardanapo folha dupla 40X40 SNOB - CX 25UN", "Guardanapo 19,5X18 - CX 80UN",
    "Mexedor bambu 11 cm - PCT 50un", "Mop Twister - UND", "Palito de dente - PCT" ] },
  { fornecedor: "Papelaria", area: "Salão", locais: ["Estoque"], itens: [
    "Bloco de notas - UND", "Bobina para PDV - CAIXA", "Caneta BIC Azul - UND", "Caneta para Retroprojetor - UND",
    "Clipes dourados - CAIXA", "Elástico - PCT", "Fita Adesiva larga - UND", "Grampo - UND", "Vela aniversário - PCT" ] },
  { fornecedor: "Mercado Livre", area: "Salão", locais: ["Estoque"], itens: [
    "Bandeja Aluminio Wyda tampa pet 500ml D5 - 50 UND", "Bandeja Aluminio Wyda tampa pet 750ml D7 - 50 UND",
    "Bandeja Aluminio Wyda tampa pet 1500ml D8 - 50 UND", "Etiqueta adesiva mini rotuladora",
    "Fone de ouvido radio comunicador Baofeng 777s Uv5r - 10 UND", "Palito para caipirinha golf 15cm - PCT 50un",
    "Palito para caipirinha golf 18cm - PCT 50un", "Sacola kraft vinhos - 100 UND" ] },
  { fornecedor: "Janine Embalagens", area: "Salão", locais: ["Estoque"], itens: [
    "Sacola papel kraft n8 - 100 UND" ] },
  { fornecedor: "Longaway", area: "Salão", locais: ["Estoque"], itens: [
    "HASHI CACAU 24CM - CAIXA 3000UN" ] },
  { fornecedor: "Primeiros Socorros", area: "Salão", locais: ["Estoque"], itens: [
    "Band-Aid", "Gaze esterilizada", "Ataduras de crepe", "Esparadrapo", "Soro fisiológico 0,9%", "Solução antisséptica" ] },
  { fornecedor: "Copos", area: "Salão", locais: ["Estoque"], itens: [
    "Americano longo 450ml - UND", "Americano rocks 300ml - UND", "Americano Pequeno 190ml - UND",
    "Americano Dose 90ml - UND", "Caipirinha - UND", "Copo pavê - UND", "Dry Martini - UND", "Taça Minduim - UND",
    "Copo Longo coqueiro - UND", "Copo Longo coqueiro verde - UND", "Copo Longo olho de cão - UND", "Copo Barriquinha - UND" ] },
];

// ── Parser: separa nome × unidade × fator do texto do item ───────────────────
export function parseItem(raw: string): { nome: string; unidade: UnidadeMedida; unidadeOutroLabel?: string; fatorCompra?: number } {
  let s = raw.replace(/\s+/g, " ").trim();
  s = s.replace(/\s*\((?:pedido|contagem)\)\s*/gi, " ").trim();   // tira anotações do form

  // separa o "rótulo" após o último " - " / "- "
  const idx = Math.max(s.lastIndexOf(" - "), s.lastIndexOf("- "));
  const nome = idx >= 0 ? s.slice(0, idx).trim() : s;
  const cauda = (idx >= 0 ? s.slice(idx) : "").toLowerCase();
  const escopo = cauda || s.toLowerCase();

  // fator de compra (pacote): "com 6", "cx 15", "50 und", "25un", "3000un", "100 und"
  let fatorCompra: number | undefined;
  const mCom = escopo.match(/com\s*(\d{1,4})/);
  const mUn = escopo.match(/(\d{2,5})\s*un(?:d|idades?)?\b/);
  if (mCom) fatorCompra = parseInt(mCom[1], 10);
  else if (mUn) fatorCompra = parseInt(mUn[1], 10);
  if (fatorCompra !== undefined && (fatorCompra <= 1 || Number.isNaN(fatorCompra))) fatorCompra = undefined;

  // unidade — do rótulo (cauda) de preferência
  let unidade: UnidadeMedida = "un";
  let unidadeOutroLabel: string | undefined;
  if (/\bfardo\b/.test(escopo)) unidade = "fardo";
  else if (/gal[aã]o|\bgl\b/.test(escopo)) { unidade = "outro"; unidadeOutroLabel = /5\s*lt|5\s*l\b/.test(escopo) ? "galão 5L" : "galão"; }
  else if (/\bcaixa\b|\bcx\b/.test(escopo)) unidade = "cx";
  else if (/\bpct\b|pacote/.test(escopo)) unidade = "pct";
  else if (/\brolo\b/.test(escopo)) { unidade = "outro"; unidadeOutroLabel = "rolo"; }
  else if (/bandeja/.test(escopo)) { unidade = "outro"; unidadeOutroLabel = "bandeja"; }
  else if (/\blata\b/.test(escopo)) unidade = "lata";
  else if (/\bkg\b/.test(escopo)) unidade = "kg";
  else if (/\blitro\b|^- ?1l\b|\b1l\b|\blt\b/.test(escopo)) unidade = "L";
  else unidade = "un";

  return { nome, unidade, ...(unidadeOutroLabel ? { unidadeOutroLabel } : {}), ...(fatorCompra ? { fatorCompra } : {}) };
}

// ── Monta o seed (determinístico) ─────────────────────────────────────────────
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36);

type SeedPlan = {
  fornecedores: Array<Pick<Fornecedor, "id" | "nome">>;
  insumos: Array<Pick<Insumo, "id" | "nome" | "unidade" | "unidadeOutroLabel" | "fatorCompra" | "categoria" | "area" | "locais" | "fornecedorPreferredId"> & { fornNome: string }>;
};

export function montarSeedSororoca(rid: string): SeedPlan {
  const fornecedores: SeedPlan["fornecedores"] = [];
  const insumos: SeedPlan["insumos"] = [];
  const fornVistos = new Set<string>();
  for (const g of SEED_SOROROCA) {
    const fid = `sorf_${slug(g.fornecedor)}`;
    if (!fornVistos.has(fid)) { fornVistos.add(fid); fornecedores.push({ id: fid, nome: g.fornecedor }); }
    for (const raw of g.itens) {
      const p = parseItem(raw);
      const iid = `sori_${slug(g.fornecedor)}_${slug(p.nome)}`.slice(0, 64);
      insumos.push({
        id: iid, nome: p.nome, unidade: p.unidade, unidadeOutroLabel: p.unidadeOutroLabel,
        fatorCompra: p.fatorCompra, categoria: g.fornecedor, area: g.area, locais: g.locais,
        fornecedorPreferredId: fid, fornNome: g.fornecedor,
      });
    }
  }
  void rid;
  return { fornecedores, insumos };
}

// ── Executa (idempotente, em lotes) ──────────────────────────────────────────
async function rodarSeedSororoca(rid: string, criadoPor: string): Promise<{ fornCriados: number; fornExist: number; insCriados: number; insExist: number }> {
  const plan = montarSeedSororoca(rid);
  const now = new Date().toISOString();

  // IDs já existentes (pra pular)
  const [fSnap, iSnap] = await Promise.all([
    getDocs(query(collection(db, "fornecedores"), where("restaurantId", "==", rid))),
    getDocs(query(collection(db, "insumos"), where("restaurantId", "==", rid))),
  ]);
  const fExist = new Set(fSnap.docs.map(d => d.id));
  const iExist = new Set(iSnap.docs.map(d => d.id));

  const ops: Array<{ col: "fornecedores" | "insumos"; id: string; data: Record<string, unknown> }> = [];
  let fornCriados = 0, fornExist = 0, insCriados = 0, insExist = 0;

  for (const f of plan.fornecedores) {
    if (fExist.has(f.id)) { fornExist++; continue; }
    fornCriados++;
    ops.push({ col: "fornecedores", id: f.id, data: { restaurantId: rid, nome: f.nome, ativo: true, criadoEm: now, criadoPor } });
  }
  for (const it of plan.insumos) {
    if (iExist.has(it.id)) { insExist++; continue; }
    insCriados++;
    ops.push({ col: "insumos", id: it.id, data: {
      restaurantId: rid, nome: it.nome, categoria: it.categoria, area: it.area, locais: it.locais,
      unidade: it.unidade, unidadeOutroLabel: it.unidadeOutroLabel, fatorCompra: it.fatorCompra,
      fornecedores: [{ nome: it.fornNome, fornecedorId: it.fornecedorPreferredId, primario: true }],
      fornecedorPreferredId: it.fornecedorPreferredId, ativo: true,
      criadoEm: now, criadoPor, atualizadoEm: now,
    } });
  }

  // grava em lotes de 400
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) batch.set(doc(db, op.col, op.id), sanitizeForFirestore(op.data));
    await batch.commit();
  }
  return { fornCriados, fornExist, insCriados, insExist };
}

// ── Botão provisório ─────────────────────────────────────────────────────────
export function SeedSororocaButton({ rid, restaurantNome, criadoPor }: { rid: string; restaurantNome: string; criadoPor: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const plan = montarSeedSororoca(rid);

  async function go() {
    const ok = window.confirm(
      `Importar o catálogo do SOROROCA no restaurante ATUAL "${restaurantNome}"?\n\n` +
      `• ${plan.fornecedores.length} fornecedores\n• ${plan.insumos.length} itens\n\n` +
      `Itens que já existem são pulados (pode rodar de novo sem duplicar).`
    );
    if (!ok) return;
    setBusy(true); setMsg("");
    try {
      const r = await rodarSeedSororoca(rid, criadoPor);
      setMsg(`✓ Criados ${r.fornCriados} fornecedores e ${r.insCriados} itens. Já existiam: ${r.fornExist} fornecedores, ${r.insExist} itens.`);
    } catch (e) {
      setMsg("Erro: " + (e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  }

  return (
    <div className="mb-4 rounded-xl border border-dashed border-amber-400 bg-amber-50 dark:bg-amber-900/15 p-3">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-amber-800 dark:text-amber-300">Importar catálogo Sororoca (provisório)</div>
          <div className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-0.5">
            Cria {plan.fornecedores.length} fornecedores e {plan.insumos.length} itens a partir dos formulários. Idempotente. Remover depois de rodar.
          </div>
        </div>
        <button type="button" onClick={go} disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold px-3.5 py-2 disabled:opacity-60">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          {busy ? "Importando…" : "Importar agora"}
        </button>
      </div>
      {msg && <div className="mt-2 text-xs font-medium text-amber-900 dark:text-amber-200">{msg}</div>}
    </div>
  );
}
