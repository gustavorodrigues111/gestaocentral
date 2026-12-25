import { useEffect, useRef, useState } from "react";
import { DateField } from "../../core/ui/DateField";
import { TriangleAlert, CalendarDays, Scissors, Ticket } from "lucide-react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { Button } from "../../core/ui/Button";
import { Input } from "../../core/ui/Input";
import type {
  ExcecaoHorarioSite, HorarioFuncionamentoDia, Salao,
  SiteConfig, SlotReserva,
} from "../../core/types";
import { useSiteConfig } from "./useSiteConfig";
import { buscarFeriadosProximos, type FeriadoBR } from "./feriadosHelper";
import { GoogleSyncBanner } from "./GoogleSyncBanner";

type Props = {
  rid: string;
  nomeRestaurante: string;
  podeEditar: boolean;
};

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
// Ordem visual da semana: começa segunda (1) e termina domingo (0).
// Convenção BR/europeia, mais natural pra restaurante (semana operacional).
const ORDEM_SEMANA = [1, 2, 3, 4, 5, 6, 0] as const;

// Tab Horários: edita horário semanal padrão + lista de exceções pontuais.
// Os dados aqui são lidos pelo site público AND pelo módulo Reservas
// (mesma fonte da verdade — quando você adiciona exceção "fechado em 25/12",
// Reservas bloqueia automaticamente).
export function HorariosTab({ rid, nomeRestaurante, podeEditar }: Props) {
  const { pessoa: me } = useAuth();
  const { config: cfgRemoto, loading, erro, save } = useSiteConfig(rid, nomeRestaurante);
  const [horarios, setHorarios] = useState<HorarioFuncionamentoDia[]>([]);
  const [excecoes, setExcecoes] = useState<ExcecaoHorarioSite[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Salões ativos do restaurante — usado pra editar slots de reserva na
  // exceção. Carrega assim que entra na aba (não exige hasReservas estar
  // ligado pra carregar; só pra exibir a UI).
  const [saloes, setSaloes] = useState<Salao[]>([]);
  useEffect(() => {
    const q = query(collection(db, "saloes"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Salao)
        .filter(s => s.ativo)
        .sort((a, b) => (a.ordem ?? 999) - (b.ordem ?? 999));
      setSaloes(list);
    });
    return () => unsub();
  }, [rid]);
  const hasReservasFeature = !!cfgRemoto?.features?.hasReservas;

  // Exceção sendo criada
  const [nova, setNova] = useState<{
    data: string;
    fechado: boolean;
    // Múltiplos turnos (ex: feriado só com almoço quando semana tem almoço+jantar)
    turnosNova: { abre: string; fecha: string }[];
    motivo: string;
    // Reservas nessa data:
    //  - "padrao"  → herda janela semanal (se fechado, sem reservas)
    //  - "sem"     → sem reservas mesmo (slotsReservaCustom = [])
    //  - "custom"  → usa slotsCustom definidos abaixo
    reservaModo: "padrao" | "sem" | "custom";
    slotsCustom: SlotReserva[];
  }>({
    data: "", fechado: false,
    turnosNova: [{ abre: "19:00", fecha: "23:00" }],
    motivo: "",
    reservaModo: "padrao", slotsCustom: [],
  });

  useEffect(() => {
    if (cfgRemoto) {
      setHorarios(cfgRemoto.horarios);
      setExcecoes(cfgRemoto.excecoes || []);
    }
  }, [cfgRemoto]);

  // Feriados sugeridos (BrasilAPI nacionais + tabela estadual por UF do
  // restaurante, próximos 6 meses, cache 24h em localStorage)
  const ufRestaurante = cfgRemoto?.endereco?.uf;
  const [feriados, setFeriados] = useState<FeriadoBR[]>([]);
  const [feriadosErro, setFeriadosErro] = useState<string | null>(null);
  useEffect(() => {
    let cancelado = false;
    buscarFeriadosProximos(ufRestaurante, 6)
      .then(list => { if (!cancelado) setFeriados(list); })
      .catch(e => { if (!cancelado) setFeriadosErro(e?.message || "Erro ao buscar feriados"); });
    return () => { cancelado = true; };
  }, [ufRestaurante]);

  // Ref pro form de criação de exceção — usado pra scroll quando o user
  // clica num feriado da lista de sugestões.
  const novaExcecaoRef = useRef<HTMLDivElement>(null);

  // Click num feriado sugerido NÃO salva direto — apenas pré-preenche o
  // form de "Nova exceção" com data + motivo. User decide aberto/fechado,
  // turnos e reservas antes de salvar.
  //
  // Default herda do horário padrão daquele dia da semana:
  //   - Dia normalmente fechado → exceção começa fechada
  //   - Dia normalmente aberto  → exceção começa aberta com os MESMOS
  //                                turnos do horário padrão (assim
  //                                feriados em dia útil viram "aberto
  //                                no horário normal" se o user quiser).
  //
  // Reservas continuam em modo "padrão" (herda janela semanal) — user
  // decide se quer customizar.
  function abrirEdicaoFeriado(f: FeriadoBR) {
    if (excecoes.some(e => e.data === f.date)) return; // dedupe — já existe
    const dow = new Date(f.date + "T12:00:00").getDay();
    const horarioDia = horarios.find(h => h.dia === dow);
    const fechadoNoDia = !horarioDia || horarioDia.fechado;
    const turnosHerdados = horarioDia && !horarioDia.fechado && horarioDia.turnos.length > 0
      ? horarioDia.turnos.map(t => ({ abre: t.abre, fecha: t.fecha }))
      : [{ abre: "19:00", fecha: "23:00" }];

    setNova({
      data: f.date,
      fechado: fechadoNoDia,
      turnosNova: turnosHerdados,
      motivo: f.name,
      reservaModo: "padrao",
      slotsCustom: [],
    });
    // Scroll suave pro form (defer pra dar tempo do React aplicar state)
    setTimeout(() => {
      novaExcecaoRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 50);
  }

  if (loading) return <div className="text-sm text-gray-500">Carregando...</div>;
  if (erro === "permission_denied") {
    return (
      <div className="rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 p-4 text-sm">
        <p className="font-semibold text-rose-900 dark:text-rose-200 mb-1 inline-flex items-center gap-1.5"><TriangleAlert size={14} /> Regras Firestore não publicadas</p>
        <code className="block mt-2 text-[12px] bg-white dark:bg-gray-900 px-3 py-2 rounded border">
          firebase deploy --only firestore:rules --project gestaocentral
        </code>
      </div>
    );
  }
  if (erro) return <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800 flex items-center gap-1.5"><TriangleAlert size={14} className="shrink-0" /> {erro}</div>;

  function toggleFechado(dia: number) {
    setHorarios(hs => hs.map(h => h.dia === dia ? { ...h, fechado: !h.fechado, turnos: !h.fechado ? [] : (h.turnos.length === 0 ? [{ abre: "19:00", fecha: "23:00" }] : h.turnos) } : h));
  }
  function addTurno(dia: number) {
    setHorarios(hs => hs.map(h => h.dia === dia ? { ...h, turnos: [...h.turnos, { abre: "19:00", fecha: "23:00" }] } : h));
  }
  function setTurno(dia: number, idx: number, parcial: { abre?: string; fecha?: string }) {
    setHorarios(hs => hs.map(h => h.dia === dia ? {
      ...h,
      turnos: h.turnos.map((t, i) => i === idx ? { ...t, ...parcial } : t),
    } : h));
  }
  function delTurno(dia: number, idx: number) {
    setHorarios(hs => hs.map(h => h.dia === dia ? {
      ...h,
      turnos: h.turnos.filter((_, i) => i !== idx),
      fechado: h.turnos.length <= 1,
    } : h));
  }

  function addExcecao() {
    if (!nova.data) {
      alert("Escolha a data da exceção.");
      return;
    }
    if (!me) return;
    // Resolve slotsReservaCustom conforme o modo escolhido pelo usuário
    let slotsReservaCustom: SlotReserva[] | undefined;
    if (nova.reservaModo === "sem") {
      slotsReservaCustom = [];
    } else if (nova.reservaModo === "custom") {
      // Valida slots customizados
      for (const s of nova.slotsCustom) {
        if (!/^\d{2}:\d{2}$/.test(s.horario)) {
          alert(`Horário de reserva inválido: "${s.horario || "(vazio)"}". Use HH:MM`);
          return;
        }
        if (s.salaoIds.length === 0) {
          alert(`Slot ${s.horario}: escolha pelo menos 1 salão.`);
          return;
        }
      }
      slotsReservaCustom = [...nova.slotsCustom].sort((a, b) => a.horario.localeCompare(b.horario));
    }
    const ex: ExcecaoHorarioSite = {
      id: `exc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      data: nova.data,
      fechado: nova.fechado,
      turnos: nova.fechado ? undefined : nova.turnosNova,
      slotsReservaCustom,
      motivo: nova.motivo.trim() || undefined,
      criadoEm: new Date().toISOString(),
      criadoPor: me.id,
    };
    setExcecoes(es => [...es, ex].sort((a, b) => a.data.localeCompare(b.data)));
    setNova({
      data: "", fechado: false,
      turnosNova: [{ abre: "19:00", fecha: "23:00" }],
      motivo: "",
      reservaModo: "padrao", slotsCustom: [],
    });
  }
  // Helpers de turnos da nova exceção
  function addTurnoNova() {
    setNova(n => ({ ...n, turnosNova: [...n.turnosNova, { abre: "19:00", fecha: "23:00" }] }));
  }
  function delTurnoNova(idx: number) {
    setNova(n => ({ ...n, turnosNova: n.turnosNova.filter((_, i) => i !== idx) }));
  }
  function setTurnoNova(idx: number, parcial: { abre?: string; fecha?: string }) {
    setNova(n => ({
      ...n,
      turnosNova: n.turnosNova.map((t, i) => i === idx ? { ...t, ...parcial } : t),
    }));
  }

  // Helpers pra editar slotsCustom da exceção nova
  function addSlotCustom() {
    setNova(n => ({
      ...n,
      slotsCustom: [...n.slotsCustom, { horario: "", salaoIds: saloes.map(s => s.id) }],
    }));
  }
  function removerSlotCustom(idx: number) {
    setNova(n => ({ ...n, slotsCustom: n.slotsCustom.filter((_, i) => i !== idx) }));
  }
  function updateSlotCustom(idx: number, patch: Partial<SlotReserva>) {
    setNova(n => ({
      ...n,
      slotsCustom: n.slotsCustom.map((s, i) => i === idx ? { ...s, ...patch } : s),
    }));
  }
  function toggleSalaoNoSlotCustom(idx: number, salaoId: string) {
    setNova(n => ({
      ...n,
      slotsCustom: n.slotsCustom.map((s, i) => {
        if (i !== idx) return s;
        const ja = s.salaoIds.includes(salaoId);
        return { ...s, salaoIds: ja ? s.salaoIds.filter(x => x !== salaoId) : [...s.salaoIds, salaoId] };
      }),
    }));
  }
  function delExcecao(id: string) {
    setExcecoes(es => es.filter(e => e.id !== id));
  }

  async function salvar() {
    if (!me) return;
    setSalvando(true);
    try {
      // Detecta mudanças vs estado remoto pra decidir como marcar as flags
      // de Google sync. Confirmação positiva pré-existente (= true) só é
      // PRESERVADA se o conteúdo é idêntico — qualquer mudança real reseta
      // pra false (precisa confirmar de novo no Google).
      const horariosMudaram = JSON.stringify(horarios) !== JSON.stringify(cfgRemoto?.horarios || []);

      // Pra exceções, comparamos item por item. Se o conteúdo da exceção
      // (data, turnos, slots, motivo) mudou, reseta seu googleSyncOk pra
      // false. Se idêntico, preserva a confirmação anterior. Item novo
      // entra com googleSyncOk = false explícito.
      const excecoesRemotas = cfgRemoto?.excecoes || [];
      const excecoesProcessadas = excecoes.map(e => {
        const remoto = excecoesRemotas.find(r => r.id === e.id);
        // Compara só os campos que importam pro Google (não inclui flag)
        const conteudoMudou = !remoto || JSON.stringify({
          ...e, googleSyncOk: undefined,
        }) !== JSON.stringify({ ...remoto, googleSyncOk: undefined });
        return {
          ...e,
          googleSyncOk: conteudoMudou ? false : e.googleSyncOk,
        };
      });

      const parcial: Partial<SiteConfig> = {
        horarios,
        excecoes: excecoesProcessadas,
      };

      // Horário regular: reset pra false se mudou. Senão preserva
      // (true ou undefined).
      if (horariosMudaram) {
        parcial.googleHorarioRegularOk = false;
      }

      await save(parcial, me.id);
      // Aplica também no state local pra UI refletir imediato (sem
      // esperar o snapshot do Firestore voltar)
      setExcecoes(excecoesProcessadas);
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSalvando(false);
    }
  }

  // Marca/desmarca confirmação de Google sync pra UMA exceção específica.
  // Save direto no Firestore — admin não precisa clicar "Salvar horários"
  // depois (toggle é ação independente, intencional).
  async function toggleGoogleSyncExcecao(id: string, valor: boolean) {
    if (!me) return;
    const novas = excecoes.map(e => e.id === id ? { ...e, googleSyncOk: valor } : e);
    setExcecoes(novas);
    try {
      await save({ excecoes: novas }, me.id);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Erro ao salvar");
      setExcecoes(excecoes); // reverte
    }
  }

  // Marca/desmarca confirmação de Google sync do horário regular semanal.
  async function toggleGoogleSyncRegular(valor: boolean) {
    if (!me) return;
    try {
      await save({ googleHorarioRegularOk: valor }, me.id);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Erro ao salvar");
    }
  }

  // Filtrar exceções: futuras + últimas 30 dias passadas (limpeza visual)
  const hojeYmd = new Date().toISOString().slice(0, 10);
  const excecoesVisiveis = excecoes.filter(e => {
    if (e.data >= hojeYmd) return true;
    // Mantém até 30 dias atrás
    const diff = (new Date(hojeYmd).getTime() - new Date(e.data).getTime()) / (1000 * 60 * 60 * 24);
    return diff < 30;
  });

  // Bloco de sugestões de feriado — separado do JSX principal pra
  // poder ser posicionado ANTES da seção de exceções pontuais.
  const feriadosSugestoesUi = podeEditar ? (
    <details className="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900" open>
      <summary className="cursor-pointer px-3 py-2 list-none">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400">
            <CalendarDays size={14} className="inline align-[-2px] mr-1" />Sugestões de feriados
          </h3>
          <span className="text-xs text-gray-400">
            {feriadosErro
              ? "(erro ao buscar)"
              : feriados.length === 0
                ? "(carregando...)"
                : `(${feriados.filter(f => !excecoes.some(e => e.data === f.date)).length} disponíveis)`}
          </span>
        </div>
        <p className="text-[11px] text-gray-500 mt-1">
          Próximos 6 meses — feriados nacionais (BrasilAPI) {ufRestaurante && `+ estaduais (${ufRestaurante})`}.
          Clique abre o formulário de exceção pré-preenchido com a data e o motivo —
          você decide aberto/fechado, turnos e reservas antes de salvar.
        </p>
      </summary>
      {feriadosErro ? (
        <p className="px-3 pb-3 text-xs text-rose-600 inline-flex items-center gap-1"><TriangleAlert size={12} /> {feriadosErro}</p>
      ) : (
        <div className="px-3 pb-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
          {feriados.map(f => {
            const ja = excecoes.some(e => e.data === f.date);
            const d = new Date(f.date + "T12:00:00");
            const diaSemana = ["Domingo","Segunda","Terça","Quarta","Quinta","Sexta","Sábado"][d.getDay()];
            const tipoLabel = f.type === "nacional" ? "🇧🇷 nacional" : f.type === "estadual" ? `🏛️ ${f.uf}` : "🏙️ municipal";
            return (
              <button
                key={`${f.date}_${f.name}`}
                type="button"
                disabled={ja}
                onClick={() => abrirEdicaoFeriado(f)}
                className={`text-left px-3 py-2 rounded-lg border text-sm transition-colors ${
                  ja
                    ? "border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 opacity-50 cursor-not-allowed"
                    : "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 hover:border-indigo-400 hover:bg-indigo-50/40 dark:hover:bg-indigo-900/20"
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <div className="font-semibold tabular-nums">
                    {String(d.getDate()).padStart(2, "0")}/{String(d.getMonth() + 1).padStart(2, "0")}/{d.getFullYear()}
                  </div>
                  <div className="text-[10px] text-gray-500">{diaSemana}</div>
                </div>
                <div className="text-xs text-gray-700 dark:text-gray-300 mt-0.5">{f.name}</div>
                <div className="text-[10px] text-gray-500 mt-0.5">{tipoLabel}</div>
                {ja && <div className="text-[10px] text-emerald-600 mt-0.5">✓ já adicionado</div>}
              </button>
            );
          })}
        </div>
      )}
    </details>
  ) : null;

  return (
    <div className="space-y-6">
      {/* Banner Google Business — só aparece se houver pendência de sync
          em ALGUM item (horário regular OU qualquer exceção). Some sozinho
          quando admin marca a confirmação em todos os checkboxes individuais. */}
      <GoogleSyncBanner
        horarioRegularOk={cfgRemoto?.googleHorarioRegularOk}
        excecoes={excecoes}
        googleBusinessUrl={cfgRemoto?.googleBusinessUrl}
      />

      {/* Horário padrão */}
      <section className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400">
          Horário padrão semanal
        </h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Configure os horários por dia da semana. Cada dia pode ter 1 ou mais turnos (ex: almoço + jantar).
        </p>
        <div className="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 divide-y divide-gray-100 dark:divide-gray-800">
          {ORDEM_SEMANA.map(dow => {
            const h = horarios.find(x => x.dia === dow);
            if (!h) return null;
            return (
              <div
                key={h.dia}
                className="flex items-center gap-3 px-3 py-2 flex-wrap"
              >
                {/* Dia + status: largura fixa pra alinhar inputs entre linhas */}
                <div className="flex items-center gap-2 min-w-[150px]">
                  <div className="font-semibold text-gray-900 dark:text-gray-100 w-[72px] text-sm">
                    {DIAS[h.dia]}
                  </div>
                  <button
                    type="button"
                    onClick={() => podeEditar && toggleFechado(h.dia)}
                    disabled={!podeEditar}
                    className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded tracking-wider ${
                      h.fechado
                        ? "bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300"
                        : "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
                    } ${podeEditar ? "cursor-pointer hover:opacity-80" : "cursor-default"}`}
                    title={podeEditar ? "Clica pra alternar aberto/fechado" : ""}
                  >
                    {h.fechado ? "Fechado" : "Aberto"}
                  </button>
                </div>

                {/* Turnos inline. Quando fechado, mostra "—" e oculta inputs. */}
                {h.fechado ? (
                  <span className="text-xs text-gray-400 italic">sem expediente</span>
                ) : (
                  <div className="flex items-center gap-2 flex-wrap flex-1">
                    {h.turnos.map((t, i) => (
                      <div
                        key={i}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gray-50 dark:bg-gray-800/60"
                      >
                        <input
                          type="time"
                          value={t.abre}
                          onChange={(e) => setTurno(h.dia, i, { abre: e.target.value })}
                          disabled={!podeEditar}
                          className="px-1.5 py-1 rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm w-[100px] tabular-nums"
                        />
                        <span className="text-gray-400 text-xs">→</span>
                        <input
                          type="time"
                          value={t.fecha}
                          onChange={(e) => setTurno(h.dia, i, { fecha: e.target.value })}
                          disabled={!podeEditar}
                          className="px-1.5 py-1 rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm w-[100px] tabular-nums"
                        />
                        {podeEditar && h.turnos.length > 1 && (
                          <button
                            onClick={() => delTurno(h.dia, i)}
                            className="text-xs text-rose-500 hover:text-rose-700 px-1"
                            title="Remover esse turno"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    ))}
                    {podeEditar && h.turnos.length < 3 && (
                      <button
                        type="button"
                        onClick={() => addTurno(h.dia)}
                        className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline px-1.5 py-1"
                        title="Adicionar um segundo turno (ex: almoço + jantar)"
                      >
                        + turno
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {/* Checkbox de confirmação Google Business pro horário regular.
            Quando admin altera+salva, é resetado pra false. Se marca,
            banner do topo some (assumindo todas exceções OK também).
            Posição: logo abaixo da grade dos 7 dias, mesma visual hierarchy. */}
        {podeEditar && (
          <label
            className={`flex items-center gap-2 text-xs rounded-lg border px-3 py-2 cursor-pointer select-none transition-colors ${
              cfgRemoto?.googleHorarioRegularOk === false
                ? "border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300"
                : "border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-900/10 text-emerald-700 dark:text-emerald-400"
            }`}
          >
            <input
              type="checkbox"
              checked={cfgRemoto?.googleHorarioRegularOk !== false}
              onChange={(e) => toggleGoogleSyncRegular(e.target.checked)}
              className="accent-emerald-600"
            />
            <span>
              <strong>Espelhado no Google Business</strong> — desmarca automaticamente quando você altera os horários acima.
            </span>
          </label>
        )}
      </section>

      {/* Sugestões de feriados — em cima, pra usuário marcar com 1 clique
          antes de partir pra criar exceções manuais.
          Bloco completo (UI) está mais abaixo — ver `feriadosSugestoesUi`. */}
      {feriadosSugestoesUi}

      {/* Exceções pontuais — vira accordion. Default open quando há
          exceções cadastradas; fechado quando vazio. */}
      <details className="space-y-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900" open={excecoesVisiveis.length > 0}>
        <summary className="cursor-pointer px-3 py-2 list-none">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400">
              <Scissors size={14} className="inline align-[-2px] mr-1" />Exceções pontuais ({excecoesVisiveis.length})
            </h3>
            <span className="text-xs text-gray-400">▼ expandir / fechar</span>
          </div>
          <p className="text-[11px] text-gray-500 mt-1">
            Datas específicas: feriados, fechamento por evento privado, abertura especial.
            O módulo Reservas lê dessa lista — fechar aqui bloqueia reservas no dia.
          </p>
        </summary>

        <div className="px-3 pb-3 space-y-3">

        {/* Adicionar nova */}
        {podeEditar && (
          <div ref={novaExcecaoRef} className="rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-700 p-3 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-[160px_1fr_auto] gap-2 items-end">
              <DateField
                label="Data"
                value={nova.data}
                onChange={(e) => setNova({ ...nova, data: e.target.value })}
              />
              <Input
                label="Motivo (opcional)"
                value={nova.motivo}
                onChange={(e) => setNova({ ...nova, motivo: e.target.value })}
                placeholder="ex: Natal, evento privado, feriado"
              />
              <button
                type="button"
                onClick={() => setNova({ ...nova, fechado: !nova.fechado })}
                className={`px-3 py-2 text-xs font-bold uppercase rounded border ${
                  nova.fechado
                    ? "bg-rose-100 border-rose-300 dark:bg-rose-900/30 dark:border-rose-700 text-rose-700 dark:text-rose-300"
                    : "bg-emerald-100 border-emerald-300 dark:bg-emerald-900/30 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {nova.fechado ? "Fechado" : "Aberto"}
              </button>
            </div>
            {!nova.fechado && (
              <div className="space-y-2">
                <div className="text-[10px] uppercase font-bold tracking-wider text-gray-500">
                  Turnos nessa data
                </div>
                {nova.turnosNova.map((t, i) => (
                  <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                    <input
                      type="time"
                      value={t.abre}
                      onChange={(e) => setTurnoNova(i, { abre: e.target.value })}
                      className="px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                    />
                    <input
                      type="time"
                      value={t.fecha}
                      onChange={(e) => setTurnoNova(i, { fecha: e.target.value })}
                      className="px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                    />
                    {nova.turnosNova.length > 1 && (
                      <button
                        type="button"
                        onClick={() => delTurnoNova(i)}
                        className="text-xs text-rose-600 hover:underline px-2"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
                {nova.turnosNova.length < 3 && (
                  <Button size="sm" variant="secondary" onClick={addTurnoNova}>
                    + turno
                  </Button>
                )}
                <p className="text-[11px] text-gray-500">
                  Cada turno sobrescreve o horário normal desse dia da semana.
                </p>
              </div>
            )}

            {/* Bloco de RESERVAS na data — só aparece se feature ligada + tem salões */}
            {hasReservasFeature && saloes.length > 0 && (
              <div className="mt-3 p-3 rounded-lg bg-indigo-50/40 dark:bg-indigo-900/10 border border-indigo-200 dark:border-indigo-800">
                <div className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 mb-2">
                  <Ticket size={13} className="inline align-[-2px] mr-1" />Reservas nessa data
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {(["padrao", "sem", "custom"] as const).map(modo => {
                    const ativo = nova.reservaModo === modo;
                    const labels = {
                      padrao: nova.fechado
                        ? "Sem reservas (data fechada)"
                        : "Usar horários padrão do dia da semana",
                      sem: "Sem reservas nessa data (mesmo aberto)",
                      custom: "Personalizar horários de reserva pra essa data",
                    };
                    const subs = {
                      padrao: nova.fechado
                        ? "Como a casa está fechada, reservas ficam bloqueadas automaticamente."
                        : "Reservas usam as janelas configuradas em Reservas → Janelas.",
                      sem: "Útil pra evento privado: casa aberta mas sem aceitar reservas externas.",
                      custom: "Define horários e salões específicos só pra essa data.",
                    };
                    // "padrao" + fechado é o estado natural quando fecha — não exige escolha extra
                    const disabled = modo === "custom" && nova.fechado;
                    return (
                      <button
                        key={modo}
                        type="button"
                        disabled={disabled}
                        onClick={() => setNova(n => ({ ...n, reservaModo: modo }))}
                        className={`text-left px-3 py-2 rounded-lg text-sm border ${
                          ativo
                            ? "bg-indigo-100 border-indigo-300 dark:bg-indigo-900/30 dark:border-indigo-700"
                            : "bg-white border-gray-300 dark:bg-gray-900 dark:border-gray-700"
                        } ${disabled ? "opacity-40 cursor-not-allowed" : ""}`}
                      >
                        <div className="font-medium">{labels[modo]}</div>
                        <div className="text-[11px] opacity-70 mt-0.5">{subs[modo]}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Editor de slots customizados */}
                {nova.reservaModo === "custom" && !nova.fechado && (
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                        Horários de reserva nessa data
                      </div>
                      <Button size="sm" variant="secondary" onClick={addSlotCustom}>+ horário</Button>
                    </div>
                    {nova.slotsCustom.length === 0 ? (
                      <div className="text-xs text-gray-500 italic">
                        Adicione pelo menos 1 horário de reserva.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {nova.slotsCustom.map((s, i) => (
                          <div key={i} className="border border-gray-200 dark:border-gray-800 rounded-lg p-2 bg-white dark:bg-gray-900">
                            <div className="flex items-center gap-2 flex-wrap">
                              <input
                                type="time"
                                value={s.horario}
                                onChange={(e) => updateSlotCustom(i, { horario: e.target.value })}
                                className="px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                              />
                              <span className="text-xs text-gray-500">salões:</span>
                              {saloes.map(sal => {
                                const on = s.salaoIds.includes(sal.id);
                                return (
                                  <button
                                    key={sal.id}
                                    type="button"
                                    onClick={() => toggleSalaoNoSlotCustom(i, sal.id)}
                                    className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                                      on
                                        ? "bg-indigo-100 border-indigo-300 text-indigo-800 dark:bg-indigo-900/40 dark:border-indigo-700 dark:text-indigo-300"
                                        : "bg-white border-gray-300 text-gray-600 dark:bg-gray-900 dark:border-gray-700 dark:text-gray-400"
                                    }`}
                                  >
                                    {on ? "✓ " : ""}{sal.nome}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() => removerSlotCustom(i)}
                                className="ml-auto text-xs text-rose-600 hover:underline"
                              >
                                remover
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <Button size="sm" onClick={addExcecao}>✓ Salvar essa exceção</Button>
          </div>
        )}

        {/* (Sugestões de feriados vivem agora ANTES da seção de exceções —
            ver feriadosSugestoesUi acima do <details>.) */}

        {/* Lista de exceções */}
        {excecoesVisiveis.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-gray-400 italic">Nenhuma exceção cadastrada.</p>
        ) : (
          <div className="space-y-1.5">
            {excecoesVisiveis.map(e => {
              const data = new Date(e.data + "T12:00:00");
              const passada = e.data < hojeYmd;
              return (
                <div key={e.id} className={`rounded-lg border ${passada ? "border-gray-200 dark:border-gray-800 opacity-60" : "border-gray-300 dark:border-gray-700"} bg-white dark:bg-gray-900 p-2 flex items-center justify-between gap-2 text-sm`}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold tabular-nums">
                        {String(data.getDate()).padStart(2, "0")}/{String(data.getMonth() + 1).padStart(2, "0")}/{data.getFullYear()}
                      </span>
                      <span className="text-[10px] uppercase text-gray-500">
                        {DIAS[data.getDay()].slice(0, 3)}
                      </span>
                      {e.fechado ? (
                        <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300">
                          fechado
                        </span>
                      ) : (
                        <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">
                          {e.turnos?.map(t => `${t.abre}–${t.fecha}`).join(", ") || "aberto"}
                        </span>
                      )}
                      {hasReservasFeature && (
                        e.slotsReservaCustom === undefined ? null
                        : e.slotsReservaCustom.length === 0 ? (
                          <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300" title="Reservas desabilitadas nessa data">
                            sem reservas
                          </span>
                        ) : (
                          <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300" title={e.slotsReservaCustom.map(s => s.horario).join(", ")}>
                            <Ticket size={11} className="inline align-[-1px] mr-1" />reservas custom ({e.slotsReservaCustom.length})
                          </span>
                        )
                      )}
                      {passada && <span className="text-[10px] text-gray-400">(passou)</span>}
                    </div>
                    {e.motivo && (
                      <div className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">{e.motivo}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {/* Checkbox de "atualizei no Google Business" — pendente
                        quando exceção é criada/alterada. Não passou? Banner
                        aparece. Marcou todas? Banner some. */}
                    {podeEditar && !passada && (
                      <label
                        className={`flex items-center gap-1.5 text-[11px] cursor-pointer select-none rounded px-1.5 py-1 transition-colors ${
                          e.googleSyncOk
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20"
                        }`}
                        title={e.googleSyncOk ? "Confirmado no Google Business" : "Confirme após espelhar no Google Business"}
                      >
                        <input
                          type="checkbox"
                          checked={!!e.googleSyncOk}
                          onChange={(ev) => toggleGoogleSyncExcecao(e.id, ev.target.checked)}
                          className="accent-emerald-600"
                        />
                        Google
                      </label>
                    )}
                    {podeEditar && (
                      <button onClick={() => delExcecao(e.id)} className="text-xs text-rose-600 hover:underline px-2">
                        apagar
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </details>

      {/* Footer salvar */}
      {podeEditar && (
        <div className="sticky bottom-0 -mx-4 px-4 py-3 bg-white/95 dark:bg-gray-950/95 backdrop-blur border-t border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2">
          <div className="text-xs text-gray-500">
            {savedAt && <span className="text-emerald-600">✓ salvo às {savedAt}</span>}
          </div>
          <Button onClick={salvar} disabled={salvando}>{salvando ? "Salvando..." : "Salvar horários"}</Button>
        </div>
      )}
    </div>
  );
}
