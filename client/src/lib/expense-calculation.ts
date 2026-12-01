export type ExpenseField = "qty" | "rate" | "amount";
type Values = Record<ExpenseField, number>;

export function updateExpenseValues(
  current: Values,
  field: ExpenseField,
  value: number,
  derived?: ExpenseField,
): { values: Values; derived?: ExpenseField } {
  const values = { ...current, [field]: value };
  let target: ExpenseField;

  if (field === "amount") {
    target = values.rate > 0 && (values.qty === 0 || derived === "qty") ? "qty" : "rate";
  } else if (field === "rate") {
    target = values.amount > 0 && (values.qty === 0 || derived === "qty") ? "qty" : "amount";
  } else {
    target = derived === "rate" || (values.rate === 0 && values.amount > 0) ? "rate" : "amount";
  }

  if (target === "amount") {
    values.amount = values.qty * values.rate;
  } else if (target === "qty" && values.rate > 0) {
    values.qty = values.amount / values.rate;
  } else if (target === "rate" && values.qty > 0) {
    values.rate = values.amount / values.qty;
  } else {
    return { values, derived };
  }

  return { values, derived: target };
}
