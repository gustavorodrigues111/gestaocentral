// ════════════════════════════════════════════════════════════════════════════
//  Novo pedido — assistente pra gerar pedido de compra.
//  Origem: A PARTIR DE UMA CONTAGEM (lista as sessões que ainda não viraram pedido)
//  OU AVULSO (sem contagem: por fornecedor/categoria). O builder funciona como uma
//  CALCULADORA: a quantidade sugerida = regra (mínimo − contagem, arredondada pro
//  pacote); embaixo de cada item o "porquê" transparente. Sem IA no caminho — o
//  padrão aprendido (comprasPadroes) só entra como contexto: a cadência do
//  fornecedor e o aviso de anomalia ("costuma pedir, mas tem de sobra").
//  Gera 1 pedido por fornecedor.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { Building2, ClipboardList, TriangleAlert, ChevronDown, ChevronRight, ClipboardCheck, PencilLine, ArrowLeft, Tag, Check, CalendarDays, Minus, Plus, Package, Search, GitMerge } from "lucide-react";
import { addDoc, collection, doc, updateDoc, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { Button } from "../../core/ui/Button";
import { Modal } from "../../core/ui/Modal";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { semAcento } from "../../core/texto";
import { insumoAreas } from "./EspacosChips";
import { UNIDADES_ABREV } from "../../core/types";
import type { Contagem, Fornecedor, Insumo, Pedido, PedidoItem, CompraPadrao } from "../../core/types";
import { montarSugestao, type LinhaSugestao, type GrupoFornecedor } from "./sugestao";

type Props = {
  rid: string;
  insumos: Insumo[];
  fornecedores: Fornecedor[];
  contagens: Contagem[];
  pedidos: Pedido[];
  onClose: () => void;
  onCreated?: () => void;
  inicio?: { selecionadosFornecedores: string[] };   // atalho (ex: Pedido da cozinha) — já abre no builder avulso filtrado
};

const undLabel = (i: Insumo) => i.unidade === "outro" ? (i.unidadeOutroLabel || "?") : (UNIDADES_ABREV[i.unidade] || String(i.unidade || "?"));
const fmtR$ = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;
const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const nrm = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function NovoPedidoModal({ rid, insumos, fornecedores, contagens, pedidos, onClose, onCreated, inicio }: Props) {
  const { pessoa: me } = useAuth();
  const [step, setStep] = useState<"origem" | "contagem" | "avulso" | "builder">(inicio ? "builder" : "origem");
  const [origem, setOrigem] = useState<"contagem" | "avulso" | null>(inicio ? "avulso" : null);
  // Uma ou MAIS sessões de contagem (juntar bar + salão etc. num pedido só).
  const [sessaoIds, setSessaoIds] = useState<Set<string>>(new Set());
  const [modo, setModo] = useState<"fornecedor" | "categoria">("fornecedor");
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set(inicio?.selecionadosFornecedores || []));
  const [buscaAvulso, setBuscaAvulso] = useState("");   // filtro da lista de fornecedores/categorias
  // builder
  const [ajustes, setAjustes] = useState<Record<string, string>>({});
  const [okAberto, setOkAberto] = useState<Record<string, boolean>>({});
  const [cardAberto, setCardAberto] = useState<Record<string, boolean>>({});
  const [savingFornId, setSavingFornId] = useState<string | null>(null);
  const [criados, setCriados] = useState<string[]>([]);   // fornecedorIds já gerados nesta sessão

  // Padrão aprendido do grupo (cadência + cesta típica). Só contexto — não decide
  // a quantidade; serve pra mostrar a cadência e sinalizar anomalia.
  const [padroes, setPadroes] = useState<Record<string, CompraPadrao>>({});
  useEffect(() => {
    if (!rid) return;
    return onSnapshot(query(collection(db, "comprasPadroes"), where("restaurantId", "==", rid)), (s) => {
      const m: Record<string, CompraPadrao> = {};
      s.docs.forEach(d => { const x = { id: d.id, ...d.data() } as CompraPadrao; if (x.fornecedorId) m[x.fornecedorId] = x; });
      setPadroes(m);
    }, () => setPadroes({}));
  }, [rid]);

  // ── Sessões de contagem que ainda NÃO viraram pedido ─────────────────────────
  const sessoesConsumidas = useMemo(() => {
    const s = new Set<string>();
    for (const p of pedidos) {
      if (p.origemContagemSessaoId) s.add(p.origemContagemSessaoId);
      for (const id of (p.origemContagemSessaoIds || [])) s.add(id);
    }
    return s;
  }, [pedidos]);
  const sessoes = useMemo(() => {
    const m = new Map<string, { sessaoId: string; data: string; turno?: string; nome?: string; registradoEm: string; itens: number }>();
    for (const c of contagens) {
      if (!c.sessaoId || sessoesConsumidas.has(c.sessaoId)) continue;
      const cur = m.get(c.sessaoId);
      if (cur) { cur.itens++; if (c.registradoEm > cur.registradoEm) cur.registradoEm = c.registradoEm; }
      else m.set(c.sessaoId, { sessaoId: c.sessaoId, data: c.data, turno: c.turno, nome: c.registradoNome, registradoEm: c.registradoEm, itens: 1 });
    }
    return [...m.values()].sort((a, b) => b.registradoEm.localeCompare(a.registradoEm));
  }, [contagens, sessoesConsumidas]);

  // "Categoria" no avulso = ÁREA do produto (Cozinha, Bar, Vinhos, Cervejas, Limpeza, Salão).
  const categoriasExistentes = useMemo(() => [...new Set(insumos.filter(i => i.ativo).flatMap(i => { const as = insumoAreas(i); return as.length ? as : ["(sem categoria)"]; }))].sort((a, b) => a.localeCompare(b, "pt-BR")), [insumos]);

  // Mapa de contagem das sessões escolhidas (ou vazio no avulso). Juntando várias
  // contagens, vale a contagem MAIS RECENTE de cada item (registradoEm maior).
  const contagemMap = useMemo(() => {
    if (origem !== "contagem" || sessaoIds.size === 0) return {} as Record<string, Contagem>;
    const m: Record<string, Contagem> = {};
    for (const c of contagens) {
      if (!c.sessaoId || !sessaoIds.has(c.sessaoId)) continue;
      const cur = m[c.insumoId];
      if (!cur || (c.registradoEm || "") > (cur.registradoEm || "")) m[c.insumoId] = c;
    }
    return m;
  }, [origem, sessaoIds, contagens]);

  // Grupos por fornecedor, filtrados pelo escopo.
  const grupos = useMemo(() => {
    let base = insumos;
    const filtra = selecionados.size > 0;   // nada marcado = todos
    if (origem === "avulso" && modo === "categoria" && filtra) base = insumos.filter(i => { const as = insumoAreas(i); return (as.length ? as : ["(sem categoria)"]).some(a => selecionados.has(a)); });
    let gs = montarSugestao(base, contagemMap, fornecedores).filter(g => g.fornecedorId !== null);
    if (origem === "avulso" && modo === "fornecedor" && filtra) gs = gs.filter(g => g.fornecedorId && selecionados.has(g.fornecedorId));
    return gs.filter(g => !criados.includes(g.fornecedorId!));
  }, [insumos, origem, modo, selecionados, contagemMap, fornecedores, criados]);

  // ── Builder zero-based (a quantidade É a inclusão; 0 = fora do pedido) ────────
  const stepDe = (l: LinhaSugestao): number => l.fator > 1 ? l.fator : 1;
  const qtd = (l: LinhaSugestao): number => {
    const v = ajustes[l.insumo.id];
    if (v != null && v !== "") { const n = parseFloat(v.replace(",", ".")); return isNaN(n) || n < 0 ? 0 : n; }
    return l.precisaPedido ? l.qtdSugerida : 0;   // sugeridos já vêm preenchidos; o resto começa em 0
  };
  const setQtd = (l: LinhaSugestao, n: number) => setAjustes(s => ({ ...s, [l.insumo.id]: String(Math.max(0, +n.toFixed(3))) }));
  const totalLinha = (l: LinhaSugestao): number => (l.precoUnit || 0) * qtd(l);
  const totalGrupo = (g: GrupoFornecedor): number => [...g.precisam, ...g.ok].reduce((s, l) => s + (qtd(l) > 0 ? totalLinha(l) : 0), 0);
  const itensIncluidos = (g: GrupoFornecedor): LinhaSugestao[] => [...g.precisam, ...g.ok].filter(l => qtd(l) > 0);

  // Cesta típica (nomes normalizados) do fornecedor, pra marcar anomalia.
  const cestaDe = (fid: string | null): Set<string> | null => {
    if (!fid) return null;
    const p = padroes[fid];
    if (!p?.itens || !p.itens.length) return null;
    return new Set(p.itens.map(it => nrm(it.nome)));
  };

  async function gerarPedido(g: GrupoFornecedor) {
    if (!me || !g.fornecedor) return;
    const inclui = itensIncluidos(g);
    if (!inclui.length) { alert("Nenhum item selecionado."); return; }
    setSavingFornId(g.fornecedorId!);
    try {
      const itens: PedidoItem[] = inclui.map(l => ({
        insumoId: l.insumo.id, insumoNomeSnapshot: l.insumo.nome, unidadeSnapshot: l.insumo.unidade,
        qtdPedida: qtd(l), qtdRecebida: null, precoUnit: l.precoUnit,
        qtdSugeridaIA: l.qtdSugerida, contagemSnapshot: l.temContagem ? l.contagem : null,
        minStockSnapshot: l.minStock || null, fatorCompraSnapshot: l.fator > 1 ? l.fator : null,
        precisaPedido: l.precisaPedido, incluido: true,
      }));
      const totalEstimado = itens.reduce((s, it) => s + ((it.precoUnit || 0) * it.qtdPedida), 0);
      const now = new Date().toISOString();
      const pedido: Omit<Pedido, "id"> = {
        restaurantId: rid, fornecedorId: g.fornecedor.id, fornecedorNomeSnapshot: g.fornecedor.nome,
        fornecedorWhatsappSnapshot: g.fornecedor.whatsapp, itens,
        totalEstimado: totalEstimado > 0 ? totalEstimado : undefined, status: "rascunho",
        iaEspelho: itens.map(it => ({ ...it })), geradoPorIA: false,
        origemContagemSessaoId: origem === "contagem" && sessaoIds.size ? [...sessaoIds][0] : undefined,
        origemContagemSessaoIds: origem === "contagem" && sessaoIds.size ? [...sessaoIds] : undefined,
        criadoEm: now, criadoPor: me.id, atualizadoEm: now,
      };
      // Sempre MESCLA: se já existe um pedido ABERTO (não enviado) desse fornecedor,
      // soma as quantidades dos itens repetidos e adiciona os novos — em vez de duplicar.
      const abertoExistente = pedidos.find(p => p.fornecedorId === g.fornecedor!.id && (p.status === "rascunho" || p.status === "aprovado"));
      let pedidoId: string;
      if (abertoExistente) {
        const mapa = new Map<string, PedidoItem>(abertoExistente.itens.map(it => [it.insumoId, { ...it }]));
        for (const novo of itens) {
          const cur = mapa.get(novo.insumoId);
          if (cur) cur.qtdPedida = (cur.qtdPedida || 0) + novo.qtdPedida;
          else mapa.set(novo.insumoId, novo);
        }
        const mergeItens = [...mapa.values()];
        const mergeTotal = mergeItens.reduce((s, it) => s + ((it.precoUnit || 0) * it.qtdPedida), 0);
        // Une as sessões de origem (as já registradas + as desta geração) pra que
        // TODAS fiquem marcadas como consumidas e não reapareçam no seletor.
        const sessoesOrigem = [...new Set([
          ...(abertoExistente.origemContagemSessaoId ? [abertoExistente.origemContagemSessaoId] : []),
          ...(abertoExistente.origemContagemSessaoIds || []),
          ...(origem === "contagem" ? [...sessaoIds] : []),
        ])];
        await updateDoc(doc(db, "pedidos", abertoExistente.id), sanitizeForFirestore({
          itens: mergeItens, totalEstimado: mergeTotal > 0 ? mergeTotal : undefined, atualizadoEm: now,
          ...(sessoesOrigem.length ? { origemContagemSessaoIds: sessoesOrigem, origemContagemSessaoId: sessoesOrigem[0] } : {}),
        }));
        pedidoId = abertoExistente.id;
      } else {
        const ref = await addDoc(collection(db, "pedidos"), sanitizeForFirestore(pedido));
        pedidoId = ref.id;
      }
      if (origem === "contagem") {
        for (const sid of sessaoIds) {
          await updateDoc(doc(db, "contagemSessoes", sid), sanitizeForFirestore({ status: "pedido", pedidoId, atualizadoEm: now })).catch(() => {});
        }
      }
      setCriados(c => [...c, g.fornecedorId!]);
      onCreated?.();
    } catch (e) { alert(e instanceof Error ? e.message : "Erro ao criar pedido"); }
    finally { setSavingFornId(null); }
  }

  // ── Render ───────────────────────────────────────────────────────────────────
  const toggleSel = (id: string) => setSelecionados(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const largo = step === "builder";
  return (
    <Modal title={<span className="inline-flex items-center gap-2"><ClipboardList size={18} /> Novo pedido</span>} onClose={onClose} maxWidth={largo ? "max-w-3xl" : "max-w-xl"}>
      {/* STEP ORIGEM */}
      {step === "origem" && (
        <div className="py-2 space-y-3">
          <p className="text-[13px] text-gray-500 dark:text-gray-400 px-1">De onde parte o pedido?</p>
          <button type="button" onClick={() => { setOrigem("contagem"); setStep("contagem"); }}
            className="w-full flex items-center gap-3.5 text-left rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5 hover:border-indigo-400 dark:hover:border-indigo-600 active:scale-[0.99] transition-all">
            <span className="w-11 h-11 shrink-0 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300 inline-flex items-center justify-center"><ClipboardCheck size={22} /></span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-gray-900 dark:text-gray-100">A partir de uma contagem</span>
              <span className="block text-[12px] text-gray-500 dark:text-gray-400 mt-0.5">usa o que você contou</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${sessoes.length > 0 ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" : "bg-gray-100 text-gray-400 dark:bg-gray-800"}`}>{sessoes.length > 0 ? `${sessoes.length} pendente${sessoes.length > 1 ? "s" : ""}` : "nenhuma"}</span>
              <ChevronRight size={18} className="text-gray-300" />
            </span>
          </button>
          <button type="button" onClick={() => { setOrigem("avulso"); setStep("avulso"); }}
            className="w-full flex items-center gap-3.5 text-left rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5 hover:border-indigo-400 dark:hover:border-indigo-600 active:scale-[0.99] transition-all">
            <span className="w-11 h-11 shrink-0 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-300 inline-flex items-center justify-center"><PencilLine size={22} /></span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-gray-900 dark:text-gray-100">Pedido avulso</span>
              <span className="block text-[12px] text-gray-500 dark:text-gray-400 mt-0.5">monta do zero, sem contagem</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] text-gray-400">{fornecedores.filter(f => f.ativo).length} fornec.</span>
              <ChevronRight size={18} className="text-gray-300" />
            </span>
          </button>
        </div>
      )}

      {/* STEP CONTAGEM — escolher a sessão */}
      {step === "contagem" && (
        <div className="space-y-3">
          <button type="button" onClick={() => setStep("origem")} className="text-[12px] text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"><ArrowLeft size={13} /> voltar</button>
          <p className="text-sm text-gray-600 dark:text-gray-400">Escolha a contagem. As que já viraram pedido não aparecem.</p>
          {sessoes.length === 0 ? (
            <div className="text-sm text-gray-400 py-6 text-center">Nenhuma contagem pendente. Lance uma contagem no módulo Contagens, ou faça um pedido avulso.</div>
          ) : (
            <div className="space-y-1.5">
              {/* Juntar várias contagens (bar + salão etc.) num pedido só — vale a
                  contagem mais recente de cada item. Resolve "o bar contou e não
                  entrou no pedido do Zé". */}
              {sessoes.length > 1 && (
                <button type="button" onClick={() => { setSessaoIds(new Set(sessoes.map(s => s.sessaoId))); setAjustes({}); setStep("builder"); }}
                  className="w-full text-left rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/20 px-3 py-2.5 hover:border-emerald-500 transition-all flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 inline-flex items-center justify-center shrink-0"><GitMerge size={18} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">Juntar as {sessoes.length} contagens pendentes</div>
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400">um pedido só com tudo que foi contado (bar + salão + …)</div>
                  </div>
                  <ChevronRight size={16} className="text-emerald-400 shrink-0" />
                </button>
              )}
              {sessoes.length > 1 && <div className="text-[11px] text-gray-400 text-center pt-0.5">ou use uma contagem só:</div>}
              {sessoes.map(s => (
                <button key={s.sessaoId} type="button" onClick={() => { setSessaoIds(new Set([s.sessaoId])); setAjustes({}); setStep("builder"); }}
                  className="group w-full text-left rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2.5 hover:border-indigo-400 hover:shadow-sm transition-all flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300 inline-flex items-center justify-center shrink-0"><CalendarDays size={18} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">
                      <strong className="text-gray-900 dark:text-gray-100">{new Date(s.data + "T12:00:00").toLocaleDateString("pt-BR")}</strong>
                      {s.turno && <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/30 rounded px-1.5 py-0.5">{s.turno}</span>}
                    </div>
                    {s.nome && <div className="text-[11px] text-gray-500 truncate">por {s.nome}</div>}
                  </div>
                  <span className="text-xs text-gray-500 tabular-nums shrink-0">{s.itens} {s.itens === 1 ? "item" : "itens"}</span>
                  <ChevronRight size={16} className="text-gray-300 group-hover:text-indigo-400 shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* STEP AVULSO — uma tela: segmentado + busca + chips (nada marcado = todos) */}
      {step === "avulso" && (() => {
        const opcoesAll = modo === "fornecedor" ? fornecedores.filter(f => f.ativo).map(f => ({ id: f.id, nome: f.nome })) : categoriasExistentes.map(c => ({ id: c, nome: c }));
        const q = semAcento(buscaAvulso.trim());
        const opcoes = q ? opcoesAll.filter(o => semAcento(o.nome).includes(q)) : opcoesAll;
        const n = selecionados.size;
        return (
        <div className="space-y-4">
          <button type="button" onClick={() => setStep("origem")} className="text-[12px] text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"><ArrowLeft size={13} /> voltar</button>

          <div className="flex w-full rounded-xl bg-gray-100 dark:bg-gray-800 p-1 gap-1">
            {(["fornecedor", "categoria"] as const).map(mo => (
              <button key={mo} type="button" onClick={() => { setModo(mo); setSelecionados(new Set()); setBuscaAvulso(""); }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg transition-colors ${modo === mo ? "bg-white dark:bg-gray-900 text-indigo-600 dark:text-indigo-300 shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-700"}`}>
                {mo === "fornecedor" ? <Building2 size={14} /> : <Tag size={14} />} {mo === "fornecedor" ? "Fornecedor" : "Categoria"}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input value={buscaAvulso} onChange={e => setBuscaAvulso(e.target.value)} placeholder={modo === "fornecedor" ? "Buscar fornecedor" : "Buscar categoria"}
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm" />
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[12px] text-gray-500">{n === 0 ? <>Nada marcado = <strong className="text-gray-800 dark:text-gray-200">todos</strong></> : <><strong className="text-gray-800 dark:text-gray-200">{n}</strong> {modo === "fornecedor" ? "fornecedor" : "categoria"}{n > 1 ? "es" : ""} selecionad{n > 1 ? "os" : "o"}</>}</span>
            {n > 0 && <button type="button" onClick={() => setSelecionados(new Set())} className="text-[12px] text-indigo-600 dark:text-indigo-400 hover:underline">limpar</button>}
          </div>

          <div className="flex flex-wrap gap-2 max-h-64 overflow-y-auto">
            {opcoes.map(o => {
              const on = selecionados.has(o.id);
              return (
                <button key={o.id} type="button" onClick={() => toggleSel(o.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[13px] border transition-colors ${on ? "bg-indigo-50 border-indigo-300 text-indigo-700 dark:bg-indigo-900/30 dark:border-indigo-700 dark:text-indigo-300" : "border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"}`}>
                  {on && <Check size={12} />} {o.nome}
                </button>
              );
            })}
            {opcoes.length === 0 && <span className="text-[12px] text-gray-400 py-2">Nada encontrado para "{buscaAvulso}".</span>}
          </div>

          <div className="flex justify-end pt-3 border-t border-gray-200 dark:border-gray-800">
            <Button onClick={() => { setAjustes({}); setStep("builder"); }}><span className="inline-flex items-center gap-1.5">{n === 0 ? "Ver produtos" : `Ver ${n}`} <ArrowLeft size={14} className="rotate-180" /></span></Button>
          </div>
        </div>
        );
      })()}

      {/* STEP BUILDER — calculadora por fornecedor */}
      {step === "builder" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button type="button" onClick={() => setStep(origem === "contagem" ? "contagem" : "avulso")} className="text-[12px] text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"><ArrowLeft size={13} /> voltar</button>
            {origem === "contagem" && sessaoIds.size > 1 && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-full px-2.5 py-1">
                <GitMerge size={12} /> juntando {sessaoIds.size} contagens
              </span>
            )}
          </div>

          {grupos.length === 0 && (
            <div className="text-sm text-gray-400 py-6 text-center">
              {criados.length ? "Todos os pedidos foram gerados. ✓" : "Nenhum produto pra esse escopo. Verifique fornecedor/estoque mínimo dos produtos."}
            </div>
          )}

          {grupos.map(g => {
            const forn = g.fornecedor!;
            const inclui = itensIncluidos(g);
            const total = totalGrupo(g);
            const faltaMin = g.pedidoMinimoValor != null && total > 0 && total < g.pedidoMinimoValor ? g.pedidoMinimoValor - total : 0;
            const okOpen = okAberto[forn.id] ?? (origem === "avulso");
            const pad = padroes[g.fornecedorId!];
            const cesta = cestaDe(g.fornecedorId);
            const avulso = origem === "avulso";
            const cardOpen = cardAberto[forn.id] ?? (g.precisam.length > 0 || avulso);
            const pillTxt = avulso ? `${g.precisam.length + g.ok.length} itens` : (g.precisam.length > 0 ? `${g.precisam.length} a pedir` : "✓ em dia");
            const pillCls = avulso ? "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400" : (g.precisam.length > 0 ? "bg-indigo-600 text-white" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300");
            return (
              <div key={forn.id} className={`border rounded-xl overflow-hidden ${cardOpen ? "border-indigo-200 dark:border-indigo-900/60" : "border-gray-200 dark:border-gray-800"}`}>
                <button type="button" onClick={() => setCardAberto(s => ({ ...s, [forn.id]: !cardOpen }))} className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left">
                  <span className="shrink-0 text-gray-400">{cardOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
                  <span className="flex-1 min-w-0">
                    <span className="font-bold text-gray-900 dark:text-gray-100 inline-flex items-center gap-1.5"><Building2 size={15} /> {forn.nome}</span>
                    <span className="text-xs text-gray-500 flex gap-2 flex-wrap items-center mt-0.5">
                      {pad?.cadenciaDias && pad.cadenciaDias.length > 0 && <span className="inline-flex items-center gap-1 bg-gray-100 dark:bg-gray-800 rounded-full px-2 py-0.5 font-medium text-gray-600 dark:text-gray-300"><CalendarDays size={11} /> {pad.cadenciaDias.map(d => DIAS[d] || "?").join(", ")}</span>}
                      {total > 0 && <span>{fmtR$(total)}</span>}
                    </span>
                  </span>
                  <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${pillCls}`}>{pillTxt}</span>
                </button>
                {cardOpen && (
                  <div className="border-t border-gray-100 dark:border-gray-800 px-3 pb-3 pt-1">
                    {faltaMin > 0 && <div className="mb-2 text-[12px] inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg px-2 py-1"><TriangleAlert size={13} /> Faltam <strong>{fmtR$(faltaMin)}</strong> pro pedido mínimo ({fmtR$(g.pedidoMinimoValor!)}).</div>}
                    {g.precisam.length > 0 && <div className="text-[11px] text-gray-400 font-medium px-1 pb-1.5">{origem === "avulso" ? "Sugeridos" : "Abaixo do mínimo"} · já vêm preenchidos</div>}
                    <div className="space-y-2">
                      {g.precisam.map(l => <Linha key={l.insumo.id} l={l} qty={qtd(l)} costuma={!!cesta?.has(nrm(l.insumo.nome))} onInc={() => setQtd(l, qtd(l) + stepDe(l))} onDec={() => setQtd(l, qtd(l) - stepDe(l))} />)}
                      {g.precisam.length === 0 && <div className="text-[12px] text-gray-400 py-2 px-1">Nada abaixo do mínimo. Abra "{origem === "avulso" ? "demais produtos" : "itens em dia"}" e aumente a quantidade pra incluir.</div>}
                    </div>
                    {g.ok.length > 0 && (
                      <div className="mt-2.5 border-t border-dashed border-gray-200 dark:border-gray-800 pt-2">
                        <button type="button" onClick={() => setOkAberto(s => ({ ...s, [forn.id]: !okOpen }))} className="text-[12px] font-medium text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-1.5">{okOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {origem === "avulso" ? "Demais produtos" : "Itens em dia"} ({g.ok.length})</button>
                        {okOpen && (
                          <div className="space-y-2">
                            {g.ok.map(l => <Linha key={l.insumo.id} l={l} qty={qtd(l)} costuma={!!cesta?.has(nrm(l.insumo.nome))} onInc={() => setQtd(l, qtd(l) + stepDe(l))} onDec={() => setQtd(l, qtd(l) - stepDe(l))} />)}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-2.5 mt-1">
                      <span className="text-xs text-gray-600 dark:text-gray-400"><strong>{inclui.length}</strong> no pedido{total > 0 && <> · <strong>{fmtR$(total)}</strong></>}</span>
                      <Button onClick={() => void gerarPedido(g)} disabled={savingFornId === forn.id || inclui.length === 0}>{savingFornId === forn.id ? "..." : <span className="inline-flex items-center gap-1.5"><ClipboardList size={14} /> Gerar pedido ({inclui.length})</span>}</Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div className="flex justify-end pt-2 border-t border-gray-200 dark:border-gray-800">
            <Button variant="secondary" onClick={onClose}>Fechar</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Linha({ l, qty, costuma, onInc, onDec }: { l: LinhaSugestao; qty: number; costuma?: boolean; onInc: () => void; onDec: () => void }) {
  const ativo = qty > 0;
  const nome = (l.insumo.nome || "").trim();
  const und = undLabel(l.insumo);
  const alvo = l.idealStock && l.idealStock > 0 ? l.idealStock : l.minStock;
  const anom = !l.precisaPedido && !!costuma && !ativo;   // costuma pedir, mas a contagem diz que tem
  const packTxt = l.fator > 1 ? `pacote ${l.fator} ${und}` : null;
  const precoTxt = l.precoUnit != null ? `${fmtR$(l.precoUnit)}/${und}` : null;
  const sub = [packTxt, precoTxt].filter(Boolean).join(" · ");
  const estoque = l.temContagem ? `tem ${l.contagem}${alvo > 0 ? ` · ideal ${alvo}` : ""}` : "sem contagem";
  const pacotes = l.fator > 1 ? +(qty / l.fator).toFixed(2) : 0;
  const cap = ativo
    ? (l.fator > 1 ? `${pacotes} ${pacotes === 1 ? "pacote" : "pacotes"}` : `${+qty.toFixed(2)} ${und}`)
    : "toque + pra incluir";
  return (
    <div className={`rounded-xl border p-3 transition-colors ${ativo ? "border-indigo-200 bg-indigo-50/60 dark:border-indigo-900/60 dark:bg-indigo-900/15" : "border-gray-200 dark:border-gray-800"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className={`font-medium text-sm ${nome ? (ativo ? "text-gray-900 dark:text-gray-100" : "text-gray-700 dark:text-gray-300") : "text-amber-600 dark:text-amber-400"}`}>{nome || "⚠ produto sem nome"}</div>
          {sub && <div className="text-[12px] text-gray-500 dark:text-gray-400 mt-0.5">{sub}</div>}
          {anom
            ? <div className="text-[11px] text-amber-600 dark:text-amber-400 font-medium inline-flex items-center gap-1 mt-1.5"><TriangleAlert size={11} /> costuma pedir, mas tem de sobra</div>
            : <div className="inline-flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 bg-gray-100 dark:bg-gray-800 rounded-full px-2 py-0.5"><Package size={11} /> {estoque}</div>}
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <div className="flex items-center">
            <button type="button" onClick={onDec} aria-label="Diminuir" disabled={qty <= 0} className="w-9 h-9 flex items-center justify-center border border-gray-300 dark:border-gray-600 rounded-l-lg text-gray-700 dark:text-gray-200 active:scale-95 disabled:opacity-40"><Minus size={16} /></button>
            <span className={`min-w-[44px] h-9 flex items-center justify-center text-base font-medium tabular-nums border-y border-gray-300 dark:border-gray-600 ${ativo ? "text-gray-900 dark:text-gray-100" : "text-gray-400 dark:text-gray-600"}`}>{+qty.toFixed(2)}</span>
            <button type="button" onClick={onInc} aria-label="Aumentar" className="w-9 h-9 flex items-center justify-center border border-gray-300 dark:border-gray-600 rounded-r-lg text-indigo-600 dark:text-indigo-400 active:scale-95"><Plus size={16} /></button>
          </div>
          <span className={`text-[11px] ${ativo ? "text-indigo-600 dark:text-indigo-400" : "text-gray-400"}`}>{cap}</span>
        </div>
      </div>
    </div>
  );
}
