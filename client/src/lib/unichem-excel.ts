import type ExcelJS from "exceljs";

export const UNICHEM_LOCATIONS = ["Main Plant", "Unit-2", "COE"] as const;
type Location = typeof UNICHEM_LOCATIONS[number];
type SnackField = "breakfast" | "eveningSnacks" | "nightSnacks" | "sundayExtraSnacks";
type MealField = "orderQty" | "actual" | "total" | "billQty";
type Snack = { entryDate: string; remarks: string | null } & Record<SnackField, number | null>;
type Meal = { entryDate: string } & Record<MealField, number | null>;
type LocationData = { snacks: Snack[]; lunch: Meal[]; dinner: Meal[] };
type ExportData = Record<Location, LocationData>;

const snackFields: { key: SnackField; label: string }[] = [
  { key: "breakfast", label: "Breakfast" },
  { key: "eveningSnacks", label: "Evening Snacks" },
  { key: "nightSnacks", label: "Night Snacks" },
  { key: "sundayExtraSnacks", label: "Sunday Extra Snacks" },
];
const mealFields: { key: MealField; label: string }[] = [
  { key: "orderQty", label: "Order Qty" },
  { key: "actual", label: "Actual" },
  { key: "total", label: "Total" },
  { key: "billQty", label: "Bill Qty" },
];
const locationLabels: Record<Location, string> = { "Main Plant": "Main", "Unit-2": "Unit 2", COE: "COE" };
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function fetchRows<T>(path: string, month: number, year: number, location: Location, mealType?: string): Promise<T[]> {
  const params = new URLSearchParams({ month: String(month), year: String(year), location });
  if (mealType) params.set("mealType", mealType);
  const response = await fetch(`${path}?${params}`, { credentials: "include" });
  if (!response.ok) throw new Error(`Could not load ${location} ${mealType ?? "snacks"} (HTTP ${response.status})`);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error(`Invalid data for ${location} ${mealType ?? "snacks"}`);
  return rows as T[];
}

export async function loadUnichemExportData(month: number, year: number): Promise<ExportData> {
  const entries = await Promise.all(UNICHEM_LOCATIONS.map(async location => {
    const [snacks, lunch, dinner] = await Promise.all([
      fetchRows<Snack>("/api/unichem-snack-entries", month, year, location),
      fetchRows<Meal>("/api/unichem-lunch-entries", month, year, location, "lunch"),
      fetchRows<Meal>("/api/unichem-lunch-entries", month, year, location, "dinner"),
    ]);
    return [location, { snacks, lunch, dinner }] as const;
  }));
  return Object.fromEntries(entries) as ExportData;
}

export function hasColumnData(values: unknown[]): boolean {
  return values.some(value => value !== null && value !== undefined && value !== "" && value !== 0);
}

// `visible` lists the trailing columns left to right; counting from the end ignores leading colSpan cells.
export function hiddenColumnCss(rows: string, visible: boolean[], cellsPerColumn = 1, trailing = 0): string {
  return visible.flatMap((show, i) => show ? [] : Array.from({ length: cellsPerColumn }, (_, cell) =>
    `${rows} > :nth-last-child(${trailing + (visible.length - 1 - i) * cellsPerColumn + cell + 1}){display:none !important;}`,
  )).join("");
}

function indexRows<T extends { entryDate: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map(row => [row.entryDate.split("T")[0], row]));
}

export function createUnichemWorkbook(wb: ExcelJS.Workbook, month: number, year: number, data: ExportData): void {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const indexes = Object.fromEntries(UNICHEM_LOCATIONS.map(location => [location, {
    snacks: indexRows(data[location].snacks),
    lunch: indexRows(data[location].lunch),
    dinner: indexRows(data[location].dinner),
  }])) as Record<Location, { snacks: Map<string, Snack>; lunch: Map<string, Meal>; dinner: Map<string, Meal> }>;

  const addSheet = (name: string, headers: string[], values: (date: string) => (string | number)[]) => {
    const ws = wb.addWorksheet(name);
    ws.mergeCells(1, 1, 1, headers.length);
    const title = ws.getCell(1, 1);
    title.value = `${months[month - 1]}-${String(year).slice(-2)}`;
    title.font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
    title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF204F60" } };
    title.alignment = { horizontal: "center" };
    const header = ws.addRow(headers);
    header.eachCell(cell => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A3A5A" } };
    });
    ws.columns.forEach((column, i) => { column.width = i === 0 ? 14 : Math.max(12, Math.min(25, headers[i].length + 2)); });
    for (let day = 1; day <= days; day++) {
      const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const dateLabel = `${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`;
      ws.addRow([dateLabel, weekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()], ...values(date)]);
    }
    ws.eachRow(row => row.eachCell({ includeEmpty: true }, cell => {
      cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }));
    ws.views = [{ state: "frozen", ySplit: 2 }];
    // Hide (not remove) columns with only nil/0 entries; Date and Day always stay visible.
    for (let c = 3; c <= headers.length; c++) {
      const values = Array.from({ length: ws.rowCount - 2 }, (_, i) => ws.getCell(i + 3, c).value);
      ws.getColumn(c).hidden = !hasColumnData(values);
    }
  };

  addSheet("All Locations Snacks", [
    "Date", "Day", ...snackFields.flatMap(field => UNICHEM_LOCATIONS.map(location => `${field.label} ${locationLabels[location]}`)),
  ], date => snackFields.flatMap(field => UNICHEM_LOCATIONS.map(location => indexes[location].snacks.get(date)?.[field.key] ?? "")));

  for (const location of UNICHEM_LOCATIONS) {
    addSheet(location, [
      "Date", "Day", ...snackFields.map(field => field.label), "Remarks",
      ...(["Lunch", "Dinner"] as const).flatMap(meal => mealFields.map(field => `${meal} ${field.label}`)),
    ], date => {
      const rows = indexes[location];
      const snack = rows.snacks.get(date);
      return [
        ...snackFields.map(field => snack?.[field.key] ?? ""), snack?.remarks ?? "",
        ...(["lunch", "dinner"] as const).flatMap(meal => mealFields.map(field => rows[meal].get(date)?.[field.key] ?? "")),
      ];
    });
  }
}
