export type CiplaStatementRow = {
  id: string;
  label: string;
  custom?: boolean;
  qty: Record<string, number>;
  rate: Record<string, number>;
};

export type CiplaSpecialLunchMonth = {
  month: number;
  qty: number;
  rate: number;
  amount: number;
};

export const CIPLA_STATEMENT_UPDATED_EVENT = "cipla-statement-updated";

type StorageReader = Pick<Storage, "getItem">;

function amountValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function getCiplaSpecialLunchYear(storage: StorageReader, year: number): CiplaSpecialLunchMonth[] {
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    let rows: unknown;
    try {
      const saved = storage.getItem(`cipla-statement-${year}-${month}`);
      rows = saved ? JSON.parse(saved) : [];
    } catch {
      rows = [];
    }

    let qty = 0;
    let amount = 0;
    if (Array.isArray(rows)) {
      for (const candidate of rows) {
        if (!candidate || typeof candidate !== "object") continue;
        const row = candidate as Partial<CiplaStatementRow>;
        const rowQty = amountValue(row.qty?.sp);
        qty += rowQty;
        amount += rowQty * amountValue(row.rate?.sp);
      }
    }
    return { month, qty, amount, rate: qty ? amount / qty : 0 };
  });
}
