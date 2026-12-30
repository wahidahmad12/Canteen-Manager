import { strict as assert } from "node:assert";
import { test } from "node:test";
import { calculateChallan, challanPrintHtml } from "./epfo-challan";

const member = { uan: "100257274743", memberName: "Employee", epfWages: 72200, epsWages: 72200, edliWages: 72200, epfContri: 8663, epsContri: 6016, epfEpsDiff: 2647 };

test("reproduces unpaid arrear example using 12% annual 7Q and 0.25% monthly 14B", () => {
  const result = calculateChallan([member], "2026-12-15", "2026-12-28", 12, 0.25);
  assert.deepEqual(result.rows.slice(0, 3).map(row => row.amounts), [
    { "01": 8663 }, { "01": 2647, "10": 6016, "21": 361 }, { "02": 361, "22": 0 },
  ]);
  assert.deepEqual(result.rows[3].amounts, { "01": 48, "02": 2, "10": 26, "21": 2, "22": 0 });
  assert.deepEqual(result.rows[4].amounts, { "01": 28, "02": 1, "10": 15, "21": 1, "22": 0 });
  assert.equal(result.grandTotal, 18171);
  assert.deepEqual([result.delayDays, result.delayMonths], [13, 1]);
});

test("calculates account-specific estimates and updates them when contributions are overridden", () => {
  const result = calculateChallan([member], "2026-01-15", "2026-02-15", 12, 1, { "employer-21": 100 });
  assert.equal(result.delayDays, 31);
  assert.equal(result.delayMonths, 2);
  assert.equal(result.rows[3].amounts["01"], Math.round((8663 + 2647) * 0.12 * 31 / 365));
  assert.equal(result.rows[4].amounts["21"], 2);
  assert.equal(calculateChallan([member], "2026-12-15", "2026-12-28", 12, 0.25, { "interest-01": 50 }).grandTotal, 18173);
  assert.equal(calculateChallan([member], "2026-02-15", "2026-02-14", 12, 1).rows[3].amounts["01"], 0);
});

test("aggregates EPFO estimate rows from multiple clients into an All Clients printout", () => {
  const rows = [
    { ...member, clientName: "Client A" },
    { ...member, clientName: "Client B", epfContri: 1000, epsContri: 700, epfEpsDiff: 300 },
  ];
  const estimate = calculateChallan(rows, "2026-12-15", "2026-12-15", 12, 0);
  assert.equal(estimate.rows[0].amounts["01"], member.epfContri + 1000);
  assert.equal(estimate.rows[1].amounts["10"], member.epsContri + 700);
  const html = challanPrintHtml(estimate, "All Clients", "December 2026", "2026-12-15", "2026-12-15", null, null, rows.length, 0);
  assert.match(html, /Client: All Clients/);
  assert.match(html, /Active employees with UAN and saved salary: 2/);
});

test("reproduces the three on-time sample totals from synthetic aggregate wage inputs", () => {
  const examples = [
    { epf: 38383, eps: 18732, diff: 19651, epfWages: 319800, edliWages: 224800, due: "2026-12-15", paid: "2026-12-15", admin: 1599, edli: 1124, total: 79489 },
    { epf: 41270, eps: 21734, diff: 19536, epfWages: 344000, edliWages: 261000, due: "2026-11-15", paid: "2026-11-14", admin: 1720, edli: 1305, total: 85565 },
    { epf: 41426, eps: 19677, diff: 21749, epfWages: 345200, edliWages: 236200, due: "2026-09-15", paid: "2026-09-15", admin: 1726, edli: 1181, total: 85759 },
  ];
  for (const e of examples) {
    const source = { ...member, epfWages: e.epfWages, edliWages: e.edliWages, epfContri: e.epf, epsContri: e.eps, epfEpsDiff: e.diff };
    const result = calculateChallan([source], e.due, e.paid, 12, 0);
    assert.equal(result.rows[0].amounts["01"], e.epf);
    assert.equal(result.rows[1].amounts["01"], e.diff);
    assert.equal(result.rows[1].amounts["10"], e.eps);
    assert.equal(result.rows[1].amounts["21"], e.edli);
    assert.equal(result.rows[2].amounts["02"], e.admin);
    assert.ok(Object.values(result.rows[3].amounts).every(value => value === 0));
    assert.ok(Object.values(result.rows[4].amounts).every(value => value === 0));
    assert.equal(result.grandTotal, e.total);
  }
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
  assert.match(challanPrintHtml(result, "Client", "January 2026", "2026-01-15", "2026-01-15", null, null, 1, 0), /rate not entered \(no delay\)/);
});
