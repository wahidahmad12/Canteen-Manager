export const canteenEmployeeHeaders = [
  "Sl No", "Employee ID", "Old Employee ID", "Employee Name", "Company",
  "Department", "Shift", "Mobile", "Food Preference", "Active",
] as const;

export function parseCanteenEmployeeRows(data: string[][]) {
  const headers = (data[0] || []).map((value) => String(value).trim().toLowerCase().replace(/\s+/g, " "));
  const required = canteenEmployeeHeaders.slice(1).map((header) => header.toLowerCase());
  if (required.some((header) => headers.filter((value) => value === header).length !== 1)) {
    throw new Error("Spreadsheet must contain each employee column from the Excel template.");
  }
  const rows = data.slice(1).map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => row.some((value) => String(value).trim()))
    .map(({ row, rowNumber }) => {
      const get = (header: string) => String(row[headers.indexOf(header)] ?? "").trim();
      const activeValue = get("active").toLowerCase();
      if (!["", "active", "inactive", "true", "false", "yes", "no", "1", "0"].includes(activeValue)) {
        throw new Error(`Invalid Active value on row ${rowNumber}. Use Active or Inactive; blank means Active.`);
      }
      return {
        dinerCode: get("employee id"), oldEmployeeId: get("old employee id"), name: get("employee name"),
        companyName: get("company"), department: get("department"), shift: get("shift"),
        mobile: get("mobile"), foodPreference: get("food preference"),
        isActive: ["", "active", "true", "yes", "1"].includes(activeValue),
      };
    });
  if (!rows.length) throw new Error("Spreadsheet has no employee rows");
  return rows;
}
