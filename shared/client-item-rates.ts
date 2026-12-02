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

export type BillingCycleStartDay = 1 | 21;

export function billingCycleMonth(date: string, startDay: BillingCycleStartDay): string {
  if (!validDate(date) || (startDay !== 1 && startDay !== 21)) {
    throw new Error("Invalid date or billing cycle");
  }
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  if (year < 1) throw new Error("Invalid date");
  if (startDay === 1 || day >= 21) return `${date.slice(0, 7)}-01`;
  if (month === 1) {
    if (year === 1) throw new Error("Billing cycle date is out of range");
    return `${String(year - 1).padStart(4, "0")}-12-01`;
  }
  return `${String(year).padStart(4, "0")}-${String(month - 1).padStart(2, "0")}-01`;
}

export function getRateForDate(
  clientId: number,
  itemId: number,
  date: string,
  startDay: BillingCycleStartDay,
  history: readonly ClientItemRatePeriod[],
  baseRate: number | string,
): number {
  if (!Number.isSafeInteger(clientId) || clientId <= 0 ||
      !Number.isSafeInteger(itemId) || itemId <= 0) {
    throw new Error("Invalid client, item or date");
  }
  const cycleMonth = billingCycleMonth(date, startDay);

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
    if (period.effectiveFrom <= cycleMonth && period.effectiveFrom > latestDate) {
      latestDate = period.effectiveFrom;
      result = rate;
    }
  }
  return result;
}
