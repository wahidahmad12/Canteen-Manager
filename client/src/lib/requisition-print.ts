function escapeHtml(value: string | number): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function requisitionPrintHtml(title: string, rows: (string | number)[][], total: string): string {
  const headers = ["Sl. No.", "Date of Supply", "Particulars", "Qty", "Rate Per Plate", "Total"];
  const bodyRows = rows.map(row =>
    `<tr>${row.map(value => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`
  ).join("");

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: Arial, sans-serif; color: #000; }
  .report-header { background: #19365b; color: #fff; text-align: center; padding: 3mm 1mm; }
  .company { font-size: 13pt; font-weight: 700; }
  .report-type { font-size: 12pt; margin-top: 4mm; }
  h1 { font-size: 12pt; margin: 4mm 0 0; line-height: 1.25; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10pt; }
  th, td { border: 1px solid #000; padding: 1mm 1.2mm; text-align: center; overflow-wrap: anywhere; }
  th { background: #77933c; color: #fff; font-weight: 700; }
  tbody td:nth-child(3) { text-align: left; }
  tbody td:nth-child(2) { white-space: nowrap; }
  tfoot td:nth-child(5) { white-space: nowrap; }
  .signature { width: 70%; margin: 27mm 0 0 auto; border-top: 1px solid #000; text-align: center; font-size: 8pt; font-weight: 700; break-inside: avoid; page-break-inside: avoid; }
  .signature div { padding: 2mm; }
  .signature div + div { border-top: 1px solid #000; }
  @media print {
    @page { size: A4 portrait; margin: 8mm; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
  }
</style></head><body>
<header class="report-header">
  <div class="company">DJ Hospitality &amp; Facility Management Private Limited</div>
  <div class="report-type">Requisition Amount</div>
  <h1>${escapeHtml(title)}</h1>
</header>
<table>
  <colgroup><col style="width:11.5%"><col style="width:19%"><col style="width:20.5%"><col style="width:15%"><col style="width:19%"><col style="width:15%"></colgroup>
  <thead><tr>${headers.map(header => `<th>${header}</th>`).join("")}</tr></thead>
  <tbody>${bodyRows}</tbody>
  <tfoot><tr><td></td><td></td><td></td><td></td><td>Total Amount</td><td>${escapeHtml(total)}</td></tr></tfoot>
</table>
<footer class="signature"><div>Authorised Signature for</div><div>DJ Hospitality &amp; Facility Management Private Limited</div></footer>
</body></html>`;
}
