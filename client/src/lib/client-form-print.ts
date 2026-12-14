type ClientFormPrintField = { label: string; rate: number; totalAmount: number };
type ClientFormPrintRow = { date: string; day: string; quantities: (string | number)[]; dayTotal: number };

function escapeHtml(value: string | number): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAmount(value: number): string {
  return value ? value.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "";
}

export function clientFormPrintKind(clientName: string, formName: string): "coupon" | "midnight" | null {
  if (!/3b\s+advanced\s+composites/i.test(clientName)) return null;
  const name = formName.trim().replace(/\s+/g, " ").toLowerCase();
  if (/^(employee|contractor) coupon$/.test(name)) return "coupon";
  if (name === "midnight coffee, o.t. milk & o.t. snacks") return "midnight";
  return null;
}

export function clientFormPrintHtml(title: string, fields: ClientFormPrintField[], rows: ClientFormPrintRow[], grandTotal: number, kind: "coupon" | "midnight"): string {
  const hasDayTotal = kind === "midnight";
  const fieldHeaders = fields.map(field => `<th>${escapeHtml(field.label)}<div class="rate">₹ ${escapeHtml(formatAmount(field.rate) || "0")}</div></th>`).join("");
  const bodyRows = rows.map((row, index) =>
    `<tr><td>${index + 1}</td><td class="date">${escapeHtml(row.date)}</td><td>${escapeHtml(row.day)}</td>${row.quantities.map(value => `<td>${escapeHtml(value)}</td>`).join("")}${hasDayTotal ? `<td>${escapeHtml(formatAmount(row.dayTotal))}</td>` : ""}</tr>`
  ).join("");
  const totalCells = fields.map(field => `<td>${escapeHtml(formatAmount(field.totalAmount))}</td>`).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: Arial, sans-serif; color: #000; }
  .report-header { background: #20477a; color: #fff; text-align: center; padding: 2mm 1mm; }
  .company { font-size: 13pt; font-weight: 700; }
  .report-type { font-size: 6pt; margin-top: 2mm; }
  h1 { font-size: 10pt; margin: 2mm 0 0; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 9pt; margin-top: 2mm; }
  th, td { border: 1px solid #000; text-align: center; padding: 0.8mm 0.5mm; overflow-wrap: anywhere; }
  th { background: #117469; color: #fff; font-size: 7pt; font-weight: 700; }
  th:nth-child(-n+3) { background: #1d385a; }
  th.day-total { background: #195e70; }
  .rate { margin-top: 1mm; }
  .date { white-space: nowrap; }
  .total-label { text-align: right; }
  .grand-label, .grand-value { background: #20477a; color: #fff; }
  .grand-label { text-align: right; }
  .signature { width: 37%; margin: 18mm 0 0 auto; border-top: 1px solid #000; text-align: center; font-size: 7pt; font-weight: 700; break-inside: avoid; page-break-inside: avoid; }
  .signature div { padding: 1.5mm; }
  .signature div + div { border-top: 1px solid #000; }
  @media print {
    @page { size: A4 portrait; margin: 6mm; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
  }
</style></head><body>
<header class="report-header"><div class="company">DJ Hospitality &amp; Facility Management Private Limited</div>
  <div class="report-type">Client Meal Ledger</div><h1>${escapeHtml(title)}</h1></header>
<table><colgroup><col style="width:5%"><col style="width:${hasDayTotal ? 18 : 13}%"><col style="width:${hasDayTotal ? 11 : 9}%">${fields.map(() => `<col style="width:${(hasDayTotal ? 42 : 73) / fields.length}%">`).join("")}${hasDayTotal ? '<col style="width:24%">' : ""}</colgroup>
  <thead><tr><th>Sl No</th><th>Date</th><th>Day</th>${fieldHeaders}${hasDayTotal ? '<th class="day-total">Day Total ₹</th>' : ""}</tr></thead>
  <tbody>${bodyRows}</tbody>
  <tfoot><tr><td colspan="3" class="total-label">Total Amount</td>${totalCells}${hasDayTotal ? `<td>${escapeHtml(formatAmount(grandTotal))}</td>` : ""}</tr>
  <tr><td colspan="${fields.length + 1 + (hasDayTotal ? 1 : 0)}"></td><td class="grand-label">Grand Total</td><td class="grand-value">${escapeHtml(formatAmount(grandTotal))}</td></tr></tfoot>
</table>
<footer class="signature"><div>Authorised Signature for</div><div>DJ Hospitality &amp; Facility Management Private Limited</div></footer>
</body></html>`;
}
