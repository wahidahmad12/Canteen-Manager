export interface PurchaseInvoiceSummary {
  id: number;
  serialNumber: number | null;
  djInvoiceNo: string | null;
  vendorInvoiceNo: string;
  clientName: string;
  vendorName: string;
  date: string;
}

export function searchPurchaseInvoices(invoices: PurchaseInvoiceSummary[], query: string) {
  const search = query.trim().toLowerCase();
  return invoices.filter(invoice =>
    [invoice.djInvoiceNo, invoice.serialNumber, invoice.vendorInvoiceNo, invoice.clientName, invoice.vendorName, invoice.date]
      .some(value => String(value ?? "").toLowerCase().includes(search)),
  );
}

export function lastPurchaseInvoiceId(invoices: PurchaseInvoiceSummary[], savedId: number | null) {
  if (savedId && invoices.some(invoice => invoice.id === savedId)) return savedId;
  return invoices.reduce<number | null>((latest, invoice) => latest === null || invoice.id > latest ? invoice.id : latest, null);
}
