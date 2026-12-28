export type ContractorSummaryRow = { contractorName: string; special: number; total: number; billNo: string };
const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const formatAmount = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 2 });

export function contractorSummaryData(title: string, rows: ContractorSummaryRow[]) {
  const showSpecial = rows.some(row => row.special !== 0);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const specialTotal = rows.reduce((sum, row) => sum + row.special, 0);
  const sheetRows = [
    [title],
    [],
    ["Contractor", ...(showSpecial ? ["Special Lunch & Dinner Qty"] : []), "Total", "Bill No"],
    ...rows.map(row => [row.contractorName, ...(showSpecial ? [row.special] : []), Math.round(row.total * 100) / 100, row.billNo]),
    ["Total", ...(showSpecial ? [specialTotal] : []), Math.round(total * 100) / 100, ""],
  ];
  return { showSpecial, total, specialTotal, sheetRows };
}

export function contractorSummaryImageHtml(title: string, rows: ContractorSummaryRow[]) {
  return renderSummaryHtml(title, rows, false, true);
}

export function contractorSummaryHtml(title: string, rows: ContractorSummaryRow[], print: boolean) {
  return renderSummaryHtml(title, rows, print, false);
}

function renderSummaryHtml(title: string, rows: ContractorSummaryRow[], print: boolean, image: boolean) {
  const { showSpecial, total, specialTotal } = contractorSummaryData(title, rows);
  const columns = image ? Math.max(1, Math.ceil(Math.sqrt(rows.length / 12))) : 1;
  const rowsPerColumn = Math.max(1, Math.ceil(rows.length / columns));
  const header = `<thead><tr><th>Contractor</th>${showSpecial ? "<th class=\"amount\">Special Lunch &amp; Dinner Qty</th>" : ""}<th class="amount">Total</th><th>Bill No</th></tr></thead>`;
  const body = (items: ContractorSummaryRow[]) => items.map(row =>
    `<tr><td>${escapeHtml(row.contractorName)}</td>${showSpecial ? `<td class="amount">${row.special || ""}</td>` : ""}<td class="amount">${formatAmount(row.total)}</td><td>${escapeHtml(row.billNo)}</td></tr>`,
  ).join("");
  const footer = `<tfoot><tr><td class="total-label">Total</td>${showSpecial ? `<td class="amount">${specialTotal}</td>` : ""}<td class="amount">${formatAmount(total)}</td><td></td></tr></tfoot>`;
  const tables = Array.from({ length: columns }, (_, index) =>
    `<table>${header}<tbody>${body(rows.slice(index * rowsPerColumn, (index + 1) * rowsPerColumn))}</tbody>${!image ? footer : ""}</table>`,
  ).join("");
  const imageTotal = image ? `<div class="grand-total">${showSpecial ? `Special Lunch &amp; Dinner Qty: ${specialTotal} &nbsp; | &nbsp; ` : ""}Grand Total: ${formatAmount(total)}</div>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    *{box-sizing:border-box}body{font-family:Arial,sans-serif;margin:0;color:#111;background:#fff}.report{padding:24px;width:${820 * columns}px}h2{text-align:center;background:#ff0;border:1px solid #111;padding:10px;margin:0}
    .tables{display:${image ? "grid" : "block"};grid-template-columns:repeat(${columns},minmax(0,1fr));gap:12px;align-items:start}
    table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:1px solid #111;padding:8px 10px;text-align:left;overflow-wrap:anywhere}th:first-child{width:${showSpecial ? "40%" : "55%"}}th:last-child{width:24%}
    th{background:#b6d7a8}td.amount,th.amount{text-align:right}tbody tr:nth-child(even){background:#d9ead3}
    tfoot{font-weight:bold;background:#d9ead3}.total-label{text-align:right}
    .grand-total{border:1px solid #111;background:#d9ead3;text-align:right;font-weight:bold;padding:10px}
    @media print{@page{size:A4 portrait;margin:10mm}.report{width:100%;padding:0}}
  </style></head><body><div class="report" id="summary-report"><h2>${escapeHtml(title)}</h2><div class="tables">${tables}</div>${imageTotal}</div>${print ? "<script>window.onload=function(){window.print()}</script>" : ""}</body></html>`;
}
