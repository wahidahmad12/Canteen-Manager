export const TP_LUNCH_RATE_DEFAULTS = {
  TP_VEG: 35,
  TP_EGG: 45,
  TP_FISH: 55,
  TP_CHICKEN: 65,
  TP_OUTSIDE: 80,
} as const;

export const TP_LUNCH_RATE_CODES = Object.keys(TP_LUNCH_RATE_DEFAULTS) as (keyof typeof TP_LUNCH_RATE_DEFAULTS)[];
export type TpLunchRateCode = keyof typeof TP_LUNCH_RATE_DEFAULTS;
export type TpLunchRates = Record<TpLunchRateCode, number>;
export type TpLunchRatePeriod = {
  effectiveFrom: string;
  rates: TpLunchRates;
};

export const TP_LUNCH_RATE_START = "2027-01-01";
export const TP_LUNCH_RATES_FROM_2027: TpLunchRates = {
  TP_VEG: 40,
  TP_EGG: 50,
  TP_FISH: 60,
  TP_CHICKEN: 70,
  TP_OUTSIDE: 80,
};

export function isTpLunchRateCode(code: string): code is TpLunchRateCode {
  return TP_LUNCH_RATE_CODES.includes(code as TpLunchRateCode);
}

export function resolveTpLunchRates(
  date: string | null | undefined,
  schedule: readonly TpLunchRatePeriod[] | null | undefined,
): TpLunchRates {
  const rates: TpLunchRates = { ...TP_LUNCH_RATE_DEFAULTS };
  if (!date) return rates;
  const sorted = [...(schedule ?? [])]
    .filter((period) => /^\d{4}-\d{2}-\d{2}$/.test(period.effectiveFrom))
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  for (const period of sorted) {
    if (period.effectiveFrom > date) break;
    for (const code of TP_LUNCH_RATE_CODES) {
      const rate = Number(period.rates[code]);
      if (Number.isFinite(rate) && rate >= 0) rates[code] = rate;
    }
  }
  return rates;
}
