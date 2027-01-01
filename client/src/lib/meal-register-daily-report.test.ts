import { strict as assert } from "node:assert";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { addDailyReportSheets, dailyReportHtml, makeDailyCanteenReport } from "./meal-register-daily-report";

test("daily reports preserve every meal, snack, payment method and recorded third-party rate", async () => {
  const report = makeDailyCanteenReport("Client <One>", "2026-12-24", [{
    dinerCode: "E-1", dinerName: "Employee", mealType: "Both", morningCash: 50, lunchCash: 0,
    originalDue: 0, originalReturn: 25, dueSettled: false, returnSettled: true,
    payments: [{ paymentMethod: "cash", amount: 50 }, { paymentMethod: "online", amount: -25 }],
  }, {
    dinerCode: "E-2", dinerName: "Legacy", mealType: "BF", morningCash: 2, lunchCash: 0,
    originalDue: 3, originalReturn: 0, dueSettled: false, returnSettled: false, payments: [],
  }], [
    { dinerCode: "E-1", dinerName: "Employee", snackType: "evening", amount: 10, paymentMethod: "cash" },
    { dinerCode: "E-1", dinerName: "Employee", snackType: "night", amount: 10, paymentMethod: "online" },
  ], [
    { mealCode: "TP_VEG", qty: 2, unitPrice: 30, totalAmount: 60, paymentMethod: "online" },
    { mealCode: "TP_BF", qty: 1, unitPrice: 20, totalAmount: 20, paymentMethod: null },
  ]);
  assert.deepEqual(report.sections[0].rows, [
    ["Cash", 60, 0, 60], ["Online", -15, 60, 45], ["Unknown", 2, 20, 22], ["Net Collection", 47, 80, 127],
  ]);
  assert.deepEqual(report.sections[1].rows, [
    ["Breakfast", 2, 7, 1, 20, 3, 27], ["Lunch", 1, 20, 2, 60, 3, 80],
    ["Evening Snacks", 1, 10, 0, 0, 1, 10], ["Night Snacks", 1, 10, 0, 0, 1, 10],
  ]);
  assert.deepEqual(report.sections[2].rows, [[3, 0]]);
  assert.equal(report.sections[3].rows.length, 2);
  assert.deepEqual(report.sections[3].rows[1].slice(10, 14), [25, 50, -25, 0]);
  assert.equal(report.sections[4].rows[0][8], "Evening also taken");
  assert.deepEqual(report.sections[5].rows[1].slice(2, 8), [2, 30, 60, 0, 60, 0]);
  const html = dailyReportHtml(report);
  assert.match(html, /Client &lt;One&gt;/);
  assert.ok(!html.includes("Client <One>"));
  const workbook = new ExcelJS.Workbook();
  addDailyReportSheets(workbook, report);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  for (const section of report.sections) {
    const sheet = loaded.getWorksheet(section.title);
    assert.ok(sheet);
    assert.deepEqual(section.columns.map((_, index) => sheet.getRow(3).getCell(index + 1).value), section.columns.map((item) => item.label));
    section.rows.forEach((row, index) => assert.deepEqual(row.map((_, col) => sheet.getRow(index + 4).getCell(col + 1).value), row));
  }
});

test("empty reports retain all sections without invented payment records", () => {
  const report = makeDailyCanteenReport("Client", "2026-12-24", [], [], []);
  assert.deepEqual(report.sections[0].rows[3], ["Net Collection", 0, 0, 0]);
  assert.ok(dailyReportHtml(report).includes("No entries"));
  assert.deepEqual(report.sections.slice(3).map((section) => section.rows.length), [0, 0, 0, 0]);
});

test("no-ID permanent breakfast amounts are included in breakfast and payment totals", () => {
  const report = makeDailyCanteenReport("Client", "2026-12-24", [], [], [], [
    { amount: 25, paymentMethod: "cash" },
    { amount: 10, paymentMethod: "online" },
  ]);
  assert.deepEqual(report.sections[0].rows, [
    ["Cash", 25, 0, 25], ["Online", 10, 0, 10], ["Unknown", 0, 0, 0], ["Net Collection", 35, 0, 35],
  ]);
  assert.deepEqual(report.sections[1].rows[0], ["Breakfast", 0, 35, 0, 0, 0, 35]);
  assert.deepEqual(report.sections[6].rows, [[1, 10, 0, 10, 0], [2, 25, 25, 0, 0]]);
});
