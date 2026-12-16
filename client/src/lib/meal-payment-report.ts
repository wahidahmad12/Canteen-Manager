export type PaymentMethod = "cash" | "online";

export type PaymentTransaction = {
  paymentMethod: PaymentMethod | null;
  amount: number;
};

export type PaymentTotals = { cash: number; online: number; unknown: number };

export function calculatePaymentTotals(
  records: Array<{ net: number; payments: PaymentTransaction[] }>,
): PaymentTotals {
  const totals = { cash: 0, online: 0, unknown: 0 };
  for (const record of records) {
    let known = 0;
    for (const payment of record.payments) {
      if (payment.paymentMethod === "cash" || payment.paymentMethod === "online") {
        totals[payment.paymentMethod] += payment.amount;
        known += payment.amount;
      }
    }
    totals.unknown += record.net - known;
  }
  return {
    cash: Math.round(totals.cash * 100) / 100,
    online: Math.round(totals.online * 100) / 100,
    unknown: Math.round(totals.unknown * 100) / 100,
  };
}
