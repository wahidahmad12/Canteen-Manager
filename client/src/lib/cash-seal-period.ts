import { bananaRateForDate, type BananaRatePeriod } from "@shared/banana-rate";

type DatedSeal = { date?: string | null };

export function filterCashSealsByPeriod<T extends DatedSeal>(
  seals: T[], year: number, month?: number,
): T[] {
  return seals.filter(seal => {
    const date = seal.date?.slice(0, 10) ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
    return parsed.getUTCFullYear() === year && (month === undefined || parsed.getUTCMonth() + 1 === month);
  });
}

export function cashSealBananaSummary(
  seals: { date?: string | null; expenseBananaQty?: string | number | null }[],
  schedule: BananaRatePeriod[],
) {
  let quantity = 0;
  let amount = 0;
  const rates = new Set<number>();
  for (const seal of seals) {
    const qty = Number(seal.expenseBananaQty) || 0;
    if (!qty) continue;
    const rate = bananaRateForDate(seal.date, schedule);
    quantity += qty;
    amount += qty * rate;
    rates.add(rate);
  }
  return { quantity, amount, rate: rates.size === 1 ? [...rates][0] : null };
}
