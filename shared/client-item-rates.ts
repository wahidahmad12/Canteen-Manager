export interface ClientItemRatePeriod {
  clientId: number;
  itemId: number;
  effectiveFrom: string;
  rate: number | string;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function checkedRate(rate: number | string): number {
  if (typeof rate === "string" && !rate.trim()) throw new Error("Invalid rate");
  const value = Number(rate);
  if (!Number.isFinite(value) || value < 0) throw new Error("Invalid rate");
  return value;
}

export function getRateForDate(
  clientId: number,
  itemId: number,
  date: string,
  history: readonly ClientItemRatePeriod[],
  baseRate: number | string,
): number {
  if (!Number.isSafeInteger(clientId) || clientId <= 0 ||
      !Number.isSafeInteger(itemId) || itemId <= 0 || !validDate(date)) {
    throw new Error("Invalid client, item or date");
  }

  let latestDate = "";
  let result = checkedRate(baseRate);
  const seen = new Set<string>();
  for (const period of history) {
    if (period.clientId !== clientId || period.itemId !== itemId) continue;
    if (!validDate(period.effectiveFrom) || !period.effectiveFrom.endsWith("-01")) {
      throw new Error("Invalid effective month");
    }
    if (seen.has(period.effectiveFrom)) throw new Error("Duplicate effective month");
    seen.add(period.effectiveFrom);
    const rate = checkedRate(period.rate);
    if (period.effectiveFrom <= date && period.effectiveFrom > latestDate) {
      latestDate = period.effectiveFrom;
      result = rate;
    }
  }
  return result;
}
