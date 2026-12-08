// Exportação do módulo Encomendas (libs carregadas sob demanda):
//  - XLSX de todos os pedidos (1 linha por item, dados do pedido repetidos)
//  - PDF de um pedido (comanda pra entregar ao cliente / cozinha)
//  - PDF da ficha de produção do dia (soma por item)
//
// Não salva nada no Drive nem envia e-mail: baixa/compartilha o arquivo no
// aparelho de quem clicou.

import type { Encomenda } from "../../core/types";
import { ENCOMENDA_STATUS_LABEL } from "../../core/types";
import { baixarOuCompartilhar } from "../../core/pdf/baixarOuCompartilhar";

const pad = (n: number) => String(n).padStart(2, "0");
const brl = (v?: number | null) => v == null ? "" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtData = (s?: string) => s ? s.split("-").reverse().join("/") : "";
const fq = (q: number, un: string) => un === "kg" ? `${String(q).replace(".", ",")} kg` : String(q);

function enderecoStr(p: Encomenda): string {
  if (p.modo !== "entrega" || !p.endereco) return p.modo === "retirada" ? "Retirada" : "";
  const e = p.endereco;
  return [e.rua && `${e.rua}, ${e.numero || ""}`, e.complemento, e.bairro, e.cidade && `${e.cidade}/${e.uf || ""}`, e.cep && `CEP ${e.cep}`]
    .filter(Boolean).join(" · ");
}

function slug(nome: string, fallback: string): string {
  return nome.replace(/[^\w]+/g, "_").replace(/^_|_$/g, "") || fallback;
}

// ── XLSX de todos (1 linha por item) ─────────────────────────────────────
const COLS = [
  "Evento", "Nº", "Status", "Pago", "Forma pgto", "Pago em", "Cliente", "Telefone", "E-mail",
  "Data", "Hora", "Modo", "Endereço", "Item", "Unid", "Qtd", "Preço unit",
  "Subtotal item", "Desconto", "Frete", "Total pedido", "Obs",
];

export async function exportarEncomendasXLSX(itens: Encomenda[], restaurantNome: string): Promise<void> {
  const XLSX = await import("xlsx");
  const linhas: (string | number)[][] = [];
  for (const p of itens) {
    const endereco = enderecoStr(p);
    const statusL = ENCOMENDA_STATUS_LABEL[p.status];
    for (const it of p.itens) {
      linhas.push([
        p.eventoNome || "", p.num, statusL, p.pago ? "Sim" : "Não", p.formaPagamento || "", p.pagoEm ? fmtData(p.pagoEm) : "",
        p.cliente.nome, p.cliente.telefone || "", p.cliente.email || "",
        fmtData(p.data), p.hora || "", p.modo === "entrega" ? "Entrega" : "Retirada", endereco,
        it.nome + (it.opcao ? ` (${it.opcao})` : ""), it.unidade, it.unidade === "kg" ? String(it.qtd).replace(".", ",") : it.qtd,
        it.preco == null ? "a definir" : (it.preco as number),
        it.preco == null ? "a definir" : (it.preco * it.qtd),
        p.desconto && p.desconto > 0 ? p.desconto : "",
        p.modo === "entrega" ? (p.frete?.cobrado ?? 0) : "",
        p.total, p.cliente.obs || "",
      ]);
    }
  }
  const ws = XLSX.utils.aoa_to_sheet([COLS, ...linhas]);
  ws["!cols"] = COLS.map((c) =>
    ({ wch: c === "Item" ? 34 : c === "Cliente" || c === "Endereço" || c === "Obs" ? 24 : c === "E-mail" ? 20 : 11 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Encomendas");
  const agora = new Date();
  XLSX.writeFile(wb, `Encomendas_${slug(restaurantNome, "lobozo")}_${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())}.xlsx`);
}

// ── PDF de um pedido (comanda) ───────────────────────────────────────────
export async function exportarPedidoPDF(p: Encomenda, restaurantNome: string): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const M = 14;

  doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(30, 30, 30);
  doc.text(restaurantNome || "Encomenda", M, 16);
  doc.setFontSize(13); doc.setTextColor(120, 30, 30);
  doc.text(`Encomenda nº ${p.num}`, pageW - M, 16, { align: "right" });

  doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(90, 90, 90);
  const cab = [
    `Cliente: ${p.cliente.nome}${p.cliente.telefone ? "  ·  " + p.cliente.telefone : ""}`,
    `${p.modo === "entrega" ? "Entrega" : "Retirada"}: ${fmtData(p.data)} às ${p.hora || "—"}`,
  ];
  if (p.modo === "entrega") cab.push(`Endereço: ${enderecoStr(p)}`);
  if (p.cliente.obs) cab.push(`Obs.: ${p.cliente.obs}`);
  let y = 24;
  for (const l of cab) { doc.text(l, M, y, { maxWidth: pageW - 2 * M }); y += 5.5; }

  autoTable(doc, {
    startY: y + 2,
    head: [["Qtd", "Item", "Valor"]],
    body: p.itens.map((it) => [
      fq(it.qtd, it.unidade),
      it.nome + (it.opcao ? ` (${it.opcao})` : "") + (it.porKg ? " (por kg, valor estimado)" : ""),
      it.preco == null ? "a definir" : brl(it.preco * it.qtd),
    ]),
    theme: "grid",
    margin: { left: M, right: M },
    styles: { fontSize: 10, cellPadding: 2, lineColor: [210, 210, 210], lineWidth: 0.1, textColor: [30, 30, 30] },
    headStyles: { fillColor: [233, 226, 209], textColor: [30, 30, 30], fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 24 }, 2: { halign: "right", cellWidth: 32 } },
  });

  // jspdf-autotable estende o doc com lastAutoTable.finalY
  const endY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30;
  let ty = endY + 8;
  doc.setFontSize(11); doc.setTextColor(30, 30, 30);
  const linhaTotal = (rot: string, val: string, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.text(rot, pageW - M - 60, ty); doc.text(val, pageW - M, ty, { align: "right" }); ty += 6;
  };
  linhaTotal("Itens", brl(p.subtotal));
  if (p.desconto && p.desconto > 0) linhaTotal("Desconto", `− ${brl(p.desconto)}`);
  if (p.modo === "entrega") linhaTotal("Frete", brl(p.frete?.cobrado ?? 0));
  doc.setFontSize(13);
  linhaTotal("Total", brl(p.total), true);

  if (p.itens.some((it) => it.porKg)) {
    doc.setFont("helvetica", "italic"); doc.setFontSize(8.5); doc.setTextColor(120, 120, 120);
    doc.text("Itens por kg: valor estimado — o final sai depois de pesar a peça.", M, ty + 2, { maxWidth: pageW - 2 * M });
  }

  const nome = `Encomenda ${pad(p.num)} - ${slug(p.cliente.nome, "cliente")} - ${fmtData(p.data).replace(/\//g, "-")}.pdf`;
  await baixarOuCompartilhar(doc.output("blob"), nome, { titulo: `Encomenda nº ${p.num}`, texto: p.cliente.nome });
}

// ── PDF da ficha de produção do dia ──────────────────────────────────────
export type LinhaProducao = { nome: string; unidade: string; qtd: number; pedidos: number; destaque: boolean };

export async function exportarProducaoPDF(linhas: LinhaProducao[], diaLabel: string, restaurantNome: string): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const M = 12;
  doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(30, 30, 30);
  doc.text("Produção do dia", M, 14);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(110, 110, 110);
  doc.text(`${restaurantNome}  ·  ${diaLabel}`, M, 19);
  autoTable(doc, {
    startY: 24,
    head: [["Item", "Quantidade", "Pedidos"]],
    body: linhas.map((l) => [l.nome, fq(Number(l.qtd.toFixed(2)), l.unidade), String(l.pedidos)]),
    theme: "grid",
    margin: { left: M, right: M },
    styles: { fontSize: 10, cellPadding: 2, lineColor: [210, 210, 210], lineWidth: 0.1, textColor: [30, 30, 30] },
    headStyles: { fillColor: [233, 226, 209], textColor: [30, 30, 30], fontStyle: "bold" },
    columnStyles: { 1: { halign: "right", cellWidth: 34 }, 2: { halign: "right", cellWidth: 24 } },
  });
  doc.save(`Producao_${slug(restaurantNome, "lobozo")}_${diaLabel.replace(/\//g, "-")}.pdf`);
}
