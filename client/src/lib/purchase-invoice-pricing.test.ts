import { strict as assert } from "node:assert";
import { test } from "node:test";
import { findLastPurchasePrice } from "./purchase-invoice-pricing";

test("finds the last purchase price by item name regardless of case or surrounding spaces", () => {
  const prices = [{ itemName: "Sugar", unitPrice: 42, gstRate: 5, uom: "Kg" }];
  assert.deepEqual(findLastPurchasePrice(prices, " sugar "), prices[0]);
  assert.equal(findLastPurchasePrice(prices, "Salt"), undefined);
  assert.equal(findLastPurchasePrice(prices, "  "), undefined);
});
