import { useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import type { EpfoArrearSource } from "@/lib/epfo-arrear-export";
import { calculateChallan, challanPrintHtml, CHALLAN_ACCOUNTS } from "@/lib/epfo-challan";

type Props = { rows: EpfoArrearSource[]; excludedCount: number; client: string; period: string; onClose: () => void };
const rowKeys = ["employee", "employer", "admin", "interest", "damages"];

export function EpfoChallanDialog({ rows, excludedCount, client, period, onClose }: Props) {
  const { toast } = useToast();
  const [due, setDue] = useState("");
  const [payment, setPayment] = useState("");
  const [interestRate, setInterestRate] = useState("12");
  const [damagesRate, setDamagesRate] = useState("");
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});

  let estimate: ReturnType<typeof calculateChallan> | undefined;
  let error = "";
  const isLate = due !== "" && payment !== "" && payment > due;
  const parsedInterestRate = interestRate.trim() === "" ? null : Number(interestRate);
  const parsedDamagesRate = damagesRate.trim() === "" ? null : Number(damagesRate);
  if (!due || !payment || (isLate && (parsedInterestRate === null || parsedDamagesRate === null))) {
    error = "Enter the due and payment (or planned payment) dates. For late payments, also enter the applicable 7Q and 14B rates.";
  } else {
    const overrides: Record<string, number> = {};
    for (const [key, value] of Object.entries(amountInputs)) {
      if (value !== "") overrides[key] = Number(value);
    }
    try {
      estimate = calculateChallan(rows, due, payment, parsedInterestRate ?? 0, parsedDamagesRate ?? 0, overrides);
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      error = cause.message;
    }
  }

  const print = () => {
    if (!estimate) {
      toast({ title: "Cannot print estimate", description: error, variant: "destructive" });
      return;
    }
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast({ title: "Cannot open print preview", description: "Allow pop-ups and try again.", variant: "destructive" });
      return;
    }
    printWindow.document.open();
    printWindow.document.write(challanPrintHtml(estimate, client, period, due, payment, parsedInterestRate, parsedDamagesRate, rows.length, excludedCount));
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90vh] max-w-6xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>EPFO Challan Estimate · {client} · {period}</DialogTitle>
        <DialogDescription>Estimate only, not an EPFO challan or payment confirmation. Verify all amounts with the EPFO portal.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><Label htmlFor="challan-due">Due date</Label><Input id="challan-due" type="date" value={due} onChange={e => setDue(e.target.value)} /></div>
        <div><Label htmlFor="challan-payment">Payment / planned payment date</Label><Input id="challan-payment" type="date" value={payment} onChange={e => setPayment(e.target.value)} /></div>
        <div><Label htmlFor="challan-interest">7Q rate (% per year)</Label><Input id="challan-interest" type="number" min="0" max="100" step="any" value={interestRate} onChange={e => setInterestRate(e.target.value)} /></div>
        <div><Label htmlFor="challan-damages">14B rate (% per 30 days)</Label><Input id="challan-damages" type="number" min="0" max="100" step="any" value={damagesRate} onChange={e => setDamagesRate(e.target.value)} /></div>
      </div>
      <p className="text-xs text-muted-foreground">For unpaid arrears, enter the planned payment date; charges are estimates and can change. Zero delay produces zero 7Q and 14B unless manually changed; payment status alone does not determine charges. For late payments, enter applicable rates: 7Q uses days / 365; 14B uses 30-day periods or part thereof. EPFO calculations can differ. A/C 02 and 21 default to 0.5% of EPF and EDLI wages, without minimum or prior-payment adjustment. Clear an amount to restore its calculation.</p>
      <p className="text-xs text-muted-foreground">Uses full monthly wages, not arrear differences. Only active employees with UAN and saved salary are included: {rows.length} included; {excludedCount} active employees with UAN but without saved salary excluded. Grey values are calculated; type in a cell to override it.</p>
      {error && <p role="status" className="text-sm text-amber-800">{error}</p>}
      {estimate && <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead><tr className="border-b text-left"><th className="p-2">SL.</th><th className="p-2">PARTICULARS</th>{CHALLAN_ACCOUNTS.map(a => <th className="p-2 text-right" key={a}>A/C.{a} (Rs.)</th>)}<th className="p-2 text-right">TOTAL</th></tr></thead>
          <tbody>{estimate.rows.map((row, i) => <tr key={row.label} className="border-b">
            <td className="p-2">{i + 1}</td><td className="p-2">{row.label}</td>
            {CHALLAN_ACCOUNTS.map(account => {
              const value = row.amounts[account];
              const key = `${rowKeys[i]}-${account}`;
              return <td key={account} className="p-1 text-right">{value === undefined ? "NA" : <Input aria-label={`${row.label} A/C ${account}`} className="w-24 text-right" type="number" min="0" step="1" value={amountInputs[key] ?? ""} placeholder={String(value)} onChange={event => setAmountInputs(current => ({ ...current, [key]: event.target.value }))} />}</td>;
            })}
            <td className="p-2 text-right">{Object.values(row.amounts).reduce((a, b) => a + b, 0)}</td>
          </tr>)}</tbody>
          <tfoot><tr className="font-bold"><td colSpan={7} className="p-2">Grand Total</td><td className="p-2 text-right">{estimate.grandTotal}</td></tr></tfoot>
        </table>
      </div>}
      <div className="flex justify-end"><Button onClick={print} disabled={!estimate} className="gap-2"><Printer className="h-4 w-4" />Print estimate</Button></div>
    </DialogContent>
  </Dialog>;
}
