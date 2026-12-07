// ════════════════════════════════════════════════════════════════════════════
//  PDF de SEGURANÇA da contagem por link público. Gerado 100% no aparelho (sem
//  servidor) com o que ESTE contador lançou — rede de proteção contra Wi-Fi que
//  falha: se o envio não chegou ao sistema, a pessoa ainda tem o comprovante pra
//  reconferir. Libs (jspdf + autotable) carregadas lazy.
// ════════════════════════════════════════════════════════════════════════════
import { baixarOuCompartilhar } from "../../core/pdf/baixarOuCompartilhar";

const SEM = "Sem espaço definido";
type ItemLite = { id: string; nome: string; unidade: string; unidadeOutroLabel?: string; area: string; locais: string[] };

const slug = (s: string) => (s || "contagem").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const locaisDoItem = (i: ItemLite) => (i.locais && i.locais.length ? i.locais : [SEM]);

/** Monta e baixa/compartilha o PDF da contagem deste aparelho. Retorna false se não há nada contado. */
export async function gerarContagemPublicaPDF(opts: {
  restauranteNome: string;
  nome: string;
  itens: ItemLite[];
  counts: Record<string, string>; // `${id}|${local}` → string
}): Promise<boolean> {
  const { restauranteNome, nome, itens, counts } = opts;

  // Linhas contadas, agrupadas por categoria → local.
  const linhas: { area: string; local: string; nome: string; qty: string; und: string }[] = [];
  for (const it of itens) {
    const und = it.unidade === "outro" ? (it.unidadeOutroLabel || "un") : it.unidade;
    for (const l of locaisDoItem(it)) {
      const v = counts[`${it.id}|${l}`];
      if (v == null || String(v).trim() === "") continue;
      linhas.push({ area: it.area || "Sem categoria", local: l, nome: it.nome, qty: String(v), und });
    }
  }
  if (linhas.length === 0) return false;
  linhas.sort((a, b) => a.area.localeCompare(b.area, "pt-BR") || a.local.localeCompare(b.local, "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR"));

  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const agora = new Date();
  const dataHora = agora.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  doc.setFontSize(15); doc.text(`Contagem — ${restauranteNome || "Estoque"}`, 14, 16);
  doc.setFontSize(10); doc.setTextColor(90);
  doc.text(`Contado por ${nome || "—"} · ${dataHora}`, 14, 22);
  doc.setFontSize(8.5); doc.setTextColor(150);
  doc.text("Cópia de segurança gerada no aparelho. Guarde até confirmar que a contagem chegou ao sistema.", 14, 27, { maxWidth: 180 });
  doc.setTextColor(0);

  autoTable(doc, {
    startY: 32,
    head: [["Categoria", "Local", "Produto", "Qtd", "Un"]],
    body: linhas.map(l => [l.area, l.local, l.nome, l.qty, l.und]),
    styles: { fontSize: 9, cellPadding: 1.8 },
    headStyles: { fillColor: [99, 102, 241], textColor: 255, fontStyle: "bold" },
    columnStyles: { 3: { halign: "right", cellWidth: 16 }, 4: { cellWidth: 14 } },
    alternateRowStyles: { fillColor: [247, 247, 250] },
  });
  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 32;
  doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`${linhas.length} lançamento(s) contado(s) neste aparelho.`, 14, finalY + 7);

  const nomeArquivo = `contagem-${slug(restauranteNome)}-${slug(nome)}-${agora.toISOString().slice(0, 16).replace(/[-:T]/g, "")}.pdf`;
  const blob = doc.output("blob");
  await baixarOuCompartilhar(blob, nomeArquivo, { titulo: "Contagem (cópia de segurança)", texto: `Contagem de ${nome} — ${restauranteNome}` });
  return true;
}
