// Módulo WhatsApp — atendimento pelos NÚMEROS CONECTADOS (device-link/Evolution).
// Abas: 💬 Chat (inbox das conversas) e ⚙️ Configuração (gestão dos números:
// criar, QR, conectar/reconectar, status, atribuir usuários, regras).
// O "WhatsApp do sistema" (API oficial, disparos) fica na Central de Avisos.
import { useState, type ReactNode } from "react";
import { Smartphone, Tag, Bot } from "lucide-react";
import { MessageCircle, Settings } from "lucide-react";
import { useParams } from "react-router-dom";
import { useAuth } from "../../core/auth/AuthContext";
import { useCanAcao } from "../../core/auth/useCanAcao";
import { WhatsappInboxPage, NumerosManager, TagsManager } from "./WhatsappInboxPage";
import { MonitoresManager } from "./MonitoresManager";
import { DuvidasIaPanel } from "./DuvidasIaPanel";
import { PageContainer } from "../../core/ui/PageContainer";
import { Search } from "lucide-react";

export function WhatsappPage() {
  const { pessoa } = useAuth();
  const { rid } = useParams<{ rid: string }>();
  const isMaster = !!pessoa?.isMaster;
  const { can, loading } = useCanAcao(rid || "");
  const podeVer = isMaster || can("whatsapp", "ver") || can("whatsapp", "responder");
  const podeConfig = isMaster || can("whatsapp", "configurar");
  const [aba, setAba] = useState<"chat" | "config" | "monitor" | "duvidas">("chat");
  // Cada clique na aba Chat manda o inbox voltar pra lista de conversas.
  const [voltarLista, setVoltarLista] = useState(0);

  if (loading) return <div className="max-w-4xl mx-auto p-6 text-sm text-gray-400">Carregando…</div>;
  if (!podeVer && !podeConfig) return <div className="max-w-4xl mx-auto p-8 text-center text-gray-500">Você não tem acesso ao WhatsApp.</div>;

  const abaEfetiva = (aba === "config" || aba === "monitor" || aba === "duvidas") && !podeConfig ? "chat" : aba;

  const tabBtn = (v: "chat" | "config" | "monitor" | "duvidas", label: ReactNode) => (
    <button type="button" onClick={() => { setAba(v); if (v === "chat") setVoltarLista(n => n + 1); }}
      className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${abaEfetiva === v ? "border-emerald-500 text-emerald-600 dark:text-emerald-300" : "border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"}`}>{label}</button>
  );

  return (
    <PageContainer>
      <div className="flex items-center gap-1 border-b border-gray-200 dark:border-gray-800 px-2 pt-2">
        {podeVer && tabBtn("chat", <><MessageCircle size={15} /> Chat</>)}
        {podeConfig && tabBtn("config", <><Settings size={15} /> Configuração</>)}
        {podeConfig && tabBtn("duvidas", <><Search size={15} /> Dúvidas</>)}
        {podeConfig && tabBtn("monitor", <><Bot size={15} /> Monitor IA</>)}
      </div>

      {/* Mantém o inbox montado ao trocar de aba pra não perder a conversa aberta. */}
      {podeVer && <div className={abaEfetiva === "chat" ? "" : "hidden"}><WhatsappInboxPage modo="conversas" voltarListaSignal={voltarLista} /></div>}
      {podeConfig && abaEfetiva === "config" && (
        <div className="space-y-6 px-4 py-4">
          <section>
            <h2 className="text-sm font-bold text-gray-800 dark:text-gray-100 mb-1 inline-flex items-center gap-1.5"><Smartphone size={15} /> Números conectados</h2>
            <p className="text-xs text-gray-500 mb-2">Cada número é um WhatsApp plugado como dispositivo. Abra um card pra configurar acesso, regras e respostas rápidas.</p>
            <NumerosManager />
          </section>
          <section>
            <h2 className="text-sm font-bold text-gray-800 dark:text-gray-100 mb-1 inline-flex items-center gap-1.5"><Tag size={15} /> Tags de conversa <span className="text-[11px] font-normal text-gray-400">· valem para todos os números</span></h2>
            <p className="text-xs text-gray-500 mb-2">Etiquetas globais pra organizar as conversas no chat (não são por número).</p>
            <TagsManager />
          </section>
        </div>
      )}
      {podeConfig && abaEfetiva === "duvidas" && (
        <div className="px-4 py-4">
          <h2 className="text-sm font-bold text-gray-800 dark:text-gray-100 mb-1 inline-flex items-center gap-1.5"><Search size={15} /> Painel de Dúvidas <span className="text-[11px] font-normal text-gray-400">· o que a IA está classificando</span></h2>
          <DuvidasIaPanel />
        </div>
      )}
      {podeConfig && abaEfetiva === "monitor" && (
        <div className="px-4 py-4">
          <h2 className="text-sm font-bold text-gray-800 dark:text-gray-100 mb-1 inline-flex items-center gap-1.5"><Bot size={15} /> Bot Planejamento.app <span className="text-[11px] font-normal text-gray-400">· grupos monitorados</span></h2>
          <p className="text-xs text-gray-500 mb-3">Escolha um grupo, diga <b>o que o bot faz</b> nele (uma ou mais funções) e o destino. Ele lê comprovantes e gastos e lança como rascunho — sem atrapalhar o atendimento.</p>
          <MonitoresManager />
        </div>
      )}
    </PageContainer>
  );
}
