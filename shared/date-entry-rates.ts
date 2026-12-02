export const UBL_RATE_ITEMS = [
  { field: "tea", name: "Tea (All)", rate: 7 },
  { field: "biscuit", name: "Biscuit", rate: 0.5 },
  { field: "breakfast", name: "Breakfast", rate: 20 },
  { field: "contractorBreakfast", name: "Cont. Brkft", rate: 25 },
  { field: "lunch", name: "Lunch", rate: 50 },
  { field: "mutton", name: "Mutton", rate: 149 },
  { field: "tiffin", name: "Tiffin", rate: 25 },
  { field: "boiledEgg", name: "Boiled Egg", rate: 7 },
  { field: "dinner", name: "Dinner", rate: 48 },
] as const;

export const DATE_ENTRY_RATE_FIELDS = {
  ubl: UBL_RATE_ITEMS.map(item => ({ field: item.field, name: item.name, rate: item.rate })),
  unichem: [
    { field: "breakfast", name: "Breakfast", rate: 15 },
    { field: "evening", name: "Evening Snacks", rate: 15 },
    { field: "night", name: "Night Snacks", rate: 15 },
    { field: "sunday", name: "Sunday Extra", rate: 10 },
    { field: "lunch", name: "Lunch", rate: 58 },
    { field: "dinner", name: "Dinner", rate: 58 },
  ],
  cipla: [
    { field: "breakfast", name: "Breakfast", rate: 23 },
    { field: "lunch", name: "Lunch", rate: 58 },
    { field: "dinner", name: "Dinner", rate: 58 },
  ],
  hul: [
    { field: "breakfast", name: "Breakfast", rate: 35 },
    { field: "lunch", name: "Lunch", rate: 50 },
    { field: "eveningSnacks", name: "Evening Snacks", rate: 30 },
    { field: "nightSnacks", name: "Night Snacks", rate: 17 },
    { field: "guestBreakfast", name: "Guest Breakfast", rate: 40 },
    { field: "guestLunch", name: "Guest Lunch", rate: 70 },
    { field: "guestEveningSnacks", name: "Guest Evening Snacks", rate: 40 },
    { field: "guestNightSnacks", name: "Guest Night Snacks", rate: 27 },
    { field: "snacks", name: "Exec Snacks Per Day", rate: 25 },
    { field: "biscuit", name: "Exec Biscuit", rate: 10 },
    { field: "chips", name: "Exec Chips", rate: 10 },
    { field: "coldDrinkWater", name: "Exec Cold Drink & Water", rate: 10 },
    { field: "shiftOfficerBreakfast", name: "Shift Officer Breakfast", rate: 40 },
    { field: "snackSupplyChips", name: "Snack Supply Chips", rate: 5 },
    { field: "snackSupplyBiscuit", name: "Snack Supply Biscuit", rate: 5 },
  ],
  pec: [
    { field: "lunch", name: "Lunch per Plate", rate: 70 },
    { field: "dinner", name: "Dinner per Plate", rate: 70 },
  ],
} as const;

export const DATE_ENTRY_RATE_DEFAULTS = {
  ubl: Object.fromEntries(DATE_ENTRY_RATE_FIELDS.ubl.map(item => [item.field, item.rate])),
  unichem: Object.fromEntries(DATE_ENTRY_RATE_FIELDS.unichem.map(item => [item.field, item.rate])),
  cipla: Object.fromEntries(DATE_ENTRY_RATE_FIELDS.cipla.map(item => [item.field, item.rate])),
  hul: Object.fromEntries(DATE_ENTRY_RATE_FIELDS.hul.map(item => [item.field, item.rate])),
  pec: Object.fromEntries(DATE_ENTRY_RATE_FIELDS.pec.map(item => [item.field, item.rate])),
};

export type RateClient = keyof typeof DATE_ENTRY_RATE_DEFAULTS;
export type RateChange = { client: string; item: string; rate: unknown; month: number; year: number };

export function resolveRateMap(defaultRates: Record<string, number>, client: string, changes: readonly RateChange[], month: number, year: number): Record<string, number> {
  const rates: Record<string, number> = { ...defaultRates };
  for (const change of [...changes].sort((a, b) => a.year - b.year || a.month - b.month)) {
    if (change.client === client && Object.prototype.hasOwnProperty.call(rates, change.item) &&
        change.year * 12 + change.month <= year * 12 + month) {
      rates[change.item] = Number(change.rate);
    }
  }
  return rates;
}

export function resolveDateEntryRates(client: RateClient, changes: readonly RateChange[], month: number, year: number): Record<string, number> {
  return resolveRateMap(DATE_ENTRY_RATE_DEFAULTS[client], client, changes, month, year);
}
