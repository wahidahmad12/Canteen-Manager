import type ExcelJS from "exceljs";
import { evaluateEntry, TP_MEAL_CATALOG, type MealEntry, type SnackType, type TpMealCode } from "@shared/meal-register";
import { calculatePaymentTotals, type PaymentMethod, type PaymentTransaction } from "./meal-payment-report";

type MealRecord = MealEntry & { payments?: PaymentTransaction[] };
type SnackRecord = { dinerCode: string; dinerName: string; snackType: SnackType; amount: number; paymentMethod: PaymentMethod };
type AnonymousBreakfastRecord = { amount: number; paymentMethod: PaymentMethod };
type ThirdPartyRecord = { mealCode: TpMealCode; qty: number; unitPrice: number; totalAmount: number; paymentMethod: PaymentMethod | null };
type Cell = string | number;
type Column = { label: string; width: number; numeric?: boolean; integer?: boolean };
export type ReportSection = { title: string; columns: Column[]; rows: Cell[][] };
export type DailyReport = { title: string; client: string; date: string; sections: ReportSection[] };

const column = (label: string, width: number, numeric = false): Column => ({ label, width, numeric, integer: label === "#" || label.endsWith("Qty") });
const total = (values: number[]) => Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100;

export function makeDailyCanteenReport(client: string, date: string, entries: MealRecord[], snacks: SnackRecord[], thirdParty: ThirdPartyRecord[], anonymousBreakfast: AnonymousBreakfastRecord[] = []): DailyReport {
  const mealRows = entries.slice().reverse().map((entry, index) => {
    const ev = evaluateEntry(entry);
    const payments = calculatePaymentTotals([{ net: ev.netPaid, payments: entry.payments ?? [] }]);
    return [index + 1, entry.dinerCode, entry.dinerName, entry.mealType, ev.bfPaidAmt, ev.lunchPaidAmt,
      Number(entry.morningCash), Number(entry.lunchCash), ev.activeDue, ev.activeReturn, ev.netPaid,
      payments.cash, payments.online, payments.unknown, ev.statusLabel];
  });
  const eveningDiners = new Set(snacks.filter((entry) => entry.snackType === "evening").map((entry) => entry.dinerCode));
  const snackRows = snacks.slice().reverse().map((entry, index) => [
    index + 1, entry.dinerCode, entry.dinerName, entry.snackType === "evening" ? "Evening Snacks" : "Night Snacks",
    Number(entry.amount), entry.paymentMethod === "cash" ? Number(entry.amount) : 0,
    entry.paymentMethod === "online" ? Number(entry.amount) : 0, 0,
    entry.snackType === "night" && eveningDiners.has(entry.dinerCode) ? "Evening also taken" : "",
  ]);
  const anonymousBreakfastRows = anonymousBreakfast.slice().reverse().map((entry, index) => [
    index + 1, Number(entry.amount), entry.paymentMethod === "cash" ? Number(entry.amount) : 0,
    entry.paymentMethod === "online" ? Number(entry.amount) : 0, 0,
  ]);
  const thirdPartyRows = thirdParty.slice().reverse().map((entry, index) => {
    const amount = Number(entry.totalAmount);
    const payments = calculatePaymentTotals([{ net: amount, payments: [{ paymentMethod: entry.paymentMethod, amount }] }]);
    return [index + 1, TP_MEAL_CATALOG[entry.mealCode].label, Number(entry.qty), Number(entry.unitPrice),
      amount, payments.cash, payments.online, payments.unknown];
  });
  const permanentPayments = calculatePaymentTotals([
    ...entries.map((entry) => ({ net: evaluateEntry(entry).netPaid, payments: entry.payments ?? [] })),
    ...snacks.map((entry) => ({ net: Number(entry.amount), payments: [{ paymentMethod: entry.paymentMethod, amount: Number(entry.amount) }] })),
    ...anonymousBreakfast.map((entry) => ({ net: Number(entry.amount), payments: [{ paymentMethod: entry.paymentMethod, amount: Number(entry.amount) }] })),
  ]);
  const tpPayments = calculatePaymentTotals(thirdParty.map((entry) => ({
    net: Number(entry.totalAmount), payments: [{ paymentMethod: entry.paymentMethod, amount: Number(entry.totalAmount) }],
  })));
  const methods = ["cash", "online", "unknown"] as const;
  const summaryRows: Cell[][] = methods.map((method) => [
    method === "cash" ? "Cash" : method === "online" ? "Online" : "Unknown",
    permanentPayments[method], tpPayments[method], total([permanentPayments[method], tpPayments[method]]),
  ]);
  const permNet = total(methods.map((method) => permanentPayments[method]));
  const tpNet = total(methods.map((method) => tpPayments[method]));
  summaryRows.push(["Net Collection", permNet, tpNet, total([permNet, tpNet])]);
  const mealSummary = (["Breakfast", "Lunch", "Evening Snacks", "Night Snacks"] as const).map((kind) => {
    const permanentMeals = entries.filter((entry) => kind === "Breakfast" ? entry.mealType === "BF" || entry.mealType === "Both"
      : kind === "Lunch" ? entry.mealType === "Lunch" || entry.mealType === "Both" : false);
    const permanentSnacks = snacks.filter((entry) => kind === "Evening Snacks" ? entry.snackType === "evening" : kind === "Night Snacks" && entry.snackType === "night");
    const tp = thirdParty.filter((entry) => kind === "Breakfast" ? entry.mealCode === "TP_BF"
      : kind === "Evening Snacks" ? entry.mealCode === "TP_SNACK"
        : kind === "Lunch" && TP_MEAL_CATALOG[entry.mealCode].category === "LUNCH");
    const permanentCount = permanentMeals.length + permanentSnacks.length;
    const permanentAmount = total([
      ...permanentMeals.map((entry) => kind === "Breakfast" ? evaluateEntry(entry).bfPaidAmt : evaluateEntry(entry).lunchPaidAmt),
      ...(kind === "Breakfast" ? anonymousBreakfast.map((entry) => Number(entry.amount)) : []),
      ...permanentSnacks.map((entry) => Number(entry.amount)),
    ]);
    const tpCount = tp.reduce((sum, entry) => sum + Number(entry.qty), 0);
    const tpAmount = total(tp.map((entry) => Number(entry.totalAmount)));
    return [kind, permanentCount, permanentAmount, tpCount, tpAmount, permanentCount + tpCount, total([permanentAmount, tpAmount])];
  });
  return {
    title: "Daily Canteen Register", client, date,
    sections: [
      { title: "Payment Summary", columns: [column("Method", 22), column("Permanent", 18, true), column("Third Party", 18, true), column("Total", 18, true)], rows: summaryRows },
      { title: "Meal Summary (Allocated)", columns: [
        column("Meal", 20), column("Permanent Qty", 15, true), column("Permanent Paid", 16, true),
        column("Third Party Qty", 15, true), column("Third Party Paid", 16, true),
        column("Total Qty", 15, true), column("Total Paid", 16, true),
      ], rows: mealSummary },
      { title: "Outstanding", columns: [column("Pending Due", 20, true), column("Pending Return", 20, true)], rows: [[
        total(entries.map((entry) => evaluateEntry(entry).activeDue)),
        total(entries.map((entry) => evaluateEntry(entry).activeReturn)),
      ]] },
      { title: "Permanent Meals", columns: [
        column("#", 5, true), column("Employee ID", 13), column("Employee Name", 21), column("Meal", 9),
        column("BF Paid", 9, true), column("Lunch Paid", 9, true), column("Morning Received", 10, true),
        column("Lunch Received", 10, true), column("Due", 9, true), column("Return", 9, true),
        column("Net", 9, true), column("Cash", 9, true), column("Online", 9, true),
        column("Unknown", 9, true), column("Status", 17),
      ], rows: mealRows },
      { title: "Permanent Snacks", columns: [
        column("#", 5, true), column("Employee ID", 14), column("Employee Name", 25), column("Snack", 20),
        column("Net", 12, true), column("Cash", 12, true), column("Online", 12, true),
        column("Unknown", 12, true), column("Warning", 22),
      ], rows: snackRows },
      { title: "Third Party", columns: [
        column("#", 6, true), column("Meal", 24), column("Qty", 10, true), column("Rate", 12, true),
        column("Net", 14, true), column("Cash", 14, true), column("Online", 14, true), column("Unknown", 14, true),
      ], rows: thirdPartyRows },
      { title: "Breakfast without Employee ID", columns: [
        column("#", 6, true), column("Amount", 14, true), column("Cash", 14, true),
        column("Online", 14, true), column("Unknown", 14, true),
      ], rows: anonymousBreakfastRows },
    ],
  };
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const display = (value: Cell, col: Column) => typeof value === "number" ? value.toFixed(col.integer ? 0 : 2) : value;

export const dailyReportCss = `
  *{box-sizing:border-box}
  .daily-report{font:11px Arial,sans-serif;color:#111;background:white;width:100%}
  .daily-report h1{text-align:center;font-size:17px;margin:0 0 4px}
  .daily-report .meta{text-align:center;margin:0 0 12px}
  .daily-report h2{font-size:13px;margin:12px 0 4px}
  .daily-report table{border-collapse:collapse;table-layout:fixed;width:100%;margin-bottom:10px}
  .daily-report th,.daily-report td{border:1px solid #64748b;padding:4px;overflow-wrap:anywhere;vertical-align:top}
  .daily-report th{background:#e2e8f0;text-align:left}
  .daily-report .number{text-align:right;font-variant-numeric:tabular-nums}
  .daily-report tr{break-inside:avoid;page-break-inside:avoid}
  .daily-report thead{display:table-header-group}
  @media print{@page{size:A4 landscape;margin:8mm}body{margin:0}.daily-report{font-size:9px}}
`;

export function dailyReportHtml(report: DailyReport, sections = report.sections): string {
  const tables = sections.map((section) => {
    const width = total(section.columns.map((item) => item.width));
    const cols = section.columns.map((item) => `<col style="width:${item.width / width * 100}%">`).join("");
    const headings = section.columns.map((item) => `<th class="${item.numeric ? "number" : ""}">${escapeHtml(item.label)}</th>`).join("");
    const rows = section.rows.length ? section.rows.map((row) => `<tr>${row.map((value, index) => `<td class="${section.columns[index].numeric ? "number" : ""}">${escapeHtml(display(value, section.columns[index]))}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${section.columns.length}">No entries</td></tr>`;
    return `<section><h2>${escapeHtml(section.title)}</h2><table><colgroup>${cols}</colgroup><thead><tr>${headings}</tr></thead><tbody>${rows}</tbody></table></section>`;
  }).join("");
  return `<div class="daily-report"><h1>${escapeHtml(report.title)}</h1><p class="meta">${escapeHtml(report.client)} | ${escapeHtml(report.date)}</p>${tables}</div>`;
}

export function addDailyReportSheets(workbook: ExcelJS.Workbook, report: DailyReport) {
  for (const section of report.sections) {
    const sheet = workbook.addWorksheet(section.title, { pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    section.columns.forEach((item, index) => { sheet.getColumn(index + 1).width = item.width; });
    sheet.mergeCells(1, 1, 1, section.columns.length);
    sheet.getCell(1, 1).value = `${report.title} | ${report.client} | ${report.date}`;
    sheet.getCell(1, 1).font = { bold: true, size: 12 };
    sheet.getCell(1, 1).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    sheet.getRow(1).height = 30;
    sheet.mergeCells(2, 1, 2, section.columns.length);
    sheet.getCell(2, 1).value = section.title;
    sheet.getCell(2, 1).font = { bold: true };
    const header = sheet.addRow(section.columns.map((item) => item.label));
    header.font = { bold: true };
    const rows = section.rows.length ? section.rows : [["No entries"]];
    for (const row of rows) sheet.addRow(row);
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber++) {
      const row = sheet.getRow(rowNumber);
      const maxLines = Math.max(1, ...section.columns.map((item, index) => {
        const value = row.getCell(index + 1).value;
        return typeof value === "string" ? value.split("\n").reduce((lines, part) => lines + Math.max(1, Math.ceil(part.length / Math.max(1, item.width - 2))), 0) : 1;
      }));
      row.height = Math.min(409, Math.max(24, maxLines * 13 + 6));
      section.columns.forEach((item, index) => {
        const cell = row.getCell(index + 1);
        cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
        cell.alignment = { vertical: "middle", horizontal: item.numeric ? "right" : "left", wrapText: true };
        if (rowNumber === 3) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
        if (item.numeric && typeof cell.value === "number") cell.numFmt = item.integer ? "0" : "0.00";
      });
    }
    sheet.pageSetup.printTitlesRow = "1:3";
  }
}

export async function saveDailyReportPdf(report: DailyReport, fileName: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:0;top:0;width:1050px;z-index:-1;pointer-events:none;background:white";
  document.body.appendChild(host);
  let page = 0;
  try {
    for (const section of report.sections) {
      let start = 0;
      do {
        let end = Math.min(start + 25, section.rows.length);
        const render = () => {
          host.innerHTML = `<style>${dailyReportCss}</style>${dailyReportHtml(report, [{ ...section, rows: section.rows.slice(start, end) }])}`;
        };
        render();
        while (host.scrollHeight > 720 && end > start + 1) {
          end--;
          render();
        }
        if (host.scrollHeight > 720) throw new Error(`A row in ${section.title} is too large to fit on a PDF page`);
        const canvas = await html2canvas(host, { backgroundColor: "#ffffff", scale: 2, logging: false });
        if (page++) doc.addPage();
        doc.addImage(canvas.toDataURL("image/jpeg", 0.9), "JPEG", 8, 8, 281, canvas.height / canvas.width * 281);
        canvas.width = 0;
        canvas.height = 0;
        start = end;
      } while (start < section.rows.length);
    }
    doc.save(fileName);
  } finally {
    host.remove();
  }
}
