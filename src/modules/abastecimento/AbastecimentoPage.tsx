// ════════════════════════════════════════════════════════════════════════════
//  ABASTECIMENTO — módulo unificado (Fase 1): junta Contagens + Compras numa
//  casca só, com 4 superfícies: Contar · Pedir · Acompanhar · Cadastro.
//  Reusa as telas que já existem (não reimplementa). Roda em PARALELO aos
//  módulos antigos (contagens/compras) até validar; depois eles são aposentados.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { Pencil, History, Lock, Radio, Package, ClipboardCheck, ClipboardList, Building2, Boxes, Settings, MapPin, ArrowLeft, Tag } from "lucide-react";
import { useParams } from "react-router-dom";
import { collection, onSnapshot, query, where, doc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { useCanAcao } from "../../core/auth/useCanAcao";
import type { Contagem, ContagemSessao, Fornecedor, Insumo, Pedido, RecebimentoNota } from "../../core/types";
import { PageContainer } from "../../core/ui/PageContainer";
// Contagens
import { LancarContagensTab } from "../contagens/LancarContagensTab";
import { PainelContagensTab } from "../contagens/PainelContagensTab";
import { HistoricoContagensTab } from "../contagens/HistoricoContagensTab";
import { ConferenciaDashboard } from "../contagens/ConferenciaDashboard";
import { InsumosManager } from "../contagens/InsumosManager";
import { LinkContagemBotao } from "../contagens/LinkContagemBotao";
// Compras
import { PedidosTab } from "../compras/PedidosTab";
import { FornecedoresTab } from "../compras/FornecedoresTab";
import { NovoPedidoModal } from "../compras/NovoPedidoModal";
import { EspacosChipsPanel } from "../compras/EspacosChips";
import { VincularGruposPanel } from "../compras/VincularGruposPanel";
import { ImportarIdealButton, ExportarProdutosButton, ExportarIdealButton } from "../compras/ImportarIdealModal";
import { SeedSororocaButton } from "../compras/seedSororoca";
import { AreasManager } from "./AreasManager";
import { ExportarGruposButton, ImportarVinculosButton } from "../compras/GruposVinculo";

type Tab = "contar" | "pedir" | "cadastro";
type CadSec = "produtos" | "espacos" | "areas" | "fornecedores" | "ferramentas";

export function AbastecimentoPage() {
  const { pessoa: me } = useAuth();
  const { restaurants } = useRestaurant();
  const { rid: ridParam } = useParams<{ rid: string }>();
  const rid = ridParam || "";
  const restaurant = restaurants.find(r => r.id === rid) || null;
  const { can } = useCanAcao(rid);

  // Permissões próprias do módulo Abastecimento (catálogo "abastecimento").
  const podeContar = can("abastecimento", "contar");
  const podeConferir = can("abastecimento", "conferir");
  const podeCancelar = can("abastecimento", "cancelarContagem");
  const podeEditarContagem = can("abastecimento", "editarContagem");
  const podeCriar = can("abastecimento", "pedir");
  const podeReceber = can("abastecimento", "receber");
  const podeVerPedidos = can("abastecimento", "verPedidos");
  const podeConfigProd = can("abastecimento", "cadastrarProdutos");
  const podeConfigForn = can("abastecimento", "cadastrarFornecedores");
  const podeVer = podeContar || podeConferir || podeCriar || podeReceber || podeVerPedidos || podeConfigProd || podeConfigForn;
  // Visibilidade por superfície.
  const showContar = podeContar || podeConferir;
  const showPedir = podeCriar || podeReceber || podeVerPedidos;
  const showCadastro = podeConfigProd || podeConfigForn;

  const [tab, setTab] = useState<Tab>("contar");
  const [cadSec, setCadSec] = useState<CadSec>("produtos");
  const [contando, setContando] = useState(false);
  const [conf, setConf] = useState(false);   // acompanhar a contagem ao vivo (dentro do Contar)
  const [novoPedido, setNovoPedido] = useState(false);
  const tabEfetiva: Tab = ((tab === "contar" && showContar) || (tab === "pedir" && showPedir) || (tab === "cadastro" && showCadastro))
    ? tab : (showContar ? "contar" : showPedir ? "pedir" : "cadastro");

  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [contagens, setContagens] = useState<Contagem[]>([]);
  const [sessoes, setSessoes] = useState<ContagemSessao[]>([]);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [recebimentos, setRecebimentos] = useState<RecebimentoNota[]>([]);
  const [pedidoDireto, setPedidoDireto] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemConfig", rid), s => {
      const cat = s.exists() ? (s.data().categoriasPedidoDireto as unknown) : null;
      setPedidoDireto(new Set(Array.isArray(cat) ? cat.map(String) : []));
    }, () => setPedidoDireto(new Set()));
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "insumos"), where("restaurantId", "==", rid)), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Insumo);
      list.sort((a, b) => (a.categoria || "ZZ").localeCompare(b.categoria || "ZZ") || (a.nome || "").localeCompare(b.nome || ""));
      setInsumos(list);
    });
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "contagens"), where("restaurantId", "==", rid)), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Contagem);
      list.sort((a, b) => (b.data || "").localeCompare(a.data || "") || (b.registradoEm || "").localeCompare(a.registradoEm || ""));
      setContagens(list);
    });
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "contagemSessoes"), where("restaurantId", "==", rid)), (snap) => setSessoes(snap.docs.map(d => ({ id: d.id, ...d.data() }) as ContagemSessao)), () => setSessoes([]));
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "fornecedores"), where("restaurantId", "==", rid)), (snap) => setFornecedores(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Fornecedor)), () => setFornecedores([]));
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "pedidos"), where("restaurantId", "==", rid)), (snap) => setPedidos(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Pedido)), () => setPedidos([]));
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "recebimentos"), where("restaurantId", "==", rid)), (snap) => setRecebimentos(snap.docs.map(d => ({ id: d.id, ...d.data() }) as RecebimentoNota).filter(n => !n.excluidoEm)), () => setRecebimentos([]));
  }, [rid]);

  const ultimaContagem = useMemo(() => {
    const m: Record<string, Contagem> = {};
    for (const c of contagens) if (!m[c.insumoId]) m[c.insumoId] = c;
    return m;
  }, [contagens]);
  const emissoresNota = useMemo(() => recebimentos.map(v => ({ emissor: v.emissor, cnpjEmissor: v.cnpjEmissor })), [recebimentos]);
  const nVivas = useMemo(() => sessoes.filter(s => (s.status || "em_andamento") === "em_andamento").length, [sessoes]);
  const insumosContar = useMemo(() => insumos.filter(i => i.ativo && !pedidoDireto.has(i.area || "")), [insumos, pedidoDireto]);
  const nAtivos = insumos.filter(i => i.ativo).length;

  if (!restaurant) return <div className="text-gray-500">Selecione um restaurante.</div>;
  if (!podeVer) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center">
        <div className="flex justify-center mb-3 text-gray-400"><Lock size={40} /></div>
        <p className="text-gray-700 dark:text-gray-300 font-medium">Sem permissão</p>
      </div>
    );
  }

  // Contando: tela cheia de lançar contagem (com voltar).
  if (tabEfetiva === "contar" && contando) {
    return (
      <PageContainer>
        <LancarContagensTab insumos={insumosContar} ultimaContagem={ultimaContagem} restaurantId={rid} podeConfig={podeContar} onSair={() => setContando(false)} />
      </PageContainer>
    );
  }

  const abas = ([
    showContar ? ["contar", `Contar${nVivas > 0 ? " · ● ao vivo" : ""}`, Boxes] : null,
    showPedir ? ["pedir", `Pedidos (${pedidos.length})`, ClipboardList] : null,
    showCadastro ? ["cadastro", "Cadastro", Settings] : null,
  ].filter(Boolean)) as Array<[Tab, string, typeof Package]>;

  return (
    <PageContainer>
      <div className="flex items-center gap-2 mb-3">
        <Boxes size={20} className="text-indigo-600 dark:text-indigo-400" />
        <h1 className="text-lg font-bold text-gray-900 dark:text-gray-100">Abastecimento</h1>
      </div>

      <div className="flex border-b border-gray-200 dark:border-gray-800 mb-4 overflow-x-auto">
        {abas.map(([id, label, Ico]) => (
          <button key={id} onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              tabEfetiva === id ? "border-indigo-600 text-indigo-600 dark:text-indigo-400" : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400"
            }`}>
            <Ico size={15} /> {label}
          </button>
        ))}
      </div>

      {/* ── CONTAR ── */}
      {tabEfetiva === "contar" && conf && (
        <div className="space-y-3">
          <button type="button" onClick={() => setConf(false)} className="text-[12px] text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"><ArrowLeft size={13} /> voltar pra contagem</button>
          <ConferenciaDashboard rid={rid} podeEditar={podeConferir} podeCancelar={podeCancelar} podeFinalizar={podeConferir} podeContinuar={podeContar}
            onContinuar={() => { setConf(false); setContando(true); }} ocultarAreas={[...pedidoDireto]} />
        </div>
      )}
      {tabEfetiva === "contar" && !conf && (
        <div className="space-y-4">
          <LinkContagemBotao rid={rid} slug={restaurant?.subdomain || restaurant?.shortCode || rid} podeConfig={podeConfigProd} />
          {nVivas > 0 ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-900/15 px-3 py-3 flex items-center gap-2 flex-wrap">
              <Radio size={15} className="text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
              <span className="text-sm font-medium text-emerald-800 dark:text-emerald-200">Contagem ao vivo em andamento</span>
              <div className="ml-auto flex gap-2 flex-wrap">
                {podeConferir && <button type="button" onClick={() => setConf(true)} className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1"><ClipboardCheck size={14} /> Acompanhar</button>}
                {podeContar && <button type="button" onClick={() => setContando(true)} className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1"><Pencil size={14} /> Continuar no app</button>}
              </div>
            </div>
          ) : podeContar ? (
            <button type="button" onClick={() => setContando(true)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors">
              <Pencil size={17} /> Iniciar nova contagem
            </button>
          ) : null}
          <PainelContagensTab insumos={insumosContar} ultimaContagem={ultimaContagem} rid={rid} fornecedores={fornecedores} />
          <div>
            <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100 inline-flex items-center gap-1.5 mb-2"><History size={15} /> Histórico de contagens</h3>
            <HistoricoContagensTab sessoes={sessoes} insumos={insumos} rid={rid} podeEditar={podeEditarContagem} onContinuar={() => setContando(true)} />
          </div>
        </div>
      )}

      {/* ── PEDIR ── */}
      {tabEfetiva === "pedir" && (
        <>
          <PedidosTab pedidos={pedidos} podeConfig={podeCriar || podeReceber} insumos={insumos} recebimentos={recebimentos} fornecedores={fornecedores} onNovoPedido={podeCriar ? () => setNovoPedido(true) : undefined} />
          {novoPedido && (
            <NovoPedidoModal rid={rid} insumos={insumos} fornecedores={fornecedores} contagens={contagens} pedidos={pedidos}
              onClose={() => setNovoPedido(false)} onCreated={() => setTab("pedir")} />
          )}
        </>
      )}

      {/* ── CADASTRO (hub) ── */}
      {tabEfetiva === "cadastro" && (
        <div className="space-y-4">
          <div className="flex flex-wrap rounded-xl bg-gray-100 dark:bg-gray-800 p-1 gap-1">
            {([["produtos", "Produtos", Package], ["espacos", "Espaços", MapPin], ["areas", "Áreas", Tag], ["fornecedores", "Fornecedores", Building2], ["ferramentas", "Ferramentas", Settings]] as Array<[CadSec, string, typeof Package]>).map(([id, label, Ico]) => (
              <button key={id} type="button" onClick={() => setCadSec(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors ${cadSec === id ? "bg-white dark:bg-gray-900 text-indigo-600 dark:text-indigo-300 shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-700"}`}>
                <Ico size={14} /> {label}
              </button>
            ))}
          </div>

          {cadSec === "produtos" && <InsumosManager rid={rid} podeConfig={podeConfigProd} />}
          {cadSec === "espacos" && <EspacosChipsPanel rid={rid} />}
          {cadSec === "areas" && <AreasManager rid={rid} insumos={insumos} podeConfig={podeConfigProd} />}
          {cadSec === "fornecedores" && (
            <>
              {podeConfigForn && <div className="flex flex-wrap gap-4 justify-end items-center"><ExportarGruposButton /><ImportarVinculosButton fornecedores={fornecedores} /></div>}
              {podeConfigForn && <VincularGruposPanel rid={rid} />}
              <FornecedoresTab fornecedores={fornecedores} insumos={insumos} restaurantId={rid} podeConfig={podeConfigForn} emissoresNota={emissoresNota} />
            </>
          )}
          {cadSec === "ferramentas" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
                <div className="text-[11px] uppercase tracking-wide text-gray-400 font-semibold">Estoque ideal (Excel)</div>
                <p className="text-[12px] text-gray-500 dark:text-gray-400">Exporte a planilha por fornecedor (a coluna <strong>IDEAL SEGUNDA</strong> já vem preenchida com o valor atual), ajuste o que precisar e reimporte.</p>
                <div className="flex flex-wrap gap-4"><ExportarIdealButton insumos={insumos} /><ImportarIdealButton insumos={insumos} /><ExportarProdutosButton insumos={insumos} /></div>
              </div>
              {podeConfigProd && <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-4"><SeedSororocaButton rid={rid} restaurantNome={restaurant.nome} criadoPor={me?.id || ""} /></div>}
            </div>
          )}
        </div>
      )}

      <div className="mt-6 text-[11px] text-gray-400 text-center">Abastecimento unifica Contagens + Compras · {nAtivos} produtos</div>
    </PageContainer>
  );
}
