import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { contractorSummaryData, contractorSummaryHtml, contractorSummaryImageHtml } from "./contractor-summary-report";

test("omits the special column from print, image and Excel if every quantity is zero", () => {
  const rows = [{ contractorName: "A", special: 0, total: 25.5, billNo: "B1" }, { contractorName: "B", special: 0, total: 15, billNo: "B2" }];
  const data = contractorSummaryData("Summary", rows);
  assert.deepEqual(data.sheetRows, [
    ["Summary"], [], ["Contractor", "Total", "Bill No"],
    ["A", 25.5, "B1"], ["B", 15, "B2"], ["Total", 40.5, ""],
  ]);
  for (const print of [true, false]) {
    const html = contractorSummaryHtml("Summary", rows, print);
    assert.doesNotMatch(html, /Special Lunch/);
    assert.match(html, /40\.5/);
    assert.equal(html.includes("window.print()"), print);
  }
});

test("keeps the special column and its total if any contractor has a special quantity", () => {
  const rows = [{ contractorName: "<A>", special: 2, total: 52, billNo: "&1" }, { contractorName: "B", special: 0, total: 10, billNo: "B2" }];
  const data = contractorSummaryData("Summary", rows);
  assert.deepEqual(data.sheetRows[2], ["Contractor", "Special Lunch & Dinner Qty", "Total", "Bill No"]);
  assert.deepEqual(data.sheetRows[5], ["Total", 2, 62, ""]);
  const html = contractorSummaryHtml("Summary", rows, false);
  assert.match(html, /Special Lunch &amp; Dinner Qty/);
  assert.match(html, /&lt;A&gt;/);
  assert.match(html, /&amp;1/);
});

test("Excel workbook preserves report columns, values and totals for both cases", () => {
  for (const special of [0, 3]) {
    const data = contractorSummaryData("Summary", [{ contractorName: "A", special, total: 78, billNo: "B1" }]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(data.sheetRows), "Summary");
    const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
    const restored = XLSX.read(bytes, { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json(restored.Sheets.Summary, { header: 1, blankrows: true });
    assert.deepEqual(rows[2], special ? ["Contractor", "Special Lunch & Dinner Qty", "Total", "Bill No"] : ["Contractor", "Total", "Bill No"]);
    assert.deepEqual(rows[4], special ? ["Total", 3, 78, ""] : ["Total", 78, ""]);
  }
});

test("one WhatsApp image keeps every row and the grand total", () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ contractorName: `Contractor-${String(i + 1).padStart(2, "0")}`, special: i === 24 ? 3 : 0, total: i + 1, billNo: `B${i + 1}` }));
  const html = contractorSummaryImageHtml("Summary", rows);
  assert.equal((html.match(/<table>/g) ?? []).length, 2);
  assert.equal((html.match(/Special Lunch &amp; Dinner Qty<\/th>/g) ?? []).length, 2);
  for (const row of rows) assert.equal(html.split(row.contractorName).length - 1, 1);
  assert.match(html, /Grand Total: 325/);
  assert.match(html, /Qty: 3/);
  assert.doesNotMatch(html, /Page \d|window\.print/);
  const short = contractorSummaryImageHtml("Summary", rows.slice(0, 1));
  assert.equal((short.match(/<table>/g) ?? []).length, 1);
  assert.doesNotMatch(short, /Special Lunch/);
});
