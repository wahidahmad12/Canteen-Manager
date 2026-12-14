export type RequisitionAmountRow = {
  id?: number;
  slNo: number;
  dateOfSupply: string;
  particulars: string;
  qty: number;
  ratePerPlate: number;
  total: number;
  _dirty?: boolean;
};

export function emptyRequisitionRow(slNo: number): RequisitionAmountRow {
  return { slNo, dateOfSupply: "", particulars: "", qty: 0, ratePerPlate: 0, total: 0, _dirty: false };
}

export function appendRequisitionRow(rows: RequisitionAmountRow[]): RequisitionAmountRow[] {
  return [...rows, { ...emptyRequisitionRow(rows.length + 1), _dirty: true }];
}

export function removeRequisitionRow(rows: RequisitionAmountRow[], index: number): RequisitionAmountRow[] {
  return rows.filter((_, rowIndex) => rowIndex !== index).map((row, rowIndex) => ({
    ...row,
    slNo: rowIndex + 1,
    _dirty: row._dirty || (Boolean(row.id) && row.slNo !== rowIndex + 1),
  }));
}

export function confirmSavedRequisitionRows(rows: RequisitionAmountRow[], savedIds: number[]): void {
  const ids = new Set(rows.map(row => row.id));
  if (savedIds.some(id => !ids.has(id))) {
    throw new Error("Saved rows could not be found when reloading. Please retry before leaving this page.");
  }
}

export async function saveRequisitionRows(
  rows: RequisitionAmountRow[],
  clientId: number,
  month: number,
  year: number,
  onCreated: (index: number, id: number) => void,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (!row._dirty) continue;
    const url = `/api/client-forms/${clientId}/requisition-amounts`;
    const res = await fetcher(row.id ? `${url}/${row.id}` : url, {
      method: row.id ? "PUT" : "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        month, year, slNo: index + 1, dateOfSupply: row.dateOfSupply,
        particulars: row.particulars, qty: row.qty, ratePerPlate: row.ratePerPlate,
      }),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.message || `Could not save row ${index + 1}`);
    }
    const result = await res.json();
    if (row.id) {
      if (result?.ok !== true) throw new Error(`Could not confirm save of row ${index + 1}`);
    } else {
      if (!Number.isInteger(result?.id) || result.id <= 0) throw new Error(`Could not confirm save of row ${index + 1}`);
      onCreated(index, result.id);
    }
  }
}
