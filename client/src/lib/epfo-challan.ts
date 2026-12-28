import type { EpfoArrearSource } from "./epfo-arrear-export";

export const CHALLAN_ACCOUNTS = ["01", "02", "10", "21", "22"] as const;
export type ChallanAccount = typeof CHALLAN_ACCOUNTS[number];
export type ChallanAmounts = Record<ChallanAccount, number>;
export type ChallanRow = { label: string; amounts: Partial<ChallanAmounts> };
export type ChallanEstimate = { rows: ChallanRow[]; grandTotal: number; delayDays: number; delayMonths: number };

export function calculateChallan(
  members: EpfoArrearSource[],
  dueDate: string,
  paymentDate: string,
  interestRate: number,
  damagesRate: number,
  overrides: Partial<Record<string, number>> = {},
): ChallanEstimate {
  const dateValue = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Enter valid due and payment dates.");
    const time = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error("Enter valid due and payment dates.");
    return time;
  };
  if (!members.length) throw new Error("No saved EPFO salary records found.");
  for (const member of members) {
    if ([member.epfWages, member.edliWages, member.epfContri, member.epsContri, member.epfEpsDiff].some(v => !Number.isSafeInteger(v) || v < 0)) {
      throw new Error("EPFO wages or contributions are invalid.");
    }
  }
  if (![interestRate, damagesRate].every(rate => Number.isFinite(rate) && rate >= 0 && rate <= 100)) throw new Error("Rates must be between 0 and 100.");
  if (Object.values(overrides).some(value => value === undefined || !Number.isSafeInteger(value) || value < 0)) throw new Error("Amounts must be non-negative whole rupees.");
  const delayDays = Math.max(0, (dateValue(paymentDate) - dateValue(dueDate)) / 86400000);
  const delayMonths = Math.ceil(delayDays / 30);
  const sum = (field: keyof EpfoArrearSource) => members.reduce((total, member) => total + Number(member[field]), 0);
  const amount = (key: string, value: number) => overrides[key] ?? value;
  const employee: Partial<ChallanAmounts> = { "01": amount("employee-01", sum("epfContri")) };
  const employer: Partial<ChallanAmounts> = {
    "01": amount("employer-01", sum("epfEpsDiff")),
    "10": amount("employer-10", sum("epsContri")),
    "21": amount("employer-21", Math.round(sum("edliWages") * 0.005)),
  };
  const admin: Partial<ChallanAmounts> = {
    "02": amount("admin-02", Math.round(sum("epfWages") * 0.005)),
    "22": amount("admin-22", 0),
  };
  const base = (account: ChallanAccount) => (employee[account] ?? 0) + (employer[account] ?? 0) + (admin[account] ?? 0);
  const interest: ChallanAmounts = { "01": 0, "02": 0, "10": 0, "21": 0, "22": 0 };
  const damages: ChallanAmounts = { ...interest };
  for (const account of CHALLAN_ACCOUNTS) {
    interest[account] = amount(`interest-${account}`, Math.round(base(account) * interestRate / 100 * delayDays / 365));
    damages[account] = amount(`damages-${account}`, Math.round(base(account) * damagesRate / 100 * delayMonths));
  }
  const rows = [
    { label: "Employee's Share Of Contribution", amounts: employee },
    { label: "Employer's Share Of Contribution", amounts: employer },
    { label: "Admin/ Insp. Charges", amounts: admin },
    { label: "7Q (estimated interest)", amounts: interest },
    { label: "14B (estimated damages)", amounts: damages },
  ];
  const grandTotal = rows.reduce((total, row) => total + Object.values(row.amounts).reduce((a, b) => a + b, 0), 0);
  if (!Number.isSafeInteger(grandTotal)) throw new Error("Total exceeds the supported amount.");
  return { rows, grandTotal, delayDays, delayMonths };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function challanPrintHtml(data: ChallanEstimate, client: string, period: string, due: string, payment: string, interestRate: number | null, damagesRate: number | null, subscribers: number, excludedCount: number): string {
  const rows = data.rows.map((row, i) => {
    const values = CHALLAN_ACCOUNTS.map(account => row.amounts[account] === undefined ? "NA" : String(row.amounts[account]));
    const total = Object.values(row.amounts).reduce((sum, value) => sum + value, 0);
    return `<tr><td>${i + 1}</td><td>${escapeHtml(row.label)}</td>${values.map(v => `<td class="number">${v}</td>`).join("")}<td class="number">${total}</td></tr>`;
  }).join("");
  return `<!doctype html><html><head><title>EPFO Challan Estimate</title><style>
    @page{size:A4 landscape;margin:12mm}body{font:12px Arial,sans-serif;color:#111}h1{text-align:center;font-size:18px}p{margin:8px 0}
    table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border:1px solid #999;padding:7px;text-align:left}.number{text-align:right}tfoot{font-weight:bold}.notice{font-weight:bold}
    </style></head><body><h1>EPFO CONTRIBUTION CHALLAN ESTIMATE</h1>
    <p>Client: ${escapeHtml(client)} &nbsp; | &nbsp; Wage month: ${escapeHtml(period)} &nbsp; | &nbsp; Active employees with UAN and saved salary: ${subscribers} &nbsp; | &nbsp; Active UAN employees without saved salary excluded: ${excludedCount}</p>
    <p>Due date: ${escapeHtml(due)} &nbsp; | &nbsp; Payment / planned payment date: ${escapeHtml(payment)} &nbsp; | &nbsp; Delay: ${data.delayDays} days (${data.delayMonths} estimated 30-day periods)</p>
    <table><thead><tr><th>SL.</th><th>PARTICULARS</th>${CHALLAN_ACCOUNTS.map(a => `<th class="number">A/C.${a} (Rs.)</th>`).join("")}<th class="number">TOTAL</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="7">Grand Total</td><td class="number">${data.grandTotal}</td></tr></tfoot></table>
    <p>7Q estimate: ${interestRate === null ? "rate not entered (no delay)" : `${interestRate}% per year, daily / 365`}. 14B estimate: ${damagesRate === null ? "rate not entered (no delay)" : `${damagesRate}% per 30-day period or part thereof`}. Individual amounts may have been manually overridden.</p>
    <p>Account 02 and 21 defaults are 0.5% of EPF and EDLI wages respectively, without minimum or prior-payment adjustment; amounts may be overridden.</p>
    <p>Uses full monthly wages, not arrear differences; inactive employees and employees without UAN are excluded.</p>
    <p class="notice">Estimate only; not an EPFO challan or payment confirmation. Charges for unpaid arrears may change with the payment date. Verify all amounts, dates, rates and adjustments against the EPFO portal.</p></body></html>`;
}
