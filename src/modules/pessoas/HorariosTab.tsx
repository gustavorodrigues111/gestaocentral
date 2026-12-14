import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { Inbox, ClipboardList, Repeat, Pencil, TriangleAlert, House, Users } from "lucide-react";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { Modal } from "../../core/ui/Modal";
import { Input } from "../../core/ui/Input";
import { Button } from "../../core/ui/Button";
import { logAudit } from "../../core/audit/versionedChange";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { todayYmd } from "../../core/utils/date";
import {
  WEEKDAYS, calcDayHours, fmtHHMM, getActiveWorkSchedule,
  emptyDays, validateWorkScheduleDays, isSunday,
  CARGA_SEMANAL_MIN_DEFAULT, CARGA_SEMANAL_MAX_DEFAULT,
} from "../../core/escala/horarios";
import type {
  Empregado, HorarioDia, SundayCycle, Unidade, WorkSchedule,
} from "../../core/types";
import type { ValidacaoIssue, ValidacaoResultado } from "../../core/escala/horarios";

type Props = {
  empregado: Empregado;
  restaurantId: string;
  exigeValidacao: boolean;
};

type Versao = "single" | "alternating";

export function HorariosTab({ empregado, restaurantId, exigeValidacao }: Props) {
  const { pessoa: me } = useAuth();
  const { restaurants } = useRestaurant();
  const restaurant = restaurants.find(r => r.id === restaurantId);

  const cargaMinMin = restaurant?.horarioConfig?.cargaSemanalMinMin ?? CARGA_SEMANAL_MIN_DEFAULT;
  const cargaMaxMin = restaurant?.horarioConfig?.cargaSemanalMaxMin ?? CARGA_SEMANAL_MAX_DEFAULT;
  const unidadesAtivas = (restaurant?.unidades || []).filter(u => u.ativa);
  const mostraUnidade = unidadesAtivas.length > 1;

  // Override otimista do array de workSchedules — usado pra apagar/criar
  // versões sem precisar fechar e reabrir o modal pra ver o resultado.
  // Quando null, lê direto da prop (o pai pode ter atualizado).
  const [wsOverride, setWsOverride] = useState<typeof empregado.workSchedules | null>(null);
  const workSchedules = wsOverride ?? empregado.workSchedules;

  // Sempre que a prop mudar (refresh externo), descarta o override pra
  // refletir o estado novo do Firestore.
  useEffect(() => {
    setWsOverride(null);
  }, [empregado.workSchedules]);

  const vigenteHoje = useMemo(
    () => getActiveWorkSchedule(workSchedules, todayYmd()),
    [workSchedules],
  );

  // ── State ──
  const [tipo, setTipo] = useState<Versao>(vigenteHoje?.type === "alternating" ? "alternating" : "single");
  // Single: 1 conjunto de days + 1 cycle
  const [daysSingle, setDaysSingle] = useState<{ [k: number]: HorarioDia }>(
    () => (vigenteHoje?.type !== "alternating" && vigenteHoje?.days) || emptyDays(),
  );
  const [cicloSingle, setCicloSingle] = useState<SundayCycle | null>(
    vigenteHoje?.type !== "alternating" ? (vigenteHoje?.sundayCycle ?? null) : null,
  );
  // Alternating: A e B + anchor
  const [daysA, setDaysA] = useState<{ [k: number]: HorarioDia }>(
    () => (vigenteHoje?.type === "alternating" && vigenteHoje?.weeks?.A?.days) || emptyDays(),
  );
  const [daysB, setDaysB] = useState<{ [k: number]: HorarioDia }>(
    () => (vigenteHoje?.type === "alternating" && vigenteHoje?.weeks?.B?.days) || emptyDays(),
  );
  const [cicloA, setCicloA] = useState<SundayCycle | null>(
    (vigenteHoje?.type === "alternating" ? vigenteHoje?.weeks?.A?.sundayCycle : null) ?? null,
  );
  const [cicloB, setCicloB] = useState<SundayCycle | null>(
    (vigenteHoje?.type === "alternating" ? vigenteHoje?.weeks?.B?.sundayCycle : null) ?? null,
  );
  const [anchor, setAnchor] = useState<{ date: string; week: "A" | "B" }>(
    vigenteHoje?.anchor || { date: todayYmd(), week: "A" },
  );
  const [editWeek, setEditWeek] = useState<"A" | "B">("A");

  const [validFrom, setValidFrom] = useState(todayYmd());
  const [motivo, setMotivo] = useState("");
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [savedAt, setSavedAt] = useState("");
  const [showImportar, setShowImportar] = useState(false);

  // Re-sincroniza quando muda empregado
  useEffect(() => {
    if (!vigenteHoje) {
      setTipo("single");
      setDaysSingle(emptyDays());
      setDaysA(emptyDays());
      setDaysB(emptyDays());
      setCicloSingle(null);
      setCicloA(null);
      setCicloB(null);
      return;
    }
    if (vigenteHoje.type === "alternating") {
      setTipo("alternating");
      setDaysA(vigenteHoje.weeks?.A?.days || emptyDays());
      setDaysB(vigenteHoje.weeks?.B?.days || emptyDays());
      setCicloA(vigenteHoje.weeks?.A?.sundayCycle ?? null);
      setCicloB(vigenteHoje.weeks?.B?.sundayCycle ?? null);
      if (vigenteHoje.anchor) setAnchor(vigenteHoje.anchor);
    } else {
      setTipo("single");
      setDaysSingle(vigenteHoje.days || emptyDays());
      setCicloSingle(vigenteHoje.sundayCycle ?? null);
    }
  }, [vigenteHoje]);

  // Validações por semana/single
  const validSingle = useMemo(
    () => validateWorkScheduleDays(daysSingle, cargaMinMin, cargaMaxMin),
    [daysSingle, cargaMinMin, cargaMaxMin],
  );
  const validA = useMemo(
    () => validateWorkScheduleDays(daysA, cargaMinMin, cargaMaxMin),
    [daysA, cargaMinMin, cargaMaxMin],
  );
  const validB = useMemo(
    () => validateWorkScheduleDays(daysB, cargaMinMin, cargaMaxMin),
    [daysB, cargaMinMin, cargaMaxMin],
  );

  const errors = tipo === "single" ? validSingle.errors : [...validA.errors, ...validB.errors];

  // ── Helpers ──
  function days(): { [k: number]: HorarioDia } {
    if (tipo === "single") return daysSingle;
    return editWeek === "A" ? daysA : daysB;
  }
  function setDays(updater: (d: { [k: number]: HorarioDia }) => { [k: number]: HorarioDia }) {
    if (tipo === "single") setDaysSingle(updater);
    else if (editWeek === "A") setDaysA(updater);
    else setDaysB(updater);
  }
  function patchDia(idx: number, patch: Partial<HorarioDia>) {
    setDays(d => ({ ...d, [idx]: { ...d[idx], ...patch } }));
  }
  function copiarDe(idxFonte: number, idxDestino: number) {
    setDays(d => ({ ...d, [idxDestino]: { ...d[idxFonte] } }));
  }
  function limparDia(idx: number) {
    setDays(d => ({ ...d, [idx]: { active: false } }));
  }
  function ciclo(): SundayCycle | null {
    if (tipo === "single") return cicloSingle;
    return editWeek === "A" ? cicloA : cicloB;
  }
  function setCiclo(c: SundayCycle | null) {
    if (tipo === "single") setCicloSingle(c);
    else if (editWeek === "A") setCicloA(c);
    else setCicloB(c);
  }

  function importarDeOutroEmpregado(outroSchedule: WorkSchedule) {
    if (outroSchedule.type === "alternating") {
      setTipo("alternating");
      setDaysA(outroSchedule.weeks?.A?.days || emptyDays());
      setDaysB(outroSchedule.weeks?.B?.days || emptyDays());
      setCicloA(outroSchedule.weeks?.A?.sundayCycle ?? null);
      setCicloB(outroSchedule.weeks?.B?.sundayCycle ?? null);
      if (outroSchedule.anchor) setAnchor(outroSchedule.anchor);
    } else {
      setTipo("single");
      setDaysSingle(outroSchedule.days || emptyDays());
      setCicloSingle(outroSchedule.sundayCycle ?? null);
    }
  }

  async function salvar() {
    if (!me) return;
    if (exigeValidacao && errors.length > 0) {
      setErrMsg("Resolva os erros CLT antes de salvar.");
      return;
    }
    if (!validFrom) { setErrMsg("Data de vigência obrigatória"); return; }
    if (tipo === "alternating" && !anchor.date) {
      setErrMsg("Data de referência (anchor) é obrigatória pra escala alternada");
      return;
    }
    setErrMsg("");
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const motivoLimpo = motivo.trim();
      let novaVersao: WorkSchedule;
      if (tipo === "single") {
        novaVersao = {
          validFrom,
          type: "single",
          totalContract: validSingle.totalContract,
          days: daysSingle,
          sundayCycle: cicloSingle ?? null,
          registradoEm: now,
          registradoPor: me.id,
          ...(motivoLimpo ? { motivo: motivoLimpo } : {}),
        };
      } else {
        novaVersao = {
          validFrom,
          type: "alternating",
          // Campo agregado no nivel raiz do WorkSchedule:
          // usa MAIOR carga entre A e B (pior caso). Antes era média — não fazia
          // sentido porque cada semana deve ser validada/exibida em separado.
          totalContract: Math.max(validA.totalContract, validB.totalContract),
          weeks: {
            A: { days: daysA, sundayCycle: cicloA ?? null, totalContract: validA.totalContract },
            B: { days: daysB, sundayCycle: cicloB ?? null, totalContract: validB.totalContract },
          },
          anchor,
          registradoEm: now,
          registradoPor: me.id,
          ...(motivoLimpo ? { motivo: motivoLimpo } : {}),
        };
      }
      const lista = [...(empregado.workSchedules || [])].filter(s => s.validFrom !== validFrom);
      lista.push(novaVersao);
      lista.sort((a, b) => a.validFrom.localeCompare(b.validFrom));
      // Firestore rejeita undefined — sanitiza recursivamente antes de gravar
      await updateDoc(doc(db, "empregados", empregado.id), {
        workSchedules: sanitizeForFirestore(lista),
      });
      await logAudit({
        entityType: "empregado",
        entityId: empregado.id,
        restaurantId,
        acao: "alterado",
        diff: {
          workSchedules: { antes: empregado.workSchedules?.length || 0, depois: lista.length },
          validFrom: { antes: null, depois: validFrom },
          tipo: { antes: vigenteHoje?.type, depois: tipo },
        },
        motivo: motivo.trim() || undefined,
        registradoPor: me.id,
      });
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
    } catch (e) {
      console.error(e);
      setErrMsg(e instanceof Error ? e.message : "Erro");
    } finally {
      setSaving(false);
    }
  }

  // Pra alternating, NÃO usamos média na UI — A e B são mostradas separadas
  // no card de resumo. O agregado no nivel do WorkSchedule usa Math.max (pior
  // caso) quando salva — ver linha onde monta `novoSchedule`.

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-xs text-gray-500 dark:text-gray-400">
          Limite: <strong>{fmtHHMM(cargaMinMin)} a {fmtHHMM(cargaMaxMin)}</strong> por semana.
        </div>
        <Button variant="secondary" size="sm" onClick={() => setShowImportar(true)}>
          <span className="inline-flex items-center gap-1.5"><Inbox size={14} /> Importar de outro empregado</span>
        </Button>
      </div>

      {/* Toggle Single / Alternating */}
      <div className="inline-flex items-center bg-gray-100 dark:bg-gray-800/60 p-0.5 rounded-lg">
        <button
          type="button"
          onClick={() => setTipo("single")}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            tipo === "single"
              ? "bg-white dark:bg-gray-900 shadow-sm text-gray-900 dark:text-gray-100"
              : "text-gray-600 dark:text-gray-400 hover:text-gray-900"
          }`}
        >
          <span className="inline-flex items-center gap-1.5"><ClipboardList size={14} /> Horário único</span>
        </button>
        <button
          type="button"
          onClick={() => setTipo("alternating")}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            tipo === "alternating"
              ? "bg-white dark:bg-gray-900 shadow-sm text-gray-900 dark:text-gray-100"
              : "text-gray-600 dark:text-gray-400 hover:text-gray-900"
          }`}
        >
          <span className="inline-flex items-center gap-1.5"><Repeat size={14} /> Alternada A/B</span>
        </button>
      </div>

      {/* Anchor + sub-tabs A/B */}
      {tipo === "alternating" && (
        <div className="rounded-lg bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 p-3 space-y-3">
          <div className="text-xs text-blue-800 dark:text-blue-300">
            <span className="inline-flex items-center gap-1"><Repeat size={13} className="shrink-0" /> <strong>Escala alternada A/B.</strong> Define qual semana é A; a próxima é B; alterna.</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Semana de referência (qualquer data) *"
              type="date"
              value={anchor.date}
              onChange={(e) => setAnchor(a => ({ ...a, date: e.target.value }))}
            />
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">Essa semana é tipo</label>
              <select
                value={anchor.week}
                onChange={(e) => setAnchor(a => ({ ...a, week: e.target.value as "A" | "B" }))}
                className="w-full mt-1 px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
              >
                <option value="A">Semana A</option>
                <option value="B">Semana B</option>
              </select>
            </div>
          </div>

          <div className="inline-flex items-center bg-white dark:bg-gray-900 p-0.5 rounded-lg border border-blue-300 dark:border-blue-700">
            <button
              type="button"
              onClick={() => setEditWeek("A")}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                editWeek === "A" ? "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300" : "text-gray-600 dark:text-gray-400"
              }`}
            >
              <span className="inline-flex items-center gap-1.5"><Pencil size={14} /> Editando Semana A</span> {validA.errors.length > 0 && `(${validA.errors.length} erro)`}
            </button>
            <button
              type="button"
              onClick={() => setEditWeek("B")}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                editWeek === "B" ? "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300" : "text-gray-600 dark:text-gray-400"
              }`}
            >
              <span className="inline-flex items-center gap-1.5"><Pencil size={14} /> Editando Semana B</span> {validB.errors.length > 0 && `(${validB.errors.length} erro)`}
            </button>
          </div>
        </div>
      )}

      {/* Tabela de dias */}
      <DiasTabela
        days={days()}
        onPatch={patchDia}
        onCopiar={copiarDe}
        onLimpar={limparDia}
        unidadesAtivas={unidadesAtivas}
        mostraUnidade={mostraUnidade}
        unidadePadraoId={empregado.unidadePadraoId || ""}
      />

      {/* Ciclo de domingo (se domingo está ativo na semana atual) */}
      {days()[0]?.active && (
        <CicloDomingoEditor
          ciclo={ciclo()}
          onChange={setCiclo}
        />
      )}

      {/* Resumo — pra alternating, mostra carga da semana EDITADA (não média).
          Cada semana A e B é validada em separado contra cargaMin/cargaMax. */}
      <div className="grid grid-cols-3 gap-3">
        <ResumoCard label={tipo === "alternating" ? `Dias na ${editWeek}` : "Dias ativos"}
          value={`${tipo === "single" ? validSingle.diasAtivos : (editWeek === "A" ? validA.diasAtivos : validB.diasAtivos)}`}
        />
        <ResumoCard
          label={tipo === "alternating" ? `Carga semana ${editWeek}` : "Carga semanal"}
          value={fmtHHMM(
            tipo === "single"
              ? validSingle.totalContract
              : (editWeek === "A" ? validA.totalContract : validB.totalContract)
          )}
        />
        <ResumoCard
          label="Status"
          value={errors.length === 0 ? "✓ OK" : `⚠ ${errors.length} erro(s)`}
          variant={errors.length === 0 ? "ok" : "warn"}
        />
      </div>

      {/* Pra alternating, mostra também a OUTRA semana lado a lado pra comparar */}
      {tipo === "alternating" && (
        <div className="text-xs text-gray-500 dark:text-gray-400 -mt-2">
          Semana A: <strong>{fmtHHMM(validA.totalContract)}</strong> ({validA.diasAtivos} dias)
          {" · "}
          Semana B: <strong>{fmtHHMM(validB.totalContract)}</strong> ({validB.diasAtivos} dias)
          {" · "}
          Cada semana é validada separadamente — teto de {fmtHHMM(cargaMaxMin)}{cargaMinMin > 0 ? ` (mín. ${fmtHHMM(cargaMinMin)})` : ", sem mínimo"}.
        </div>
      )}

      {/* Erros agrupados */}
      {errors.length > 0 && (
        <div className="rounded-lg bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 p-3 space-y-1">
          <div className="text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400 mb-1">
            <span className="inline-flex items-center gap-1"><TriangleAlert size={12} /> Violações CLT — bloqueia salvar</span>
          </div>
          {tipo === "single" && validSingle.errors.map((er, i) => <ErrorRow key={`s${i}`} er={er} />)}
          {tipo === "alternating" && validA.errors.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-rose-600 mt-1">Semana A</div>
              {validA.errors.map((er, i) => <ErrorRow key={`a${i}`} er={er} />)}
            </div>
          )}
          {tipo === "alternating" && validB.errors.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-rose-600 mt-1">Semana B</div>
              {validB.errors.map((er, i) => <ErrorRow key={`b${i}`} er={er} />)}
            </div>
          )}
        </div>
      )}

      {/* Vigência */}
      <div className="border-t border-gray-200 dark:border-gray-800 pt-3 grid grid-cols-2 gap-3">
        <Input
          label="Vigente a partir de *"
          type="date"
          value={validFrom}
          onChange={(e) => setValidFrom(e.target.value)}
        />
        <Input
          label="Motivo (opcional)"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="ex: ajuste de horário"
        />
      </div>

      {errMsg && <div className="text-sm text-rose-600">{errMsg}</div>}

      <div className="flex justify-between items-center pt-3 border-t border-gray-200 dark:border-gray-800">
        <div className="text-xs text-emerald-600 dark:text-emerald-400">
          {savedAt && `✓ Salvo às ${savedAt}`}
        </div>
        <Button onClick={salvar} disabled={saving || (exigeValidacao && errors.length > 0)}>
          {saving ? "Salvando..." : "Salvar nova versão"}
        </Button>
      </div>

      {/* Histórico */}
      {workSchedules && workSchedules.length > 0 && (
        <div className="border-t border-gray-200 dark:border-gray-800 pt-3">
          <div className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
            Histórico ({workSchedules.length} versão{workSchedules.length > 1 ? "ões" : ""})
          </div>
          <div className="space-y-1 text-xs">
            {[...workSchedules]
              .sort((a, b) => b.validFrom.localeCompare(a.validFrom))
              .map((ws, i) => (
                <div key={i} className="flex items-center justify-between bg-gray-50 dark:bg-gray-800/50 rounded px-2 py-1 gap-2">
                  <span className="text-gray-700 dark:text-gray-300 flex-1 min-w-0">
                    {i === 0 && <strong>Vigente · </strong>}
                    A partir de {ws.validFrom} · {
                      ws.type === "alternating" && ws.weeks
                        ? `Alternada · A: ${fmtHHMM(ws.weeks.A.totalContract)} · B: ${fmtHHMM(ws.weeks.B.totalContract)}`
                        : `Único · ${fmtHHMM(ws.totalContract)} semanais`
                    }
                    {ws.motivo && ` · "${ws.motivo}"`}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!me) return;
                      if (!confirm(`Apagar a versão de horário a partir de ${ws.validFrom}?\n\nIsso volta o quadro vigente pra versão anterior (se houver). Ação irreversível.`)) return;
                      const listaAntes = workSchedules || [];
                      const lista = listaAntes.filter(s => s.validFrom !== ws.validFrom);
                      // Otimista: atualiza UI já — o item some imediatamente.
                      setWsOverride(lista);
                      try {
                        await updateDoc(doc(db, "empregados", empregado.id), {
                          workSchedules: sanitizeForFirestore(lista),
                        });
                        await logAudit({
                          entityType: "empregado",
                          entityId: empregado.id,
                          restaurantId,
                          acao: "alterado",
                          diff: {
                            workSchedules: { antes: listaAntes.length, depois: lista.length },
                            removidoValidFrom: { antes: ws.validFrom, depois: null },
                          },
                          motivo: `Versão apagada: ${ws.validFrom}`,
                          registradoPor: me.id,
                        });
                      } catch (e) {
                        // Reverte otimismo em caso de falha
                        setWsOverride(listaAntes);
                        alert("Erro ao apagar: " + (e instanceof Error ? e.message : "?"));
                      }
                    }}
                    className="text-[10px] text-rose-600 hover:text-rose-800 hover:underline font-semibold shrink-0"
                    title="Apagar esta versão do quadro de horários"
                  >
                    ✗ apagar
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {showImportar && (
        <ImportarHorarioModal
          empregadoAtual={empregado}
          restaurantId={restaurantId}
          onPick={(s) => { importarDeOutroEmpregado(s); setShowImportar(false); }}
          onClose={() => setShowImportar(false)}
        />
      )}
    </div>
  );
}

// ── Componentes auxiliares ──────────────────────────────────────────────────

export function DiasTabela({
  days, onPatch, onCopiar, onLimpar,
  unidadesAtivas, mostraUnidade, unidadePadraoId,
}: {
  days: { [k: number]: HorarioDia };
  onPatch: (idx: number, patch: Partial<HorarioDia>) => void;
  onCopiar: (idxFonte: number, idxDestino: number) => void;
  onLimpar: (idx: number) => void;
  unidadesAtivas: Unidade[];
  mostraUnidade: boolean;
  unidadePadraoId: string;
}) {
  const padraoNome = unidadesAtivas.find(u => u.id === unidadePadraoId)?.nome;
  const gridCols = mostraUnidade
    ? "grid-cols-[70px_50px_85px_85px_70px_70px_44px_110px_50px]"
    : "grid-cols-[80px_60px_90px_90px_80px_80px_44px_60px]";
  return (
    <div className="border border-gray-200 dark:border-gray-800 rounded-lg overflow-hidden bg-white dark:bg-gray-900">
      <div className={`grid ${gridCols} gap-1 px-3 py-2 bg-gray-50 dark:bg-gray-800 text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400`}>
        <div>Dia</div>
        <div className="text-center">Ativo</div>
        <div className="text-center">Entrada</div>
        <div className="text-center">Saída</div>
        <div className="text-right">Intervalo</div>
        <div className="text-right">Contratada</div>
        <div className="text-center inline-flex items-center justify-center" title="Home office neste dia — não paga VT (mantém VR)"><House size={14} /></div>
        {mostraUnidade && <div className="text-center">Unidade</div>}
        <div className="text-center">Copiar</div>
      </div>
      {WEEKDAYS.map(wd => {
        const d = days[wd.idx] || { active: false };
        const calc = d.active ? calcDayHours(d.in, d.out, d.break || 0) : null;
        return (
          <div
            key={wd.idx}
            className={`grid ${gridCols} gap-1 px-3 py-2 items-center border-t border-gray-100 dark:border-gray-800 text-sm`}
          >
            <div className="font-medium text-gray-700 dark:text-gray-300">{wd.short}</div>
            <div className="text-center">
              <input type="checkbox" checked={!!d.active}
                onChange={(e) => onPatch(wd.idx, { active: e.target.checked })} />
            </div>
            <div>
              <input type="time" disabled={!d.active} value={d.in || ""}
                onChange={(e) => onPatch(wd.idx, { in: e.target.value })}
                className="w-full px-1 py-1 text-xs rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 disabled:opacity-50" />
            </div>
            <div>
              <input type="time" disabled={!d.active} value={d.out || ""}
                onChange={(e) => onPatch(wd.idx, { out: e.target.value })}
                className="w-full px-1 py-1 text-xs rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 disabled:opacity-50" />
            </div>
            <div>
              <input type="number" min="0" max="240" step="15" disabled={!d.active}
                value={d.break ?? ""} onChange={(e) => onPatch(wd.idx, { break: parseInt(e.target.value, 10) || 0 })}
                placeholder="min"
                className="w-full px-1 py-1 text-xs rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-right disabled:opacity-50" />
            </div>
            <div className="text-right text-xs text-gray-700 dark:text-gray-300 tabular-nums">
              {calc ? fmtHHMM(calc.totalContract) : "—"}
            </div>
            <div className="text-center">
              <input type="checkbox" disabled={!d.active} checked={!!d.homeOffice}
                onChange={(e) => onPatch(wd.idx, { homeOffice: e.target.checked || undefined })}
                title="Home office neste dia — não paga VT (mantém VR e gorjeta)" />
            </div>
            {mostraUnidade && (
              <div>
                <select
                  disabled={!d.active}
                  value={d.unidadeId || ""}
                  onChange={(e) => onPatch(wd.idx, { unidadeId: e.target.value || undefined })}
                  className="w-full px-1 py-1 text-xs rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 disabled:opacity-50"
                  title={padraoNome ? `Vazio = padrão (${padraoNome})` : "Vazio = unidade padrão"}
                >
                  <option value="">— padrão —</option>
                  {unidadesAtivas.map(u => (
                    <option key={u.id} value={u.id}>{u.nome}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="text-center">
              {d.active ? (
                <button type="button" onClick={() => onLimpar(wd.idx)} title="Limpar"
                  className="text-xs text-gray-400 hover:text-rose-600">✕</button>
              ) : (
                <CopiarDeMenu
                  daysAtivos={WEEKDAYS.filter(w => w.idx !== wd.idx && days[w.idx]?.active)}
                  onPick={(srcIdx) => onCopiar(srcIdx, wd.idx)}
                  abrirParaCima={wd.idx >= 5}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CicloDomingoEditor({
  ciclo, onChange,
}: { ciclo: SundayCycle | null; onChange: (c: SundayCycle | null) => void }) {
  const ativo = !!ciclo;
  const workCount = ciclo?.workCount ?? 3;
  const refDate = ciclo?.refDate ?? "";
  const refDateValido = refDate && isSunday(refDate);

  return (
    <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-900/10 p-3">
      <label className="flex items-center gap-2 text-sm cursor-pointer">
        <input type="checkbox" checked={ativo}
          onChange={(e) => onChange(e.target.checked ? { workCount: 3, offCount: 1, refDate: "" } : null)} />
        <span className="font-medium text-amber-900 dark:text-amber-300">
          <span className="inline-flex items-center gap-1.5"><Repeat size={14} /> Folga em ciclo de domingos</span>
        </span>
      </label>

      {ativo && (
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">
                Trabalha N domingos seguidos *
              </label>
              <input type="number" min="0" step="1" value={workCount}
                onChange={(e) => onChange({ ...ciclo!, workCount: parseInt(e.target.value, 10) || 0 })}
                className="w-full mt-1 px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900" />
              <p className="text-[11px] text-gray-500 mt-1">
                Trabalha {workCount} domingos · folga 1
              </p>
            </div>
            <div>
              <Input
                label="Primeiro domingo de FOLGA *"
                type="date"
                value={refDate}
                onChange={(e) => onChange({ ...ciclo!, refDate: e.target.value })}
              />
              {refDate && !refDateValido && (
                <p className="text-[11px] text-rose-600 mt-1 inline-flex items-center gap-1"><TriangleAlert size={12} /> A data tem que ser um domingo</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ErrorRow({ er }: { er: ValidacaoIssue }) {
  return (
    <div className="text-xs text-rose-800 dark:text-rose-300">
      • {er.mensagem} <span className="opacity-60">({er.artigo})</span>
    </div>
  );
}

function ResumoCard({ label, value, variant }: { label: string; value: string; variant?: "ok" | "warn" }) {
  const cls =
    variant === "ok" ? "bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
    : variant === "warn" ? "bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
    : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800 text-gray-900 dark:text-gray-100";
  return (
    <div className={`rounded-lg border p-2 ${cls}`}>
      <div className="text-[10px] font-bold uppercase tracking-wider opacity-70">{label}</div>
      <div className="text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function CopiarDeMenu({
  daysAtivos, onPick, abrirParaCima,
}: { daysAtivos: typeof WEEKDAYS; onPick: (idx: number) => void; abrirParaCima?: boolean }) {
  const [open, setOpen] = useState(false);
  if (daysAtivos.length === 0) return <span className="text-xs text-gray-300">—</span>;
  return (
    <div className="relative inline-block">
      <button type="button" onClick={() => setOpen(o => !o)} title="Copiar de outro dia"
        className="text-xs text-gray-400 hover:text-indigo-600"><ClipboardList size={14} /></button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className={`absolute right-0 ${abrirParaCima ? "bottom-full mb-1" : "top-full mt-1"} z-20 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg overflow-hidden`}>
            {daysAtivos.map(d => (
              <button key={d.idx} type="button"
                onClick={() => { onPick(d.idx); setOpen(false); }}
                className="block w-full text-left px-3 py-1.5 text-xs hover:bg-gray-100 dark:hover:bg-gray-800 whitespace-nowrap">
                Copiar de {d.short}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Modal: importar de outro empregado ─────────────────────────────────────

function ImportarHorarioModal({
  empregadoAtual, restaurantId, onPick, onClose,
}: {
  empregadoAtual: Empregado;
  restaurantId: string;
  onPick: (s: WorkSchedule) => void;
  onClose: () => void;
}) {
  const [empregados, setEmpregados] = useState<Empregado[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const q = query(collection(db, "empregados"), where("restaurantId", "==", restaurantId));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Empregado);
      // Filtra: não o atual + tem workSchedules
      setEmpregados(list.filter(e => e.id !== empregadoAtual.id && (e.workSchedules?.length || 0) > 0));
      setLoading(false);
    });
    return () => unsub();
  }, [empregadoAtual.id, restaurantId]);

  return (
    <Modal title="Importar horário de outro empregado" onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-3">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Copia o horário VIGENTE HOJE do empregado escolhido. Você ainda precisa ajustar a vigência e salvar.
        </p>
        {loading ? (
          <div className="text-sm text-gray-500">Carregando...</div>
        ) : empregados.length === 0 ? (
          <div className="text-center py-6">
            <div className="flex justify-center mb-2 text-gray-400"><Users size={30} /></div>
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Nenhum outro empregado com horário cadastrado.
            </p>
          </div>
        ) : (
          <div className="space-y-1 max-h-[400px] overflow-y-auto">
            {empregados.map(emp => {
              const vigente = getActiveWorkSchedule(emp.workSchedules, todayYmd());
              if (!vigente) return null;
              return (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => onPick(vigente)}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-800 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 hover:border-indigo-300 dark:hover:border-indigo-700 text-left transition-colors"
                >
                  <div>
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100">{emp.nome}</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">
                      {vigente.type === "alternating" && vigente.weeks
                        ? `Alternada · A: ${fmtHHMM(vigente.weeks.A.totalContract)} · B: ${fmtHHMM(vigente.weeks.B.totalContract)}`
                        : `Horário único · ${fmtHHMM(vigente.totalContract)} semanais`}
                    </div>
                  </div>
                  <span className="text-indigo-600 dark:text-indigo-400 text-sm">›</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

// Type re-export pra não importar de horarios em outros lugares
export type { ValidacaoResultado };
