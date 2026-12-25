import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Phone, Search, Tag, Users, TriangleAlert, FileText, CalendarHeart, Pencil, GitMerge, X, Wine, Armchair } from "lucide-react";
import { addDoc, collection, doc, deleteDoc, setDoc, updateDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { Modal } from "../../core/ui/Modal";
import { Input } from "../../core/ui/Input";
import { DateField } from "../../core/ui/DateField";
import { Button } from "../../core/ui/Button";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { todayYmd, fmtBR } from "../../core/utils/date";
import { RESERVA_STATUS_LUCIDE, RESERVA_STATUS_LABEL } from "../../core/types";
import type { Cliente, Mesa, Reserva, ReservaStatus, ReservaEvento, ReservaPagamento, Salao } from "../../core/types";
import { reservaMesaIds } from "../../core/reservas/mesas";
import { centralUpload } from "../../core/google/driveCentral";
import { ClienteModal } from "./ClienteModal";

const parseCents = (s: string) => { const d = (s || "").replace(/\D/g, ""); return d ? parseInt(d, 10) : 0; };
const fmtCents = (cents: number) => (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FORMAS_PG = ["pix", "dinheiro", "debito", "credito", "transferencia", "outro"];
const FORMA_PG_LABEL: Record<string, string> = { pix: "Pix", dinheiro: "Dinheiro", debito: "Cartão débito", credito: "Cartão crédito", transferencia: "Transferência", outro: "Outro" };

type Props = {
  reserva: Reserva | null;
  defaultData?: string;          // pré-preenchimento
  clientes: Cliente[];
  mesas: Mesa[];
  saloes?: Salao[];              // pra agrupar as mesas por salão no seletor
  reservasRestaurante: Reserva[];   // todas as reservas do restaurante; o conflito de mesa/horário é calculado pela data selecionada no modal
  restaurantId: string;
  evento?: ReservaEvento | null; // se setado, é reserva de evento (com pagamento)
  startReadOnly?: boolean;       // abre só visualizando (lápis pra editar)
  onClose: () => void;
};

const STATUSES: ReservaStatus[] = ["pendente", "confirmada", "chegou", "no_show", "cancelada"];

// Tela de VISUALIZAÇÃO da reserva (read-only, sem caixas de formulário).
function ResumoReserva({ clienteNome, clienteTelefone, data, horario, pessoas, mesas, status, eventoNome, ocasiao, observacoes, divergencias, pagamento }: {
  clienteNome: string; clienteTelefone?: string; data: string; horario: string; pessoas: number; mesas: { nome: string; alta: boolean }[]; status: ReservaStatus;
  eventoNome?: string; ocasiao?: string; observacoes?: string; divergencias?: { campo: string; app: string; getin: string }[];
  pagamento?: { pago: boolean; forma?: string; valor?: number; ajusteTipo?: "cheio" | "desconto" | "acrescimo" | "cortesia"; ajusteValor?: number; comprovanteUrl?: string };
}) {
  const fmtR = (n: number) => (n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const Campo = ({ label, children }: { label: string; children: ReactNode }) => (
    <div><div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">{label}</div><div className="text-sm text-gray-800 dark:text-gray-100">{children}</div></div>
  );
  const Ic = RESERVA_STATUS_LUCIDE[status];
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-bold text-[16px] text-gray-900 dark:text-gray-100 truncate">{clienteNome || "—"}</div>
          {clienteTelefone && <div className="text-xs text-gray-500 inline-flex items-center gap-1 mt-0.5"><Phone size={11} /> {clienteTelefone}</div>}
        </div>
        <span className="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 inline-flex items-center gap-1"><Ic size={12} /> {RESERVA_STATUS_LABEL[status]}</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-xl bg-gray-50 dark:bg-gray-800/40 p-3">
        <Campo label="Data"><span className="tabular-nums">{fmtBR(data)}</span></Campo>
        <Campo label="Horário"><span className="tabular-nums">{horario}</span></Campo>
        <Campo label="Pessoas">{pessoas}</Campo>
        {mesas.length > 0 && <Campo label={mesas.length > 1 ? "Mesas" : "Mesa"}>
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            {mesas.map((m, i) => (
              <span key={i} className="inline-flex items-center gap-1">
                {m.alta ? <Wine size={13} className="text-indigo-500" /> : <Armchair size={13} className="text-gray-400" />}
                {m.nome}
              </span>
            ))}
          </span>
        </Campo>}
        {eventoNome && <Campo label="Evento">{eventoNome}</Campo>}
        {ocasiao && <Campo label="Ocasião">{ocasiao}</Campo>}
      </div>
      {observacoes && <Campo label="Observações">{observacoes}</Campo>}
      {divergencias && divergencias.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/20 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 mb-1.5 inline-flex items-center gap-1.5"><TriangleAlert size={12} /> Editado aqui — difere do GetIn</div>
          <div className="space-y-1">
            {divergencias.map((d) => (
              <div key={d.campo} className="grid grid-cols-[72px_1fr] gap-2 text-[12px]">
                <div className="text-amber-700/80 dark:text-amber-400/80 font-semibold">{d.campo}</div>
                <div className="min-w-0"><span className="text-gray-900 dark:text-gray-100 font-medium">{d.app}</span><span className="text-gray-400"> · GetIn: </span><span className="text-gray-500 line-through">{d.getin}</span></div>
              </div>
            ))}
          </div>
        </div>
      )}
      {pagamento && (
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">Pagamento</div>
          <div className="flex items-center gap-2 flex-wrap text-sm">
            {pagamento.ajusteTipo === "cortesia" ? (
              <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 dark:bg-violet-950/30 dark:text-violet-300">Cortesia</span>
            ) : (
              <>
                {pagamento.pago
                  ? <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">Pago</span>
                  : <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">Pendente</span>}
                {pagamento.valor != null && <span className="font-semibold tabular-nums">{fmtR(pagamento.valor)}</span>}
                {pagamento.forma && <span className="text-gray-400">· {pagamento.forma}</span>}
              </>
            )}
          </div>
          {(pagamento.ajusteTipo === "desconto" || pagamento.ajusteTipo === "acrescimo") && pagamento.ajusteValor ? (
            <div className="text-[11px] text-gray-500 mt-1">{pagamento.ajusteTipo === "desconto" ? "Desconto" : "Acréscimo"} de {fmtR(pagamento.ajusteValor)} sobre o sugerido</div>
          ) : null}
          {pagamento.comprovanteUrl && <a href={pagamento.comprovanteUrl} target="_blank" rel="noreferrer" className="text-[12px] text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 mt-1.5"><FileText size={12} /> ver comprovante</a>}
        </div>
      )}
    </div>
  );
}

export function ReservaModal({ reserva, defaultData, clientes, mesas, saloes, reservasRestaurante, restaurantId, evento, startReadOnly, onClose }: Props) {
  const { pessoa: me } = useAuth();
  const isNew = !reserva;
  const evId = evento?.id ?? reserva?.eventoId ?? null;
  const [editing, setEditing] = useState(isNew ? true : !startReadOnly);

  // Reserva nova de evento já abre na data do evento (não no dia atual).
  const [data, setData] = useState(reserva?.data || evento?.dataInicio || defaultData || todayYmd());
  const [horario, setHorario] = useState(reserva?.horario || evento?.horarioPadrao || "20:00");
  const [pessoas, setPessoas] = useState(String(reserva?.pessoas || 2));
  // Pagamento (eventos)
  const pagIni = reserva?.pagamento;
  const [pago, setPago] = useState(!!pagIni?.pago);
  const [formaPg, setFormaPg] = useState(pagIni?.forma || "pix");
  const [ajusteTipo, setAjusteTipo] = useState<"cheio" | "desconto" | "acrescimo" | "cortesia">(pagIni?.ajusteTipo || "cheio");
  const [valorPg, setValorPg] = useState(pagIni?.valor != null ? fmtCents(Math.round(pagIni.valor * 100)) : "");   // modo "cheio" (manual)
  const [ajusteValor, setAjusteValor] = useState(pagIni?.ajusteValor != null ? fmtCents(Math.round(pagIni.ajusteValor * 100)) : "");
  const [compFile, setCompFile] = useState<File | null>(null);
  const valorTocado = useRef(pagIni?.valor != null && (pagIni?.ajusteTipo ?? "cheio") === "cheio");
  // Cliente
  const [clienteId, setClienteId] = useState<string | null>(reserva?.clienteId ?? null);
  const [clienteNome, setClienteNome] = useState(reserva?.clienteNomeSnapshot || "");
  const [clienteTelefone, setClienteTelefone] = useState(reserva?.clienteTelefoneSnapshot || "");
  const [showSearch, setShowSearch] = useState(false);
  const [searchCliente, setSearchCliente] = useState("");
  const [novoClienteOpen, setNovoClienteOpen] = useState(false);
  // Mesa(s) — pode unir várias numa reserva (ex: 15+16+17 pra um grupo)
  const [mesaIds, setMesaIds] = useState<string[]>(() => reservaMesaIds(reserva));
  // Outros
  const [observacoes, setObservacoes] = useState(reserva?.observacoes || "");
  // Evento: a "ocasião" é o próprio nome do evento (campo fica oculto).
  const [ocasiao, setOcasiao] = useState(reserva?.ocasiao || (evId ? (evento?.nome || "") : ""));
  const [status, setStatus] = useState<ReservaStatus>(reserva?.status || "pendente");
  const [motivoCancel, setMotivoCancel] = useState(reserva?.motivoCancelamento || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  // GetIn: se a equipe editar, o app vira a fonte (sync não sobrescreve).
  // "Adotar GetIn" limpa a flag pra voltar a seguir o GetIn.
  const ehGetin = reserva?.origem === "getin" || !!reserva?.externoId;
  const [reverterGetin, setReverterGetin] = useState(false);
  // Mesclar com outra reserva do mesmo dia (duplicata)
  const [mesclarOpen, setMesclarOpen] = useState(false);
  const [mesclarAlvo, setMesclarAlvo] = useState<Reserva | null>(null);
  const [mesclarPax, setMesclarPax] = useState("");
  // Reservas do MESMO DIA da data selecionada no modal — reage quando a data
  // muda (ex.: reserva nova de evento que cai noutro dia). É a base pra
  // detectar mesa ocupada e sugerir mesclagem.
  const reservasMesmoDia = useMemo(() => reservasRestaurante.filter((r) => r.data === data), [reservasRestaurante, data]);
  const candidatosMesclar = useMemo(() => reservasMesmoDia.filter((r) => r.id !== reserva?.id && r.status !== "cancelada"), [reservasMesmoDia, reserva]);

  // Sincroniza nome quando seleciona cliente da lista
  function selecionarCliente(c: Cliente) {
    setClienteId(c.id);
    setClienteNome(c.nome);
    setClienteTelefone(c.telefone || "");
    setShowSearch(false);
    setSearchCliente("");
  }

  function limparCliente() {
    setClienteId(null);
  }

  // Sugestões de busca
  const clientesFiltered = useMemo(() => {
    if (!searchCliente.trim()) return clientes.slice(0, 50);
    const s = searchCliente.toLowerCase();
    return clientes.filter(c =>
      c.nome.toLowerCase().includes(s) ||
      (c.telefone || "").toLowerCase().includes(s) ||
      (c.email || "").toLowerCase().includes(s)
    ).slice(0, 50);
  }, [clientes, searchCliente]);

  // Mesas OCUPADAS por outras reservas ativas em janela de ±2h do horário.
  // Essas ficam bloqueadas pra seleção (não dá pra unir uma mesa já em uso).
  const mesasOcupadas = useMemo(() => {
    const s = new Set<string>();
    if (!horario) return s;
    const [h, m] = horario.split(":").map(Number);
    const inicio = h * 60 + m - 120; // 2h antes
    const fim = h * 60 + m + 120;    // 2h depois
    for (const r of reservasMesmoDia) {
      if (r.id === reserva?.id) continue;
      if (r.status === "cancelada" || r.status === "no_show") continue;
      const [rh, rm] = (r.horario || "00:00").split(":").map(Number);
      const rmin = rh * 60 + rm;
      if (rmin < inicio || rmin > fim) continue;
      for (const id of reservaMesaIds(r)) s.add(id);
    }
    return s;
  }, [horario, reservasMesmoDia, reserva?.id]);

  // Mesas bloqueadas NESTE evento (layout/restrições) — não podem ser escolhidas.
  const evBloqueadas = useMemo(() => new Set(evento?.mesasBloqueadas || []), [evento]);
  // Mesas COMUNITÁRIAS do evento — aceitam várias reservas (nunca "ocupadas").
  const coletivasIds = useMemo(() => new Set((evento?.mesasExtras || []).filter((e) => e.coletiva).map((e) => e.id)), [evento]);

  function toggleMesa(id: string) {
    if (!mesaIds.includes(id) && !coletivasIds.has(id) && (mesasOcupadas.has(id) || evBloqueadas.has(id))) return; // indisponível
    setMesaIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }

  const pessoasNum = parseInt(pessoas, 10) || 0;
  // Base sugerida do evento = pessoas × valor por pessoa (em centavos).
  const baseCents = evento?.valorPorPessoa && pessoasNum > 0 ? Math.round(pessoasNum * evento.valorPorPessoa * 100) : 0;
  // Mudar o nº de pessoas re-sugere o valor na hora (mesmo que já tenha sido
  // editado) — mantém o valor na abertura da reserva já existente.
  const prevPessoas = useRef(pessoasNum);
  useEffect(() => {
    if (prevPessoas.current !== pessoasNum) {
      prevPessoas.current = pessoasNum;
      valorTocado.current = false;
    }
  }, [pessoasNum]);
  // No modo "cheio" (valor manual), sugere a base até o usuário editar.
  useEffect(() => {
    if (!evId || ajusteTipo !== "cheio" || valorTocado.current) return;
    if (baseCents > 0) setValorPg(fmtCents(baseCents));
  }, [evId, ajusteTipo, baseCents]);
  // Valor final cobrado (centavos) conforme o modo escolhido.
  const ajusteCents = parseCents(ajusteValor);
  const valorFinalCents =
    ajusteTipo === "cortesia" ? 0 :
    ajusteTipo === "desconto" ? Math.max(0, baseCents - ajusteCents) :
    ajusteTipo === "acrescimo" ? baseCents + ajusteCents :
    parseCents(valorPg);   // cheio (manual)
  // Pool de mesas do seletor: as do restaurante + as EXTRA do evento (se houver).
  const mesasPool = useMemo<Mesa[]>(() => {
    const ex = evento?.mesasExtras || [];
    if (!ex.length) return mesas;
    return [...mesas, ...ex.map((e) => ({ id: e.id, restaurantId, nome: e.nome, capacidade: e.capacidade, tipoMesa: e.tipoMesa, salaoId: e.salaoId ?? undefined, ativa: true, ordem: 9999 } as Mesa))];
  }, [mesas, evento, restaurantId]);
  // Mesas selecionadas, na ordem de seleção; capacidade é a SOMA delas.
  const mesasSel = useMemo(
    () => mesaIds.map(id => mesasPool.find(m => m.id === id)).filter((m): m is Mesa => !!m),
    [mesaIds, mesasPool],
  );
  const capacidadeTotal = mesasSel.reduce((s, m) => s + (m.capacidade || 0), 0);
  const capacidadeOk = mesaIds.length === 0 || capacidadeTotal >= pessoasNum;

  // Divergências entre o que está no app e o que vem do GetIn (só quando a
  // reserva foi editada localmente e o GetIn tem um valor diferente).
  const snap = reserva?.getinSnapshot;
  const divergencias = useMemo(() => {
    if (!ehGetin || !reserva?.editadoLocalEm || !snap) return [];
    const out: { campo: string; app: string; getin: string }[] = [];
    const add = (campo: string, app: string, getin: string) => {
      const a = (app || "").trim(), g = (getin || "").trim();
      if (g && a !== g) out.push({ campo, app: a || "—", getin: g });
    };
    add("Nome", clienteNome, snap.clienteNomeSnapshot || "");
    add("Telefone", clienteTelefone.replace(/\D/g, ""), (snap.clienteTelefoneSnapshot || "").replace(/\D/g, ""));
    add("Data", data ? fmtBR(data) : "", snap.data ? fmtBR(snap.data) : "");
    add("Horário", horario, snap.horario || "");
    add("Pessoas", String(pessoasNum), snap.pessoas != null ? String(snap.pessoas) : "");
    add("Mesa", mesasSel.map((m) => m.nome).join(", "), snap.mesaNomeSnapshot || "");
    add("Observações", observacoes, snap.observacoes || "");
    return out;
  }, [ehGetin, reserva?.editadoLocalEm, snap, clienteNome, clienteTelefone, data, horario, pessoasNum, mesasSel, observacoes]);

  // Preenche o form com os valores do GetIn e marca pra "voltar a seguir o GetIn".
  function adotarGetin() {
    if (!snap) return;
    if (snap.clienteNomeSnapshot) setClienteNome(snap.clienteNomeSnapshot);
    if (snap.clienteTelefoneSnapshot) setClienteTelefone(snap.clienteTelefoneSnapshot);
    if (snap.data) setData(snap.data);
    if (snap.horario) setHorario(snap.horario);
    if (snap.pessoas != null) setPessoas(String(snap.pessoas));
    if (snap.observacoes != null) setObservacoes(snap.observacoes);
    setReverterGetin(true);
  }

  // Mesas ativas, ordenadas por setor/nome
  const mesasOrdenadas = useMemo(() => {
    return [...mesasPool]
      .filter(m => m.ativa)
      .sort((a, b) => (a.setor || "").localeCompare(b.setor || "") || a.nome.localeCompare(b.nome));
  }, [mesasPool]);

  // Mesas AGRUPADAS por salão (inclui os salões criados só pra este evento).
  const gruposMesas = useMemo(() => {
    const salById = new Map<string, { id: string; nome: string; ordem?: number }>();
    for (const s of (saloes || [])) salById.set(s.id, s);
    for (const s of (evento?.saloesExtras || [])) salById.set(s.id, { id: s.id, nome: s.nome, ordem: 9000 });
    const map = new Map<string, { salao?: { id: string; nome: string; ordem?: number }; mesas: Mesa[] }>();
    for (const m of mesasOrdenadas) {
      const key = m.salaoId || "__sem__";
      if (!map.has(key)) map.set(key, { salao: m.salaoId ? salById.get(m.salaoId) : undefined, mesas: [] });
      map.get(key)!.mesas.push(m);
    }
    return [...map.values()].sort((a, b) => {
      if (!a.salao) return 1;
      if (!b.salao) return -1;
      return (a.salao.ordem ?? 999) - (b.salao.ordem ?? 999) || a.salao.nome.localeCompare(b.salao.nome);
    });
  }, [mesasOrdenadas, saloes, evento]);

  async function salvar() {
    if (!clienteNome.trim()) { setErr("Cliente obrigatório (escolha cadastrado ou digite nome)"); return; }
    if (!data) { setErr("Data obrigatória"); return; }
    if (!horario) { setErr("Horário obrigatório"); return; }
    if (pessoasNum <= 0) { setErr("Quantidade de pessoas inválida"); return; }
    if (!me) return;

    setErr("");
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const nomesMesas = mesasSel.map(m => m.nome);

      // Detecta mudança de status pra timestamp
      const statusMudou = reserva?.status !== status;
      const confirmadaEm =
        statusMudou && status === "confirmada" ? now :
        reserva?.confirmadaEm;
      const chegouEm =
        statusMudou && status === "chegou" ? now :
        reserva?.chegouEm;
      const canceladaEm =
        statusMudou && status === "cancelada" ? now :
        reserva?.canceladaEm;

      // Pagamento do evento (sobe comprovante pra pasta central do evento).
      let pagamento: ReservaPagamento | undefined;
      if (evId) {
        let cId = pagIni?.comprovanteDriveId, cUrl = pagIni?.comprovanteUrl, cNome = pagIni?.comprovanteNome;
        if (compFile) {
          if (!evento?.pastaDriveId) { setErr("Configure a pasta do Drive do evento antes de anexar o comprovante."); setSaving(false); return; }
          const ext = (compFile.name.split(".").pop() || "bin").toLowerCase();
          const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 60);
          const nomeArq = `${safe(clienteNome || "reserva")}_${data}.${ext}`;
          const up = await centralUpload(evento.pastaDriveId, new File([compFile], nomeArq, { type: compFile.type }));
          cId = up.id; cUrl = up.webViewLink || cUrl; cNome = nomeArq;
        }
        const ehCortesia = ajusteTipo === "cortesia";
        pagamento = {
          pago: ehCortesia ? false : pago,
          forma: ehCortesia ? undefined : formaPg,
          valor: ehCortesia ? 0 : (valorFinalCents > 0 ? valorFinalCents / 100 : undefined),
          ajusteTipo,
          ajusteValor: (ajusteTipo === "desconto" || ajusteTipo === "acrescimo") ? ajusteCents / 100 : undefined,
          comprovanteDriveId: cId, comprovanteUrl: cUrl, comprovanteNome: cNome,
          pagoEm: (!ehCortesia && pago) ? (pagIni?.pagoEm || now) : undefined, registradoPor: me.id,
        };
      }

      // Doc principal (sem PII) — read pode ser público (contagem disponibilidade)
      const payloadReserva: Omit<Reserva, "id"> = {
        restaurantId,
        data,
        horario,
        clienteId: clienteId || null,
        eventoId: evId || null,
        pessoas: pessoasNum,
        mesaId: mesasSel[0]?.id ?? null,          // legado: 1ª mesa
        mesaNomeSnapshot: mesasSel[0]?.nome,       // legado: nome da 1ª
        mesaIds: mesaIds.length ? mesaIds : null,
        mesasNomesSnapshot: nomesMesas.length ? nomesMesas : undefined,
        status,
        confirmadaEm: confirmadaEm ?? null,
        chegouEm: chegouEm ?? null,
        canceladaEm: canceladaEm ?? null,
        motivoCancelamento: status === "cancelada" ? (motivoCancel.trim() || undefined) : reserva?.motivoCancelamento,
        registradoEm: reserva?.registradoEm || now,
        registradoPor: reserva?.registradoPor || me.id,
        atualizadoEm: now,
        // Reserva vinda do GetIn e editada aqui → marca pra que o sync NÃO
        // sobrescreva o que a equipe ajustou (o app vira a fonte). "Adotar
        // GetIn" (reverterGetin) limpa a flag → volta a seguir o GetIn.
        ...(ehGetin ? { editadoLocalEm: reverterGetin ? null : now } : {}),
      };
      // PII separada (auth-only read)
      const piiPayload = {
        restaurantId,
        data,                               // espelho p/ carregar PII por janela de data
        clienteNomeSnapshot: clienteNome.trim(),
        clienteTelefoneSnapshot: clienteTelefone.trim() || undefined,
        observacoes: observacoes.trim() || undefined,
        ocasiao: ocasiao.trim() || undefined,
        ...(pagamento ? { pagamento } : {}),
        registradoEm: reserva?.registradoEm || now,
      };

      let docId: string;
      if (isNew) {
        const newRef = await addDoc(collection(db, "reservas"), sanitizeForFirestore(payloadReserva));
        docId = newRef.id;
      } else {
        docId = reserva.id;
        await updateDoc(doc(db, "reservas", reserva.id), sanitizeForFirestore(payloadReserva));
      }
      // Sempre upsert da PII no mesmo ID
      await setDoc(doc(db, "reservasPII", docId), sanitizeForFirestore(piiPayload), { merge: true });

      // Se vinculou a um cliente cadastrado, atualiza stats dele (best-effort)
      if (clienteId) {
        const dadosCliente = clientes.find(c => c.id === clienteId);
        if (dadosCliente) {
          const ultimaVisita = status === "chegou" && (!dadosCliente.ultimaVisita || data > dadosCliente.ultimaVisita)
            ? data
            : dadosCliente.ultimaVisita;
          // best-effort — recálculo principal acontece na ClientesTab
          await updateDoc(doc(db, "clientes", clienteId), sanitizeForFirestore({
            atualizadoEm: now,
            ultimaVisita: ultimaVisita ?? null,
          }));
        }
      }

      onClose();
    } catch (e) {
      console.error(e);
      setErr(e instanceof Error ? e.message : "Erro");
    } finally {
      setSaving(false);
    }
  }

  // Mescla a reserva ATUAL com `mesclarAlvo` (duplicata do dia): une mesas,
  // mantém o pagamento pago/preenchido, soma observações, Pax escolhido na
  // hora; apaga a outra reserva (+ PII).
  async function mesclar() {
    if (!reserva || !mesclarAlvo) return;
    setSaving(true); setErr("");
    try {
      const now = new Date().toISOString();
      const outra = mesclarAlvo;
      const mesasUniao = Array.from(new Set([...reservaMesaIds(reserva), ...reservaMesaIds(outra)]));
      const mesasNomes = mesasUniao.map((id) => mesas.find((m) => m.id === id)?.nome).filter(Boolean) as string[];
      const pagA = reserva.pagamento, pagB = outra.pagamento;
      const pagamento = pagA?.pago ? pagA : pagB?.pago ? pagB : (pagA?.valor != null ? pagA : pagB?.valor != null ? pagB : (pagA || pagB));
      const obs = [reserva.observacoes, outra.observacoes].filter(Boolean).join(" · ") || undefined;
      const eventoIdFinal = reserva.eventoId || outra.eventoId || null;
      const paxFinal = parseInt(mesclarPax, 10) || reserva.pessoas || 0;
      await updateDoc(doc(db, "reservas", reserva.id), sanitizeForFirestore({
        pessoas: paxFinal,
        mesaId: mesasUniao[0] ?? null, mesaNomeSnapshot: mesasNomes[0],
        mesaIds: mesasUniao.length ? mesasUniao : null,
        mesasNomesSnapshot: mesasNomes.length ? mesasNomes : undefined,
        eventoId: eventoIdFinal, atualizadoEm: now,
      }));
      await setDoc(doc(db, "reservasPII", reserva.id), sanitizeForFirestore({
        restaurantId, observacoes: obs, ...(pagamento ? { pagamento } : {}),
      }), { merge: true });
      await deleteDoc(doc(db, "reservas", outra.id));
      try { await deleteDoc(doc(db, "reservasPII", outra.id)); } catch { /* best-effort */ }
      onClose();
    } catch (e) {
      console.error(e);
      setErr("Falha ao mesclar: " + (e instanceof Error ? e.message : "erro"));
      setSaving(false);
    }
  }

  return (
    <>
      <Modal
        title={isNew ? "+ Nova reserva" : `${editing ? "Editar reserva" : "Reserva"} — ${reserva?.clienteNomeSnapshot}`}
        onClose={onClose}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-3">
          {!editing && (
            <div className="flex justify-end -mt-1">
              <button type="button" onClick={() => setEditing(true)} className="text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-indigo-600 hover:border-indigo-300 dark:hover:border-indigo-700 inline-flex items-center gap-1.5 transition-colors"><Pencil size={13} /> Editar</button>
            </div>
          )}
          {!editing && <ResumoReserva
            clienteNome={clienteNome} clienteTelefone={clienteTelefone} data={data} horario={horario}
            pessoas={pessoasNum} mesas={mesasSel.map((m) => ({ nome: m.nome, alta: m.tipoMesa === "alta" }))} status={status}
            eventoNome={evId ? (evento?.nome || reserva?.ocasiao) : undefined} ocasiao={evId ? undefined : ocasiao}
            observacoes={observacoes}
            divergencias={divergencias}
            pagamento={evId ? { pago, forma: formaPg, valor: ajusteTipo === "cortesia" ? 0 : (valorFinalCents > 0 ? valorFinalCents / 100 : undefined), ajusteTipo, ajusteValor: ajusteCents / 100, comprovanteUrl: pagIni?.comprovanteUrl } : undefined}
          />}
          {editing && (
          <div className="space-y-3">
          {/* Divergência com o GetIn (reserva editada localmente) */}
          {divergencias.length > 0 && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/20 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-[12px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 inline-flex items-center gap-1.5"><TriangleAlert size={13} /> Editado aqui — difere do GetIn</div>
                <button type="button" onClick={adotarGetin} className="shrink-0 text-[11px] font-semibold px-2 py-1 rounded-lg border border-amber-400 dark:border-amber-700 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/30">Adotar versão do GetIn</button>
              </div>
              <div className="mt-2 space-y-1">
                {divergencias.map((d) => (
                  <div key={d.campo} className="grid grid-cols-[72px_1fr] gap-2 text-[12px]">
                    <div className="text-amber-700/80 dark:text-amber-400/80 font-semibold">{d.campo}</div>
                    <div className="min-w-0">
                      <span className="text-gray-900 dark:text-gray-100 font-medium">{d.app}</span>
                      <span className="text-gray-400"> · GetIn: </span>
                      <span className="text-gray-500 line-through">{d.getin}</span>
                    </div>
                  </div>
                ))}
              </div>
              {reverterGetin && <div className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">Ao salvar, volta a seguir o GetIn (as próximas sincronizações atualizam esta reserva).</div>}
            </div>
          )}
          {/* Cliente */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 block mb-1">
              Cliente *
            </label>
            {clienteId ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/20">
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-indigo-900 dark:text-indigo-200 truncate">{clienteNome}</div>
                  {clienteTelefone && <div className="text-xs text-indigo-700 dark:text-indigo-400 truncate inline-flex items-center gap-1"><Phone size={11} /> {clienteTelefone}</div>}
                </div>
                <Button variant="secondary" size="sm" onClick={limparCliente}>↻ Trocar</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex gap-2 flex-wrap">
                  <Input
                    value={clienteNome}
                    onChange={(e) => setClienteNome(e.target.value)}
                    placeholder="Nome do cliente (digite ou busque)"
                    onFocus={() => setShowSearch(true)}
                    className="flex-1 min-w-[160px]"
                  />
                  <Button variant="secondary" onClick={() => setShowSearch(s => !s)}><span className="inline-flex items-center gap-1.5"><Search size={15} /> Buscar</span></Button>
                  <Button variant="secondary" onClick={() => setNovoClienteOpen(true)}>+ Novo</Button>
                </div>
                {!clienteId && (
                  <Input
                    value={clienteTelefone}
                    onChange={(e) => setClienteTelefone(e.target.value)}
                    placeholder="Telefone (opcional)"
                  />
                )}
                {showSearch && (
                  <div className="border border-gray-200 dark:border-gray-800 rounded-lg max-h-[200px] overflow-y-auto bg-white dark:bg-gray-900">
                    <Input
                      autoFocus
                      value={searchCliente}
                      onChange={(e) => setSearchCliente(e.target.value)}
                      placeholder="Buscar cadastrado por nome / telefone..."
                      className="m-2 sticky top-0"
                    />
                    {clientesFiltered.length === 0 ? (
                      <div className="p-3 text-center text-xs text-gray-500">Nenhum cadastrado.</div>
                    ) : clientesFiltered.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => selecionarCliente(c)}
                        className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800/50 border-b border-gray-100 dark:border-gray-800 last:border-b-0"
                      >
                        <div className="text-sm font-medium">{c.nome}</div>
                        <div className="text-[11px] text-gray-500">
                          {c.telefone && <><Phone size={11} className="inline align-[-1px]" /> {c.telefone}</>}
                          {c.tags && c.tags.length > 0 && <> · <Tag size={11} className="inline align-[-1px]" /> {c.tags.join(", ")}</>}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Data + horário + pessoas */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <DateField label="Data *" value={data} onChange={(e) => setData(e.target.value)} className="col-span-2 sm:col-span-1" />
            <Input label="Horário *" type="time" value={horario} onChange={(e) => setHorario(e.target.value)} />
            <Input label="Pessoas *" type="number" min={1} value={pessoas} onChange={(e) => setPessoas(e.target.value)} />
          </div>

          {/* Mesa(s) — pode unir várias numa reserva */}
          <div>
            <div className="flex items-baseline justify-between">
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">
                Mesa(s) <span className="font-normal text-gray-400">— toque pra unir várias</span>
              </label>
              {mesaIds.length > 0 && (
                <span className="text-[11px] text-gray-500">
                  {mesaIds.length} mesa(s) · capacidade <Users size={12} className="inline align-[-2px]" /> {capacidadeTotal}
                </span>
              )}
            </div>
            <div className="mt-1 space-y-2.5">
              {gruposMesas.map((g, gi) => (
                <div key={g.salao?.id || `sem-${gi}`}>
                  <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">{g.salao?.nome || "Sem salão"}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {g.mesas.map(m => {
                      const sel = mesaIds.includes(m.id);
                      const ehColetiva = coletivasIds.has(m.id);   // comunitária: nunca ocupada/bloqueada
                      const bloqueada = evBloqueadas.has(m.id) && !sel && !ehColetiva;   // bloqueada neste evento
                      const ocupada = mesasOcupadas.has(m.id) && !sel && !ehColetiva;
                      const indisponivel = ocupada || bloqueada;
                      const alta = m.tipoMesa === "alta";   // altura POR MESA
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => toggleMesa(m.id)}
                          disabled={indisponivel}
                          title={bloqueada ? "Mesa bloqueada neste evento" : ocupada ? "Mesa já reservada nesse horário" : `${alta ? "Mesa alta/bar · " : ""}${g.salao?.nome || m.setor || ""}` || undefined}
                          className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors ${
                            sel
                              ? "border-indigo-500 bg-indigo-600 text-white font-semibold"
                              : bloqueada
                                ? "border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/20 text-rose-500 line-through cursor-not-allowed"
                                : ocupada
                                  ? "border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 text-gray-400 line-through cursor-not-allowed"
                                  : "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 hover:border-indigo-400"
                          }`}
                        >
                          {alta ? <Wine size={12} className="inline align-[-2px] mr-0.5" /> : <Armchair size={12} className="inline align-[-2px] mr-0.5" />}{m.nome} · <Users size={12} className="inline align-[-2px]" />{m.capacidade}{ehColetiva ? " · comunitária" : bloqueada ? " · bloqueada" : ocupada ? " · ocupada" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {mesasOrdenadas.length === 0 && (
                <span className="text-xs text-gray-400">Nenhuma mesa cadastrada. Configure em Mesas.</span>
              )}
            </div>
            {mesaIds.length === 0 && (
              <div className="text-[11px] text-gray-400 mt-1">Sem mesa designada — pode confirmar na chegada.</div>
            )}
            {!capacidadeOk && (
              <div className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                <TriangleAlert size={13} className="inline align-[-2px] mr-1" />Capacidade somada das mesas ({capacidadeTotal}) é menor que a reserva de {pessoasNum} pessoa(s). Dá pra criar mesmo assim.
              </div>
            )}
          </div>

          {/* Ocasião + observações — ocasião some em reserva de evento (usa o nome do evento) */}
          {!evId && (
            <Input
              label="Ocasião"
              value={ocasiao}
              onChange={(e) => setOcasiao(e.target.value)}
              placeholder="ex: Aniversário, Almoço de negócios"
            />
          )}
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Observações</label>
            <textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              rows={2}
              placeholder="ex: alergia a frutos do mar, preferência por mesa próxima da janela..."
              className="w-full mt-1 px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 resize-y"
            />
          </div>

          {/* Pagamento (reserva de evento) */}
          {evId && (
            <div className="border-t border-gray-200 dark:border-gray-800 pt-3">
              <div className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 mb-2 inline-flex items-center gap-1.5"><CalendarHeart size={13} className="text-indigo-500" /> Pagamento {evento?.nome ? <>· <span className="text-indigo-600 dark:text-indigo-300 normal-case">{evento.nome}</span></> : null}</div>
              {/* Cortesia não é "pago/pendente" nem tem forma de pagamento. */}
              {ajusteTipo !== "cortesia" && (
                <>
                  <label className="flex items-center gap-2 mb-2 text-sm font-semibold">
                    <input type="checkbox" checked={pago} onChange={(e) => setPago(e.target.checked)} className="accent-emerald-600" />
                    {pago ? "Pago ✓" : "Ainda não pago"}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Forma de pagamento</label>
                      <select value={formaPg} onChange={(e) => setFormaPg(e.target.value)} className="w-full mt-1 h-10 px-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm">
                        {FORMAS_PG.map((f) => <option key={f} value={f}>{FORMA_PG_LABEL[f]}</option>)}
                      </select>
                    </div>
                  </div>
                </>
              )}

              {/* Valor do evento: cheio / desconto / acréscimo / cortesia */}
              <div className="mt-3">
                <label className="text-xs font-semibold text-gray-600 dark:text-gray-400 block">Valor{evento?.valorPorPessoa ? ` · sugerido ${pessoasNum}× R$ ${fmtCents(Math.round(evento.valorPorPessoa * 100))} = R$ ${fmtCents(baseCents)}` : ""}</label>
                <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                  {([["cheio", "Valor"], ["desconto", "Desconto"], ["acrescimo", "Acréscimo"], ["cortesia", "Cortesia"]] as const).map(([v, lbl]) => (
                    <button key={v} type="button" onClick={() => { setAjusteTipo(v); if (v === "cheio") valorTocado.current = false; }}
                      className={`h-9 rounded-lg text-xs font-semibold border ${ajusteTipo === v ? "bg-indigo-50 border-indigo-300 text-indigo-700 dark:bg-indigo-900/20 dark:border-indigo-700 dark:text-indigo-200" : "bg-white border-gray-300 text-gray-600 dark:bg-gray-900 dark:border-gray-700 dark:text-gray-300"}`}>{lbl}</button>
                  ))}
                </div>
                {ajusteTipo === "cheio" && (
                  <div className="relative mt-2">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">R$</span>
                    <input value={valorPg} onChange={(e) => { valorTocado.current = true; const d = e.target.value.replace(/\D/g, ""); setValorPg(d ? fmtCents(parseInt(d, 10)) : ""); }} inputMode="numeric" placeholder="0,00" className="w-full h-10 pl-8 pr-2 text-right rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm" />
                  </div>
                )}
                {(ajusteTipo === "desconto" || ajusteTipo === "acrescimo") && (
                  <>
                    <div className="relative mt-2">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">R$</span>
                      <input value={ajusteValor} onChange={(e) => { const d = e.target.value.replace(/\D/g, ""); setAjusteValor(d ? fmtCents(parseInt(d, 10)) : ""); }} inputMode="numeric" placeholder={ajusteTipo === "desconto" ? "desconto em R$" : "acréscimo em R$"} className="w-full h-10 pl-8 pr-2 text-right rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm" />
                    </div>
                    <div className="text-sm font-semibold text-right mt-1.5 tabular-nums">Total: R$ {fmtCents(valorFinalCents)}</div>
                  </>
                )}
                {ajusteTipo === "cortesia" && (
                  <div className="mt-2 text-sm text-violet-700 dark:text-violet-300 font-semibold rounded-lg bg-violet-50 dark:bg-violet-950/20 px-3 py-2">Cortesia — sem cobrança (R$ 0,00)</div>
                )}
              </div>
              <div className="mt-2">
                <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Comprovante</label>
                <input type="file" accept="image/*,application/pdf" onChange={(e) => setCompFile(e.target.files?.[0] || null)} className="block w-full text-[12px] mt-1" />
                {compFile && <div className="text-[11px] text-gray-600 dark:text-gray-300 mt-1 inline-flex items-center gap-1"><FileText size={12} /> {compFile.name}</div>}
                {!compFile && pagIni?.comprovanteUrl && <a href={pagIni.comprovanteUrl} target="_blank" rel="noreferrer" className="text-[12px] text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 mt-1"><FileText size={12} /> ver comprovante atual</a>}
                {!evento?.pastaDriveId && <div className="text-[11px] text-amber-600 mt-1">Evento sem pasta do Drive — configure na aba Eventos pra anexar comprovante.</div>}
              </div>
            </div>
          )}

          {/* Status */}
          <div className="border-t border-gray-200 dark:border-gray-800 pt-3">
            <label className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 block mb-1">Status</label>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {STATUSES.map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatus(s)}
                  className={`px-2 py-1.5 text-xs rounded-lg border transition-colors ${
                    status === s
                      ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-medium"
                      : "border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50"
                  }`}
                >
                  {(() => { const Ic = RESERVA_STATUS_LUCIDE[s]; return <span className="inline-flex items-center gap-1"><Ic size={12} /> {RESERVA_STATUS_LABEL[s]}</span>; })()}
                </button>
              ))}
            </div>
            {status === "cancelada" && (
              <Input
                label="Motivo do cancelamento"
                value={motivoCancel}
                onChange={(e) => setMotivoCancel(e.target.value)}
                placeholder="ex: cliente avisou que não vem"
                className="mt-2"
              />
            )}
          </div>

          {!isNew && candidatosMesclar.length > 0 && (
            <div className="border-t border-gray-200 dark:border-gray-800 pt-3">
              {!mesclarOpen ? (
                <button type="button" onClick={() => setMesclarOpen(true)} className="text-[12px] font-semibold text-gray-500 hover:text-indigo-600 dark:hover:text-indigo-400 inline-flex items-center gap-1.5"><GitMerge size={13} /> Mesclar com outra reserva do dia</button>
              ) : (
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/10 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-[12px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5"><GitMerge size={13} /> Mesclar reservas</div>
                    <button type="button" onClick={() => { setMesclarOpen(false); setMesclarAlvo(null); }} className="text-gray-400 hover:text-gray-600"><X size={14} /></button>
                  </div>
                  {!mesclarAlvo ? (
                    <>
                      <div className="text-[12px] text-gray-500">Escolha a reserva do dia pra juntar nesta (a outra será apagada):</div>
                      <div className="space-y-1">
                        {candidatosMesclar.map((r) => (
                          <button key={r.id} type="button" onClick={() => { setMesclarAlvo(r); setMesclarPax(String(Math.max(pessoasNum, r.pessoas || 0))); }} className="w-full text-left text-[13px] bg-white dark:bg-gray-900 rounded-lg px-2.5 py-1.5 border border-gray-100 dark:border-gray-800 hover:border-indigo-300 dark:hover:border-indigo-700">
                            <span className="font-medium text-gray-900 dark:text-gray-100">{r.clienteNomeSnapshot || "—"}</span>
                            <span className="text-gray-400 text-[12px]"> · {r.horario} · {r.pessoas} pax{r.mesasNomesSnapshot?.length ? ` · ${r.mesasNomesSnapshot.join(", ")}` : ""}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-[13px] text-gray-700 dark:text-gray-200">Juntar <b>{mesclarAlvo.clienteNomeSnapshot || "—"}</b> ({mesclarAlvo.pessoas} pax) nesta reserva (<b>{clienteNome || "—"}</b>, {pessoasNum} pax). Mesas são unidas e a outra é apagada.</div>
                      <div className="flex items-end gap-2">
                        <div><label className="text-[11px] font-semibold text-gray-600 dark:text-gray-400">Pax final</label><input value={mesclarPax} onChange={(e) => setMesclarPax(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className="w-24 mt-1 h-9 px-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-center tabular-nums" /></div>
                        <div className="flex-1" />
                        <Button variant="secondary" size="sm" onClick={() => setMesclarAlvo(null)}>Voltar</Button>
                        <Button size="sm" onClick={() => void mesclar()} disabled={saving}>{saving ? "..." : "Mesclar"}</Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {err && <div className="text-sm text-rose-600">{err}</div>}
          </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-800">
            {editing ? (
              <>
                <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                <Button onClick={salvar} disabled={saving}>
                  {saving ? "Salvando..." : isNew ? "Criar reserva" : "Salvar"}
                </Button>
              </>
            ) : (
              <Button variant="secondary" onClick={onClose}>Fechar</Button>
            )}
          </div>
        </div>
      </Modal>

      {novoClienteOpen && (
        <ClienteModal
          cliente={null}
          restaurantId={restaurantId}
          onClose={() => setNovoClienteOpen(false)}
          onCreated={(id, nome) => {
            setClienteId(id);
            setClienteNome(nome);
            setShowSearch(false);
          }}
        />
      )}
    </>
  );
}
