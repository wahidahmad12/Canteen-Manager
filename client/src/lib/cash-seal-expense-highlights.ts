type DailyExpense = { date: string; expense: number };

export function highestExpenseDates(entries: DailyExpense[], period: "year" | "month"): Set<string> {
  const dailyTotals = new Map<string, number>();
  for (const { date, expense } of entries) {
    const day = date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(expense)) continue;
    const parsed = new Date(`${day}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) continue;
    dailyTotals.set(day, (dailyTotals.get(day) ?? 0) + expense);
  }

  const maxima = new Map<string, number>();
  for (const [day, total] of dailyTotals) {
    const cents = Math.round(total * 100);
    if (cents <= 0) continue;
    const key = day.slice(0, period === "year" ? 4 : 7);
    maxima.set(key, Math.max(maxima.get(key) ?? 0, cents));
  }
  const result = new Set<string>();
  for (const [day, total] of dailyTotals) {
    const cents = Math.round(total * 100);
    if (cents > 0 && cents === maxima.get(day.slice(0, period === "year" ? 4 : 7))) {
      result.add(day);
    }
  }
  return result;
}
