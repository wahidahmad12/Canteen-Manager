import { strict as assert } from "node:assert";
import { test } from "node:test";
import { calculateChallan, challanPrintHtml } from "./epfo-challan";

const member = { uan: "100257274743", memberName: "Employee", epfWages: 72192, epsWages: 72221, edliWages: 72200, epfContri: 8663, epsContri: 6016, epfEpsDiff: 2647 };

test("builds account rows and the reference grand total using portal amount overrides", () => {
  const result = calculateChallan([member], "2026-12-15", "2026-12-28", 12, 1, {
    "interest-01": 48, "interest-02": 2, "interest-10": 26, "interest-21": 2, "interest-22": 0,
    "damages-01": 28, "damages-02": 1, "damages-10": 15, "damages-21": 1, "damages-22": 0,
  });
  assert.deepEqual(result.rows.slice(0, 3).map(row => row.amounts), [
    { "01": 8663 }, { "01": 2647, "10": 6016, "21": 361 }, { "02": 361, "22": 0 },
  ]);
  assert.equal(result.grandTotal, 18171);
  assert.deepEqual([result.delayDays, result.delayMonths], [13, 1]);
});

test("calculates account-specific estimates and updates them when contributions are overridden", () => {
  const result = calculateChallan([member], "2026-01-15", "2026-02-15", 12, 1, { "employer-21": 100 });
  assert.equal(result.delayDays, 31);
  assert.equal(result.delayMonths, 2);
  assert.equal(result.rows[3].amounts["01"], Math.round((8663 + 2647) * 0.12 * 31 / 365));
  assert.equal(result.rows[4].amounts["21"], 2);
  assert.equal(calculateChallan([member], "2026-02-15", "2026-02-14", 12, 1).rows[3].amounts["01"], 0);
});

test("rejects invalid input and escapes establishment text in the printable estimate", () => {
  assert.throws(() => calculateChallan([], "2026-01-15", "2026-01-16", 12, 1), /No saved/);
  assert.throws(() => calculateChallan([member], "2026-02-30", "2026-03-01", 12, 1), /valid/);
  assert.throws(() => calculateChallan([member], "2026-01-15", "2026-01-16", -1, 1), /Rates/);
  assert.throws(() => calculateChallan([member], "2026-01-15", "2026-01-16", 12, 1, { "interest-01": -1 }), /Amounts/);
  const result = calculateChallan([member], "2026-01-15", "2026-01-16", 12, 1);
  const html = challanPrintHtml(result, "<Client>", "January 2026", "2026-01-15", "2026-01-16", 12, 1, 1, 2);
  assert.match(html, /&lt;Client&gt;/);
  assert.match(html, /not an EPFO challan or payment confirmation/);
  assert.match(html, /A\/C\.22/);
});
