import { strict as assert } from "node:assert";
import { test } from "node:test";
import { calculatePaymentTotals } from "./meal-payment-report";

test("separates receipts and refunds by payment method", () => {
  assert.deepEqual(calculatePaymentTotals([
    { net: 25, payments: [{ paymentMethod: "cash", amount: 50 }, { paymentMethod: "online", amount: -25 }] },
    { net: 20, payments: [{ paymentMethod: "online", amount: 20 }] },
  ]), { cash: 50, online: -5, unknown: 0 });
});

test("keeps historical or unclassified amounts separate", () => {
  assert.deepEqual(calculatePaymentTotals([
    { net: 25, payments: [] },
    { net: 25, payments: [{ paymentMethod: null, amount: 5 }, { paymentMethod: "online", amount: 20 }] },
  ]), { cash: 0, online: 20, unknown: 30 });
});
