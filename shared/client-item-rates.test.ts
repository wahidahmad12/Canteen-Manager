import { strict as assert } from "node:assert";
import { test } from "node:test";
import { billingCycleMonth, getRateForDate, type ClientItemRatePeriod } from "./client-item-rates.ts";

test("calendar-month billing uses the rate effective from the first", () => {
  const history: ClientItemRatePeriod[] = [
    { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: "65.00" },
    { clientId: 1, itemId: 2, effectiveFrom: "2000-01-01", rate: "60.00" },
    { clientId: 3, itemId: 2, effectiveFrom: "2026-10-01", rate: "99.00" },
  ];
  assert.equal(getRateForDate(1, 2, "2026-10-15", 1, history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-11-30", 1, history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-12-01", 1, history, 60), 65);
  assert.equal(getRateForDate(1, 2, "2027-01-01", 1, history, 60), 65);
  assert.equal(getRateForDate(1, 3, "2026-12-01", 1, history, 42), 42);
});

test("21st-to-20th billing uses the rate for the cycle start month", () => {
  const history: ClientItemRatePeriod[] = [
    { clientId: 1, itemId: 2, effectiveFrom: "2000-01-01", rate: 60 },
    { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: 65 },
  ];
  assert.equal(getRateForDate(1, 2, "2026-11-21", 21, history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-12-01", 21, history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-12-20", 21, history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-12-21", 21, history, 60), 65);
  assert.equal(getRateForDate(1, 2, "2027-01-20", 21, history, 60), 65);
  assert.equal(billingCycleMonth("2027-01-01", 21), "2026-12-01");
});

test("same-month replacement applies only from that month and preserves zero rates", () => {
  const history: ClientItemRatePeriod[] = [
    { clientId: 1, itemId: 2, effectiveFrom: "2000-01-01", rate: 60 },
    { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: 0 },
  ];
  assert.equal(getRateForDate(1, 2, "2026-11-30", 1, history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-12-01", 1, history, 60), 0);
});

test("regular and guest breakfast have independent rates", () => {
  const history: ClientItemRatePeriod[] = [
    { clientId: 1, itemId: 1, effectiveFrom: "2000-01-01", rate: 35 },
    { clientId: 1, itemId: 2, effectiveFrom: "2000-01-01", rate: 40 },
    { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: 45 },
  ];
  assert.equal(getRateForDate(1, 1, "2026-12-01", 1, history, 35), 35);
  assert.equal(getRateForDate(1, 2, "2026-11-30", 1, history, 40), 40);
  assert.equal(getRateForDate(1, 2, "2026-12-01", 1, history, 40), 45);
});

test("rejects malformed or duplicate history rather than producing a misleading rate", () => {
  const period = { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: 65 };
  assert.throws(() => getRateForDate(1, 2, "2026-02-30", 1, [period], 60));
  assert.throws(() => getRateForDate(1, 2, "2026-12-01", 1, [period, period], 60));
  assert.throws(() => getRateForDate(1, 2, "2026-12-01", 1, [{ ...period, rate: "" }], 60));
});
