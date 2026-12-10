import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  apiPermissionKeys,
  expandLegacyPermissions,
  hasPermission,
  isValidPermissionKey,
} from "./permissions";

test("date entry APIs resolve to the owning client permission only", () => {
  assert.deepEqual(apiPermissionKeys("/api/hul-date-entries/12", "salesinvoice"), ["dateentry_hul"]);
  assert.deepEqual(apiPermissionKeys("/api/cipla-machine-summary", "salesinvoice"), ["dateentry_cipla"]);
  assert.deepEqual(apiPermissionKeys("/api/client-forms/7/forms", "salesinvoice"), ["dateentry_custom_7"]);
});

test("salary reads are limited to salary-related tabs, and prefixes match whole segments", () => {
  const salaryReaders = apiPermissionKeys("/api/salary/annual", "labour", "GET");
  assert.ok(salaryReaders.includes("labour_salary_register"));
  assert.ok(salaryReaders.includes("labour_epfo_esic"));
  assert.ok(!salaryReaders.includes("labour_employee_master"));
  assert.deepEqual(apiPermissionKeys("/api/salary-report", "labour_salary_register"), ["labour_salary_register"]);
});

test("unlisted paths fall back to the route's own permission key", () => {
  assert.deepEqual(apiPermissionKeys("/api/monthly-pnl", "monthly_pnl"), ["monthly_pnl"]);
});

test("shared labour reads and tab-owned writes use distinct permissions", () => {
  assert.ok(apiPermissionKeys("/api/employees", "labour_employee_master", "GET").includes("labour_salary_register"));
  assert.deepEqual(apiPermissionKeys("/api/employees", "labour_employee_master", "POST"), ["labour_employee_master"]);
  assert.ok(apiPermissionKeys("/api/salary/annual", "labour", "GET").includes("labour_epfo_esic"));
  assert.deepEqual(apiPermissionKeys("/api/salary/annual", "labour", "PUT"), ["labour_salary_register"]);
});

test("sales invoice list readers can view reports but only invoice permission can write", () => {
  assert.ok(apiPermissionKeys("/api/sales-invoices", "salesinvoice", "GET").includes("sales_gst_report"));
  assert.deepEqual(apiPermissionKeys("/api/sales-invoices", "salesinvoice", "POST"), ["sales_invoices"]);
  assert.deepEqual(apiPermissionKeys("/api/sales-invoices/next-bill-number", "salesinvoice", "GET"), ["sales_invoices"]);
});

test("legacy permissions expand to per-tab keys without granting other clients", () => {
  const expanded = expandLegacyPermissions(["labour", "dateentry_ubl", "menu"]);
  assert.ok(expanded.includes("labour_muster_roll"));
  assert.ok(!expanded.includes("labour_employee_master"));
  assert.ok(expanded.includes("dateentry_unichem"));
  assert.ok(!expanded.includes("dateentry_hul"));
  assert.ok(expanded.includes("menu_manager"));
  assert.ok(!expanded.includes("menu"));
});

test("expanding already-migrated permissions is a no-op", () => {
  const once = expandLegacyPermissions(["labour", "salesinvoice", "dateentry_hul", "expense"]);
  assert.deepEqual(expandLegacyPermissions(once), once);
});

test("admin has every permission, other users only their granted keys", () => {
  assert.equal(hasPermission({ role: "admin", permissions: [] }, "labour_salary_register"), true);
  assert.equal(hasPermission({ role: "user", permissions: ["labour_muster_roll"] }, "labour_salary_register"), false);
  assert.equal(hasPermission({ role: "user", permissions: ["labour_muster_roll"] }, "labour_muster_roll"), true);
});

test("dynamic custom client keys are valid, retired group keys are not", () => {
  assert.equal(isValidPermissionKey("dateentry_custom_3"), true);
  assert.equal(isValidPermissionKey("labour"), false);
  assert.equal(isValidPermissionKey("salesinvoice"), false);
});
