// ════════════════════════════════════════════════════════════════════════════
//  Importador de ESTOQUE IDEAL a partir da planilha de trabalho (xlsx).
//  Lê a aba escolhida (default: a que tem "IDEAL" no nome), acha a coluna
//  PRODUTO + a coluna de ideal (prefere "IDEAL SEGUNDA"), casa cada produto
//  com um insumo pelo nome (matcher que já existe), mostra prévia e grava
//  insumo.idealStock. Não cria produto novo — só preenche o ideal dos que casam.
// ════════════════════════════════════════════════════════════════════════════
import { useMemo, useRef, useState } from "react";
import { FileSpreadsheet, Loader2, Check, AlertTriangle, Download } from "lucide-react";
import XLSX from "xlsx-js-style";
import { writeBatch, doc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import { Button } from "../../core/ui/Button";
import { Modal } from "../../core/ui/Modal";
import { criarIndiceInsumos } from "../contagens/sugestoesRecebimento";
import type { Insumo } from "../../core/types";

type Match = { id: string; nomePlanilha: string; nomeApp: string; idealAtual: number; idealNovo: number };
type SemMatch = { nomePlanilha: string; fornecedor: string; ideal: number };

const up = (x: unknown) => String(x ?? "").trim().toUpperCase();
// Tira o sufixo " - UNIDADE" do nome da planilha (ex.: "AMORA - KG" → "AMORA").
function semUnidade(nome: string): string {
  const s = String(nome || "").replace(/\s+/g, " ").trim();
  const i = Math.max(s.lastIndexOf(" - "), s.lastIndexOf("- "));
  return i >= 0 ? s.slice(0, i).trim() : s;
}

// Exporta a lista REAL de produtos do app (CSV) pra casar o ideal offline, sem
// depender do matcher em runtime.
export function ExportarProdutosButton({ insumos }: { insumos: Insumo[] }) {
  function exportar() {
    const esc = (v: unknown) => { const s = String(v ?? ""); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ["id", "nome", "categoria", "area", "fornecedor", "unidade", "idealStock", "minStock", "fatorCompra"];
    const linhas = insumos.filter(i => i.ativo !== false).map(i => {
      const forn = i.fornecedores && i.fornecedores.length ? (i.fornecedores.find(f => f.primario)?.nome || i.fornecedores[0].nome) : "";
      return [i.id, i.nome, i.categoria || "", i.area || "", forn, i.unidade || "", i.idealStock ?? "", i.minStock ?? "", i.fatorCompra ?? ""].map(esc).join(",");
    });
    const csv = "﻿" + [head.join(","), ...linhas].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = "produtos-planejamento.csv"; a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <button type="button" onClick={exportar}
      className="inline-flex items-center gap-2 text-[13px] font-medium text-gray-600 dark:text-gray-300 hover:underline">
      <Download size={15} /> Exportar produtos (CSV)
    </button>
  );
}

// Exporta um .xlsx ORDENADO POR FORNECEDOR, com a coluna "IDEAL SEGUNDA" já
// preenchida com o ideal atual — pra facilitar a primeira revisão. O próprio
// importador acima lê essa planilha de volta (casa por PRODUTO, grava IDEAL SEGUNDA).
export function ExportarIdealButton({ insumos }: { insumos: Insumo[] }) {
  function fornDe(i: Insumo): string {
    return i.fornecedores && i.fornecedores.length
      ? (i.fornecedores.find(f => f.primario)?.nome || i.fornecedores[0].nome || "")
      : "";
  }
  function exportar() {
    const ativos = insumos.filter(i => i.ativo !== false);
    const ord = [...ativos].sort((a, b) => {
      const fa = fornDe(a) || "zzz (sem fornecedor)", fb = fornDe(b) || "zzz (sem fornecedor)";
      const c = fa.localeCompare(fb, "pt-BR", { sensitivity: "base" });
      return c !== 0 ? c : String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR", { sensitivity: "base" });
    });
    const header = ["PRODUTO", "FORNECEDOR", "UNIDADE", "IDEAL ATUAL", "IDEAL SEGUNDA"];
    const aoa: unknown[][] = [header];
    const zebra: boolean[] = [false];   // true = linha com leve fundo (alterna por fornecedor)
    let fornAnterior: string | null = null;
    let faixa = false;
    for (const i of ord) {
      const forn = fornDe(i);
      if (fornAnterior !== null && forn !== fornAnterior) faixa = !faixa;
      fornAnterior = forn;
      const un = i.unidade === "outro" ? (i.unidadeOutroLabel || "outro") : (i.unidade || "");
      aoa.push([i.nome || "", forn, un, i.idealStock ?? "", i.idealStock ?? ""]);
      zebra.push(faixa);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 34 }, { wch: 26 }, { wch: 10 }, { wch: 11 }, { wch: 13 }];
    ws["!freeze"] = { xSplit: 0, ySplit: 1 };
    // Estilo: cabeçalho forte; coluna E (editável) destacada; zebra por fornecedor.
    const nrows = aoa.length, ncols = header.length;
    for (let r = 0; r < nrows; r++) {
      for (let c = 0; c < ncols; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (!ws[ref]) ws[ref] = { t: "s", v: "" };
        if (r === 0) {
          ws[ref].s = { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "334155" } }, alignment: { horizontal: c >= 3 ? "right" : "left" } };
        } else {
          const base = zebra[r] ? "F1F5F9" : "FFFFFF";
          const isEdit = c === 4;
          ws[ref].s = {
            fill: { fgColor: { rgb: isEdit ? "ECFDF5" : base } },
            alignment: { horizontal: c >= 3 ? "right" : "left" },
            font: isEdit ? { bold: true, color: { rgb: "047857" } } : {},
          };
        }
      }
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "IDEAL");
    XLSX.writeFile(wb, "estoque-ideal-por-fornecedor.xlsx");
  }
  return (
    <button type="button" onClick={exportar}
      className="inline-flex items-center gap-2 text-[13px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline">
      <Download size={15} /> Exportar ideal p/ preencher (Excel)
    </button>
  );
}

export function ImportarIdealButton({ insumos }: { insumos: Insumo[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 text-[13px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
        <FileSpreadsheet size={15} /> Importar estoque ideal (Excel)
      </button>
      {open && <ImportarIdealModal insumos={insumos} onClose={() => setOpen(false)} />}
    </>
  );
}

function ImportarIdealModal({ insumos, onClose }: { insumos: Insumo[]; onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [wb, setWb] = useState<XLSX.WorkBook | null>(null);
  const [abas, setAbas] = useState<string[]>([]);
  const [abaSel, setAbaSel] = useState("");
  const [matched, setMatched] = useState<Match[]>([]);
  const [semMatch, setSemMatch] = useState<SemMatch[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [erro, setErro] = useState("");
  const [gravado, setGravado] = useState(0);

  const idx = useMemo(() => criarIndiceInsumos(insumos), [insumos]);
  const porId = useMemo(() => new Map(insumos.map(i => [i.id, i])), [insumos]);

  async function aoEscolherArquivo(f: File) {
    setErro(""); setMsg(""); setGravado(0);
    try {
      // .csv: lê como TEXTO (UTF-8) pra não embaralhar acento; .xlsx: binário.
      const wbk = f.name.toLowerCase().endsWith(".csv")
        ? XLSX.read(await f.text(), { type: "string" })
        : XLSX.read(await f.arrayBuffer(), { type: "array" });
      setWb(wbk); setAbas(wbk.SheetNames); setFileName(f.name);
      const pref = wbk.SheetNames.find(n => /ideal/i.test(n)) || wbk.SheetNames[0];
      setAbaSel(pref);
      parseAba(wbk, pref);
    } catch (e) { setErro(e instanceof Error ? e.message : "Não consegui ler o arquivo."); }
  }

  function parseAba(wbk: XLSX.WorkBook, nome: string) {
    setErro(""); setMsg(""); setGravado(0);
    const ws = wbk.Sheets[nome];
    if (!ws) { setMatched([]); setSemMatch([]); return; }
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
    let hr = -1;
    for (let r = 0; r < Math.min(aoa.length, 20); r++) {
      if ((aoa[r] || []).some(c => up(c) === "PRODUTO")) { hr = r; break; }
    }
    if (hr < 0) { setMatched([]); setSemMatch([]); setErro('Essa aba não tem uma coluna "PRODUTO".'); return; }
    const header = (aoa[hr] as unknown[]).map(up);
    const colProd = header.findIndex(h => h === "PRODUTO");
    let colIdeal = header.findIndex(h => h.includes("IDEAL") && h.includes("SEGUNDA"));
    if (colIdeal < 0) colIdeal = header.findIndex(h => h.includes("IDEAL"));
    const colForn = header.findIndex(h => h.includes("FORNECEDOR"));
    if (colIdeal < 0) { setMatched([]); setSemMatch([]); setErro('Essa aba não tem uma coluna de estoque ideal.'); return; }

    const ok: Match[] = [];
    const nao: SemMatch[] = [];
    const vistos = new Set<string>();
    for (let r = hr + 1; r < aoa.length; r++) {
      const row = (aoa[r] || []) as unknown[];
      const nomeP = String(row[colProd] ?? "").trim();
      if (!nomeP) continue;
      // Célula de ideal EM BRANCO = não mexe (protege contra zerar tudo sem querer).
      // Valor 0 explícito = atualiza (zera o ideal). Texto/negativo = ignora.
      const rawIdeal = row[colIdeal];
      const vazio = rawIdeal === undefined || rawIdeal === null || String(rawIdeal).trim() === "";
      if (vazio) continue;
      const ideal = Number(String(rawIdeal).replace(",", "."));
      if (!isFinite(ideal) || ideal < 0) continue;
      const forn = colForn >= 0 ? String(row[colForn] ?? "").trim() : "";
      const id = idx.achar(semUnidade(nomeP)) || idx.achar(nomeP);
      if (id) {
        if (vistos.has(id)) continue;
        vistos.add(id);
        const ins = porId.get(id);
        ok.push({ id, nomePlanilha: nomeP, nomeApp: ins?.nome || "", idealAtual: ins?.idealStock || 0, idealNovo: ideal });
      } else {
        nao.push({ nomePlanilha: nomeP, fornecedor: forn, ideal });
      }
    }
    setMatched(ok); setSemMatch(nao);
  }

  async function gravar() {
    if (!matched.length) return;
    setBusy(true); setErro(""); setMsg("");
    try {
      const now = new Date().toISOString();
      for (let i = 0; i < matched.length; i += 400) {
        const b = writeBatch(db);
        for (const m of matched.slice(i, i + 400)) {
          b.update(doc(db, "insumos", m.id), sanitizeForFirestore({ idealStock: m.idealNovo, atualizadoEm: now }));
        }
        await b.commit();
      }
      setGravado(matched.length);
      setMsg(`✓ Estoque ideal gravado em ${matched.length} produtos.`);
      setMatched([]);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao gravar."); }
    finally { setBusy(false); }
  }

  const mudam = matched.filter(m => m.idealAtual !== m.idealNovo);

  return (
    <Modal title={<span className="inline-flex items-center gap-2"><FileSpreadsheet size={18} /> Importar estoque ideal</span>} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-4">
        <p className="text-[13px] text-gray-500 dark:text-gray-400">
          Sobe a planilha de estoque. Eu caso cada produto pelo nome e preencho o <strong>estoque ideal</strong> (coluna de segunda). Não crio produto novo — os que não casarem ficam listados pra você ajustar.
        </p>

        <div>
          <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) void aoEscolherArquivo(f); }} />
          <button type="button" onClick={() => fileRef.current?.click()}
            className="w-full rounded-xl border border-dashed border-gray-300 dark:border-gray-700 py-4 text-sm text-gray-600 dark:text-gray-300 hover:border-indigo-400 inline-flex items-center justify-center gap-2">
            <FileSpreadsheet size={16} /> {fileName || "Escolher arquivo .xlsx"}
          </button>
        </div>

        {abas.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-gray-500 shrink-0">Aba:</span>
            <select value={abaSel} onChange={e => { setAbaSel(e.target.value); if (wb) parseAba(wb, e.target.value); }}
              className="flex-1 h-9 px-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm">
              {abas.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
        )}

        {erro && <div className="text-[13px] text-red-600 dark:text-red-400 inline-flex items-center gap-1.5"><AlertTriangle size={14} /> {erro}</div>}
        {msg && <div className="text-[13px] text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5"><Check size={14} /> {msg}</div>}

        {(matched.length > 0 || semMatch.length > 0) && (
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-900/20 p-3">
              <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{matched.length}</div>
              <div className="text-[12px] text-emerald-700/80 dark:text-emerald-300/80">casaram{mudam.length ? ` · ${mudam.length} mudam` : ""}</div>
            </div>
            <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 p-3">
              <div className="text-2xl font-bold text-amber-700 dark:text-amber-300 tabular-nums">{semMatch.length}</div>
              <div className="text-[12px] text-amber-700/80 dark:text-amber-300/80">não encontrados</div>
            </div>
          </div>
        )}

        {matched.length > 0 && (
          <div className="rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
            <div className="px-3 py-2 text-[11px] uppercase tracking-wide text-gray-400 font-semibold bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-800">Vão receber o ideal</div>
            <div className="max-h-56 overflow-y-auto divide-y divide-gray-50 dark:divide-gray-800/50">
              {matched.slice(0, 300).map(m => (
                <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                  <span className="min-w-0 truncate text-gray-800 dark:text-gray-200">{m.nomeApp}</span>
                  <span className="shrink-0 tabular-nums text-gray-500">{m.idealAtual > 0 ? `${m.idealAtual} → ` : ""}<strong className="text-indigo-600 dark:text-indigo-400">{m.idealNovo}</strong></span>
                </div>
              ))}
            </div>
          </div>
        )}

        {semMatch.length > 0 && (
          <details className="rounded-xl border border-amber-200 dark:border-amber-900/50 overflow-hidden">
            <summary className="px-3 py-2 text-[12px] font-medium text-amber-700 dark:text-amber-300 cursor-pointer bg-amber-50/60 dark:bg-amber-900/15">Não encontrados ({semMatch.length}) — ajuste o nome no cadastro depois</summary>
            <div className="max-h-48 overflow-y-auto divide-y divide-amber-50 dark:divide-amber-900/20">
              {semMatch.slice(0, 300).map((s, i) => (
                <div key={i} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[13px]">
                  <span className="min-w-0 truncate text-gray-700 dark:text-gray-300">{s.nomePlanilha}</span>
                  <span className="shrink-0 text-gray-400 text-[11px]">{s.fornecedor} · ideal {s.ideal}</span>
                </div>
              ))}
            </div>
          </details>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-800">
          <Button variant="secondary" onClick={onClose}>{gravado ? "Fechar" : "Cancelar"}</Button>
          <Button onClick={() => void gravar()} disabled={busy || matched.length === 0}>
            {busy ? <span className="inline-flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" /> Gravando...</span> : `Gravar ideal (${matched.length})`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
