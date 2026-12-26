import { strict as assert } from "node:assert";
import { test } from "node:test";
import { getCiplaSpecialLunchYear } from "./cipla-statement";

test("yearly special lunch summary totals monthly quantities and amounts using saved rates", () => {
  const saved = new Map([
    ["cipla-statement-2026-1", JSON.stringify([
      { qty: { sp: 2 }, rate: { sp: 50 } },
      { qty: { sp: 3 }, rate: { sp: 60 } },
    ])],
    ["cipla-statement-2026-3", JSON.stringify([
      { qty: { sp: 4 }, rate: { sp: 55 } },
    ])],
  ]);
  const summary = getCiplaSpecialLunchYear({ getItem: key => saved.get(key) ?? null }, 2026);

  assert.equal(summary.length, 12);
  assert.deepEqual(summary[0], { month: 1, qty: 5, amount: 280, rate: 56 });
  assert.deepEqual(summary[1], { month: 2, qty: 0, amount: 0, rate: 0 });
  assert.deepEqual(summary[2], { month: 3, qty: 4, amount: 220, rate: 55 });
});

test("ignores malformed saved statements and invalid quantities or rates", () => {
  const saved = new Map([
    ["cipla-statement-2026-1", "invalid json"],
    ["cipla-statement-2026-2", JSON.stringify([
      null,
      { qty: { sp: -4 }, rate: { sp: 80 } },
      { qty: { sp: 2 }, rate: { sp: "invalid" } },
    ])],
  ]);
  const summary = getCiplaSpecialLunchYear({ getItem: key => saved.get(key) ?? null }, 2026);

  assert.deepEqual(summary[0], { month: 1, qty: 0, amount: 0, rate: 0 });
  assert.deepEqual(summary[1], { month: 2, qty: 2, amount: 0, rate: 0 });
});
