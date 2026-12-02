export type ClientItemRateHistoryRow = {
  clientId: number;
  itemId: number;
  rate: number;
  effectiveFrom: string;
};

function toMonthStart(value: string | Date): string {
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-01`;
  }
  return value.length >= 10 ? `${value.slice(0, 7)}-01` : value;
}

/**
 * Resolves the latest historical rate at or before the supplied date.
 * The base rate is used when a client/item has no history yet.
 */
export function resolveRateForDate(
  clientId: number,
  itemId: number,
  date: string | Date,
  history: readonly ClientItemRateHistoryRow[],
  baseRate: number,
): number {
  const target = toMonthStart(date);
  const match = history
    .filter(row => row.clientId === clientId && row.itemId === itemId && row.effectiveFrom <= target)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return match ? Number(match.rate) : Number(baseRate);
}
