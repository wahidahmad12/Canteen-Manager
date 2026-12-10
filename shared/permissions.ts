import { z } from "zod";

// Single source of truth for user tab permissions. Every tab and sub-tab has its own key.
// Admin role always has every permission (checked via hasPermission).

export type PermissionGroup = "main" | "sales" | "labour" | "dateentry";

export interface PermissionDef {
  key: string;
  label: string;
  group: PermissionGroup;
}

export const PERMISSION_GROUP_LABELS: Record<PermissionGroup, string> = {
  main: "Main Tabs",
  sales: "Sales Invoice Ledger",
  labour: "Labour Works",
  dateentry: "Date Entry — Clients",
};

export const PERMISSION_DEFS: PermissionDef[] = [
  { key: "expense", label: "Daily Cash Expense", group: "main" },
  { key: "cashseal", label: "Daily Cash Seal", group: "main" },
  { key: "inventory", label: "Daily Inventory", group: "main" },
  { key: "menu_manager", label: "Menu Manager", group: "main" },
  { key: "bom", label: "Bill of Material", group: "main" },
  { key: "weekly_bom", label: "Weekly Menu BOM", group: "main" },
  { key: "purchase_request", label: "Purchase Request", group: "main" },
  { key: "purchase_invoice", label: "Purchase Invoices", group: "main" },
  { key: "price_history", label: "Price History", group: "main" },
  { key: "item_stock_report", label: "Item Stock Report", group: "main" },
  { key: "daily_pnl", label: "Daily P&L", group: "main" },
  { key: "monthly_pnl", label: "Monthly P&L", group: "main" },
  { key: "fixed_assets", label: "Fixed Assets", group: "main" },
  { key: "qr_scanner", label: "QR Scanner", group: "main" },
  { key: "canteen_register", label: "Canteen Register", group: "main" },
  { key: "canteen_employee_master", label: "Canteen Employee Master", group: "main" },
  { key: "fingerprint_entry", label: "Fingerprint Entry", group: "main" },
  { key: "attendance_report", label: "Attendance Report", group: "main" },

  { key: "sales_invoices", label: "Invoices", group: "sales" },
  { key: "sales_purchase_orders", label: "Purchase Orders", group: "sales" },
  { key: "sales_open_quotation", label: "Open Quotation", group: "sales" },
  { key: "sales_gst_report", label: "GST Report", group: "sales" },
  { key: "sales_tds_report", label: "TDS Report", group: "sales" },
  { key: "sales_pankaj_report", label: "Pankaj Report", group: "sales" },
  { key: "sales_tax_invoice", label: "Tax Invoice", group: "sales" },
  { key: "sales_date_entry", label: "Date Entry (tab)", group: "sales" },
  { key: "contractor_meal_entry", label: "Contractor Meal Entry", group: "sales" },

  { key: "labour_employee_master", label: "Employee Master", group: "labour" },
  { key: "labour_licence_agreement", label: "Licence & Agreement", group: "labour" },
  { key: "labour_muster_roll", label: "Muster Roll", group: "labour" },
  { key: "labour_salary_register", label: "Salary Register", group: "labour" },
  { key: "labour_salary_state_wise", label: "Salary Calculation State Wise", group: "labour" },
  { key: "labour_skill_wage_rates", label: "Base Wage Rates", group: "labour" },
  { key: "labour_shift_duty", label: "Shift Duty Chart", group: "labour" },
  { key: "labour_registers", label: "Registers", group: "labour" },
  { key: "labour_form_xiii", label: "Workmen Register (Form XIII)", group: "labour" },
  { key: "labour_form_vi_a", label: "Form VI-A", group: "labour" },
  { key: "labour_bonus_return", label: "Bonus Return", group: "labour" },
  { key: "labour_half_yearly_return", label: "Half Yearly Return", group: "labour" },
  { key: "labour_leave_with_wages", label: "Leave with Wages", group: "labour" },
  { key: "labour_epfo_esic", label: "EPFO / ESIC", group: "labour" },
  { key: "labour_ptax_report", label: "PTax Report", group: "labour" },
  { key: "labour_letterhead", label: "Letterhead Letters", group: "labour" },
  { key: "labour_nomination_forms", label: "Nomination Forms", group: "labour" },

  { key: "dateentry_ubl", label: "UBL", group: "dateentry" },
  { key: "dateentry_unichem", label: "Unichem", group: "dateentry" },
  { key: "dateentry_cipla", label: "Cipla", group: "dateentry" },
  { key: "dateentry_hul", label: "HUL", group: "dateentry" },
  { key: "dateentry_pec_ventures", label: "PEC Ventures", group: "dateentry" },
];

export const LABOUR_PERMISSION_KEYS = PERMISSION_DEFS.filter(d => d.group === "labour").map(d => d.key);
export const SALES_PERMISSION_KEYS = PERMISSION_DEFS.filter(d => d.group === "sales").map(d => d.key);

export const ALL_PERMISSIONS: string[] = PERMISSION_DEFS.map(d => d.key);

const CUSTOM_DATE_ENTRY_PREFIX = "dateentry_custom_";
const CUSTOM_DATE_ENTRY_PATTERN = /^dateentry_custom_\d+$/;

// Date Entry tab client value (see date-entry-tab.tsx CLIENT_OPTIONS) -> permission key.
// The "dashboard" (all clients) view is intentionally not grantable.
export const DATE_ENTRY_CLIENT_PERMISSIONS: Record<string, string> = {
  ubl: "dateentry_ubl",
  unichem: "dateentry_unichem",
  cipla: "dateentry_cipla",
  hul: "dateentry_hul",
  pec_ventures: "dateentry_pec_ventures",
};

export function customDateEntryPermission(clientId: number | string): string {
  return `${CUSTOM_DATE_ENTRY_PREFIX}${clientId}`;
}

export function isValidPermissionKey(key: string): boolean {
  return ALL_PERMISSIONS.includes(key) || CUSTOM_DATE_ENTRY_PATTERN.test(key);
}

export const permissionKeySchema = z.string().refine(isValidPermissionKey, { message: "Unknown permission" });

export function getPermissionLabel(key: string, customClientNames: Record<string, string> = {}): string {
  const def = PERMISSION_DEFS.find(d => d.key === key);
  if (def) return def.label;
  if (CUSTOM_DATE_ENTRY_PATTERN.test(key)) {
    const id = key.slice(CUSTOM_DATE_ENTRY_PREFIX.length);
    return `Date Entry — ${customClientNames[id] ?? `Client #${id}`}`;
  }
  return key;
}

export function hasPermission(
  user: { role?: string | null; permissions?: string[] | null } | null | undefined,
  key: string,
): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return (user.permissions ?? []).includes(key);
}

export function hasAnyPermission(
  user: { role?: string | null; permissions?: string[] | null } | null | undefined,
  keys: readonly string[],
): boolean {
  return keys.some(k => hasPermission(user, k));
}

// Server API paths owned by a tab. Each rule lists the keys that grant access (any-of).
// Paths not listed fall back to the permission key the route was registered with.
export const API_TAB_RULES: { prefix: string; keys: readonly string[]; methods?: readonly string[] }[] = [
  { prefix: "/api/menus", keys: ["menu_manager"] },
  { prefix: "/api/menu-category-items", keys: ["menu_manager"] },
  { prefix: "/api/purchase-requests", keys: ["purchase_request"] },
  { prefix: "/api/purchase-invoices", keys: ["purchase_invoice"] },
  { prefix: "/api/payment-outs", keys: ["purchase_invoice"] },
  { prefix: "/api/meal-register", keys: ["canteen_register"] },
  { prefix: "/api/meal-diners", keys: ["canteen_employee_master"] },
  { prefix: "/api/daily-attendance", keys: ["fingerprint_entry", "attendance_report", "labour_muster_roll"] },
  { prefix: "/api/attendance", keys: ["labour_salary_register", "labour_salary_state_wise", "labour_registers", "labour_muster_roll", "labour_leave_with_wages", "labour_epfo_esic", "labour_ptax_report"] },
  { prefix: "/api/overtime", keys: ["labour_salary_register", "labour_registers"] },
  { prefix: "/api/salary", keys: ["labour_salary_register", "labour_salary_state_wise", "labour_registers", "labour_bonus_return", "labour_half_yearly_return", "labour_leave_with_wages", "labour_epfo_esic", "labour_ptax_report"], methods: ["GET"] },
  { prefix: "/api/salary", keys: ["labour_salary_register"], methods: ["POST", "PUT", "PATCH", "DELETE"] },
  { prefix: "/api/advances", keys: ["labour_registers"] },
  { prefix: "/api/damage-deductions", keys: ["labour_registers"] },
  { prefix: "/api/fines", keys: ["labour_registers"] },
  { prefix: "/api/employees", keys: LABOUR_PERMISSION_KEYS, methods: ["GET"] },
  { prefix: "/api/employees", keys: ["labour_employee_master"], methods: ["POST", "PUT", "PATCH", "DELETE"] },
  { prefix: "/api/licence-agreements", keys: ["labour_licence_agreement"] },
  { prefix: "/api/skill-wage-rates", keys: ["labour_salary_register", "labour_salary_state_wise", "labour_skill_wage_rates", "labour_bonus_return", "labour_leave_with_wages"], methods: ["GET"] },
  { prefix: "/api/skill-wage-rates", keys: ["labour_skill_wage_rates"], methods: ["POST", "PUT", "PATCH", "DELETE"] },
  { prefix: "/api/shift-duties", keys: ["labour_shift_duty"] },
  { prefix: "/api/leave-with-wages", keys: ["labour_leave_with_wages"] },
  { prefix: "/api/half-yearly-returns", keys: ["labour_half_yearly_return"] },
  { prefix: "/api/bonus-returns", keys: ["labour_bonus_return"] },
  { prefix: "/api/letters", keys: ["labour_letterhead"] },
  { prefix: "/api/purchase-orders", keys: ["sales_purchase_orders", "purchase_invoice"] },
  { prefix: "/api/quotations", keys: ["sales_open_quotation"] },
  { prefix: "/api/nominations", keys: ["labour_employee_master", "labour_nomination_forms"], methods: ["GET"] },
  { prefix: "/api/nominations", keys: ["labour_nomination_forms"], methods: ["POST", "PUT", "PATCH", "DELETE"] },
  { prefix: "/api/bom-items", keys: ["bom"] },
  { prefix: "/api/weekly-menu", keys: ["weekly_bom"] },
  { prefix: "/api/weekly-menu-rates", keys: ["weekly_bom"] },
  { prefix: "/api/sales-invoices/next-bill-number", keys: ["sales_invoices"] },
  { prefix: "/api/sales-invoices", keys: ["sales_invoices", "sales_gst_report", "sales_tds_report"], methods: ["GET"] },
  { prefix: "/api/sales-invoices", keys: ["sales_invoices"], methods: ["POST", "PUT", "PATCH", "DELETE"] },
  { prefix: "/api/tax-invoices", keys: ["sales_tax_invoice"] },
  { prefix: "/api/pankaj-reports", keys: ["sales_pankaj_report"] },
  { prefix: "/api/contractors", keys: ["contractor_meal_entry"] },
  { prefix: "/api/contractor-meals", keys: ["contractor_meal_entry"] },
  { prefix: "/api/contractor-payments", keys: ["contractor_meal_entry"] },
  { prefix: "/api/contractor-contract-bills", keys: ["contractor_meal_entry"] },
  { prefix: "/api/contractor-billing-summary", keys: ["contractor_meal_entry"] },
  { prefix: "/api/contractor-dashboard", keys: ["contractor_meal_entry"] },
  { prefix: "/api/date-entry/contractor-bills", keys: ["contractor_meal_entry", "sales_date_entry"] },
  { prefix: "/api/date-entry/contractor-invoices", keys: ["contractor_meal_entry", "sales_date_entry", "dateentry_ubl", "dateentry_unichem", "dateentry_cipla", "dateentry_hul", "dateentry_pec_ventures"] },
  { prefix: "/api/ubl-date-entries", keys: ["dateentry_ubl"] },
  { prefix: "/api/ubl-lunch-entries", keys: ["dateentry_ubl"] },
  { prefix: "/api/ubl-f3", keys: ["dateentry_ubl"] },
  { prefix: "/api/unichem-snack-entries", keys: ["dateentry_unichem"] },
  { prefix: "/api/unichem-lunch-entries", keys: ["dateentry_unichem"] },
  { prefix: "/api/cipla-date-entries", keys: ["dateentry_cipla"] },
  { prefix: "/api/cipla-machine-summary", keys: ["dateentry_cipla"] },
  { prefix: "/api/hul-date-entries", keys: ["dateentry_hul"] },
  { prefix: "/api/hul-kpf-exec-snacks", keys: ["dateentry_hul"] },
  { prefix: "/api/hul-special-orders", keys: ["dateentry_hul"] },
  { prefix: "/api/hul-snack-supply", keys: ["dateentry_hul"] },
  { prefix: "/api/pec-ventures-entries", keys: ["dateentry_pec_ventures"] },
  { prefix: "/api/pec-ventures-rates", keys: ["dateentry_pec_ventures"] },
  { prefix: "/api/pec-custom-items", keys: ["dateentry_pec_ventures"] },
  { prefix: "/api/tec-special-orders", keys: ["dateentry_hul"] },
  { prefix: "/api/kpf-sugar-supply", keys: ["dateentry_hul"] },
  { prefix: "/api/client-forms/yearly", keys: ["sales_date_entry"] },
  { prefix: "/api/client-forms/entries", keys: ["sales_date_entry"] },
  { prefix: "/api/client-forms/fields", keys: ["sales_date_entry"] },
  { prefix: "/api/date-entry-rates", keys: ["dateentry_ubl", "dateentry_unichem", "dateentry_cipla", "dateentry_hul", "dateentry_pec_ventures"] },
];

const CLIENT_FORM_PATH = /^\/api\/client-forms\/(\d+)(\/|$)/;

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

// Returns the permission keys (any-of) that grant access to an API path.
export function apiPermissionKeys(path: string, fallbackKey: string, method = "GET"): string[] {
  const clientForm = CLIENT_FORM_PATH.exec(path);
  if (clientForm) return [customDateEntryPermission(clientForm[1])];
  const rule = API_TAB_RULES
    .filter(r => matchesPrefix(path, r.prefix) && (!r.methods || r.methods.includes(method.toUpperCase())))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0];
  return rule ? [...rule.keys] : [fallbackKey];
}

// Maps permissions from before the per-tab split to the new keys. Idempotent.
const LEGACY_PERMISSION_MAP: Record<string, string[]> = {
  menu: ["menu_manager", "bom", "weekly_bom"],
  purchase: ["purchase_request", "purchase_invoice", "price_history", "item_stock_report"],
  labour: LABOUR_PERMISSION_KEYS.filter(k => !["labour_employee_master", "labour_licence_agreement", "labour_skill_wage_rates", "labour_shift_duty"].includes(k)),
  salesinvoice: [
    "sales_invoices", "sales_purchase_orders", "sales_open_quotation", "sales_gst_report",
    "sales_tds_report", "sales_pankaj_report", "sales_tax_invoice", "contractor_meal_entry",
  ],
  attendance: ["fingerprint_entry", "attendance_report"],
  meal_register: ["canteen_register", "canteen_employee_master"],
  dateentry_ubl: ["dateentry_ubl", "dateentry_unichem", "sales_date_entry"],
  dateentry_cipla: ["dateentry_cipla", "sales_date_entry"],
  dateentry_hul: ["dateentry_hul", "sales_date_entry"],
};

export function expandLegacyPermissions(perms: string[]): string[] {
  const out = new Set<string>();
  for (const p of perms) {
    const mapped = LEGACY_PERMISSION_MAP[p];
    if (mapped) mapped.forEach(k => out.add(k));
    else out.add(p);
  }
  return Array.from(out).filter(isValidPermissionKey);
}
