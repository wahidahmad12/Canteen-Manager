export type DateEntryPrintMode = "blank" | "stamp" | "dsc";

export function addDateEntrySignature(html: string, mode: DateEntryPrintMode, signatureUrl: string): string {
  const image = mode === "stamp"
    ? `<img src="${signatureUrl}" alt="Stamp and signature" style="display:block;width:190px;height:auto;max-width:100%;margin:0 auto 4px;">`
    : "";
  const existingFooter = /<footer class="signature">/i;
  if (existingFooter.test(html)) {
    return html.replace(existingFooter, match => `${match}${image}`);
  }
  const signature = `<footer style="break-inside:avoid;page-break-inside:avoid;text-align:right;margin:24px 0 0 auto;width:260px;max-width:100%;font-family:Arial,sans-serif;font-size:11px;">
    <div style="min-height:${mode === "stamp" ? "0" : "60px"};">${image}</div>
    <div>Authorised Signature for</div><div style="font-weight:bold;">DJ Hospitality &amp; Facility Management Private Limited</div>
  </footer>`;
  if (!/<\/body\s*>/i.test(html)) throw new Error("Print document has no closing body tag");
  return html.replace(/<\/body\s*>/i, `${signature}</body>`);
}
