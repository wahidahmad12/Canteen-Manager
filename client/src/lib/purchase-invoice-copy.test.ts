import { strict as assert } from "node:assert";
import { test } from "node:test";
import { copyPurchaseInvoiceItems } from "./purchase-invoice-copy";

test("copies item values without carrying invoice or item identifiers", () => {
  const source = [{
    id: 8, invoiceId: 42, itemName: "Rice", uom: "Kg",
    qty: "2.50", unitPrice: "40.00", totalPrice: "100.00",
    gstRate: "5.00", gstAmount: "5.00", netAmount: "105.00",
    mfgDate: "2026-01-01", expiryDate: "2027-01-01",
  }];
  const result = copyPurchaseInvoiceItems(source);
  assert.deepEqual(result, [{
    itemName: "Rice", uom: "Kg", qty: 2.5, unitPrice: 40,
    totalPrice: 100, gstRate: 5, gstAmount: 5, netAmount: 105,
    mfgDate: "2026-01-01", expiryDate: "2027-01-01",
  }]);
  result[0].qty = 5;
  assert.equal(source[0].qty, "2.50");
});
