import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Lock, Globe, Lightbulb, Settings, Pencil, Building2, MapPin, Cloud, CalendarDays, Coins, Megaphone, Square, Store, ChefHat, type LucideIcon } from "lucide-react";
import { addDoc, collection, deleteDoc, doc, getDocs, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { useAuth } from "../../core/auth/AuthContext";
import { useRestaurant } from "../../core/restaurant/RestaurantContext";
import { canConfig } from "../../core/auth/permissions";
import { CARGA_SEMANAL_MIN_DEFAULT, CARGA_SEMANAL_MAX_DEFAULT } from "../../core/escala/horarios";
import { Button } from "../../core/ui/Button";
import { Input } from "../../core/ui/Input";
import { AREA_INFO, modulesByArea, getModule } from "../../config/modules";
import { ModuleIcon } from "../../core/ui/ModuleIcon";
import { UNIDADE_TIPO_LABEL } from "../../core/types";
import type { Endereco, ModuleArea, ModuleId, Unidade, UnidadeTipo } from "../../core/types";
import { isValidSubdomain } from "../../core/restaurant/subdomain";
import { pickDriveFolder } from "../../core/google/drivePicker";
import { getFolderOwnerId, stampFolderOwner } from "../../core/google/driveShared";
import { fmtBR } from "../../core/utils/date";
import { EncerrarUnidadeModal } from "./EncerrarUnidadeModal";
import { PageContainer } from "../../core/ui/PageContainer";

export function ConfiguracoesPage({ modo }: { modo?: "dados" | "modulos" } = {}) {
  const { pessoa: me } = useAuth();
  const { restaurants } = useRestaurant();
  // URL é source of truth — busca o restaurante pelo rid da rota, não do contexto
  const { rid: ridParam } = useParams<{ rid: string }>();
  const rid = ridParam || "";
  const activeRestaurant = restaurants.find(r => r.id === rid) || null;
  const podeConfig = canConfig(me, rid, "configuracoes");

  const [form, setForm] = useState({
    nome: activeRestaurant?.nome || "",
    razaoSocial: activeRestaurant?.razaoSocial || "",
    codigoContabil: activeRestaurant?.codigoContabil || "",
    cnpj: activeRestaurant?.cnpj || "",
    subdomain: activeRestaurant?.subdomain || "",
    restaurante: activeRestaurant?.restaurante !== false,  // default true (retrocompat)
  });
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [err, setErr] = useState("");
  const [editData, setEditData] = useState(false); // dados travados até clicar Editar
  function resetForm() {
    setForm({
      nome: activeRestaurant?.nome || "",
      razaoSocial: activeRestaurant?.razaoSocial || "",
      codigoContabil: activeRestaurant?.codigoContabil || "",
      cnpj: activeRestaurant?.cnpj || "",
      subdomain: activeRestaurant?.subdomain || "",
      restaurante: activeRestaurant?.restaurante !== false,
    });
    setErr("");
  }

  if (!activeRestaurant) {
    return <div className="text-gray-500">Selecione um restaurante.</div>;
  }
  if (!podeConfig) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center">
        <div className="flex justify-center mb-3"><Lock size={36} /></div>
        <p className="text-gray-700 dark:text-gray-300 font-medium">Sem permissão</p>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">Você não tem acesso pra editar configurações deste restaurante.</p>
      </div>
    );
  }

  // Filtra IDs de módulos que NÃO existem mais no registry (ex: "equipe" antigo).
  // Checa existência direto no registry — independente de área (a reorg por
  // persona mudou as áreas; filtrar por área hardcoded zerava todos os checks).
  const modulosAtivos = (activeRestaurant.modulosAtivos || []).filter(id => !!getModule(id));

  async function toggleModulo(moduleId: ModuleId) {
    if (!rid) return;
    // Sempre persiste a versão LIMPA (sem IDs órfãos)
    const novos = modulosAtivos.includes(moduleId)
      ? modulosAtivos.filter(m => m !== moduleId)
      : [...modulosAtivos, moduleId];
    await updateDoc(doc(db, "restaurants", rid), { modulosAtivos: novos });
  }

  async function salvarBasico() {
    if (!rid) return;
    setErr("");
    // Valida subdomain
    const sub = form.subdomain.trim().toLowerCase();
    if (sub && !isValidSubdomain(sub)) {
      setErr("Subdomínio inválido. Use 3-30 caracteres, só letras minúsculas, números e hífen (ex: 'lobozo', 'bar-do-bicho').");
      return;
    }
    // Valida unicidade entre restaurantes
    if (sub && restaurants.some(r => r.id !== rid && (r.subdomain || "").toLowerCase() === sub)) {
      setErr(`O subdomínio "${sub}" já está em uso por outro restaurante.`);
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, "restaurants", rid), {
        nome: form.nome.trim(),
        razaoSocial: form.razaoSocial.trim() || null,
        codigoContabil: form.codigoContabil.trim() || null,
        cnpj: form.cnpj.trim() || null,
        subdomain: sub || null,
        restaurante: form.restaurante,
      });
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
      setEditData(false); // trava de volta após salvar
    } catch (e) {
      console.error(e);
      alert("Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  // Área "master" (Tarefas + Planner) só aparece pro master ligar/desligar.
  const areas: ModuleArea[] = me?.isMaster
    ? ["minhas", "ops", "dp", "planejamento", "inst", "master"]
    : ["minhas", "ops", "dp", "planejamento", "inst"];

  return (
    <PageContainer variant="form" className="space-y-6">
      {/* modo "dados" (ou guarda-chuva) → dados da empresa; modo "modulos" → só os módulos ativos */}
      {modo !== "modulos" && (<>
      {/* Dados básicos */}
      <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-4 text-gray-900 dark:text-gray-100">Dados do restaurante</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Nome" value={form.nome} disabled={!editData} onChange={(e) => setForm({ ...form, nome: e.target.value })} className={!editData ? "bg-gray-50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-400 cursor-not-allowed" : ""} />
          <Input label="Razão social" value={form.razaoSocial} disabled={!editData} onChange={(e) => setForm({ ...form, razaoSocial: e.target.value })} placeholder="ex: SOROROCA BAR LTDA" className={!editData ? "bg-gray-50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-400 cursor-not-allowed" : ""} />
          <Input label="CNPJ" value={form.cnpj} disabled={!editData} onChange={(e) => setForm({ ...form, cnpj: e.target.value })} placeholder="00.000.000/0000-00" className={!editData ? "bg-gray-50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-400 cursor-not-allowed" : ""} />
          <Input label="Código contábil" value={form.codigoContabil} disabled={!editData} onChange={(e) => setForm({ ...form, codigoContabil: e.target.value.replace(/\D/g, "") })} placeholder="ex: 2992" className={!editData ? "bg-gray-50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-400 cursor-not-allowed" : ""} />
        </div>

        {/* Subdomain — porta de entrada brandada */}
        <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800">
          <label className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 mb-2 inline-flex items-center gap-1.5">
            <Globe size={13} /> Subdomínio público
          </label>
          <div className="flex items-center gap-2">
            <Input
              value={form.subdomain}
              disabled={!editData}
              onChange={(e) => setForm({ ...form, subdomain: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })}
              placeholder="ex: lobozo"
              className={`flex-1 ${!editData ? "bg-gray-50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-400 cursor-not-allowed" : ""}`}
            />
            <span className="text-sm text-gray-500 whitespace-nowrap">.planejamento.app</span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">
            Endereço próprio pra equipe acessar:{" "}
            {form.subdomain ? (
              <strong className="text-indigo-600 dark:text-indigo-400">
                {form.subdomain}.planejamento.app
              </strong>
            ) : (
              <em>(nenhum subdomínio configurado)</em>
            )}
            . 3-30 caracteres, letras minúsculas/números/hífen.
          </p>
        </div>

        {/* Tipo de entidade — restaurante vs. gestão pessoal/escritório */}
        <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800">
          <label className={`flex items-start gap-2.5 ${editData ? "cursor-pointer" : "cursor-not-allowed opacity-70"}`}>
            <input type="checkbox" checked={form.restaurante} disabled={!editData} onChange={(e) => setForm({ ...form, restaurante: e.target.checked })} className="mt-0.5" />
            <span>
              <span className="text-sm font-medium text-gray-900 dark:text-gray-100">É um restaurante</span>
              <span className="block text-xs text-gray-500 dark:text-gray-400">Desmarque em entidades de gestão pessoal ou escritório (não operacional). Só organiza — os módulos continuam escolhidos manualmente acima.</span>
            </span>
          </label>
        </div>

        <p className="text-xs text-gray-500 dark:text-gray-400 mt-3 inline-flex items-start gap-1.5">
          <Lightbulb size={13} className="shrink-0 mt-0.5" /> <span>Configurações específicas (gorjetas, VT, etc.) ficam dentro de cada módulo — clica no <Settings size={12} className="inline" /> no canto superior direito.</span>
        </p>
        {err && <div className="text-sm text-rose-600 mt-2">{err}</div>}
        <div className="flex items-center gap-3 mt-4">
          {!editData ? (
            <>
              <Button variant="secondary" className="inline-flex items-center gap-1" onClick={() => { setSavedAt(""); setEditData(true); }}><Pencil size={14} /> Editar</Button>
              <span className="text-xs text-gray-400 flex items-center gap-1"><Lock size={12} /> Dados protegidos — clique em Editar pra alterar</span>
            </>
          ) : (
            <>
              <Button onClick={salvarBasico} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</Button>
              <Button variant="ghost" onClick={() => { resetForm(); setEditData(false); }} disabled={saving}>Cancelar</Button>
            </>
          )}
          {savedAt && <span className="text-xs text-green-600 dark:text-green-400">✓ Salvo às {savedAt}</span>}
        </div>
      </section>

      {/* Unidades */}
      <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-1 text-gray-900 dark:text-gray-100 inline-flex items-center gap-1.5"><Building2 size={17} /> Unidades</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
          Use múltiplas unidades quando seu restaurante tem mais de um endereço
          (matriz + filial, ou casa principal + cozinha de produção).
          Cada unidade vai aparecer na escala e gorjeta com seus próprios dados.
        </p>
        <UnidadesForm
          rid={rid}
          atual={{
            multiUnidades: activeRestaurant.multiUnidades || false,
            unidades: activeRestaurant.unidades || [],
          }}
        />
      </section>

      {/* Endereços — cadastro compartilhado (Contas Fixas + Manutenções) */}
      <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-1 text-gray-900 dark:text-gray-100 inline-flex items-center gap-1.5"><MapPin size={17} /> Endereços</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
          Endereços físicos desta empresa. Usados pelos módulos de <b>Contas Fixas</b> e
          <b> Manutenções/Licenças</b> (cada item amarra a um endereço). Um endereço encerrado
          fica <b>inativo</b> (guarda o histórico). No futuro dá pra transferir um endereço pra outra empresa.
        </p>
        <EnderecosForm rid={rid} meId={me?.id} />
      </section>

      {/* Carga horária */}
      <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-1 text-gray-900 dark:text-gray-100">Horário de trabalho</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
          Limites de carga semanal aplicados nas validações CLT do horário de cada empregado.
          Padrão: sem mínimo (0:00) e teto de 42:00 (lei nova). Deixe o mínimo em 0:00 pra não travar jornadas parciais.
        </p>
        <CargaHorariaForm
          rid={rid}
          atual={activeRestaurant.horarioConfig || {}}
        />
      </section>

      {/* Google Drive — pasta raiz única do restaurante */}
      <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-1 text-gray-900 dark:text-gray-100 inline-flex items-center gap-1.5"><Cloud size={17} /> Google Drive</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
          Escolha <b>uma pasta do seu Drive</b> para este restaurante. O sistema cria uma
          pasta <code>planejamento.app</code> dentro dela e organiza tudo por módulo
          (fotos da Segurança Sanitária, e futuramente os demais). Uma raiz só — sem indicar pasta por módulo.
        </p>
        <DriveRaizForm rid={rid} atualId={activeRestaurant.driveRootFolderId} atualNome={activeRestaurant.driveRootFolderNome} podeConfig={podeConfig} />
      </section>

      {/* Portal do Empregado */}
      <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-1 text-gray-900 dark:text-gray-100">Portal do Empregado</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
          O que TODOS os empregados deste restaurante veem ao logar.
          Aplica igual pra todos — sem customização individual.
        </p>
        <PortalEmpregadoToggles
          rid={rid}
          atual={activeRestaurant.portalEmpregado || {}}
        />
      </section>
      </>)}

      {modo !== "dados" && (
      /* Módulos ativos */
      <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-1 text-gray-900 dark:text-gray-100">Módulos ativos</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">Escolha quais módulos esse restaurante usa. Apenas os ativos aparecem pra equipe.</p>
        <div className="space-y-5">
          {areas.map(area => {
            const mods = modulesByArea(area).filter(m => !m.descontinuado);   // esconde módulos descontinuados do Config
            if (mods.length === 0) return null; // pula áreas sem módulos (ex: master vazio)
            const info = AREA_INFO[area];
            return (
              <div key={area}>
                <div className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: info.color }}>
                  {info.label}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {mods.map(m => {
                    const ativo = modulosAtivos.includes(m.id);
                    const disabled = m.status !== "ativo";
                    return (
                      <button
                        key={m.id}
                        onClick={() => !disabled && toggleModulo(m.id)}
                        disabled={disabled}
                        className={`flex items-center gap-3 px-3 py-2 rounded-lg border text-left transition-colors
                          ${ativo
                            ? "bg-indigo-50 dark:bg-indigo-900/30 border-indigo-300 dark:border-indigo-700"
                            : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800"}
                          ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}
                        `}
                      >
                        <ModuleIcon name={m.icon} size={22} />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-gray-900 dark:text-gray-100">{m.label}</div>
                          {disabled && <div className="text-[10px] text-gray-400 uppercase">{m.status === "em-breve" ? "em breve" : "próx. sprints"}</div>}
                        </div>
                        <input type="checkbox" checked={ativo} readOnly className="pointer-events-none" />
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      )}
    </PageContainer>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Pasta raiz do Drive (única por restaurante)
// ────────────────────────────────────────────────────────────────────────────
function DriveRaizForm({ rid, atualId, atualNome, podeConfig }: {
  rid: string; atualId?: string; atualNome?: string; podeConfig: boolean;
}) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  async function escolher() {
    setErro(""); setSalvando(true);
    try {
      const pasta = await pickDriveFolder("Pasta raiz deste restaurante no Drive");
      if (!pasta) return;
      // Trava anti-mistura 1: nenhuma OUTRA empresa pode apontar pra mesma pasta
      // raiz (senão os documentos das duas se misturariam na mesma árvore).
      const mesmas = await getDocs(query(collection(db, "restaurants"), where("driveRootFolderId", "==", pasta.id)));
      const outra = mesmas.docs.find((d) => d.id !== rid);
      if (outra) {
        const nomeOutra = (outra.data() as { nome?: string }).nome || "outra empresa";
        setErro(`Essa pasta já é a raiz de "${nomeOutra}". Escolha uma pasta diferente — duas empresas não podem compartilhar a mesma raiz no Drive.`);
        return;
      }
      // Trava anti-mistura 2: a pasta não pode estar carimbada como de outra
      // empresa (só vale com a conta central; senão retorna null e é ignorado).
      const dono = await getFolderOwnerId(pasta.id);
      if (dono && dono !== rid) {
        setErro("Essa pasta do Drive está carimbada como de outra empresa. Escolha uma pasta vazia ou própria desta empresa.");
        return;
      }
      await updateDoc(doc(db, "restaurants", rid), { driveRootFolderId: pasta.id, driveRootFolderNome: pasta.name });
      // Carimba a pasta como desta empresa — protege os uploads futuros.
      await stampFolderOwner(pasta.id, rid);
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao selecionar a pasta."); }
    finally { setSalvando(false); }
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 text-sm min-w-[180px]">
          {atualId
            ? <>Pasta: <b className="text-gray-900 dark:text-gray-100">{atualNome || "(selecionada)"}</b> <span className="text-emerald-600 dark:text-emerald-400">✓</span></>
            : <span className="text-gray-500 dark:text-gray-400">Nenhuma pasta definida ainda.</span>}
        </div>
        {podeConfig && (
          <Button variant="secondary" size="sm" disabled={salvando} onClick={() => void escolher()}>
            {salvando ? "Salvando…" : atualId ? "Trocar pasta" : "Selecionar pasta"}
          </Button>
        )}
      </div>
      {erro && <div className="text-xs text-rose-600">{erro}</div>}
      {atualId && <p className="text-[11px] text-gray-400">Dentro dela: <code>planejamento.app / Segurança Sanitária / (uma pasta por avaliação)</code>.</p>}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Toggles do Portal do Empregado
// ────────────────────────────────────────────────────────────────────────────

type PortalConfig = NonNullable<ReturnType<() => { escala?: boolean; gorjetas?: boolean; comunicados?: boolean }>>;

const ITENS_PORTAL: { key: keyof PortalConfig; icon: LucideIcon; label: string; desc: string }[] = [
  { key: "escala",      icon: CalendarDays, label: "Minha escala",     desc: "Empregado vê só os dias dele no mês" },
  { key: "gorjetas",    icon: Coins,        label: "Minhas gorjetas",  desc: "Extrato de gorjetas recebidas" },
  { key: "comunicados", icon: Megaphone,    label: "Comunicados",      desc: "Avisos e comunicados do restaurante" },
];

function PortalEmpregadoToggles({ rid, atual }: { rid: string; atual: PortalConfig }) {
  const [config, setConfig] = useState<PortalConfig>({
    escala:      atual.escala      !== false,
    gorjetas:    atual.gorjetas    !== false,
    comunicados: atual.comunicados !== false,
  });
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState("");

  async function toggle(key: keyof PortalConfig) {
    const next = { ...config, [key]: !config[key] };
    setConfig(next);
    setSavingKey(key);
    try {
      await updateDoc(doc(db, "restaurants", rid), { portalEmpregado: next });
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
    } catch (e) {
      console.error(e);
      // Reverte em caso de erro
      setConfig(config);
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <div className="space-y-2">
      {ITENS_PORTAL.map(item => {
        const ativo = !!config[item.key];
        const isSaving = savingKey === item.key;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => toggle(item.key)}
            disabled={isSaving}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg border text-left transition-colors
              ${ativo
                ? "bg-emerald-50 dark:bg-emerald-900/20 border-emerald-300 dark:border-emerald-700"
                : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800"}
              ${isSaving ? "opacity-60 cursor-wait" : "cursor-pointer"}
            `}
          >
            <span className="text-gray-600 dark:text-gray-300"><item.icon size={20} /></span>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                {item.label}
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400">{item.desc}</div>
            </div>
            <input type="checkbox" checked={ativo} readOnly className="pointer-events-none" />
          </button>
        );
      })}
      {savedAt && (
        <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-2">
          ✓ Atualizado às {savedAt}
        </p>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Carga horária do restaurante (HH:MM mínima/máxima)
// ────────────────────────────────────────────────────────────────────────────

function CargaHorariaForm({ rid, atual }: {
  rid: string;
  atual: { cargaSemanalMinMin?: number; cargaSemanalMaxMin?: number };
}) {
  const minMin = atual.cargaSemanalMinMin ?? CARGA_SEMANAL_MIN_DEFAULT; // sem mínimo
  const maxMin = atual.cargaSemanalMaxMin ?? CARGA_SEMANAL_MAX_DEFAULT; // 42:00
  const [minStr, setMinStr] = useState(minToHHMM(minMin));
  const [maxStr, setMaxStr] = useState(minToHHMM(maxMin));
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [err, setErr] = useState("");

  async function salvar() {
    const minM = hhmmToMin(minStr);
    const maxM = hhmmToMin(maxStr);
    if (minM === null || maxM === null) {
      setErr("Use formato HH:MM (ex: 0:00, 42:00)");
      return;
    }
    if (minM > maxM) {
      setErr("Mínimo não pode ser maior que máximo");
      return;
    }
    setErr("");
    setSaving(true);
    try {
      await updateDoc(doc(db, "restaurants", rid), {
        horarioConfig: {
          cargaSemanalMinMin: minM,
          cargaSemanalMaxMin: maxM,
        },
      });
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="grid grid-cols-2 gap-3">
        <Input
          label="Carga semanal MÍNIMA (HH:MM)"
          value={minStr}
          onChange={(e) => setMinStr(e.target.value)}
          placeholder="0:00"
        />
        <Input
          label="Carga semanal MÁXIMA (HH:MM)"
          value={maxStr}
          onChange={(e) => setMaxStr(e.target.value)}
          placeholder="42:00"
        />
      </div>
      {err && <div className="text-sm text-rose-600 mt-2">{err}</div>}
      <div className="flex items-center gap-3 mt-3">
        <Button onClick={salvar} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</Button>
        {savedAt && <span className="text-xs text-emerald-600 dark:text-emerald-400">✓ Salvo às {savedAt}</span>}
      </div>
    </div>
  );
}

function minToHHMM(min: number): string {
  if (!Number.isFinite(min) || min < 0) return "00:00";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function hhmmToMin(s: string): number | null {
  const m = s.trim().match(/^(\d{1,3}):([0-5]?\d)$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

// ────────────────────────────────────────────────────────────────────────────
// Endereços — cadastro compartilhado (Contas Fixas + Manutenções). Coleção `enderecos`.
// ────────────────────────────────────────────────────────────────────────────

function EnderecosForm({ rid, meId }: { rid: string; meId?: string }) {
  const [lista, setLista] = useState<Endereco[]>([]);
  const [apelido, setApelido] = useState("");
  const [logradouro, setLogradouro] = useState("");
  useEffect(() => {
    const u = onSnapshot(query(collection(db, "enderecos"), where("restaurantId", "==", rid)),
      (snap) => setLista(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Endereco)
        .sort((a, b) => (a.ativo === false ? 1 : 0) - (b.ativo === false ? 1 : 0) || a.apelido.localeCompare(b.apelido))),
      () => setLista([]));
    return () => u();
  }, [rid]);
  async function adicionar() {
    const ap = apelido.trim(); if (!ap) return;
    await addDoc(collection(db, "enderecos"), sanitizeForFirestore({
      restaurantId: rid, apelido: ap, logradouro: logradouro.trim() || null, ativo: true,
      criadoEm: new Date().toISOString(), criadoPor: meId || null,
    }));
    setApelido(""); setLogradouro("");
  }
  const patch = (id: string, p: Partial<Endereco>) => updateDoc(doc(db, "enderecos", id), p);
  async function excluir(id: string) { if (confirm("Excluir endereço? Prefira INATIVAR pra manter o histórico.")) await deleteDoc(doc(db, "enderecos", id)); }
  const inp = "px-2 py-1.5 text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-gray-100";
  return (
    <div className="space-y-3">
      {lista.length > 0 && (
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
          {lista.map((e) => (
            <div key={e.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 ${e.ativo === false ? "opacity-55" : ""}`}>
              <input defaultValue={e.apelido} onBlur={(ev) => { const v = ev.target.value.trim(); if (v && v !== e.apelido) void patch(e.id, { apelido: v }); }} placeholder="Apelido" className={`${inp} w-36 font-medium`} />
              <input defaultValue={e.logradouro || ""} onBlur={(ev) => { const v = ev.target.value.trim(); if (v !== (e.logradouro || "")) void patch(e.id, { logradouro: v }); }} placeholder="Rua, número, bairro…" className={`${inp} flex-1 min-w-[180px]`} />
              <label className="text-xs text-gray-600 dark:text-gray-300 flex items-center gap-1 whitespace-nowrap"><input type="checkbox" checked={e.ativo !== false} onChange={(ev) => void patch(e.id, { ativo: ev.target.checked })} /> ativo</label>
              <button type="button" onClick={() => void excluir(e.id)} className="text-[11px] text-gray-400 hover:text-rose-600">excluir</button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <input value={apelido} onChange={(e) => setApelido(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void adicionar(); }} placeholder="Apelido (ex: Harmonia 321)" className={`${inp} w-44`} />
        <input value={logradouro} onChange={(e) => setLogradouro(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void adicionar(); }} placeholder="Logradouro completo (opcional)" className={`${inp} flex-1 min-w-[180px]`} />
        <Button onClick={() => void adicionar()} disabled={!apelido.trim()}>+ Adicionar endereço</Button>
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Unidades — toggle + CRUD inline (Matriz, Filial, Produção, etc)
// ────────────────────────────────────────────────────────────────────────────

function UnidadesForm({ rid, atual }: {
  rid: string;
  atual: { multiUnidades: boolean; unidades: Unidade[] };
}) {
  const [multi, setMulti] = useState(atual.multiUnidades);
  const [unidades, setUnidades] = useState<Unidade[]>(atual.unidades || []);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [err, setErr] = useState("");
  const [encerrandoId, setEncerrandoId] = useState<string | null>(null);

  function addUnidade() {
    const id = `u_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setUnidades(s => [...s, {
      id,
      nome: "",
      tipo: "atendimento",
      cnpj: "",
      ordem: s.length + 1,
      ativa: true,
    }]);
  }

  function updateUnidade(id: string, patch: Partial<Unidade>) {
    setUnidades(s => s.map(u => u.id === id ? { ...u, ...patch } : u));
  }

  function removerUnidade(id: string) {
    if (!confirm("Remover essa unidade? Empregados/escalas com essa unidade ficam com o ID solto.")) return;
    setUnidades(s => s.filter(u => u.id !== id));
  }

  async function salvar() {
    setErr("");

    if (multi) {
      // Valida: pelo menos 2 unidades, sem nomes vazios, sem duplicatas
      if (unidades.length < 2) {
        setErr("Pra ativar múltiplas unidades, cadastre pelo menos 2.");
        return;
      }
      const semNome = unidades.find(u => !u.nome.trim());
      if (semNome) { setErr("Toda unidade precisa ter nome."); return; }
      const nomes = unidades.map(u => u.nome.trim().toLowerCase());
      if (new Set(nomes).size !== nomes.length) {
        setErr("Nomes de unidade duplicados — cada unidade precisa ter nome único.");
        return;
      }
    }

    setSaving(true);
    try {
      // Constrói cada unidade omitindo cnpj quando vazio (Firestore rejeita undefined).
      const unidadesPersist: Unidade[] = multi ? unidades.map(u => {
        const cnpjLimpo = (u.cnpj || "").trim();
        const out: Unidade = {
          id: u.id,
          nome: u.nome.trim(),
          tipo: u.tipo,
          ordem: u.ordem,
          ativa: u.ativa,
        };
        if (cnpjLimpo) out.cnpj = cnpjLimpo;
        if (u.encerradaEm) out.encerradaEm = u.encerradaEm;
        if (u.encerradaMigradaPara) out.encerradaMigradaPara = u.encerradaMigradaPara;
        return out;
      }) : [];
      await updateDoc(doc(db, "restaurants", rid), {
        multiUnidades: multi,
        unidades: unidadesPersist,
      });
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
    } catch (e) {
      console.error(e);
      setErr(e instanceof Error ? e.message : "Erro");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm cursor-pointer">
        <input
          type="checkbox"
          checked={multi}
          onChange={(e) => setMulti(e.target.checked)}
        />
        <span className="font-medium">Esse restaurante tem múltiplas unidades</span>
      </label>

      {multi && (
        <div className="border-t border-gray-200 dark:border-gray-800 pt-3 space-y-2">
          {unidades.length === 0 ? (
            <div className="text-sm text-gray-500 italic">
              Nenhuma unidade cadastrada. Clica em "+ Adicionar unidade" abaixo.
            </div>
          ) : (
            unidades.map(u => (
              <div
                key={u.id}
                className={`grid grid-cols-12 gap-2 p-2 rounded-lg border ${
                  u.ativa
                    ? "border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900"
                    : "border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/30 opacity-60"
                }`}
              >
                <input
                  type="text"
                  value={u.nome}
                  onChange={(e) => updateUnidade(u.id, { nome: e.target.value })}
                  placeholder="Nome (ex: Matriz)"
                  className="col-span-4 px-2 py-1 text-sm rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900"
                />
                <select
                  value={u.tipo}
                  onChange={(e) => updateUnidade(u.id, { tipo: e.target.value as UnidadeTipo })}
                  className="col-span-3 px-2 py-1 text-sm rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900"
                >
                  <option value="atendimento">{UNIDADE_TIPO_LABEL.atendimento}</option>
                  <option value="producao">{UNIDADE_TIPO_LABEL.producao}</option>
                </select>
                <input
                  type="text"
                  value={u.cnpj || ""}
                  onChange={(e) => updateUnidade(u.id, { cnpj: e.target.value })}
                  placeholder="CNPJ (opcional)"
                  className="col-span-3 px-2 py-1 text-sm rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900"
                />
                <label className="col-span-1 flex items-center justify-center gap-1 text-xs cursor-pointer" title="Ativa">
                  <input
                    type="checkbox"
                    checked={u.ativa}
                    onChange={(e) => updateUnidade(u.id, { ativa: e.target.checked })}
                  />
                </label>
                <div className="col-span-1 flex items-center justify-end gap-1">
                  {u.encerradaEm ? (
                    <span className="text-[10px] text-amber-700 dark:text-amber-400 whitespace-nowrap inline-flex items-center gap-1" title={`Encerrada em ${fmtBR(u.encerradaEm)}`}>
                      <Square size={10} /> {fmtBR(u.encerradaEm)}
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setEncerrandoId(u.id)}
                        className="text-amber-600 hover:text-amber-700"
                        title="Encerrar unidade (com data de corte)"
                      >
                        <Square size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removerUnidade(u.id)}
                        className="text-rose-600 hover:text-rose-700 text-sm"
                        title="Remover"
                      >
                        ×
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}

          <Button variant="secondary" size="sm" onClick={addUnidade}>
            + Adicionar unidade
          </Button>

          <p className="text-[11px] text-gray-500 dark:text-gray-400 italic mt-2">
            <span className="inline-flex items-center gap-1"><Store size={12} /> <strong>Atendimento</strong></span> arrecada gorjeta dos clientes (ex: Matriz, Filial).<br />
            <span className="inline-flex items-center gap-1"><ChefHat size={12} /> <strong>Produção</strong></span> só prepara — não arrecada. Empregados que trabalham
            aqui e têm cargo com "recebe produção" entram na divisão de gorjeta de todas
            as unidades de atendimento daquele dia.
          </p>
        </div>
      )}

      {err && <div className="text-sm text-rose-600">{err}</div>}

      <div className="flex items-center gap-3 pt-3 border-t border-gray-200 dark:border-gray-800">
        <Button onClick={salvar} disabled={saving}>
          {saving ? "Salvando..." : "Salvar"}
        </Button>
        {savedAt && <span className="text-xs text-emerald-600 dark:text-emerald-400">✓ Salvo às {savedAt}</span>}
      </div>

      {encerrandoId && (() => {
        const u = unidades.find((x) => x.id === encerrandoId);
        if (!u) return null;
        return (
          <EncerrarUnidadeModal
            rid={rid}
            unidade={u}
            unidades={unidades}
            onClose={() => setEncerrandoId(null)}
            onDone={(novas) => { setUnidades(novas); setEncerrandoId(null); setSavedAt(new Date().toLocaleTimeString("pt-BR")); }}
          />
        );
      })()}
    </div>
  );
}
