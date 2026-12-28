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

export function contractorSummaryHtml(title: string, rows: ContractorSummaryRow[], print: boolean) {
  const { showSpecial, total, specialTotal } = contractorSummaryData(title, rows);
  const bodyRows = rows.map(row =>
    `<tr><td>${escapeHtml(row.contractorName)}</td>${showSpecial ? `<td class="amount">${row.special || ""}</td>` : ""}<td class="amount">${formatAmount(row.total)}</td><td>${escapeHtml(row.billNo)}</td></tr>`,
  ).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    body{font-family:Arial,sans-serif;margin:12mm;color:#111;background:#fff}h2{text-align:center;background:#ff0;border:1px solid #111;padding:10px;margin:0}
    table{border-collapse:collapse;width:100%}th,td{border:1px solid #111;padding:8px 10px;text-align:left}
    th{background:#b6d7a8}td.amount,th.amount{text-align:right}tbody tr:nth-child(even){background:#d9ead3}
    tfoot{font-weight:bold;background:#d9ead3}.total-label{text-align:right}
    @media print{@page{size:A4 portrait;margin:10mm}}
  </style></head><body><h2>${escapeHtml(title)}</h2><table><thead><tr><th>Contractor</th>${showSpecial ? "<th class=\"amount\">Special Lunch &amp; Dinner Qty</th>" : ""}<th class="amount">Total</th><th>Bill No</th></tr></thead><tbody>${bodyRows}</tbody><tfoot><tr><td class="total-label">Total</td>${showSpecial ? `<td class="amount">${specialTotal}</td>` : ""}<td class="amount">${formatAmount(total)}</td><td></td></tr></tfoot></table>${print ? "<script>window.onload=function(){window.print()}</script>" : ""}</body></html>`;
}
