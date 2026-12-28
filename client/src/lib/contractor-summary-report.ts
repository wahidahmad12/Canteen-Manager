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

type SummaryPage = { showSpecial: boolean; total: number; specialTotal: number; page: number; pages: number };
const SUMMARY_ROWS_PER_IMAGE = 12;

export function contractorSummaryPages(title: string, rows: ContractorSummaryRow[]) {
  const { showSpecial, total, specialTotal } = contractorSummaryData(title, rows);
  const pages = Math.ceil(rows.length / SUMMARY_ROWS_PER_IMAGE);
  return Array.from({ length: pages }, (_, index) => contractorSummaryHtml(
    title,
    rows.slice(index * SUMMARY_ROWS_PER_IMAGE, (index + 1) * SUMMARY_ROWS_PER_IMAGE),
    false,
    { showSpecial, total, specialTotal, page: index + 1, pages },
  ));
}

export function contractorSummaryHtml(title: string, rows: ContractorSummaryRow[], print: boolean, page?: SummaryPage) {
  const summary = contractorSummaryData(title, rows);
  const { showSpecial, total, specialTotal } = page ?? summary;
  const bodyRows = rows.map(row =>
    `<tr><td>${escapeHtml(row.contractorName)}</td>${showSpecial ? `<td class="amount">${row.special || ""}</td>` : ""}<td class="amount">${formatAmount(row.total)}</td><td>${escapeHtml(row.billNo)}</td></tr>`,
  ).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    *{box-sizing:border-box}body{font-family:Arial,sans-serif;margin:0;color:#111;background:#fff}.report{padding:24px;width:820px}h2{text-align:center;background:#ff0;border:1px solid #111;padding:10px;margin:0}
    table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:1px solid #111;padding:8px 10px;text-align:left;overflow-wrap:anywhere}th:first-child{width:${showSpecial ? "40%" : "55%"}}th:last-child{width:24%}
    th{background:#b6d7a8}td.amount,th.amount{text-align:right}tbody tr:nth-child(even){background:#d9ead3}
    tfoot{font-weight:bold;background:#d9ead3}.total-label{text-align:right}
    .page-label{text-align:right;font-size:12px;margin:4px 0}
    @media print{@page{size:A4 portrait;margin:10mm}.report{width:100%;padding:0}}
  </style></head><body><div class="report" id="summary-report"><h2>${escapeHtml(title)}</h2>${page && page.pages > 1 ? `<p class="page-label">Page ${page.page} of ${page.pages}</p>` : ""}<table><thead><tr><th>Contractor</th>${showSpecial ? "<th class=\"amount\">Special Lunch &amp; Dinner Qty</th>" : ""}<th class="amount">Total</th><th>Bill No</th></tr></thead><tbody>${bodyRows}</tbody>${!page || page.page === page.pages ? `<tfoot><tr><td class="total-label">Total</td>${showSpecial ? `<td class="amount">${specialTotal}</td>` : ""}<td class="amount">${formatAmount(total)}</td><td></td></tr></tfoot>` : ""}</table></div>${print ? "<script>window.onload=function(){window.print()}</script>" : ""}</body></html>`;
}
