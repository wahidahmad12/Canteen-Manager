import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { canteenEmployeeHeaders, parseCanteenEmployeeRows } from "./canteen-employee-spreadsheet";

test("imports a filled Excel template with blank and explicit Active values", () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    [...canteenEmployeeHeaders],
    [1, "00123", "00456", "Employee", "Client", "", "", "", "", ""],
    [2, "00124", "", "Inactive employee", "Client", "", "", "", "", "Inactive"],
  ]), "Employees");
  const contents = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  const loaded = XLSX.read(contents, { type: "buffer" });
  const data = XLSX.utils.sheet_to_json<string[]>(loaded.Sheets.Employees, { header: 1, raw: false, defval: "" });
  const rows = parseCanteenEmployeeRows(data);
  assert.equal(rows[0].dinerCode, "00123");
  assert.equal(rows[0].isActive, true);
  assert.equal(rows[1].isActive, false);
});

test("rejects unrecognized Active values with the spreadsheet row number", () => {
  assert.throws(
    () => parseCanteenEmployeeRows([[...canteenEmployeeHeaders], [], ["", "123", "", "Name", "", "", "", "", "", "maybe"]]),
    /row 3.*blank means Active/,
  );
});
