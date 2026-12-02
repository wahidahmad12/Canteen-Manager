import { strict as assert } from "node:assert";
import { test } from "node:test";
import { getRateForDate, type ClientItemRatePeriod } from "./client-item-rates.ts";

test("uses the rate effective on the entry date across a month boundary", () => {
  const history: ClientItemRatePeriod[] = [
    { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: "65.00" },
    { clientId: 1, itemId: 2, effectiveFrom: "2000-01-01", rate: "60.00" },
    { clientId: 3, itemId: 2, effectiveFrom: "2026-10-01", rate: "99.00" },
  ];
  assert.equal(getRateForDate(1, 2, "2026-10-15", history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-11-30", history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-12-01", history, 60), 65);
  assert.equal(getRateForDate(1, 2, "2027-01-01", history, 60), 65);
  assert.equal(getRateForDate(1, 3, "2026-12-01", history, 42), 42);
});

test("same-month replacement applies only from that month and preserves zero rates", () => {
  const history: ClientItemRatePeriod[] = [
    { clientId: 1, itemId: 2, effectiveFrom: "2000-01-01", rate: 60 },
    { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: 0 },
  ];
  assert.equal(getRateForDate(1, 2, "2026-11-30", history, 60), 60);
  assert.equal(getRateForDate(1, 2, "2026-12-01", history, 60), 0);
});

test("rejects malformed or duplicate history rather than producing a misleading rate", () => {
  const period = { clientId: 1, itemId: 2, effectiveFrom: "2026-12-01", rate: 65 };
  assert.throws(() => getRateForDate(1, 2, "2026-02-30", [period], 60));
  assert.throws(() => getRateForDate(1, 2, "2026-12-01", [period, period], 60));
  assert.throws(() => getRateForDate(1, 2, "2026-12-01", [{ ...period, rate: "" }], 60));
});
