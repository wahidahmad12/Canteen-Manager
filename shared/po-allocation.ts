export interface PurchaseOrderAllocationInput {
  id: number;
  poNumber: string;
  poDate: string;
  poAmount: string | number;
}

export interface PurchaseOrderAllocation<T extends PurchaseOrderAllocationInput> {
  po: T;
  previouslyUsed: number;
  allocated: number;
  balance: number;
}

export interface SalesInvoiceAllocationInput {
  id: number;
  billAmount: string | number;
  poId?: number | null;
  poIds?: string | null;
}

export function getSalesInvoicePoIds(invoice: Pick<SalesInvoiceAllocationInput, "poId" | "poIds">): number[] {
  const ids = (invoice.poIds || "")
    .split(",")
    .map(value => Number(value.trim()))
    .filter(id => Number.isInteger(id) && id > 0);
  if (ids.length > 0) return ids;
  return invoice.poId ? [invoice.poId] : [];
}

export function allocatePoAmount<T extends PurchaseOrderAllocationInput>(
  amount: number,
  purchaseOrders: T[],
  usedByPo: Map<number, number>,
): PurchaseOrderAllocation<T>[] {
  const sorted = [...purchaseOrders].sort((a, b) => {
    const timeA = new Date(a.poDate).getTime();
    const timeB = new Date(b.poDate).getTime();
    if (Number.isNaN(timeA) && Number.isNaN(timeB)) return 0;
    if (Number.isNaN(timeA)) return 1;
    if (Number.isNaN(timeB)) return -1;
    return timeA - timeB;
  });

  let remaining = Math.max(Math.round(amount * 100) / 100, 0);
  return sorted.map(po => {
    const previouslyUsed = Math.max(Math.round((usedByPo.get(po.id) || 0) * 100) / 100, 0);
    const available = Math.max(Math.round((Number(po.poAmount) - previouslyUsed) * 100) / 100, 0);
    const allocated = Math.round(Math.min(remaining, available) * 100) / 100;
    remaining = Math.round((remaining - allocated) * 100) / 100;
    return {
      po,
      previouslyUsed,
      allocated,
      balance: Math.round((available - allocated) * 100) / 100,
    };
  });
}

export function calculatePoAllocations<
  TInvoice extends SalesInvoiceAllocationInput,
  TPurchaseOrder extends PurchaseOrderAllocationInput,
>(
  invoices: TInvoice[],
  purchaseOrders: TPurchaseOrder[],
): {
  usedByPo: Map<number, number>;
  allocationsByInvoice: Map<number, PurchaseOrderAllocation<TPurchaseOrder>[]>;
} {
  const purchaseOrdersById = new Map(purchaseOrders.map(po => [po.id, po]));
  const usedByPo = new Map<number, number>();
  const allocationsByInvoice = new Map<number, PurchaseOrderAllocation<TPurchaseOrder>[]>();

  for (const invoice of [...invoices].sort((a, b) => a.id - b.id)) {
    const linkedPOs = getSalesInvoicePoIds(invoice)
      .map(id => purchaseOrdersById.get(id))
      .filter((po): po is TPurchaseOrder => po !== undefined);
    const allocations = allocatePoAmount(Number(invoice.billAmount) || 0, linkedPOs, usedByPo);
    allocationsByInvoice.set(invoice.id, allocations);
    for (const allocation of allocations) {
      usedByPo.set(
        allocation.po.id,
        Math.round(((usedByPo.get(allocation.po.id) || 0) + allocation.allocated) * 100) / 100,
      );
    }
  }

  return { usedByPo, allocationsByInvoice };
}
