import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useDateEntryPrint, openDateEntryPrintWindow, writeDateEntryPrint } from "@/components/date-entry-print";
import { FileDown, Loader2, Printer, Save } from "lucide-react";

type ManpowerAmount = {
  month: number;
  year: number;
  amount: string | number;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const fmtAmount = (amount: number) => amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function getBillingPeriod(month: number, year: number) {
  const endMonth = month === 12 ? 1 : month + 1;
  const endYear = month === 12 ? year + 1 : year;
  return `21 ${MONTHS[month - 1]} ${year} – 20 ${MONTHS[endMonth - 1]} ${endYear}`;
}

export function UblFormat4Tab({ month, year }: { month: number; year: number }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const choosePrint = useDateEntryPrint();
  const [amount, setAmount] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const queryKey = ["/api/ubl-manpower-amount", month, year];
  const { data, isLoading, isError } = useQuery<ManpowerAmount>({
    queryKey,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await fetch(`/api/ubl-manpower-amount?month=${month}&year=${year}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load UBL manpower amount");
      return response.json();
    },
  });

  useEffect(() => {
    setAmount(data ? (Number(data.amount) ? String(Number(data.amount)) : "") : "");
    setDirty(false);
  }, [data]);

  const numericAmount = amount.trim() === "" ? 0 : Number(amount);
  const save = async () => {
    if (!dirty || saving) return;
    if (!Number.isFinite(numericAmount) || numericAmount < 0 ||
        Math.abs(numericAmount - Math.round(numericAmount * 100) / 100) > 1e-8) {
      toast({ title: "Invalid manpower amount", description: "Enter a non-negative monthly amount with up to 2 decimals.", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/ubl-manpower-amount", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, year, amount: numericAmount }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message || "Could not save monthly manpower amount");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: ["/api/ubl-date-entries/yearly-summary"] }),
      ]);
      setDirty(false);
      toast({ title: "Monthly manpower amount saved" });
    } catch (error) {
      toast({ title: "Save failed", description: error instanceof Error ? error.message : "Could not save monthly manpower amount", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const exportExcel = async () => {
    try {
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Format 4 - Manpower");
      sheet.addRow([`UBL — Format 4: Manpower — ${MONTHS[month - 1]} ${year}`]).font = { bold: true, size: 14 };
      sheet.addRow(["Billing Period", "Monthly Manpower Amount (₹)"]).font = { bold: true };
      sheet.addRow([getBillingPeriod(month, year), numericAmount || ""]);
      sheet.addRow(["Grand Total", numericAmount]);
      sheet.columns = [{ width: 42 }, { width: 30 }];
      const buffer = await workbook.xlsx.writeBuffer();
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      anchor.download = `UBL_Format4_Manpower_${MONTHS[month - 1]}_${year}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(anchor.href);
    } catch (error) {
      toast({ title: "Export failed", description: error instanceof Error ? error.message : "Could not export manpower amount", variant: "destructive" });
    }
  };

  const print = (mode: "blank" | "stamp" | "dsc") => {
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>UBL Format 4 - Manpower</title><style>
      body{font-family:Arial,sans-serif;margin:12mm;font-size:11pt}h3{text-align:center}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #333;padding:7px;text-align:center}
      th{background:#1a3a5a;color:#fff}@media print{@page{size:A4 portrait;margin:10mm;}}
    </style></head><body><h3>UBL — Format 4: Manpower — ${MONTHS[month - 1]} ${year}</h3>
      <table><thead><tr><th>Billing Period</th><th>Monthly Manpower Amount (₹)</th></tr></thead>
      <tbody><tr><td>${getBillingPeriod(month, year)}</td><td style="text-align:right;">${numericAmount ? `₹${fmtAmount(numericAmount)}` : ""}</td></tr>
      <tr><th style="text-align:right;">Grand Total</th><th style="text-align:right;">₹${fmtAmount(numericAmount)}</th></tr></tbody></table>
    </body></html>`, mode);
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={save} disabled={!dirty || saving || isLoading || isError} className="bg-green-600 text-white">
          {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}Save Amount
        </Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(print)} disabled={isLoading || isError}><Printer className="mr-1.5 h-4 w-4" />Print</Button>
        <Button size="sm" variant="outline" onClick={exportExcel} disabled={isLoading || isError}><FileDown className="mr-1.5 h-4 w-4" />Export Excel</Button>
        <span className="ml-auto text-sm font-semibold">Monthly Manpower: ₹{fmtAmount(numericAmount)}</span>
      </div>
      {isError && <p role="alert" className="py-4 text-center text-sm text-red-600">Could not load UBL manpower amount.</p>}
      {isLoading ? <div className="py-8 text-center"><Loader2 className="inline h-5 w-5 animate-spin" /></div> : !isError && (
        <div className="mx-auto max-w-2xl overflow-hidden rounded border">
          <div className="py-2 text-center text-sm font-bold text-white" style={{ background: "#4f46e5" }}>
            UBL — Format 4: Manpower — {MONTHS[month - 1]} {year}
          </div>
          <div className="space-y-4 p-5">
            <div className="text-center text-sm font-medium">{getBillingPeriod(month, year)}</div>
            <label className="block text-sm font-medium" htmlFor="ubl-monthly-manpower-amount">Monthly Manpower Amount (₹)</label>
            <input id="ubl-monthly-manpower-amount" type="number" min="0" step="0.01" disabled={saving} value={amount} onChange={event => {
              setAmount(event.target.value);
              setDirty(true);
            }} className="w-full rounded border px-3 py-2 text-right text-lg" aria-label="Monthly manpower amount" />
          </div>
        </div>
      )}
    </div>
  );
}
