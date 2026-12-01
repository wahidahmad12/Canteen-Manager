import { strict as assert } from "node:assert";
import { test } from "node:test";
import { lastPurchaseInvoiceId, searchPurchaseInvoices, type PurchaseInvoiceSummary } from "./purchase-invoice-search";

const invoices: PurchaseInvoiceSummary[] = [
  { id: 2, serialNumber: 72, djInvoiceNo: "DJ-20", vendorInvoiceNo: "VN-11", clientName: "Client A", vendorName: "Vendor One", date: "2026-03-01" },
  { id: 4, serialNumber: 21, djInvoiceNo: "DJ-21", vendorInvoiceNo: "VN-12", clientName: "Client B", vendorName: "Vendor Two", date: "2026-04-02" },
];

test("searches invoice numbers, names and dates without case sensitivity", () => {
  for (const query of ["dj-20", "72", "vn-11", "client a", "VENDOR ONE", "2026-03-01"]) {
    assert.deepEqual(searchPurchaseInvoices(invoices, query), [invoices[0]]);
  }
  assert.deepEqual(searchPurchaseInvoices(invoices, "missing"), []);
  assert.equal(searchPurchaseInvoices(invoices, " ").length, 2);
});

test("last invoice prefers the last saved accessible invoice and otherwise uses the newest", () => {
  assert.equal(lastPurchaseInvoiceId(invoices, 2), 2);
  assert.equal(lastPurchaseInvoiceId(invoices, 99), 4);
  assert.equal(lastPurchaseInvoiceId(invoices, null), 4);
  assert.equal(lastPurchaseInvoiceId([], 2), null);
});
