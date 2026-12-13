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
