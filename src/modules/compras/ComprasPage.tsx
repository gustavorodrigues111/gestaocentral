import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Lock, ClipboardList, Building2, Package } from "lucide-react";
import { useParams, Link } from "react-router-dom";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { canVer } from "../../core/auth/permissions";
import { useCanAcao } from "../../core/auth/useCanAcao";
import type { Contagem, Fornecedor, Insumo, Pedido, RecebimentoNota } from "../../core/types";
import { FornecedoresTab } from "./FornecedoresTab";
import { PedidosTab } from "./PedidosTab";
import { NovoPedidoModal } from "./NovoPedidoModal";
import { SeedSororocaButton } from "./seedSororoca";
import { ImportarIdealButton, ExportarProdutosButton, ExportarIdealButton } from "./ImportarIdealModal";
import { EspacosChipsPanel } from "./EspacosChips";
import { VincularGruposPanel } from "./VincularGruposPanel";
import { InsumosManager } from "../contagens/InsumosManager";
import { PageContainer } from "../../core/ui/PageContainer";
import { useTabPersistida } from "../../core/hooks/useTabPersistida";

type Tab = "pedidos" | "produtos" | "fornecedores";

export function ComprasPage() {
  const { pessoa: me } = useAuth();
  const { restaurants } = useRestaurant();
  const { rid: ridParam } = useParams<{ rid: string }>();
  const rid = ridParam || "";
  const restaurant = restaurants.find(r => r.id === rid) || null;
  const { can } = useCanAcao(rid);
  const podeCriar = can("compras", "criarPedido");        // criar/aprovar pedido
  const podeReceber = can("compras", "receber");           // conferência de recebimento
  const podeConfigProd = can("compras", "configurarProdutos");
  const podeConfigForn = can("compras", "configurarFornecs");
  const podeVer = can("compras", "verPedidos") || podeCriar || podeReceber || podeConfigProd || podeConfigForn || canVer(me, rid, "compras");

  const [tab, setTab] = useTabPersistida<Tab>("compras", "pedidos");
  const [novoPedido, setNovoPedido] = useState(false);
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [contagens, setContagens] = useState<Contagem[]>([]);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [emissoresNota, setEmissoresNota] = useState<{ emissor?: string; cnpjEmissor?: string }[]>([]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "insumos"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      setInsumos(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Insumo));
    });
    return () => unsub();
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "contagens"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Contagem);
      list.sort((a, b) => (b.data || "").localeCompare(a.data || "") || (b.registradoEm || "").localeCompare(a.registradoEm || ""));
      setContagens(list);
    });
    return () => unsub();
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "fornecedores"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Fornecedor);
      list.sort((a, b) => a.nome.localeCompare(b.nome));
      setFornecedores(list);
    });
    return () => unsub();
  }, [rid]);

  useEffect(() => {
    if (!rid) return;
    const q = query(collection(db, "pedidos"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Pedido);
      list.sort((a, b) => (b.criadoEm || "").localeCompare(a.criadoEm || ""));
      setPedidos(list);
    });
    return () => unsub();
  }, [rid]);

  // Notas de recebimento — pra vincular pedido↔NF (baixa) e sugerir fornecedores.
  const [recebimentos, setRecebimentos] = useState<RecebimentoNota[]>([]);
  useEffect(() => {
    if (!rid || !podeVer) { setRecebimentos([]); return; }
    const q = query(collection(db, "recebimentos"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => setRecebimentos(snap.docs.map(d => ({ id: d.id, ...d.data() }) as RecebimentoNota).filter(n => !n.excluidoEm)), () => setRecebimentos([]));
    return () => unsub();
  }, [rid, podeVer]);
  useEffect(() => { setEmissoresNota(recebimentos.map(v => ({ emissor: v.emissor, cnpjEmissor: v.cnpjEmissor }))); }, [recebimentos]);

  // Última contagem por insumo
  const ultimaContagem = useMemo(() => {
    const m: Record<string, Contagem> = {};
    for (const c of contagens) {
      if (!m[c.insumoId]) m[c.insumoId] = c;
    }
    return m;
  }, [contagens]);

  // Insumos com falta
  const insumosComFalta = useMemo(() => {
    return insumos.filter(i => {
      if (!i.ativo || !i.minStock) return false;
      const c = ultimaContagem[i.id];
      const qtd = c?.qty ?? 0;
      return qtd < i.minStock;
    });
  }, [insumos, ultimaContagem]);

  const pedidosAbertos = pedidos.filter(p =>
    p.status === "rascunho" || p.status === "aprovado" || p.status === "enviado"
  ).length;

  if (!restaurant) return <div className="text-gray-500">Selecione um restaurante.</div>;
  if (!podeVer) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center">
        <div className="flex justify-center mb-3 text-gray-400"><Lock size={40} /></div>
        <p className="text-gray-700 dark:text-gray-300 font-medium">Sem permissão</p>
      </div>
    );
  }

  return (
    <PageContainer>
      {/* Stats topo */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3">
          <div className="text-[10px] uppercase tracking-wider text-gray-500">Insumos com falta</div>
          <div className={`text-2xl font-bold ${insumosComFalta.length > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}>
            {insumosComFalta.length}
          </div>
        </div>
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3">
          <div className="text-[10px] uppercase tracking-wider text-gray-500">Pedidos abertos</div>
          <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{pedidosAbertos}</div>
        </div>
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3">
          <div className="text-[10px] uppercase tracking-wider text-gray-500">Fornecedores ativos</div>
          <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{fornecedores.filter(f => f.ativo).length}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-gray-200 dark:border-gray-800 mb-4 overflow-x-auto">
        {([
          ["pedidos",      <span className="inline-flex items-center gap-1.5"><ClipboardList size={15} /> Pedidos ({pedidos.length})</span>],
          ["produtos",     <span className="inline-flex items-center gap-1.5"><Package size={15} /> Produtos ({insumos.filter(i => i.ativo).length})</span>],
          ["fornecedores", <span className="inline-flex items-center gap-1.5"><Building2 size={15} /> Fornecedores ({fornecedores.length})</span>],
        ] as [Tab, ReactNode][]).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === id
                ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400"
            }`}
          >
            {label}
          </button>
        ))}
        {canVer(me, rid, "contagens") && (
          <Link to={`/r/${rid}/contagens`} className="ml-auto self-center px-3 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap">
            ← Ir para Contagens
          </Link>
        )}
      </div>

      {tab === "pedidos" && (
        <PedidosTab
          pedidos={pedidos}
          podeConfig={podeCriar || podeReceber}
          insumos={insumos}
          recebimentos={recebimentos}
          fornecedores={fornecedores}
          onNovoPedido={podeCriar ? () => setNovoPedido(true) : undefined}
        />
      )}
      {tab === "produtos" && (
        <>
          {podeConfigProd && <EspacosChipsPanel rid={rid} />}
          {podeConfigProd && <div className="mb-3 flex justify-end gap-4 flex-wrap"><ExportarIdealButton insumos={insumos} /><ImportarIdealButton insumos={insumos} /><ExportarProdutosButton insumos={insumos} /></div>}
          <InsumosManager rid={rid} podeConfig={podeConfigProd} />
          {podeConfigProd && <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-800"><SeedSororocaButton rid={rid} restaurantNome={restaurant.nome} criadoPor={me?.id || ""} /></div>}
        </>
      )}
      {tab === "fornecedores" && (
        <>
          {podeConfigForn && <VincularGruposPanel rid={rid} />}
          <FornecedoresTab
            fornecedores={fornecedores}
            insumos={insumos}
            restaurantId={rid}
            podeConfig={podeConfigForn}
            emissoresNota={emissoresNota}
          />
        </>
      )}

      {novoPedido && (
        <NovoPedidoModal
          rid={rid}
          insumos={insumos}
          fornecedores={fornecedores}
          contagens={contagens}
          pedidos={pedidos}
          onClose={() => setNovoPedido(false)}
          onCreated={() => setTab("pedidos")}
        />
      )}
    </PageContainer>
  );
}
