// Histórico de contagens (sessões). Ao vivo no topo (continuar/abortar já é no
// Lançar). Finalizadas/editadas/pedido/canceladas: clicáveis → detalhe (ver), com
// canetinha pra editar (só com permissão e se não travada por pedido). Cancelada
// → retomar. Editar re-materializa as contagens daquela sessão.
import { useMemo, useState } from "react";
import { Radio, CheckCircle2, PencilLine, ShoppingCart, Ban, Pencil, RotateCcw, Lock, Trash2, ChevronRight } from "lucide-react";
import { addDoc, collection, deleteDoc, doc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { Modal } from "../../core/ui/Modal";
import { Button } from "../../core/ui/Button";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { descartarSessao } from "./sessaoLifecycle";
import { UNIDADES_ABREV } from "../../core/types";
import type { ContagemSessao, ContagemSessaoStatus, Insumo } from "../../core/types";

const STATUS_INFO: Record<ContagemSessaoStatus, { label: string; cls: string; Icon: typeof Radio }> = {
  em_andamento: { label: "Ao vivo", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300", Icon: Radio },
  realizada:    { label: "Realizada", cls: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300", Icon: CheckCircle2 },
  editada:      { label: "Editada", cls: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300", Icon: PencilLine },
  pedido:       { label: "Pedido feito", cls: "bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300", Icon: ShoppingCart },
  cancelada:    { label: "Cancelada", cls: "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400", Icon: Ban },
  descartada:   { label: "Descartada", cls: "bg-rose-100 text-rose-600 dark:bg-rose-900/40 dark:text-rose-300", Icon: Trash2 },
};
const statusDe = (s: ContagemSessao): ContagemSessaoStatus => s.status || "em_andamento";
const und = (i?: Insumo) => i ? (i.unidade === "outro" ? (i.unidadeOutroLabel || "un") : (UNIDADES_ABREV[i.unidade] || i.unidade)) : "";
const fmtDia = (d?: string) => d ? new Date(d + "T12:00:00").toLocaleDateString("pt-BR") : "—";
const fmtHora = (iso?: string) => iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

export function HistoricoContagensTab({ sessoes, insumos, rid, podeEditar, onContinuar }: {
  sessoes: ContagemSessao[]; insumos: Insumo[]; rid: string; podeEditar: boolean; onContinuar: () => void;
}) {
  const [aberta, setAberta] = useState<ContagemSessao | null>(null);
  const [verDescartadas, setVerDescartadas] = useState(false);
  const vivas = useMemo(() => sessoes.filter(s => statusDe(s) === "em_andamento"), [sessoes]);
  const historicoTodo = useMemo(() => sessoes.filter(s => statusDe(s) !== "em_andamento")
    .sort((a, b) => (b.atualizadoEm || b.finalizadaEm || "").localeCompare(a.atualizadoEm || a.finalizadaEm || "")), [sessoes]);
  // Descartadas ficam fora da lista principal (viram pedido não, poluem não): tão
  // num grupo recolhível embaixo, com o total somado na badge — dá pra Retomar.
  const historico = useMemo(() => historicoTodo.filter(s => statusDe(s) !== "descartada"), [historicoTodo]);
  const descartadas = useMemo(() => historicoTodo.filter(s => statusDe(s) === "descartada"), [historicoTodo]);

  return (
    <div className="space-y-3">
      {vivas.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Em andamento (ao vivo)</div>
          {vivas.map(s => (
            <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-900/15 px-3 py-2.5">
              <div className="min-w-0 text-sm">
                <Radio size={13} className="inline text-emerald-500 animate-pulse mr-1" />
                <strong className="text-gray-900 dark:text-gray-100">{fmtDia(s.data)}</strong>
                {s.turno && <span className="ml-1.5 text-[11px] uppercase text-emerald-700 dark:text-emerald-300">{s.turno}</span>}
                <span className="ml-2 text-xs text-gray-500">{Object.keys(s.valores || {}).length} item(ns) · {s.atualizadoPorNome || s.iniciadoPorNome}</span>
              </div>
              <Button size="sm" onClick={onContinuar}>Continuar</Button>
            </div>
          ))}
        </div>
      )}

      {historicoTodo.length === 0 ? (
        <div className="text-sm text-gray-400 py-10 text-center">Nenhuma contagem finalizada ainda.</div>
      ) : (
        <div className="space-y-1.5">
          {historico.map(s => {
            const st = statusDe(s); const info = STATUS_INFO[st];
            return (
              <button key={s.id} type="button" onClick={() => setAberta(s)}
                className="w-full text-left rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2.5 hover:border-indigo-300 flex items-center justify-between gap-3">
                <div className="min-w-0 text-sm">
                  {s.nome ? <strong className="text-gray-900 dark:text-gray-100">{s.nome}</strong> : <strong className="text-gray-900 dark:text-gray-100">{fmtDia(s.data)}</strong>}
                  {s.nome && <span className="ml-1.5 text-[11px] text-gray-500">{fmtDia(s.data)}</span>}
                  <span className={`ml-2 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${info.cls}`}><info.Icon size={10} /> {info.label}</span>
                  <div className="text-[11px] text-gray-500 mt-0.5">{s.totalItens ?? Object.keys(s.valores || {}).length} itens · {s.finalizadaPorNome || s.descartadaPorNome || s.canceladaPorNome || s.iniciadoPorNome} · {fmtHora(s.atualizadoEm || s.finalizadaEm)}</div>
                </div>
                <span className="shrink-0 text-gray-300">›</span>
              </button>
            );
          })}
        </div>
      )}

      {descartadas.length > 0 && (
        <div className="pt-1">
          <button type="button" onClick={() => setVerDescartadas(v => !v)}
            className="w-full flex items-center justify-between gap-2 rounded-xl border border-dashed border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-900/10 px-3 py-2 text-sm hover:bg-rose-50 dark:hover:bg-rose-900/20">
            <span className="inline-flex items-center gap-2 text-rose-600 dark:text-rose-300">
              <Trash2 size={14} />
              <span className="font-semibold">Descartadas</span>
              <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-200 text-[11px] font-bold tabular-nums">{descartadas.length}</span>
            </span>
            <ChevronRight size={16} className={`text-rose-400 transition-transform ${verDescartadas ? "rotate-90" : ""}`} />
          </button>
          {verDescartadas && (
            <div className="space-y-1.5 mt-1.5">
              {descartadas.map(s => (
                <button key={s.id} type="button" onClick={() => setAberta(s)}
                  className="w-full text-left rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2.5 hover:border-rose-300 flex items-center justify-between gap-3 opacity-80">
                  <div className="min-w-0 text-sm">
                    {s.nome ? <strong className="text-gray-900 dark:text-gray-100">{s.nome}</strong> : <strong className="text-gray-900 dark:text-gray-100">{fmtDia(s.data)}</strong>}
                    {s.nome && <span className="ml-1.5 text-[11px] text-gray-500">{fmtDia(s.data)}</span>}
                    <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-rose-100 text-rose-600 dark:bg-rose-900/40 dark:text-rose-300"><Trash2 size={10} /> Descartada</span>
                    <div className="text-[11px] text-gray-500 mt-0.5">{s.totalItens ?? Object.keys(s.valores || {}).length} itens · {s.descartadaPorNome || s.iniciadoPorNome} · {fmtHora(s.atualizadoEm || s.descartadaEm)}</div>
                  </div>
                  <span className="shrink-0 text-gray-300">›</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {aberta && <DetalheModal key={aberta.id} sessao={aberta} insumos={insumos} rid={rid} podeEditar={podeEditar} onContinuar={onContinuar} onClose={() => setAberta(null)} />}
    </div>
  );
}

function DetalheModal({ sessao, insumos, rid, podeEditar, onContinuar, onClose }: {
  sessao: ContagemSessao; insumos: Insumo[]; rid: string; podeEditar: boolean; onContinuar: () => void; onClose: () => void;
}) {
  const { pessoa: me } = useAuth();
  const st = statusDe(sessao);
  const travada = st === "pedido";
  const insumoById = useMemo(() => new Map(insumos.map(i => [i.id, i])), [insumos]);
  const [editando, setEditando] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const [id, v] of Object.entries(sessao.valores || {})) m[id] = String(v.qty);
    return m;
  });
  const [salvando, setSalvando] = useState(false);
  const [descProg, setDescProg] = useState<{ feito: number; total: number } | null>(null);
  const [err, setErr] = useState("");

  const linhas = useMemo(() => Object.entries(sessao.valores || {})
    .map(([id, v]) => ({ id, v, insumo: insumoById.get(id) }))
    .sort((a, b) => (a.insumo?.nome || a.id).localeCompare(b.insumo?.nome || b.id, "pt-BR")), [sessao, insumoById]);

  // Visão da contagem finalizada: por categoria (padrão), fornecedor ou local.
  const [view, setView] = useState<"categoria" | "fornecedor" | "local">("categoria");
  const fornNome = (i?: Insumo) => i?.fornecedores?.find(f => f.primario)?.nome || i?.fornecedores?.[0]?.nome || i?.categoria || "(sem fornecedor)";
  const grupos = useMemo(() => {
    const m = new Map<string, Array<{ id: string; nome: string; qty: number; obs?: string; insumo?: Insumo }>>();
    for (const { id, v, insumo } of linhas) {
      if (view === "local") {
        const pl = v.porLocal && Object.keys(v.porLocal).length ? v.porLocal : null;
        if (pl) for (const [esp, q] of Object.entries(pl)) { const a = m.get(esp) || []; a.push({ id: id + "@" + esp, nome: insumo?.nome || id, qty: Number(q) || 0, obs: v.obs, insumo }); m.set(esp, a); }
        else { const a = m.get("(sem local)") || []; a.push({ id, nome: insumo?.nome || id, qty: v.qty, obs: v.obs, insumo }); m.set("(sem local)", a); }
      } else {
        const k = view === "categoria" ? (insumo?.categoria || "(sem categoria)") : fornNome(insumo);
        const a = m.get(k) || []; a.push({ id, nome: insumo?.nome || id, qty: v.qty, obs: v.obs, insumo }); m.set(k, a);
      }
    }
    return [...m.entries()].map(([titulo, itens]) => ({ titulo, itens: itens.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")) })).sort((a, b) => a.titulo.localeCompare(b.titulo, "pt-BR"));
  }, [linhas, view]);

  async function salvarEdicao() {
    if (!me) return;
    setSalvando(true); setErr("");
    try {
      const now = new Date().toISOString();
      const novosValores: ContagemSessao["valores"] = {};
      for (const { id, v } of linhas) {
        const raw = edits[id];
        const qty = parseFloat((raw ?? "").replace(",", "."));
        if (isNaN(qty) || (raw ?? "").trim() === "") continue;   // vazio = remove o item
        novosValores[id] = { ...v, qty, porId: me.id, porNome: me.nome, em: now };
      }
      // Re-materializa as contagens desta sessão (apaga as antigas e regrava).
      const snap = await getDocs(query(collection(db, "contagens"), where("sessaoId", "==", sessao.id)));
      for (const d of snap.docs) await deleteDoc(d.ref);
      for (const [id, v] of Object.entries(novosValores)) {
        const insumo = insumoById.get(id); if (!insumo) continue;
        await addDoc(collection(db, "contagens"), sanitizeForFirestore({
          restaurantId: rid, insumoId: id, insumoNomeSnapshot: insumo.nome, unidadeSnapshot: insumo.unidade,
          qty: v.qty, data: sessao.data, observacao: v.obs || undefined, registradoEm: now, registradoPor: me.id, registradoNome: me.nome,
          sessaoId: sessao.id, turno: sessao.turno || undefined,
        }));
      }
      await updateDoc(doc(db, "contagemSessoes", sessao.id), sanitizeForFirestore({
        valores: novosValores, status: "editada", editadaEm: now, editadaPorNome: me.nome, totalItens: Object.keys(novosValores).length, atualizadoEm: now, atualizadoPorNome: me.nome,
      }));
      onClose();
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro ao salvar"); }
    finally { setSalvando(false); }
  }

  async function retomar() {
    if (!me) return;
    if (!confirm("Retomar esta contagem? Ela volta a ficar em andamento (ao vivo) nesta data/turno.")) return;
    setSalvando(true); setErr("");
    try {
      const now = new Date().toISOString();
      const liveId = `${rid}_live`;
      await setDoc(doc(db, "contagemSessoes", liveId), sanitizeForFirestore({
        restaurantId: rid, data: sessao.data, nome: sessao.nome || undefined, status: "em_andamento",
        valores: sessao.valores || {}, iniciadoPor: me.id, iniciadoPorNome: me.nome, iniciadoEm: now, atualizadoEm: now, atualizadoPorNome: me.nome,
      }), { merge: true });
      await deleteDoc(doc(db, "contagemSessoes", sessao.id)).catch(() => {});   // consome a cancelada
      onClose();
      onContinuar();
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro ao retomar"); }
    finally { setSalvando(false); }
  }

  // Reabrir uma contagem finalizada: volta pro ao vivo com o que já foi contado,
  // pra incluir itens novos (que precisam estar cadastrados, com local). Limpa as
  // linhas de `contagens` desta sessão pra não duplicar — ao finalizar de novo,
  // elas são regravadas do zero.
  async function reabrir() {
    if (!me || travada) return;
    if (!confirm("Reabrir esta contagem?\n\nEla volta a ficar AO VIVO com o que já foi contado, pra você incluir itens novos. (Cadastre o produto antes, com o local/espaço, senão ele não aparece.)\n\nQuando terminar, finalize de novo.")) return;
    setSalvando(true); setErr("");
    try {
      const now = new Date().toISOString();
      const liveId = `${rid}_live`;
      // Apaga as linhas antigas desta sessão (evita dobrar no pedido ao refinalizar).
      const snap = await getDocs(query(collection(db, "contagens"), where("sessaoId", "==", sessao.id)));
      for (const d of snap.docs) await deleteDoc(d.ref);
      await setDoc(doc(db, "contagemSessoes", liveId), sanitizeForFirestore({
        restaurantId: rid, data: sessao.data, nome: sessao.nome || undefined, turno: sessao.turno || undefined, status: "em_andamento",
        valores: sessao.valores || {}, iniciadoPor: sessao.iniciadoPor || me.id, iniciadoPorNome: sessao.iniciadoPorNome || me.nome,
        iniciadoEm: sessao.iniciadoEm || now, atualizadoEm: now, atualizadoPorNome: me.nome,
      }), { merge: true });
      if (sessao.id !== liveId) await deleteDoc(doc(db, "contagemSessoes", sessao.id)).catch(() => {});
      onClose();
      onContinuar();
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro ao reabrir"); }
    finally { setSalvando(false); }
  }

  // Descartar uma contagem finalizada (ex.: incompleta/duplicada de Wi-Fi ruim):
  // vira "descartada" (reversível via Retomar) e apaga as linhas em `contagens` dela
  // pra sair da escolha do Novo pedido e não poluir estoque/sugestões.
  async function descartar() {
    if (!me || travada) return;
    if (!confirm("Descartar esta contagem?\n\nEla sai da lista do Novo pedido e vai pro grupo \"Descartadas\" (dá pra Retomar depois se precisar). Use pra limpar contagens incompletas ou duplicadas.")) return;
    setSalvando(true); setErr(""); setDescProg({ feito: 0, total: 0 });
    try {
      await descartarSessao(sessao.id, { id: me.id, nome: me.nome }, (feito, total) => setDescProg({ feito, total }));
      onClose();
    } catch (e) { setErr(e instanceof Error ? e.message : "Erro ao descartar"); }
    finally { setSalvando(false); setDescProg(null); }
  }

  const info = STATUS_INFO[st];
  const podeReabrir = podeEditar && !travada && (st === "realizada" || st === "editada");
  const podeDescartar = podeEditar && !travada && (st === "realizada" || st === "editada");
  return (
    <Modal title={<span className="inline-flex items-center gap-2">Contagem · {fmtDia(sessao.data)}{sessao.turno ? ` · ${sessao.turno}` : ""}</span>} onClose={onClose} maxWidth="max-w-lg"
      headerAction={podeEditar && !travada && st !== "cancelada" && st !== "descartada" && !editando ? <button type="button" onClick={() => setEditando(true)} title="Editar contagem" className="text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400 p-1"><Pencil size={16} /></button> : undefined}>
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-[12px] text-gray-500">
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${info.cls}`}><info.Icon size={10} /> {info.label}</span>
          <span>{sessao.finalizadaPorNome || sessao.descartadaPorNome || sessao.canceladaPorNome || sessao.iniciadoPorNome} · {fmtHora(sessao.atualizadoEm || sessao.finalizadaEm)}</span>
        </div>

        {travada && <div className="text-[12px] inline-flex items-center gap-1.5 text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-900/15 border border-violet-200 dark:border-violet-800 rounded-lg px-2.5 py-1.5"><Lock size={13} /> Um pedido foi gerado a partir desta contagem — ela ficou travada. Edite o pedido no módulo Compras.</div>}

        {!editando && (
          <div className="flex rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 gap-0.5 text-[12px]">
            {([["categoria", "Categoria"], ["fornecedor", "Fornecedor"], ["local", "Local"]] as ["categoria" | "fornecedor" | "local", string][]).map(([v, l]) => (
              <button key={v} type="button" onClick={() => setView(v)} className={`flex-1 py-1 rounded-md font-medium transition-colors ${view === v ? "bg-white dark:bg-gray-900 text-indigo-600 dark:text-indigo-300 shadow-sm" : "text-gray-500 dark:text-gray-400"}`}>{l}</button>
            ))}
          </div>
        )}
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 max-h-[50vh] overflow-auto">
          {linhas.length === 0 && <div className="text-sm text-gray-400 p-4 text-center">Sem itens.</div>}
          {editando && <div className="divide-y divide-gray-100 dark:divide-gray-800">{linhas.map(({ id, v, insumo }) => (
            <div key={id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
              <div className="min-w-0"><span className="text-gray-900 dark:text-gray-100">{insumo?.nome || id}</span>{v.obs && <span className="ml-1.5 text-[11px] text-gray-400 italic">{v.obs}</span>}</div>
              <input type="number" min={0} step="any" value={edits[id] ?? ""} onChange={e => setEdits(s => ({ ...s, [id]: e.target.value }))}
                className="w-20 px-2 py-1 text-sm text-right rounded border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-gray-900 tabular-nums" />
            </div>
          ))}</div>}
          {!editando && grupos.map(g => (
            <div key={g.titulo}>
              <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-gray-400 font-semibold bg-gray-50 dark:bg-gray-900/40 sticky top-0">{g.titulo} <span className="text-gray-300 dark:text-gray-600">({g.itens.length})</span></div>
              {g.itens.map(it => (
                <div key={it.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm border-t border-gray-100 dark:border-gray-800">
                  <div className="min-w-0"><span className="text-gray-900 dark:text-gray-100">{it.nome}</span>{it.obs && <span className="ml-1.5 text-[11px] text-gray-400 italic">{it.obs}</span>}</div>
                  <span className="shrink-0 tabular-nums font-semibold text-gray-800 dark:text-gray-100">{it.qty} {und(it.insumo)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>

        {err && <div className="text-sm text-rose-600">{err}</div>}

        {descProg && (
          <div className="rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50/60 dark:bg-rose-900/15 px-3 py-2">
            <div className="flex items-center justify-between text-[12px] text-rose-700 dark:text-rose-300 mb-1">
              <span className="inline-flex items-center gap-1.5"><Trash2 size={13} /> Descartando contagem…</span>
              <span className="tabular-nums font-semibold">{descProg.total ? `${descProg.feito}/${descProg.total}` : "preparando…"}</span>
            </div>
            <div className="h-1.5 rounded-full bg-rose-100 dark:bg-rose-900/40 overflow-hidden">
              <div className="h-full bg-rose-500 dark:bg-rose-400 transition-all duration-200" style={{ width: descProg.total ? `${Math.round((descProg.feito / descProg.total) * 100)}%` : "8%" }} />
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-800">
          {(st === "cancelada" || st === "descartada") && <Button variant="secondary" onClick={() => void retomar()} disabled={salvando}><span className="inline-flex items-center gap-1.5"><RotateCcw size={14} /> Retomar</span></Button>}
          {!editando && podeDescartar && <Button variant="secondary" onClick={() => void descartar()} disabled={salvando}><span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400"><Ban size={14} /> {descProg ? "Descartando…" : "Descartar"}</span></Button>}
          {!editando && podeReabrir && <Button variant="secondary" onClick={() => void reabrir()} disabled={salvando}><span className="inline-flex items-center gap-1.5"><RotateCcw size={14} /> Reabrir p/ incluir itens</span></Button>}
          {editando ? (
            <>
              <Button variant="secondary" onClick={() => setEditando(false)} disabled={salvando}>Cancelar</Button>
              <Button onClick={() => void salvarEdicao()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar edição"}</Button>
            </>
          ) : (
            <Button variant="secondary" onClick={onClose}>Fechar</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
