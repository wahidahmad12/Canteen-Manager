import { strict as assert } from "node:assert";
import { test } from "node:test";
import { allocatePoAmount } from "./po-allocation";

test("allocates an invoice oldest-first against each PO's remaining balance", () => {
  const older = { id: 1, poNumber: "PO-1", poDate: "2026-02-03", poAmount: "1000" };
  const newer = { id: 2, poNumber: "PO-2", poDate: "2026-07-24", poAmount: "1500" };
  const result = allocatePoAmount(700, [newer, older], new Map([[1, 600], [2, 200]]));

  assert.deepEqual(result, [
    { po: older, previouslyUsed: 600, allocated: 400, balance: 0 },
    { po: newer, previouslyUsed: 200, allocated: 300, balance: 1000 },
  ]);
});

test("does not allocate more than the remaining PO balance", () => {
  const po = { id: 1, poNumber: "PO-1", poDate: "2026-02-03", poAmount: "1000" };
  const result = allocatePoAmount(600, [po], new Map([[1, 900]]));

  assert.equal(result[0].allocated, 100);
  assert.equal(result[0].balance, 0);
});
