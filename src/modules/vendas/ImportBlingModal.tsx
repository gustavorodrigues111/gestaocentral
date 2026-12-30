// Importador TEMPORÁRIO das vendas de 2026 do Bling (conta Quibebe Cozinha) pro
// módulo emissor de vendas. Só-master. Fluxo: 1) escolher o JSON exportado;
// 2) simulação (nada grava); 3) confirmar → grava idempotente (ids
// determinísticos, rodar 2x não duplica); 4) desfazer carga inteira.
//
// Registros importados: status "aberta" (nunca como recebido), importado:true e
// origem:"bling" — gatilhos/cobrança/rotinas IGNORAM esses registros. Não emite
// NF, não mexe em estoque/caixa, não dispara WhatsApp. Remover este botão/arquivo
// depois da validação.
import { useMemo, useState } from "react";
import { collection, deleteDoc, doc, getDocs, query, where, writeBatch } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { Modal } from "../../core/ui/Modal";
import { Button } from "../../core/ui/Button";
import { fmtMoeda } from "./helpers";
import type { Venda, VendaCliente, VendaItem, VendaProduto } from "../../core/types";

// ── Mapa das empresas vendedoras (CNPJ só-dígitos → restaurantId), conferido
//    na coleção `restaurants`. Clientes cujo CNPJ está aqui = internos. ──
const RID_BY_CNPJ: Record<string, string> = {
  "52349568000116": "ucPUFirPOjBZTU8jYbkf", // Sororoca
  "23972933000146": "LmuGoQBU5bhQvoKwzcA2", // Quibebe
  "40007039000155": "SEmad7GK0ZI298S1CFzb", // Lobozó
};
const RID_BY_NOME: Record<string, string> = {
  "Sororoca": "ucPUFirPOjBZTU8jYbkf",
  "Quibebe": "LmuGoQBU5bhQvoKwzcA2",
  "Lobozó": "SEmad7GK0ZI298S1CFzb",
};
const ORIGEM = "bling";

type BlingItem = { linha: number; produto: string; sku?: string | null; unidade?: string | null; quantidade: number; valorUnitario: number; valorTotal: number };
type BlingPedido = {
  id: string; numeroPedido: number; data: string; situacao?: string;
  empresaVendedora: { nome: string; cnpj: string };
  recebimento?: { status?: string; vencimento?: string | null };
  cliente: { nome: string; nomeNoBling?: string; cnpj: string };
  formaPagamento?: string | null; total: number; itens: BlingItem[];
};
type BlingProduto = { cliente: string; empresaVendedora: string; produto: string; sku?: string | null; unidade?: string | null; precos: number[] };
type BlingData = {
  conferencia?: { pedidos: number; itens: number; total: number };
  produtos: BlingProduto[]; pedidos: BlingPedido[];
};

const soDig = (s?: string | null) => String(s || "").replace(/\D/g, "");
const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
const round2 = (n: number) => Math.round((n || 0) * 100) / 100;

function produtoId(ridVend: string, nome: string, unidade?: string | null) {
  return `vendaprod_bling_${ridVend}_${slug(nome)}_${slug(unidade || "un")}`;
}
function clienteId(cnpjCliente: string, nome: string) {
  return `vendacli_bling_${cnpjCliente || slug(nome)}`;
}

type Plano = {
  erro?: string;
  conf: { pedidos: number; itens: number; total: number };
  clientes: VendaCliente[];
  produtos: VendaProduto[];
  vendas: Venda[];
  porEmpresa: { nome: string; rid: string; pedidos: number; total: number }[];
  semLigacao: { venda: string; descricao: string; unidade?: string | null }[];
  aConferir: { numero: string; cliente: string; motivo: string; valor: number; vencimento?: string | null }[];
};

function montarPlano(data: BlingData, meId?: string, meNome?: string): Plano {
  const base: Plano = { conf: { pedidos: 0, itens: 0, total: 0 }, clientes: [], produtos: [], vendas: [], porEmpresa: [], semLigacao: [], aConferir: [] };
  if (!data?.pedidos?.length) return { ...base, erro: "Arquivo sem pedidos." };

  // Produtos (catálogo) por empresa vendedora.
  const prodMap = new Map<string, VendaProduto>();
  for (const p of data.produtos || []) {
    const rid = RID_BY_NOME[p.empresaVendedora];
    if (!rid) continue;
    const id = produtoId(rid, p.produto, p.unidade);
    if (!prodMap.has(id)) {
      prodMap.set(id, sanitizeForFirestore({
        id, restaurantId: rid, nome: p.produto, unidade: p.unidade || null,
        precoPadrao: p.precos?.[0] ?? null, ativo: true,
        skuOrigem: p.sku || null, importado: true, origem: ORIGEM,
      }) as VendaProduto);
    }
  }

  // Clientes (por CNPJ). Interno se o CNPJ é de uma empresa do grupo.
  const cliMap = new Map<string, VendaCliente>();
  for (const ped of data.pedidos) {
    const cnpjCli = soDig(ped.cliente.cnpj);
    const ridVend = RID_BY_CNPJ[soDig(ped.empresaVendedora.cnpj)];
    if (!ridVend) return { ...base, erro: `Empresa vendedora sem mapeamento: ${ped.empresaVendedora.nome} (${ped.empresaVendedora.cnpj})` };
    const id = clienteId(cnpjCli, ped.cliente.nome);
    if (!cliMap.has(id)) {
      const ridInterno = RID_BY_CNPJ[cnpjCli]; // se existe, é empresa do grupo → interno
      cliMap.set(id, sanitizeForFirestore({
        id, restaurantId: ridVend, nome: ped.cliente.nome,
        tipo: ridInterno ? "interna" : "externa",
        restauranteVinculadoId: ridInterno || null,
        whatsapp: null, contato: null, cnpj: cnpjCli || null,
        ativo: true, importado: true, origem: ORIGEM,
      }) as VendaCliente);
    }
  }

  // Vendas.
  const vendas: Venda[] = [];
  const semLigacao: Plano["semLigacao"] = [];
  const aConferir: Plano["aConferir"] = [];
  const porEmp = new Map<string, { nome: string; rid: string; pedidos: number; total: number }>();
  for (const ped of data.pedidos) {
    const ridVend = RID_BY_CNPJ[soDig(ped.empresaVendedora.cnpj)];
    const cnpjCli = soDig(ped.cliente.cnpj);
    const cli = cliMap.get(clienteId(cnpjCli, ped.cliente.nome))!;
    const numero = `Bling ${ped.numeroPedido}`;
    const itens: VendaItem[] = (ped.itens || []).map((it) => {
      const pid = produtoId(ridVend, it.produto, it.unidade);
      if (!prodMap.has(pid)) semLigacao.push({ venda: numero, descricao: it.produto, unidade: it.unidade });
      return { produtoId: prodMap.has(pid) ? pid : null, descricao: it.produto, qtd: it.quantidade, precoUnit: it.valorUnitario, total: round2(it.valorTotal) };
    });
    const valorTotal = round2(ped.total);
    const venda = sanitizeForFirestore({
      id: `venda_bling_${ped.numeroPedido}`,
      restaurantId: ridVend,
      numero,
      data: ped.data,
      clienteId: cli.id, clienteNomeSnapshot: cli.nome, clienteTipo: cli.tipo,
      clienteWhatsappSnapshot: null,
      clienteRestauranteVinculadoId: cli.restauranteVinculadoId || null,
      itens, valorTotal,
      status: "aberta", pagamentos: [], valorPago: 0, saldo: valorTotal, cobrancaId: null,
      observacoes: ped.formaPagamento ? `Importado do Bling · forma: ${ped.formaPagamento}` : "Importado do Bling",
      criadoEm: new Date().toISOString(), criadoPor: meId, criadoPorNome: meNome || "Importação Bling", quitadoEm: null,
      importado: true, origem: ORIGEM, numeroExternoOrigem: String(ped.numeroPedido),
      vencimento: ped.recebimento?.vencimento || null,
      recebimentoOrigem: ped.recebimento?.status || null,
      situacaoOrigem: ped.situacao || null,
    }) as Venda;
    vendas.push(venda);

    const e = porEmp.get(ridVend) || { nome: ped.empresaVendedora.nome, rid: ridVend, pedidos: 0, total: 0 };
    e.pedidos++; e.total = round2(e.total + valorTotal); porEmp.set(ridVend, e);

    const vencido = ped.recebimento?.status === "atrasado_no_bling";
    const naoFin = ped.situacao === "em_aberto" || ped.situacao === "aguardando_pagamento";
    if (vencido || naoFin) {
      aConferir.push({ numero, cliente: cli.nome, valor: valorTotal, vencimento: ped.recebimento?.vencimento || null,
        motivo: vencido ? "vencido no Bling" : (ped.situacao === "aguardando_pagamento" ? "aguardando pagamento" : "em aberto") });
    }
  }

  return {
    conf: { pedidos: vendas.length, itens: vendas.reduce((s, v) => s + v.itens.length, 0), total: round2(vendas.reduce((s, v) => s + v.valorTotal, 0)) },
    clientes: [...cliMap.values()], produtos: [...prodMap.values()], vendas,
    porEmpresa: [...porEmp.values()].sort((a, b) => b.total - a.total),
    semLigacao, aConferir,
  };
}

export function ImportBlingModal({ meId, meNome, onClose }: { meId?: string; meNome?: string; onClose: () => void }) {
  const [data, setData] = useState<BlingData | null>(null);
  const [fileErr, setFileErr] = useState("");
  const [gravando, setGravando] = useState(false);
  const [progresso, setProgresso] = useState("");
  const [resultado, setResultado] = useState<string | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);

  const plano = useMemo(() => (data ? montarPlano(data, meId, meNome) : null), [data, meId, meNome]);

  function onFile(f: File) {
    setFileErr(""); setResultado(null);
    const r = new FileReader();
    r.onload = () => {
      try {
        const j = JSON.parse(String(r.result)) as BlingData;
        if (!j.pedidos || !Array.isArray(j.pedidos)) { setFileErr("JSON inválido: faltou 'pedidos'."); return; }
        setData(j);
      } catch (e) { setFileErr("Não consegui ler o JSON: " + (e instanceof Error ? e.message : String(e))); }
    };
    r.onerror = () => setFileErr("Erro ao ler o arquivo.");
    r.readAsText(f);
  }

  async function gravar() {
    if (!plano || plano.erro) return;
    setGravando(true); setResultado(null);
    try {
      const todos = [
        ...plano.clientes.map((c) => ({ col: "vendasClientes", id: c.id, obj: c as Record<string, unknown> })),
        ...plano.produtos.map((p) => ({ col: "vendasProdutos", id: p.id, obj: p as Record<string, unknown> })),
        ...plano.vendas.map((v) => ({ col: "vendas", id: v.id, obj: v as Record<string, unknown> })),
      ];
      // writeBatch (máx 500/batch). Ids determinísticos → setDoc idempotente.
      for (let i = 0; i < todos.length; i += 450) {
        const chunk = todos.slice(i, i + 450);
        const batch = writeBatch(db);
        for (const t of chunk) batch.set(doc(db, t.col, t.id), t.obj);
        setProgresso(`Gravando ${Math.min(i + chunk.length, todos.length)}/${todos.length}…`);
        await batch.commit();
      }
      // Log da carga (best-effort: nunca derruba a importação se a regra barrar).
      try {
        await writeBatch(db).set(doc(db, "vendasImportLog", "bling-2026"), sanitizeForFirestore({
          origem: ORIGEM, importadoPor: meId || null, importadoPorNome: meNome || null,
          importadoEm: new Date().toISOString(),
          nClientes: plano.clientes.length, nProdutos: plano.produtos.length, nVendas: plano.vendas.length,
          total: plano.conf.total,
        })).commit();
      } catch { /* log é opcional */ }
      setResultado(`✅ Importado: ${plano.clientes.length} clientes, ${plano.produtos.length} produtos e ${plano.vendas.length} vendas (${fmtMoeda(plano.conf.total)}).`);
    } catch (e) {
      setResultado("❌ Erro ao gravar: " + (e instanceof Error ? e.message : String(e)));
    } finally { setGravando(false); setProgresso(""); }
  }

  async function desfazer() {
    if (!confirm("Desfazer a importação do Bling? Apaga TODOS os registros com origem 'bling' (vendas, clientes e produtos importados). As vendas novas (não importadas) não são tocadas.")) return;
    setDesfazendo(true); setResultado(null);
    try {
      let n = 0;
      for (const col of ["vendas", "vendasClientes", "vendasProdutos"]) {
        const snap = await getDocs(query(collection(db, col), where("origem", "==", ORIGEM)));
        for (const d of snap.docs) { await deleteDoc(d.ref); n++; setProgresso(`Apagando ${n}…`); }
      }
      await deleteDoc(doc(db, "vendasImportLog", "bling-2026")).catch(() => {});
      setResultado(`🗑️ Importação desfeita: ${n} registros apagados.`);
      setData(null);
    } catch (e) {
      setResultado("❌ Erro ao desfazer: " + (e instanceof Error ? e.message : String(e)));
    } finally { setDesfazendo(false); setProgresso(""); }
  }

  const confOk = plano && !plano.erro && data?.conferencia
    && plano.conf.pedidos === data.conferencia.pedidos
    && plano.conf.itens === data.conferencia.itens
    && Math.abs(plano.conf.total - data.conferencia.total) < 0.01;

  return (
    <Modal title="Importar Bling 2026" onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-4">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Importação única e temporária. Nada é gravado até você clicar em <strong>Confirmar e gravar</strong>.
          Os registros entram como <strong>histórico</strong> (status "aberta", nunca recebido), não emitem NF e não disparam mensagens.
        </p>

        {!data && (
          <div>
            <input type="file" accept="application/json,.json" id="bling-file" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} />
            <label htmlFor="bling-file" className="block rounded-2xl border border-dashed border-indigo-300 dark:border-indigo-700 p-8 text-center text-sm text-indigo-700 dark:text-indigo-300 cursor-pointer hover:bg-indigo-50 dark:hover:bg-indigo-900/20">
              Escolher o arquivo <strong>vendas-bling-2026.json</strong>
            </label>
            {fileErr && <div className="mt-2 text-xs text-red-600">{fileErr}</div>}
          </div>
        )}

        {plano && plano.erro && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-300">{plano.erro}</div>}

        {plano && !plano.erro && (
          <div className="space-y-3">
            {/* Conferência */}
            <div className={`rounded-lg p-3 text-sm ${confOk ? "border border-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-800 dark:text-emerald-200" : "border border-amber-300 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-200"}`}>
              {confOk ? "✓ " : "⚠ "}
              {plano.conf.pedidos} pedidos · {plano.conf.itens} itens · <strong>{fmtMoeda(plano.conf.total)}</strong>
              {data?.conferencia && !confOk && <div className="text-xs mt-1">Esperado no arquivo: {data.conferencia.pedidos} / {data.conferencia.itens} / {fmtMoeda(data.conferencia.total)}</div>}
            </div>

            {/* Por empresa vendedora */}
            <div>
              <div className="text-[11px] uppercase tracking-wider text-gray-400 mb-1">Por empresa vendedora</div>
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
                {plano.porEmpresa.map((e) => (
                  <div key={e.rid} className="flex justify-between px-3 py-2 text-sm">
                    <span className="text-gray-700 dark:text-gray-200">{e.nome} <span className="text-gray-400">· {e.pedidos} pedidos</span></span>
                    <span className="tabular-nums font-medium">{fmtMoeda(e.total)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Clientes + produtos */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
                <div className="text-sm font-semibold mb-1">{plano.clientes.length} clientes</div>
                <ul className="text-xs text-gray-600 dark:text-gray-300 space-y-0.5">
                  {plano.clientes.map((c) => <li key={c.id}>{c.nome} {c.tipo === "interna" && <span className="text-indigo-600 dark:text-indigo-300">(interna)</span>}</li>)}
                </ul>
              </div>
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
                <div className="text-sm font-semibold mb-1">{plano.produtos.length} produtos</div>
                <div className="text-xs text-gray-500">cadastrados em cada empresa vendedora. {plano.semLigacao.length === 0 ? "Todos os itens ligam a um produto." : `${plano.semLigacao.length} item(ns) sem ligação.`}</div>
              </div>
            </div>

            {plano.semLigacao.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-3 text-xs text-amber-800 dark:text-amber-200 max-h-28 overflow-y-auto">
                <strong>Itens sem ligação a produto:</strong>
                {plano.semLigacao.slice(0, 20).map((s, i) => <div key={i}>{s.venda}: {s.descricao} ({s.unidade || "?"})</div>)}
              </div>
            )}

            {/* A conferir */}
            <div>
              <div className="text-[11px] uppercase tracking-wider text-gray-400 mb-1">A conferir ({plano.aConferir.length})</div>
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 max-h-40 overflow-y-auto">
                {plano.aConferir.map((a, i) => (
                  <div key={i} className="flex justify-between px-3 py-1.5 text-xs">
                    <span className="text-gray-700 dark:text-gray-200">{a.numero} · {a.cliente} <span className="text-amber-600 dark:text-amber-400">({a.motivo}{a.vencimento ? `, venc ${a.vencimento.split("-").reverse().join("/")}` : ""})</span></span>
                    <span className="tabular-nums">{fmtMoeda(a.valor)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {progresso && <div className="text-xs text-gray-500">{progresso}</div>}
        {resultado && <div className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40 p-3 text-sm">{resultado}</div>}

        <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-gray-200 dark:border-gray-800">
          <Button variant="ghost" onClick={desfazer} disabled={gravando || desfazendo} className="text-red-600">
            {desfazendo ? "Desfazendo…" : "Desfazer importação"}
          </Button>
          <div className="flex gap-2">
            {data && <Button variant="secondary" onClick={() => { setData(null); setResultado(null); }} disabled={gravando}>Trocar arquivo</Button>}
            <Button variant="secondary" onClick={onClose} disabled={gravando || desfazendo}>Fechar</Button>
            <Button onClick={gravar} disabled={!plano || !!plano.erro || gravando || desfazendo}>
              {gravando ? "Gravando…" : "Confirmar e gravar"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
