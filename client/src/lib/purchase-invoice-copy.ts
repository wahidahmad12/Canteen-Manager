import type { PurchaseInvoiceItem } from "@shared/schema";

type SourceItem = Pick<PurchaseInvoiceItem,
  "itemName" | "uom" | "qty" | "unitPrice" | "totalPrice" | "gstRate" | "gstAmount" | "netAmount" | "mfgDate" | "expiryDate"
>;

export function copyPurchaseInvoiceItems(items: SourceItem[]) {
  return items.map(item => ({
    itemName: item.itemName,
    uom: item.uom,
    qty: Number(item.qty),
    unitPrice: Number(item.unitPrice),
    totalPrice: Number(item.totalPrice),
    gstRate: Number(item.gstRate),
    gstAmount: Number(item.gstAmount),
    netAmount: Number(item.netAmount),
    mfgDate: item.mfgDate || "",
    expiryDate: item.expiryDate || "",
  }));
}
