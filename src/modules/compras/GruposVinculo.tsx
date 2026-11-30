// ════════════════════════════════════════════════════════════════════════════
//  Vínculo grupo↔fornecedor em lote (como o import de ideal):
//   • ExportarGruposButton — baixa os grupos de WhatsApp conhecidos (whatsappContatos)
//   • ImportarVinculosButton — sobe a planilha [fornecedor, grupo_waId, grupo_nome],
//     casa o fornecedor pelo nome, resolve a LINHA dona do grupo (whatsappMensagens)
//     e grava whatsappGrupoWaId/Nome/NumeroId + formaPedidoTipo="grupo".
// ════════════════════════════════════════════════════════════════════════════
import { useMemo, useRef, useState } from "react";
import { Download, Loader2, Check, AlertTriangle, Link2, FileSpreadsheet } from "lucide-react";
import XLSX from "xlsx-js-style";
import { collection, getDocs, query, where, doc, updateDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { Button } from "../../core/ui/Button";
import { Modal } from "../../core/ui/Modal";
import type { Fornecedor } from "../../core/types";

const up = (x: unknown) => String(x ?? "").trim().toUpperCase();
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function ExportarGruposButton() {
  const [busy, setBusy] = useState(false);
  async function exportar() {
    setBusy(true);
    try {
      const s = await getDocs(query(collection(db, "whatsappContatos"), where("ehGrupo", "==", true)));
      const rows = s.docs.map(d => { const x = d.data() as Record<string, unknown>; return { waId: String(x.waId || d.id), nome: String(x.nomeManual || x.nomeGrupo || "Grupo") }; })
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      const esc = (v: unknown) => { const t = String(v ?? ""); return /[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const csv = "﻿" + ["grupo_waId,grupo_nome", ...rows.map(r => [r.waId, r.nome].map(esc).join(","))].join("\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a"); a.href = url; a.download = "grupos-whatsapp.csv"; a.click(); URL.revokeObjectURL(url);
    } catch { /* ignore */ } finally { setBusy(false); }
  }
  return (
    <button type="button" disabled={busy} onClick={() => void exportar()} className="inline-flex items-center gap-2 text-[13px] font-medium text-gray-600 dark:text-gray-300 hover:underline disabled:opacity-50">
      {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Exportar grupos (CSV)
    </button>
  );
}

export function ImportarVinculosButton({ fornecedores }: { fornecedores: Fornecedor[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 text-[13px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
        <Link2 size={15} /> Importar vínculos de grupo
      </button>
      {open && <ImportarVinculosModal fornecedores={fornecedores} onClose={() => setOpen(false)} />}
    </>
  );
}

type Match = { id: string; fornApp: string; fornPlanilha: string; grupoWaId: string; grupoNome: string };
type SemMatch = { fornPlanilha: string; grupoNome: string };

function ImportarVinculosModal({ fornecedores, onClose }: { fornecedores: Fornecedor[]; onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [matched, setMatched] = useState<Match[]>([]);
  const [semMatch, setSemMatch] = useState<SemMatch[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [erro, setErro] = useState("");
  const [gravado, setGravado] = useState(0);

  const idx = useMemo(() => {
    const m = new Map<string, Fornecedor>();
    for (const f of fornecedores) { const k = norm(f.nome); if (k && !m.has(k)) m.set(k, f); }
    return m;
  }, [fornecedores]);
  function achar(nome: string): Fornecedor | null {
    const k = norm(nome); if (!k) return null;
    if (idx.has(k)) return idx.get(k)!;
    const cand = fornecedores.filter(f => { const fk = norm(f.nome); return fk.includes(k) || k.includes(fk); });
    return cand.length === 1 ? cand[0] : null;
  }

  async function aoEscolher(file: File) {
    setErro(""); setMsg(""); setGravado(0);
    try {
      // .csv: lê como TEXTO (UTF-8) pra não embaralhar acento; .xlsx: binário.
      const wb = file.name.toLowerCase().endsWith(".csv")
        ? XLSX.read(await file.text(), { type: "string" })
        : XLSX.read(await file.arrayBuffer(), { type: "array" });
      setFileName(file.name);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
      let hr = -1;
      for (let r = 0; r < Math.min(aoa.length, 15); r++) { if ((aoa[r] || []).some(c => up(c) === "FORNECEDOR")) { hr = r; break; } }
      if (hr < 0) { setErro('A planilha precisa de uma coluna "fornecedor".'); setMatched([]); setSemMatch([]); return; }
      const H = (aoa[hr] as unknown[]).map(up);
      const cF = H.findIndex(h => h === "FORNECEDOR");
      const cW = H.findIndex(h => h.includes("WAID") || h.includes("WA_ID") || h.includes("GRUPO_WAID"));
      const cN = H.findIndex(h => h.includes("GRUPO_NOME") || h === "GRUPO" || (h.includes("GRUPO") && h.includes("NOME")));
      if (cW < 0) { setErro('Falta a coluna do waId do grupo (grupo_waId).'); setMatched([]); setSemMatch([]); return; }
      const ok: Match[] = [], nao: SemMatch[] = [];
      for (let r = hr + 1; r < aoa.length; r++) {
        const row = (aoa[r] || []) as unknown[];
        const fornNome = String(row[cF] ?? "").trim();
        const waId = String(row[cW] ?? "").trim();
        if (!fornNome || !waId) continue;
        const nome = cN >= 0 ? String(row[cN] ?? "").trim() : "";
        const f = achar(fornNome);
        if (f) ok.push({ id: f.id, fornApp: f.nome, fornPlanilha: fornNome, grupoWaId: waId, grupoNome: nome });
        else nao.push({ fornPlanilha: fornNome, grupoNome: nome });
      }
      setMatched(ok); setSemMatch(nao); setErro("");
    } catch (e) { setErro(e instanceof Error ? e.message : "Não consegui ler o arquivo."); }
  }

  async function gravar() {
    if (!matched.length) return;
    setBusy(true); setErro(""); setMsg("");
    try {
      const now = new Date().toISOString();
      let n = 0;
      for (const m of matched) {
        // Resolve a linha dona do grupo pelas mensagens capturadas.
        let numeroId = "";
        try { const s = await getDocs(query(collection(db, "whatsappMensagens"), where("waId", "==", m.grupoWaId))); numeroId = (s.docs.map(d => d.data() as Record<string, unknown>).find(x => x.numeroId)?.numeroId as string) || ""; } catch { /* sem msgs */ }
        await updateDoc(doc(db, "fornecedores", m.id), sanitizeForFirestore({
          whatsappGrupoWaId: m.grupoWaId, whatsappGrupoNome: m.grupoNome || undefined,
          ...(numeroId ? { whatsappGrupoNumeroId: numeroId } : {}), formaPedidoTipo: "grupo", envioAutoGrupo: true, atualizadoEm: now,
        }));
        n++;
      }
      setGravado(n); setMsg(`✓ ${n} fornecedor(es) vinculado(s) ao grupo.`); setMatched([]);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao gravar."); } finally { setBusy(false); }
  }

  return (
    <Modal title={<span className="inline-flex items-center gap-2"><Link2 size={18} /> Importar vínculos de grupo</span>} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-4">
        <p className="text-[13px] text-gray-500 dark:text-gray-400">Sobe a planilha com <strong>fornecedor · grupo_waId · grupo_nome</strong>. Eu caso o fornecedor pelo nome, descubro a linha dona do grupo e ligo a forma de pedido "grupo". Não cria fornecedor.</p>
        <div>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void aoEscolher(f); }} />
          <button type="button" onClick={() => fileRef.current?.click()} className="w-full rounded-xl border border-dashed border-gray-300 dark:border-gray-700 py-4 text-sm text-gray-600 dark:text-gray-300 hover:border-indigo-400 inline-flex items-center justify-center gap-2">
            <FileSpreadsheet size={16} /> {fileName || "Escolher arquivo (.csv ou .xlsx)"}
          </button>
        </div>
        {erro && <div className="text-[13px] text-red-600 dark:text-red-400 inline-flex items-center gap-1.5"><AlertTriangle size={14} /> {erro}</div>}
        {msg && <div className="text-[13px] text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5"><Check size={14} /> {msg}</div>}
        {(matched.length > 0 || semMatch.length > 0) && (
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-900/20 p-3"><div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{matched.length}</div><div className="text-[12px] text-emerald-700/80 dark:text-emerald-300/80">casaram</div></div>
            <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 p-3"><div className="text-2xl font-bold text-amber-700 dark:text-amber-300 tabular-nums">{semMatch.length}</div><div className="text-[12px] text-amber-700/80 dark:text-amber-300/80">fornecedor não encontrado</div></div>
          </div>
        )}
        {matched.length > 0 && (
          <div className="rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden max-h-56 overflow-y-auto divide-y divide-gray-50 dark:divide-gray-800/50">
            {matched.slice(0, 300).map(m => (
              <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="min-w-0 truncate text-gray-800 dark:text-gray-200">{m.fornApp}</span>
                <span className="shrink-0 text-[12px] text-indigo-600 dark:text-indigo-400 truncate max-w-[45%]">→ {m.grupoNome || m.grupoWaId}</span>
              </div>
            ))}
          </div>
        )}
        {semMatch.length > 0 && (
          <details className="rounded-xl border border-amber-200 dark:border-amber-900/50 overflow-hidden">
            <summary className="px-3 py-2 text-[12px] font-medium text-amber-700 dark:text-amber-300 cursor-pointer bg-amber-50/60 dark:bg-amber-900/15">Não encontrados ({semMatch.length}) — nome do fornecedor difere do cadastro</summary>
            <div className="max-h-44 overflow-y-auto divide-y divide-amber-50 dark:divide-amber-900/20">
              {semMatch.map((s, i) => (
                <div key={i} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[13px]">
                  <span className="min-w-0 truncate text-gray-700 dark:text-gray-300">{s.fornPlanilha}</span>
                  <span className="shrink-0 text-gray-400 text-[11px] truncate max-w-[45%]">{s.grupoNome}</span>
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-800">
          <Button variant="secondary" onClick={onClose}>{gravado ? "Fechar" : "Cancelar"}</Button>
          <Button onClick={() => void gravar()} disabled={busy || matched.length === 0}>{busy ? <span className="inline-flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" /> Gravando…</span> : `Vincular (${matched.length})`}</Button>
        </div>
      </div>
    </Modal>
  );
}
