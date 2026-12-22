import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useDateEntryPrint, openDateEntryPrintWindow, writeDateEntryPrint } from "@/components/date-entry-print";
import { FileDown, Loader2, Printer, Save } from "lucide-react";

type ManpowerEntry = {
  id: number;
  entryDate: string;
  manpowerAmount: string | number;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (value: number) => String(value).padStart(2, "0");
const toIso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const fmtDate = (date: string) => {
  const [year, month, day] = date.split("-");
  return `${day}-${month}-${year}`;
};
const fmtAmount = (amount: number) => amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function getBillingDates(month: number, year: number) {
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const current = new Date(`${year}-${pad(month)}-21T00:00:00`);
  const end = new Date(`${nextYear}-${pad(nextMonth)}-20T00:00:00`);
  const dates: string[] = [];
  while (current <= end) {
    dates.push(toIso(current));
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

export function UblFormat4Tab({ month, year }: { month: number; year: number }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const choosePrint = useDateEntryPrint();
  const dates = useMemo(() => getBillingDates(month, year), [month, year]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [dirtyDates, setDirtyDates] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const queryKey = ["/api/ubl-date-entries", month, year];
  const { data: entries = [], isLoading, isError } = useQuery<ManpowerEntry[]>({
    queryKey,
    queryFn: async () => {
      const response = await fetch(`/api/ubl-date-entries?month=${month}&year=${year}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load UBL manpower entries");
      return response.json();
    },
  });

  useEffect(() => {
    const savedAmounts: Record<string, string> = {};
    for (const entry of entries) savedAmounts[String(entry.entryDate).slice(0, 10)] = String(Number(entry.manpowerAmount) || "");
    setAmounts(savedAmounts);
    setDirtyDates(new Set());
  }, [entries]);

  const grandTotal = dates.reduce((sum, date) => sum + (Number(amounts[date]) || 0), 0);

  const saveAll = async () => {
    if (!dirtyDates.size || saving) return;
    for (const date of dirtyDates) {
      const amount = amounts[date]?.trim() ? Number(amounts[date]) : 0;
      if (!Number.isFinite(amount) || amount < 0 || Math.abs(amount - Math.round(amount * 100) / 100) > 1e-8) {
        toast({ title: "Invalid manpower amount", description: `Enter a non-negative amount with up to 2 decimals for ${fmtDate(date)}.`, variant: "destructive" });
        return;
      }
    }

    setSaving(true);
    try {
      for (const date of dates.filter(value => dirtyDates.has(value))) {
        const existing = entries.find(entry => String(entry.entryDate).slice(0, 10) === date);
        const weekday = WEEKDAYS[new Date(`${date}T00:00:00`).getDay()];
        const response = await fetch(existing ? `/api/ubl-date-entries/${existing.id}` : "/api/ubl-date-entries", {
          method: existing ? "PUT" : "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entryDate: date, month, year, weekDay: weekday, manpowerAmount: Number(amounts[date]) || 0 }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error.message || `Could not save manpower amount for ${fmtDate(date)}`);
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["/api/ubl-date-entries"] });
      toast({ title: "Manpower amounts saved" });
    } catch (error) {
      toast({ title: "Save failed", description: error instanceof Error ? error.message : "Could not save manpower amounts", variant: "destructive" });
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
      sheet.addRow(["Sl.", "Date", "Day", "Manpower Amount (₹)"]).font = { bold: true };
      dates.forEach((date, index) => {
        sheet.addRow([index + 1, fmtDate(date), WEEKDAYS[new Date(`${date}T00:00:00`).getDay()], Number(amounts[date]) || ""]);
      });
      sheet.addRow(["", "", "Grand Total", grandTotal]);
      sheet.columns = [{ width: 8 }, { width: 16 }, { width: 12 }, { width: 24 }];
      const buffer = await workbook.xlsx.writeBuffer();
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      anchor.download = `UBL_Format4_Manpower_${MONTHS[month - 1]}_${year}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(anchor.href);
    } catch (error) {
      toast({ title: "Export failed", description: error instanceof Error ? error.message : "Could not export manpower amounts", variant: "destructive" });
    }
  };

  const print = (mode: "blank" | "stamp" | "dsc") => {
    const win = openDateEntryPrintWindow();
    if (!win) return;
    const rows = dates.map((date, index) => `
      <tr><td>${index + 1}</td><td>${fmtDate(date)}</td><td>${WEEKDAYS[new Date(`${date}T00:00:00`).getDay()]}</td><td style="text-align:right;">${amounts[date] ? fmtAmount(Number(amounts[date])) : ""}</td></tr>`).join("");
    writeDateEntryPrint(win, `<html><head><title>UBL Format 4 - Manpower</title><style>
      body{font-family:Arial,sans-serif;margin:12mm;font-size:11pt}h3{text-align:center}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #333;padding:5px;text-align:center}
      th{background:#1a3a5a;color:#fff}@media print{@page{size:A4 portrait;margin:10mm;}tr{break-inside:avoid;}}
    </style></head><body><h3>UBL — Format 4: Manpower — ${MONTHS[month - 1]} ${year}</h3>
      <table><thead><tr><th>Sl.</th><th>Date</th><th>Day</th><th>Manpower Amount (₹)</th></tr></thead>
      <tbody>${rows}<tr><th colspan="3" style="text-align:right;">Grand Total</th><th style="text-align:right;">₹${fmtAmount(grandTotal)}</th></tr></tbody></table>
    </body></html>`, mode);
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={saveAll} disabled={!dirtyDates.size || saving} className="bg-green-600 text-white">
          {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}Save All
        </Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(print)}><Printer className="mr-1.5 h-4 w-4" />Print</Button>
        <Button size="sm" variant="outline" onClick={exportExcel}><FileDown className="mr-1.5 h-4 w-4" />Export Excel</Button>
        <span className="ml-auto text-sm font-semibold">Manpower Total: ₹{fmtAmount(grandTotal)}</span>
      </div>
      {isError && <p role="alert" className="py-4 text-center text-sm text-red-600">Could not load UBL manpower entries.</p>}
      {isLoading ? <div className="py-8 text-center"><Loader2 className="inline h-5 w-5 animate-spin" /></div> : (
        <div className="overflow-x-auto">
          <div className="mb-1 py-1.5 text-center text-sm font-bold text-white" style={{ background: "#4f46e5" }}>
            UBL — Format 4: Manpower — {MONTHS[month - 1]} {year}
          </div>
          <table className="w-full border-collapse text-xs">
            <thead><tr style={{ background: "#4f46e5", color: "white" }}>
              <th className="border px-2 py-1">Sl.</th><th className="border px-2 py-1">Date</th>
              <th className="border px-2 py-1">Day</th><th className="border px-2 py-1">Manpower Amount (₹)</th>
            </tr></thead>
            <tbody>
              {dates.map((date, index) => {
                const day = WEEKDAYS[new Date(`${date}T00:00:00`).getDay()];
                return <tr key={date} style={{ background: day === "Sun" ? "#fff7ed" : undefined }}>
                  <td className="border px-2 py-1 text-center">{index + 1}</td>
                  <td className="border px-2 py-1 text-center">{fmtDate(date)}</td>
                  <td className="border px-2 py-1 text-center">{day}</td>
                  <td className="border px-2 py-1 text-right">
                    <input type="number" min="0" step="0.01" value={amounts[date] ?? ""} onChange={event => {
                      const value = event.target.value;
                      setAmounts(previous => ({ ...previous, [date]: value }));
                      setDirtyDates(previous => new Set(previous).add(date));
                    }} className="w-full min-w-24 rounded border bg-transparent px-2 py-1 text-right" aria-label={`Manpower amount for ${fmtDate(date)}`} />
                  </td>
                </tr>;
              })}
              <tr className="font-bold" style={{ background: "#eef2ff" }}>
                <td className="border px-2 py-1 text-right" colSpan={3}>Grand Total</td>
                <td className="border px-2 py-1 text-right">₹{fmtAmount(grandTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
