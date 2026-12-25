import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { useAuth } from "../../core/auth/AuthContext";
import { canExcluirPessoa } from "../../core/auth/permissions";  // pra checar isMaster
import { Input } from "../../core/ui/Input";
import { DateField } from "../../core/ui/DateField";
import { Button } from "../../core/ui/Button";
import { Lock, Pencil, ClipboardList, Lightbulb, TriangleAlert, Repeat, BarChart3, Tag, Check } from "lucide-react";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { logAudit } from "../../core/audit/versionedChange";
import { todayYmd } from "../../core/utils/date";
import { AREAS } from "../../core/types";
import type { Area, AreaPercentConfig, Cargo, Empregado, SplitVersion } from "../../core/types";
import {
  computeAreaPercentages, countEmpregadosRegistradosNaArea,
  defaultPercentages, getActiveSplitVersion,
} from "./splitRules";
import { HistoricoRegrasTab } from "./HistoricoRegrasTab";

type Props = {
  rid: string;
  onClose: () => void;
};

export function RegrasDivisaoConfig({ rid, onClose: _ }: Props) {
  const { pessoa: me } = useAuth();
  const [tab, setTab] = useState<"editar" | "historico">("editar");
  const [versions, setVersions] = useState<SplitVersion[]>([]);
  const [empregados, setEmpregados] = useState<Empregado[]>([]);
  const [cargos, setCargos] = useState<Cargo[]>([]);

  // Permissão especial dedicada
  const podeConfigurarRegra = me?.isMaster
    || me?.specialPermissions?.[rid]?.gorjetasConfigurarRegra === true
    // Master mestre por convenção
    || canExcluirPessoa(me, rid);  // reuso ergonômico (master também pode)

  // Carrega versões
  useEffect(() => {
    const q = query(collection(db, "splitVersions"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }) as SplitVersion);
      list.sort((a, b) => (b.effectiveFrom || "").localeCompare(a.effectiveFrom || ""));
      setVersions(list);
    });
    return () => unsub();
  }, [rid]);

  // Empregados (pra calcular % efetivo das áreas variáveis)
  useEffect(() => {
    const q = query(collection(db, "empregados"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      setEmpregados(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Empregado));
    });
    return () => unsub();
  }, [rid]);

  useEffect(() => {
    const q = query(collection(db, "cargos"), where("restaurantId", "==", rid));
    const unsub = onSnapshot(q, (snap) => {
      setCargos(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Cargo));
    });
    return () => unsub();
  }, [rid]);

  const versaoVigente = useMemo(
    () => getActiveSplitVersion(versions, todayYmd()),
    [versions],
  );

  // Form
  const [mode, setMode] = useState<"global_points" | "area_points">(versaoVigente?.mode || "global_points");
  const [percentages, setPercentages] = useState<NonNullable<SplitVersion["percentages"]>>(
    versaoVigente?.percentages || defaultPercentages(),
  );
  const [taxRate, setTaxRate] = useState<string>(String(versaoVigente?.taxRate ?? 0));
  const [effectiveFrom, setEffectiveFrom] = useState(todayYmd());
  const [meetingDate, setMeetingDate] = useState("");
  const [meetingLocation, setMeetingLocation] = useState("");
  const [motivo, setMotivo] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [savedAt, setSavedAt] = useState("");

  // Re-sincroniza quando versão vigente muda (após salvar)
  useEffect(() => {
    if (versaoVigente) {
      setMode(versaoVigente.mode);
      setPercentages(versaoVigente.percentages || defaultPercentages());
      setTaxRate(String(versaoVigente.taxRate ?? 0));
    }
  }, [versaoVigente]);

  // Calcula % efetivo de cada área HOJE (com N empregados ativos)
  const cargoMap = useMemo(() =>
    Object.fromEntries(cargos.map(c => [c.id, { area: c.area, tipoVinculo: c.tipoVinculo }])),
    [cargos]
  );
  const empregadosPorArea = useMemo(() => {
    const m: Partial<Record<Area, number>> = {};
    AREAS.forEach(a => {
      m[a] = countEmpregadosRegistradosNaArea(empregados, cargoMap, a, todayYmd());
    });
    return m;
  }, [empregados, cargoMap]);
  const finalPct = useMemo(
    () => computeAreaPercentages(percentages, empregadosPorArea),
    [percentages, empregadosPorArea],
  );
  const somaFinal = useMemo(
    () => Object.values(finalPct).reduce((s, v) => s + v, 0),
    [finalPct],
  );

  function setAreaConfig(area: Area, cfg: AreaPercentConfig) {
    setPercentages(p => ({ ...p, [area]: cfg }));
  }

  // Calcula o dia anterior (effectiveUntil da regra atual = nova.from - 1 dia)
  function diaAnterior(ymd: string): string {
    const [y, m, d] = ymd.split("-").map(Number);
    const dt = new Date(y, m - 1, d - 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  async function salvar() {
    if (!me) return;
    if (!podeConfigurarRegra) {
      setErr("Sem permissão. Pede 'gorjetasConfigurarRegra' pro master.");
      return;
    }
    // Aceita vírgula OU ponto (BR + US) — substitui antes do parseFloat
    const tax = parseFloat((taxRate || "").replace(",", ".")) || 0;
    if (tax < 0 || tax > 100) { setErr("Retenção entre 0 e 100"); return; }
    if (!effectiveFrom) { setErr("Data de vigência obrigatória"); return; }
    // Invariante de produto: nova regra só pode começar APÓS o início da atual.
    // Se permitido < ou =, a anterior teria que encerrar em data inexistente.
    if (versaoVigente && effectiveFrom <= versaoVigente.effectiveFrom) {
      setErr(`Nova regra precisa começar DEPOIS de ${versaoVigente.effectiveFrom} (data de início da regra atual).`);
      return;
    }
    setErr("");
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const novaVersao: Omit<SplitVersion, "id"> = {
        restaurantId: rid,
        effectiveFrom,
        effectiveUntil: null,        // vigente indefinidamente até nova suceder
        mode,
        ...(mode === "area_points" ? { percentages } : {}),
        taxRate: tax,
        ata: {
          meetingDate: meetingDate || undefined,
          meetingLocation: meetingLocation.trim() || undefined,
          motivo: motivo.trim() || undefined,
        },
        status: "active",
        createdAt: now,
        createdBy: me.id,
      };
      // Encerra a regra atual em (nova.from - 1) — invariante de cobertura contínua
      if (versaoVigente) {
        await updateDoc(doc(db, "splitVersions", versaoVigente.id), {
          effectiveUntil: diaAnterior(effectiveFrom),
        });
      }
      await addDoc(collection(db, "splitVersions"), sanitizeForFirestore(novaVersao));
      await logAudit({
        entityType: "restaurant",
        entityId: rid,
        restaurantId: rid,
        acao: "alterado",
        diff: {
          regraDivisao: { antes: versaoVigente?.id || null, depois: "nova versão" },
          modo: { antes: versaoVigente?.mode || null, depois: mode },
          taxRate: { antes: versaoVigente?.taxRate ?? null, depois: tax },
          effectiveFrom: { antes: versaoVigente?.effectiveFrom || null, depois: effectiveFrom },
        },
        motivo: motivo.trim() || undefined,
        registradoPor: me.id,
      });
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
    } catch (e) {
      console.error(e);
      setErr(e instanceof Error ? e.message : "Erro");
    } finally {
      setSaving(false);
    }
  }

  if (!podeConfigurarRegra) {
    return (
      <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-800 dark:text-amber-300">
        <Lock size={13} className="inline align-[-2px] mr-1"/>Mudar regras de divisão exige permissão especial <code>gorjetasConfigurarRegra</code>.
        Peça pro master te dar essa permissão em Pessoas → Permissões → Especiais.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="text-xs text-gray-500 dark:text-gray-400">
        Regras de divisão de gorjeta. Mudanças criam nova versão com data de vigência.
        Cada versão pode gerar uma <strong>Ata de Assembleia</strong>.
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200 dark:border-gray-800 -mx-1">
        <button
          type="button"
          onClick={() => setTab("editar")}
          className={`px-3 py-1.5 text-xs font-medium border-b-2 transition-colors ${
            tab === "editar"
              ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
              : "border-transparent text-gray-500"
          }`}
        >
          <span className="inline-flex items-center gap-1"><Pencil size={13}/> Nova versão</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("historico")}
          className={`px-3 py-1.5 text-xs font-medium border-b-2 transition-colors ${
            tab === "historico"
              ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
              : "border-transparent text-gray-500"
          }`}
        >
          <span className="inline-flex items-center gap-1"><ClipboardList size={13}/> Histórico ({versions.length})</span>
        </button>
      </div>

      {tab === "historico" && <HistoricoRegrasTab rid={rid} />}

      {tab === "editar" && (
        <>
      {/* Versão vigente */}
      {versaoVigente ? (
        <div className="text-xs bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-lg px-3 py-2 text-emerald-800 dark:text-emerald-300">
          ✓ <strong>Regra atual vigente desde {versaoVigente.effectiveFrom}.</strong>{" "}
          Modo: {versaoVigente.mode === "global_points" ? "Pontos Globais" : "Por Área + Pontos"}.
          Retenção: {versaoVigente.taxRate}%.
          <div className="mt-1 text-[11px] opacity-80">
            <Lightbulb size={12} className="inline align-[-2px] mr-1"/>Pra inativar esta regra, cadastre uma nova abaixo — a atual é encerrada
            automaticamente no dia anterior à nova vigência (cobertura contínua).
          </div>
        </div>
      ) : (
        <div className="text-xs bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2 text-amber-800 dark:text-amber-300">
          <TriangleAlert size={13} className="inline align-[-2px] mr-1"/><strong>Sem regra cadastrada.</strong> Esta vai ser a primeira regra de divisão
          deste restaurante. Datas antes da vigência ficam sem regra (gorjetas lançadas
          nesses dias não vão dividir até que uma regra cubra).
        </div>
      )}

      {/* Pré-visualização do "encerrar regra atual" — só com effectiveFrom válido */}
      {versaoVigente && effectiveFrom > versaoVigente.effectiveFrom && (
        <div className="text-xs bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-lg px-3 py-2 text-indigo-800 dark:text-indigo-300">
          <Repeat size={12} className="inline align-[-2px] mr-1"/>Ao salvar:
          <ul className="list-disc ml-5 mt-1 space-y-0.5">
            <li>Regra atual será <strong>encerrada em {(() => {
              const [y, m, d] = effectiveFrom.split("-").map(Number);
              const dt = new Date(y, m - 1, d - 1);
              return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
            })()}</strong>.</li>
            <li>Nova regra vale <strong>a partir de {effectiveFrom.split("-").reverse().join("/")}</strong> em diante.</li>
          </ul>
        </div>
      )}

      {/* Modo */}
      <div>
        <label className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 block mb-2">
          Modo de divisão
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode("global_points")}
            className={`px-3 py-2 rounded-lg border text-sm text-left transition-colors ${
              mode === "global_points"
                ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-900/30"
                : "border-gray-200 dark:border-gray-800 hover:bg-gray-50"
            }`}
          >
            <div className="font-medium inline-flex items-center gap-1"><BarChart3 size={13}/> Pontos Globais</div>
            <div className="text-xs text-gray-500 mt-1">Líquido inteiro dividido pelos pontos do cargo de quem trabalhou</div>
          </button>
          <button
            type="button"
            onClick={() => setMode("area_points")}
            className={`px-3 py-2 rounded-lg border text-sm text-left transition-colors ${
              mode === "area_points"
                ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-900/30"
                : "border-gray-200 dark:border-gray-800 hover:bg-gray-50"
            }`}
          >
            <div className="font-medium inline-flex items-center gap-1"><Tag size={13}/> Por Área + Pontos</div>
            <div className="text-xs text-gray-500 mt-1">Primeiro divide entre áreas (% configurável); dentro da área por pontos</div>
          </button>
        </div>
      </div>

      {/* Áreas (só se modo área) */}
      {mode === "area_points" && (
        <div className="border border-gray-200 dark:border-gray-800 rounded-lg overflow-hidden">
          <div className="grid grid-cols-[1fr_140px_120px_80px] gap-2 px-3 py-2 bg-gray-50 dark:bg-gray-800 text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400">
            <div>Área</div>
            <div>Tipo</div>
            <div className="text-right">Valor</div>
            <div className="text-right">% Efetivo hoje</div>
          </div>
          {AREAS.map(area => {
            const cfg = percentages[area];
            const empN = empregadosPorArea[area] || 0;
            return (
              <div key={area} className="grid grid-cols-[1fr_140px_120px_80px] gap-2 px-3 py-2 items-center border-t border-gray-100 dark:border-gray-800 text-sm">
                <div className="font-medium">{area}</div>
                <select
                  value={cfg.type}
                  onChange={(e) => setAreaConfig(area, e.target.value === "fixed"
                    ? { type: "fixed", value: 0 }
                    : { type: "perEmployee", valuePerEmp: 0 })}
                  className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900"
                >
                  <option value="fixed">Fixo (%)</option>
                  <option value="perEmployee">Variável (% × N)</option>
                </select>
                <div>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={String(cfg.type === "fixed" ? cfg.value : cfg.valuePerEmp).replace(".", ",")}
                    onChange={(e) => {
                      // Aceita vírgula OU ponto como separador decimal (BR + US)
                      const v = parseFloat(e.target.value.replace(",", ".")) || 0;
                      if (cfg.type === "fixed") setAreaConfig(area, { type: "fixed", value: v });
                      else setAreaConfig(area, { type: "perEmployee", valuePerEmp: v });
                    }}
                    className="w-full px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-right"
                  />
                  {cfg.type === "perEmployee" && (
                    <div className="text-[10px] text-gray-500 mt-0.5">× {empN} empregado{empN !== 1 ? "s" : ""} = {(cfg.valuePerEmp * empN).toFixed(2)}%</div>
                  )}
                </div>
                <div className="text-right tabular-nums font-semibold">
                  {finalPct[area].toFixed(2)}%
                </div>
              </div>
            );
          })}
          <div className={`grid grid-cols-[1fr_140px_120px_80px] gap-2 px-3 py-2 items-center border-t-2 ${
            Math.abs(somaFinal - 100) < 0.01 ? "border-emerald-300 bg-emerald-50/30 dark:bg-emerald-900/10" : "border-rose-300 bg-rose-50/30 dark:bg-rose-900/10"
          }`}>
            <div className="font-bold text-sm">Soma</div>
            <div></div>
            <div></div>
            <div className={`text-right font-bold tabular-nums ${
              Math.abs(somaFinal - 100) < 0.01 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"
            }`}>
              {somaFinal.toFixed(2)}%
              {Math.abs(somaFinal - 100) < 0.01 ? <Check size={12} className="inline align-[-1px] ml-1"/> : <TriangleAlert size={12} className="inline align-[-1px] ml-1"/>}
            </div>
          </div>
        </div>
      )}

      {/* Retenção */}
      <Input
        label="Retenção da gorjeta (%)"
        type="text"
        inputMode="decimal"
        value={taxRate}
        onChange={(e) => setTaxRate(e.target.value)}
        placeholder="ex: 33"
      />

      {/* Vigência + Ata */}
      <div className="border-t border-gray-200 dark:border-gray-800 pt-3">
        <label className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 block mb-2">
          Nova versão
        </label>
        <div className="grid grid-cols-2 gap-3">
          <DateField
            label="Vigente a partir de *"
            value={effectiveFrom}
            onChange={(e) => setEffectiveFrom(e.target.value)}
          />
          <DateField
            label="Data da assembleia (ata)"
            value={meetingDate}
            onChange={(e) => setMeetingDate(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <Input
            label="Local da assembleia"
            value={meetingLocation}
            onChange={(e) => setMeetingLocation(e.target.value)}
            placeholder="ex: Sede do restaurante"
          />
          <Input
            label="Motivo / observação"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="ex: ajuste de %"
          />
        </div>
      </div>

      {err && <div className="text-sm text-rose-600">{err}</div>}

      <div className="flex justify-end items-center gap-3 pt-2 border-t border-gray-200 dark:border-gray-800">
        {savedAt && <span className="text-xs text-emerald-600">✓ Salvo às {savedAt}</span>}
        <Button onClick={salvar} disabled={saving || (mode === "area_points" && Math.abs(somaFinal - 100) >= 0.01)}>
          {saving ? "Salvando..." : "Salvar nova versão"}
        </Button>
      </div>
        </>
      )}
    </div>
  );
}
