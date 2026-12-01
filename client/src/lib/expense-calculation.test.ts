import { strict as assert } from "node:assert";
import { test } from "node:test";
import { updateExpenseValues, type ExpenseField } from "./expense-calculation";

test("calculates each missing field while typing multiple digits", () => {
  for (const [first, second, result] of [
    ["rate", "amount", { qty: 5, rate: 20, amount: 100 }],
    ["amount", "rate", { qty: 5, rate: 20, amount: 100 }],
    ["qty", "rate", { qty: 5, rate: 20, amount: 100 }],
    ["rate", "qty", { qty: 5, rate: 20, amount: 100 }],
    ["qty", "amount", { qty: 5, rate: 20, amount: 100 }],
    ["amount", "qty", { qty: 5, rate: 20, amount: 100 }],
  ] as [ExpenseField, ExpenseField, { qty: number; rate: number; amount: number }][]) {
    let state: ReturnType<typeof updateExpenseValues> = { values: { qty: 0, rate: 0, amount: 0 } };
    const change = (field: ExpenseField, value: number) => {
      state = updateExpenseValues(state.values, field, value, state.derived);
    };
    change(first, result[first]);
    change(second, result[second] / 10);
    change(second, result[second]);
    assert.deepEqual(state.values, result, `${first} then ${second}`);
  }
});

test("updates a derived quantity without changing the entered rate", () => {
  const first = updateExpenseValues({ qty: 0, rate: 20, amount: 0 }, "amount", 10);
  const next = updateExpenseValues(first.values, "amount", 100, first.derived);
  assert.deepEqual(next.values, { qty: 5, rate: 20, amount: 100 });
});

test("does not divide by zero", () => {
  const result = updateExpenseValues({ qty: 0, rate: 0, amount: 0 }, "amount", 100);
  assert.deepEqual(result.values, { qty: 0, rate: 0, amount: 100 });
});
