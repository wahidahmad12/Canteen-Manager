export const PEC_RATE_DEFAULTS = {
  redLabel: 620, tataTea: 310, coffee: 5.5, sugar: 48, ginger: 180,
  biscuit: 5, teaCup: 0.8, greenElaychi: 3.6, greenTea: 120, blackSalt: 115, milk: 28,
};

export type PecRateKey = keyof typeof PEC_RATE_DEFAULTS;
export const PEC_RATE_KEYS = Object.keys(PEC_RATE_DEFAULTS) as PecRateKey[];

export function resolvePecRates(
  baseline: Partial<Record<PecRateKey, unknown>> | null,
  changes: { item: string; rate: unknown; month: number; year: number }[],
  month: number,
  year: number,
): Record<PecRateKey, number> {
  const rates = { ...PEC_RATE_DEFAULTS };
  for (const key of PEC_RATE_KEYS) {
    if (baseline?.[key] != null) rates[key] = Number(baseline[key]);
  }
  for (const change of [...changes].sort((a, b) => a.year - b.year || a.month - b.month)) {
    if (change.year * 12 + change.month > year * 12 + month) continue;
    if (PEC_RATE_KEYS.includes(change.item as PecRateKey)) rates[change.item as PecRateKey] = Number(change.rate);
  }
  return rates;
}
