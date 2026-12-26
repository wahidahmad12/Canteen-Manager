import { strict as assert } from "node:assert";
import { test } from "node:test";
import { highestExpenseDates } from "./cash-seal-expense-highlights";

test("finds yearly and monthly peaks independently, including ties", () => {
  const entries = [
    { date: "2026-01-03", expense: 30 },
    { date: "2026-01-04", expense: 60 },
    { date: "2026-02-01", expense: 90 },
    { date: "2026-02-02", expense: 90 },
    { date: "2027-01-01", expense: 20 },
    { date: "2027-02-01", expense: 0 },
  ];
  assert.deepEqual([...highestExpenseDates(entries, "year")], ["2026-02-01", "2026-02-02", "2027-01-01"]);
  assert.deepEqual([...highestExpenseDates(entries, "month")], ["2026-01-04", "2026-02-01", "2026-02-02", "2027-01-01"]);
});

test("combines entries for a date and ignores invalid or zero totals", () => {
  const entries = [
    { date: "2026-03-01T00:00:00.000Z", expense: 20 },
    { date: "2026-03-01", expense: 40 },
    { date: "2026-03-02", expense: 50 },
    { date: "2026-02-30", expense: 999 },
    { date: "2026-04-01", expense: 0 },
    { date: "2026-04-02", expense: NaN },
  ];
  assert.deepEqual([...highestExpenseDates(entries, "month")], ["2026-03-01"]);
  assert.equal(highestExpenseDates([], "year").size, 0);
});
