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

export const EPFO_ARREAR_MAX_FILE_BYTES = 8_000_000;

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

export function splitEpfoArrearText(text: string): string[] {
  const encoder = new TextEncoder();
  const files: string[] = [];
  let lines: string[] = [];
  let size = 0;

  for (const line of text.split("\n")) {
    const lineBytes = encoder.encode(line).byteLength;
    if (lineBytes > EPFO_ARREAR_MAX_FILE_BYTES) {
      throw new Error("An arrear record exceeds the 8 MB file size limit.");
    }
    if (lines.length > 0 && size + 1 + lineBytes > EPFO_ARREAR_MAX_FILE_BYTES) {
      files.push(lines.join("\n"));
      lines = [];
      size = 0;
    }
    size += (lines.length > 0 ? 1 : 0) + lineBytes;
    lines.push(line);
  }
  if (lines.length > 0) files.push(lines.join("\n"));
  return files;
}

export function buildEpfoArrearFilename(client: string, month: number, year: number, part: number, total: number): string {
  const prefix = "ArrearECR";
  const suffix = `${String(month).padStart(2, "0")}${year}${total > 1 ? `Part${part}` : ""}`;
  const safeClient = client.replace(/[^a-zA-Z0-9]/g, "") || "Client";
  const available = 32 - ".txt".length - prefix.length - suffix.length;
  return `${prefix}${safeClient.slice(0, Math.max(0, available))}${suffix}.txt`;
}
