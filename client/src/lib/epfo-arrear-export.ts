export type EpfoArrearSource = {
  uan: string;
  memberName: string;
  epfWages: number;
  epsWages: number;
  edliWages: number;
  epfContri: number;
  epsContri: number;
  epfEpsDiff: number;
};

export function buildEpfoArrearText(rows: EpfoArrearSource[]): string {
  return rows.map((row, index) => {
    const uan = row.uan.trim();
    const name = row.memberName.trim();
    const amounts = [
      row.epfWages, row.epsWages, row.edliWages,
      row.epfContri, row.epsContri, row.epfEpsDiff,
    ];
    if (!/^\d{12}$/.test(uan) || !name || /#~#|[\r\n]/.test(name)) {
      throw new Error(`Row ${index + 1} has an invalid UAN or member name.`);
    }
    if (amounts.some(amount => !Number.isSafeInteger(amount) || amount < 0)) {
      throw new Error(`Row ${index + 1} has an invalid wage or contribution.`);
    }
    return [uan, name, ...amounts].join("#~#");
  }).join("\n");
}
