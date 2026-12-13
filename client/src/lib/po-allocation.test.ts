import { strict as assert } from "node:assert";
import { test } from "node:test";
import { allocatePoAmount, calculatePoAllocations } from "../../../shared/po-allocation";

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

test("PO usage only counts the amount allocated to that PO", () => {
  const older = { id: 1, poNumber: "PO-OLD", poDate: "2026-02-03", poAmount: "61760" };
  const newer = { id: 2, poNumber: "PO-NEW", poDate: "2026-07-24", poAmount: "190000" };
  const invoices = [
    { id: 1, billAmount: "30880", poId: 1 },
    { id: 2, billAmount: "33205", poIds: "1,2" },
    { id: 3, billAmount: "35420", poId: 2 },
    { id: 4, billAmount: "33040", poId: 2 },
    { id: 5, billAmount: "35880", poId: 2 },
    { id: 6, billAmount: "28290", poId: 2 },
  ];

  const result = calculatePoAllocations(invoices, [older, newer]);

  assert.equal(result.allocationsByInvoice.get(2)?.find(allocation => allocation.po.id === 2)?.allocated, 2325);
  assert.equal(result.usedByPo.get(2), 134955);
  assert.equal(Number(newer.poAmount) - (result.usedByPo.get(2) || 0), 55045);
});
