import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DATE_ENTRY_RATE_DEFAULTS, resolveDateEntryRates, resolveRateMap } from "./date-entry-rates";
import { resolveRateForDate } from "./rate-history";

test("rates apply independently from their month across years and later changes", () => {
  const changes = [
    { client: "ubl", item: "tea", month: 2, year: 2028, rate: "12.000" },
    { client: "ubl", item: "lunch", month: 12, year: 2026, rate: "55.000" },
    { client: "ubl", item: "tea", month: 11, year: 2026, rate: "8.500" },
    { client: "other", item: "tea", month: 10, year: 2026, rate: 99 },
    { client: "ubl", item: "tea", month: 8, year: 2027, rate: "10.000" },
  ];
  assert.equal(resolveDateEntryRates("ubl", changes, 10, 2026).tea, DATE_ENTRY_RATE_DEFAULTS.ubl.tea);
  assert.equal(resolveDateEntryRates("ubl", changes, 11, 2026).tea, 8.5);
  const january = resolveDateEntryRates("ubl", changes, 1, 2027);
  assert.equal(january.tea, 8.5);
  assert.equal(january.lunch, 55);
  assert.equal(january.dinner, DATE_ENTRY_RATE_DEFAULTS.ubl.dinner);
  assert.equal(resolveDateEntryRates("ubl", changes, 9, 2027).tea, 10);
  assert.equal(resolveDateEntryRates("ubl", changes, 2, 2028).tea, 12);
  assert.equal(changes[0].rate, "12.000");
});

test("zero rates and backdated changes are respected without changing defaults", () => {
  const changes = [
    { client: "ubl", item: "tea", month: 4, year: 2027, rate: 9 },
    { client: "ubl", item: "tea", month: 1, year: 2026, rate: 0 },
  ];
  assert.equal(resolveDateEntryRates("ubl", changes, 1, 2026).tea, 0);
  assert.equal(resolveDateEntryRates("ubl", changes, 4, 2027).tea, 9);
  assert.equal(DATE_ENTRY_RATE_DEFAULTS.ubl.tea, 7);
});

test("PEC lunch and dinner rates resolve independently from their effective month", () => {
  const changes = [
    { client: "pec", item: "lunch", month: 8, year: 2026, rate: 82 },
    { client: "pec", item: "dinner", month: 10, year: 2026, rate: 91 },
  ];

  const july = resolveDateEntryRates("pec", changes, 7, 2026);
  const september = resolveDateEntryRates("pec", changes, 9, 2026);
  const october = resolveDateEntryRates("pec", changes, 10, 2026);

  assert.equal(july.lunch, 70);
  assert.equal(september.lunch, 82);
  assert.equal(september.dinner, 70);
  assert.equal(october.lunch, 82);
  assert.equal(october.dinner, 91);
  assert.equal(resolveDateEntryRates("ubl", changes, 12, 2026).lunch, 50);
});

test("custom field rates apply only to that client's field from the effective month", () => {
  const changes = [
    { client: "custom_17", item: "field_42", month: 3, year: 2027, rate: 18.5 },
    { client: "custom_18", item: "field_42", month: 1, year: 2027, rate: 99 },
  ];

  assert.equal(resolveRateMap({ field_42: 15 }, "custom_17", changes, 2, 2027).field_42, 15);
  assert.equal(resolveRateMap({ field_42: 15 }, "custom_17", changes, 3, 2027).field_42, 18.5);
  assert.equal(resolveRateMap({ field_42: 15 }, "custom_18", changes, 3, 2027).field_42, 99);
});

test("October and November keep the old rate when December is the effective month", () => {
  const history = [
    { clientId: 1, itemId: 2, rate: 60, effectiveFrom: "2000-01-01" },
    { clientId: 1, itemId: 2, rate: 65, effectiveFrom: "2026-12-01" },
  ];
  assert.equal(resolveRateForDate(1, 2, "2026-10-15", history, 10), 60);
  assert.equal(resolveRateForDate(1, 2, "2026-11-30", history, 10), 60);
  assert.equal(resolveRateForDate(1, 2, "2026-12-01", history, 10), 65);
  assert.equal(resolveRateForDate(1, 2, "2027-01-20", history, 10), 65);
});
