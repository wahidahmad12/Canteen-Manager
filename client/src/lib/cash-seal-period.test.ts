import { strict as assert } from "node:assert";
import { test } from "node:test";
import { cashSealBananaSummary, filterCashSealsByPeriod } from "./cash-seal-period";

test("yearly and monthly reports select the correct calendar dates", () => {
  const seals = [
    { date: "2025-12-31" },
    { date: "2026-01-01" },
    { date: "2026-07-14T00:00:00.000Z" },
    { date: "2026-12-31" },
    { date: "2027-01-01" },
    { date: "2026-02-30" },
    { date: null },
  ];
  assert.deepEqual(filterCashSealsByPeriod(seals, 2026), seals.slice(1, 4));
  assert.deepEqual(filterCashSealsByPeriod(seals, 2026, 7), [seals[2]]);
  assert.deepEqual(filterCashSealsByPeriod(seals, 2024), []);
});

test("banana expenses use the rate effective on each seal date", () => {
  const schedule = [{ effectiveDate: "2026-07-01", rate: "5" }];
  const seals = [
    { date: "2026-01-01", expenseBananaQty: "10" },
    { date: "2026-07-01", expenseBananaQty: "20" },
    { date: "2026-08-01", expenseBananaQty: "0" },
  ];
  assert.deepEqual(cashSealBananaSummary(seals, schedule), { quantity: 30, amount: 145, rate: null });
  assert.deepEqual(cashSealBananaSummary(seals.slice(1), schedule), { quantity: 20, amount: 100, rate: 5 });
});
