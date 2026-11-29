import { useEffect, useMemo, useState } from "react";
import { Pencil, LayoutDashboard, History, Lock, Radio, Package, Truck, ClipboardCheck } from "lucide-react";
import { useParams, Link } from "react-router-dom";
import { collection, onSnapshot, query, where, doc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { canVer } from "../../core/auth/permissions";
import { useCanAcao } from "../../core/auth/useCanAcao";
import type { Contagem, ContagemSessao, Insumo, Fornecedor } from "../../core/types";
import { LancarContagensTab } from "./LancarContagensTab";
import { PainelContagensTab } from "./PainelContagensTab";
import { HistoricoContagensTab } from "./HistoricoContagensTab";
import { InsumosManager } from "./InsumosManager";
import { LinkContagemBotao } from "./LinkContagemBotao";
import { ConferenciaDashboard } from "./ConferenciaDashboard";
import { PageContainer } from "../../core/ui/PageContainer";

type Tab = "contagens" | "conferencia" | "config";

export function ContagensPage() {
  const { pessoa: me } = useAuth();
  const { restaurants } = useRestaurant();
  const { rid: ridParam } = useParams<{ rid: string }>();
  const rid = ridParam || "";
  const restaurant = restaurants.find(r => r.id === rid) || null;
  const { can } = useCanAcao(rid);
  const podeContar = can("contagens", "lancar");          // fazer a contagem (contar)
  const podeConfig = can("contagens", "configurar");       // mexer no catálogo/espaços
  const podeConferir = can("contagens", "conferir");       // dashboard ao vivo + editar
  const podeCancelar = can("contagens", "cancelar");       // matar contagem em andamento
  const podeVer = can("contagens", "ver") || podeContar || podeConfig || podeConferir || canVer(me, rid, "contagens");
  const podeEditarContagem = can("contagens", "editarFinalizada");

  const [tab, setTab] = useState<Tab>("contagens");
  const [contando, setContando] = useState(false);   // true = tela de lançar contagem
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [contagens, setContagens] = useState<Contagem[]>([]);
  const [sessoes, setSessoes] = useState<ContagemSessao[]>([]);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [pedidoDireto, setPedidoDireto] = useState<Set<string>>(new Set());   // categorias que não contam (vão pro pedido avulso)

  useEffect(() => {
    if (!rid) return;
    return onSnapshot(doc(db, "contagemConfig", rid), s => {
      const cat = s.exists() ? (s.data().categoriasPedidoDireto as unknown) : null;
      setPedidoDireto(new Set(Array.isArray(cat) ? cat.map(String) : []));
    }, () => setPedidoDireto(new Set()));
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "insumos"), where("restaurantId", "==", rid));
    return onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Insumo);
      list.sort((a, b) => (a.categoria || "ZZ").localeCompare(b.categoria || "ZZ") || (a.nome || "").localeCompare(b.nome || ""));
      setInsumos(list);
    });
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "contagens"), where("restaurantId", "==", rid));
    return onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Contagem);
      list.sort((a, b) => (b.data || "").localeCompare(a.data || "") || (b.registradoEm || "").localeCompare(a.registradoEm || ""));
      setContagens(list);
    });
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "contagemSessoes"), where("restaurantId", "==", rid));
    return onSnapshot(q, (snap) => setSessoes(snap.docs.map(d => ({ id: d.id, ...d.data() }) as ContagemSessao)), () => setSessoes([]));
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "fornecedores"), where("restaurantId", "==", rid));
    return onSnapshot(q, (snap) => setFornecedores(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Fornecedor)), () => setFornecedores([]));
  }, [rid]);

  // Última contagem por insumo (mais recente).
  const ultimaContagem = useMemo(() => {
    const m: Record<string, Contagem> = {};
    for (const c of contagens) if (!m[c.insumoId]) m[c.insumoId] = c;   // contagens já vem desc
    return m;
  }, [contagens]);

  const nVivas = useMemo(() => sessoes.filter(s => (s.status || "em_andamento") === "em_andamento").length, [sessoes]);
  // Insumos que ENTRAM na contagem (exclui categorias de pedido direto, ex: Cozinha).
  const insumosContar = useMemo(() => insumos.filter(i => i.ativo && !pedidoDireto.has(i.area || "")), [insumos, pedidoDireto]);

  if (!restaurant) return <div className="text-gray-500">Selecione um restaurante.</div>;
  if (!podeVer) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center">
        <div className="flex justify-center mb-3 text-gray-400"><Lock size={40} /></div>
        <p className="text-gray-700 dark:text-gray-300 font-medium">Sem permissão</p>
      </div>
    );
  }

  // Se estou contando, a tela vira a de lançar (com voltar). Senão, a home mesclada.
  if (tab === "contagens" && contando) {
    return (
      <PageContainer>
        <LancarContagensTab insumos={insumosContar} ultimaContagem={ultimaContagem} restaurantId={rid} podeConfig={podeContar} onSair={() => setContando(false)} />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      {/* Tabs — só Contagens e Insumos (painel/histórico foram mesclados aqui) */}
      <div className="flex border-b border-gray-200 dark:border-gray-800 mb-4 overflow-x-auto">
        {(([
          ["contagens", `Contagens${nVivas > 0 ? " · ● ao vivo" : ""}`, LayoutDashboard],
          ...(podeConferir ? [["conferencia", "Conferência", ClipboardCheck] as [Tab, string, typeof LayoutDashboard]] : []),
          ["config", `Insumos (${insumos.filter(i => i.ativo).length})`, Package],
        ]) as Array<[Tab, string, typeof LayoutDashboard]>).map(([id, label, Ico]) => (
          <button key={id} onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === id ? "border-indigo-600 text-indigo-600 dark:text-indigo-400" : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400"
            }`}>
            <Ico size={15} /> {label}
          </button>
        ))}
        {canVer(me, rid, "compras") && (
          <Link to={`/r/${rid}/compras`} className="ml-auto self-center px-3 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap">
            <Truck size={13} /> Ir para Compras →
          </Link>
        )}
      </div>

      {tab === "contagens" && (
        <div className="space-y-4">
          {/* Iniciar / continuar contagem — largura completa */}
          <LinkContagemBotao rid={rid} slug={restaurant?.subdomain || restaurant?.shortCode || rid} podeConfig={podeConfig} />
          {nVivas > 0 ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-900/15 px-3 py-3 flex items-center gap-2 flex-wrap">
              <Radio size={15} className="text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
              <span className="text-sm font-medium text-emerald-800 dark:text-emerald-200">Contagem ao vivo em andamento</span>
              <div className="ml-auto flex gap-2 flex-wrap">
                {podeConferir && <button type="button" onClick={() => setTab("conferencia")} className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1"><ClipboardCheck size={14} /> Acompanhar</button>}
                {podeContar && <button type="button" onClick={() => setContando(true)} className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1"><Pencil size={14} /> Continuar no app</button>}
              </div>
            </div>
          ) : podeContar ? (
            <button type="button" onClick={() => setContando(true)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors">
              <Pencil size={17} /> Iniciar nova contagem
            </button>
          ) : null}

          {/* Painel (cards + maiores faltas expansível) */}
          <PainelContagensTab insumos={insumosContar} ultimaContagem={ultimaContagem} rid={rid} fornecedores={fornecedores} />

          {/* Histórico das contagens, linha a linha */}
          <div>
            <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100 inline-flex items-center gap-1.5 mb-2"><History size={15} /> Histórico de contagens</h3>
            <HistoricoContagensTab sessoes={sessoes} insumos={insumos} rid={rid} podeEditar={podeEditarContagem} onContinuar={() => setContando(true)} />
          </div>
        </div>
      )}
      {tab === "conferencia" && <ConferenciaDashboard rid={rid} podeEditar={podeConferir} podeCancelar={podeCancelar} podeFinalizar={podeConferir} podeContinuar={podeContar} onContinuar={() => { setTab("contagens"); setContando(true); }} ocultarAreas={[...pedidoDireto]} />}
      {tab === "config" && <InsumosManager rid={rid} podeConfig={podeConfig} />}
    </PageContainer>
  );
}
