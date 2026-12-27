// Módulo Redes Sociais — planejador de conteúdo (v1: Instagram).
//
// O que faz HOJE: criar/editar/agendar posts (feed, reels, story, carrossel)
// com mídia, legenda, 1º comentário, música e local; ver a fila por data e um
// preview "como vai ficar o feed" (grade do Instagram). O agendamento é nosso
// (Firestore /redesSociaisPosts).
//
// O que ENTRA DEPOIS (precisa da conta Meta conectada + App Review):
// publicação automática na hora agendada, via cron + Meta Graph API — mesma
// plumbing do WhatsApp oficial. Até lá os posts ficam como planejamento e a
// publicação é feita à mão no Instagram. Ver projeto WhatsApp v2 / Redes Sociais.
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { collection, deleteDoc, doc, onSnapshot, query, setDoc, updateDoc, where } from "firebase/firestore";
import { Camera, Plus, Pencil, Trash2, CalendarRange, LayoutGrid, Clock, Music2, MapPin, X, Info, MessageSquare } from "lucide-react";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useCanAcao } from "../../core/auth/useCanAcao";
import { Button } from "../../core/ui/Button";
import { PageContainer } from "../../core/ui/PageContainer";
import { TabBadge } from "../../core/ui/TabBadge";
import { FotoUpload } from "../checklists/FotoUpload";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { SocialPost, SocialPostTipo, SocialPostStatus } from "../../core/types";
import { SOCIAL_POST_TIPO_LABEL, SOCIAL_POST_STATUS_LABEL } from "../../core/types";

type Tab = "fila" | "feed";

const TIPOS: SocialPostTipo[] = ["feed", "reels", "story", "carrossel"];

const STATUS_CLASSE: Record<SocialPostStatus, string> = {
  rascunho:  "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300",
  agendado:  "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  publicado: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  falhou:    "bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300",
  cancelado: "bg-gray-100 text-gray-400 line-through dark:bg-gray-800 dark:text-gray-500",
};

function quando(p: SocialPost): number {
  const v = p.agendadoPara || p.criadoEm;
  const t = Date.parse(v);
  return isNaN(t) ? 0 : t;
}
function fmtDataHora(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR") + " · " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
function fmtDiaTitulo(iso?: string): string {
  if (!iso) return "Sem data";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "Sem data";
  return d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" });
}

export function RedesSociaisPage() {
  const { rid: ridParam } = useParams<{ rid: string }>();
  const rid = ridParam || "";
  const { pessoa: me } = useAuth();
  const { can } = useCanAcao(rid);

  const podeVer     = can("redes", "ver") || can("redes", "criar") || can("redes", "editar");
  const podeCriar   = can("redes", "criar");
  const podeEditar  = can("redes", "editar");
  const podeExcluir = can("redes", "excluir");

  const [tab, setTab] = useState<Tab>("fila");
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [editando, setEditando] = useState<SocialPost | "novo" | null>(null);

  useEffect(() => {
    if (!rid) return;
    setLoading(true);
    const q = query(collection(db, "redesSociaisPosts"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      setPosts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SocialPost));
      setLoading(false);
    }, () => setLoading(false));
    return () => unsub();
  }, [rid]);

  // Fila: mais recentes/próximos primeiro, sem os cancelados no fim.
  const fila = useMemo(() => {
    return [...posts].sort((a, b) => quando(b) - quando(a));
  }, [posts]);

  // Agrupa a fila por dia (YYYY-MM-DD de agendadoPara/criadoEm).
  const grupos = useMemo(() => {
    const map = new Map<string, SocialPost[]>();
    for (const p of fila) {
      const base = p.agendadoPara || p.criadoEm;
      const dia = (base || "").slice(0, 10) || "sem-data";
      if (!map.has(dia)) map.set(dia, []);
      map.get(dia)!.push(p);
    }
    return Array.from(map.entries());
  }, [fila]);

  // Feed: só mídia (publicados + agendados), mais novo primeiro (como o IG).
  const feed = useMemo(() => {
    return fila.filter((p) => p.midias?.length && p.status !== "cancelado");
  }, [fila]);

  const agendadosCount = posts.filter((p) => p.status === "agendado").length;

  async function excluir(p: SocialPost) {
    if (!window.confirm(`Excluir este post (${SOCIAL_POST_TIPO_LABEL[p.tipo]})? Não dá pra desfazer.`)) return;
    await deleteDoc(doc(db, "redesSociaisPosts", p.id));
  }

  if (!podeVer) {
    return (
      <PageContainer>
        <div className="text-sm text-gray-500 py-10 text-center">Você não tem acesso a Redes Sociais neste restaurante.</div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
            <Camera size={20} className="text-pink-600" /> Redes Sociais
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">Planeje, agende e visualize os posts do Instagram.</p>
        </div>
        {podeCriar && (
          <Button onClick={() => setEditando("novo")}><Plus size={16} /> Novo post</Button>
        )}
      </div>

      {/* Fundação inerte: publicação automática ainda não ligada */}
      <div className="flex items-start gap-2 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 rounded-xl px-4 py-3 mb-4 text-sm text-sky-900 dark:text-sky-200">
        <Info size={16} className="mt-0.5 shrink-0" />
        <span>
          A publicação automática no Instagram entra quando a conta Meta estiver conectada (precisa do App Review da Meta).
          Por enquanto dá pra planejar, agendar e ver o feed aqui; a publicação é feita à mão no Instagram na hora marcada.
        </span>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-gray-200 dark:border-gray-800 mb-4 overflow-x-auto">
        {([
          ["fila", "Calendário", agendadosCount, CalendarRange] as const,
          ["feed", "Preview do feed", 0, LayoutGrid] as const,
        ]).map(([id, label, badge, Ico]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === id
                ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400"
            }`}
          >
            <Ico size={15} /> {label}
            <TabBadge count={badge} />
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-sm text-gray-400 py-10 text-center">Carregando…</div>
      ) : tab === "fila" ? (
        <div className="space-y-5">
          {grupos.length === 0 && (
            <div className="text-sm text-gray-400 py-10 text-center">
              Nenhum post ainda.{podeCriar && " Clique em “Novo post” pra começar."}
            </div>
          )}
          {grupos.map(([dia, lista]) => (
            <div key={dia}>
              <div className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-2">
                {dia === "sem-data" ? "Sem data" : fmtDiaTitulo(dia + "T12:00:00")}
              </div>
              <div className="space-y-2">
                {lista.map((p) => (
                  <PostRow key={p.id} p={p}
                    onEdit={podeEditar ? () => setEditando(p) : undefined}
                    onDelete={podeExcluir ? () => void excluir(p) : undefined} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <FeedPreview posts={feed} onOpen={podeEditar ? (p) => setEditando(p) : undefined} />
      )}

      {editando && (
        <PostModal
          rid={rid}
          post={editando === "novo" ? null : editando}
          autorNome={me?.nome || ""}
          autorId={me?.id || ""}
          onClose={() => setEditando(null)}
          readOnly={!podeCriar && !podeEditar}
        />
      )}
    </PageContainer>
  );
}

// ─── Linha da fila ──────────────────────────────────────────────────────────
function PostRow({ p, onEdit, onDelete }: { p: SocialPost; onEdit?: () => void; onDelete?: () => void }) {
  const capa = p.midias?.[0];
  return (
    <div className="flex items-center gap-3 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-2.5">
      <div className="w-14 h-14 rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-800 shrink-0 flex items-center justify-center">
        {capa ? <img src={capa} alt="" className="w-full h-full object-cover" /> : <Camera size={18} className="text-gray-300" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300">
            {SOCIAL_POST_TIPO_LABEL[p.tipo]}
          </span>
          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${STATUS_CLASSE[p.status]}`}>
            {SOCIAL_POST_STATUS_LABEL[p.status]}
          </span>
          {p.agendadoPara && (
            <span className="text-[11px] text-gray-500 inline-flex items-center gap-1"><Clock size={11} /> {fmtDataHora(p.agendadoPara)}</span>
          )}
        </div>
        <div className="text-sm text-gray-700 dark:text-gray-200 truncate mt-1">{p.legenda || <span className="text-gray-400">sem legenda</span>}</div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {onEdit && <button onClick={onEdit} title="Editar" className="p-2 rounded-lg text-gray-400 hover:text-indigo-600 hover:bg-gray-100 dark:hover:bg-gray-800"><Pencil size={15} /></button>}
        {onDelete && <button onClick={onDelete} title="Excluir" className="p-2 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-gray-100 dark:hover:bg-gray-800"><Trash2 size={15} /></button>}
      </div>
    </div>
  );
}

// ─── Preview do feed (grade IG) ─────────────────────────────────────────────
function FeedPreview({ posts, onOpen }: { posts: SocialPost[]; onOpen?: (p: SocialPost) => void }) {
  if (posts.length === 0) {
    return <div className="text-sm text-gray-400 py-10 text-center">Sem mídia pra pré-visualizar ainda.</div>;
  }
  return (
    <div className="max-w-md mx-auto">
      <div className="grid grid-cols-3 gap-1">
        {posts.map((p) => (
          <button
            key={p.id}
            onClick={onOpen ? () => onOpen(p) : undefined}
            className="relative aspect-square bg-gray-100 dark:bg-gray-800 overflow-hidden group"
          >
            <img src={p.midias[0]} alt="" className="w-full h-full object-cover" />
            {p.status === "agendado" && (
              <span className="absolute top-1 right-1 text-[10px] bg-amber-500 text-white px-1.5 py-0.5 rounded-full inline-flex items-center gap-0.5">
                <Clock size={9} /> agendado
              </span>
            )}
            {p.tipo !== "feed" && (
              <span className="absolute bottom-1 left-1 text-[10px] bg-black/60 text-white px-1.5 py-0.5 rounded">
                {SOCIAL_POST_TIPO_LABEL[p.tipo]}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Modal de composição ────────────────────────────────────────────────────
function PostModal({ rid, post, autorNome, autorId, onClose, readOnly }: {
  rid: string; post: SocialPost | null; autorNome: string; autorId: string;
  onClose: () => void; readOnly: boolean;
}) {
  const [tipo, setTipo] = useState<SocialPostTipo>(post?.tipo || "feed");
  const [midias, setMidias] = useState<string[]>(post?.midias || []);
  const [legenda, setLegenda] = useState(post?.legenda || "");
  const [primeiroComentario, setPrimeiroComentario] = useState(post?.primeiroComentario || "");
  const [musica, setMusica] = useState(post?.musica || "");
  const [local, setLocal] = useState(post?.local || "");
  const [agendadoPara, setAgendadoPara] = useState(() => {
    const v = post?.agendadoPara;
    if (!v) return "";
    const d = new Date(v);
    if (isNaN(d.getTime())) return "";
    // datetime-local quer "YYYY-MM-DDTHH:MM" em hora local
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const [salvando, setSalvando] = useState(false);

  const maxMidias = tipo === "carrossel" ? 10 : 1;
  const slots = tipo === "carrossel" ? Math.min(midias.length + 1, maxMidias) : 1;

  function setMidiaAt(i: number, url: string | null) {
    setMidias((prev) => {
      const next = [...prev];
      if (url === null) { next.splice(i, 1); }
      else { next[i] = url; }
      return next.filter(Boolean);
    });
  }

  async function salvar(statusDestino: SocialPostStatus) {
    if (readOnly) return;
    setSalvando(true);
    const agora = new Date().toISOString();
    const id = post?.id || doc(collection(db, "redesSociaisPosts")).id;
    const base: SocialPost = {
      id,
      restaurantId: rid,
      rede: "instagram",
      tipo,
      midias,
      legenda: legenda.trim(),
      primeiroComentario: primeiroComentario.trim() || undefined,
      musica: musica.trim() || undefined,
      local: local.trim() || undefined,
      status: statusDestino,
      agendadoPara: agendadoPara ? new Date(agendadoPara).toISOString() : undefined,
      publicadoEm: post?.publicadoEm,
      publicadoPor: post?.publicadoPor,
      igMediaId: post?.igMediaId,
      erro: post?.erro,
      criadoEm: post?.criadoEm || agora,
      criadoPor: post?.criadoPor || autorId || autorNome,
      atualizadoEm: agora,
    };
    try {
      if (post) {
        await updateDoc(doc(db, "redesSociaisPosts", id), sanitizeForFirestore({ ...base }) as Record<string, unknown>);
      } else {
        await setDoc(doc(db, "redesSociaisPosts", id), sanitizeForFirestore(base));
      }
      onClose();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/40 p-0 sm:p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white dark:bg-gray-900 w-full sm:max-w-lg sm:rounded-2xl shadow-xl min-h-full sm:min-h-0" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800 sticky top-0 bg-white dark:bg-gray-900 z-10">
          <h2 className="font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2"><Camera size={18} className="text-pink-600" /> {post ? "Editar post" : "Novo post"}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"><X size={18} /></button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Tipo */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1.5">Tipo</label>
            <div className="flex gap-1.5 flex-wrap">
              {TIPOS.map((t) => (
                <button key={t} type="button" disabled={readOnly}
                  onClick={() => setTipo(t)}
                  className={`text-sm px-3 py-1.5 rounded-lg border transition-colors ${
                    tipo === t
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700 hover:border-indigo-400"
                  }`}>
                  {SOCIAL_POST_TIPO_LABEL[t]}
                </button>
              ))}
            </div>
          </div>

          {/* Mídia */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1.5">
              Mídia {tipo === "carrossel" ? `(até ${maxMidias})` : ""}
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              {Array.from({ length: slots }).map((_, i) => (
                <FotoUpload key={i} rid={rid} bucketPrefix="redes" pathPrefix={`post_${i}`}
                  url={midias[i] || null} onChange={(u) => setMidiaAt(i, u)} disabled={readOnly}
                  label={midias[i] ? "mídia" : "adicionar"} />
              ))}
            </div>
            <p className="text-[11px] text-gray-400 mt-1">Fotos por enquanto. Vídeo (reels/story) entra junto com a publicação automática.</p>
          </div>

          {/* Legenda */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1.5">Legenda</label>
            <textarea value={legenda} onChange={(e) => setLegenda(e.target.value)} disabled={readOnly}
              rows={4} placeholder="Escreva a legenda do post…"
              className="w-full text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 resize-y disabled:opacity-60" />
          </div>

          {/* 1º comentário */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1.5 flex items-center gap-1"><MessageSquare size={12} /> 1º comentário (hashtags)</label>
            <textarea value={primeiroComentario} onChange={(e) => setPrimeiroComentario(e.target.value)} disabled={readOnly}
              rows={2} placeholder="#sororoca #paraty …"
              className="w-full text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 resize-y disabled:opacity-60" />
          </div>

          {/* Música + Local */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1.5 flex items-center gap-1"><Music2 size={12} /> Música</label>
              <input value={musica} onChange={(e) => setMusica(e.target.value)} disabled={readOnly}
                placeholder="faixa (reels/story)"
                className="w-full h-9 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 disabled:opacity-60" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1.5 flex items-center gap-1"><MapPin size={12} /> Local</label>
              <input value={local} onChange={(e) => setLocal(e.target.value)} disabled={readOnly}
                placeholder="localização"
                className="w-full h-9 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 disabled:opacity-60" />
            </div>
          </div>

          {/* Agendamento */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1.5 flex items-center gap-1"><Clock size={12} /> Agendar para</label>
            <input type="datetime-local" value={agendadoPara} onChange={(e) => setAgendadoPara(e.target.value)} disabled={readOnly}
              className="w-full h-9 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 disabled:opacity-60" />
            <p className="text-[11px] text-gray-400 mt-1">Opcional pra rascunho. Necessário pra deixar o post como “Agendado”.</p>
          </div>
        </div>

        {!readOnly && (
          <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-gray-200 dark:border-gray-800 sticky bottom-0 bg-white dark:bg-gray-900">
            <Button variant="secondary" onClick={() => void salvar("rascunho")} disabled={salvando}>Salvar rascunho</Button>
            <Button onClick={() => void salvar("agendado")} disabled={salvando || !agendadoPara || midias.length === 0}
              title={!agendadoPara ? "Escolha a data/hora" : midias.length === 0 ? "Adicione ao menos uma mídia" : ""}>
              {salvando ? "Salvando…" : "Agendar"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
