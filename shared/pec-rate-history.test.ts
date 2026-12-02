import { strict as assert } from "node:assert";
import { test } from "node:test";
import { PEC_RATE_DEFAULTS, resolvePecRates } from "./pec-rate-history";

test("item changes apply from their month, independently and across years", () => {
  const changes = [
    { year: 2027, month: 2, item: "coffee", rate: "8.000" },
    { year: 2026, month: 12, item: "sugar", rate: "53.000" },
    { year: 2026, month: 11, item: "coffee", rate: "7.250" },
  ];
  assert.equal(resolvePecRates(null, changes, 10, 2026).coffee, PEC_RATE_DEFAULTS.coffee);
  assert.equal(resolvePecRates(null, changes, 11, 2026).coffee, 7.25);
  assert.equal(resolvePecRates(null, changes, 1, 2027).coffee, 7.25);
  assert.equal(resolvePecRates(null, changes, 1, 2027).sugar, 53);
  assert.equal(resolvePecRates(null, changes, 2, 2027).coffee, 8);
});

test("legacy baselines and zero rates are preserved without mutating inputs", () => {
  const baseline = { coffee: "6.500", sugar: "0" };
  const changes = [{ year: 2026, month: 4, item: "coffee", rate: "0" }];
  assert.equal(resolvePecRates(baseline, changes, 3, 2026).coffee, 6.5);
  const result = resolvePecRates(baseline, changes, 4, 2026);
  assert.equal(result.coffee, 0);
  assert.equal(result.sugar, 0);
  assert.equal(baseline.coffee, "6.500");
  assert.equal(changes[0].rate, "0");
});

test("backdated item changes do not replace later changes to the same item", () => {
  const changes = [
    { year: 2028, month: 1, item: "coffee", rate: 9 },
    { year: 2026, month: 6, item: "coffee", rate: 7 },
    { year: 2027, month: 3, item: "sugar", rate: 55 },
    { year: 2027, month: 8, item: "coffee", rate: 8 },
  ];
  assert.equal(resolvePecRates(null, changes, 7, 2027).coffee, 7);
  const rates = resolvePecRates(null, changes, 1, 2028);
  assert.equal(rates.coffee, 9);
  assert.equal(rates.sugar, 55);
  assert.equal(rates.teaCup, PEC_RATE_DEFAULTS.teaCup);
});
