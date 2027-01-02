import { strict as assert } from "node:assert";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { createUnichemWorkbook, hiddenColumnCss, loadUnichemExportData } from "./unichem-excel";

test("exports all locations and both meals to four sheets", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    calls.push(url.toString());
    const location = url.searchParams.get("location");
    const meal = url.searchParams.get("mealType");
    const entryDate = "2024-02-01";
    const rows = url.pathname.includes("snack")
      ? [{ entryDate, breakfast: location === "Main Plant" ? 150 : location === "Unit-2" ? 110 : 15, eveningSnacks: 4, nightSnacks: 5, sundayExtraSnacks: 6, remarks: "Note" }]
      : [{ entryDate, orderQty: meal === "lunch" ? 10 : 20, actual: 8, total: 9, billQty: 10 }];
    return new Response(JSON.stringify(rows), { status: 200 });
  });
  const data = await loadUnichemExportData(2, 2024);
  assert.equal(calls.length, 9);
  const wb = new ExcelJS.Workbook();
  createUnichemWorkbook(wb, 2, 2024, data);
  const buffer = await wb.xlsx.writeBuffer();
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(buffer);
  assert.deepEqual(restored.worksheets.map(sheet => sheet.name), ["All Locations Snacks", "Main Plant", "Unit-2", "COE"]);
  const combined = restored.worksheets[0];
  assert.equal(combined.getCell("A1").value, "Feb-24");
  assert.deepEqual(combined.getRow(3).values, [ , "01-02-2024", "Thu", 150, 110, 15, 4, 4, 4, 5, 5, 5, 6, 6, 6 ]);
  assert.equal(combined.rowCount, 31);
  assert.equal(combined.getCell("A31").value, "29-02-2024");
  const main = restored.worksheets[1];
  assert.deepEqual(main.getRow(3).values, [ , "01-02-2024", "Thu", 150, 4, 5, 6, "Note", 10, 8, 9, 10, 20, 8, 9, 10 ]);
  assert.equal(restored.worksheets[2].getCell("C3").value, 110);
  assert.equal(restored.worksheets[3].getCell("C3").value, 15);
  assert.equal(main.getCell("C4").value, "");
});

test("hides columns that are nil or 0 for the whole month", async () => {
  const snack = (entryDate: string, breakfast: number) => ({ entryDate, breakfast, eveningSnacks: 0, nightSnacks: null, sundayExtraSnacks: 0, remarks: "" });
  const empty = { snacks: [], lunch: [], dinner: [] };
  const wb = new ExcelJS.Workbook();
  createUnichemWorkbook(wb, 12, 2026, {
    "Main Plant": { ...empty, snacks: [snack("2026-12-01", 0), snack("2026-12-31", 7)] },
    "Unit-2": empty,
    COE: empty,
  });
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await wb.xlsx.writeBuffer());
  const visible = (name: string) => {
    const ws = restored.getWorksheet(name)!;
    return (ws.getRow(2).values as string[]).filter((_, i) => i && !ws.getColumn(i).hidden);
  };
  assert.deepEqual(visible("All Locations Snacks"), ["Date", "Day", "Breakfast Main"]);
  assert.deepEqual(visible("Main Plant"), ["Date", "Day", "Breakfast"]);
  assert.deepEqual(visible("COE"), ["Date", "Day"]);
});

test("print CSS hides empty columns counted from the end of the row", () => {
  const positions = (css: string) => [...css.matchAll(/nth-last-child\((\d+)\)/g)].map(m => Number(m[1]));
  assert.deepEqual(positions(hiddenColumnCss("tr", [false, true, false])), [3, 1]);
  assert.deepEqual(positions(hiddenColumnCss("tr", [false, true], 2, 1)), [4, 5]);
});

test("fails the whole export when one location request fails", async t => {
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = String(input);
    return url.includes("location=COE") && url.includes("mealType=dinner")
      ? new Response("denied", { status: 403 })
      : new Response("[]", { status: 200 });
  });
  await assert.rejects(loadUnichemExportData(12, 2026), /COE dinner.*403/);
});
