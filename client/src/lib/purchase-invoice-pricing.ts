export type LastPurchasePrice = {
  itemName: string;
  unitPrice: number;
  gstRate: number;
  uom?: string;
};

export function findLastPurchasePrice(
  prices: readonly LastPurchasePrice[] | null | undefined,
  itemName: string,
): LastPurchasePrice | undefined {
  const normalizedName = itemName.trim().toLocaleLowerCase();
  if (!normalizedName) return undefined;
  return prices?.find((price) => price.itemName.trim().toLocaleLowerCase() === normalizedName);
}
