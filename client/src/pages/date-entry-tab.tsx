import { DateEntryPrintProvider, useDateEntryPrint, openDateEntryPrintWindow, writeDateEntryPrint, type DateEntryPrintMode } from "@/components/date-entry-print";
import { CiplaStatementPanel } from "./cipla-statement";
import { CIPLA_STATEMENT_UPDATED_EVENT, getCiplaSpecialLunchYear, type CiplaSpecialLunchMonth } from "@/lib/cipla-statement";
import { RateUpdateDialog } from "@/components/rate-update-dialog";
import { PEC_DEFAULT_RATES, UBL_YEARLY_RATES } from "@/lib/client-summary-rates";
import { DATE_ENTRY_RATE_DEFAULTS, DATE_ENTRY_RATE_FIELDS, type RateClient } from "@shared/date-entry-rates";
import { useState, useRef, useEffect, useMemo, Fragment } from "react";
import { DateEntryDashboard } from "./date-entry-dashboard";
import { UblFormat3Tab } from "./ubl-format3";
import { UblFormat4Tab } from "./ubl-format4";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser, useClientNames } from "@/hooks/use-reports";
import { CustomClientFormTab } from "./custom-client-form";
import { readSavedEntry, reconcileSavedEntry } from "@/lib/date-entry-save";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import { Plus, Trash2, Printer, Loader2, Save, AlertTriangle, CheckCircle2, FileDown, FileUp, RefreshCw } from "lucide-react";
import { useLang } from "@/contexts/language-context";
import { hasPermission, customDateEntryPermission, DATE_ENTRY_CLIENT_PERMISSIONS } from "@shared/permissions";
import { createUnichemWorkbook, hasColumnData, hiddenColumnCss, loadUnichemExportData, UNICHEM_LOCATIONS } from "@/lib/unichem-excel";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const WEEKDAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

function normDate(dateStr: string): string {
  if (!dateStr) return "";
  const s = dateStr.includes("T") ? dateStr.split("T")[0] : String(dateStr);
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) { const [d, m, y] = s.split('-'); return `${y}-${m}-${d}`; }
  return s;
}

function localDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function safeFormat(dateStr: string): string {
  if (!dateStr) return "";
  try {
    const s = normDate(dateStr);
    const d = new Date(s + "T00:00:00");
    if (isNaN(d.getTime())) return s;
    return format(d, "dd-MM-yyyy");
  } catch { return dateStr; }
}

function getWeekDay(dateStr: string) {
  if (!dateStr) return "";
  const d = new Date(normDate(dateStr) + "T00:00:00");
  if (isNaN(d.getTime())) return "";
  return WEEKDAYS[d.getDay()] || "";
}
const isSunday = (dateStr: string) => { try { return new Date(normDate(dateStr)+"T00:00:00").getDay() === 0; } catch { return false; } };
const isWed = (dateStr: string) => { try { return new Date(normDate(dateStr)+"T00:00:00").getDay() === 3; } catch { return false; } };

// Billing period: 21st of selected month → 20th of next month
function getBillingRange(month: number, year: number): { startDate: string; endDate: string; label: string } {
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear  = month === 12 ? year + 1 : year;
  const startDate = `${year}-${String(month).padStart(2,'0')}-21`;
  const endDate   = `${nextYear}-${String(nextMonth).padStart(2,'0')}-20`;
  const label = `21 ${MONTHS[month-1].slice(0,3)} ${year} – 20 ${MONTHS[nextMonth-1].slice(0,3)} ${nextYear}`;
  return { startDate, endDate, label };
}

// ============================================================
// UBL Format 1 — Bill Data Sheet (Food Items)
// ============================================================

type UblRow = {
  id?: number;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  tea1: number; biscuit1: number; breakfast: number; tea2: number;
  lunch: number; mutton: number;
  tea3: number; biscuit2: number; tiffin: number; boiledEgg: number;
  tea4: number; dinner: number; tea5: number; tea6: number;
  contractorBreakfast: number; // Moved to end of type
  _dirty?: boolean;
};

function useDateEntryRates(client: RateClient, year: number) {
  return useQuery<{ month: number; rates: Record<string, number> }[]>({
    queryKey: ['/api/date-entry-rates', client, year],
    queryFn: async () => {
      const response = await fetch(`/api/date-entry-rates?client=${client}&year=${year}`, { credentials: 'include' });
      if (!response.ok) throw new Error(`Failed to load ${client} rates`);
      return response.json();
    },
  });
}

const RATE_CLIENT_LABELS: Record<RateClient, string> = {
  ubl: "UBL",
  unichem: "Unichem",
  cipla: "Cipla",
  hul: "HUL",
  pec: "PEC Ventures Lunch/Dinner",
};

function isManagedRateClient(client: string): client is RateClient {
  return Object.prototype.hasOwnProperty.call(DATE_ENTRY_RATE_DEFAULTS, client);
}

function DateEntryRateEditor({ client, month, year }: { client: RateClient; month: number; year: number }) {
  const query = useDateEntryRates(client, year);
  const qc = useQueryClient();
  const { toast } = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const rates = query.data?.find(row => row.month === month)?.rates;
  const now = new Date();
  const isPastMonth = year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1);
  useEffect(() => {
    setValues(rates ? Object.fromEntries(Object.entries(rates).map(([key, value]) => [key, String(value)])) : {});
  }, [rates]);
  const save = async () => {
    if (!rates) return;
    const changes: Record<string, number> = {};
    for (const [key, value] of Object.entries(values)) {
      const number = Number(value);
      if (!value.trim() || !Number.isFinite(number) || number < 0 || number >= 10000000 ||
          Math.abs(number * 1000 - Math.round(number * 1000)) > 1e-7) {
        toast({ title: 'Invalid rate', description: 'Enter a non-negative rate with at most three decimals.', variant: 'destructive' });
        return;
      }
      if (number !== rates[key]) changes[key] = number;
    }
    if (!Object.keys(changes).length) return;
    try {
      const response = await fetch('/api/date-entry-rates', {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client, month, year, changes }),
      });
      if (!response.ok) throw new Error((await response.json()).message || 'Failed to save rates');
      await qc.invalidateQueries({ queryKey: ['/api/date-entry-rates', client] });
      toast({ title: 'Rates saved', description: 'Rates apply from the selected billing month forward.' });
    } catch (error: any) {
      toast({ title: 'Unable to save rates', description: error.message, variant: 'destructive' });
    }
  };
  return <div className="rounded-lg border p-3 mb-4">
    <div className="flex items-center justify-between mb-2">
      <span className="text-sm font-medium">{RATE_CLIENT_LABELS[client]} rates from {MONTHS[month - 1]} {year}</span>
      <Button size="sm" onClick={save} disabled={!rates || query.isLoading || isPastMonth}>Save rates</Button>
    </div>
    {query.isError && <p role="alert">Could not load rates.</p>}
    {isPastMonth && <p className="text-xs text-muted-foreground mb-2">Past months are kept unchanged. Select the current or a future month to change rates.</p>}
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
      {DATE_ENTRY_RATE_FIELDS[client].map(item => <label key={item.field} className="text-xs">
        {item.name}
        <input type="number" min="0" step="0.001" value={values[item.field] ?? ''} disabled={!rates || query.isLoading || isPastMonth}
          onChange={event => setValues(prev => ({ ...prev, [item.field]: event.target.value }))}
          className="block w-full border rounded px-2 py-1 bg-background" />
      </label>)}
    </div>
  </div>;
}

function ublRowDefaults(dateStr: string, month: number, year: number): UblRow {
  return {
    entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr),
    tea1:0,biscuit1:0,breakfast:0,tea2:0,lunch:0,mutton:0,tea3:0,biscuit2:0,tiffin:0,boiledEgg:0,tea4:0,dinner:0,tea5:0,tea6:0,contractorBreakfast:0,
    _dirty: true,
  };
}

function UblDateEntryTab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const rateQuery = useDateEntryRates("ubl", year);
  const UBL_RATES = rateQuery.data?.find(row => row.month === month)?.rates ?? DATE_ENTRY_RATE_DEFAULTS.ubl;
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const importRef1 = useRef<HTMLInputElement>(null);
  const [localRows, setLocalRows] = useState<UblRow[]>([]);
  useEffect(() => { setLocalRows([]); }, [month, year]);

  const { data: dbRows = [], isLoading, refetch } = useQuery<UblRow[]>({
    queryKey: ['/api/ubl-date-entries', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/ubl-date-entries?month=${month}&year=${year}`, { credentials: "include" });
      const data = await res.json();
      return data.map((r: UblRow) => { const ed=normDate(r.entryDate); return { ...r, entryDate: ed, weekDay: getWeekDay(ed) }; });
    },
  });

  const handleAutoFill = (freshRows?: UblRow[]) => {
    const source = freshRows ?? dbRows;
    const generated = generateBillingRows(month, year, ublRowDefaults);
    const existing = source.reduce((acc: Record<string, UblRow>, r) => { acc[r.entryDate] = r; return acc; }, {});
    setLocalRows(generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g));
  };

  useEffect(() => {
    if (loadKey > 0) {
      refetch().then(result => { handleAutoFill((result.data || []) as UblRow[]); });
    }
  }, [loadKey]);

  const rows: UblRow[] = localRows.length > 0 ? localRows : dbRows.map(r => ({ ...r }));

  const createMutation = useMutation({
    mutationFn: async (data: UblRow) => {
      const res = await fetch('/api/ubl-date-entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: "include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/ubl-date-entries', month, year] });
      qc.invalidateQueries({ queryKey: ['/api/ubl-date-entries/yearly-summary'] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await fetch(`/api/ubl-date-entries/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: "include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/ubl-date-entries', month, year] });
      qc.invalidateQueries({ queryKey: ['/api/ubl-date-entries/yearly-summary'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => { await fetch(`/api/ubl-date-entries/${id}`, { method: 'DELETE', credentials: "include" }); },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/ubl-date-entries', month, year] });
      qc.invalidateQueries({ queryKey: ['/api/ubl-date-entries/yearly-summary'] });
    },
  });

  const syncRows = () => { if (localRows.length === 0) setLocalRows(dbRows.map(r => ({ ...r }))); };

  const handleCellChange = (idx: number, field: keyof UblRow, value: string) => {
    syncRows();
    setLocalRows(prev => {
      const updated = [...prev];
      const row = { ...updated[idx] };
      (row as any)[field] = (field === 'entryDate' || field === 'weekDay') ? value : (parseInt(value) || 0);
      if (field === 'entryDate') {
        row.weekDay = getWeekDay(value);
        if (value) { const d = new Date(value+"T00:00:00"); row.month = d.getMonth()+1; row.year = d.getFullYear(); }
      }
      if (field === 'tiffin') {
        row.boiledEgg = parseInt(value) || 0;
      }
      row._dirty = true;
      updated[idx] = row;
      return updated;
    });
  };

  const { endDate: billingEnd1 } = getBillingRange(month, year);

  const handleAddRow = () => {
    let nextDate: string;
    if (rows.length === 0) {
      nextDate = `${year}-${String(month).padStart(2,'0')}-21`;
    } else {
      const lastDate = normDate(rows[rows.length - 1].entryDate);
      const d = new Date(lastDate + "T00:00:00");
      d.setDate(d.getDate() + 1);
      nextDate = localDateStr(d);
    }
    if (nextDate > billingEnd1) {
      toast({ title: "Billing period complete", description: `All dates up to ${billingEnd1} already added.`, variant: "destructive" });
      return;
    }
    syncRows();
    setLocalRows(prev => [...prev, ublRowDefaults(nextDate, month, year)]);
  };

  const handleSaveRow = async (row: UblRow, idx: number) => {
    if (!row.id && !row._dirty) { toast({ title: "No changes to save" }); return; }
    try {
      const { _dirty, id, ...data } = row;
      const saved = id
        ? await updateMutation.mutateAsync({ id, data })
        : await createMutation.mutateAsync(data);
      const savedValues = typeof saved.contractorBreakfast === "number" ? { contractorBreakfast: saved.contractorBreakfast } : undefined;
      setLocalRows(prev => reconcileSavedEntry(prev, rows, row, saved.id, savedValues));
      toast({ title: "Saved" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const handleSaveAll = async () => {
    const dirty = rows.filter(r => r._dirty);
    if (!dirty.length) { toast({ title: "Nothing to save" }); return; }
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]._dirty) await handleSaveRow(rows[i], i);
    }
  };

  const handleDeleteRow = async (row: UblRow, idx: number) => {
    if (row.id) await deleteMutation.mutateAsync(row.id);
    setLocalRows(prev => prev.filter((_, i) => i !== idx));
  };

  const handlePrint = (mode: DateEntryPrintMode, orientation: "portrait" | "landscape") => {
    const printContent = printRef.current?.innerHTML;
    if (!printContent) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    const isPortrait = orientation === "portrait";
    writeDateEntryPrint(win, `<html><head><title>UBL Bill Data Sheet</title><style>
      *{box-sizing:border-box;}
      body{font-family:"Times New Roman",Times,serif;margin:0;font-size:${isPortrait ? "6pt" : "7pt"};line-height:1;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      h3{text-align:center;margin:0;font-size:${isPortrait ? "9pt" : "11pt"};font-weight:bold;}
      h4,p{text-align:center;margin:0;font-size:${isPortrait ? "7pt" : "9pt"};}
      table{width:100%;border-collapse:collapse;margin-top:1mm;table-layout:fixed;}
      table.ubl-bill-table{margin-top:1mm;}
      table.ubl-bill-table col:nth-child(1){width:3%;}
      table.ubl-bill-table col:nth-child(2){width:7.5%;}
      table.ubl-bill-table col:nth-child(3){width:3.5%;}
      table.ubl-bill-table col:nth-child(4){width:4.5%;}
      table.ubl-bill-table col:nth-child(n+5){width:6.27%;}
      th,td{border:1px solid #333;padding:${isPortrait ? ".2mm .25mm" : ".35mm .5mm"};text-align:center;font-size:${isPortrait ? "5.2pt" : "6.5pt"};line-height:1;font-family:"Times New Roman",Times,serif;white-space:nowrap;}
      th{background:#1a3a5a!important;color:white!important;font-size:${isPortrait ? "4.8pt" : "6pt"};font-weight:bold;}
      .total-row{font-weight:bold;background:#e8f0fe!important;}
      .orange-row{background:#ffa500!important;}
      .green-row{background:#90EE90!important;}
      .summary-table{width:40%;margin-left:auto;margin-right:0;margin-top:${isPortrait ? "1mm" : "2mm"};}
      footer{width:${isPortrait ? "190px" : "220px"}!important;margin:${isPortrait ? "1.5mm" : "3mm"} 0 0 auto!important;font-size:${isPortrait ? "6pt" : "7pt"}!important;line-height:1.05;break-inside:avoid;page-break-inside:avoid;}
      footer>div:first-child{min-height:${isPortrait ? "14px" : "18px"}!important;}
      footer img{width:${isPortrait ? "75px" : "90px"}!important;margin:0 auto 1px!important;}
      @media print{@page{size:A4 ${orientation};margin:${isPortrait ? "4mm" : "5mm"};}html,body{width:auto;height:auto;margin:0;}table{page-break-inside:avoid;break-inside:avoid;}tr{page-break-inside:avoid;break-inside:avoid;}}
    </style></head><body>${printContent}</body></html>`, mode);


  };

  // Re-ordered UBL1_COLS to put contractorBreakfast at the very end
  const UBL1_COLS = [
    { header:"Date", field:"entryDate" },
    { header:"Month", field:"month" },
    { header:"Day", field:"weekDay" },
    { header:"Tea (5:30AM)", field:"tea1" },
    { header:"Biscuit (5:30AM)", field:"biscuit1" },
    { header:"Breakfast", field:"breakfast" },
    { header:"Lunch", field:"lunch" },
    { header:"Mutton", field:"mutton" },
    { header:"Tea (3:30PM)", field:"tea3" },
    { header:"Biscuit (3:30PM)", field:"biscuit2" },
    { header:"Teffin", field:"tiffin" },
    { header:"Egg", field:"boiledEgg" },
    { header:"Dinner", field:"dinner" },
    { header:"Tea (12AM)", field:"tea5" },
    { header:"Tea (4AM)", field:"tea6" },
    { header:"Cont. Brkft", field:"contractorBreakfast" },
  ];

  const handleExportExcel1 = async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("UBL Date Entry");
    const thin = { top:{style:"thin"as const}, bottom:{style:"thin"as const}, left:{style:"thin"as const}, right:{style:"thin"as const} };
    const hdr = ws.addRow(UBL1_COLS.map(c=>c.header));
    hdr.eachCell(cell => { cell.font={bold:true,color:{argb:"FFFFFFFF"}}; cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF1A3A5A"}}; cell.border=thin; cell.alignment={horizontal:"center"}; });
    ws.columns = UBL1_COLS.map((c,i)=>({ width: i===0?14:12 }));
    rows.forEach(r => {
      const calMonth = r.entryDate ? parseInt(r.entryDate.split('-')[1]) || r.month : r.month;
      const row = ws.addRow(UBL1_COLS.map(c => c.field==="entryDate" ? safeFormat((r as any).entryDate) : c.field==="month" ? calMonth : ((r as any)[c.field] ?? "")));
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:"center"}; });
    });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a"); a.href=URL.createObjectURL(blob);
    a.download=`UBL_DateEntry_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const handleImportExcel1 = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    const { startDate: bStart, endDate: bEnd, label: bLabel } = getBillingRange(month, year);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const headers: string[] = [];
      ws.getRow(1).eachCell(cell => headers.push(String(cell.value ?? "")));
      const fieldMap: Record<string,string> = {};
      UBL1_COLS.forEach(c => { const i = headers.indexOf(c.header); if(i>=0) fieldMap[i]=c.field; });
      const imported: UblRow[] = [];
      ws.eachRow((row, ri) => {
        if (ri === 1) return;
        const r: any = { month, year, weekDay:"", _dirty:true, tea2:0, tea4:0, contractorBreakfast:0 };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci-1];
          if (!f) return;
          const v = cell.value;
          r[f] = (f==="entryDate"||f==="weekDay") ? String(v??"") : (parseInt(String(v||0))||0);
        });
        if (!r.entryDate) return;
        r.entryDate = normDate(r.entryDate);
        if (!r.weekDay) r.weekDay = getWeekDay(r.entryDate);
        imported.push(r as UblRow);
      });
      const mismatch = imported.filter(r => r.entryDate < bStart || r.entryDate > bEnd);
      if (mismatch.length > 0) {
        toast({ title:"Date Mismatch — Import Cancelled", description:`File has dates outside the loaded period (${bLabel}). Select the correct billing period and retry.`, variant:"destructive" });
        return;
      }
      setLocalRows(imported);
      toast({ title:`Imported ${imported.length} rows`, description:"Review and click Save All to persist." });
    } catch(err:any) {
      toast({ title:"Import Failed", description:err.message, variant:"destructive" });
    }
  };

  const handleDeleteAll1 = async () => {
    const toDelete = rows.filter(r => r.id);
    if (!toDelete.length) { toast({ title: "Nothing to delete", description: "No saved records for this month." }); return; }
    if (!window.confirm(`Delete all ${toDelete.length} saved records for this month? This cannot be undone.`)) return;
    for (const row of toDelete) await deleteMutation.mutateAsync(row.id!);
    setLocalRows(generateBillingRows(month, year, ublRowDefaults).map(r => ({ ...r, _dirty: false })));
    toast({ title: `Deleted ${toDelete.length} records` });
  };

  const handleReset1 = () => {
    if (!window.confirm("Reset all entries to blank? Unsaved changes will be lost.")) return;
    setLocalRows(generateBillingRows(month, year, ublRowDefaults).map(r => ({ ...r, _dirty: false })));
  };

  const totalTea = rows.reduce((s,r)=>s+(r.tea1||0)+(r.tea3||0)+(r.tea5||0)+(r.tea6||0),0);
  const totalBiscuit = rows.reduce((s,r)=>s+(r.biscuit1||0)+(r.biscuit2||0),0);
  const totalBreakfast = rows.reduce((s,r)=>s+(r.breakfast||0),0);
  const totalContractorBreakfast = rows.reduce((s,r)=>s+(r.contractorBreakfast||0),0);
  const totalLunch = rows.reduce((s,r)=>s+(r.lunch||0),0);
  const totalMutton = rows.reduce((s,r)=>s+(r.mutton||0),0);
  const totalTiffin = rows.reduce((s,r)=>s+(r.tiffin||0),0);
  const totalBoiledEgg = rows.reduce((s,r)=>s+(r.boiledEgg||0),0);
  const totalDinner = rows.reduce((s,r)=>s+(r.dinner||0),0);

  const summary = [
    { label:"Breakfast", qty:totalBreakfast, rate:UBL_RATES.breakfast, total:totalBreakfast*UBL_RATES.breakfast },
    { label:"Cont. Breakfast", qty:totalContractorBreakfast, rate:UBL_RATES.contractorBreakfast, total:totalContractorBreakfast*UBL_RATES.contractorBreakfast },
    { label:"Lunch", qty:totalLunch, rate:UBL_RATES.lunch, total:totalLunch*UBL_RATES.lunch },
    { label:"Lunch Mutton", qty:totalMutton, rate:UBL_RATES.mutton, total:totalMutton*UBL_RATES.mutton },
    { label:"Teffin", qty:totalTiffin, rate:UBL_RATES.tiffin, total:totalTiffin*UBL_RATES.tiffin },
    { label:"Dinner", qty:totalDinner, rate:UBL_RATES.dinner, total:totalDinner*UBL_RATES.dinner },
    { label:"Tea", qty:totalTea, rate:UBL_RATES.tea, total:totalTea*UBL_RATES.tea },
    { label:"Biscuit", qty:totalBiscuit, rate:UBL_RATES.biscuit, total:totalBiscuit*UBL_RATES.biscuit },
    { label:"Boiled Egg", qty:totalBoiledEgg, rate:UBL_RATES.boiledEgg, total:totalBoiledEgg*UBL_RATES.boiledEgg },
  ];
  const grandTotal = summary.reduce((s,x)=>s+x.total,0);

  const numFld = (row: UblRow, idx: number, field: keyof UblRow, w=42) => (
    <input type="number" min={0} value={(row as any)[field]||""}
      onChange={e=>handleCellChange(idx,field,e.target.value)}
      data-field={String(field)} data-row={idx}
      onKeyDown={e=>{ if(e.key==='Enter'){ e.preventDefault(); const next=document.querySelector(`#ubl1-desk input[data-field="${String(field)}"][data-row="${idx+1}"]`) as HTMLInputElement; if(next) next.focus(); }}}
      style={{width:w,border:"none",background:"transparent",textAlign:"center",fontSize:12,padding:0,outline:"none"}}/>
  );

  const { startDate: billingStart, endDate: billingEnd, label: billingLabel } = getBillingRange(month, year);

  // Define data columns order so Contractor Breakfast is mapped last
  const DATA_COLUMNS = ["tea1","biscuit1","breakfast","lunch","mutton","tea3","biscuit2","tiffin","boiledEgg","dinner","tea5","tea6","contractorBreakfast"] as const;

  const printTable = (
    <div ref={printRef}>
      <h3>DJ Hospitality &amp; Facility Management Pvt Ltd</h3>
      <h4>United Breweries Ltd, Kalyani</h4>
      <p>Bill Data Sheet — {billingLabel}</p>
      <table className="ubl-bill-table">
        <colgroup>{Array.from({ length: 17 }, (_, index) => <col key={index} />)}</colgroup>
        <thead>
          <tr>
            <th rowSpan={2}>Sl.</th>
            <th rowSpan={2}>Date</th>
            <th rowSpan={2}>Mth</th>
            <th rowSpan={2}>Day</th>
            <th colSpan={3} style={{background:"#4a5568",color:"white"}}>5:30–9 AM</th> 
            <th colSpan={2} style={{background:"#2d6a4f",color:"white"}}>11:30 AM–1:30 PM</th>
            <th colSpan={4} style={{background:"#6b2d2d",color:"white"}}>3:30–7 PM</th>
            <th colSpan={1} style={{background:"#1a3a5a",color:"white"}}>10 PM</th>
            <th colSpan={1} style={{background:"#4a2040",color:"white"}}>12 AM</th>
            <th colSpan={1} style={{background:"#1a4060",color:"white"}}>4 AM</th>
            <th colSpan={1} style={{background:"#713f12",color:"white"}}>Extra</th>
          </tr>
          <tr>
            <th>Tea</th><th>Bis.</th><th>Brkft</th>
            <th>Lunch</th><th>Mutton</th>
            <th>Tea</th><th>Bis.</th><th>Tiffin</th><th>Egg</th>
            <th>Dinner</th><th>Tea</th><th>Tea</th>
            <th>Cont. Brkft</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row,i)=>{
            const bg=isSunday(row.entryDate)?"#ffa500":isWed(row.entryDate)?"#90EE90":"transparent";
            return (
              <tr key={i} style={{background:bg}}>
                <td>{i+1}</td>
                <td>{safeFormat(row.entryDate)}</td>
                <td>{parseInt(row.entryDate.split('-')[1])||row.month}</td><td>{row.weekDay}</td>
                {DATA_COLUMNS.map(f => (
                  <td key={f}>{row[f]||""}</td>
                ))}
              </tr>
            );
          })}
          <tr style={{fontWeight:"bold",background:"#e8f0fe"}}>
            <td colSpan={4}>Total</td>
            {DATA_COLUMNS.map(f => (
              <td key={f}>{rows.reduce((s,r)=>s+((r as any)[f]||0),0)}</td>
            ))}
          </tr>
        </tbody>
      </table>
      <br/>
      <table className="summary-table" style={{width:"40%",marginLeft:"auto",marginRight:0}}>
        <thead><tr><th>Particulars</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
        <tbody>
          {summary.map(s=>(
            <tr key={s.label}><td style={{textAlign:"left",paddingLeft:6}}>{s.label}</td><td>{s.qty}</td><td>{s.rate}</td><td style={{textAlign:"right",paddingRight:6}}>{s.total.toLocaleString("en-IN",{minimumFractionDigits:2})}</td></tr>
          ))}
          <tr style={{fontWeight:"bold"}}><td colSpan={3} style={{textAlign:"right"}}>Total</td><td style={{textAlign:"right",paddingRight:6}}>{grandTotal.toLocaleString("en-IN",{minimumFractionDigits:2})}</td></tr>
        </tbody>
      </table>
    </div>
  );

  if (isLoading || rateQuery.isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin"/></div>;
  if (rateQuery.isError || !rateQuery.data) return <div role="alert">Could not load UBL rates.</div>;

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        <Button size="sm" onClick={handleAddRow} className="bg-blue-600 text-white h-10 px-4 text-sm"
          disabled={rows.length > 0 && rows[rows.length-1].entryDate >= billingEnd1}>
          <Plus className="w-4 h-4 mr-1.5"/>Add Row</Button>
        <Button size="sm" onClick={handleSaveAll} className="bg-green-600 text-white h-10 px-4 text-sm" disabled={createMutation.isPending||updateMutation.isPending}><Save className="w-4 h-4 mr-1.5"/>Save All</Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(mode => handlePrint(mode, "portrait"))} className="h-10 px-3 text-sm" data-testid="btn-ubl-format1-print-portrait"><Printer className="w-4 h-4 mr-1.5"/>Portrait A4</Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(mode => handlePrint(mode, "landscape"))} className="h-10 px-3 text-sm" data-testid="btn-ubl-format1-print-landscape"><Printer className="w-4 h-4 mr-1.5"/>Landscape A4</Button>
        <Button size="sm" variant="outline" onClick={handleExportExcel1} className="h-10 px-4 text-sm text-green-700 border-green-300 hover:bg-green-50" disabled={rows.length===0}><FileDown className="w-4 h-4 mr-1.5"/>Export Excel</Button>
        <Button size="sm" variant="outline" onClick={()=>importRef1.current?.click()} className="h-10 px-4 text-sm text-blue-700 border-blue-300 hover:bg-blue-50"><FileUp className="w-4 h-4 mr-1.5"/>Import Excel</Button>
        <input ref={importRef1} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcel1}/>
        <Button size="sm" variant="outline" onClick={handleReset1} className="h-10 px-4 text-sm text-red-600 border-red-300 hover:bg-red-50"><RefreshCw className="w-4 h-4 mr-1.5"/>Reset</Button>
        <Button size="sm" variant="outline" onClick={handleDeleteAll1} className="h-10 px-4 text-sm text-red-700 border-red-500 hover:bg-red-100" disabled={deleteMutation.isPending}><Trash2 className="w-4 h-4 mr-1.5"/>Delete All</Button>
        <div className="flex items-center gap-2 text-xs text-muted-foreground ml-auto">
          <span className="inline-block w-3 h-3 rounded" style={{background:"#ffa500"}}></span>Sunday
          <span className="inline-block w-3 h-3 rounded" style={{background:"#90EE90"}}></span>Wednesday
        </div>
      </div>

      {/* ── Mobile Card View (hidden on md+) ── */}
      <div className="block md:hidden space-y-2">
        {rows.map((row, idx) => {
          const sunDay = isSunday(row.entryDate);
          const wedDay = isWed(row.entryDate);
          const cardBg = sunDay ? "bg-amber-50 border-amber-300 dark:bg-amber-900/20" : wedDay ? "bg-green-50 border-green-200 dark:bg-green-900/20" : "bg-white dark:bg-gray-900 border-gray-200";
          const mblFld = (f: keyof UblRow) => (
            <input type="number" min={0} value={(row as any)[f]||""} onChange={e=>handleCellChange(idx,f,e.target.value)}
              className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:38,padding:"4px 2px"}}/>
          );
          return (
            <div key={idx} className={`border rounded-xl p-3 shadow-sm ${cardBg}`}>
              <div className="flex items-center gap-2 mb-2.5">
                <span className="text-xs font-bold text-gray-400 shrink-0">#{idx+1}</span>
                <input type="date" value={row.entryDate} onChange={e=>handleCellChange(idx,"entryDate",e.target.value)}
                  className="flex-1 border border-gray-300 dark:border-gray-600 rounded-lg px-2 dark:bg-gray-800 dark:text-white" style={{minHeight:40,fontSize:14}}/>
                <span className="text-xs font-semibold bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded px-2 py-1 shrink-0">{row.weekDay}</span>
                {row._dirty && <span className="text-orange-500 font-bold text-xs shrink-0">●</span>}
              </div>
              <div className="mb-2">
                <div className="text-xs font-semibold text-gray-500 mb-1 bg-gray-100 dark:bg-gray-800 rounded px-2 py-0.5">☀ 5:30–9:00 AM</div>
                <div className="grid grid-cols-3 gap-1">
                  {([["tea1","Tea"],["biscuit1","Biscuit"],["breakfast","Breakfast"]] as [keyof UblRow, string][]).map(([f,label])=>(
                    <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">{label}</span>{mblFld(f)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="mb-2">
                <div className="text-xs font-semibold text-gray-500 mb-1 bg-green-50 dark:bg-green-900/20 rounded px-2 py-0.5">🍽 11:30AM–1:30PM</div>
                <div className="grid grid-cols-2 gap-1">
                  {([["lunch","Lunch"],["mutton","Mutton"]] as [keyof UblRow, string][]).map(([f,label])=>(
                    <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">{label}</span>{mblFld(f)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="mb-2">
                <div className="text-xs font-semibold text-gray-500 mb-1 bg-orange-50 dark:bg-orange-900/20 rounded px-2 py-0.5">🌇 3:30–7:00 PM</div>
                <div className="grid grid-cols-4 gap-1">
                  {([["tea3","Tea"],["biscuit2","Biscuit"],["tiffin","Teffin"],["boiledEgg","Egg"]] as [keyof UblRow, string][]).map(([f,label])=>(
                    <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-0.5 text-center leading-tight">{label}</span>{mblFld(f)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="mb-3">
                <div className="text-xs font-semibold text-gray-500 mb-1 bg-blue-50 dark:bg-blue-900/20 rounded px-2 py-0.5">🌙 10PM / 12AM / 4AM</div>
                <div className="grid grid-cols-3 gap-1">
                  {([["dinner","Dinner"],["tea5","12AM"],["tea6","4AM"]] as [keyof UblRow, string][]).map(([f,label])=>(
                    <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-0.5 text-center leading-tight">{label}</span>{mblFld(f)}
                    </div>
                  ))}
                </div>
              </div>
              
              {/* Moved Cont. Brkft to its own little box at the end for mobile */}
              <div className="mb-3">
                <div className="text-xs font-semibold text-gray-500 mb-1 bg-yellow-50 dark:bg-yellow-900/20 rounded px-2 py-0.5">👷 Extra</div>
                <div className="grid grid-cols-1 gap-1 w-1/3">
                    <div className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-0.5 text-center leading-tight">Cont. Brkft</span>{mblFld("contractorBreakfast")}
                    </div>
                </div>
              </div>

              <div className="flex gap-2">
                <button onClick={()=>handleSaveRow(row,idx)} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-1.5">
                  <Save className="w-4 h-4"/>Save
                </button>
                <button onClick={()=>handleDeleteRow(row,idx)} className="bg-red-500 hover:bg-red-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-center">
                  <Trash2 className="w-4 h-4"/>
                </button>
              </div>
            </div>
          );
        })}
        {rows.length > 0 && (
          <div className="border rounded-xl overflow-hidden shadow-sm">
            <div className="bg-slate-700 text-white px-3 py-2 text-sm font-bold">Billing Summary</div>
            <div className="divide-y">
              {summary.map((s,i)=>(
                <div key={s.label} className="flex justify-between items-center px-3 py-2 text-sm" style={{background:i%2===0?"#fff":"#f9f9f9"}}>
                  <span className="text-gray-600">{s.label} <span className="text-gray-400">×{s.qty}</span></span>
                  <span className="font-semibold">₹{s.total.toLocaleString("en-IN",{minimumFractionDigits:0})}</span>
                </div>
              ))}
              <div className="flex justify-between items-center px-3 py-2.5 bg-blue-600 text-white font-bold text-sm">
                <span>Grand Total</span>
                <span>₹{grandTotal.toLocaleString("en-IN",{minimumFractionDigits:2})}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Desktop Table View (hidden on mobile) ── */}
      <div id="ubl1-desk" className="hidden md:block overflow-x-auto rounded-xl border shadow-sm">
        <table style={{borderCollapse:"collapse",minWidth:1400,fontFamily:"Arial,sans-serif",fontSize:12}}>
          <thead>
            <tr style={{background:"#1a3a5a",color:"white"}}>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:32}}>Sl</th>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:100}}>Date</th>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:50}}>Month</th>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:44}}>Day</th>
              <th colSpan={3} style={{padding:"4px",border:"1px solid #334",background:"#4a5568"}}>5:30-9:00 AM</th>
              <th colSpan={2} style={{padding:"4px",border:"1px solid #334",background:"#2d6a4f"}}>11:30AM-1:30PM</th>
              <th colSpan={4} style={{padding:"4px",border:"1px solid #334",background:"#6b2d2d"}}>3:30PM-7PM</th>
              <th style={{padding:"4px",border:"1px solid #334",background:"#1a3a5a"}}>10PM</th>
              <th style={{padding:"4px",border:"1px solid #334",background:"#4a2040"}}>12AM</th>
              <th style={{padding:"4px",border:"1px solid #334",background:"#1a4060"}}>4AM</th>
              <th style={{padding:"4px",border:"1px solid #334",background:"#713f12"}}>Extra</th>
              <th rowSpan={2} style={{padding:"4px",border:"1px solid #334",width:40}}>Act</th>
            </tr>
            <tr style={{background:"#2a4a6a",color:"white"}}>
              {["Tea","Biscuit","Breakfast","Lunch","Mutton","Tea","Biscuit","Teffin","Egg","Dinner","Tea","Tea","Cont. Brkft"].map((c,i)=>(
                <th key={i} style={{padding:"4px 2px",border:"1px solid #334",fontSize:10}}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row,idx)=>{
              const bg=isSunday(row.entryDate)?"#fff3cd":isWed(row.entryDate)?"#d4edda":idx%2===0?"#fff":"#f9f9f9";
              return (
                <tr key={idx} style={{background:bg}}>
                  <td style={{textAlign:"center",border:"1px solid #ccc",padding:"2px"}}>{idx+1}</td>
                  <td style={{border:"1px solid #ccc",padding:0}}>
                    <input type="date" value={row.entryDate} onChange={e=>handleCellChange(idx,"entryDate",e.target.value)}
                      style={{width:100,border:"none",background:"transparent",fontSize:11,padding:"3px 2px"}}/>
                  </td>
                  <td style={{textAlign:"center",border:"1px solid #ccc",fontSize:11}}>{parseInt(row.entryDate.split('-')[1])||row.month}</td>
                  <td style={{textAlign:"center",border:"1px solid #ccc",fontSize:11}}>{row.weekDay}</td>
                  {DATA_COLUMNS.map(f=>(
                    <td key={f} style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,f)}</td>
                  ))}
                  <td style={{border:"1px solid #ccc",padding:"2px",textAlign:"center"}}>
                    <button onClick={()=>handleSaveRow(row,idx)} title="Save" style={{color:"#2196f3",marginRight:4,background:"none",border:"none",cursor:"pointer"}}><Save style={{width:13,height:13}}/></button>
                    <button onClick={()=>handleDeleteRow(row,idx)} title="Delete" style={{color:"#e53e3e",background:"none",border:"none",cursor:"pointer"}}><Trash2 style={{width:13,height:13}}/></button>
                  </td>
                </tr>
              );
            })}
            <tr style={{background:"#e8f0fe",fontWeight:"bold"}}>
              <td colSpan={4} style={{textAlign:"center",border:"1px solid #ccc",padding:"4px"}}>Total</td>
              {DATA_COLUMNS.map(f=>(
                <td key={f} style={{border:"1px solid #ccc",textAlign:"center",padding:"4px",fontSize:12}}>
                  {rows.reduce((s,r)=>s+((r as any)[f]||0),0)}
                </td>
              ))}
              <td style={{border:"1px solid #ccc"}}></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mt-4 hidden md:flex justify-end">
        <div className="border rounded-xl overflow-hidden shadow-sm" style={{minWidth:320}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
            <thead>
              <tr style={{background:"#1a3a5a",color:"white"}}>
                <th style={{padding:"6px 10px",textAlign:"left"}}>Particulars</th>
                <th style={{padding:"6px 8px",textAlign:"right"}}>Qty</th>
                <th style={{padding:"6px 8px",textAlign:"right"}}>Rate</th>
                <th style={{padding:"6px 8px",textAlign:"right"}}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((s,i)=>(
                <tr key={s.label} style={{background:i%2===0?"#fff":"#f9f9f9"}}>
                  <td style={{padding:"4px 10px",borderBottom:"1px solid #eee"}}>{s.label}</td>
                  <td style={{padding:"4px 8px",textAlign:"right",borderBottom:"1px solid #eee"}}>{s.qty}</td>
                  <td style={{padding:"4px 8px",textAlign:"right",borderBottom:"1px solid #eee"}}>{s.rate}</td>
                  <td style={{padding:"4px 8px",textAlign:"right",borderBottom:"1px solid #eee"}}>₹{s.total.toLocaleString("en-IN",{minimumFractionDigits:2})}</td>
                </tr>
              ))}
              <tr style={{background:"#e8f0fe",fontWeight:"bold"}}>
                <td colSpan={3} style={{padding:"5px 8px",textAlign:"right"}}>Total</td>
                <td style={{padding:"5px 8px",textAlign:"right"}}>₹{grandTotal.toLocaleString("en-IN",{minimumFractionDigits:2})}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div style={{display:"none"}}>{printTable}</div>
    </div>
  );
}
// ============================================================
// UBL Format 2 — Number of Lunch Per Day
// ============================================================

type UblLunchRow = {
  id?: number;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  perment: number;
  casual: number;
  contractual: number;
  canteen: number;
  _dirty?: boolean;
};

function lunchRowDefaults(dateStr: string, month: number, year: number): UblLunchRow {
  return { entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr), perment:0, casual:0, contractual:0, canteen:7, _dirty:true };
}

function UblLunchEntryTab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const importRef2 = useRef<HTMLInputElement>(null);
  const [localRows, setLocalRows] = useState<UblLunchRow[]>([]);
  useEffect(() => { setLocalRows([]); }, [month, year]);

  const { data: dbRows = [], isLoading, refetch } = useQuery<UblLunchRow[]>({
    queryKey: ['/api/ubl-lunch-entries', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/ubl-lunch-entries?month=${month}&year=${year}`, { credentials:"include" });
      const data = await res.json();
      return data.map((r: UblLunchRow) => ({ ...r, entryDate: normDate(r.entryDate) }));
    },
  });

  const handleAutoFill = (freshRows?: UblLunchRow[]) => {
    const source = freshRows ?? dbRows;
    const generated = generateBillingRows(month, year, lunchRowDefaults);
    const existing = source.reduce((acc: Record<string, UblLunchRow>, r) => { acc[r.entryDate] = r; return acc; }, {});
    setLocalRows(generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g));
  };

  useEffect(() => {
    if (loadKey > 0) {
      refetch().then(result => { handleAutoFill((result.data || []) as UblLunchRow[]); });
    }
  }, [loadKey]);

  // Also load Format 1 data for cross-validation
  const { data: f1Rows = [] } = useQuery<UblRow[]>({
    queryKey: ['/api/ubl-date-entries', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/ubl-date-entries?month=${month}&year=${year}`, { credentials:"include" });
      const data = await res.json();
      return data.map((r: UblRow) => { const ed=normDate(r.entryDate); return { ...r, entryDate: ed, weekDay: getWeekDay(ed) }; });
    },
  });
  // Build a lookup: date -> lunch+mutton from Format 1
  const f1LunchMap: Record<string, number> = {};
  f1Rows.forEach(r => { f1LunchMap[r.entryDate] = (r.lunch||0) + (r.mutton||0); });

  const rows: UblLunchRow[] = localRows.length > 0 ? localRows : dbRows.map(r => ({ ...r }));

  const createMutation = useMutation({
    mutationFn: async (data: UblLunchRow) => {
      const res = await fetch('/api/ubl-lunch-entries', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), credentials:"include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey:['/api/ubl-lunch-entries', month, year] });
      qc.invalidateQueries({ queryKey:['/api/ubl-lunch-entries/yearly-summary'] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await fetch(`/api/ubl-lunch-entries/${id}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), credentials:"include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey:['/api/ubl-lunch-entries', month, year] });
      qc.invalidateQueries({ queryKey:['/api/ubl-lunch-entries/yearly-summary'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => { await fetch(`/api/ubl-lunch-entries/${id}`, { method:'DELETE', credentials:"include" }); },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey:['/api/ubl-lunch-entries', month, year] });
      qc.invalidateQueries({ queryKey:['/api/ubl-lunch-entries/yearly-summary'] });
    },
  });

  const syncRows = () => { if (localRows.length === 0) setLocalRows(dbRows.map(r => ({ ...r }))); };

  const handleCellChange = (idx: number, field: keyof UblLunchRow, value: string) => {
    syncRows();
    setLocalRows(prev => {
      const updated = [...prev];
      const row = { ...updated[idx] };
      (row as any)[field] = (field === 'entryDate' || field === 'weekDay') ? value : (parseInt(value)||0);
      if (field === 'entryDate') {
        row.weekDay = getWeekDay(value);
        if (value) { const d = new Date(value+"T00:00:00"); row.month = d.getMonth()+1; row.year = d.getFullYear(); }
      }
      row._dirty = true;
      updated[idx] = row;
      return updated;
    });
  };

  const { endDate: billingEnd2 } = getBillingRange(month, year);

  const handleAddRow = () => {
    let nextDate: string;
    if (rows.length === 0) {
      nextDate = `${year}-${String(month).padStart(2,'0')}-21`;
    } else {
      const lastDate = normDate(rows[rows.length - 1].entryDate);
      const d = new Date(lastDate + "T00:00:00");
      d.setDate(d.getDate() + 1);
      nextDate = localDateStr(d);
    }
    if (nextDate > billingEnd2) {
      toast({ title: "Billing period complete", description: `All dates up to ${billingEnd2} already added.`, variant: "destructive" });
      return;
    }
    syncRows();
    setLocalRows(prev => [...prev, lunchRowDefaults(nextDate, month, year)]);
  };

  const handleSaveRow = async (row: UblLunchRow, idx: number) => {
    if (!row.id && !row._dirty) { toast({ title: "No changes to save" }); return; }
    try {
      const { _dirty, id, ...data } = row;
      const saved = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync(data);
      setLocalRows(prev => reconcileSavedEntry(prev, rows, row, saved.id));
      toast({ title: "Saved" });
    } catch (e: any) { toast({ title:"Error", description:e.message, variant:"destructive" }); }
  };

  const handleSaveAll = async () => {
    const dirty = rows.filter(r => r._dirty);
    if (!dirty.length) { toast({ title:"Nothing to save" }); return; }
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]._dirty) await handleSaveRow(rows[i], i);
    }
  };

  const handleDeleteRow = async (row: UblLunchRow, idx: number) => {
    if (row.id) await deleteMutation.mutateAsync(row.id);
    setLocalRows(prev => prev.filter((_, i) => i !== idx));
  };

  const totPerment   = rows.reduce((s,r) => s+(r.perment||0), 0);
  const totCasual    = rows.reduce((s,r) => s+(r.casual||0), 0);
  const totContractual = rows.reduce((s,r) => s+(r.contractual||0), 0);
  const totCanteen   = rows.reduce((s,r) => s+(r.canteen||0), 0);
  const grandTotal   = totPerment + totCasual + totContractual + totCanteen;

  // Count validation mismatches
  const mismatches = rows.filter(r => {
    if (!r.entryDate) return false;
    const f1Total = f1LunchMap[r.entryDate];
    if (f1Total === undefined) return false;
    const f2Total = (r.perment||0)+(r.casual||0)+(r.contractual||0)+(r.canteen||0);
    return f1Total !== f2Total;
  });

  const handlePrint = (mode: DateEntryPrintMode) => {
    const content = printRef.current?.innerHTML;
    if (!content) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>UBL Lunch Per Day</title><style>
      body{font-family:Arial,sans-serif;margin:10px;font-size:11px;}
      h3,h4,p{text-align:center;margin:2px 0;}
      table{width:100%;border-collapse:collapse;margin-top:8px;}
      th,td{border:1px solid #333;padding:4px 6px;text-align:center;font-size:11px;}
      th{background:#1a3a5a;color:white;}
      .orange{background:#ffa500;}
      .total-row{font-weight:bold;background:#e8f0fe;}
      @media print{@page{margin:8mm;size:A4 portrait;}}
    </style></head><body>${content}</body></html>`, mode);


  };

  const UBL2_COLS = [
    { header:"Date", field:"entryDate" },
    { header:"Month", field:"month" },
    { header:"Day", field:"weekDay" },
    { header:"Permanent", field:"perment" },
    { header:"Casual", field:"casual" },
    { header:"Contractual", field:"contractual" },
    { header:"Canteen", field:"canteen" },
  ];

  const handleExportExcel2 = async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("UBL Lunch Entry");
    const thin = { top:{style:"thin"as const}, bottom:{style:"thin"as const}, left:{style:"thin"as const}, right:{style:"thin"as const} };
    const hdr = ws.addRow(UBL2_COLS.map(c=>c.header));
    hdr.eachCell(cell => { cell.font={bold:true,color:{argb:"FFFFFFFF"}}; cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF1A3A5A"}}; cell.border=thin; cell.alignment={horizontal:"center"}; });
    ws.columns = UBL2_COLS.map((_,i)=>({ width: i===0?14:14 }));
    rows.forEach(r => {
      const calMonth = r.entryDate ? parseInt(r.entryDate.split('-')[1]) || r.month : r.month;
      const row = ws.addRow(UBL2_COLS.map(c => c.field==="entryDate" ? safeFormat((r as any).entryDate) : c.field==="month" ? calMonth : ((r as any)[c.field] ?? "")));
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:"center"}; });
    });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a"); a.href=URL.createObjectURL(blob);
    a.download=`UBL_Lunch_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const handleImportExcel2 = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    const { startDate: bStart, endDate: bEnd, label: bLabel } = getBillingRange(month, year);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const headers: string[] = [];
      ws.getRow(1).eachCell(cell => headers.push(String(cell.value ?? "")));
      const fieldMap: Record<string,string> = {};
      UBL2_COLS.forEach(c => { const i = headers.indexOf(c.header); if(i>=0) fieldMap[i]=c.field; });
      const imported: UblLunchRow[] = [];
      ws.eachRow((row, ri) => {
        if (ri === 1) return;
        const r: any = { month, year, weekDay:"", _dirty:true };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci-1]; if (!f) return;
          const v = cell.value;
          r[f] = (f==="entryDate"||f==="weekDay") ? String(v??"") : (parseInt(String(v||0))||0);
        });
        if (!r.entryDate) return;
        r.entryDate = normDate(r.entryDate);
        if (!r.weekDay) r.weekDay = getWeekDay(r.entryDate);
        imported.push(r as UblLunchRow);
      });
      const mismatch = imported.filter(r => r.entryDate < bStart || r.entryDate > bEnd);
      if (mismatch.length > 0) {
        toast({ title:"Date Mismatch — Import Cancelled", description:`File has dates outside the loaded period (${bLabel}). Select the correct billing period and retry.`, variant:"destructive" });
        return;
      }
      setLocalRows(imported);
      toast({ title:`Imported ${imported.length} rows`, description:"Review and click Save All to persist." });
    } catch(err:any) {
      toast({ title:"Import Failed", description:err.message, variant:"destructive" });
    }
  };

  const handleDeleteAll2 = async () => {
    const toDelete = rows.filter(r => r.id);
    if (!toDelete.length) { toast({ title: "Nothing to delete", description: "No saved records for this month." }); return; }
    if (!window.confirm(`Delete all ${toDelete.length} saved records for this month? This cannot be undone.`)) return;
    for (const row of toDelete) await deleteMutation.mutateAsync(row.id!);
    setLocalRows(generateBillingRows(month, year, lunchRowDefaults).map(r => ({ ...r, _dirty: false })));
    toast({ title: `Deleted ${toDelete.length} records` });
  };

  const handleReset2 = () => {
    if (!window.confirm("Reset all entries to blank? Unsaved changes will be lost.")) return;
    setLocalRows(generateBillingRows(month, year, lunchRowDefaults).map(r => ({ ...r, _dirty: false })));
  };

  const numFld = (row: UblLunchRow, idx: number, field: keyof UblLunchRow, w=56) => (
    <input type="number" min={0} value={(row as any)[field]||""}
      onChange={e=>handleCellChange(idx,field,e.target.value)}
      data-field={String(field)} data-row={idx}
      onKeyDown={e=>{ if(e.key==='Enter'){ e.preventDefault(); const next=document.querySelector(`#ubl2-desk input[data-field="${String(field)}"][data-row="${idx+1}"]`) as HTMLInputElement; if(next) next.focus(); }}}
      style={{width:w,border:"none",background:"transparent",textAlign:"center",fontSize:12,padding:0,outline:"none"}}/>
  );

  const { label: lunchBillingLabel } = getBillingRange(month, year);

  const printTable = (
    <div ref={printRef}>
      <h3>DJ Hospitality &amp; Facility Management Pvt. Ltd.</h3>
      <h4><strong>Number of Lunch Per Day to United Breweries Limited</strong></h4>
      <p>{lunchBillingLabel}</p>
      <table>
        <thead>
          <tr>
            <th style={{width:90}}>Date</th>
            <th style={{width:55}}>Days</th>
            <th>Perment</th>
            <th>Casual</th>
            <th style={{background:"#4a6fa5",color:"white"}}>Contractual</th>
            <th style={{background:"#4a7c59",color:"white"}}>Canteen</th>
            <th style={{background:"#555",color:"white"}}>Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row,i) => {
            const total = (row.perment||0)+(row.casual||0)+(row.contractual||0)+(row.canteen||0);
            const isSun = isSunday(row.entryDate);
            const f1Total = f1LunchMap[row.entryDate];
            const mismatch = f1Total !== undefined && f1Total !== total;
            return (
              <tr key={i} className={isSun?"orange":""} style={{background:isSun?"#ffa500":mismatch?"#ffe5e5":"transparent"}}>
                <td>{safeFormat(row.entryDate)}</td>
                <td>{row.weekDay}</td>
                <td>{row.perment||""}</td>
                <td>{row.casual||""}</td>
                <td>{row.contractual||""}</td>
                <td>{row.canteen||""}</td>
                <td style={{fontWeight:"bold"}}>{total||""}</td>
              </tr>
            );
          })}
          <tr className="total-row">
            <td colSpan={2} style={{textAlign:"right",fontWeight:"bold"}}>Total</td>
            <td>{totPerment}</td>
            <td>{totCasual}</td>
            <td>{totContractual}</td>
            <td>{totCanteen}</td>
            <td style={{fontWeight:"bold"}}>{grandTotal}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin"/></div>;

  return (
    <div>
      {/* Validation Banner */}
      {mismatches.length > 0 ? (
        <div className="mb-3 p-3 rounded-lg border border-red-300 bg-red-50 dark:bg-red-900/20 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 mt-0.5 shrink-0"/>
          <div className="text-sm text-red-700 dark:text-red-400">
            <strong>Mismatch found on {mismatches.length} date(s):</strong>{" "}
            {mismatches.map(r => {
              const f2Total = (r.perment||0)+(r.casual||0)+(r.contractual||0)+(r.canteen||0);
              const f1Total = f1LunchMap[r.entryDate] ?? 0;
              return (
                <span key={r.entryDate} className="inline-block mr-2 bg-red-100 dark:bg-red-800 rounded px-1">
                  {safeFormat(r.entryDate)||"?"}: Format2={f2Total} vs Format1 Lunch+Mutton={f1Total}
                </span>
              );
            })}
          </div>
        </div>
      ) : rows.length > 0 && Object.keys(f1LunchMap).length > 0 ? (
        <div className="mb-3 p-2 rounded-lg border border-green-300 bg-green-50 dark:bg-green-900/20 flex items-center gap-2 text-sm text-green-700 dark:text-green-400">
          <CheckCircle2 className="w-4 h-4 shrink-0"/>
          All dates match Format 1 (Lunch + Mutton) totals.
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2 mb-3">
        <Button size="sm" onClick={handleAddRow} className="bg-blue-600 text-white h-10 px-4 text-sm"
          disabled={rows.length > 0 && rows[rows.length-1].entryDate >= billingEnd2}>
          <Plus className="w-4 h-4 mr-1.5"/>Add Row</Button>
        <Button size="sm" onClick={handleSaveAll} className="bg-green-600 text-white h-10 px-4 text-sm" disabled={createMutation.isPending||updateMutation.isPending}><Save className="w-4 h-4 mr-1.5"/>Save All</Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-10 px-4 text-sm"><Printer className="w-4 h-4 mr-1.5"/>Print</Button>
        <Button size="sm" variant="outline" onClick={handleExportExcel2} className="h-10 px-4 text-sm text-green-700 border-green-300 hover:bg-green-50" disabled={rows.length===0}><FileDown className="w-4 h-4 mr-1.5"/>Export Excel</Button>
        <Button size="sm" variant="outline" onClick={()=>importRef2.current?.click()} className="h-10 px-4 text-sm text-blue-700 border-blue-300 hover:bg-blue-50"><FileUp className="w-4 h-4 mr-1.5"/>Import Excel</Button>
        <input ref={importRef2} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcel2}/>
        <Button size="sm" variant="outline" onClick={handleReset2} className="h-10 px-4 text-sm text-red-600 border-red-300 hover:bg-red-50"><RefreshCw className="w-4 h-4 mr-1.5"/>Reset</Button>
        <Button size="sm" variant="outline" onClick={handleDeleteAll2} className="h-10 px-4 text-sm text-red-700 border-red-500 hover:bg-red-100" disabled={deleteMutation.isPending}><Trash2 className="w-4 h-4 mr-1.5"/>Delete All</Button>
        <div className="flex items-center gap-2 text-xs text-muted-foreground ml-auto">
          <span className="inline-block w-3 h-3 rounded" style={{background:"#ffa500"}}></span>Sunday
          <span className="inline-block w-3 h-3 rounded bg-red-200"></span>Mismatch
        </div>
      </div>

      {/* ── Mobile Card View ── */}
      <div className="block md:hidden space-y-2">
        {rows.map((row, idx) => {
          const total = (row.perment||0)+(row.casual||0)+(row.contractual||0)+(row.canteen||0);
          const f1Total = f1LunchMap[row.entryDate];
          const mismatch = f1Total !== undefined && f1Total !== total;
          const isSun = isSunday(row.entryDate);
          const cardBg = isSun ? "bg-amber-50 border-amber-300 dark:bg-amber-900/20" : mismatch ? "bg-red-50 border-red-200 dark:bg-red-900/20" : "bg-white dark:bg-gray-900 border-gray-200";
          const mblFld = (f: keyof UblLunchRow) => (
            <input type="number" min={0} value={(row as any)[f]||""} onChange={e=>handleCellChange(idx,f,e.target.value)}
              className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:40,padding:"4px 2px"}}/>
          );
          return (
            <div key={idx} className={`border rounded-xl p-3 shadow-sm ${cardBg}`}>
              <div className="flex items-center gap-2 mb-3">
                <span className="text-xs font-bold text-gray-400 shrink-0">#{idx+1}</span>
                <input type="date" value={row.entryDate} onChange={e=>handleCellChange(idx,"entryDate",e.target.value)}
                  className="flex-1 border border-gray-300 dark:border-gray-600 rounded-lg px-2 dark:bg-gray-800 dark:text-white" style={{minHeight:40,fontSize:14}}/>
                <span className="text-xs font-semibold bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded px-2 py-1 shrink-0">{row.weekDay}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 mb-2">
                {([["perment","Perment"],["casual","Casual"],["contractual","Contractual"],["canteen","Canteen"]] as [keyof UblLunchRow,string][]).map(([f,label])=>(
                  <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-2">
                    <span className="text-xs text-gray-500 mb-1">{label}</span>
                    {mblFld(f)}
                  </div>
                ))}
              </div>
              <div className={`flex items-center justify-between rounded-lg px-3 py-2 mb-3 text-sm font-semibold ${mismatch ? "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300" : "bg-blue-50 dark:bg-blue-900/20 text-blue-800 dark:text-blue-300"}`}>
                <span>Total: {total}</span>
                {f1Total !== undefined && <span className="text-xs">{mismatch ? `⚠ F1 Lunch+Mutton=${f1Total}` : `✓ F1=${f1Total}`}</span>}
              </div>
              <div className="flex gap-2">
                <button onClick={()=>handleSaveRow(row,idx)} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-1.5">
                  <Save className="w-4 h-4"/>Save
                </button>
                <button onClick={()=>handleDeleteRow(row,idx)} className="bg-red-500 hover:bg-red-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-center">
                  <Trash2 className="w-4 h-4"/>
                </button>
              </div>
            </div>
          );
        })}
        {rows.length > 0 && (
          <div className="border rounded-xl overflow-hidden shadow-sm">
            <div className="bg-slate-700 text-white px-3 py-2 text-sm font-bold">Period Totals</div>
            <div className="grid grid-cols-2 gap-0 divide-y divide-x">
              {[["Perment",totPerment],["Casual",totCasual],["Contractual",totContractual],["Canteen",totCanteen]].map(([l,v],i)=>(
                <div key={l} className="flex justify-between px-3 py-2 text-sm" style={{background:i%2===0?"#fff":"#f9f9f9"}}>
                  <span className="text-gray-600">{l}</span><span className="font-bold">{v}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between px-3 py-2.5 bg-blue-600 text-white font-bold text-sm">
              <span>Grand Total</span><span>{grandTotal}</span>
            </div>
          </div>
        )}
      </div>

      {/* ── Desktop Table View ── */}
      <div id="ubl2-desk" className="hidden md:block overflow-x-auto rounded-xl border shadow-sm">
        <table style={{borderCollapse:"collapse",minWidth:700,fontFamily:"Arial,sans-serif",fontSize:12}}>
          <thead>
            <tr style={{background:"#1a3a5a",color:"white"}}>
              <th style={{padding:"6px 4px",border:"1px solid #334",width:32}}>Sl</th>
              <th style={{padding:"6px 4px",border:"1px solid #334",width:105}}>Date</th>
              <th style={{padding:"6px 4px",border:"1px solid #334",width:55}}>Days</th>
              <th style={{padding:"6px 8px",border:"1px solid #334"}}>Perment</th>
              <th style={{padding:"6px 8px",border:"1px solid #334"}}>Casual</th>
              <th style={{padding:"6px 8px",border:"1px solid #334",background:"#4a6fa5"}}>Contractual</th>
              <th style={{padding:"6px 8px",border:"1px solid #334",background:"#4a7c59"}}>Canteen</th>
              <th style={{padding:"6px 8px",border:"1px solid #334",background:"#444"}}>Total</th>
              <th style={{padding:"6px 8px",border:"1px solid #334",background:"#2d6a4f",fontSize:10}}>F1 Lunch+Mutton</th>
              <th style={{padding:"6px 4px",border:"1px solid #334",width:50}}>Act</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row,idx) => {
              const isSun = isSunday(row.entryDate);
              const total = (row.perment||0)+(row.casual||0)+(row.contractual||0)+(row.canteen||0);
              const f1Total = f1LunchMap[row.entryDate];
              const mismatch = f1Total !== undefined && f1Total !== total;
              const bg = isSun ? "#fff3cd" : mismatch ? "#ffe5e5" : idx%2===0 ? "#fff" : "#f9f9f9";
              return (
                <tr key={idx} style={{background:bg}}>
                  <td style={{textAlign:"center",border:"1px solid #ccc",padding:"2px"}}>{idx+1}</td>
                  <td style={{border:"1px solid #ccc",padding:0}}>
                    <input type="date" value={row.entryDate} onChange={e=>handleCellChange(idx,"entryDate",e.target.value)}
                      style={{width:105,border:"none",background:"transparent",fontSize:11,padding:"3px 2px"}}/>
                  </td>
                  <td style={{textAlign:"center",border:"1px solid #ccc",fontSize:11}}>{row.weekDay}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"perment")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"casual")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center",background:"#eef2ff"}}>{numFld(row,idx,"contractual")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center",background:"#efffef"}}>{numFld(row,idx,"canteen")}</td>
                  <td style={{border:"1px solid #ccc",textAlign:"center",fontWeight:"bold",fontSize:13,
                    background: mismatch ? "#fecaca" : "#e8f0fe",
                    color: mismatch ? "#b91c1c" : "#1a3a5a"
                  }}>
                    {total || ""}
                  </td>
                  <td style={{border:"1px solid #ccc",textAlign:"center",fontSize:11,
                    background: mismatch ? "#fecaca" : f1Total !== undefined ? "#d1fae5" : "#f9fafb",
                    color: mismatch ? "#b91c1c" : "#166534"
                  }}>
                    {f1Total !== undefined ? (
                      <span title={mismatch ? `Mismatch! Format2 Total=${total}, Format1 Lunch+Mutton=${f1Total}` : "Match"}>
                        {f1Total}
                        {mismatch ? " ⚠" : " ✓"}
                      </span>
                    ) : <span style={{color:"#aaa"}}>—</span>}
                  </td>
                  <td style={{border:"1px solid #ccc",padding:"2px",textAlign:"center"}}>
                    <button onClick={()=>handleSaveRow(row,idx)} title="Save" style={{color:"#2196f3",marginRight:4,background:"none",border:"none",cursor:"pointer"}}><Save style={{width:13,height:13}}/></button>
                    <button onClick={()=>handleDeleteRow(row,idx)} title="Delete" style={{color:"#e53e3e",background:"none",border:"none",cursor:"pointer"}}><Trash2 style={{width:13,height:13}}/></button>
                  </td>
                </tr>
              );
            })}
            {/* Totals Row */}
            <tr style={{background:"#e8f0fe",fontWeight:"bold"}}>
              <td colSpan={3} style={{textAlign:"center",border:"1px solid #ccc",padding:"4px"}}>Total</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",padding:"4px"}}>{totPerment}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",padding:"4px"}}>{totCasual}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",padding:"4px"}}>{totContractual}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",padding:"4px"}}>{totCanteen}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",padding:"4px",fontSize:13}}>{grandTotal}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",padding:"4px"}}>
                {Object.values(f1LunchMap).reduce((s,v)=>s+v,0)||"—"}
              </td>
              <td style={{border:"1px solid #ccc"}}></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={{display:"none"}}>{printTable}</div>
    </div>
  );
}

// ============================================================
// UNICHEM Format 1 — Snacks (Breakfast, Evening, Night, Sunday Extra)
// ============================================================

type UnichEmLocation = typeof UNICHEM_LOCATIONS[number];

type SnackRow = {
  id?: number;
  location: string;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  breakfast: number;
  eveningSnacks: number;
  nightSnacks: number;
  sundayExtraSnacks: number;
  remarks: string;
  _dirty?: boolean;
};

function snackRowDefaults(dateStr: string, month: number, year: number, location: string): SnackRow {
  return { location, entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr), breakfast:0, eveningSnacks:0, nightSnacks:0, sundayExtraSnacks:0, remarks:"", _dirty: true };
}

function getDaysInMonth(month: number, year: number): number {
  return new Date(year, month, 0).getDate();
}

function generateMonthRows<T>(month: number, year: number, defaults: (d: string, m: number, y: number) => T): T[] {
  const days = getDaysInMonth(month, year);
  const rows: T[] = [];
  for (let d = 1; d <= days; d++) {
    const dateStr = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    rows.push(defaults(dateStr, month, year));
  }
  return rows;
}

function generateBillingRows<T>(month: number, year: number, defaults: (d: string, m: number, y: number) => T): T[] {
  const { startDate, endDate } = getBillingRange(month, year);
  const rows: T[] = [];
  let cur = new Date(startDate + "T00:00:00");
  const end = new Date(endDate + "T00:00:00");
  while (cur <= end) {
    const d = localDateStr(cur);
    rows.push(defaults(d, cur.getMonth() + 1, cur.getFullYear()));
    cur.setDate(cur.getDate() + 1);
  }
  return rows;
}

function UnichemSnackTab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [location, setLocation] = useState<UnichEmLocation>("Main Plant");
  const [localRows, setLocalRows] = useState<SnackRow[]>([]);
  const importRefSnack = useRef<HTMLInputElement>(null);
  useEffect(() => { setLocalRows([]); }, [month, year, location]);

  const { data: dbRows = [], isLoading, refetch } = useQuery<SnackRow[]>({
    queryKey: ['/api/unichem-snack-entries', month, year, location],
    queryFn: async () => {
      const res = await fetch(`/api/unichem-snack-entries?month=${month}&year=${year}&location=${encodeURIComponent(location)}`, { credentials: "include" });
      const data = await res.json();
      return data.map((r: SnackRow) => { const ed=normDate(r.entryDate); return { ...r, entryDate: ed, weekDay: getWeekDay(ed) }; });
    },
  });

  useEffect(() => {
    if (loadKey > 0) {
      refetch().then(result => {
        const freshRows = (result.data || []) as SnackRow[];
        const generated = generateMonthRows(month, year, (d, m, y) => snackRowDefaults(d, m, y, location));
        const existing = freshRows.reduce((acc: Record<string, SnackRow>, r) => { acc[normDate(r.entryDate)] = r; return acc; }, {});
        setLocalRows(generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate] } : g));
      });
    }
  }, [loadKey]);

  // Always compute the full month grid merged with DB data (auto-load, no Auto-Fill click needed)
  const fullRows = useMemo(() => {
    const generated = generateMonthRows(month, year, (d, m, y) => snackRowDefaults(d, m, y, location));
    const existing = dbRows.reduce((acc: Record<string, SnackRow>, r) => { acc[normDate(r.entryDate)] = r; return acc; }, {});
    return generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate] } : g);
  }, [dbRows, month, year, location]);

  const rows: SnackRow[] = localRows.length > 0 ? localRows : fullRows;

  const createMutation = useMutation({
    mutationFn: async (data: SnackRow) => {
      const res = await fetch('/api/unichem-snack-entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: "include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/unichem-snack-entries', month, year, location] });
      qc.invalidateQueries({ queryKey: ['/api/unichem-snack-entries/yearly-summary'] });
    },
  });
  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await fetch(`/api/unichem-snack-entries/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: "include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/unichem-snack-entries', month, year, location] });
      qc.invalidateQueries({ queryKey: ['/api/unichem-snack-entries/yearly-summary'] });
    },
  });
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await fetch(`/api/unichem-snack-entries/${id}`, { method: 'DELETE', credentials: "include" });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/unichem-snack-entries', month, year, location] });
      qc.invalidateQueries({ queryKey: ['/api/unichem-snack-entries/yearly-summary'] });
    },
  });

  const handleSaveRow = async (idx: number) => {
    const row = rows[idx];
    if (!row.id && !row._dirty) { toast({ title: "No changes to save" }); return; }
    try {
      const { _dirty, id, ...data } = row;
      const saved = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync(row);
      setLocalRows(prev => reconcileSavedEntry(prev, rows, row, saved.id));
      toast({ title: "Row saved" });
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); }
  };

  const handleDeleteRow = async (idx: number) => {
    const row = rows[idx];
    if (!row.id) {
      setLocalRows(prev => { const u = [...prev]; u[idx] = { ...u[idx], breakfast:0, eveningSnacks:0, nightSnacks:0, sundayExtraSnacks:0, remarks:"", _dirty:false }; return u; });
      return;
    }
    try {
      await deleteMutation.mutateAsync(row.id);
      const result = await refetch();
      const freshRows = ((result.data || []) as SnackRow[]).map(r => ({ ...r, entryDate: normDate(r.entryDate), _dirty: false }));
      const generated = generateMonthRows(month, year, (d, m, y) => snackRowDefaults(d, m, y, location));
      const existingMap = freshRows.reduce((acc: Record<string, SnackRow>, r) => { acc[r.entryDate] = r; return acc; }, {});
      setLocalRows(generated.map(g => existingMap[g.entryDate] ? existingMap[g.entryDate] : g));
      toast({ title: "Row deleted" });
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); }
  };

  const syncRows = () => { if (localRows.length === 0) setLocalRows(fullRows); };

  const handleAutoFill = () => {
    const generated = generateMonthRows(month, year, (d, m, y) => snackRowDefaults(d, m, y, location));
    const existing = dbRows.reduce((acc: Record<string, SnackRow>, r) => { acc[normDate(r.entryDate)] = r; return acc; }, {});
    const merged = generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate] } : g);
    setLocalRows(merged);
  };

  const SNACK_COLS = [
    { header: "Date", field: "entryDate" },
    { header: "Day", field: "weekDay" },
    { header: "Breakfast", field: "breakfast" },
    { header: "Evening Snacks", field: "eveningSnacks" },
    { header: "Night Snacks", field: "nightSnacks" },
    { header: "Sunday Extra Snacks", field: "sundayExtraSnacks" },
    { header: "Remarks", field: "remarks" },
  ];

  const handleExportExcelSnack = async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Unichem Snacks");
    const thin = { top:{style:"thin"as const}, bottom:{style:"thin"as const}, left:{style:"thin"as const}, right:{style:"thin"as const} };
    const hdr = ws.addRow(SNACK_COLS.map(c => c.header));
    hdr.eachCell(cell => { cell.font={bold:true,color:{argb:"FFFFFFFF"}}; cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF1A3A5A"}}; cell.border=thin; cell.alignment={horizontal:"center"}; });
    ws.columns = SNACK_COLS.map((_, i) => ({ width: i === 0 ? 14 : i === 6 ? 22 : 16 }));
    rows.forEach(r => {
      const row = ws.addRow(SNACK_COLS.map(c => c.field==="entryDate" ? safeFormat((r as any).entryDate) : ((r as any)[c.field] ?? "")));
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:"center"}; });
    });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a"); a.href=URL.createObjectURL(blob);
    a.download=`Unichem_Snack_${location.replace(/\s+/g,"_")}_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const handleImportExcelSnack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    const mStart = `${year}-${String(month).padStart(2,'0')}-01`;
    const mEnd = `${year}-${String(month).padStart(2,'0')}-${String(getDaysInMonth(month, year)).padStart(2,'0')}`;
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const headers: string[] = [];
      ws.getRow(1).eachCell(cell => headers.push(String(cell.value ?? "")));
      const fieldMap: Record<string, string> = {};
      SNACK_COLS.forEach(c => { const i = headers.indexOf(c.header); if(i>=0) fieldMap[i]=c.field; });
      const imported: SnackRow[] = [];
      ws.eachRow((row, ri) => {
        if (ri === 1) return;
        const r: any = { month, year, location, weekDay:"", _dirty:true, breakfast:0, eveningSnacks:0, nightSnacks:0, sundayExtraSnacks:0, remarks:"" };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci-1]; if (!f) return;
          const v = cell.value;
          r[f] = (f==="entryDate"||f==="weekDay"||f==="remarks") ? String(v??"") : (parseInt(String(v||0))||0);
        });
        if (!r.entryDate) return;
        r.entryDate = normDate(r.entryDate);
        if (!r.weekDay) r.weekDay = getWeekDay(r.entryDate);
        imported.push(r as SnackRow);
      });
      const mismatch = imported.filter(r => r.entryDate < mStart || r.entryDate > mEnd);
      if (mismatch.length > 0) {
        toast({ title:"Date Mismatch — Import Cancelled", description:`File has dates outside ${MONTHS[month-1]} ${year}. Select the correct month and retry.`, variant:"destructive" });
        return;
      }
      setLocalRows(imported);
      toast({ title:`Imported ${imported.length} rows`, description:"Review and click Save All to persist." });
    } catch(err:any) {
      toast({ title:"Import Failed", description:err.message, variant:"destructive" });
    }
  };

  const handleDeleteAllSnack = async () => {
    const toDelete = rows.filter(r => r.id);
    if (!toDelete.length) { toast({ title: "Nothing to delete", description: "No saved records for this month." }); return; }
    if (!window.confirm(`Delete all ${toDelete.length} saved records for this month? This cannot be undone.`)) return;
    for (const row of toDelete) await deleteMutation.mutateAsync(row.id!);
    setLocalRows(generateMonthRows(month, year, (d, m, y) => snackRowDefaults(d, m, y, location)).map(r => ({ ...r, _dirty: false })));
    toast({ title: `Deleted ${toDelete.length} records` });
  };

  const handleResetSnack = () => {
    if (!window.confirm("Reset all entries to blank? Unsaved changes will be lost.")) return;
    setLocalRows(generateMonthRows(month, year, (d, m, y) => snackRowDefaults(d, m, y, location)).map(r => ({ ...r, _dirty: false })));
  };

  const handleCellChange = (idx: number, field: keyof SnackRow, value: string) => {
    syncRows();
    setLocalRows(prev => {
      const updated = [...prev];
      const row = { ...updated[idx] };
      if (field === 'remarks') (row as any)[field] = value;
      else (row as any)[field] = parseInt(value) || 0;
      row._dirty = true;
      updated[idx] = row;
      return updated;
    });
  };

  // Enter → next row (same column); Tab → next column (browser default)
  const handleEnterKey = (e: React.KeyboardEvent<HTMLInputElement>, colIdx: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const tbody = (e.target as HTMLElement).closest('tbody');
      if (!tbody) return;
      const allRows = Array.from(tbody.querySelectorAll('tr'));
      const currentTr = (e.target as HTMLElement).closest('tr');
      const rowIdx = allRows.indexOf(currentTr as HTMLTableRowElement);
      const nextTr = allRows[rowIdx + 1];
      if (nextTr) {
        const inputs = Array.from(nextTr.querySelectorAll('input:not([readonly])')) as HTMLInputElement[];
        if (inputs[colIdx]) inputs[colIdx].focus();
        else if (inputs[0]) inputs[0].focus();
      }
    }
  };

  const handleSaveAll = async () => {
    const dirty = rows.filter(r => r._dirty);
    if (!dirty.length) { toast({ title: "Nothing to save" }); return; }
    let saved = 0;
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      if (!row._dirty) continue;
      try {
        const { _dirty, id, ...data } = row;
        const result = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync(row);
        setLocalRows(prev => reconcileSavedEntry(prev, rows, row, result.id));
        saved++;
      } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); return; }
    }
    toast({ title: `Saved ${saved} rows` });
  };

  const handlePrintAllLocations = async (mode: DateEntryPrintMode) => {
    const monthLabel = `${MONTHS[month-1]} - ${year}`;
    const win = openDateEntryPrintWindow('width=900,height=700');
    if (!win) return;

    try {
      // Fetch snack + lunch + dinner data for all locations in parallel
      const fetches = UNICHEM_LOCATIONS.flatMap(loc => [
        fetch(`/api/unichem-snack-entries?month=${month}&year=${year}&location=${encodeURIComponent(loc)}`, { credentials: "include" }).then(r => r.json()),
        fetch(`/api/unichem-lunch-entries?month=${month}&year=${year}&location=${encodeURIComponent(loc)}&mealType=lunch`, { credentials: "include" }).then(r => r.json()),
        fetch(`/api/unichem-lunch-entries?month=${month}&year=${year}&location=${encodeURIComponent(loc)}&mealType=dinner`, { credentials: "include" }).then(r => r.json()),
      ]);
      const results = await Promise.all(fetches);

      // results order: [main-snack, main-lunch, main-dinner, unit2-snack, unit2-lunch, unit2-dinner, coe-snack, coe-lunch, coe-dinner]
      const rows: { location: string; breakfast: number; eveningSnacks: number; nightSnacks: number; sundayExtra: number; billQtyLunch: number; billQtyDinner: number }[] = [];

      UNICHEM_LOCATIONS.forEach((loc, i) => {
        const snackData: any[] = results[i * 3] || [];
        const lunchData: any[] = results[i * 3 + 1] || [];
        const dinnerData: any[] = results[i * 3 + 2] || [];

        // Build lunch billQty map (date → billQty) to resolve Sunday Extra
        const lunchMap: Record<string, number> = {};
        lunchData.forEach((r: any) => { lunchMap[normDate(r.entryDate)] = r.billQty || 0; });

        let breakfast = 0, eveningSnacks = 0, nightSnacks = 0, sundayExtra = 0;
        snackData.forEach((r: any) => {
          const d = normDate(r.entryDate);
          breakfast += r.breakfast || 0;
          eveningSnacks += r.eveningSnacks || 0;
          nightSnacks += r.nightSnacks || 0;
          if (isSunday(d)) sundayExtra += r.sundayExtraSnacks || 0;
        });
        const billQtyLunch = lunchData.reduce((s: number, r: any) => s + (r.billQty || 0), 0);
        const billQtyDinner = dinnerData.reduce((s: number, r: any) => s + (r.billQty || 0), 0);

        rows.push({ location: loc, breakfast, eveningSnacks, nightSnacks, sundayExtra, billQtyLunch, billQtyDinner });
      });

      const tableStyle = `border-collapse:collapse;width:100%;font-size:11pt;`;
      const thStyle = `border:1px solid #000;padding:6px 10px;text-align:center;font-weight:bold;background:#a8d8ea;`;
      const tdStyle = `border:1px solid #000;padding:5px 10px;text-align:center;`;
      const tdLocStyle = `border:1px solid #000;padding:5px 10px;text-align:left;font-weight:bold;`;
      const totalRow = {
        breakfast: rows.reduce((s, r) => s + r.breakfast, 0),
        eveningSnacks: rows.reduce((s, r) => s + r.eveningSnacks, 0),
        nightSnacks: rows.reduce((s, r) => s + r.nightSnacks, 0),
        sundayExtra: rows.reduce((s, r) => s + r.sundayExtra, 0),
        billQtyLunch: rows.reduce((s, r) => s + r.billQtyLunch, 0),
        billQtyDinner: rows.reduce((s, r) => s + r.billQtyDinner, 0),
      };

      // Rates per item
      const RATES = { breakfast: 15, eveningSnacks: 15, nightSnacks: 15, sundayExtra: 10, billQtyLunch: 58, billQtyDinner: 58 };
      const fmt = (n: number) => n ? `₹ ${n.toLocaleString('en-IN')}` : "";

      const amtRows = rows.map(r => {
        const bf = r.breakfast * RATES.breakfast;
        const ev = r.eveningSnacks * RATES.eveningSnacks;
        const ni = r.nightSnacks * RATES.nightSnacks;
        const su = r.sundayExtra * RATES.sundayExtra;
        const lu = r.billQtyLunch * RATES.billQtyLunch;
        const di = r.billQtyDinner * RATES.billQtyDinner;
        return { location: r.location, breakfast: bf, eveningSnacks: ev, nightSnacks: ni, sundayExtra: su, billQtyLunch: lu, billQtyDinner: di, rowTotal: bf + ev + ni + su + lu + di };
      });
      const amtTotal = {
        breakfast: amtRows.reduce((s, r) => s + r.breakfast, 0),
        eveningSnacks: amtRows.reduce((s, r) => s + r.eveningSnacks, 0),
        nightSnacks: amtRows.reduce((s, r) => s + r.nightSnacks, 0),
        sundayExtra: amtRows.reduce((s, r) => s + r.sundayExtra, 0),
        billQtyLunch: amtRows.reduce((s, r) => s + r.billQtyLunch, 0),
        billQtyDinner: amtRows.reduce((s, r) => s + r.billQtyDinner, 0),
        rowTotal: amtRows.reduce((s, r) => s + r.rowTotal, 0),
      };
      const grandTotalAmt = amtTotal.rowTotal;
      const gstAmt = Math.round(grandTotalAmt * 0.05);
      const grandTotalWithGst = grandTotalAmt + gstAmt;

      const colHdr = (label: string, bg?: string) => `<th style="${thStyle}${bg||''}">${label}</th>`;
      const tdAmt = (v: number) => `<td style="${tdStyle}">${fmt(v)}</td>`;

      const visible = (['breakfast', 'eveningSnacks', 'nightSnacks', 'sundayExtra', 'billQtyLunch', 'billQtyDinner'] as const)
        .map(key => hasColumnData(rows.map(r => r[key])));
      const shown = visible.filter(Boolean).length;
      // Title, GST and grand total rows span columns, so only column rows are targeted.
      const hideCss = hiddenColumnCss('.uni-qty thead tr:last-child', visible)
        + hiddenColumnCss('.uni-qty tbody tr', visible)
        + hiddenColumnCss('.uni-amt thead tr:nth-child(n+2)', visible, 1, 1)
        + hiddenColumnCss('.uni-amt tbody tr:not(:nth-last-child(-n+2))', visible, 1, 1);

      const html = `<html><head><title>Unichem All Locations Summary - ${monthLabel}</title>
        <style>${hideCss}@media print{body{margin:10mm;} @page{size:A4 landscape;}}</style></head>
        <body style="font-family:Arial,sans-serif;padding:20px;">

          <!-- Table 1: Quantity Summary -->
          <table class="uni-qty" style="${tableStyle}margin-bottom:30px;">
            <thead>
              <tr><th colspan="${shown + 1}" style="border:1px solid #000;padding:8px;text-align:center;font-size:14pt;font-weight:bold;background:#fff;">DJ Hospitality &amp; Facility Management Pvt Ltd.</th></tr>
              <tr><th colspan="${shown + 1}" style="border:1px solid #000;padding:6px;text-align:center;font-size:11pt;background:#fff;">Monthly Quantity Summary – Unichem Laboratories Ltd – ${monthLabel}</th></tr>
              <tr>
                ${colHdr("Location","background:#fce4d6;")}
                ${colHdr("Breakfast")}${colHdr("Evening Snacks")}${colHdr("Night Snacks")}${colHdr("Sunday Extra Snacks")}
                ${colHdr("Bill Qty Lunch","background:#c6efce;")}${colHdr("Bill Qty Dinner","background:#c6efce;")}
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => `<tr>
                <td style="${tdLocStyle}">${r.location}</td>
                <td style="${tdStyle}">${r.breakfast || ""}</td>
                <td style="${tdStyle}">${r.eveningSnacks || ""}</td>
                <td style="${tdStyle}">${r.nightSnacks || ""}</td>
                <td style="${tdStyle}">${r.sundayExtra || ""}</td>
                <td style="${tdStyle}">${r.billQtyLunch || ""}</td>
                <td style="${tdStyle}">${r.billQtyDinner || ""}</td>
              </tr>`).join('')}
              <tr style="font-weight:bold;background:#e0e0e0;">
                <td style="${tdLocStyle}">Total</td>
                <td style="${tdStyle}">${totalRow.breakfast || ""}</td>
                <td style="${tdStyle}">${totalRow.eveningSnacks || ""}</td>
                <td style="${tdStyle}">${totalRow.nightSnacks || ""}</td>
                <td style="${tdStyle}">${totalRow.sundayExtra || ""}</td>
                <td style="${tdStyle}">${totalRow.billQtyLunch || ""}</td>
                <td style="${tdStyle}">${totalRow.billQtyDinner || ""}</td>
              </tr>
            </tbody>
          </table>

          <!-- Table 2: Bill Amount Summary -->
          <table class="uni-amt" style="${tableStyle}">
            <thead>
              <tr><th colspan="${shown + 2}" style="border:1px solid #000;padding:6px;text-align:center;font-size:11pt;background:#fff;">Bill Amount Summary – Unichem Laboratories Ltd – ${monthLabel}</th></tr>
              <tr>
                ${colHdr("Location","background:#fce4d6;")}
                ${colHdr("Breakfast")}${colHdr("Evening Snacks")}${colHdr("Night Snacks")}${colHdr("Sunday Extra Snacks")}
                ${colHdr("Bill Qty Lunch","background:#c6efce;")}${colHdr("Bill Qty Dinner","background:#c6efce;")}
                ${colHdr("Total","background:#ffe0b2;")}
              </tr>
              <tr style="background:#fff9c4;">
                <td style="${tdLocStyle}">Rate</td>
                <td style="${tdStyle}">₹ ${RATES.breakfast}</td>
                <td style="${tdStyle}">₹ ${RATES.eveningSnacks}</td>
                <td style="${tdStyle}">₹ ${RATES.nightSnacks}</td>
                <td style="${tdStyle}">₹ ${RATES.sundayExtra}</td>
                <td style="${tdStyle}">₹ ${RATES.billQtyLunch}</td>
                <td style="${tdStyle}">₹ ${RATES.billQtyDinner}</td>
                <td style="${tdStyle}"></td>
              </tr>
            </thead>
            <tbody>
              ${amtRows.map(r => `<tr>
                <td style="${tdLocStyle}">${r.location}</td>
                ${tdAmt(r.breakfast)}${tdAmt(r.eveningSnacks)}${tdAmt(r.nightSnacks)}${tdAmt(r.sundayExtra)}${tdAmt(r.billQtyLunch)}${tdAmt(r.billQtyDinner)}
                <td style="${tdStyle}font-weight:bold;">${fmt(r.rowTotal)}</td>
              </tr>`).join('')}
              <tr style="font-weight:bold;background:#e0e0e0;">
                <td style="${tdLocStyle}">Total</td>
                ${tdAmt(amtTotal.breakfast)}${tdAmt(amtTotal.eveningSnacks)}${tdAmt(amtTotal.nightSnacks)}${tdAmt(amtTotal.sundayExtra)}${tdAmt(amtTotal.billQtyLunch)}${tdAmt(amtTotal.billQtyDinner)}
                <td style="${tdStyle}font-weight:bold;">${fmt(amtTotal.rowTotal)}</td>
              </tr>
              <tr style="font-weight:bold;background:#fff9c4;">
                <td style="${tdLocStyle}" colspan="${shown + 1}">GST @ 5%</td>
                <td style="${tdStyle}">${fmt(gstAmt)}</td>
              </tr>
              <tr style="font-weight:bold;background:#c6efce;">
                <td style="${tdLocStyle}" colspan="${shown + 1}">Grand Total</td>
                <td style="${tdStyle}">${fmt(grandTotalWithGst)}</td>
              </tr>
            </tbody>
          </table>


        </body></html>`;

      writeDateEntryPrint(win, html, mode);

    } catch (err: any) {
      win.close();
      toast({ title: "Print Failed", description: err.message, variant: "destructive" });
    }
  };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const monthLabel = `${MONTHS[month-1]} - ${year}`;
    const locationLabel = location;
    const win = openDateEntryPrintWindow('width=900,height=700');
    if (!win) return;

    const tableStyle = `border-collapse:collapse;width:100%;font-size:11pt;`;
    const thStyle = `border:1px solid #000;padding:5px 8px;text-align:center;font-weight:bold;`;
    const tdStyle = `border:1px solid #000;padding:4px 8px;text-align:center;`;
    const hdrBg = `background:#a8d8ea;`;
    const altBg = `background:#fce4d6;`;

    const makeTable = (title: string, allCols: string[], allDataFn: (r: SnackRow) => (string|number)[]) => {
      const matrix = rows.map(allDataFn);
      const keep = allCols.map((_, i) => i).filter(i => hasColumnData(matrix.map(values => values[i])));
      const cols = keep.map(i => allCols[i]);
      const dataFn = (r: SnackRow) => { const values = allDataFn(r); return keep.map(i => values[i]); };
      const showRemarks = rows.some(r => r.remarks);
      const span = cols.length + (showRemarks ? 3 : 2);
      return `
      <div style="margin-bottom:30px">
        <table style="${tableStyle}">
          <thead>
            <tr><th colspan="${span}" style="${thStyle}background:#fff;font-size:13pt;">DJ Hospitality &amp; Facility Management Pvt Ltd.</th></tr>
            <tr><th colspan="${span}" style="${thStyle}background:#fff;">Number of ${title} plate Per Day to Unichem Laboratories Ltd - ${locationLabel} - ${monthLabel}</th></tr>
            <tr>
              <th style="${thStyle}${altBg}">Date</th>
              <th style="${thStyle}${altBg}">Days</th>
              ${cols.map(c=>`<th style="${thStyle}${hdrBg}">${c}</th>`).join('')}
              ${showRemarks ? `<th style="${thStyle}${altBg}">Remarks</th>` : ''}
            </tr>
          </thead>
          <tbody>
            ${rows.map(r => {
              const vals = dataFn(r);
              const sunBg = isSunday(r.entryDate) ? 'background:#ffd6d6;' : '';
              return `<tr style="${sunBg}">
                <td style="${tdStyle}">${safeFormat(r.entryDate)}</td>
                <td style="${tdStyle}">${r.weekDay||getWeekDay(r.entryDate)}</td>
                ${vals.map(v=>`<td style="${tdStyle}">${v||""}</td>`).join('')}
                ${showRemarks ? `<td style="${tdStyle}">${r.remarks||""}</td>` : ''}
              </tr>`;
            }).join('')}
            <tr style="font-weight:bold;background:#e0e0e0">
              <td style="${tdStyle}" colspan="2">Total</td>
              ${cols.map((_,ci) => {
                const sum = rows.reduce((s,r) => {
                  const vals = dataFn(r);
                  return s + (Number(vals[ci])||0);
                },0);
                return `<td style="${tdStyle}">${sum}</td>`;
              }).join('')}
              ${showRemarks ? `<td style="${tdStyle}"></td>` : ''}
            </tr>
          </tbody>
        </table>
      </div>`;
    };

    const totalBfEv = rows.reduce((s,r) => s + (r.breakfast||0) + (r.eveningSnacks||0), 0);
    const totalNightPrint = rows.reduce((s,r) => s + (r.nightSnacks||0), 0);
    const totalSundayPrint = rows.reduce((s,r) => s + (isSunday(r.entryDate) ? (r.sundayExtraSnacks || 0) : 0), 0);

    const bfEvSection = totalBfEv > 0 ? makeTable("Breakfast &amp; Evening Snacks",
      ["Breakfast","Evening<br>Snacks"],
      r => [r.breakfast||0, r.eveningSnacks||0]) : "";

    const nightSection = totalNightPrint > 0 ? makeTable("Night Snacks",
      ["Night Snacks"],
      r => [r.nightSnacks||0]) : "";

    const sundaySection = totalSundayPrint > 0 ? makeTable("Sunday Extra Snacks",
      ["Sunday Extra<br>Snacks"],
      r => [isSunday(r.entryDate) ? (r.sundayExtraSnacks || "") : ""]) : "";

    const allSections = bfEvSection + nightSection + sundaySection;
    if (!allSections) {
      win.close();
      toast({ title: "Nothing to Print", description: "No snack data found for this month and location.", variant: "destructive" });
      return;
    }

    writeDateEntryPrint(win, `<html><head><title>Unichem Snacks - ${locationLabel} - ${monthLabel}</title>
      <style>@media print{body{margin:10mm;}}</style></head>
      <body style="font-family:Arial,sans-serif;padding:20px;">
        ${allSections}

      </body></html>`, mode);

  };

  const totalBreakfast = rows.reduce((s,r)=>s+(r.breakfast||0),0);
  const totalEvening = rows.reduce((s,r)=>s+(r.eveningSnacks||0),0);
  const totalNight = rows.reduce((s,r)=>s+(r.nightSnacks||0),0);
  const totalSunday = rows.reduce((s,r) => s + (r.sundayExtraSnacks||0), 0);

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 mb-4">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-muted-foreground whitespace-nowrap">Location:</label>
          <Select value={location} onValueChange={(v) => setLocation(v as UnichEmLocation)}>
            <SelectTrigger className="flex-1 sm:w-44 h-9" data-testid="select-unichem-location-snack">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNICHEM_LOCATIONS.map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" variant="outline" onClick={handleAutoFill} className="h-9 flex-1 sm:flex-none" data-testid="btn-unichem-autofill-snack">
            <Plus className="w-3.5 h-3.5 mr-1" /> Auto-Fill Month
          </Button>
          <Button size="sm" onClick={handleSaveAll} disabled={createMutation.isPending || updateMutation.isPending} className="h-9 flex-1 sm:flex-none" data-testid="btn-unichem-save-snack">
            <Save className="w-3.5 h-3.5 mr-1" /> Save All
          </Button>
          <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-9 flex-1 sm:flex-none" data-testid="btn-unichem-print-snack">
            <Printer className="w-3.5 h-3.5 mr-1" /> Print
          </Button>
          <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrintAllLocations)} className="h-9 flex-1 sm:flex-none text-purple-700 border-purple-300 hover:bg-purple-50" data-testid="btn-unichem-print-all-locations">
            <Printer className="w-3.5 h-3.5 mr-1" /> All Locations Summary
          </Button>
          <Button size="sm" variant="outline" onClick={handleExportExcelSnack} className="h-9 flex-1 sm:flex-none text-green-700 border-green-300 hover:bg-green-50" data-testid="btn-unichem-export-snack">
            <FileDown className="w-3.5 h-3.5 mr-1" /> Export Excel
          </Button>
          <Button size="sm" variant="outline" onClick={() => importRefSnack.current?.click()} className="h-9 flex-1 sm:flex-none text-blue-700 border-blue-300 hover:bg-blue-50" data-testid="btn-unichem-import-snack">
            <FileUp className="w-3.5 h-3.5 mr-1" /> Import Excel
          </Button>
          <input ref={importRefSnack} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcelSnack} />
          <Button size="sm" variant="outline" onClick={handleResetSnack} className="h-9 flex-1 sm:flex-none text-red-600 border-red-300 hover:bg-red-50" data-testid="btn-unichem-reset-snack">
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reset
          </Button>
          <Button size="sm" variant="outline" onClick={handleDeleteAllSnack} className="h-9 flex-1 sm:flex-none text-red-700 border-red-500 hover:bg-red-100" disabled={deleteMutation.isPending} data-testid="btn-unichem-delete-all-snack">
            <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete All
          </Button>
        </div>
      </div>
      {isLoading ? <div className="py-8 text-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin inline mr-2"/>Loading...</div> : (<>
        {/* ── Mobile Card View ── */}
        <div className="block md:hidden space-y-2">
          {rows.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">No data loaded yet for {MONTHS[month-1]} {year}</div>
          ) : rows.map((row, idx) => {
            const isSun = isSunday(row.entryDate);
            const cardBg = isSun ? "bg-amber-50 border-amber-300 dark:bg-amber-900/20" : "bg-white dark:bg-gray-900 border-gray-200";
            const mblFld = (f: keyof SnackRow, label: string) => (
              <div className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                <span className="text-xs text-gray-400 mb-1">{label}</span>
                <input type="number" min={0} inputMode="numeric" value={(row as any)[f]||""}
                  onChange={e=>handleCellChange(idx,f,e.target.value)}
                  className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:38,padding:"4px 2px"}}/>
              </div>
            );
            return (
              <div key={idx} className={`border rounded-xl p-3 shadow-sm ${cardBg} ${row._dirty?"ring-2 ring-yellow-300":""}`}>
                <div className="flex items-center gap-2 mb-2.5">
                  <span className="text-xs font-bold text-gray-400 shrink-0">#{idx+1}</span>
                  <span className="flex-1 text-sm font-semibold">{safeFormat(row.entryDate)}</span>
                  <span className="text-xs font-semibold bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded px-2 py-1 shrink-0">{row.weekDay||getWeekDay(row.entryDate)}</span>
                  {row._dirty && <span className="text-orange-500 font-bold text-xs shrink-0">●</span>}
                </div>
                <div className="mb-2">
                  <div className="text-xs font-semibold text-gray-500 mb-1 bg-blue-50 dark:bg-blue-900/20 rounded px-2 py-0.5">🌅 Morning / Evening / Night</div>
                  <div className="grid grid-cols-3 gap-1">
                    {mblFld('breakfast','Breakfast')}
                    {mblFld('eveningSnacks','Evening')}
                    {mblFld('nightSnacks','Night')}
                  </div>
                </div>
                <div className="mb-3">
                  <div className="text-xs font-semibold text-gray-500 mb-1 bg-red-50 dark:bg-red-900/20 rounded px-2 py-0.5">☀ Sunday Extra</div>
                  <div className="grid grid-cols-1 gap-1">
                    <div className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">Sun Extra</span>
                      <input type="number" min={0} inputMode="numeric" value={row.sundayExtraSnacks||""}
                        onChange={e=>handleCellChange(idx,'sundayExtraSnacks',e.target.value)}
                        className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:38,padding:"4px 2px"}}/>
                    </div>
                    <div className="flex flex-col bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">Remarks</span>
                      <input type="text" value={row.remarks||""} onChange={e=>handleCellChange(idx,'remarks',e.target.value)}
                        className="w-full border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:bg-gray-900 dark:text-white px-2" style={{minHeight:38}}/>
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={()=>handleSaveRow(idx)} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-1.5">
                    <Save className="w-4 h-4"/>Save
                  </button>
                  <button onClick={()=>handleDeleteRow(idx)} className="bg-red-500 hover:bg-red-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-center">
                    <Trash2 className="w-4 h-4"/>
                  </button>
                </div>
              </div>
            );
          })}
          {rows.length > 0 && (
            <div className="border rounded-xl overflow-hidden shadow-sm">
              <div className="bg-slate-700 text-white px-3 py-2 text-sm font-bold">Totals</div>
              <div className="grid grid-cols-2 divide-x divide-y">
                {[["Breakfast",totalBreakfast],["Evening",totalEvening],["Night",totalNight],["Sun Extra",totalSunday]].map(([label,val])=>(
                  <div key={label as string} className="flex justify-between items-center px-3 py-2 text-sm">
                    <span className="text-gray-600">{label}</span>
                    <span className="font-semibold">{val}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        {/* ── Desktop Table View ── */}
        <div className="hidden md:block overflow-x-auto rounded-lg border">
          <table className="text-xs border-collapse" style={{minWidth:'560px'}}>
            <thead>
              <tr className="bg-muted/50">
                <th className="border px-2 py-2 text-center font-semibold min-w-[82px] sticky left-0 z-10 bg-muted/80">Date</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[42px] sticky left-[82px] z-10 bg-muted/80">Day</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[72px] bg-blue-50 dark:bg-blue-950/20">Breakfast</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[78px] bg-blue-50 dark:bg-blue-950/20">Evening</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[72px] bg-blue-50 dark:bg-blue-950/20">Night</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[90px] bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300">Sun Extra <span className="text-[9px] font-normal block">(auto F2)</span></th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[110px]">Remarks</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[70px]">Act</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={8} className="border py-6 text-center text-muted-foreground">No data loaded yet for {MONTHS[month-1]} {year}</td></tr>
              ) : rows.map((row, idx) => {
                const isSun = isSunday(row.entryDate);
                const rowBg = isSun ? "bg-red-100 dark:bg-red-950/30" : idx%2===0 ? "bg-white dark:bg-transparent" : "bg-muted/10";
                return (
                  <tr key={idx} className={`${rowBg} ${row._dirty?"ring-1 ring-inset ring-yellow-300":""}`}>
                    <td className={`border px-1 py-0.5 text-center font-medium text-[11px] sticky left-0 z-10 ${isSun?"bg-red-100 dark:bg-red-950/30":idx%2===0?"bg-white dark:bg-gray-900":"bg-gray-50 dark:bg-gray-800/50"}`}>{safeFormat(row.entryDate)}</td>
                    <td className={`border px-1 py-0.5 text-center text-[11px] sticky left-[82px] z-10 ${isSun?"bg-red-100 dark:bg-red-950/30":idx%2===0?"bg-white dark:bg-gray-900":"bg-gray-50 dark:bg-gray-800/50"}`}>{row.weekDay||getWeekDay(row.entryDate)}</td>
                    <td className="border p-0 bg-blue-50/50 dark:bg-blue-950/10">
                      <input type="number" inputMode="numeric" min="0" value={row.breakfast||""} onChange={e=>handleCellChange(idx,'breakfast',e.target.value)} onKeyDown={e=>handleEnterKey(e,0)}
                        className="w-full text-center bg-transparent outline-none text-xs py-2.5 sm:py-1.5 focus:bg-white dark:focus:bg-gray-800 rounded" style={{minHeight:'36px'}} data-testid={`snack-bf-${idx}`}/>
                    </td>
                    <td className="border p-0 bg-blue-50/50 dark:bg-blue-950/10">
                      <input type="number" inputMode="numeric" min="0" value={row.eveningSnacks||""} onChange={e=>handleCellChange(idx,'eveningSnacks',e.target.value)} onKeyDown={e=>handleEnterKey(e,1)}
                        className="w-full text-center bg-transparent outline-none text-xs py-2.5 sm:py-1.5 focus:bg-white dark:focus:bg-gray-800 rounded" style={{minHeight:'36px'}} data-testid={`snack-ev-${idx}`}/>
                    </td>
                    <td className="border p-0 bg-blue-50/50 dark:bg-blue-950/10">
                      <input type="number" inputMode="numeric" min="0" value={row.nightSnacks||""} onChange={e=>handleCellChange(idx,'nightSnacks',e.target.value)} onKeyDown={e=>handleEnterKey(e,2)}
                        className="w-full text-center bg-transparent outline-none text-xs py-2.5 sm:py-1.5 focus:bg-white dark:focus:bg-gray-800 rounded" style={{minHeight:'36px'}} data-testid={`snack-night-${idx}`}/>
                    </td>
                    <td className="border p-0 bg-red-50/80 dark:bg-red-950/20">
                      <input type="number" inputMode="numeric" min="0" value={row.sundayExtraSnacks||""} onChange={e=>handleCellChange(idx,'sundayExtraSnacks',e.target.value)} onKeyDown={e=>handleEnterKey(e,3)}
                        className="w-full text-center bg-transparent outline-none text-xs py-2.5 sm:py-1.5 focus:bg-white dark:focus:bg-gray-800 rounded" style={{minHeight:'36px'}} data-testid={`snack-sun-${idx}`}/>
                    </td>
                    <td className="border p-0">
                      <input type="text" value={row.remarks||""} onChange={e=>handleCellChange(idx,'remarks',e.target.value)} onKeyDown={e=>handleEnterKey(e,4)}
                        className="w-full bg-transparent outline-none text-xs py-2.5 sm:py-1.5 focus:bg-white dark:focus:bg-gray-800 rounded px-1" style={{minHeight:'36px'}} data-testid={`snack-remarks-${idx}`}/>
                    </td>
                    <td className="border px-1 py-0.5 text-center">
                      <div className="flex gap-1 justify-center">
                        <button onClick={()=>handleSaveRow(idx)} title="Save row" className="p-1 rounded text-green-600 hover:bg-green-50 dark:hover:bg-green-900/30" data-testid={`snack-save-${idx}`}>
                          <Save className="w-3.5 h-3.5"/>
                        </button>
                        <button onClick={()=>handleDeleteRow(idx)} title="Delete row" className="p-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30" data-testid={`snack-delete-${idx}`}>
                          <Trash2 className="w-3.5 h-3.5"/>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {rows.length > 0 && (
                <tr className="bg-muted font-semibold text-xs">
                  <td colSpan={2} className="border px-2 py-2 text-center sticky left-0 bg-muted z-10">Total</td>
                  <td className="border px-2 py-2 text-center text-blue-700 dark:text-blue-300">{totalBreakfast}</td>
                  <td className="border px-2 py-2 text-center text-blue-700 dark:text-blue-300">{totalEvening}</td>
                  <td className="border px-2 py-2 text-center text-blue-700 dark:text-blue-300">{totalNight}</td>
                  <td className="border px-2 py-2 text-center text-blue-700 dark:text-blue-300">{totalSunday}</td>
                  <td className="border px-2 py-2"></td>
                  <td className="border px-2 py-2"></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </>)}
    </div>
  );
}

// ============================================================
// UNICHEM Format 2 — Lunch & Dinner
// ============================================================

type LunchRow = {
  id?: number;
  location: string;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  mealType: string;
  orderQty: number;
  actual: number;
  total: number;
  billQty: number;
  _dirty?: boolean;
};

function unichEmLunchRowDefaults(dateStr: string, month: number, year: number, location: string, mealType: string): LunchRow {
  return { location, entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr), mealType, orderQty:0, actual:0, total:0, billQty:0, _dirty: true };
}

function UnichemMealSubTab({ month, year, location, mealType, loadKey = 0, plateRate = 0, canEdit = true }: { month: number; year: number; location: string; mealType: 'lunch'|'dinner'; loadKey?: number; plateRate?: number; canEdit?: boolean }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const blockedEdit = () => toast({ title: 'Not allowed', description: 'Only an admin can edit previous months.', variant: 'destructive' });
  const [localRows, setLocalRows] = useState<LunchRow[]>([]);
  const importRefMeal = useRef<HTMLInputElement>(null);
  useEffect(() => { setLocalRows([]); }, [month, year, location, mealType]);

  const { data: dbRows = [], isLoading, refetch } = useQuery<LunchRow[]>({
    queryKey: ['/api/unichem-lunch-entries', month, year, location, mealType],
    queryFn: async () => {
      const res = await fetch(`/api/unichem-lunch-entries?month=${month}&year=${year}&location=${encodeURIComponent(location)}&mealType=${mealType}`, { credentials: "include" });
      const data = await res.json();
      return data.map((r: LunchRow) => { const ed=normDate(r.entryDate); return { ...r, entryDate: ed, weekDay: getWeekDay(ed), mealType: r.mealType || mealType }; });
    },
  });

  useEffect(() => {
    if (loadKey > 0) {
      refetch().then(result => {
        const freshRows = (result.data || []) as LunchRow[];
        const generated = generateMonthRows(month, year, (d, m, y) => unichEmLunchRowDefaults(d, m, y, location, mealType));
        const existing = freshRows.reduce((acc: Record<string, LunchRow>, r) => { acc[normDate(r.entryDate)] = r; return acc; }, {});
        setLocalRows(generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g));
      });
    }
  }, [loadKey]);

  // Always compute the full month grid merged with DB data (auto-load, no Auto-Fill click needed)
  const fullRows = useMemo(() => {
    const generated = generateMonthRows(month, year, (d, m, y) => unichEmLunchRowDefaults(d, m, y, location, mealType));
    const existing = dbRows.reduce((acc: Record<string, LunchRow>, r) => { acc[normDate(r.entryDate)] = r; return acc; }, {});
    return generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g);
  }, [dbRows, month, year, location, mealType]);

  const rows: LunchRow[] = localRows.length > 0 ? localRows : fullRows;

  const createMutation = useMutation({
    mutationFn: async (data: LunchRow) => {
      const res = await fetch('/api/unichem-lunch-entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: "include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/unichem-lunch-entries', month, year, location, mealType] });
      qc.invalidateQueries({ queryKey: ['/api/unichem-lunch-entries/yearly-summary'] });
    },
  });
  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await fetch(`/api/unichem-lunch-entries/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: "include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/unichem-lunch-entries', month, year, location, mealType] });
      qc.invalidateQueries({ queryKey: ['/api/unichem-lunch-entries/yearly-summary'] });
    },
  });
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await fetch(`/api/unichem-lunch-entries/${id}`, { method: 'DELETE', credentials: "include" });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/api/unichem-lunch-entries', month, year, location, mealType] });
      qc.invalidateQueries({ queryKey: ['/api/unichem-lunch-entries/yearly-summary'] });
    },
  });

  const handleSaveRow = async (idx: number) => {
    if (!canEdit) { blockedEdit(); return; }
    const row = rows[idx];
    if (!row.id && (row.orderQty||0) === 0 && (row.actual||0) === 0) {
      toast({ title: "Nothing to save", description: "Enter a quantity first." });
      return;
    }
    try {
      const { _dirty, id, ...data } = row;
      const saved = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync({ ...row, mealType });
      setLocalRows(prev => reconcileSavedEntry(prev, rows, row, saved.id));
      toast({ title: "Row saved" });
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); }
  };

  const handleDeleteRow = async (idx: number) => {
    if (!canEdit) { blockedEdit(); return; }
    const row = rows[idx];
    if (!row.id) {
      setLocalRows(prev => { const u = [...prev]; u[idx] = { ...u[idx], orderQty:0, actual:0, total:0, billQty:0, _dirty:false }; return u; });
      return;
    }
    try {
      await deleteMutation.mutateAsync(row.id);
      const result = await refetch();
      const freshRows = ((result.data || []) as LunchRow[]).map(r => ({ ...r, entryDate: normDate(r.entryDate), _dirty: false }));
      const generated = generateMonthRows(month, year, (d, m, y) => unichEmLunchRowDefaults(d, m, y, location, mealType));
      const existingMap = freshRows.reduce((acc: Record<string, LunchRow>, r) => { acc[r.entryDate] = r; return acc; }, {});
      setLocalRows(generated.map(g => existingMap[g.entryDate] ? existingMap[g.entryDate] : g));
      toast({ title: "Row deleted" });
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); }
  };

  const handleAutoFill = () => {
    if (!canEdit) { blockedEdit(); return; }
    const generated = generateMonthRows(month, year, (d, m, y) => unichEmLunchRowDefaults(d, m, y, location, mealType));
    const existing = dbRows.reduce((acc: Record<string, LunchRow>, r) => { acc[normDate(r.entryDate)] = r; return acc; }, {});
    const merged = generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g);
    setLocalRows(merged);
  };

  const handleCellChange = (idx: number, field: 'orderQty' | 'actual', value: string) => {
    if (!canEdit) return;
    const currentFullRows = fullRows;
    setLocalRows(prev => {
      const base_rows = prev.length > 0 ? prev : currentFullRows;
      const updated = [...base_rows];
      if (!updated[idx]) return prev;
      const base = { ...updated[idx], [field]: parseInt(value)||0, _dirty: true };
      const newOrder = field === 'orderQty' ? (parseInt(value)||0) : (base.orderQty||0);
      const newActual = field === 'actual' ? (parseInt(value)||0) : (base.actual||0);
      base.total = newActual;
      base.billQty = Math.max(newOrder, newActual);
      updated[idx] = base;
      return updated;
    });
  };

  const handleEnterKey = (e: React.KeyboardEvent<HTMLInputElement>, colIdx: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const tbody = (e.target as HTMLElement).closest('tbody');
      if (!tbody) return;
      const allRows = Array.from(tbody.querySelectorAll('tr'));
      const currentTr = (e.target as HTMLElement).closest('tr');
      const rowIdx = allRows.indexOf(currentTr as HTMLTableRowElement);
      const nextTr = allRows[rowIdx + 1];
      if (nextTr) {
        const inputs = Array.from(nextTr.querySelectorAll('input:not([readonly])')) as HTMLInputElement[];
        if (inputs[colIdx]) inputs[colIdx].focus();
        else if (inputs[0]) inputs[0].focus();
      }
    }
  };

  const handleSaveAll = async () => {
    if (!canEdit) { blockedEdit(); return; }
    const dirty = rows.filter(r => r._dirty && (r.id || (r.orderQty||0) > 0 || (r.actual||0) > 0));
    if (!dirty.length) { toast({ title: "Nothing to save" }); return; }
    let saved = 0;
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      if (!dirty.includes(row)) continue;
      try {
        const { _dirty, id, ...data } = row;
        const result = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync({ ...row, mealType });
        setLocalRows(prev => reconcileSavedEntry(prev, rows, row, result.id));
        saved++;
      } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); return; }
    }
    toast({ title: `Saved ${saved} rows` });
  };

  const mealLabel = mealType === 'lunch' ? 'Lunch' : 'Dinner';

  const MEAL_COLS = [
    { header: "Date", field: "entryDate" },
    { header: "Day", field: "weekDay" },
    { header: "Order Qty", field: "orderQty" },
    { header: "Actual", field: "actual" },
    { header: "Total", field: "total" },
    { header: "Bill Qty", field: "billQty" },
  ];

  const handleExportExcelMeal = async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Unichem ${mealLabel}`);
    const thin = { top:{style:"thin"as const}, bottom:{style:"thin"as const}, left:{style:"thin"as const}, right:{style:"thin"as const} };
    const hdr = ws.addRow(MEAL_COLS.map(c => c.header));
    hdr.eachCell(cell => { cell.font={bold:true,color:{argb:"FFFFFFFF"}}; cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF1A3A5A"}}; cell.border=thin; cell.alignment={horizontal:"center"}; });
    ws.columns = MEAL_COLS.map((_, i) => ({ width: i === 0 ? 14 : 12 }));
    rows.forEach(r => {
      const row = ws.addRow(MEAL_COLS.map(c => c.field==="entryDate" ? safeFormat((r as any).entryDate) : ((r as any)[c.field] ?? "")));
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:"center"}; });
    });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a"); a.href=URL.createObjectURL(blob);
    a.download=`Unichem_${mealLabel}_${location.replace(/\s+/g,"_")}_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const handleImportExcelMeal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    if (!canEdit) { blockedEdit(); return; }
    const mStart = `${year}-${String(month).padStart(2,'0')}-01`;
    const mEnd = `${year}-${String(month).padStart(2,'0')}-${String(getDaysInMonth(month, year)).padStart(2,'0')}`;
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const headers: string[] = [];
      ws.getRow(1).eachCell(cell => headers.push(String(cell.value ?? "")));
      const importCols = [
        { header: "Date", field: "entryDate" },
        { header: "Day", field: "weekDay" },
        { header: "Order Qty", field: "orderQty" },
        { header: "Actual", field: "actual" },
        { header: "Total", field: "total" },
        { header: "Bill Qty", field: "billQty" },
      ];
      const fieldMap: Record<string, string> = {};
      importCols.forEach(c => { const i = headers.indexOf(c.header); if(i>=0) fieldMap[i]=c.field; });
      const imported: LunchRow[] = [];
      ws.eachRow((row, ri) => {
        if (ri === 1) return;
        const r: any = { month, year, location, mealType, weekDay:"", _dirty:true, orderQty:0, actual:0, total:0, billQty:0 };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci-1]; if (!f) return;
          const v = cell.value;
          r[f] = (f==="entryDate"||f==="weekDay") ? String(v??"") : (parseInt(String(v||0))||0);
        });
        if (!r.entryDate) return;
        r.entryDate = normDate(r.entryDate);
        if (!r.weekDay) r.weekDay = getWeekDay(r.entryDate);
        r.total = r.actual;
        r.billQty = Math.max(r.orderQty, r.actual);
        imported.push(r as LunchRow);
      });
      const mismatch = imported.filter(r => r.entryDate < mStart || r.entryDate > mEnd);
      if (mismatch.length > 0) {
        toast({ title:"Date Mismatch — Import Cancelled", description:`File has dates outside ${MONTHS[month-1]} ${year}. Select the correct month and retry.`, variant:"destructive" });
        return;
      }
      setLocalRows(imported);
      toast({ title:`Imported ${imported.length} rows`, description:"Review and click Save All to persist." });
    } catch(err:any) {
      toast({ title:"Import Failed", description:err.message, variant:"destructive" });
    }
  };

  const handleDeleteAllMeal = async () => {
    if (!canEdit) { blockedEdit(); return; }
    const toDelete = rows.filter(r => r.id);
    if (!toDelete.length) { toast({ title: "Nothing to delete", description: "No saved records for this month." }); return; }
    if (!window.confirm(`Delete all ${toDelete.length} saved records for this month? This cannot be undone.`)) return;
    for (const row of toDelete) await deleteMutation.mutateAsync(row.id!);
    setLocalRows(generateMonthRows(month, year, (d, m, y) => unichEmLunchRowDefaults(d, m, y, location, mealType)).map(r => ({ ...r, _dirty: false })));
    toast({ title: `Deleted ${toDelete.length} records` });
  };

  const handleResetMeal = () => {
    if (!canEdit) { blockedEdit(); return; }
    if (!window.confirm("Reset all entries to blank? Unsaved changes will be lost.")) return;
    setLocalRows(generateMonthRows(month, year, (d, m, y) => unichEmLunchRowDefaults(d, m, y, location, mealType)).map(r => ({ ...r, _dirty: false })));
  };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const monthLabel = `${MONTHS[month-1]} - ${year}`;
    const clientName = location.toLowerCase().includes('pec') ? 'PEC Ventures Private Limited' : `Unichem Laboratories Ltd - ${location}`;
    const totalBillQty = rows.reduce((s,r)=>s+(r.billQty||0),0);
    // PEC Ventures shares this form and keeps every column.
    const visible = (['orderQty', 'actual', 'total', 'billQty'] as const).map(f => location === 'PEC Ventures' || hasColumnData(rows.map(r => r[f])));
    if (plateRate > 0) visible.push(visible[3]);
    const colCount = 2 + visible.filter(Boolean).length;
    const hideCss = hiddenColumnCss('.uni-meal thead tr:last-child', visible) + hiddenColumnCss('.uni-meal tbody tr', visible);
    const win = openDateEntryPrintWindow('width=900,height=700');
    if (!win) return;
    const thS = `border:1px solid #000;padding:5px 8px;text-align:center;font-weight:bold;`;
    const tdS = `border:1px solid #000;padding:4px 8px;text-align:center;`;
    const altBg = `background:#fce4d6;`;
    writeDateEntryPrint(win, `<html><head><title>${clientName} ${mealLabel} - ${monthLabel}</title>
      <style>${hideCss}@media print{body{margin:10mm;}}</style></head>
      <body style="font-family:Arial,sans-serif;padding:20px;">
        <table class="uni-meal" style="border-collapse:collapse;width:100%;font-size:11pt;">
          <thead>
            <tr><th colspan="${colCount}" style="${thS}background:#fff;font-size:13pt;">DJ Hospitality &amp; Facility Management Pvt. Ltd.</th></tr>
            <tr><th colspan="${colCount}" style="${thS}background:#fff2cc;font-size:11pt;">Number of ${mealLabel} Plates Per Day - ${clientName} - ${monthLabel}</th></tr>
            <tr>
              <th style="${thS}${altBg}">Date</th><th style="${thS}${altBg}">Days</th>
              <th style="${thS}${altBg}">Order</th><th style="${thS}background:#a8d8ea;">Actual</th>
              <th style="${thS}background:#c8f7c5;">Total</th><th style="${thS}background:#c8f7c5;">Bill Qty</th>
              ${plateRate > 0 ? `<th style="${thS}background:#d4edda;">Amount (₹)</th>` : ''}
            </tr>
          </thead>
          <tbody>
            ${rows.map(r => {
              const sunBg = isSunday(r.entryDate) ? 'background:#ffd6d6;' : '';
              return `<tr style="${sunBg}">
                <td style="${tdS}">${safeFormat(r.entryDate)}</td>
                <td style="${tdS}">${r.weekDay||getWeekDay(r.entryDate)}</td>
                <td style="${tdS}">${r.orderQty||""}</td>
                <td style="${tdS}">${r.actual||""}</td>
                <td style="${tdS}">${r.total||""}</td>
                <td style="${tdS}">${r.billQty||""}</td>
                ${plateRate > 0 ? `<td style="${tdS}">${r.billQty ? '₹'+(r.billQty*plateRate).toFixed(2) : ""}</td>` : ''}
              </tr>`;
            }).join('')}
            <tr style="font-weight:bold;background:#e0e0e0">
              <td style="${tdS}" colspan="2">Total</td>
              <td style="${tdS}">${rows.reduce((s,r)=>s+(r.orderQty||0),0)}</td>
              <td style="${tdS}">${rows.reduce((s,r)=>s+(r.actual||0),0)}</td>
              <td style="${tdS}">${rows.reduce((s,r)=>s+(r.total||0),0)}</td>
              <td style="${tdS}">${totalBillQty}</td>
              ${plateRate > 0 ? `<td style="${tdS}background:#d4edda;">₹${(totalBillQty*plateRate).toFixed(2)}</td>` : ''}
            </tr>
          </tbody>
        </table>

      </body></html>`, mode);

  };

  return (
    <div>
      {!canEdit && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30 px-3 py-2 mb-3 text-sm text-amber-800 dark:text-amber-300" data-testid={`banner-pec-meal-readonly-${mealType}`}>
          This is a previous month and is view-only. Only an admin can edit past months.
        </div>
      )}
      <div className="flex gap-2 mb-3 flex-wrap">
        <Button size="sm" variant="outline" onClick={handleAutoFill} disabled={!canEdit} className="h-9 flex-1 sm:flex-none" data-testid={`btn-unichem-autofill-${mealType}`}>
          <Plus className="w-3.5 h-3.5 mr-1" /> Auto-Fill Month
        </Button>
        <Button size="sm" onClick={handleSaveAll} disabled={!canEdit || createMutation.isPending || updateMutation.isPending} className="h-9 flex-1 sm:flex-none" data-testid={`btn-unichem-save-${mealType}`}>
          <Save className="w-3.5 h-3.5 mr-1" /> Save All
        </Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-9 flex-1 sm:flex-none" data-testid={`btn-unichem-print-${mealType}`}>
          <Printer className="w-3.5 h-3.5 mr-1" /> Print
        </Button>
        <Button size="sm" variant="outline" onClick={handleExportExcelMeal} className="h-9 flex-1 sm:flex-none text-green-700 border-green-300 hover:bg-green-50" data-testid={`btn-unichem-export-${mealType}`}>
          <FileDown className="w-3.5 h-3.5 mr-1" /> Export Excel
        </Button>
        <Button size="sm" variant="outline" onClick={() => importRefMeal.current?.click()} disabled={!canEdit} className="h-9 flex-1 sm:flex-none text-blue-700 border-blue-300 hover:bg-blue-50" data-testid={`btn-unichem-import-${mealType}`}>
          <FileUp className="w-3.5 h-3.5 mr-1" /> Import Excel
        </Button>
        <input ref={importRefMeal} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcelMeal} />
        <Button size="sm" variant="outline" onClick={handleResetMeal} disabled={!canEdit} className="h-9 flex-1 sm:flex-none text-red-600 border-red-300 hover:bg-red-50" data-testid={`btn-unichem-reset-${mealType}`}>
          <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reset
        </Button>
        <Button size="sm" variant="outline" onClick={handleDeleteAllMeal} className="h-9 flex-1 sm:flex-none text-red-700 border-red-500 hover:bg-red-100" disabled={!canEdit || deleteMutation.isPending} data-testid={`btn-unichem-delete-all-${mealType}`}>
          <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete All
        </Button>
      </div>
      {isLoading ? <div className="py-8 text-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin inline mr-2"/>Loading...</div> : (<>
        {/* ── Mobile Card View ── */}
        <div className="block md:hidden space-y-2">
          {rows.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">No data loaded yet for {MONTHS[month-1]} {year}</div>
          ) : rows.map((row, idx) => {
            const isSun = isSunday(row.entryDate);
            const cardBg = isSun ? "bg-amber-50 border-amber-300 dark:bg-amber-900/20" : "bg-white dark:bg-gray-900 border-gray-200";
            return (
              <div key={idx} className={`border rounded-xl p-3 shadow-sm ${cardBg} ${row._dirty?"ring-2 ring-yellow-300":""}`}>
                <div className="flex items-center gap-2 mb-2.5">
                  <span className="text-xs font-bold text-gray-400 shrink-0">#{idx+1}</span>
                  <span className="flex-1 text-sm font-semibold">{safeFormat(row.entryDate)}</span>
                  <span className="text-xs font-semibold bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded px-2 py-1 shrink-0">{row.weekDay||getWeekDay(row.entryDate)}</span>
                  {row._dirty && <span className="text-orange-500 font-bold text-xs shrink-0">●</span>}
                </div>
                <div className="mb-2">
                  <div className="text-xs font-semibold text-gray-500 mb-1 bg-orange-50 dark:bg-orange-900/20 rounded px-2 py-0.5">🍱 {mealType === 'lunch' ? 'Lunch' : 'Dinner'} Quantities</div>
                  <div className="grid grid-cols-2 gap-1">
                    <div className="flex flex-col items-center bg-orange-50/60 dark:bg-orange-900/20 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">Order Qty</span>
                      <input type="number" min={0} inputMode="numeric" value={row.orderQty||""} disabled={!canEdit}
                        onChange={e=>handleCellChange(idx,'orderQty',e.target.value)}
                        className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:38,padding:"4px 2px"}}/>
                    </div>
                    <div className="flex flex-col items-center bg-blue-50/60 dark:bg-blue-900/20 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">Actual</span>
                      <input type="number" min={0} inputMode="numeric" value={row.actual||""} disabled={!canEdit}
                        onChange={e=>handleCellChange(idx,'actual',e.target.value)}
                        className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:38,padding:"4px 2px"}}/>
                    </div>
                  </div>
                </div>
                <div className="mb-3">
                  <div className="text-xs font-semibold text-gray-500 mb-1 bg-green-50 dark:bg-green-900/20 rounded px-2 py-0.5">✅ Auto-Calculated</div>
                  <div className="grid grid-cols-2 gap-1">
                    <div className="flex flex-col items-center bg-green-50/60 dark:bg-green-900/20 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">Total</span>
                      <div className="text-sm font-bold text-green-700 dark:text-green-300" style={{minHeight:38,display:"flex",alignItems:"center",justifyContent:"center"}}>{row.actual||"—"}</div>
                    </div>
                    <div className="flex flex-col items-center bg-green-50/60 dark:bg-green-900/20 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">Bill Qty</span>
                      <div className="text-sm font-bold text-green-700 dark:text-green-300" style={{minHeight:38,display:"flex",alignItems:"center",justifyContent:"center"}}>{row.billQty||"—"}</div>
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={()=>handleSaveRow(idx)} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-1.5">
                    <Save className="w-4 h-4"/>Save
                  </button>
                  <button onClick={()=>handleDeleteRow(idx)} className="bg-red-500 hover:bg-red-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-center">
                    <Trash2 className="w-4 h-4"/>
                  </button>
                </div>
              </div>
            );
          })}
          {rows.length > 0 && (
            <div className="border rounded-xl overflow-hidden shadow-sm">
              <div className="bg-slate-700 text-white px-3 py-2 text-sm font-bold">Totals</div>
              <div className="grid grid-cols-2 divide-x divide-y">
                {([["Order",rows.reduce((s,r)=>s+(r.orderQty||0),0)],["Actual",rows.reduce((s,r)=>s+(r.actual||0),0)],["Total",rows.reduce((s,r)=>s+(r.total||0),0)],["Bill Qty",rows.reduce((s,r)=>s+(r.billQty||0),0)]] as [string,number][]).map(([label,val])=>(
                  <div key={label} className="flex justify-between items-center px-3 py-2 text-sm">
                    <span className="text-gray-600">{label}</span>
                    <span className="font-semibold">{val}</span>
                  </div>
                ))}
                {plateRate > 0 && (
                  <div className="flex justify-between items-center px-3 py-2 text-sm col-span-2 bg-emerald-50">
                    <span className="text-emerald-700 font-medium">Amount @₹{plateRate}/plate</span>
                    <span className="font-bold text-emerald-800">₹{(rows.reduce((s,r)=>s+(r.billQty||0),0)*plateRate).toFixed(2)}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {/* ── Desktop Table View ── */}
        <div className="hidden md:block overflow-x-auto rounded-lg border">
          <table className="text-xs border-collapse" style={{minWidth:'420px'}}>
            <thead>
              <tr className="bg-muted/50">
                <th className="border px-2 py-2 text-center font-semibold min-w-[82px] sticky left-0 z-10 bg-muted/80">Date</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[42px] sticky left-[82px] z-10 bg-muted/80">Day</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[68px] bg-orange-50 dark:bg-orange-950/20">Order</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[68px] bg-blue-50 dark:bg-blue-950/20">Actual</th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[68px] bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300">Total <span className="text-[9px] font-normal block">(auto)</span></th>
                <th className="border px-2 py-2 text-center font-semibold min-w-[68px] bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300">Bill Qty <span className="text-[9px] font-normal block">(auto)</span></th>
                {plateRate > 0 && <th className="border px-2 py-2 text-center font-semibold min-w-[80px] bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300">Amount <span className="text-[9px] font-normal block">@₹{plateRate}/plate</span></th>}
                <th className="border px-2 py-2 text-center font-semibold min-w-[70px]">Act</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={7} className="border py-6 text-center text-muted-foreground">No data loaded yet for {MONTHS[month-1]} {year}</td></tr>
              ) : rows.map((row, idx) => {
                const isSun = isSunday(row.entryDate);
                const rowBg = isSun ? "bg-red-100 dark:bg-red-950/30" : idx%2===0 ? "bg-white dark:bg-transparent" : "bg-muted/10";
                return (
                  <tr key={idx} className={`${rowBg} ${row._dirty?"ring-1 ring-inset ring-yellow-300":""}`}>
                    <td className={`border px-1 py-0.5 text-center font-medium text-[11px] sticky left-0 z-10 ${isSun?"bg-red-100 dark:bg-red-950/30":idx%2===0?"bg-white dark:bg-gray-900":"bg-gray-50 dark:bg-gray-800/50"}`}>{safeFormat(row.entryDate)}</td>
                    <td className={`border px-1 py-0.5 text-center text-[11px] sticky left-[82px] z-10 ${isSun?"bg-red-100 dark:bg-red-950/30":idx%2===0?"bg-white dark:bg-gray-900":"bg-gray-50 dark:bg-gray-800/50"}`}>{row.weekDay||getWeekDay(row.entryDate)}</td>
                    <td className="border p-0 bg-orange-50/50 dark:bg-orange-950/10">
                      <input type="number" inputMode="numeric" min="0" value={row.orderQty||""} disabled={!canEdit}
                        onChange={e=>handleCellChange(idx,'orderQty',e.target.value)}
                        onKeyDown={e=>handleEnterKey(e,0)}
                        className="w-full text-center bg-transparent outline-none text-xs py-2.5 sm:py-1.5 focus:bg-white dark:focus:bg-gray-800 rounded" style={{minHeight:'36px'}} data-testid={`${mealType}-order-${idx}`}/>
                    </td>
                    <td className="border p-0 bg-blue-50/50 dark:bg-blue-950/10">
                      <input type="number" inputMode="numeric" min="0" value={row.actual||""} disabled={!canEdit}
                        onChange={e=>handleCellChange(idx,'actual',e.target.value)}
                        onKeyDown={e=>handleEnterKey(e,1)}
                        className="w-full text-center bg-transparent outline-none text-xs py-2.5 sm:py-1.5 focus:bg-white dark:focus:bg-gray-800 rounded" style={{minHeight:'36px'}} data-testid={`${mealType}-actual-${idx}`}/>
                    </td>
                    <td className="border px-1 text-center text-xs font-semibold bg-green-100/60 dark:bg-green-900/20 text-green-800 dark:text-green-300 select-none" style={{minHeight:'36px'}} data-testid={`${mealType}-total-${idx}`}>
                      {row.actual||""}
                    </td>
                    <td className="border px-1 text-center text-xs font-semibold bg-green-100/60 dark:bg-green-900/20 text-green-800 dark:text-green-300 select-none" style={{minHeight:'36px'}} data-testid={`${mealType}-billqty-${idx}`}>
                      {row.billQty||""}
                    </td>
                    {plateRate > 0 && (
                      <td className="border px-1 text-center text-xs font-semibold bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300 select-none" style={{minHeight:'36px'}}>
                        {row.billQty ? `₹${(row.billQty*plateRate).toFixed(2)}` : ""}
                      </td>
                    )}
                    <td className="border px-1 py-0.5 text-center">
                      <div className="flex gap-1 justify-center">
                        <button onClick={()=>handleSaveRow(idx)} title="Save row" className="p-1 rounded text-green-600 hover:bg-green-50 dark:hover:bg-green-900/30" data-testid={`${mealType}-save-row-${idx}`}>
                          <Save className="w-3.5 h-3.5"/>
                        </button>
                        <button onClick={()=>handleDeleteRow(idx)} title="Delete row" className="p-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30" data-testid={`${mealType}-delete-row-${idx}`}>
                          <Trash2 className="w-3.5 h-3.5"/>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {rows.length > 0 && (
                <tr className="bg-muted font-semibold text-xs">
                  <td colSpan={2} className="border px-2 py-2 text-center sticky left-0 bg-muted z-10">Total</td>
                  <td className="border px-2 py-2 text-center text-orange-700">{rows.reduce((s,r)=>s+(r.orderQty||0),0)}</td>
                  <td className="border px-2 py-2 text-center text-blue-700">{rows.reduce((s,r)=>s+(r.actual||0),0)}</td>
                  <td className="border px-2 py-2 text-center text-green-700">{rows.reduce((s,r)=>s+(r.total||0),0)}</td>
                  <td className="border px-2 py-2 text-center text-green-700">{rows.reduce((s,r)=>s+(r.billQty||0),0)}</td>
                  {plateRate > 0 && <td className="border px-2 py-2 text-center text-emerald-800 bg-emerald-50">₹{(rows.reduce((s,r)=>s+(r.billQty||0),0)*plateRate).toFixed(2)}</td>}
                  <td className="border px-2 py-2"></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </>)}
    </div>
  );
}

function UnichemLunchTab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const [location, setLocation] = useState<UnichEmLocation>("Main Plant");
  const [activeMeal, setActiveMeal] = useState<'lunch'|'dinner'>('lunch');
  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-muted-foreground whitespace-nowrap">Location:</label>
          <Select value={location} onValueChange={(v) => setLocation(v as UnichEmLocation)}>
            <SelectTrigger className="flex-1 sm:w-44 h-9" data-testid="select-unichem-location-lunch">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNICHEM_LOCATIONS.map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex rounded-lg border overflow-hidden text-sm font-medium">
          <button
            onClick={() => setActiveMeal('lunch')}
            className={`px-4 py-1.5 transition-colors ${activeMeal==='lunch' ? 'bg-orange-500 text-white' : 'hover:bg-muted text-muted-foreground'}`}
            data-testid="tab-meal-lunch">
            🍱 Lunch
          </button>
          <button
            onClick={() => setActiveMeal('dinner')}
            className={`px-4 py-1.5 transition-colors border-l ${activeMeal==='dinner' ? 'bg-indigo-600 text-white' : 'hover:bg-muted text-muted-foreground'}`}
            data-testid="tab-meal-dinner">
            🍽️ Dinner
          </button>
        </div>
      </div>
      <UnichemMealSubTab key={`${location}-${activeMeal}`} month={month} year={year} location={location} mealType={activeMeal} loadKey={loadKey} />
    </div>
  );
}

// ============================================================
// CIPLA Format
// ============================================================

type CiplaRow = {
  id?: number;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  breakfastCoopen: number; breakfastCoin: number; breakfastSign: number;
  lunchCoopen: number; lunchCoin: number; lunchSign: number;
  dinnerCoopen: number; dinnerCoin: number; dinnerSign: number;
  breakfastMachine: number; lunchMachine: number; dinnerMachine: number;
  _dirty?: boolean;
};

function ciplaRowDefaults(dateStr: string, month: number, year: number): CiplaRow {
  return {
    entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr),
    breakfastCoopen:0, breakfastCoin:0, breakfastSign:0,
    lunchCoopen:0, lunchCoin:0, lunchSign:0,
    dinnerCoopen:0, dinnerCoin:0, dinnerSign:0,
    breakfastMachine:0, lunchMachine:0, dinnerMachine:0,
    _dirty: true,
  };
}

function CiplaDateEntryTab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const importRef3 = useRef<HTMLInputElement>(null);
  const [localRows, setLocalRows] = useState<CiplaRow[]>([]);
  const [machineEdit, setMachineEdit] = useState<{bf: string; lu: string; di: string} | null>(null);
  useEffect(() => { setLocalRows([]); }, [month, year]);

  const { data: dbRows = [], isLoading, refetch } = useQuery<CiplaRow[]>({
    queryKey: ['/api/cipla-date-entries', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/cipla-date-entries?month=${month}&year=${year}`, { credentials:"include" });
      const data = await res.json();
      return data.map((r: CiplaRow) => { const ed=normDate(r.entryDate); return { ...r, entryDate: ed, weekDay: getWeekDay(ed) }; });
    },
  });

  const handleAutoFill = (freshRows?: CiplaRow[]) => {
    const source = freshRows ?? dbRows;
    const generated = generateBillingRows(month, year, ciplaRowDefaults);
    const existing = source.reduce((acc: Record<string, CiplaRow>, r) => { acc[r.entryDate] = r; return acc; }, {});
    setLocalRows(generated.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g));
  };

  useEffect(() => {
    if (loadKey > 0) {
      refetch().then(result => { handleAutoFill((result.data || []) as CiplaRow[]); });
    }
  }, [loadKey]);

  const { data: machineSummary } = useQuery<{bfMachine:number;luMachine:number;diMachine:number}>({
    queryKey: ['/api/cipla-machine-summary', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/cipla-machine-summary?month=${month}&year=${year}`, { credentials:"include" });
      return res.json();
    },
  });

  const machineSaveMutation = useMutation({
    mutationFn: async (data: {bfMachine:number;luMachine:number;diMachine:number}) => {
      const res = await fetch('/api/cipla-machine-summary', { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({month,year,...data}), credentials:"include" });
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey:['/api/cipla-machine-summary', month, year] });
      setMachineEdit(null);
      toast({ title:"Machine data saved" });
    },
  });

  useEffect(() => { setMachineEdit(null); }, [month, year]);

  const rows: CiplaRow[] = localRows.length > 0 ? localRows : dbRows.map(r => ({ ...r }));

  const createMutation = useMutation({
    mutationFn: async (data: CiplaRow) => {
      const res = await fetch('/api/cipla-date-entries', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), credentials:"include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey:['/api/cipla-date-entries', month, year] });
      qc.invalidateQueries({ queryKey:['/api/cipla-date-entries/yearly-summary'] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await fetch(`/api/cipla-date-entries/${id}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), credentials:"include" });
      return readSavedEntry(res);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey:['/api/cipla-date-entries', month, year] });
      qc.invalidateQueries({ queryKey:['/api/cipla-date-entries/yearly-summary'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => { await fetch(`/api/cipla-date-entries/${id}`, { method:'DELETE', credentials:"include" }); },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey:['/api/cipla-date-entries', month, year] });
      qc.invalidateQueries({ queryKey:['/api/cipla-date-entries/yearly-summary'] });
    },
  });

  const syncRows = () => { if (localRows.length === 0) setLocalRows(dbRows.map(r => ({ ...r }))); };

  const handleCellChange = (idx: number, field: keyof CiplaRow, value: string) => {
    syncRows();
    setLocalRows(prev => {
      const updated = [...prev];
      const row = { ...updated[idx] };
      (row as any)[field] = (field==='entryDate'||field==='weekDay') ? value : (parseInt(value)||0);
      if (field === 'entryDate') {
        row.weekDay = getWeekDay(value);
        if (value) { const d = new Date(value+"T00:00:00"); row.month = d.getMonth()+1; row.year = d.getFullYear(); }
      }
      row._dirty = true;
      updated[idx] = row;
      return updated;
    });
  };

  const { endDate: billingEnd3 } = getBillingRange(month, year);

  const handleAddRow = () => {
    let nextDate: string;
    if (rows.length === 0) {
      nextDate = `${year}-${String(month).padStart(2,'0')}-21`;
    } else {
      const lastDate = normDate(rows[rows.length - 1].entryDate);
      const d = new Date(lastDate + "T00:00:00");
      d.setDate(d.getDate() + 1);
      nextDate = localDateStr(d);
    }
    if (nextDate > billingEnd3) {
      toast({ title: "Billing period complete", description: `All dates up to ${billingEnd3} already added.`, variant: "destructive" });
      return;
    }
    syncRows();
    setLocalRows(prev => [...prev, ciplaRowDefaults(nextDate, month, year)]);
  };

  const handleSaveRow = async (row: CiplaRow, idx: number) => {
    if (!row.id && !row._dirty) { toast({ title: "No changes to save" }); return; }
    try {
      const { _dirty, id, ...data } = row;
      const saved = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync(data);
      setLocalRows(prev => reconcileSavedEntry(prev, rows, row, saved.id));
      toast({ title:"Saved" });
    } catch (e: any) { toast({ title:"Error", description:e.message, variant:"destructive" }); }
  };

  const handleSaveAll = async () => {
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]._dirty) await handleSaveRow(rows[i], i);
    }
  };

  const handleDeleteRow = async (row: CiplaRow, idx: number) => {
    if (row.id) await deleteMutation.mutateAsync(row.id);
    setLocalRows(prev => prev.filter((_,i)=>i!==idx));
  };

  const totBfCoopen=rows.reduce((s,r)=>s+(r.breakfastCoopen||0),0);
  const totBfCoin=rows.reduce((s,r)=>s+(r.breakfastCoin||0),0);
  const totBfSign=rows.reduce((s,r)=>s+(r.breakfastSign||0),0);
  const totBfTotal=totBfCoopen+totBfCoin+totBfSign;
  const totLuCoopen=rows.reduce((s,r)=>s+(r.lunchCoopen||0),0);
  const totLuCoin=rows.reduce((s,r)=>s+(r.lunchCoin||0),0);
  const totLuSign=rows.reduce((s,r)=>s+(r.lunchSign||0),0);
  const totLuTotal=totLuCoopen+totLuCoin+totLuSign;
  const totDiCoopen=rows.reduce((s,r)=>s+(r.dinnerCoopen||0),0);
  const totDiCoin=rows.reduce((s,r)=>s+(r.dinnerCoin||0),0);
  const totDiSign=rows.reduce((s,r)=>s+(r.dinnerSign||0),0);
  const totDiTotal=totDiCoopen+totDiCoin+totDiSign;
  // Machine totals come from billing-period summary (not per-row)
  const mBf = machineSummary?.bfMachine || 0;
  const mLu = machineSummary?.luMachine || 0;
  const mDi = machineSummary?.diMachine || 0;
  const curMachineEdit = machineEdit ?? { bf: String(mBf), lu: String(mLu), di: String(mDi) };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const content = printRef.current?.innerHTML;
    if (!content) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>Cipla Bill Data Sheet</title><style>
      *{box-sizing:border-box;}
      body{font-family:"Times New Roman",Times,serif;margin:0;font-size:12pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      h3{text-align:center;margin:2px 0;font-size:13pt;font-weight:bold;}
      h4,p{text-align:center;margin:1px 0;font-size:11pt;}
      table{width:100%;border-collapse:collapse;margin-top:6px;table-layout:auto;}
      th,td{border:1px solid #333;padding:1px 3px;text-align:center;font-size:12pt;font-family:"Times New Roman",Times,serif;white-space:nowrap;}
      th{background:#1a3a5a!important;color:white!important;font-size:10pt;font-weight:bold;}
      .total-row{font-weight:bold;background:#e8f0fe!important;}
      .orange-row{background:#ffa500!important;}
      .cipla-summary{display:none!important;}
      @media print{@page{margin:5mm;size:A4 portrait;}body{margin:0;}table{page-break-inside:auto;}tr{page-break-inside:avoid;}}
    </style></head><body>${content}</body></html>`, mode);


  };

  const CIPLA_COLS = [
    { header:"Date", field:"entryDate" },
    { header:"Month", field:"month" },
    { header:"Day", field:"weekDay" },
    { header:"Breakfast Coopen", field:"breakfastCoopen" },
    { header:"Breakfast Coin", field:"breakfastCoin" },
    { header:"Breakfast Sign", field:"breakfastSign" },
    { header:"Lunch Coopen", field:"lunchCoopen" },
    { header:"Lunch Coin", field:"lunchCoin" },
    { header:"Lunch Sign", field:"lunchSign" },
    { header:"Dinner Coopen", field:"dinnerCoopen" },
    { header:"Dinner Coin", field:"dinnerCoin" },
    { header:"Dinner Sign", field:"dinnerSign" },
    { header:"Breakfast Machine", field:"breakfastMachine" },
    { header:"Lunch Machine", field:"lunchMachine" },
    { header:"Dinner Machine", field:"dinnerMachine" },
  ];

  const handleExportExcel3 = async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Cipla Date Entry");
    const thin = { top:{style:"thin"as const}, bottom:{style:"thin"as const}, left:{style:"thin"as const}, right:{style:"thin"as const} };
    const hdr = ws.addRow(CIPLA_COLS.map(c=>c.header));
    hdr.eachCell(cell => { cell.font={bold:true,color:{argb:"FFFFFFFF"}}; cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF1A3A5A"}}; cell.border=thin; cell.alignment={horizontal:"center"}; });
    ws.columns = CIPLA_COLS.map((_,i)=>({ width: i===0?14:16 }));
    rows.forEach(r => {
      const calMonth = r.entryDate ? parseInt(r.entryDate.split('-')[1]) || r.month : r.month;
      const row = ws.addRow(CIPLA_COLS.map(c => c.field==="entryDate" ? safeFormat((r as any).entryDate) : c.field==="month" ? calMonth : ((r as any)[c.field] ?? "")));
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:"center"}; });
    });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a"); a.href=URL.createObjectURL(blob);
    a.download=`Cipla_DateEntry_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const handleImportExcel3 = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    const { startDate: bStart, endDate: bEnd, label: bLabel } = getBillingRange(month, year);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const headers: string[] = [];
      ws.getRow(1).eachCell(cell => headers.push(String(cell.value ?? "")));
      const fieldMap: Record<string,string> = {};
      CIPLA_COLS.forEach(c => { const i = headers.indexOf(c.header); if(i>=0) fieldMap[i]=c.field; });
      const imported: CiplaRow[] = [];
      ws.eachRow((row, ri) => {
        if (ri === 1) return;
        const r: any = { month, year, weekDay:"", _dirty:true };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci-1]; if (!f) return;
          const v = cell.value;
          r[f] = (f==="entryDate"||f==="weekDay") ? String(v??"") : (parseInt(String(v||0))||0);
        });
        if (!r.entryDate) return;
        r.entryDate = normDate(r.entryDate);
        if (!r.weekDay) r.weekDay = getWeekDay(r.entryDate);
        imported.push(r as CiplaRow);
      });
      const mismatch = imported.filter(r => r.entryDate < bStart || r.entryDate > bEnd);
      if (mismatch.length > 0) {
        toast({ title:"Date Mismatch — Import Cancelled", description:`File has dates outside the loaded period (${bLabel}). Select the correct billing period and retry.`, variant:"destructive" });
        return;
      }
      setLocalRows(imported);
      toast({ title:`Imported ${imported.length} rows`, description:"Review and click Save All to persist." });
    } catch(err:any) {
      toast({ title:"Import Failed", description:err.message, variant:"destructive" });
    }
  };

  const handleDeleteAll3 = async () => {
    const toDelete = rows.filter(r => r.id);
    if (!toDelete.length) { toast({ title: "Nothing to delete", description: "No saved records for this month." }); return; }
    if (!window.confirm(`Delete all ${toDelete.length} saved records for this month? This cannot be undone.`)) return;
    for (const row of toDelete) await deleteMutation.mutateAsync(row.id!);
    setLocalRows(generateBillingRows(month, year, ciplaRowDefaults).map(r => ({ ...r, _dirty: false })));
    toast({ title: `Deleted ${toDelete.length} records` });
  };

  const handleReset3 = () => {
    if (!window.confirm("Reset all entries to blank? Unsaved changes will be lost.")) return;
    setLocalRows(generateBillingRows(month, year, ciplaRowDefaults).map(r => ({ ...r, _dirty: false })));
  };

  const numFld = (row: CiplaRow, idx: number, field: keyof CiplaRow, w=50) => (
    <input type="number" min={0} value={(row as any)[field]||""}
      onChange={e=>handleCellChange(idx,field,e.target.value)}
      data-field={String(field)} data-row={idx}
      onKeyDown={e=>{ if(e.key==='Enter'){ e.preventDefault(); const next=document.querySelector(`#ubl3-desk input[data-field="${String(field)}"][data-row="${idx+1}"]`) as HTMLInputElement; if(next) next.focus(); }}}
      style={{width:w,border:"none",background:"transparent",textAlign:"center",fontSize:12,padding:0,outline:"none"}}/>
  );

  const { label: ciplaBillingLabel } = getBillingRange(month, year);
  const handlePrintSummary = (mode: DateEntryPrintMode) => {
    const tbl = printRef.current?.querySelector('table[data-summary="1"]');
    if (!tbl) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>Cipla Manual vs Machine Summary</title><style>
      body{font-family:"Times New Roman",Times,serif;margin:10mm;font-size:12pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      h3,h4,p{text-align:center;margin:2px 0;}
      table{width:70%!important;margin:12px auto 0 auto!important;border-collapse:collapse;}
      @media print{@page{size:A4 portrait;margin:10mm;}}
    </style></head><body><h3>DJ Hospitality &amp; Facility Management Pvt Ltd</h3><h4>Cipla Limited Unit 1</h4><p>Manual vs Machine Summary � ${ciplaBillingLabel}</p>${tbl.outerHTML.replace("cipla-summary","")}</body></html>`, mode);


  };

  const handleExportSummary = async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Summary");
    ws.addRow(["Cipla Limited Unit 1 - Manual vs Machine Summary", ciplaBillingLabel]).font = { bold: true };
    const hdr = ws.addRow(["Particulars","Coopen","Coin","Manual Total","Machine Data","Difference"]);
    hdr.font = { bold: true };
    const mk = (label: string, cp: number, cn: number, mc: number) => ws.addRow([label, cp, cn, cp+cn, mc, cp-mc]);
    mk("Breakfast", totBfCoopen, totBfCoin, mBf);
    mk("Lunch", totLuCoopen, totLuCoin, mLu);
    mk("Dinner", totDiCoopen, totDiCoin, mDi);
    const tot = ws.addRow(["Total", totBfCoopen+totLuCoopen+totDiCoopen, totBfCoin+totLuCoin+totDiCoin, totBfCoopen+totLuCoopen+totDiCoopen+totBfCoin+totLuCoin+totDiCoin, mBf+mLu+mDi, (totBfCoopen-mBf)+(totLuCoopen-mLu)+(totDiCoopen-mDi)]);
    tot.font = { bold: true };
    ws.columns = [{width:16},{width:12},{width:12},{width:14},{width:14},{width:12}];
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([buf]));
    a.download = `Cipla_Summary_${MONTHS[month-1]}_${year}.xlsx`;
    a.click();
  };


  const printTable = (
    <div ref={printRef}>
      <h3>DJ Hospitality &amp; Facility Management Pvt Ltd</h3>
      <h4>Cipla Limited Unit 1</h4>
      <p>Bill Data Sheet — {ciplaBillingLabel}</p>
      <table>
        <thead>
          <tr>
            <th rowSpan={2}>Sl.</th>
            <th rowSpan={2}>Date</th>
            <th rowSpan={2}>Mth</th>
            <th rowSpan={2}>Day</th>
            <th colSpan={4} style={{background:"#4a5568",color:"white"}}>Breakfast</th>
            <th colSpan={4} style={{background:"#2d6a4f",color:"white"}}>Lunch</th>
            <th colSpan={4} style={{background:"#1a3a5a",color:"white"}}>Dinner</th>
          </tr>
          <tr>
            <th>Coopen</th><th>Coin</th><th>Sign</th><th>Total</th>
            <th>Coopen</th><th>Coin</th><th>Sign</th><th>Total</th>
            <th>Coopen</th><th>Coin</th><th>Sign</th><th>Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row,i)=>{
            const bfTotal=(row.breakfastCoopen||0)+(row.breakfastCoin||0)+(row.breakfastSign||0);
            const luTotal=(row.lunchCoopen||0)+(row.lunchCoin||0)+(row.lunchSign||0);
            const diTotal=(row.dinnerCoopen||0)+(row.dinnerCoin||0)+(row.dinnerSign||0);
            return (
              <tr key={i} style={{background:isSunday(row.entryDate)?"#ffa500":"transparent"}}>
                <td>{i+1}</td>
                <td>{safeFormat(row.entryDate)}</td>
                <td>{parseInt(row.entryDate.split('-')[1])||row.month}</td><td>{row.weekDay}</td>
                <td>{row.breakfastCoopen||""}</td><td>{row.breakfastCoin||""}</td><td>{row.breakfastSign||""}</td><td>{bfTotal||""}</td>
                <td>{row.lunchCoopen||""}</td><td>{row.lunchCoin||""}</td><td>{row.lunchSign||""}</td><td>{luTotal||""}</td>
                <td>{row.dinnerCoopen||""}</td><td>{row.dinnerCoin||""}</td><td>{row.dinnerSign||""}</td><td>{diTotal||""}</td>
              </tr>
            );
          })}
          <tr style={{fontWeight:"bold",background:"#e8f0fe"}}>
            <td colSpan={4}>Total</td>
            <td>{totBfCoopen}</td><td>{totBfCoin}</td><td>{totBfSign}</td><td>{totBfTotal}</td>
            <td>{totLuCoopen}</td><td>{totLuCoin}</td><td>{totLuSign}</td><td>{totLuTotal}</td>
            <td>{totDiCoopen}</td><td>{totDiCoin}</td><td>{totDiSign}</td><td>{totDiTotal}</td>
          </tr>
        </tbody>
      </table>

      {/* ── Footer Summary Table ── */}
      {(()=>{
        const bfManual=totBfCoopen+totBfCoin;
        const luManual=totLuCoopen+totLuCoin;
        const diManual=totDiCoopen+totDiCoin;
        const bfDiff=totBfCoopen-mBf;
        const luDiff=totLuCoopen-mLu;
        const diDiff=totDiCoopen-mDi;
        const totCoopen=totBfCoopen+totLuCoopen+totDiCoopen;
        const totCoin=totBfCoin+totLuCoin+totDiCoin;
        const totManual=totCoopen+totCoin;
        const totDiff=bfDiff+luDiff+diDiff;
        const th:React.CSSProperties={border:"1px solid #333",padding:"3px 6px",textAlign:"center",fontWeight:"bold",background:"#1a3a5a",color:"white"};
        const td:React.CSSProperties={border:"1px solid #333",padding:"3px 6px",textAlign:"center"};
        const tdBold:React.CSSProperties={...td,fontWeight:"bold",background:"#e8f0fe"};
        return (
          <table className="cipla-summary" data-summary="1" style={{width:"60%",borderCollapse:"collapse",marginTop:14,marginLeft:"auto",marginRight:0}}>
            <thead>
              <tr>
                <th style={th}>Particulars</th>
                <th colSpan={3} style={{...th,background:"#4a5568"}}>Manual Data</th>
                <th style={th}>Machine Data</th>
                <th style={th}>Difference</th>
              </tr>
              <tr>
                <th style={th}></th>
                <th style={{...th,background:"#4a5568"}}>Coopen</th>
                <th style={{...th,background:"#4a5568"}}>Coin</th>
                <th style={{...th,background:"#4a5568"}}>Total</th>
                <th style={th}></th>
                <th style={th}></th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={td}>Breakfast</td>
                <td style={td}>{totBfCoopen||""}</td>
                <td style={td}>{totBfCoin||""}</td>
                <td style={td}>{bfManual||""}</td>
                <td style={td}>{mBf||""}</td>
                <td style={{...td,fontWeight:"bold",color:bfDiff!==0?"#c00":"#060"}}>{totBfCoopen||mBf?bfDiff:""}</td>
              </tr>
              <tr>
                <td style={td}>Lunch</td>
                <td style={td}>{totLuCoopen||""}</td>
                <td style={td}>{totLuCoin||""}</td>
                <td style={td}>{luManual||""}</td>
                <td style={td}>{mLu||""}</td>
                <td style={{...td,fontWeight:"bold",color:luDiff!==0?"#c00":"#060"}}>{totLuCoopen||mLu?luDiff:""}</td>
              </tr>
              <tr>
                <td style={td}>Dinner</td>
                <td style={td}>{totDiCoopen||""}</td>
                <td style={td}>{totDiCoin||""}</td>
                <td style={td}>{diManual||""}</td>
                <td style={td}>{mDi||""}</td>
                <td style={{...td,fontWeight:"bold",color:diDiff!==0?"#c00":"#060"}}>{totDiCoopen||mDi?diDiff:""}</td>
              </tr>
              <tr>
                <td style={tdBold}>Total</td>
                <td style={tdBold}>{totCoopen||""}</td>
                <td style={tdBold}>{totCoin||""}</td>
                <td style={tdBold}>{totManual||""}</td>
                <td style={tdBold}></td>
                <td style={{...tdBold,color:totDiff!==0?"#c00":"#060"}}>{totDiff||""}</td>
              </tr>
            </tbody>
          </table>
        );
      })()}
    </div>
  );

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin"/></div>;

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        <Button size="sm" onClick={handleAddRow} className="bg-blue-600 text-white h-10 px-4 text-sm"
          disabled={rows.length > 0 && rows[rows.length-1].entryDate >= billingEnd3}>
          <Plus className="w-4 h-4 mr-1.5"/>Add Row</Button>
        <Button size="sm" onClick={handleSaveAll} className="bg-green-600 text-white h-10 px-4 text-sm" disabled={createMutation.isPending||updateMutation.isPending}><Save className="w-4 h-4 mr-1.5"/>Save All</Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-10 px-4 text-sm"><Printer className="w-4 h-4 mr-1.5"/>Print</Button>
        <Button size="sm" variant="outline" onClick={handleExportExcel3} className="h-10 px-4 text-sm text-green-700 border-green-300 hover:bg-green-50" disabled={rows.length===0}><FileDown className="w-4 h-4 mr-1.5"/>Export Excel</Button>
        <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrintSummary)} className="h-10 px-4 text-sm"><Printer className="w-4 h-4 mr-1.5"/>Print Summary</Button>
        <Button size="sm" variant="outline" onClick={handleExportSummary} className="h-10 px-4 text-sm text-green-700 border-green-300 hover:bg-green-50"><FileDown className="w-4 h-4 mr-1.5"/>Summary Excel</Button>
        <Button size="sm" variant="outline" onClick={()=>importRef3.current?.click()} className="h-10 px-4 text-sm text-blue-700 border-blue-300 hover:bg-blue-50"><FileUp className="w-4 h-4 mr-1.5"/>Import Excel</Button>
        <input ref={importRef3} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcel3}/>
        <Button size="sm" variant="outline" onClick={handleReset3} className="h-10 px-4 text-sm text-red-600 border-red-300 hover:bg-red-50"><RefreshCw className="w-4 h-4 mr-1.5"/>Reset</Button>
        <Button size="sm" variant="outline" onClick={handleDeleteAll3} className="h-10 px-4 text-sm text-red-700 border-red-500 hover:bg-red-100" disabled={deleteMutation.isPending}><Trash2 className="w-4 h-4 mr-1.5"/>Delete All</Button>
      </div>

      {/* ── Mobile Card View ── */}
      <div className="block md:hidden space-y-2">
        {rows.map((row, idx) => {
          const bfTotal=(row.breakfastCoopen||0)+(row.breakfastCoin||0)+(row.breakfastSign||0);
          const luTotal=(row.lunchCoopen||0)+(row.lunchCoin||0)+(row.lunchSign||0);
          const diTotal=(row.dinnerCoopen||0)+(row.dinnerCoin||0)+(row.dinnerSign||0);
          const isSun=isSunday(row.entryDate);
          const cardBg=isSun?"bg-amber-50 border-amber-300 dark:bg-amber-900/20":"bg-white dark:bg-gray-900 border-gray-200";
          const mblFld=(f:keyof CiplaRow)=>(
            <input type="number" min={0} value={(row as any)[f]||""} onChange={e=>handleCellChange(idx,f,e.target.value)}
              className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:40,padding:"4px 2px"}}/>
          );
          return (
            <div key={idx} className={`border rounded-xl p-3 shadow-sm ${cardBg}`}>
              <div className="flex items-center gap-2 mb-2.5">
                <span className="text-xs font-bold text-gray-400 shrink-0">#{idx+1}</span>
                <input type="date" value={row.entryDate} onChange={e=>handleCellChange(idx,"entryDate",e.target.value)}
                  className="flex-1 border border-gray-300 dark:border-gray-600 rounded-lg px-2 dark:bg-gray-800 dark:text-white" style={{minHeight:40,fontSize:14}}/>
                <span className="text-xs font-semibold bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded px-2 py-1 shrink-0">{row.weekDay}</span>
              </div>
              <div className="mb-2">
                <div className="text-xs font-semibold text-gray-600 mb-1 bg-gray-100 dark:bg-gray-800 rounded px-2 py-0.5 flex justify-between">
                  <span>🍳 Breakfast</span><span className="font-bold text-blue-700 dark:text-blue-300">= {bfTotal||0}</span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {([["breakfastCoopen","Coopen"],["breakfastCoin","Coin"],["breakfastSign","Sign"]] as [keyof CiplaRow,string][]).map(([f,label])=>(
                    <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">{label}</span>{mblFld(f)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="mb-2">
                <div className="text-xs font-semibold text-gray-600 mb-1 bg-green-50 dark:bg-green-900/20 rounded px-2 py-0.5 flex justify-between">
                  <span>🍽 Lunch</span><span className="font-bold text-green-700 dark:text-green-300">= {luTotal||0}</span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {([["lunchCoopen","Coopen"],["lunchCoin","Coin"],["lunchSign","Sign"]] as [keyof CiplaRow,string][]).map(([f,label])=>(
                    <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">{label}</span>{mblFld(f)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="mb-3">
                <div className="text-xs font-semibold text-gray-600 mb-1 bg-blue-50 dark:bg-blue-900/20 rounded px-2 py-0.5 flex justify-between">
                  <span>🌙 Dinner</span><span className="font-bold text-blue-700 dark:text-blue-300">= {diTotal||0}</span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {([["dinnerCoopen","Coopen"],["dinnerCoin","Coin"],["dinnerSign","Sign"]] as [keyof CiplaRow,string][]).map(([f,label])=>(
                    <div key={f} className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
                      <span className="text-xs text-gray-400 mb-1">{label}</span>{mblFld(f)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={()=>handleSaveRow(row,idx)} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-1.5">
                  <Save className="w-4 h-4"/>Save
                </button>
                <button onClick={()=>handleDeleteRow(row,idx)} className="bg-red-500 hover:bg-red-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-center">
                  <Trash2 className="w-4 h-4"/>
                </button>
              </div>
            </div>
          );
        })}
        {/* Mobile Machine Data + Summary */}
        <div className="border rounded-xl overflow-hidden shadow-sm">
          <div className="flex items-center justify-between bg-slate-700 text-white px-3 py-2">
            <span className="text-sm font-bold">Billing Summary</span>
            <button onClick={()=>machineSaveMutation.mutate({bfMachine:parseInt(curMachineEdit.bf)||0,luMachine:parseInt(curMachineEdit.lu)||0,diMachine:parseInt(curMachineEdit.di)||0})}
              disabled={machineSaveMutation.isPending}
              className="bg-green-500 hover:bg-green-600 text-white rounded-lg px-3 py-1 text-xs font-bold">
              {machineSaveMutation.isPending?"Saving...":"Save Machine"}
            </button>
          </div>
          {([
            {label:"🍳 Breakfast",coopen:totBfCoopen,coin:totBfCoin,total:totBfTotal,mKey:"bf" as const,diff:totBfCoopen-(parseInt(curMachineEdit.bf)||0)},
            {label:"🍽 Lunch",coopen:totLuCoopen,coin:totLuCoin,total:totLuTotal,mKey:"lu" as const,diff:totLuCoopen-(parseInt(curMachineEdit.lu)||0)},
            {label:"🌙 Dinner",coopen:totDiCoopen,coin:totDiCoin,total:totDiTotal,mKey:"di" as const,diff:totDiCoopen-(parseInt(curMachineEdit.di)||0)},
          ]).map((s,i)=>(
            <div key={s.label} className="border-b p-3" style={{background:i%2===0?"#fff":"#f9f9f9"}}>
              <div className="text-sm font-semibold text-gray-700 mb-2">{s.label}</div>
              <div className="grid grid-cols-4 gap-2 text-xs text-center mb-2">
                <div><div className="text-gray-400 mb-1">Coopen</div><div className="font-bold">{s.coopen||0}</div></div>
                <div><div className="text-gray-400 mb-1">Coin</div><div className="font-bold">{s.coin||0}</div></div>
                <div><div className="text-gray-400 mb-1">Total</div><div className="font-bold">{s.total||0}</div></div>
                <div><div className="text-gray-400 mb-1">Diff</div><div className={`font-bold ${s.diff!==0?"text-red-600":"text-green-600"}`}>{(parseInt(curMachineEdit[s.mKey])||0)>0||s.coopen>0?s.diff:""}</div></div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-amber-700 font-medium">Machine:</span>
                <input type="number" min={0} value={curMachineEdit[s.mKey]}
                  onChange={e=>setMachineEdit({...curMachineEdit,[s.mKey]:e.target.value})}
                  className="flex-1 border-2 border-amber-400 rounded-lg text-sm text-center font-medium" style={{minHeight:36,padding:"4px"}}/>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Desktop Table View ── */}
      <div id="ubl3-desk" className="hidden md:block overflow-x-auto rounded-xl border shadow-sm">
        <table style={{borderCollapse:"collapse",minWidth:1100,fontFamily:"Arial,sans-serif",fontSize:12}}>
          <thead>
            <tr style={{background:"#1a3a5a",color:"white"}}>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:32}}>Sl</th>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:100}}>Date</th>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:46}}>Month</th>
              <th rowSpan={2} style={{padding:"6px 4px",border:"1px solid #334",width:44}}>Day</th>
              <th colSpan={4} style={{padding:"4px",border:"1px solid #334",background:"#4a5568"}}>Breakfast</th>
              <th colSpan={4} style={{padding:"4px",border:"1px solid #334",background:"#2d6a4f"}}>Lunch</th>
              <th colSpan={4} style={{padding:"4px",border:"1px solid #334",background:"#1a3a5a"}}>Dinner</th>
              <th rowSpan={2} style={{padding:"4px",border:"1px solid #334",width:40}}>Act</th>
            </tr>
            <tr style={{background:"#2a4a6a",color:"white"}}>
              {["Coopen","Coin","Sign","Total","Coopen","Coin","Sign","Total","Coopen","Coin","Sign","Total"].map((c,i)=>(
                <th key={i} style={{padding:"4px 2px",border:"1px solid #334",fontSize:10}}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row,idx)=>{
              const isSun=isSunday(row.entryDate);
              const bg=isSun?"#fff3cd":idx%2===0?"#fff":"#f9f9f9";
              const bfTotal=(row.breakfastCoopen||0)+(row.breakfastCoin||0)+(row.breakfastSign||0);
              const luTotal=(row.lunchCoopen||0)+(row.lunchCoin||0)+(row.lunchSign||0);
              const diTotal=(row.dinnerCoopen||0)+(row.dinnerCoin||0)+(row.dinnerSign||0);
              return (
                <tr key={idx} style={{background:bg}}>
                  <td style={{textAlign:"center",border:"1px solid #ccc",padding:"2px"}}>{idx+1}</td>
                  <td style={{border:"1px solid #ccc",padding:0}}>
                    <input type="date" value={row.entryDate} onChange={e=>handleCellChange(idx,"entryDate",e.target.value)}
                      style={{width:100,border:"none",background:"transparent",fontSize:11,padding:"3px 2px"}}/>
                  </td>
                  <td style={{textAlign:"center",border:"1px solid #ccc",fontSize:11}}>{parseInt(row.entryDate.split('-')[1])||row.month}</td>
                  <td style={{textAlign:"center",border:"1px solid #ccc",fontSize:11}}>{row.weekDay}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"breakfastCoopen")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"breakfastCoin")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"breakfastSign")}</td>
                  <td style={{border:"1px solid #ccc",textAlign:"center",fontWeight:"bold",background:"#f0f4ff"}}>{bfTotal||""}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"lunchCoopen")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"lunchCoin")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"lunchSign")}</td>
                  <td style={{border:"1px solid #ccc",textAlign:"center",fontWeight:"bold",background:"#f0f4ff"}}>{luTotal||""}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"dinnerCoopen")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"dinnerCoin")}</td>
                  <td style={{border:"1px solid #ccc",padding:0,textAlign:"center"}}>{numFld(row,idx,"dinnerSign")}</td>
                  <td style={{border:"1px solid #ccc",textAlign:"center",fontWeight:"bold",background:"#f0f4ff"}}>{diTotal||""}</td>
                  <td style={{border:"1px solid #ccc",padding:"2px",textAlign:"center"}}>
                    <button onClick={()=>handleSaveRow(row,idx)} title="Save" style={{color:"#2196f3",marginRight:4,background:"none",border:"none",cursor:"pointer"}}><Save style={{width:13,height:13}}/></button>
                    <button onClick={()=>handleDeleteRow(row,idx)} title="Delete" style={{color:"#e53e3e",background:"none",border:"none",cursor:"pointer"}}><Trash2 style={{width:13,height:13}}/></button>
                  </td>
                </tr>
              );
            })}
            <tr style={{background:"#e8f0fe",fontWeight:"bold"}}>
              <td colSpan={4} style={{textAlign:"center",border:"1px solid #ccc",padding:"4px"}}>Total</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totBfCoopen}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totBfCoin}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totBfSign}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",background:"#d0d8ff"}}>{totBfTotal}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totLuCoopen}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totLuCoin}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totLuSign}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",background:"#d0d8ff"}}>{totLuTotal}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totDiCoopen}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totDiCoin}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center"}}>{totDiSign}</td>
              <td style={{border:"1px solid #ccc",textAlign:"center",background:"#d0d8ff"}}>{totDiTotal}</td>
              <td style={{border:"1px solid #ccc"}}></td>
            </tr>
          </tbody>
        </table>
      </div>
      {/* Summary — desktop only */}
      <div className="mt-4 hidden md:flex justify-end">
        <div className="border rounded-xl overflow-hidden shadow-sm" style={{minWidth:520}}>
          <div style={{background:"#1a3a5a",color:"white",padding:"8px 12px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontWeight:"bold",fontSize:13}}>Billing Summary</span>
            <button onClick={()=>machineSaveMutation.mutate({bfMachine:parseInt(curMachineEdit.bf)||0,luMachine:parseInt(curMachineEdit.lu)||0,diMachine:parseInt(curMachineEdit.di)||0})}
              disabled={machineSaveMutation.isPending}
              style={{background:"#22c55e",color:"white",border:"none",borderRadius:4,padding:"3px 10px",cursor:"pointer",fontSize:12,fontWeight:"bold"}}>
              {machineSaveMutation.isPending?"Saving...":"Save Machine Data"}
            </button>
          </div>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
            <thead>
              <tr style={{background:"#2a4a6a",color:"white"}}>
                <th style={{padding:"6px 10px",textAlign:"left"}}>Particulars</th>
                <th style={{padding:"6px 8px",textAlign:"center"}}>Coopen</th>
                <th style={{padding:"6px 8px",textAlign:"center"}}>Coin</th>
                <th style={{padding:"6px 8px",textAlign:"center"}}>Total</th>
                <th style={{padding:"6px 8px",textAlign:"center",background:"#b45309"}}>Machine Data</th>
                <th style={{padding:"6px 8px",textAlign:"center"}}>Difference</th>
              </tr>
            </thead>
            <tbody>
              {([
                { label:"Breakfast", coopen:totBfCoopen, coin:totBfCoin, total:totBfTotal, mKey:"bf" as const },
                { label:"Lunch",     coopen:totLuCoopen, coin:totLuCoin, total:totLuTotal, mKey:"lu" as const },
                { label:"Dinner",    coopen:totDiCoopen, coin:totDiCoin, total:totDiTotal, mKey:"di" as const },
              ]).map((s,i)=>{
                const machineVal = parseInt(curMachineEdit[s.mKey])||0;
                const diff = s.coopen - machineVal;
                return (
                  <tr key={s.label} style={{background:i%2===0?"#fff":"#f9f9f9"}}>
                    <td style={{padding:"6px 10px",borderBottom:"1px solid #eee",fontWeight:"bold"}}>{s.label}</td>
                    <td style={{padding:"6px 8px",textAlign:"center",borderBottom:"1px solid #eee"}}>{s.coopen||""}</td>
                    <td style={{padding:"6px 8px",textAlign:"center",borderBottom:"1px solid #eee"}}>{s.coin||""}</td>
                    <td style={{padding:"6px 8px",textAlign:"center",fontWeight:"bold",borderBottom:"1px solid #eee"}}>{s.total||""}</td>
                    <td style={{padding:"3px 6px",textAlign:"center",borderBottom:"1px solid #eee",background:"#fff7ed",border:"1px solid #c97316"}}>
                      <input type="number" min={0} value={curMachineEdit[s.mKey]}
                        onChange={e=>setMachineEdit({...curMachineEdit,[s.mKey]:e.target.value})}
                        style={{width:60,textAlign:"center",border:"1px solid #c97316",borderRadius:3,padding:"2px 4px",fontSize:12,background:"transparent"}}/>
                    </td>
                    <td style={{padding:"6px 8px",textAlign:"center",fontWeight:"bold",color:diff!==0?"#c00":"#060",borderBottom:"1px solid #eee"}}>
                      {machineVal>0||s.coopen>0?diff:""}
                    </td>
                  </tr>
                );
              })}
              <tr style={{background:"#e8f0fe",fontWeight:"bold"}}>
                <td style={{padding:"5px 10px"}}>Total</td>
                <td style={{padding:"5px 8px",textAlign:"center"}}>{totBfCoopen+totLuCoopen+totDiCoopen}</td>
                <td style={{padding:"5px 8px",textAlign:"center"}}>{totBfCoin+totLuCoin+totDiCoin}</td>
                <td style={{padding:"5px 8px",textAlign:"center"}}>{totBfTotal+totLuTotal+totDiTotal}</td>
                <td style={{padding:"5px 8px",textAlign:"center",background:"#ffedd5"}}>{(parseInt(curMachineEdit.bf)||0)+(parseInt(curMachineEdit.lu)||0)+(parseInt(curMachineEdit.di)||0)}</td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div style={{display:"none"}}>{printTable}</div>
      <CiplaStatementPanel month={month} year={year}/>
    </div>
  );
}

// ============================================================
// HUL Date Entry Tab — Hindustan Unilever Limited (KPF / TEC)
// ============================================================

type HulRow = {
  id?: number;
  location: string;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  breakfast: number;
  lunch: number;
  eveningSnacks: number;
  nightSnacks: number;
  guestBreakfast: number;
  guestLunch: number;
  guestEveningSnacks: number;
  guestNightSnacks: number;
  _dirty?: boolean;
};

function hulRowDefaults(dateStr: string, month: number, year: number, location: string): HulRow {
  return { location, entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr), breakfast:0, lunch:0, eveningSnacks:0, nightSnacks:0, guestBreakfast:0, guestLunch:0, guestEveningSnacks:0, guestNightSnacks:0, _dirty:true };
}

// ============================================================
// HUL KPF Executive/Manager Snacks Tab
// "Number of Snacks Per Day For Executives & Managers"
// ============================================================

type ExecSnackRow = {
  id?: number;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  snacks: number;
  biscuit: number;
  chips: number;
  coldDrinkWater: number;
  shiftOfficerBreakfast: number;
  _dirty?: boolean;
};

function execSnackRowDefaults(dateStr: string, month: number, year: number): ExecSnackRow {
  return { entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr), snacks: 0, biscuit: 0, chips: 0, coldDrinkWater: 0, shiftOfficerBreakfast: 0, _dirty: true };
}

const EXEC_SNACK_FIELDS: (keyof ExecSnackRow)[] = ['snacks', 'biscuit', 'chips', 'coldDrinkWater', 'shiftOfficerBreakfast'];
const EXEC_SNACK_LABELS = ['Snacks', 'Biscuit', 'Chips', 'Cold Drink & Water', 'Shift Officer Breakfast'];

function HulKpfExecSnacksTab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const importRefExec = useRef<HTMLInputElement>(null);
  const [localRows, setLocalRows] = useState<ExecSnackRow[]>([]);
  useEffect(() => { setLocalRows([]); }, [month, year]);

  const { data: dbRows = [], isLoading, refetch } = useQuery<ExecSnackRow[]>({
    queryKey: ['/api/hul-kpf-exec-snacks', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/hul-kpf-exec-snacks?month=${month}&year=${year}`, { credentials: 'include' });
      const data = await res.json();
      return data.map((r: ExecSnackRow) => { const ed=normDate(r.entryDate); return { ...r, entryDate: ed, weekDay: getWeekDay(ed) }; });
    },
  });

  const generateRows = (freshRows?: ExecSnackRow[]) => {
    const source = freshRows ?? dbRows;
    const daysInMonth = getDaysInMonth(month, year);
    const scaffold: ExecSnackRow[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      scaffold.push(execSnackRowDefaults(ds, month, year));
    }
    const existing: Record<string, ExecSnackRow> = {};
    source.forEach(r => { existing[normDate(r.entryDate)] = r; });
    return scaffold.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g);
  };

  useEffect(() => {
    if (loadKey > 0) {
      refetch().then(result => { setLocalRows(generateRows((result.data || []) as ExecSnackRow[])); });
    }
  }, [loadKey]);

  const rows: ExecSnackRow[] = localRows.length > 0 ? localRows : dbRows.map(r => ({ ...r }));

  const createMutation = useMutation({
    mutationFn: async (data: ExecSnackRow) => {
      const res = await fetch('/api/hul-kpf-exec-snacks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: 'include' });
      return readSavedEntry(res);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['/api/hul-kpf-exec-snacks', month, year] }); qc.invalidateQueries({ queryKey: ['/api/hul-kpf-exec-snacks/yearly-summary'] }); },
  });
  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await fetch(`/api/hul-kpf-exec-snacks/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: 'include' });
      return readSavedEntry(res);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['/api/hul-kpf-exec-snacks', month, year] }); qc.invalidateQueries({ queryKey: ['/api/hul-kpf-exec-snacks/yearly-summary'] }); },
  });
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => { await fetch(`/api/hul-kpf-exec-snacks/${id}`, { method: 'DELETE', credentials: 'include' }); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['/api/hul-kpf-exec-snacks', month, year] }); qc.invalidateQueries({ queryKey: ['/api/hul-kpf-exec-snacks/yearly-summary'] }); },
  });

  const syncRows = () => { if (localRows.length === 0) setLocalRows(dbRows.map(r => ({ ...r }))); };

  const handleCellChange = (idx: number, field: keyof ExecSnackRow, value: string) => {
    syncRows();
    setLocalRows(prev => {
      const updated = [...prev];
      const row = { ...updated[idx] };
      (row as any)[field] = parseInt(value) || 0;
      row._dirty = true;
      updated[idx] = row;
      return updated;
    });
  };

  const handleEnterKey = (e: React.KeyboardEvent<HTMLInputElement>, colIdx: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const tbody = (e.target as HTMLElement).closest('tbody');
      if (!tbody) return;
      const allRows = Array.from(tbody.querySelectorAll('tr'));
      const currentTr = (e.target as HTMLElement).closest('tr');
      const rowIdx = allRows.indexOf(currentTr as HTMLTableRowElement);
      const nextTr = allRows[rowIdx + 1];
      if (nextTr) {
        const inputs = Array.from(nextTr.querySelectorAll('input:not([readonly])')) as HTMLInputElement[];
        if (inputs[colIdx]) inputs[colIdx].focus();
        else if (inputs[0]) inputs[0].focus();
      }
    }
  };

  const saveRow = async (row: ExecSnackRow) => {
    const { _dirty, id, ...data } = row;
    const saved = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync(row);
    setLocalRows(prev => reconcileSavedEntry(prev, rows, row, saved.id));
  };

  const handleSaveRow = async (idx: number) => {
    const row = rows[idx];
    if (!row.id && !row._dirty) { toast({ title: 'No changes to save' }); return; }
    try {
      await saveRow(row);
      toast({ title: 'Row saved' });
    } catch (e: any) { toast({ title: 'Error', description: e.message, variant: 'destructive' }); }
  };

  const handleDeleteRow = async (idx: number) => {
    const row = rows[idx];
    try {
      if (row.id) await deleteMutation.mutateAsync(row.id);
      const result = await refetch();
      setLocalRows(generateRows((result.data || []) as ExecSnackRow[]));
      toast({ title: 'Row cleared' });
    } catch (e: any) { toast({ title: 'Error', description: e.message, variant: 'destructive' }); }
  };

  const handleSaveAll = async () => {
    const dirty = rows.filter(r => r._dirty && (r.id || r.snacks || r.biscuit || r.chips || r.coldDrinkWater || r.shiftOfficerBreakfast));
    if (!dirty.length) { toast({ title: 'Nothing to save' }); return; }
    try {
      for (let idx = 0; idx < rows.length; idx++) {
        if (dirty.includes(rows[idx])) await saveRow(rows[idx]);
      }
      toast({ title: `Saved ${dirty.length} rows` });
    } catch (e: any) { toast({ title: 'Error', description: e.message, variant: 'destructive' }); }
  };

  const handleAutoFill = () => { setLocalRows(generateRows()); };

  const handleImportExcelExec = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    const mStart = `${year}-${String(month).padStart(2,'0')}-01`;
    const mEnd = `${year}-${String(month).padStart(2,'0')}-${String(getDaysInMonth(month, year)).padStart(2,'0')}`;
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const FIELD_MAP: Record<string, keyof ExecSnackRow> = {
        'Date': 'entryDate', 'Days': 'weekDay',
        'Snacks': 'snacks', 'Biscuit': 'biscuit', 'Chips': 'chips',
        'Cold Drink & Water': 'coldDrinkWater', 'Cold Drink and Water': 'coldDrinkWater',
        'Shift Officer Breakfast': 'shiftOfficerBreakfast',
      };
      // Find header row (first row with "Date")
      let headerRowIdx = 1;
      ws.eachRow((row, ri) => { if (String(row.getCell(2).value || '').includes('-') && ri > 1) return; if (String(row.getCell(1).value || '').toLowerCase().includes('date') || String(row.getCell(2).value || '').toLowerCase().includes('date')) headerRowIdx = ri; });
      const headers: string[] = [];
      ws.getRow(headerRowIdx).eachCell(cell => headers.push(String(cell.value ?? '').trim()));
      const fieldMap: Record<number, keyof ExecSnackRow> = {};
      headers.forEach((h, i) => { if (FIELD_MAP[h]) fieldMap[i] = FIELD_MAP[h]; });
      const imported: ExecSnackRow[] = [];
      ws.eachRow((row, ri) => {
        if (ri <= headerRowIdx) return;
        const r: any = { month, year, weekDay: '', _dirty: true };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci - 1]; if (!f) return;
          const v = cell.value;
          r[f] = (f === 'entryDate' || f === 'weekDay') ? String(v ?? '').trim() : (parseInt(String(v || 0)) || 0);
        });
        if (!r.entryDate || r.entryDate.toLowerCase().includes('total')) return;
        r.entryDate = normDate(r.entryDate);
        if (!r.weekDay) r.weekDay = getWeekDay(r.entryDate);
        imported.push(r as ExecSnackRow);
      });
      if (!imported.length) { toast({ title: 'No data found in file', variant: 'destructive' }); return; }
      const mismatch = imported.filter(r => r.entryDate < mStart || r.entryDate > mEnd);
      if (mismatch.length > 0) {
        toast({ title:"Date Mismatch — Import Cancelled", description:`File has dates outside ${MONTHS[month-1]} ${year}. Select the correct month and retry.`, variant:"destructive" });
        return;
      }
      setLocalRows(imported);
      toast({ title: `Imported ${imported.length} rows`, description: 'Review and click Save All to persist.' });
    } catch (err: any) { toast({ title: 'Import Failed', description: err.message, variant: 'destructive' }); }
  };

  const handleDeleteAllExec = async () => {
    const toDelete = rows.filter(r => r.id);
    if (!toDelete.length) { toast({ title: "Nothing to delete", description: "No saved records for this month." }); return; }
    if (!window.confirm(`Delete all ${toDelete.length} saved records for this month? This cannot be undone.`)) return;
    for (const row of toDelete) await deleteMutation.mutateAsync(row.id!);
    setLocalRows(generateRows([]));
    toast({ title: `Deleted ${toDelete.length} records` });
  };

  const handleResetExec = () => {
    if (!window.confirm("Reset all entries to blank? Unsaved changes will be lost.")) return;
    setLocalRows(generateRows([]));
  };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const printContent = printRef.current?.innerHTML;
    if (!printContent) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>HUL KPF Exec Snacks</title><style>
      *{box-sizing:border-box;}body{font-family:"Times New Roman",Times,serif;margin:0;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      h3,h4,p{text-align:center;margin:2px 0;}
      table{width:100%;border-collapse:collapse;margin-top:6px;}
      th,td{border:1px solid #333;padding:3px 5px;text-align:center;font-size:10pt;}
      th{background:#ffffff!important;color:#000!important;font-weight:bold;}
      .sun-row{background:#ffb380!important;}
      .total-row{font-weight:bold;background:#f0f0f0!important;}
      @media print{@page{margin:8mm;size:A4 portrait;}body{margin:0;}}
    </style></head><body>${printContent}</body></html>`, mode);

  };

  const handleExportExcel = async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('HUL KPF Exec Snacks');
    const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
    ws.mergeCells('A1:H1');
    const t1 = ws.getCell('A1'); t1.value = 'DJ Hospitality & Facility Management Pvt. Ltd.'; t1.font={bold:true,size:13}; t1.alignment={horizontal:'center'}; t1.border=thin;
    ws.mergeCells('A2:H2');
    const t2 = ws.getCell('A2'); t2.value = `Number of Snacks Per Day For Executives & Managers - ${MONTHS[month-1]} - ${year}`; t2.font={bold:true,size:11}; t2.alignment={horizontal:'center'}; t2.border=thin;
    const hdr = ws.addRow(['Sl.No.','Date','Days','Snacks','Biscuit','Chips','Cold Drink & Water','Shift Officer Breakfast']);
    hdr.eachCell(cell => { cell.font={bold:true}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    ws.columns = [7,14,8,10,10,10,16,20].map(w=>({width:w}));
    rows.forEach((r,i) => {
      const row = ws.addRow([i+1, safeFormat(r.entryDate), r.weekDay, r.snacks||'', r.biscuit||'', r.chips||'', r.coldDrinkWater||'', r.shiftOfficerBreakfast||'']);
      if (isSunday(r.entryDate)) row.eachCell(cell => { cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFB380'}}; });
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:'center'}; });
    });
    const tot = ws.addRow(['','Total','', rows.reduce((s,r)=>s+(r.snacks||0),0), rows.reduce((s,r)=>s+(r.biscuit||0),0), rows.reduce((s,r)=>s+(r.chips||0),0), rows.reduce((s,r)=>s+(r.coldDrinkWater||0),0), rows.reduce((s,r)=>s+(r.shiftOfficerBreakfast||0),0)]);
    tot.eachCell(cell => { cell.font={bold:true}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F0F0'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`HUL_KPF_Exec_Snacks_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const printTable = (
    <div ref={printRef}>
      <h3>DJ Hospitality &amp; Facility Management Pvt. Ltd.</h3>
      <p style={{fontWeight:'bold',textAlign:'center',margin:'3px 0'}}>Number of Snacks Per Day For Executives &amp; Managers - {MONTHS[month-1]} - {year}</p>
      <table>
        <thead>
          <tr>
            <th>Sl.No.</th><th>Date</th><th>Days</th><th>Snacks</th><th>Biscuit</th><th>Chips</th><th>Cold Drink &amp; Water</th><th>Shift Officer Breakfast</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row,i)=>(
            <tr key={i} className={isSunday(row.entryDate)?"sun-row":""}>
              <td>{i+1}</td><td>{safeFormat(row.entryDate)}</td><td>{row.weekDay}</td>
              <td>{row.snacks||""}</td><td>{row.biscuit||""}</td><td>{row.chips||""}</td><td>{row.coldDrinkWater||""}</td><td>{row.shiftOfficerBreakfast||""}</td>
            </tr>
          ))}
          <tr className="total-row">
            <td colSpan={3}>Total</td>
            <td>{rows.reduce((s,r)=>s+(r.snacks||0),0)||""}</td>
            <td>{rows.reduce((s,r)=>s+(r.biscuit||0),0)||""}</td>
            <td>{rows.reduce((s,r)=>s+(r.chips||0),0)||""}</td>
            <td>{rows.reduce((s,r)=>s+(r.coldDrinkWater||0),0)||""}</td>
            <td>{rows.reduce((s,r)=>s+(r.shiftOfficerBreakfast||0),0)||""}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin"/></div>;

  return (
    <div>
      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-sm font-semibold text-gray-600 mr-1">HUL KPF — Exec &amp; Managers Snacks</span>
        <div className="flex flex-wrap gap-2 ml-auto">
          <Button size="sm" variant="outline" onClick={handleAutoFill} className="h-9" data-testid="btn-exec-autofill">
            <Plus className="w-3.5 h-3.5 mr-1"/>Auto-Fill Month
          </Button>
          <Button size="sm" onClick={handleSaveAll} disabled={createMutation.isPending||updateMutation.isPending} className="h-9 bg-green-600 hover:bg-green-700 text-white" data-testid="btn-exec-save-all">
            <Save className="w-3.5 h-3.5 mr-1"/>Save All
          </Button>
          <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-9" data-testid="btn-exec-print">
            <Printer className="w-3.5 h-3.5 mr-1"/>Print
          </Button>
          <Button size="sm" variant="outline" onClick={handleExportExcel} className="h-9 text-green-700 border-green-300 hover:bg-green-50" data-testid="btn-exec-export">
            <FileDown className="w-3.5 h-3.5 mr-1"/>Export Excel
          </Button>
          <Button size="sm" variant="outline" onClick={() => importRefExec.current?.click()} className="h-9 text-blue-700 border-blue-300 hover:bg-blue-50" data-testid="btn-exec-import">
            <FileUp className="w-3.5 h-3.5 mr-1"/>Import Excel
          </Button>
          <input ref={importRefExec} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcelExec}/>
          <Button size="sm" variant="outline" onClick={handleResetExec} className="h-9 text-red-600 border-red-300 hover:bg-red-50" data-testid="btn-exec-reset">
            <RefreshCw className="w-3.5 h-3.5 mr-1"/>Reset
          </Button>
          <Button size="sm" variant="outline" onClick={handleDeleteAllExec} className="h-9 text-red-700 border-red-500 hover:bg-red-100" disabled={deleteMutation.isPending} data-testid="btn-exec-delete-all">
            <Trash2 className="w-3.5 h-3.5 mr-1"/>Delete All
          </Button>
        </div>
      </div>

      {/* Mobile card view */}
      <div className="block md:hidden space-y-2">
        {rows.map((row, idx) => {
          const isSun = isSunday(row.entryDate);
          const cardBg = isSun ? "bg-orange-50 border-orange-300" : "bg-white border-gray-200";
          return (
            <div key={idx} className={`border rounded-xl p-3 shadow-sm ${cardBg} ${row._dirty ? "ring-2 ring-yellow-300" : ""}`}>
              <div className="flex items-center gap-2 mb-2.5">
                <span className="text-xs font-bold text-gray-400">#{idx+1}</span>
                <span className="flex-1 text-sm font-semibold">{safeFormat(row.entryDate)}</span>
                <span className="text-xs font-semibold bg-green-100 text-green-700 rounded px-2 py-1">{row.weekDay}</span>
                {row._dirty && <span className="text-orange-500 font-bold text-xs">●</span>}
              </div>
              <div className="grid grid-cols-2 gap-1 mb-3">
                {EXEC_SNACK_FIELDS.map((f, fi) => (
                  <div key={f as string} className="flex flex-col items-center bg-gray-50 rounded-lg p-1.5">
                    <span className="text-xs text-gray-400 mb-1">{EXEC_SNACK_LABELS[fi]}</span>
                    <input type="number" min={0} inputMode="numeric" value={(row as any)[f]||""}
                      onChange={e => handleCellChange(idx, f, e.target.value)}
                      className="w-full text-center border border-gray-200 rounded-lg text-sm font-medium dark:bg-gray-900" style={{minHeight:38, padding:"4px 2px"}}/>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <button onClick={() => handleSaveRow(idx)} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-1.5">
                  <Save className="w-4 h-4"/>Save
                </button>
                <button onClick={() => handleDeleteRow(idx)} className="bg-red-500 hover:bg-red-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-center">
                  <Trash2 className="w-4 h-4"/>
                </button>
              </div>
            </div>
          );
        })}
        {rows.length > 0 && (
          <div className="border rounded-xl overflow-hidden shadow-sm">
            <div className="bg-gray-800 text-white px-3 py-2 text-sm font-bold">Totals — KPF Exec Snacks</div>
            <div className="grid grid-cols-2 divide-x divide-y">
              {EXEC_SNACK_FIELDS.map((f, fi) => (
                <div key={f as string} className="flex justify-between items-center px-3 py-2 text-sm">
                  <span className="text-gray-600">{EXEC_SNACK_LABELS[fi]}</span>
                  <span className="font-semibold">{rows.reduce((s,r)=>s+((r as any)[f]||0),0)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Desktop table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border shadow-sm">
        <table style={{borderCollapse:'collapse', minWidth:620, fontFamily:'Arial,sans-serif', fontSize:12}}>
          <thead>
            <tr>
              <th colSpan={8} style={{padding:'8px', border:'1px solid #ccc', textAlign:'center', fontSize:13, fontWeight:'bold', background:'#fff'}}>
                DJ Hospitality &amp; Facility Management Pvt. Ltd.
              </th>
            </tr>
            <tr>
              <th colSpan={8} style={{padding:'5px', border:'1px solid #ccc', textAlign:'center', fontSize:11, background:'#fff'}}>
                Number of Snacks Per Day For Executives &amp; Managers - {MONTHS[month-1]} - {year}
              </th>
            </tr>
            <tr style={{background:'#f5f5f5'}}>
              <th style={{padding:'5px', border:'1px solid #ccc', width:36}}>Sl.</th>
              <th style={{padding:'5px', border:'1px solid #ccc', minWidth:100}}>Date</th>
              <th style={{padding:'5px', border:'1px solid #ccc', width:48}}>Days</th>
              <th style={{padding:'5px', border:'1px solid #ccc', minWidth:72}}>Snacks</th>
              <th style={{padding:'5px', border:'1px solid #ccc', minWidth:72}}>Biscuit</th>
              <th style={{padding:'5px', border:'1px solid #ccc', minWidth:72}}>Chips</th>
              <th style={{padding:'5px', border:'1px solid #ccc', minWidth:110}}>Cold Drink &amp; Water</th>
              <th style={{padding:'5px', border:'1px solid #ccc', minWidth:140, background:'#fffbeb'}}>Shift Officer Breakfast<br/><span style={{fontSize:10,fontWeight:'normal',color:'#92400e'}}>@₹40/head</span></th>
              <th style={{padding:'5px', border:'1px solid #ccc', width:50}}>Act</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const isSun = isSunday(row.entryDate);
              const bg = isSun ? '#ffb380' : idx%2===0 ? '#fff' : '#f9f9f9';
              const numFld = (f: keyof ExecSnackRow, colIdx: number) => (
                <input type="number" min={0} value={(row as any)[f]||''} onChange={e=>handleCellChange(idx,f,e.target.value)}
                  onKeyDown={e=>handleEnterKey(e,colIdx)}
                  style={{width:64, border:'none', background:'transparent', textAlign:'center', fontSize:12, padding:0, outline:'none'}}/>
              );
              return (
                <tr key={idx} style={{background: bg}}>
                  <td style={{textAlign:'center', border:'1px solid #ccc', padding:'2px'}}>{idx+1}</td>
                  <td style={{textAlign:'center', border:'1px solid #ccc', padding:'3px 4px', fontSize:11, fontWeight:500}}>{safeFormat(row.entryDate)}</td>
                  <td style={{textAlign:'center', border:'1px solid #ccc', fontSize:11}}>{row.weekDay}</td>
                  <td style={{border:'1px solid #ccc', padding:0, textAlign:'center'}}>{numFld('snacks',0)}</td>
                  <td style={{border:'1px solid #ccc', padding:0, textAlign:'center'}}>{numFld('biscuit',1)}</td>
                  <td style={{border:'1px solid #ccc', padding:0, textAlign:'center'}}>{numFld('chips',2)}</td>
                  <td style={{border:'1px solid #ccc', padding:0, textAlign:'center'}}>{numFld('coldDrinkWater',3)}</td>
                  <td style={{border:'1px solid #ccc', padding:0, textAlign:'center', background:'#fffbeb'}}>{numFld('shiftOfficerBreakfast',4)}</td>
                  <td style={{border:'1px solid #ccc', padding:'2px', textAlign:'center'}}>
                    <button onClick={()=>handleSaveRow(idx)} title="Save" style={{color:'#22c55e', marginRight:4, background:'none', border:'none', cursor:'pointer'}}><Save style={{width:13,height:13}}/></button>
                    <button onClick={()=>handleDeleteRow(idx)} title="Clear" style={{color:'#e53e3e', background:'none', border:'none', cursor:'pointer'}}><Trash2 style={{width:13,height:13}}/></button>
                  </td>
                </tr>
              );
            })}
            <tr style={{background:'#f0f0f0', fontWeight:'bold'}}>
              <td colSpan={3} style={{textAlign:'center', border:'1px solid #ccc', padding:'4px'}}>Total</td>
              {EXEC_SNACK_FIELDS.map(f=>(
                <td key={f as string} style={{border:'1px solid #ccc', textAlign:'center', padding:'4px'}}>
                  {rows.reduce((s,r)=>s+((r as any)[f]||0),0)||''}
                </td>
              ))}
              <td style={{border:'1px solid #ccc'}}></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={{display:'none'}}>{printTable}</div>
    </div>
  );
}

// ─── HUL Special Order Tab ───────────────────────────────────────────────────
type SpecialOrderRow = {
  id?: number;
  month: number;
  year: number;
  slNo: number;
  orderType: 'Canteen' | 'Outside';
  dateOfSupply: string;
  particulars: string;
  qty: number;
  ratePerPlate: number;
  total: number;
  _dirty?: boolean;
};

function emptySpecialRow(slNo: number, month: number, year: number): SpecialOrderRow {
  return { month, year, slNo, orderType: 'Canteen', dateOfSupply: '', particulars: '', qty: 0, ratePerPlate: 0, total: 0, _dirty: false };
}

function SpecialOrderTab({ month, year, apiPath, title, splitByCategory = false }: { month: number; year: number; apiPath: string; title: string; splitByCategory?: boolean }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [rows, setRows] = useState<SpecialOrderRow[]>([emptySpecialRow(1, month, year)]);
  const [saving, setSaving] = useState(false);

  const { data: dbRows = [], isLoading } = useQuery<SpecialOrderRow[]>({
    queryKey: [apiPath, month, year],
    queryFn: async () => {
      const res = await fetch(`${apiPath}?month=${month}&year=${year}`, { credentials: 'include' });
      return res.json();
    },
    // No auto-polling: this query hydrates an editable form; a background
    // refetch would silently reset unsaved rows.
    refetchInterval: false,
  });

  useEffect(() => {
    if (dbRows.length > 0) {
      setRows(dbRows.map(r => ({ ...r, orderType: r.orderType === 'Outside' ? 'Outside' : 'Canteen', dateOfSupply: r.dateOfSupply || '', qty: Number(r.qty), ratePerPlate: Number(r.ratePerPlate), total: Number(r.total), _dirty: false })));
    } else {
      setRows([emptySpecialRow(1, month, year)]);
    }
  }, [dbRows, month, year]);

  const updateRow = (idx: number, field: keyof SpecialOrderRow, value: string | number) => {
    setRows(prev => {
      const next = [...prev];
      const row = { ...next[idx], [field]: value, _dirty: true };
      if (field === 'qty' || field === 'ratePerPlate') {
        const q = field === 'qty' ? Number(value) : Number(next[idx].qty);
        const r = field === 'ratePerPlate' ? Number(value) : Number(next[idx].ratePerPlate);
        row.total = parseFloat((q * r).toFixed(2));
      }
      next[idx] = row;
      return next;
    });
  };

  const addRow = () => {
    setRows(prev => [...prev, emptySpecialRow(prev.length + 1, month, year)]);
  };

  const insertRowAfter = (idx: number) => {
    setRows(prev => {
      const next = [...prev];
      next.splice(idx + 1, 0, { ...emptySpecialRow(idx + 2, month, year), orderType: prev[idx].orderType, _dirty: true });
      return next.map((row, rowIdx) => {
        const slNo = rowIdx + 1;
        return {
          ...row,
          slNo,
          _dirty: row._dirty || (Boolean(row.id) && row.slNo !== slNo),
        };
      });
    });
  };

  const deleteRow = async (idx: number) => {
    const row = rows[idx];
    if (row.id) {
      await fetch(`${apiPath}/${row.id}`, { method: 'DELETE', credentials: 'include' });
      qc.invalidateQueries({ queryKey: [apiPath, month, year] });
      qc.invalidateQueries({ queryKey: [apiPath] });
    }
    setRows(prev => prev.filter((_, i) => i !== idx).map((r, i) => ({ ...r, slNo: i + 1 })));
  };

  const saveAll = async () => {
    setSaving(true);
    try {
      for (const row of rows) {
        if (!row._dirty) continue;
        const payload = { month, year, slNo: row.slNo, ...(splitByCategory ? { orderType: row.orderType } : {}), dateOfSupply: row.dateOfSupply || '', particulars: row.particulars, qty: row.qty, ratePerPlate: row.ratePerPlate, total: row.total };
        let res: Response;
        if (row.id) {
          res = await fetch(`${apiPath}/${row.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), credentials: 'include' });
        } else {
          res = await fetch(apiPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), credentials: 'include' });
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.message || `Could not save row ${row.slNo} (error ${res.status}) — please log in again if needed.`);
        }
      }
      await qc.invalidateQueries({ queryKey: [apiPath, month, year] });
      await qc.invalidateQueries({ queryKey: [apiPath] });
      toast({ title: 'Saved', description: 'Special orders saved successfully.' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(title.slice(0, 31));
      const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
      const mkFill = (argb: string) => ({ type:'pattern' as const, pattern:'solid' as const, fgColor:{argb} });
      const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

      ws.columns = [{ width: 8 }, { width: 16 }, { width: 40 }, { width: 10 }, { width: 16 }, { width: 14 }];
      const addSection = (sectionRows: SpecialOrderRow[], sectionTitle: string) => {
        const titleRow = ws.addRow([sectionTitle]);
        ws.mergeCells(`A${titleRow.number}:F${titleRow.number}`);
        titleRow.getCell(1).font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
        titleRow.getCell(1).fill = mkFill('FF1e3a5f');
        titleRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
        titleRow.height = 24;

        const hdr = ws.addRow(['Sl. No.', 'Date of Supply', 'Particulars', 'Qty', 'Rate Per Plate', 'Total']);
        hdr.eachCell((c: any) => {
          c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
          c.fill = mkFill('FF3b82f6'); c.border = thin;
          c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        });
        hdr.height = 22;
        sectionRows.forEach((row, idx) => {
          const dr = ws.addRow([row.slNo, safeFormat(row.dateOfSupply), row.particulars, row.qty || '', row.ratePerPlate || '', row.total || '']);
          dr.eachCell((c: any, ci: number) => {
            c.border = thin; c.alignment = { horizontal: ci === 3 ? 'left' : 'center', vertical: 'middle' };
            c.fill = mkFill(idx % 2 === 0 ? 'FFF8FAFC' : 'FFFFFFFF');
            c.font = { size: 10 };
          });
        });
        const subtotal = sectionRows.reduce((s, r) => s + Number(r.total), 0);
        const totalRow = ws.addRow(['', '', splitByCategory ? 'Total' : 'Grand Total', '', '', subtotal]);
        totalRow.eachCell((c: any) => {
          c.border = thin; c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
          c.fill = mkFill('FF1e3a5f'); c.alignment = { horizontal: 'center', vertical: 'middle' };
        });
      };
      if (splitByCategory) {
        const canteenTotal = rows.filter(row => row.orderType === 'Canteen').reduce((sum, row) => sum + Number(row.total), 0);
        const outsideTotal = rows.filter(row => row.orderType === 'Outside').reduce((sum, row) => sum + Number(row.total), 0);
        (['Canteen', 'Outside'] as const).forEach(orderType => {
          const sectionRows = rows.filter(row => row.orderType === orderType);
          addSection(sectionRows, `${title.replace(' —', '')} ${orderType} — ${MONTHS[month-1]} ${year}`);
          ws.addRow([]);
        });
        const serviceCharge = Math.round(outsideTotal * 0.07);
        const addSummaryRow = (label: string, amount: number) => {
          const summaryRow = ws.addRow([label, '', '', '', '', amount]);
          ws.mergeCells(`A${summaryRow.number}:E${summaryRow.number}`);
          summaryRow.eachCell((cell: any) => {
            cell.border = thin;
            cell.font = { bold: true, size: 10 };
            cell.alignment = { horizontal: 'right', vertical: 'middle' };
          });
          summaryRow.getCell(6).numFmt = '#,##0.##';
        };
        addSummaryRow('Service Charges 7%', serviceCharge);
        addSummaryRow('Total', outsideTotal + serviceCharge);
        addSummaryRow('Grand Total', canteenTotal + outsideTotal + serviceCharge);
      } else {
        addSection(rows, `${title} — ${MONTHS[month-1]} ${year}`);
      }

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = `${title.replace(/[^a-z0-9]+/gi, '_')}_${MONTHS[month-1]}_${year}.xlsx`; a.click();
    } catch (err: any) { toast({ title: 'Export failed', description: err.message, variant: 'destructive' }); }
  };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const th = 'border:1px solid #94a3b8;padding:6px 10px;font-size:10px;text-align:center;background:#3b82f6;color:#fff;font-weight:bold;';
    const td = (i: number) => `border:1px solid #e2e8f0;padding:5px 8px;font-size:10px;background:${i%2===0?'#f8fafc':'#fff'};`;
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const renderSection = (sectionRows: SpecialOrderRow[], sectionTitle: string) => {
      const bodyRows = sectionRows.map((row, idx) => `
        <tr>
          <td style="${td(idx)}text-align:center;">${splitByCategory ? idx + 1 : row.slNo}</td>
          <td style="${td(idx)}text-align:center;">${escapeHtml(safeFormat(row.dateOfSupply))}</td>
          <td style="${td(idx)}text-align:left;">${escapeHtml(row.particulars)}</td>
          <td style="${td(idx)}text-align:center;">${row.qty || ''}</td>
          <td style="${td(idx)}text-align:center;">${row.ratePerPlate || ''}</td>
          <td style="${td(idx)}text-align:center;font-weight:600;">${row.total || ''}</td>
        </tr>`).join('');
      const subtotal = sectionRows.reduce((s, r) => s + Number(r.total), 0);
      return `<h3 style="text-align:center;color:#1e3a5f;margin:12px 0 4px;">${escapeHtml(sectionTitle)}</h3>
        <table>
          <thead><tr>
            <th style="${th}width:60px;">Sl. No.</th>
            <th style="${th}width:100px;">Date of Supply</th>
            <th style="${th}text-align:left;">Particulars</th>
            <th style="${th}width:70px;">Qty</th>
            <th style="${th}width:120px;">Rate Per Plate</th>
            <th style="${th}width:100px;">Total</th>
          </tr></thead>
          <tbody>${bodyRows}</tbody>
          <tfoot><tr>
            <td colspan="5" style="border:1px solid #94a3b8;padding:6px 10px;font-size:10px;font-weight:bold;text-align:right;background:#1e3a5f;color:#fff;">${splitByCategory ? 'Total' : 'Grand Total'}</td>
            <td style="border:1px solid #94a3b8;padding:6px 10px;font-size:10px;font-weight:bold;text-align:center;background:#1e3a5f;color:#fff;">${subtotal.toFixed(2)}</td>
          </tr></tfoot>
        </table>`;
    };
    let sections: string[];
    if (splitByCategory) {
      const canteenTotal = rows.filter(row => row.orderType === 'Canteen').reduce((sum, row) => sum + Number(row.total), 0);
      const outsideTotal = rows.filter(row => row.orderType === 'Outside').reduce((sum, row) => sum + Number(row.total), 0);
      const serviceCharge = Math.round(outsideTotal * 0.07);
      const summaryRow = (label: string, amount: number) => `<tr>
        <td colspan="5" style="border:1px solid #94a3b8;padding:6px 10px;font-size:10px;font-weight:bold;text-align:right;">${label}</td>
        <td style="border:1px solid #94a3b8;padding:6px 10px;font-size:10px;font-weight:bold;text-align:right;">${amount.toLocaleString('en-IN')}</td>
      </tr>`;
      const summary = `<table><tbody>
        ${summaryRow('Service Charges 7%', serviceCharge)}
        ${summaryRow('Total', outsideTotal + serviceCharge)}
        ${summaryRow('Grand Total', canteenTotal + outsideTotal + serviceCharge)}
      </tbody></table>`;
      sections = (['Canteen', 'Outside'] as const).map(orderType =>
        renderSection(rows.filter(row => row.orderType === orderType), `${title.replace(' —', '')} ${orderType} — ${MONTHS[month-1]} ${year}`));
      sections.push(summary);
    } else {
      sections = [renderSection(rows, `${title} — ${MONTHS[month-1]} ${year}`)];
    }
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>${title}</title><style>body{font-family:Arial,sans-serif;margin:16px;}table{border-collapse:collapse;width:100%;margin-bottom:18px;}h3{page-break-after:avoid;}tr{page-break-inside:avoid;}</style></head>
    <body>
      ${sections.join('')}
    </body></html>`, mode);

  };

  const grandTotal = rows.reduce((s, r) => s + Number(r.total), 0);
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div>
          <h3 className="font-semibold text-base text-blue-900">{title}</h3>
          <p className="text-xs text-muted-foreground">{MONTHS[month-1]} {year}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-8 text-xs gap-1">
            🖨️ Print
          </Button>
          <Button size="sm" variant="outline" onClick={handleExportExcel} className="h-8 text-xs gap-1 text-green-700 border-green-300 hover:bg-green-50">
            📊 Excel
          </Button>
          <Button size="sm" onClick={saveAll} disabled={saving} className="h-8 text-xs gap-1 bg-blue-700 hover:bg-blue-800">
            {saving ? '⏳ Saving…' : '💾 Save All'}
          </Button>
        </div>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="flex items-center justify-center py-16"><Loader2 className="w-7 h-7 animate-spin text-blue-500" /></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="border-collapse w-full text-sm">
            <thead>
              <tr style={{ background: '#3b82f6' }}>
                <th className="border border-blue-400 px-3 py-2.5 text-white font-bold text-center w-14">Sl. No.</th>
                {splitByCategory && <th className="border border-blue-400 px-3 py-2.5 text-white font-bold text-center w-28">Order Type</th>}
                <th className="border border-blue-400 px-3 py-2.5 text-white font-bold text-center w-32">Date of Supply</th>
                <th className="border border-blue-400 px-4 py-2.5 text-white font-bold text-left">Particulars</th>
                <th className="border border-blue-400 px-3 py-2.5 text-white font-bold text-center w-20">Qty</th>
                <th className="border border-blue-400 px-3 py-2.5 text-white font-bold text-center w-28">Rate Per Plate</th>
                <th className="border border-blue-400 px-3 py-2.5 text-white font-bold text-center w-24">Total</th>
                <th className="border border-blue-400 px-2 py-2.5 text-white font-bold text-center w-10"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={idx} className={row._dirty ? 'ring-1 ring-inset ring-yellow-400' : idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                  <td className="border border-slate-200 px-2 py-1 text-center text-slate-500 font-mono text-xs">{row.slNo}</td>
                  {splitByCategory && (
                    <td className="border border-slate-200 px-2 py-1">
                      <Select value={row.orderType} onValueChange={value => updateRow(idx, 'orderType', value as SpecialOrderRow['orderType'])}>
                        <SelectTrigger className="h-8 text-xs" data-testid={`select-order-type-${idx}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Canteen">Canteen</SelectItem>
                          <SelectItem value="Outside">Outside</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                  )}
                  <td className="border border-slate-200 px-2 py-1">
                    <input
                      type="date"
                      className="w-full border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400 rounded px-1 text-sm text-center"
                      value={row.dateOfSupply || ''}
                      onChange={e => updateRow(idx, 'dateOfSupply', e.target.value)}
                      data-testid={`input-date-supply-${idx}`}
                    />
                  </td>
                  <td className="border border-slate-200 px-2 py-1">
                    <input
                      type="text"
                      className="w-full border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400 rounded px-1 text-sm"
                      value={row.particulars}
                      placeholder="Enter item description…"
                      onChange={e => updateRow(idx, 'particulars', e.target.value)}
                      data-testid={`input-particulars-${idx}`}
                    />
                  </td>
                  <td className="border border-slate-200 px-2 py-1">
                    <input
                      type="number"
                      className="w-full border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400 rounded px-1 text-center text-sm"
                      value={row.qty || ''}
                      min={0}
                      onChange={e => updateRow(idx, 'qty', parseFloat(e.target.value) || 0)}
                      data-testid={`input-qty-${idx}`}
                    />
                  </td>
                  <td className="border border-slate-200 px-2 py-1">
                    <input
                      type="number"
                      className="w-full border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400 rounded px-1 text-center text-sm"
                      value={row.ratePerPlate || ''}
                      min={0}
                      step={0.01}
                      onChange={e => updateRow(idx, 'ratePerPlate', parseFloat(e.target.value) || 0)}
                      data-testid={`input-rate-${idx}`}
                    />
                  </td>
                  <td className="border border-slate-200 px-2 py-1 text-center font-semibold text-blue-900 bg-blue-50">
                    {row.total > 0 ? row.total.toFixed(2) : ''}
                  </td>
                  <td className="border border-slate-200 px-1 py-1 text-center">
                    <button
                      onClick={() => insertRowAfter(idx)}
                      className="text-blue-500 hover:text-blue-700 hover:bg-blue-50 rounded p-0.5 transition-colors"
                      title="Insert row below"
                      aria-label={`Insert special order row after ${idx + 1}`}
                      data-testid={`btn-insert-special-row-${idx}`}
                    ><Plus className="w-4 h-4" /></button>
                    <button
                      onClick={() => deleteRow(idx)}
                      className="text-red-400 hover:text-red-600 hover:bg-red-50 rounded p-0.5 transition-colors"
                      title="Delete row"
                      data-testid={`btn-delete-row-${idx}`}
                    >✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr style={{ background: '#1e3a5f' }}>
                <td colSpan={splitByCategory ? 6 : 5} className="border border-slate-600 px-4 py-2 text-right font-bold text-white text-sm">Grand Total</td>
                <td className="border border-slate-600 px-2 py-2 text-center font-bold text-white text-sm">
                  {grandTotal > 0 ? grandTotal.toFixed(2) : ''}
                </td>
                <td className="border border-slate-600" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Add Row button */}
      <Button size="sm" variant="outline" onClick={addRow} className="h-8 text-xs gap-1 border-dashed border-blue-300 text-blue-700 hover:bg-blue-50" data-testid="btn-add-special-row">
        + Add Row
      </Button>
    </div>
  );
}

function HulSnackSupplyTab({ month, year }: { month: number; year: number }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const rateQuery = useDateEntryRates("hul", year);
  const supplyRates = rateQuery.data?.find(row => row.month === month)?.rates ?? DATE_ENTRY_RATE_DEFAULTS.hul;
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const daysInMonth = new Date(year, month, 0).getDate();
  const dateKey = (d: number) => `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  const dispDate = (d: number) => `${String(d).padStart(2,'0')}-${String(month).padStart(2,'0')}-${year}`;
  const dayName = (d: number) => DAYS[new Date(year, month - 1, d).getDay()];

  type SnackRow = { chips: string; biscuit: string; sugar: string };
  const blank = (): SnackRow[] => Array.from({ length: daysInMonth }, () => ({ chips: '', biscuit: '', sugar: '' }));
  const [rows, setRows] = useState<SnackRow[]>(blank());
  const [saving, setSaving] = useState(false);

  const [sugarRate, setSugarRate] = useState('');

  const { data: snackData, isLoading } = useQuery<{ rows: any[]; sugarRate: number }>({
    queryKey: ['/api/hul-snack-supply', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/hul-snack-supply?month=${month}&year=${year}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Could not load snack supply data');
      return res.json();
    },
    refetchInterval: false,
  });
  const dbRows = useMemo(() => snackData?.rows ?? [], [snackData]);

  useEffect(() => {
    setSugarRate(snackData?.sugarRate ? String(snackData.sugarRate) : '');
  }, [snackData, month, year]);

  useEffect(() => {
    const next = blank();
    dbRows.forEach(r => {
      const d = parseInt(String(r.entryDate).slice(8, 10), 10);
      if (d >= 1 && d <= daysInMonth) {
        next[d - 1] = {
          chips: r.chips ? String(r.chips) : '',
          biscuit: r.biscuit ? String(r.biscuit) : '',
          sugar: r.sugar ? String(r.sugar) : '',
        };
      }
    });
    setRows(next);
  }, [dbRows, month, year]);

  const setCell = (idx: number, f: keyof SnackRow, v: string) =>
    setRows(prev => prev.map((r, i) => (i === idx ? { ...r, [f]: v } : r)));
  const tot = (f: keyof SnackRow) => rows.reduce((s, r) => s + (parseFloat(r[f]) || 0), 0);
  const sugarRateNum = parseFloat(sugarRate) || 0;
  const chipsAmt = tot('chips') * supplyRates.snackSupplyChips;
  const biscuitAmt = tot('biscuit') * supplyRates.snackSupplyBiscuit;
  const sugarAmt = tot('sugar') * sugarRateNum;
  const grandAmt = chipsAmt + biscuitAmt + sugarAmt;
  const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const save = async () => {
    setSaving(true);
    try {
      const payload = rows.map((r, i) => ({
        entryDate: dateKey(i + 1),
        chips: parseFloat(r.chips) || 0,
        biscuit: parseFloat(r.biscuit) || 0,
        sugar: parseFloat(r.sugar) || 0,
      }));
      const res = await fetch('/api/hul-snack-supply', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ month, year, rows: payload, sugarRate: sugarRateNum }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || `Save failed (error ${res.status})`);
      }
      await qc.invalidateQueries({ queryKey: ['/api/hul-snack-supply', month, year] });
      toast({ title: 'Saved', description: 'Snacks supply data saved.' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const exportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('TEC Snacks Supply');
      const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
      ws.mergeCells('A1:E1');
      ws.getCell('A1').value = 'DJ Hospitality & Facility Management Pvt. Ltd.';
      ws.getCell('A1').font = { bold: true, size: 14 };
      ws.getCell('A1').alignment = { horizontal: 'center' };
      ws.mergeCells('A2:E2');
      ws.getCell('A2').value = `Snacks For Sugar Supply — ${MONTHS[month-1]} ${year}`;
      ws.getCell('A2').alignment = { horizontal: 'center' };
      const hdr = ws.addRow(['Date', 'Days', 'Chips', 'Biscuit', 'Sugar']);
      hdr.eachCell((c: any) => { c.font = { bold: true }; c.border = thin; c.alignment = { horizontal: 'center' };
        c.fill = { type:'pattern' as const, pattern:'solid' as const, fgColor:{ argb:'FFA9C8EE' } }; });
      rows.forEach((r, i) => {
        const dr = ws.addRow([dispDate(i + 1), dayName(i + 1), parseFloat(r.chips) || '', parseFloat(r.biscuit) || '', parseFloat(r.sugar) || '']);
        dr.eachCell((c: any) => { c.border = thin; c.alignment = { horizontal: 'center' }; });
      });
      const tr = ws.addRow(['Total', '', tot('chips'), tot('biscuit'), tot('sugar')]);
      tr.eachCell((c: any) => { c.font = { bold: true }; c.border = thin; c.alignment = { horizontal: 'center' }; });
      const addSummary = (label: string, a: any, b: any, c2: any, bold = false) => {
        const sr = ws.addRow([label, '', a, b, c2]);
        sr.eachCell((c: any) => { c.font = { bold }; c.border = thin; c.alignment = { horizontal: 'center' }; });
      };
      addSummary('Rate (₹)', supplyRates.snackSupplyChips, supplyRates.snackSupplyBiscuit, sugarRateNum);
      addSummary('Amount (₹)', chipsAmt, biscuitAmt, sugarAmt);
      addSummary('Grand Total (₹)', '', '', grandAmt, true);
      ws.columns = [{ width: 14 }, { width: 8 }, { width: 12 }, { width: 12 }, { width: 12 }];
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = `HUL_TEC_SnacksSupply_${MONTHS[month-1]}_${year}.xlsx`; a.click();
    } catch (err: any) { toast({ title: 'Export failed', description: err.message, variant: 'destructive' }); }
  };

  const print = (mode: DateEntryPrintMode) => {
    const cell = 'border:1px solid #333;padding:3px 8px;text-align:center;font-size:11px;';
    const body = rows.map((r, i) => {
      const dn = dayName(i + 1);
      const bg = dn === 'Sun' ? 'background:#f4b084;' : dn === 'Sat' ? 'background:#fce4d6;' : '';
      return `<tr style="${bg}"><td style="${cell}">${dispDate(i + 1)}</td><td style="${cell}">${dn}</td><td style="${cell}">${r.chips}</td><td style="${cell}">${r.biscuit}</td><td style="${cell}">${r.sugar}</td></tr>`;
    }).join('');
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>TEC Snacks Supply</title></head><body style="font-family:Arial,sans-serif;margin:16px;">
      <h3 style="text-align:center;margin:0;border:1px solid #333;padding:6px;">DJ Hospitality &amp; Facility Management Pvt. Ltd.</h3>
      <p style="text-align:center;margin:0;border:1px solid #333;border-top:0;padding:3px;font-size:11px;font-weight:bold;">Snacks For Sugar Supply — ${MONTHS[month-1]} ${year}</p>
      <table style="border-collapse:collapse;width:100%;">
        <thead><tr style="background:#a9c8ee;"><th style="${cell}">Date</th><th style="${cell}">Days</th><th style="${cell}">Chips</th><th style="${cell}">Biscuit</th><th style="${cell}">Sugar</th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr style="font-weight:bold;"><td style="${cell}" colspan="2">Total</td><td style="${cell}">${tot('chips')}</td><td style="${cell}">${tot('biscuit')}</td><td style="${cell}">${tot('sugar')}</td></tr>
          <tr><td style="${cell}" colspan="2">Rate (₹)</td><td style="${cell}">${supplyRates.snackSupplyChips}</td><td style="${cell}">${supplyRates.snackSupplyBiscuit}</td><td style="${cell}">${sugarRateNum}</td></tr>
          <tr><td style="${cell}" colspan="2">Amount (₹)</td><td style="${cell}">${money(chipsAmt)}</td><td style="${cell}">${money(biscuitAmt)}</td><td style="${cell}">${money(sugarAmt)}</td></tr>
          <tr style="font-weight:bold;"><td style="${cell}" colspan="4">Grand Total (₹)</td><td style="${cell}">${money(grandAmt)}</td></tr></tfoot>
      </table></body></html>`, mode);

  };

  const importRef = useRef<HTMLInputElement>(null);

  const autoFillMonth = () => {
    const input = window.prompt('Chips & Biscuit qty per working day (Mon–Sat)? Sirf khali cells fill honge.', '60');
    if (input === null) return;
    const qty = parseFloat(input);
    if (!qty || qty < 0) { toast({ title: 'Invalid qty', variant: 'destructive' }); return; }
    setRows(prev => prev.map((r, i) => {
      if (dayName(i + 1) === 'Sun') return r;
      return { ...r, chips: r.chips || String(qty), biscuit: r.biscuit || String(qty) };
    }));
    toast({ title: 'Auto-filled', description: 'Ab Save All dabayein.' });
  };

  const resetRows = () => {
    setRows(() => {
      const next = blank();
      dbRows.forEach(r => {
        const d = parseInt(String(r.entryDate).slice(8, 10), 10);
        if (d >= 1 && d <= daysInMonth) {
          next[d - 1] = { chips: r.chips ? String(r.chips) : '', biscuit: r.biscuit ? String(r.biscuit) : '', sugar: r.sugar ? String(r.sugar) : '' };
        }
      });
      return next;
    });
    setSugarRate(snackData?.sugarRate ? String(snackData.sugarRate) : '');
    toast({ title: 'Reset', description: 'Saved data wapas load ho gaya.' });
  };

  const deleteAll = async () => {
    if (!window.confirm(`${MONTHS[month-1]} ${year} ka saara Special Order TEC data delete karna hai?`)) return;
    setSaving(true);
    try {
      const payload = Array.from({ length: daysInMonth }, (_, i) => ({ entryDate: dateKey(i + 1), chips: 0, biscuit: 0, sugar: 0 }));
      const res = await fetch('/api/hul-snack-supply', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ month, year, rows: payload, sugarRate: 0 }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || `Delete failed (error ${res.status})`);
      }
      setRows(blank());
      setSugarRate('');
      await qc.invalidateQueries({ queryKey: ['/api/hul-snack-supply'] });
      toast({ title: 'Deleted', description: 'Month ka data delete ho gaya.' });
    } catch (err: any) {
      toast({ title: 'Delete failed', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('TEC Snacks Template');
      const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
      const hdr = ws.addRow(['Date', 'Days', 'Chips', 'Biscuit', 'Sugar']);
      hdr.eachCell((c: any) => { c.font = { bold: true }; c.border = thin; c.alignment = { horizontal: 'center' };
        c.fill = { type:'pattern' as const, pattern:'solid' as const, fgColor:{ argb:'FFA9C8EE' } }; });
      for (let d = 1; d <= daysInMonth; d++) {
        const dr = ws.addRow([dispDate(d), dayName(d), '', '', '']);
        dr.eachCell((c: any) => { c.border = thin; c.alignment = { horizontal: 'center' }; });
      }
      ws.columns = [{ width: 14 }, { width: 8 }, { width: 12 }, { width: 12 }, { width: 12 }];
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = `HUL_TEC_SnacksSupply_Template_${MONTHS[month-1]}_${year}.xlsx`; a.click();
    } catch (err: any) { toast({ title: 'Template failed', description: err.message, variant: 'destructive' }); }
  };

  const importExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = '';
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const num = (v: any) => {
        if (v && typeof v === 'object' && 'result' in v) v = (v as any).result;
        const n = parseFloat(String(v ?? '').replace(/,/g, ''));
        return n > 0 ? String(n) : '';
      };
      const dayOf = (v: any): number | null => {
        if (v instanceof Date) {
          return v.getUTCMonth() + 1 === month && v.getUTCFullYear() === year ? v.getUTCDate() : null;
        }
        const m = String(v ?? '').trim().match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
        if (m && parseInt(m[2], 10) === month && parseInt(m[3], 10) === year) return parseInt(m[1], 10);
        return null;
      };
      const next = rows.map(r => ({ ...r }));
      let count = 0;
      ws.eachRow(row => {
        const d = dayOf(row.getCell(1).value);
        if (!d || d > daysInMonth) return;
        next[d - 1] = { chips: num(row.getCell(3).value), biscuit: num(row.getCell(4).value), sugar: num(row.getCell(5).value) };
        count++;
      });
      if (!count) throw new Error(`File me ${MONTHS[month-1]} ${year} ki koi date nahi mili (Date column dd-mm-yyyy)`);
      setRows(next);
      toast({ title: 'Imported', description: `${count} rows load hui. Save All dabayein.` });
    } catch (err: any) { toast({ title: 'Import failed', description: err.message, variant: 'destructive' }); }
  };

  const inp = 'w-full border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400 rounded px-1 text-center text-sm';

  return (
    <div className="space-y-3">
      <input ref={importRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={importExcel} />
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div>
          <h3 className="font-semibold text-base text-blue-900">HUL TEC — Special Order: Snacks For Sugar Supply</h3>
          <p className="text-xs text-muted-foreground">{MONTHS[month-1]} {year}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" variant="outline" onClick={autoFillMonth} className="h-8 text-xs" data-testid="btn-snack-autofill">
            <Plus className="w-3.5 h-3.5 mr-1"/>Auto-Fill Month
          </Button>
          <Button size="sm" onClick={save} disabled={saving} className="h-8 text-xs bg-blue-700 hover:bg-blue-800" data-testid="btn-save-snack-supply">
            {saving ? '⏳ Saving…' : '💾 Save All'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => choosePrint(print)} className="h-8 text-xs">🖨️ Print</Button>
          <Button size="sm" variant="outline" onClick={exportExcel} className="h-8 text-xs text-green-700 border-green-300 hover:bg-green-50">📊 Export Excel</Button>
          <Button size="sm" variant="outline" onClick={downloadTemplate} className="h-8 text-xs text-purple-700 border-purple-300 hover:bg-purple-50" data-testid="btn-snack-template">
            <FileDown className="w-3.5 h-3.5 mr-1"/>Template
          </Button>
          <Button size="sm" variant="outline" onClick={() => importRef.current?.click()} className="h-8 text-xs text-blue-700 border-blue-300 hover:bg-blue-50" data-testid="btn-snack-import">
            <FileUp className="w-3.5 h-3.5 mr-1"/>Import Excel
          </Button>
          <Button size="sm" variant="outline" onClick={resetRows} className="h-8 text-xs" data-testid="btn-snack-reset">
            <RefreshCw className="w-3.5 h-3.5 mr-1"/>Reset
          </Button>
          <Button size="sm" variant="outline" onClick={deleteAll} disabled={saving} className="h-8 text-xs text-red-700 border-red-500 hover:bg-red-100" data-testid="btn-snack-delete-all">
            <Trash2 className="w-3.5 h-3.5 mr-1"/>Delete All
          </Button>
        </div>
      </div>
      {isLoading ? (
        <div className="flex items-center justify-center py-16"><Loader2 className="w-7 h-7 animate-spin text-blue-500" /></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 max-w-xl">
          <table className="border-collapse w-full text-sm">
            <thead>
              <tr style={{ background: '#a9c8ee' }}>
                {['Date', 'Days', 'Chips', 'Biscuit', 'Sugar'].map(h => (
                  <th key={h} className="border border-slate-300 px-3 py-2 text-center font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const dn = dayName(i + 1);
                const bg = dn === 'Sun' ? '#f4b084' : dn === 'Sat' ? '#fce4d6' : undefined;
                return (
                  <tr key={i} style={{ background: bg }}>
                    <td className="border border-slate-300 px-2 py-1 text-center">{dispDate(i + 1)}</td>
                    <td className="border border-slate-300 px-2 py-1 text-center">{dn}</td>
                    {(['chips', 'biscuit', 'sugar'] as const).map(f => (
                      <td key={f} className="border border-slate-300 px-1 py-0.5">
                        <input type="number" min={0} className={inp} value={r[f]}
                          id={`snack-${f}-${i}`}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === 'ArrowDown') {
                              e.preventDefault();
                              const nx = document.getElementById(`snack-${f}-${i + 1}`) as HTMLInputElement | null;
                              nx?.focus(); nx?.select();
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              (document.getElementById(`snack-${f}-${i - 1}`) as HTMLInputElement | null)?.focus();
                            }
                          }}
                          onChange={e => setCell(i, f, e.target.value)}
                          data-testid={`input-snack-${f}-${i}`} />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="font-bold bg-slate-100">
                <td colSpan={2} className="border border-slate-300 px-3 py-2 text-center">Total</td>
                <td className="border border-slate-300 px-2 py-2 text-center">{tot('chips')}</td>
                <td className="border border-slate-300 px-2 py-2 text-center">{tot('biscuit')}</td>
                <td className="border border-slate-300 px-2 py-2 text-center">{tot('sugar')}</td>
              </tr>
              <tr className="bg-white">
                <td colSpan={2} className="border border-slate-300 px-3 py-1 text-center">Rate (₹)</td>
                <td className="border border-slate-300 px-2 py-1 text-center">{supplyRates.snackSupplyChips}</td>
                <td className="border border-slate-300 px-2 py-1 text-center">{supplyRates.snackSupplyBiscuit}</td>
                <td className="border border-slate-300 px-1 py-0.5">
                  <input type="number" min={0} step={0.01} className={inp} placeholder="Sugar rate"
                    value={sugarRate} onChange={e => setSugarRate(e.target.value)} data-testid="input-sugar-rate" />
                </td>
              </tr>
              <tr className="bg-white">
                <td colSpan={2} className="border border-slate-300 px-3 py-1 text-center">Amount (₹)</td>
                <td className="border border-slate-300 px-2 py-1 text-center">{money(chipsAmt)}</td>
                <td className="border border-slate-300 px-2 py-1 text-center">{money(biscuitAmt)}</td>
                <td className="border border-slate-300 px-2 py-1 text-center">{money(sugarAmt)}</td>
              </tr>
              <tr className="font-bold bg-blue-50">
                <td colSpan={4} className="border border-slate-300 px-3 py-2 text-center">Grand Total (₹)</td>
                <td className="border border-slate-300 px-2 py-2 text-center">{money(grandAmt)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function HulLocationTab({ month, year, location, loadKey = 0 }: { month: number; year: number; location: string; loadKey?: number }) {
  const choosePrint = useDateEntryPrint();
  const qc = useQueryClient();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const importRefHul = useRef<HTMLInputElement>(null);
  const [localRows, setLocalRows] = useState<HulRow[]>([]);
  useEffect(() => { setLocalRows([]); }, [month, year, location]);

  const { data: dbRows = [], isLoading, refetch } = useQuery<HulRow[]>({
    queryKey: ['/api/hul-date-entries', month, year, location],
    queryFn: async () => {
      const res = await fetch(`/api/hul-date-entries?month=${month}&year=${year}&location=${encodeURIComponent(location)}`, { credentials: 'include' });
      const data = await res.json();
      return data.map((r: HulRow) => { const ed=normDate(r.entryDate); return { ...r, entryDate: ed, weekDay: getWeekDay(ed) }; });
    },
  });

  const generateRows = (freshRows?: HulRow[]) => {
    const source = freshRows ?? dbRows;
    const daysInMonth = getDaysInMonth(month, year);
    const scaffold: HulRow[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      scaffold.push(hulRowDefaults(ds, month, year, location));
    }
    const existing: Record<string, HulRow> = {};
    source.forEach(r => { existing[normDate(r.entryDate)] = r; });
    return scaffold.map(g => existing[g.entryDate] ? { ...existing[g.entryDate], weekDay: getWeekDay(g.entryDate), _dirty: false } : g);
  };

  useEffect(() => {
    if (loadKey > 0) {
      refetch().then(result => { setLocalRows(generateRows((result.data || []) as HulRow[])); });
    }
  }, [loadKey]);

  const rows: HulRow[] = localRows.length > 0 ? localRows : dbRows.map(r => ({ ...r }));

  const createMutation = useMutation({
    mutationFn: async (data: HulRow) => {
      const res = await fetch('/api/hul-date-entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: 'include' });
      return readSavedEntry(res);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['/api/hul-date-entries', month, year, location] }); qc.invalidateQueries({ queryKey: ['/api/hul-date-entries/yearly-summary'] }); },
  });
  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await fetch(`/api/hul-date-entries/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: 'include' });
      return readSavedEntry(res);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['/api/hul-date-entries', month, year, location] }); qc.invalidateQueries({ queryKey: ['/api/hul-date-entries/yearly-summary'] }); },
  });
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => { await fetch(`/api/hul-date-entries/${id}`, { method: 'DELETE', credentials: 'include' }); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['/api/hul-date-entries', month, year, location] }); qc.invalidateQueries({ queryKey: ['/api/hul-date-entries/yearly-summary'] }); },
  });

  const syncRows = () => { if (localRows.length === 0) setLocalRows(dbRows.map(r => ({ ...r }))); };

  const handleEnterKey = (e: React.KeyboardEvent<HTMLInputElement>, colIdx: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const tbody = (e.target as HTMLElement).closest('tbody');
      if (!tbody) return;
      const allRows = Array.from(tbody.querySelectorAll('tr'));
      const currentTr = (e.target as HTMLElement).closest('tr');
      const rowIdx = allRows.indexOf(currentTr as HTMLTableRowElement);
      const nextTr = allRows[rowIdx + 1];
      if (nextTr) {
        const inputs = Array.from(nextTr.querySelectorAll('input:not([readonly])')) as HTMLInputElement[];
        if (inputs[colIdx]) inputs[colIdx].focus();
        else if (inputs[0]) inputs[0].focus();
      }
    }
  };

  const handleCellChange = (idx: number, field: keyof HulRow, value: string) => {
    syncRows();
    setLocalRows(prev => {
      const updated = [...prev];
      const row = { ...updated[idx] };
      (row as any)[field] = parseInt(value) || 0;
      row._dirty = true;
      updated[idx] = row;
      return updated;
    });
  };

  const saveRow = async (row: HulRow) => {
    const { _dirty, id, ...data } = row;
    const saved = id ? await updateMutation.mutateAsync({ id, data }) : await createMutation.mutateAsync(row);
    setLocalRows(prev => reconcileSavedEntry(prev, rows, row, saved.id));
  };

  const handleSaveRow = async (idx: number) => {
    const row = rows[idx];
    if (!row.id && !row._dirty) { toast({ title: 'No changes to save' }); return; }
    try {
      await saveRow(row);
      toast({ title: 'Row saved' });
    } catch (e: any) { toast({ title: 'Error', description: e.message, variant: 'destructive' }); }
  };

  const handleDeleteRow = async (idx: number) => {
    const row = rows[idx];
    try {
      if (row.id) await deleteMutation.mutateAsync(row.id);
      const result = await refetch();
      setLocalRows(generateRows((result.data || []) as HulRow[]));
      toast({ title: 'Row cleared' });
    } catch (e: any) { toast({ title: 'Error', description: e.message, variant: 'destructive' }); }
  };

  const handleSaveAll = async () => {
    const dirty = rows.filter(r => r._dirty && (r.id||r.breakfast||r.lunch||r.eveningSnacks||r.nightSnacks||r.guestBreakfast||r.guestLunch||r.guestEveningSnacks||r.guestNightSnacks));
    if (!dirty.length) { toast({ title: 'Nothing to save' }); return; }
    try {
      for (let idx = 0; idx < rows.length; idx++) {
        if (dirty.includes(rows[idx])) await saveRow(rows[idx]);
      }
      toast({ title: `Saved ${dirty.length} rows` });
    } catch (e: any) { toast({ title: 'Error', description: e.message, variant: 'destructive' }); }
  };

  const handleAutoFill = () => { setLocalRows(generateRows()); };

  const handleDownloadHulTemplate = async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`HUL ${location} Template`);
    const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
    // Row 1: Title
    ws.mergeCells('A1:K1');
    const t = ws.getCell('A1');
    t.value = `HINDUSTAN UNILEVER LIMITED - ${location} — Import Template (${MONTHS[month-1]} ${year})`;
    t.font={bold:true,color:{argb:'FFFFFFFF'}}; t.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A6B2E'}}; t.alignment={horizontal:'center'}; t.border=thin;
    // Row 2: group labels
    ws.mergeCells('A2:C2'); const g0=ws.getCell('A2'); g0.value=''; g0.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A6B2E'}}; g0.border=thin;
    ws.mergeCells('D2:G2'); const g1=ws.getCell('D2'); g1.value=`Meal Charges - ${MONTHS[month-1]} - ${year}`; g1.font={bold:true,color:{argb:'FFFFFFFF'}}; g1.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A6B2E'}}; g1.alignment={horizontal:'center'}; g1.border=thin;
    ws.mergeCells('H2:K2'); const g2=ws.getCell('H2'); g2.value=`Guest Meal Charges - ${MONTHS[month-1]} - ${year}`; g2.font={bold:true,color:{argb:'FFFFFFFF'}}; g2.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A3A8A'}}; g2.alignment={horizontal:'center'}; g2.border=thin;
    // Row 3: Column headers
    const hdr = ws.addRow(['Sl.No.','Date','Days','Brakfast','Lunch','Evning Sancks','Night Snacks','Guest Brakfast','Guest Lunch','Guest Evning Sancks','Guest Night Snacks']);
    hdr.eachCell((cell,ci) => { cell.font={bold:true,color:{argb:'FFFFFFFF'}}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:ci<=3?'FF1A6B2E':ci<=7?'FF1A6B2E':'FF1A3A8A'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    ws.columns = [5,14,8,10,10,14,14,14,12,16,16].map(w=>({width:w}));
    // Add empty rows for each day of the month
    const days = getDaysInMonth(month, year);
    for (let d = 1; d <= days; d++) {
      const dateStr = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const row = ws.addRow([d, safeFormat(dateStr), getWeekDay(dateStr), '', '', '', '', '', '', '', '']);
      if (isSunday(dateStr)) row.eachCell(cell => { cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFA500'}}; });
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:'center'}; });
    }
    // Total row
    const totRow = ws.addRow(['','Total','','','','','','','','','']);
    totRow.eachCell(cell => { cell.font={bold:true}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE8F0FE'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`HUL_${location}_${MONTHS[month-1]}_${year}_Template.xlsx`; a.click();
  };

  const parseHulDate = (v: any): string => {
    if (!v) return "";
    // ExcelJS returns JS Date objects for date-formatted cells
    if (v instanceof Date) return localDateStr(v);
    const s = String(v).trim();
    // dd-MM-yyyy or dd/MM/yyyy (exported format)
    const dmy = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2,'0')}-${dmy[1].padStart(2,'0')}`;
    // yyyy-MM-dd ISO
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
    // Try generic Date parse
    const d = new Date(s);
    if (!isNaN(d.getTime())) return localDateStr(d);
    return s;
  };

  const handleImportExcelHul = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      const FIELD_MAP: Record<string, keyof HulRow> = {
        'Date': 'entryDate', 'Days': 'weekDay',
        'Brakfast': 'breakfast', 'Breakfast': 'breakfast',
        'Lunch': 'lunch',
        'Evning Sancks': 'eveningSnacks', 'Evening Snacks': 'eveningSnacks',
        'Night Snacks': 'nightSnacks',
        'Guest Brakfast': 'guestBreakfast', 'Guest Breakfast': 'guestBreakfast',
        'Guest Lunch': 'guestLunch',
        'Guest Evning Sancks': 'guestEveningSnacks', 'Guest Evening Snacks': 'guestEveningSnacks',
        'Guest Night Snacks': 'guestNightSnacks',
      };
      // Find header row — scan until we find a row containing "Date" or "Breakfast"
      let headerRowIdx = 1;
      ws.eachRow((row, ri) => {
        let found = false;
        row.eachCell(cell => { const v = String(cell.value ?? '').trim(); if (v === 'Date' || v === 'Brakfast' || v === 'Breakfast') found = true; });
        if (found) headerRowIdx = ri;
      });
      const headers: string[] = [];
      ws.getRow(headerRowIdx).eachCell(cell => headers.push(String(cell.value ?? '').trim()));
      const fieldMap: Record<number, keyof HulRow> = {};
      headers.forEach((h, i) => { if (FIELD_MAP[h]) fieldMap[i] = FIELD_MAP[h]; });
      const imported: HulRow[] = [];
      ws.eachRow((row, ri) => {
        if (ri <= headerRowIdx) return;
        const r: any = { month, year, location, weekDay: '', _dirty: true, breakfast:0, lunch:0, eveningSnacks:0, nightSnacks:0, guestBreakfast:0, guestLunch:0, guestEveningSnacks:0, guestNightSnacks:0 };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci - 1]; if (!f) return;
          const v = cell.value;
          if (f === 'entryDate') r[f] = parseHulDate(v);
          else if (f === 'weekDay') r[f] = String(v ?? '').trim();
          else r[f] = parseInt(String(v || 0)) || 0;
        });
        if (!r.entryDate || String(r.entryDate).toLowerCase().includes('total')) return;
        if (!r.weekDay) r.weekDay = getWeekDay(r.entryDate);
        imported.push(r as HulRow);
      });
      if (!imported.length) { toast({ title: 'No data found in file', variant: 'destructive' }); return; }
      const mStart = `${year}-${String(month).padStart(2,'0')}-01`;
      const mEnd = `${year}-${String(month).padStart(2,'0')}-${String(getDaysInMonth(month, year)).padStart(2,'0')}`;
      const mismatch = imported.filter(r => r.entryDate < mStart || r.entryDate > mEnd);
      if (mismatch.length > 0) {
        toast({ title:"Date Mismatch — Import Cancelled", description:`File has dates outside ${MONTHS[month-1]} ${year}. Please select the correct month and retry.`, variant:"destructive" });
        return;
      }
      setLocalRows(imported);
      toast({ title: `Imported ${imported.length} rows`, description: 'Review and click Save All to persist.' });
    } catch (err: any) { toast({ title: 'Import Failed', description: err.message, variant: 'destructive' }); }
  };

  const handleDeleteAllHul = async () => {
    const toDelete = rows.filter(r => r.id);
    if (!toDelete.length) { toast({ title: "Nothing to delete", description: "No saved records for this month." }); return; }
    if (!window.confirm(`Delete all ${toDelete.length} saved records for this month? This cannot be undone.`)) return;
    for (const row of toDelete) await deleteMutation.mutateAsync(row.id!);
    setLocalRows(generateRows([]));
    toast({ title: `Deleted ${toDelete.length} records` });
  };

  const handleResetHul = () => {
    if (!window.confirm("Reset all entries to blank? Unsaved changes will be lost.")) return;
    setLocalRows(generateRows([]));
  };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const printContent = printRef.current?.innerHTML;
    if (!printContent) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>HUL ${location} Data Sheet</title><style>
      *{box-sizing:border-box;}body{font-family:"Times New Roman",Times,serif;margin:0;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      h3,h4,p{text-align:center;margin:2px 0;}
      table{width:100%;border-collapse:collapse;margin-top:6px;}
      th,td{border:1px solid #333;padding:1px 3px;text-align:center;font-size:10pt;}
      th{background:#1a6b2e!important;color:white!important;font-weight:bold;}
      .blue-hd{background:#1a3a8a!important;color:white!important;}
      .sun-row{background:#ffa500!important;}
      .total-row{font-weight:bold;background:#e8f0fe!important;}
      @media print{@page{margin:5mm;size:A4 landscape;}body{margin:0;}}
    </style></head><body>${printContent}</body></html>`, mode);

  };

  const handleExportExcel = async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`HUL ${location}`);
    const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
    // Row 1: Title
    ws.mergeCells('A1:K1');
    const titleCell = ws.getCell('A1');
    titleCell.value = `HINDUSTAN UNILEVER LIMITED - ${location}`;
    titleCell.font = { bold:true, color:{argb:'FFFFFFFF'} }; titleCell.fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FF1A6B2E'}}; titleCell.alignment={horizontal:'center'}; titleCell.border=thin;
    // Row 2: Sub-headers group labels
    ws.mergeCells('A2:C2'); const slDateDay = ws.getCell('A2'); slDateDay.value = ''; slDateDay.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A6B2E'}}; slDateDay.border=thin;
    ws.mergeCells('D2:G2'); const mealHd = ws.getCell('D2'); mealHd.value = `Meal Charges - ${MONTHS[month-1]} - ${year}`; mealHd.font={bold:true,color:{argb:'FFFFFFFF'}}; mealHd.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A6B2E'}}; mealHd.alignment={horizontal:'center'}; mealHd.border=thin;
    ws.mergeCells('H2:K2'); const guestHd = ws.getCell('H2'); guestHd.value = `Guest Meal Charges - ${MONTHS[month-1]} - ${year}`; guestHd.font={bold:true,color:{argb:'FFFFFFFF'}}; guestHd.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A3A8A'}}; guestHd.alignment={horizontal:'center'}; guestHd.border=thin;
    // Row 3: Column headers
    const hdr = ws.addRow(['Sl.No.','Date','Days','Brakfast','Lunch','Evning Sancks','Night Snacks','Guest Brakfast','Guest Lunch','Guest Evning Sancks','Guest Night Snacks']);
    hdr.eachCell((cell,ci) => { cell.font={bold:true,color:{argb:'FFFFFFFF'}}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:ci<=3?'FF1A6B2E':ci<=7?'FF1A6B2E':'FF1A3A8A'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    ws.columns = [5,14,8,10,10,14,14,14,12,16,16].map(w=>({width:w}));
    rows.forEach((r, i) => {
      const row = ws.addRow([i+1, safeFormat(r.entryDate), r.weekDay, r.breakfast||'', r.lunch||'', r.eveningSnacks||'', r.nightSnacks||'', r.guestBreakfast||'', r.guestLunch||'', r.guestEveningSnacks||'', r.guestNightSnacks||'']);
      if (isSunday(r.entryDate)) row.eachCell(cell => { cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFA500'}}; });
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:'center'}; });
    });
    const totRow = ws.addRow(['','Total','', rows.reduce((s,r)=>s+(r.breakfast||0),0), rows.reduce((s,r)=>s+(r.lunch||0),0), rows.reduce((s,r)=>s+(r.eveningSnacks||0),0), rows.reduce((s,r)=>s+(r.nightSnacks||0),0), rows.reduce((s,r)=>s+(r.guestBreakfast||0),0), rows.reduce((s,r)=>s+(r.guestLunch||0),0), rows.reduce((s,r)=>s+(r.guestEveningSnacks||0),0), rows.reduce((s,r)=>s+(r.guestNightSnacks||0),0)]);
    totRow.eachCell(cell => { cell.font={bold:true}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE8F0FE'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`HUL_${location}_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const HUL_FIELDS: (keyof HulRow)[] = ['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'];
  const mealFields: (keyof HulRow)[] = ['breakfast','lunch','eveningSnacks','nightSnacks'];
  const guestFields: (keyof HulRow)[] = ['guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'];

  const printTable = (
    <div ref={printRef}>
      <h3>DJ Hospitality &amp; Facility Management Pvt Ltd</h3>
      <h4>HINDUSTAN UNILEVER LIMITED — {location}</h4>
      <p>Meal Data Sheet — {MONTHS[month-1]} {year}</p>
      <table>
        <thead>
          <tr>
            <th rowSpan={2}>Sl.</th><th rowSpan={2}>Date</th><th rowSpan={2}>Days</th>
            <th colSpan={4} className="blue-hd">Meal Charges — {MONTHS[month-1]} {year}</th>
            <th colSpan={4} style={{background:"#1a3a8a",color:"white"}}>Guest Meal Charges — {MONTHS[month-1]} {year}</th>
          </tr>
          <tr>
            <th>Brakfast</th><th>Lunch</th><th>Evning Sancks</th><th>Night Snacks</th>
            <th style={{background:"#1a3a8a",color:"white"}}>Guest Brakfast</th><th style={{background:"#1a3a8a",color:"white"}}>Guest Lunch</th>
            <th style={{background:"#1a3a8a",color:"white"}}>Guest Evning Sancks</th><th style={{background:"#1a3a8a",color:"white"}}>Guest Night Snacks</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row,i)=>(
            <tr key={i} className={isSunday(row.entryDate)?"sun-row":""}>
              <td>{i+1}</td><td>{safeFormat(row.entryDate)}</td><td>{row.weekDay}</td>
              <td>{row.breakfast||""}</td><td>{row.lunch||""}</td><td>{row.eveningSnacks||""}</td><td>{row.nightSnacks||""}</td>
              <td>{row.guestBreakfast||""}</td><td>{row.guestLunch||""}</td><td>{row.guestEveningSnacks||""}</td><td>{row.guestNightSnacks||""}</td>
            </tr>
          ))}
          <tr className="total-row">
            <td colSpan={3}>Total</td>
            {HUL_FIELDS.map(f=><td key={f as string}>{rows.reduce((s,r)=>s+((r as any)[f]||0),0)}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  );

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin"/></div>;

  return (
    <div>
      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="flex flex-wrap gap-2 ml-auto">
          <Button size="sm" variant="outline" onClick={handleAutoFill} className="h-9" data-testid="btn-hul-autofill">
            <Plus className="w-3.5 h-3.5 mr-1"/>Auto-Fill Month
          </Button>
          <Button size="sm" onClick={handleSaveAll} disabled={createMutation.isPending || updateMutation.isPending} className="h-9 bg-green-600 hover:bg-green-700 text-white" data-testid="btn-hul-save-all">
            <Save className="w-3.5 h-3.5 mr-1"/>Save All
          </Button>
          <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-9" data-testid="btn-hul-print">
            <Printer className="w-3.5 h-3.5 mr-1"/>Print
          </Button>
          <Button size="sm" variant="outline" onClick={handleExportExcel} className="h-9 text-green-700 border-green-300 hover:bg-green-50" disabled={rows.length===0} data-testid="btn-hul-export">
            <FileDown className="w-3.5 h-3.5 mr-1"/>Export Excel
          </Button>
          <Button size="sm" variant="outline" onClick={handleDownloadHulTemplate} className="h-9 text-purple-700 border-purple-300 hover:bg-purple-50" data-testid="btn-hul-template">
            <FileDown className="w-3.5 h-3.5 mr-1"/>Template
          </Button>
          <Button size="sm" variant="outline" onClick={() => importRefHul.current?.click()} className="h-9 text-blue-700 border-blue-300 hover:bg-blue-50" data-testid="btn-hul-import">
            <FileUp className="w-3.5 h-3.5 mr-1"/>Import Excel
          </Button>
          <input ref={importRefHul} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcelHul}/>
          <Button size="sm" variant="outline" onClick={handleResetHul} className="h-9 text-red-600 border-red-300 hover:bg-red-50" data-testid="btn-hul-reset">
            <RefreshCw className="w-3.5 h-3.5 mr-1"/>Reset
          </Button>
          <Button size="sm" variant="outline" onClick={handleDeleteAllHul} className="h-9 text-red-700 border-red-500 hover:bg-red-100" disabled={deleteMutation.isPending} data-testid="btn-hul-delete-all">
            <Trash2 className="w-3.5 h-3.5 mr-1"/>Delete All
          </Button>
        </div>
      </div>

      {/* Mobile card view */}
      <div className="block md:hidden space-y-2">
        {rows.map((row, idx) => {
          const isSun = isSunday(row.entryDate);
          const cardBg = isSun ? "bg-amber-50 border-amber-300 dark:bg-amber-900/20" : "bg-white dark:bg-gray-900 border-gray-200";
          const mblFld = (f: keyof HulRow, label: string) => (
            <div className="flex flex-col items-center bg-gray-50 dark:bg-gray-800/50 rounded-lg p-1.5">
              <span className="text-xs text-gray-400 mb-1 text-center leading-tight">{label}</span>
              <input type="number" min={0} inputMode="numeric" value={(row as any)[f]||""}
                onChange={e => handleCellChange(idx, f, e.target.value)}
                className="w-full text-center border border-gray-200 dark:border-gray-600 rounded-lg text-sm font-medium dark:bg-gray-900 dark:text-white" style={{minHeight:38, padding:"4px 2px"}}/>
            </div>
          );
          return (
            <div key={idx} className={`border rounded-xl p-3 shadow-sm ${cardBg} ${row._dirty ? "ring-2 ring-yellow-300" : ""}`}>
              <div className="flex items-center gap-2 mb-2.5">
                <span className="text-xs font-bold text-gray-400 shrink-0">#{idx+1}</span>
                <span className="flex-1 text-sm font-semibold">{safeFormat(row.entryDate)}</span>
                <span className="text-xs font-semibold bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300 rounded px-2 py-1 shrink-0">{row.weekDay}</span>
                {row._dirty && <span className="text-orange-500 font-bold text-xs shrink-0">●</span>}
              </div>
              <div className="mb-2">
                <div className="text-xs font-semibold text-gray-500 mb-1 bg-green-50 dark:bg-green-900/20 rounded px-2 py-0.5">🍽 Meal Charges</div>
                <div className="grid grid-cols-2 gap-1">
                  {mblFld('breakfast', 'Breakfast')}
                  {mblFld('lunch', 'Lunch')}
                  {mblFld('eveningSnacks', 'Evening Snacks')}
                  {mblFld('nightSnacks', 'Night Snacks')}
                </div>
              </div>
              <div className="mb-3">
                <div className="text-xs font-semibold text-gray-500 mb-1 bg-blue-50 dark:bg-blue-900/20 rounded px-2 py-0.5">👥 Guest Meal Charges</div>
                <div className="grid grid-cols-2 gap-1">
                  {mblFld('guestBreakfast', 'Guest Breakfast')}
                  {mblFld('guestLunch', 'Guest Lunch')}
                  {mblFld('guestEveningSnacks', 'Guest Evening')}
                  {mblFld('guestNightSnacks', 'Guest Night')}
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => handleSaveRow(idx)} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-1.5">
                  <Save className="w-4 h-4"/>Save
                </button>
                <button onClick={() => handleDeleteRow(idx)} className="bg-red-500 hover:bg-red-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-center">
                  <Trash2 className="w-4 h-4"/>
                </button>
              </div>
            </div>
          );
        })}
        {rows.length > 0 && (
          <div className="border rounded-xl overflow-hidden shadow-sm">
            <div className="bg-green-800 text-white px-3 py-2 text-sm font-bold">Totals — {location}</div>
            <div className="grid grid-cols-2 divide-x divide-y">
              {[['Breakfast', rows.reduce((s,r)=>s+(r.breakfast||0),0)], ['Lunch', rows.reduce((s,r)=>s+(r.lunch||0),0)],
                ['Evening Snacks', rows.reduce((s,r)=>s+(r.eveningSnacks||0),0)], ['Night Snacks', rows.reduce((s,r)=>s+(r.nightSnacks||0),0)],
                ['Guest Breakfast', rows.reduce((s,r)=>s+(r.guestBreakfast||0),0)], ['Guest Lunch', rows.reduce((s,r)=>s+(r.guestLunch||0),0)],
                ['Guest Evening', rows.reduce((s,r)=>s+(r.guestEveningSnacks||0),0)], ['Guest Night', rows.reduce((s,r)=>s+(r.guestNightSnacks||0),0)],
              ].map(([label, val]) => (
                <div key={label as string} className="flex justify-between items-center px-3 py-2 text-sm">
                  <span className="text-gray-600">{label}</span>
                  <span className="font-semibold">{val}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Desktop table view */}
      <div className="hidden md:block overflow-x-auto rounded-xl border shadow-sm">
        <table style={{borderCollapse:'collapse', minWidth:900, fontFamily:'Arial,sans-serif', fontSize:12}}>
          <thead>
            <tr style={{background:'#1a6b2e', color:'white'}}>
              <th rowSpan={2} style={{padding:'6px 4px', border:'1px solid #ccc', width:36}}>Sl.</th>
              <th rowSpan={2} style={{padding:'6px 4px', border:'1px solid #ccc', minWidth:90}}>Date</th>
              <th rowSpan={2} style={{padding:'6px 4px', border:'1px solid #ccc', width:44}}>Days</th>
              <th colSpan={4} style={{padding:'5px', border:'1px solid #ccc', background:'#1a6b2e'}}>Meal Charges — {MONTHS[month-1]} — {year}</th>
              <th colSpan={4} style={{padding:'5px', border:'1px solid #ccc', background:'#1a3a8a'}}>Guest Meal Charges — {MONTHS[month-1]} — {year}</th>
              <th rowSpan={2} style={{padding:'4px', border:'1px solid #ccc', width:50}}>Act</th>
            </tr>
            <tr style={{background:'#2a7a3e', color:'white'}}>
              {['Brakfast','Lunch','Evning Sancks','Night Snacks'].map(c=>(
                <th key={c} style={{padding:'4px 3px', border:'1px solid #ccc', minWidth:78, fontSize:11}}>{c}</th>
              ))}
              {['Guest Brakfast','Guest Lunch','Guest Evning Sancks','Guest Night Snacks'].map(c=>(
                <th key={c} style={{padding:'4px 3px', border:'1px solid #ccc', minWidth:90, fontSize:11, background:'#2a4a9a'}}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const isSun = isSunday(row.entryDate);
              const bg = isSun ? '#fff3cd' : idx%2===0 ? '#fff' : '#f9f9f9';
              const numFld = (f: keyof HulRow, colIdx: number) => (
                <input type="number" min={0} value={(row as any)[f]||''} onChange={e=>handleCellChange(idx,f,e.target.value)}
                  onKeyDown={e=>handleEnterKey(e, colIdx)}
                  style={{width:70, border:'none', background:'transparent', textAlign:'center', fontSize:12, padding:0, outline:'none'}}/>
              );
              return (
                <tr key={idx} style={{background: bg}}>
                  <td style={{textAlign:'center', border:'1px solid #ccc', padding:'2px'}}>{idx+1}</td>
                  <td style={{textAlign:'center', border:'1px solid #ccc', padding:'3px 4px', fontSize:11, fontWeight:500}}>{safeFormat(row.entryDate)}</td>
                  <td style={{textAlign:'center', border:'1px solid #ccc', fontSize:11}}>{row.weekDay}</td>
                  {mealFields.map((f, ci)=>(
                    <td key={f as string} style={{border:'1px solid #ccc', padding:0, textAlign:'center'}}>{numFld(f, ci)}</td>
                  ))}
                  {guestFields.map((f, ci)=>(
                    <td key={f as string} style={{border:'1px solid #ccc', padding:0, textAlign:'center', background:'rgba(26,58,138,0.04)'}}>{numFld(f, mealFields.length + ci)}</td>
                  ))}
                  <td style={{border:'1px solid #ccc', padding:'2px', textAlign:'center'}}>
                    <button onClick={()=>handleSaveRow(idx)} title="Save" style={{color:'#22c55e', marginRight:4, background:'none', border:'none', cursor:'pointer'}}><Save style={{width:13,height:13}}/></button>
                    <button onClick={()=>handleDeleteRow(idx)} title="Clear" style={{color:'#e53e3e', background:'none', border:'none', cursor:'pointer'}}><Trash2 style={{width:13,height:13}}/></button>
                  </td>
                </tr>
              );
            })}
            <tr style={{background:'#e8f0fe', fontWeight:'bold'}}>
              <td colSpan={3} style={{textAlign:'center', border:'1px solid #ccc', padding:'4px'}}>Total</td>
              {HUL_FIELDS.map(f=>(
                <td key={f as string} style={{border:'1px solid #ccc', textAlign:'center', padding:'4px', fontSize:12}}>
                  {rows.reduce((s,r)=>s+((r as any)[f]||0),0)||''}
                </td>
              ))}
              <td style={{border:'1px solid #ccc'}}></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={{display:'none'}}>{printTable}</div>
    </div>
  );
}

// ============================================================
// UBL SUMMARY TAB
// ============================================================
function UblSummaryTab({ month, year }: { month: number; year: number }) {
  const choosePrint = useDateEntryPrint();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<'monthly' | 'yearly'>('monthly');
  const [summaryYear, setSummaryYear] = useState(year);
  const rateQuery = useDateEntryRates("ubl", viewMode === 'yearly' ? summaryYear : year);
  const rateForMonth = (m: number): Record<string, number> => rateQuery.data?.find(row => row.month === m)?.rates ?? DATE_ENTRY_RATE_DEFAULTS.ubl;
  const { label: billingLabel } = getBillingRange(month, year);
  const monthLabel = billingLabel;
  const yearLabel = String(summaryYear);
  // Helper to get billing period label for a given month+year (for yearly view rows)
  const getBillingRowLabel = (m: number) => {
    const nm = m === 12 ? 1 : m + 1;
    const ny = m === 12 ? summaryYear + 1 : summaryYear;
    return `21 ${MONTHS[m-1].slice(0,3)} – 20 ${MONTHS[nm-1].slice(0,3)} ${ny}`;
  };

  const { data: dateRows = [], isLoading: dateLoading } = useQuery<UblRow[]>({
    queryKey: ['/api/ubl-date-entries', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const r = await fetch(`/api/ubl-date-entries?month=${month}&year=${year}`, { credentials: 'include' });
      const d = await r.json();
      return d.map((x: UblRow) => ({ ...x, entryDate: normDate(x.entryDate) }));
    },
  });
  const { data: lunchRows = [], isLoading: lunchLoading } = useQuery<UblLunchRow[]>({
    queryKey: ['/api/ubl-lunch-entries', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const r = await fetch(`/api/ubl-lunch-entries?month=${month}&year=${year}`, { credentials: 'include' });
      const d = await r.json();
      return d.map((x: UblLunchRow) => ({ ...x, entryDate: normDate(x.entryDate) }));
    },
  });
  const { data: monthlyManpower, isLoading: manpowerLoading, isError: manpowerError } = useQuery<{ amount: string | number }>({
    queryKey: ['/api/ubl-manpower-amount', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const response = await fetch(`/api/ubl-manpower-amount?month=${month}&year=${year}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Could not load UBL monthly manpower amount');
      return response.json();
    },
  });
  const { data: yrDate = [], isLoading: yrDateLoading } = useQuery<any[]>({
    queryKey: ['/api/ubl-date-entries/yearly-summary', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: () => fetch(`/api/ubl-date-entries/yearly-summary?year=${summaryYear}`, { credentials: 'include' }).then(r => r.json()),
  });
  const { data: yrLunch = [], isLoading: yrLunchLoading } = useQuery<any[]>({
    queryKey: ['/api/ubl-lunch-entries/yearly-summary', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: () => fetch(`/api/ubl-lunch-entries/yearly-summary?year=${summaryYear}`, { credentials: 'include' }).then(r => r.json()),
  });

  const isLoading = rateQuery.isLoading || (viewMode === 'monthly' ? (dateLoading || lunchLoading || manpowerLoading) : (yrDateLoading || yrLunchLoading));
  const sumF = (arr: any[], f: string) => arr.reduce((s: number, r: any) => s + (r[f] || 0), 0);
  const manpowerTotal = viewMode === 'monthly'
    ? Number(monthlyManpower?.amount || 0)
    : yrDate.reduce((sum: number, row: any) => sum + Number(row.manpowerAmount || 0), 0);

  const thA: React.CSSProperties = { background:'#b45309', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const thC: React.CSSProperties = { background:'#1a3a8a', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const tdS = (sun?: boolean): React.CSSProperties => ({ background: sun ? '#ffb380' : undefined, border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 });
  const tdTot: React.CSSProperties = { background:'#e8f0fe', border:'1px solid #333', padding:'3px 6px', textAlign:'center', fontWeight:'bold', fontSize:10 };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const content = printRef.current?.innerHTML;
    if (!content) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>UBL Summary ${viewMode === 'yearly' ? yearLabel : monthLabel}</title><style>
      *{box-sizing:border-box;}body{font-family:"Times New Roman",Times,serif;margin:0;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      h3,h4,p{text-align:center;margin:2px 0;}
      table{width:100%;border-collapse:collapse;margin-top:4px;margin-bottom:10px;}
      th,td{border:1px solid #333;padding:2px 4px;text-align:center;font-size:10pt;}
      @media print{@page{margin:5mm;size:A4 landscape;}body{margin:0;}}
    </style></head><body>${content}</body></html>`, mode);

  };

  const handleExportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
      const mkFill = (argb: string) => ({ type:'pattern' as const, pattern:'solid' as const, fgColor:{argb} });
      const wFont = { bold:true, color:{argb:'FFFFFFFF'} };
      const label = viewMode === 'yearly' ? yearLabel : monthLabel;

      if (viewMode === 'monthly') {
        // Format 1 Sheet
        const ws1 = wb.addWorksheet('Format 1 - Bill Data');
        ws1.mergeCells('A1:M1');
        const t1 = ws1.getCell('A1');
        t1.value = `UBL — Bill Data Sheet — ${label}`; t1.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t1.fill=mkFill('FFB45309'); t1.alignment={horizontal:'center'}; t1.border=thin;
        const h1 = ws1.addRow(['Sl.','Date','Day','Tea(All)','Biscuit(All)','Breakfast','Cont. Brkft','Lunch','Mutton','Tiffin','Boiled Egg','Dinner','Row Total']);
        h1.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FFB45309'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws1.columns=[5,14,8,10,12,12,12,10,10,10,12,10,12].map((w: number)=>({width:w}));
        dateRows.forEach((r, i) => {
          const tea = (r.tea1||0)+(r.tea2||0)+(r.tea3||0)+(r.tea4||0)+(r.tea5||0)+(r.tea6||0);
          const biscuit = (r.biscuit1||0)+(r.biscuit2||0);
          const tot = tea + biscuit + (r.breakfast||0) + (r.contractorBreakfast||0) + (r.lunch||0) + (r.mutton||0) + (r.tiffin||0) + (r.boiledEgg||0) + (r.dinner||0);
          const dr = ws1.addRow([i+1, safeFormat(r.entryDate), r.weekDay, tea||'', biscuit||'', r.breakfast||'', r.contractorBreakfast||'', r.lunch||'', r.mutton||'', r.tiffin||'', r.boiledEgg||'', r.dinner||'', tot||'']);
          if (isSunday(r.entryDate)) dr.eachCell((c: any) => { c.fill=mkFill('FFFFA500'); });
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        // Format 2 Sheet
        const ws2 = wb.addWorksheet('Format 2 - Lunch Per Day');
        ws2.mergeCells('A1:G1');
        const t2 = ws2.getCell('A1');
        t2.value = `UBL — Lunch Per Day — ${label}`; t2.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t2.fill=mkFill('FF1A3A8A'); t2.alignment={horizontal:'center'}; t2.border=thin;
        const h2 = ws2.addRow(['Sl.','Date','Day','Permanent','Casual','Contractual','Canteen']);
        h2.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF1A3A8A'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws2.columns=[5,14,8,12,10,14,10].map((w: number)=>({width:w}));
        lunchRows.forEach((r, i) => {
          const dr = ws2.addRow([i+1, safeFormat(r.entryDate), r.weekDay, r.perment||'', r.casual||'', r.contractual||'', r.canteen||'']);
          if (isSunday(r.entryDate)) dr.eachCell((c: any) => { c.fill=mkFill('FFFFA500'); });
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const ws4 = wb.addWorksheet('Format 4 - Manpower');
        ws4.mergeCells('A1:B1');
        const t4 = ws4.getCell('A1');
        t4.value = `UBL — Format 4: Manpower — ${label}`; t4.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t4.fill=mkFill('FF4F46E5'); t4.alignment={horizontal:'center'}; t4.border=thin;
        const h4 = ws4.addRow(['Billing Period','Monthly Manpower Amount (₹)']);
        h4.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF4F46E5'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws4.columns=[32,24].map((w: number)=>({width:w}));
        const row4 = ws4.addRow([monthLabel, manpowerTotal || '']);
        row4.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        const total4 = ws4.addRow(['Grand Total',manpowerTotal]);
        total4.eachCell((c: any) => { c.font={bold:true}; c.fill=mkFill('FFE8F0FE'); c.border=thin; c.alignment={horizontal:'center'}; });
      } else {
        // Yearly Format 1
        const ws1 = wb.addWorksheet('Format 1 Yearly');
        ws1.mergeCells('A1:I1');
        const t1 = ws1.getCell('A1'); t1.value = `UBL — Bill Data Sheet — Yearly Summary ${yearLabel}`; t1.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t1.fill=mkFill('FFB45309'); t1.alignment={horizontal:'center'}; t1.border=thin;
        const h1 = ws1.addRow(['Billing Period','Breakfast','Cont. Brkft','Lunch','Dinner','Tea (All)','Mutton','Tiffin','Boiled Egg']);
        h1.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FFB45309'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws1.columns=[22,12,12,12,12,12,12,12,12].map((w: number)=>({width:w}));
        MONTHS.forEach((_mName, mi) => {
          const row = yrDate.find((r: any) => r.month === mi + 1);
          const bpLabel = getBillingRowLabel(mi + 1);
          const dr = ws1.addRow([bpLabel, row?.breakfast||'', row?.contractorBreakfast||'', row?.lunch||'', row?.dinner||'', row?.tea||'', row?.mutton||'', row?.tiffin||'', row?.boiledEgg||'']);
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const totRow = ws1.addRow(['Grand Total', sumF(yrDate,'breakfast')||'', sumF(yrDate,'contractorBreakfast')||'', sumF(yrDate,'lunch')||'', sumF(yrDate,'dinner')||'', sumF(yrDate,'tea')||'', sumF(yrDate,'mutton')||'', sumF(yrDate,'tiffin')||'', sumF(yrDate,'boiledEgg')||'']);
        totRow.eachCell((c: any) => { c.font={bold:true}; c.fill=mkFill('FFE8F0FE'); c.border=thin; c.alignment={horizontal:'center'}; });
        // Yearly Format 2
        const ws2 = wb.addWorksheet('Format 2 Yearly');
        ws2.mergeCells('A1:F1');
        const t2 = ws2.getCell('A1'); t2.value = `UBL — Lunch Per Day — Yearly Summary ${yearLabel}`; t2.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t2.fill=mkFill('FF1A3A8A'); t2.alignment={horizontal:'center'}; t2.border=thin;
        const h2 = ws2.addRow(['Billing Period','Permanent','Casual','Contractual','Canteen','Total']);
        h2.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF1A3A8A'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws2.columns=[22,12,12,14,12,12].map((w: number)=>({width:w}));
        MONTHS.forEach((_mName, mi) => {
          const row = yrLunch.find((r: any) => r.month === mi + 1);
          const tot = (row?.perment||0)+(row?.casual||0)+(row?.contractual||0)+(row?.canteen||0);
          const dr = ws2.addRow([getBillingRowLabel(mi + 1), row?.perment||'', row?.casual||'', row?.contractual||'', row?.canteen||'', tot||'']);
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const ws4 = wb.addWorksheet('Format 4 Manpower');
        ws4.mergeCells('A1:B1');
        const t4 = ws4.getCell('A1');
        t4.value = `UBL — Format 4: Manpower — Yearly Summary ${yearLabel}`; t4.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t4.fill=mkFill('FF4F46E5'); t4.alignment={horizontal:'center'}; t4.border=thin;
        const h4 = ws4.addRow(['Billing Period','Manpower Amount (₹)']);
        h4.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF4F46E5'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws4.columns=[24,22].map((w: number)=>({width:w}));
        MONTHS.forEach((_mName, mi) => {
          const row = yrDate.find((entry: any) => Number(entry.month) === mi + 1);
          const dr = ws4.addRow([getBillingRowLabel(mi + 1), Number(row?.manpowerAmount)||'']);
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const total4 = ws4.addRow(['Grand Total', manpowerTotal]);
        total4.eachCell((c: any) => { c.font={bold:true}; c.fill=mkFill('FFE8F0FE'); c.border=thin; c.alignment={horizontal:'center'}; });
      }
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`UBL_Summary_${viewMode === 'yearly' ? yearLabel : `${MONTHS[month-1]}_${year}`}.xlsx`; a.click();
    } catch(err: any) { toast({ title:'Export Failed', description:err.message, variant:'destructive' }); }
  };

  const YearlyTable = ({ data, fields, headers, title, hStyle }: { data: any[]; fields: string[]; headers: string[]; title: string; hStyle: React.CSSProperties }) => {
    const totals = fields.reduce((acc, f) => ({ ...acc, [f]: data.reduce((s, r) => s + (r[f] || 0), 0) }), {} as Record<string,number>);
    return (
      <div className="mb-5">
        <div className="text-center font-bold text-sm py-1.5" style={{ background: hStyle.background as string, color:'#fff' }}>{title} — {yearLabel}</div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse" style={{ fontSize:11 }}>
            <thead><tr>
              <th style={{ ...hStyle, minWidth:160, textAlign:'left', paddingLeft:8 }}>Billing Period</th>
              {headers.map((h,i) => <th key={i} style={hStyle}>{h}</th>)}
              <th style={{ ...hStyle, background:'#374151' }}>Total</th>
            </tr></thead>
            <tbody>
              {MONTHS.map((_mName, mi) => {
                const row = data.find(r => r.month === mi + 1);
                const vals = fields.map(f => row ? (row[f] || 0) : 0);
                const rowTotal = vals.reduce((s, v) => s + v, 0);
                return (
                  <tr key={mi} style={{ background: mi % 2 === 0 ? '#f9fafb' : '#fff' }}>
                    <td style={{ border:'1px solid #ddd', padding:'2px 6px', fontWeight:500, textAlign:'left', fontSize:10 }}>{getBillingRowLabel(mi + 1)}</td>
                    {vals.map((v, fi) => <td key={fi} style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 }}>{v || '—'}</td>)}
                    <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10, fontWeight:'bold', background:'#f0fdf4' }}>{rowTotal || '—'}</td>
                  </tr>
                );
              })}
              <tr>
                <td style={tdTot}>Grand Total</td>
                {fields.map((f,fi) => <td key={fi} style={tdTot}>{totals[f] || '—'}</td>)}
                <td style={{ ...tdTot, background:'#bbf7d0' }}>{Object.values(totals).reduce((s,v) => s + v, 0) || '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  if (rateQuery.isError) return <div role="alert">Could not load UBL rates.</div>;
  if (viewMode === 'monthly' && manpowerError) return <div role="alert">Could not load UBL monthly manpower amount.</div>;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex rounded-md overflow-hidden border border-gray-300 text-sm">
          <button onClick={() => setViewMode('monthly')} className={`px-3 py-1.5 font-medium transition-colors ${viewMode === 'monthly' ? 'bg-amber-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`} data-testid="btn-ubl-summary-monthly">Monthly</button>
          <button onClick={() => setViewMode('yearly')} className={`px-3 py-1.5 font-medium transition-colors border-l border-gray-300 ${viewMode === 'yearly' ? 'bg-amber-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`} data-testid="btn-ubl-summary-yearly">Yearly</button>
        </div>
        {viewMode === 'yearly' && (
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-gray-500">Year:</span>
            <select value={summaryYear} onChange={e => setSummaryYear(Number(e.target.value))} className="border border-gray-300 rounded px-2 py-1 text-sm" data-testid="select-ubl-summary-year">
              {Array.from({ length: 6 }, (_, i) => year - 2 + i).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        )}
        <span className="text-sm font-semibold text-gray-600">UBL {viewMode === 'yearly' ? `Yearly Summary — ${yearLabel}` : `Monthly Summary — ${monthLabel}`}</span>
        <div className="flex gap-2 ml-auto">
          <button onClick={() => choosePrint(handlePrint)} className="px-3 py-1.5 border rounded text-xs font-medium flex items-center gap-1 hover:bg-gray-50" data-testid="btn-ubl-summary-print"><Printer className="w-3.5 h-3.5"/>Print</button>
          <button onClick={handleExportExcel} className="px-3 py-1.5 border rounded text-xs font-medium flex items-center gap-1 text-amber-700 border-amber-300 hover:bg-amber-50" data-testid="btn-ubl-summary-export"><FileDown className="w-3.5 h-3.5"/>Export Excel</button>
        </div>
      </div>
      {isLoading && <div className="flex items-center justify-center py-10 text-muted-foreground"><RefreshCw className="w-5 h-5 animate-spin mr-2"/>Loading...</div>}

      <div ref={printRef}>
        {!isLoading && viewMode === 'monthly' && (
          <>
            <div className="text-center font-bold text-sm py-1.5 mb-1" style={{ background:'#b45309', color:'#fff' }}>UBL — Format 1: Bill Data Sheet — {monthLabel}</div>
            <div className="overflow-x-auto mb-5">
              <table className="w-full border-collapse" style={{ fontSize:10 }}>
                <thead>
                  <tr>
                    <th style={{ ...thA, width:30 }}>Sl.</th>
                    <th style={{ ...thA, width:80 }}>Date</th>
                    <th style={{ ...thA, width:34 }}>Day</th>
                    <th style={thA}>Tea(All)</th>
                    <th style={thA}>Biscuit</th>
                    <th style={thA}>Breakfast</th>
                    <th style={thA}>Lunch</th>
                    <th style={thA}>Mutton</th>
                    <th style={thA}>Tiffin</th>
                    <th style={thA}>Boiled Egg</th>
                    <th style={thA}>Dinner</th>
                    <th style={thA}>Cont. Brkft</th>
                    <th style={{ ...thA, background:'#374151' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {dateRows.map((r, i) => {
                    const sun = isSunday(r.entryDate);
                    const tea = (r.tea1||0)+(r.tea2||0)+(r.tea3||0)+(r.tea4||0)+(r.tea5||0)+(r.tea6||0);
                    const biscuit = (r.biscuit1||0)+(r.biscuit2||0);
                    const rowTot = tea + biscuit + (r.breakfast||0) + (r.contractorBreakfast||0) + (r.lunch||0) + (r.mutton||0) + (r.tiffin||0) + (r.boiledEgg||0) + (r.dinner||0);
                    return (
                      <tr key={i} style={{ background: sun ? '#ffb380' : undefined }}>
                        <td style={tdS(sun)}>{i+1}</td>
                        <td style={tdS(sun)}>{safeFormat(r.entryDate)}</td>
                        <td style={tdS(sun)}>{r.weekDay}</td>
                        <td style={tdS(sun)}>{tea || ''}</td>
                        <td style={tdS(sun)}>{biscuit || ''}</td>
                        <td style={tdS(sun)}>{r.breakfast || ''}</td>
                        <td style={tdS(sun)}>{r.lunch || ''}</td>
                        <td style={tdS(sun)}>{r.mutton || ''}</td>
                        <td style={tdS(sun)}>{r.tiffin || ''}</td>
                        <td style={tdS(sun)}>{r.boiledEgg || ''}</td>
                        <td style={tdS(sun)}>{r.dinner || ''}</td>
                        <td style={tdS(sun)}>{r.contractorBreakfast || ''}</td>
                        <td style={{ ...tdS(sun), fontWeight:'bold', background: sun ? '#ffa060' : '#f0fdf4' }}>{rowTot || ''}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td colSpan={3} style={tdTot}>Total</td>
                    {(['tea','biscuit','breakfast','lunch','mutton','tiffin','boiledEgg','dinner','contractorBreakfast'] as const).map(f => {
                      const v = f === 'tea' ? dateRows.reduce((s,r) => s+(r.tea1||0)+(r.tea2||0)+(r.tea3||0)+(r.tea4||0)+(r.tea5||0)+(r.tea6||0), 0) :
                               f === 'biscuit' ? dateRows.reduce((s,r) => s+(r.biscuit1||0)+(r.biscuit2||0), 0) : sumF(dateRows, f);
                      return <td key={f} style={tdTot}>{v || ''}</td>;
                    })}
                    <td style={{ ...tdTot, background:'#bbf7d0' }}>{dateRows.reduce((s,r) => {
                      return s + (r.tea1||0)+(r.tea2||0)+(r.tea3||0)+(r.tea4||0)+(r.tea5||0)+(r.tea6||0)+(r.biscuit1||0)+(r.biscuit2||0)+(r.breakfast||0)+(r.contractorBreakfast||0)+(r.lunch||0)+(r.mutton||0)+(r.tiffin||0)+(r.boiledEgg||0)+(r.dinner||0);
                    }, 0) || ''}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="text-center font-bold text-sm py-1.5 mb-1" style={{ background:'#1a3a8a', color:'#fff' }}>UBL — Format 2: Lunch Per Day — {monthLabel}</div>
            <div className="overflow-x-auto mb-5">
              <table className="w-full border-collapse" style={{ fontSize:10 }}>
                <thead>
                  <tr>
                    <th style={{ ...thC, width:30 }}>Sl.</th>
                    <th style={{ ...thC, width:80 }}>Date</th>
                    <th style={{ ...thC, width:34 }}>Day</th>
                    <th style={thC}>Permanent</th>
                    <th style={thC}>Casual</th>
                    <th style={thC}>Contractual</th>
                    <th style={thC}>Canteen</th>
                    <th style={{ ...thC, background:'#374151' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {lunchRows.map((r, i) => {
                    const sun = isSunday(r.entryDate);
                    const rowTot = (r.perment||0)+(r.casual||0)+(r.contractual||0)+(r.canteen||0);
                    return (
                      <tr key={i} style={{ background: sun ? '#ffb380' : undefined }}>
                        <td style={tdS(sun)}>{i+1}</td>
                        <td style={tdS(sun)}>{safeFormat(r.entryDate)}</td>
                        <td style={tdS(sun)}>{r.weekDay}</td>
                        <td style={tdS(sun)}>{r.perment || ''}</td>
                        <td style={tdS(sun)}>{r.casual || ''}</td>
                        <td style={tdS(sun)}>{r.contractual || ''}</td>
                        <td style={tdS(sun)}>{r.canteen || ''}</td>
                        <td style={{ ...tdS(sun), fontWeight:'bold', background: sun ? '#ffa060' : '#f0fdf4' }}>{rowTot || ''}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td colSpan={3} style={tdTot}>Total</td>
                    {(['perment','casual','contractual','canteen'] as (keyof UblLunchRow)[]).map(f => (
                      <td key={f as string} style={tdTot}>{sumF(lunchRows, f as string) || ''}</td>
                    ))}
                    <td style={{ ...tdTot, background:'#bbf7d0' }}>{sumF(lunchRows,'perment')+sumF(lunchRows,'casual')+sumF(lunchRows,'contractual')+sumF(lunchRows,'canteen') || ''}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* UBL Monthly Rate Wise Summary */}
            {(() => {
              const ublMthRates = UBL_YEARLY_RATES.map(item => ({
                ...item, rate: rateForMonth(month)[item.field],
                qty: item.field === 'tea'
                  ? dateRows.reduce((s,r)=>s+(r.tea1||0)+(r.tea2||0)+(r.tea3||0)+(r.tea4||0)+(r.tea5||0)+(r.tea6||0),0)
                  : item.field === 'biscuit' ? dateRows.reduce((s,r)=>s+(r.biscuit1||0)+(r.biscuit2||0),0)
                  : sumF(dateRows, item.field),
              }));
              const mthGrand = ublMthRates.reduce((s,r)=>s+r.qty*r.rate, 0);
              const fmt = (n: number) => n ? `₹${n.toLocaleString('en-IN')}` : '—';
              return (
                <div className="border rounded-lg overflow-hidden mb-4 mt-3">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#b45309' }}>
                    Rate Wise Summary — {monthLabel}
                  </div>
                  <table className="w-full border-collapse" style={{ fontSize:10 }}>
                    <thead>
                      <tr>
                        <th style={{ ...thA, textAlign:'left', paddingLeft:8, width:130, fontSize:10 }}>Meal / Item</th>
                        <th style={{ ...thA, fontSize:10 }}>Qty</th>
                        <th style={{ ...thA, fontSize:10 }}>Rate (₹)</th>
                        <th style={{ ...thA, fontSize:10 }}>Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ublMthRates.map((r, i) => (
                        <tr key={i} style={{ background: i%2===0 ? '#f9fafb' : '#fff' }}>
                          <td style={{ border:'1px solid #ddd', padding:'2px 8px', textAlign:'left', fontSize:10 }}>{r.name}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>{r.qty || ''}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>₹{r.rate}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'right', fontSize:10 }}>{r.qty ? fmt(r.qty*r.rate) : ''}</td>
                        </tr>
                      ))}
                      <tr>
                        <td style={{ border:'1px solid #ddd', padding:'2px 8px', textAlign:'left', fontSize:10, fontWeight:'bold' }}>Manpower</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>—</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>—</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'right', fontSize:10 }}>{manpowerTotal ? fmt(manpowerTotal) : ''}</td>
                      </tr>
                      <tr style={{ background:'#b45309' }}>
                        <td colSpan={3} style={{ border:'1px solid #333', padding:'3px 8px', fontWeight:'bold', textAlign:'right', fontSize:11, color:'#fff' }}>Grand Total</td>
                        <td style={{ border:'1px solid #333', padding:'3px 6px', textAlign:'right', fontWeight:'bold', fontSize:11, color:'#fff' }}>{fmt(mthGrand + manpowerTotal)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </>
        )}

        {!isLoading && viewMode === 'yearly' && (
          <>
            <YearlyTable data={yrDate} fields={['breakfast','contractorBreakfast','lunch','dinner','tea','mutton','tiffin','boiledEgg']} headers={['Breakfast','Cont. Brkft','Lunch','Dinner','Tea (All)','Mutton','Tiffin','Boiled Egg']} title="Format 1 — Bill Data Sheet" hStyle={thA} />
            <YearlyTable data={yrLunch} fields={['perment','casual','contractual','canteen']} headers={['Permanent','Casual','Contractual','Canteen']} title="Format 2 — Lunch Per Day" hStyle={thC} />
            {/* UBL Yearly Rate Wise Summary */}
            {(() => {
              const fmt = (n: number) => n ? `₹${n.toLocaleString('en-IN')}` : '—';
              const ublYrRates = UBL_YEARLY_RATES;
              const itemAmount = (field: string) => yrDate.reduce((sum: number, row: any) =>
                sum + Number(row[field] || 0) * rateForMonth(Number(row.month))[field], 0);
              return (
                <div className="border rounded-lg overflow-hidden mb-4 mt-3">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#b45309' }}>
                    Rate Wise Yearly Summary — {yearLabel}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse" style={{ fontSize:10 }}>
                      <thead>
                        <tr>
                          <th style={{ ...thA, textAlign:'left', paddingLeft:6, width:165, fontSize:10 }}>Billing Period</th>
                          {ublYrRates.map(r => (
                            <th key={r.field} colSpan={2} style={{ ...thA, fontSize:10 }}>{r.name}</th>
                          ))}
                          <th style={{ ...thA, fontSize:10 }}>Manpower</th>
                          <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', padding:'3px 5px', textAlign:'center', fontWeight:'bold', fontSize:10 }}>Grand Total</th>
                        </tr>
                        <tr>
                          <th style={{ ...thA, fontSize:9, padding:'2px 4px' }}></th>
                          {ublYrRates.flatMap(r => [
                            <th key={r.field+'q'} style={{ ...thA, fontSize:9, padding:'2px 4px' }}>Qty</th>,
                            <th key={r.field+'a'} style={{ ...thA, fontSize:9, padding:'2px 4px' }}>Amt</th>,
                          ])}
                          <th style={{ ...thA, fontSize:9, padding:'2px 4px' }}>Amt</th>
                          <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', fontSize:9, padding:'2px 4px' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {MONTHS.map((_mName, mi) => {
                          const row = yrDate.find((r: any) => r.month === mi + 1);
                          const vals = ublYrRates.map(r => Number((row as any)?.[r.field] || 0));
                          const monthRates = rateForMonth(mi + 1);
                          const monthManpower = Number(row?.manpowerAmount || 0);
                          const rowGrand = ublYrRates.reduce((s, r, i) => s + vals[i] * monthRates[r.field], monthManpower);
                          const bg = mi % 2 === 0 ? '#f9fafb' : '#fff';
                          return (
                            <tr key={mi} style={{ background: bg }}>
                              <td style={{ border:'1px solid #ddd', padding:'2px 5px', fontWeight:500, textAlign:'left', fontSize:10 }}>{getBillingRowLabel(mi + 1)}</td>
                              {ublYrRates.map((r, i) => [
                                <td key={r.field+'q'} style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10 }}>{vals[i] || ''}</td>,
                                <td key={r.field+'a'} style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{vals[i] ? (vals[i] * monthRates[r.field]).toLocaleString('en-IN') : ''}</td>,
                              ])}
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{monthManpower ? fmt(monthManpower) : '—'}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, fontWeight:'bold', background:'#eff6ff' }}>{rowGrand ? fmt(rowGrand) : '—'}</td>
                            </tr>
                          );
                        })}
                        {(() => {
                          const qtys = ublYrRates.map(r => sumF(yrDate, r.field));
                          const grandTot = ublYrRates.reduce((s, r) => s + itemAmount(r.field), 0) + manpowerTotal;
                          return (
                            <tr>
                              <td style={tdTot}>Grand Total</td>
                              {ublYrRates.map((r, i) => [
                                <td key={r.field+'q'} style={tdTot}>{qtys[i] || '—'}</td>,
                                <td key={r.field+'a'} style={tdTot}>{qtys[i] ? `₹${itemAmount(r.field).toLocaleString('en-IN')}` : '—'}</td>,
                              ])}
                              <td style={tdTot}>{manpowerTotal ? fmt(manpowerTotal) : '—'}</td>
                              <td style={{ ...tdTot, background:'#bfdbfe' }}>{grandTot ? fmt(grandTot) : '—'}</td>
                            </tr>
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
            <div className="border rounded-lg overflow-hidden mb-4">
              <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#4f46e5' }}>
                Format 4 — Manpower Summary — {yearLabel}
              </div>
              <table className="w-full border-collapse" style={{ fontSize:10 }}>
                <thead><tr>
                  <th style={{ ...thA, textAlign:'left' }}>Billing Period</th>
                  <th style={{ ...thA, textAlign:'right' }}>Manpower Amount (₹)</th>
                </tr></thead>
                <tbody>
                  {MONTHS.map((_name, index) => {
                    const row = yrDate.find((entry: any) => Number(entry.month) === index + 1);
                    return <tr key={index}>
                      <td style={{ border:'1px solid #ddd', padding:'3px 6px' }}>{getBillingRowLabel(index + 1)}</td>
                      <td style={{ border:'1px solid #ddd', padding:'3px 6px', textAlign:'right' }}>{Number(row?.manpowerAmount) ? `₹${Number(row.manpowerAmount).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })}` : '—'}</td>
                    </tr>;
                  })}
                  <tr><td style={tdTot}>Grand Total</td><td style={tdTot}>₹{manpowerTotal.toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })}</td></tr>
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================
// CIPLA SUMMARY TAB
// ============================================================
function CiplaSummaryTab({ month, year }: { month: number; year: number }) {
  const choosePrint = useDateEntryPrint();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<'monthly' | 'yearly'>('monthly');
  const [summaryYear, setSummaryYear] = useState(year);
  const [specialLunchByMonth, setSpecialLunchByMonth] = useState<CiplaSpecialLunchMonth[]>([]);
  const rateQuery = useDateEntryRates("cipla", viewMode === 'yearly' ? summaryYear : year);
  const rateForMonth = (m: number) => rateQuery.data?.find(row => row.month === m)?.rates ?? DATE_ENTRY_RATE_DEFAULTS.cipla;
  const { label: billingLabelC } = getBillingRange(month, year);
  const monthLabel = billingLabelC;
  const yearLabel = String(summaryYear);
  useEffect(() => {
    const refresh = () => setSpecialLunchByMonth(getCiplaSpecialLunchYear(localStorage, summaryYear));
    refresh();
    window.addEventListener(CIPLA_STATEMENT_UPDATED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(CIPLA_STATEMENT_UPDATED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [summaryYear]);
  const getCiplaBillingRowLabel = (m: number) => {
    const nm = m === 12 ? 1 : m + 1;
    const ny = m === 12 ? summaryYear + 1 : summaryYear;
    return `21 ${MONTHS[m-1].slice(0,3)} – 20 ${MONTHS[nm-1].slice(0,3)} ${ny}`;
  };
  const getCiplaInvoiceMonthLabel = (m: number, y: number) => {
    const invoiceMonth = m === 12 ? 1 : m + 1;
    const invoiceYear = m === 12 ? y + 1 : y;
    return `${MONTHS[invoiceMonth - 1].slice(0, 3)} ${invoiceYear}`;
  };

  const { data: ciplaRows = [], isLoading: ciplaLoading } = useQuery<CiplaRow[]>({
    queryKey: ['/api/cipla-date-entries', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const r = await fetch(`/api/cipla-date-entries?month=${month}&year=${year}`, { credentials: 'include' });
      const d = await r.json();
      return d.map((x: CiplaRow) => ({ ...x, entryDate: normDate(x.entryDate) }));
    },
  });
  const { data: yrCipla = [], isLoading: yrLoading } = useQuery<any[]>({
    queryKey: ['/api/cipla-date-entries/yearly-summary', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: () => fetch(`/api/cipla-date-entries/yearly-summary?year=${summaryYear}`, { credentials: 'include' }).then(r => r.json()),
  });
  const contractSummaryYear = viewMode === 'yearly' ? summaryYear : year;
  const { data: ciplaInvoiceTotals = [], isLoading: invoiceTotalsLoading } = useQuery<{ month: number; invoiceTotal: number }[]>({
    queryKey: ['/api/date-entry/contractor-invoices/yearly-summary', contractSummaryYear, 'Cipla Limited'],
    queryFn: async () => {
      const response = await fetch(`/api/date-entry/contractor-invoices/yearly-summary?year=${contractSummaryYear}&clientName=${encodeURIComponent('Cipla Limited')}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to load Cipla contractor invoice totals');
      return response.json();
    },
  });

  const isLoading = rateQuery.isLoading || (viewMode === 'monthly' ? ciplaLoading || invoiceTotalsLoading : yrLoading || invoiceTotalsLoading);
  const sumF = (arr: any[], f: string) => arr.reduce((s: number, r: any) => s + (r[f] || 0), 0);
  const ciplaInvoiceTotal = Number(ciplaInvoiceTotals.find(r => r.month === month)?.invoiceTotal || 0);
  const getInvoiceTotalForPeriod = (m: number) => Number(ciplaInvoiceTotals.find(r => r.month === m)?.invoiceTotal || 0);
  const thI: React.CSSProperties = { background:'#4338ca', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const tdS = (sun?: boolean): React.CSSProperties => ({ background: sun ? '#ffb380' : undefined, border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 });
  const tdTot: React.CSSProperties = { background:'#e8f0fe', border:'1px solid #333', padding:'3px 6px', textAlign:'center', fontWeight:'bold', fontSize:10 };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const content = printRef.current?.innerHTML;
    if (!content) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>Cipla Summary ${viewMode === 'yearly' ? yearLabel : monthLabel}</title><style>
      *{box-sizing:border-box;}body{font-family:"Times New Roman",Times,serif;margin:0;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      table{width:100%;border-collapse:collapse;margin-bottom:10px;}th,td{border:1px solid #333;padding:2px 4px;text-align:center;font-size:10pt;}
      @media print{@page{margin:5mm;size:A4 landscape;}body{margin:0;}}
    </style></head><body>${content}</body></html>`, mode);

  };

  const handleExportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
      const mkFill = (argb: string) => ({ type:'pattern' as const, pattern:'solid' as const, fgColor:{argb} });
      const wFont = { bold:true, color:{argb:'FFFFFFFF'} };
      const label = viewMode === 'yearly' ? yearLabel : monthLabel;
      const ws = wb.addWorksheet(viewMode === 'yearly' ? 'Yearly Summary' : 'Monthly Summary');
      ws.mergeCells('A1:J1');
      const t = ws.getCell('A1'); t.value = `Cipla — Summary — ${label}`; t.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t.fill=mkFill('FF4338CA'); t.alignment={horizontal:'center'}; t.border=thin;
      if (viewMode === 'monthly') {
        const h = ws.addRow(['Sl.','Date','Day','BF(Coopen)','BF(Coin)','BF(Sign)','BF(Machine)','BF Total','Lunch Total','Dinner Total']);
        h.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF4338CA'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws.columns=[5,14,8,12,10,10,13,10,12,12].map((w: number)=>({width:w}));
        ciplaRows.forEach((r, i) => {
          const bfTotal = (r.breakfastCoopen||0)+(r.breakfastCoin||0)+(r.breakfastSign||0)+(r.breakfastMachine||0);
          const luTotal = (r.lunchCoopen||0)+(r.lunchCoin||0)+(r.lunchSign||0)+(r.lunchMachine||0);
          const diTotal = (r.dinnerCoopen||0)+(r.dinnerCoin||0)+(r.dinnerSign||0)+(r.dinnerMachine||0);
          const dr = ws.addRow([i+1, safeFormat(r.entryDate), r.weekDay, r.breakfastCoopen||'', r.breakfastCoin||'', r.breakfastSign||'', r.breakfastMachine||'', bfTotal||'', luTotal||'', diTotal||'']);
          if (isSunday(r.entryDate)) dr.eachCell((c: any) => { c.fill=mkFill('FFFFA500'); });
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const mealAmount =
          (sumF(ciplaRows, 'breakfastCoopen') + sumF(ciplaRows, 'breakfastCoin') + sumF(ciplaRows, 'breakfastSign') + sumF(ciplaRows, 'breakfastMachine')) * rateForMonth(month).breakfast +
          (sumF(ciplaRows, 'lunchCoopen') + sumF(ciplaRows, 'lunchCoin') + sumF(ciplaRows, 'lunchSign') + sumF(ciplaRows, 'lunchMachine')) * rateForMonth(month).lunch +
          (sumF(ciplaRows, 'dinnerCoopen') + sumF(ciplaRows, 'dinnerCoin') + sumF(ciplaRows, 'dinnerSign') + sumF(ciplaRows, 'dinnerMachine')) * rateForMonth(month).dinner;
        ws.addRow([]);
        const amountHeader = ws.addRow(['Billing Period', 'Date Entry Total', `Non-GST Invoice Total Bill (${getCiplaInvoiceMonthLabel(month, year)})`, 'Grand Total']);
        amountHeader.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF4338CA'); c.border=thin; c.alignment={horizontal:'center'}; });
        const amountSummary = ws.addRow([label, mealAmount, ciplaInvoiceTotal, mealAmount + ciplaInvoiceTotal]);
        amountSummary.eachCell((c: any) => { c.border=thin; c.font={bold:true}; c.alignment={horizontal:'center'}; });
      } else {
        const h = ws.addRow(['Billing Period','Breakfast','Lunch','Dinner','Meal Data Entry Total','Non-GST Invoice Total Bill','Grand Total']);
        h.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF4338CA'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws.columns=[22,12,12,12,20,16,16].map((w: number)=>({width:w}));
        MONTHS.forEach((_mName, mi) => {
          const row = yrCipla.find((r: any) => r.month === mi + 1);
          const rates = rateForMonth(mi + 1);
          const mealTotal = (row?.breakfast||0)*rates.breakfast+(row?.lunch||0)*rates.lunch+(row?.dinner||0)*rates.dinner;
          const invoiceTotal = getInvoiceTotalForPeriod(mi + 1);
          const dr = ws.addRow([getCiplaBillingRowLabel(mi + 1), row?.breakfast||'', row?.lunch||'', row?.dinner||'', mealTotal||'', invoiceTotal||'', mealTotal+invoiceTotal||'']);
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const mealGrand = yrCipla.reduce((total, row) => {
          const rates = rateForMonth(row.month);
          return total + (row.breakfast || 0) * rates.breakfast + (row.lunch || 0) * rates.lunch + (row.dinner || 0) * rates.dinner;
        }, 0);
        const invoiceGrand = ciplaInvoiceTotals.reduce((total, row) => total + Number(row.invoiceTotal || 0), 0);
        const totRow = ws.addRow(['Grand Total', sumF(yrCipla,'breakfast')||'', sumF(yrCipla,'lunch')||'', sumF(yrCipla,'dinner')||'', mealGrand, invoiceGrand, mealGrand+invoiceGrand]);
        totRow.eachCell((c: any) => { c.font={bold:true}; c.fill=mkFill('FFE8F0FE'); c.border=thin; c.alignment={horizontal:'center'}; });

        const statementWs = wb.addWorksheet("Unit 1 Special Lunch");
        statementWs.addRow([`Cipla Unit 1 — Special Lunch Yearly Summary — ${yearLabel}`]).font = { bold: true, size: 12 };
        statementWs.addRow(["Month", "Qty", "Weighted Rate (₹)", "Amount (₹)"]).eachCell((c: any) => {
          c.font = wFont; c.fill = mkFill('FF4338CA'); c.border = thin; c.alignment = { horizontal: 'center' };
        });
        for (const summary of specialLunchByMonth) {
          const row = statementWs.addRow([
            MONTHS[summary.month - 1],
            summary.qty || "",
            summary.qty ? summary.rate : "",
            summary.amount || "",
          ]);
          row.eachCell((c: any) => { c.border = thin; c.alignment = { horizontal: 'center' }; });
        }
        const statementQty = specialLunchByMonth.reduce((sum, row) => sum + row.qty, 0);
        const statementAmount = specialLunchByMonth.reduce((sum, row) => sum + row.amount, 0);
        const statementTotal = statementWs.addRow([
          "Year Total",
          statementQty,
          statementQty ? statementAmount / statementQty : "",
          statementAmount,
        ]);
        statementTotal.eachCell((c: any) => { c.font = { bold: true }; c.fill = mkFill('FFE8F0FE'); c.border = thin; });
        statementWs.columns = [{ width: 20 }, { width: 14 }, { width: 20 }, { width: 18 }];
      }
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`Cipla_Summary_${viewMode === 'yearly' ? yearLabel : `${MONTHS[month-1]}_${year}`}.xlsx`; a.click();
    } catch(err: any) { toast({ title:'Export Failed', description:err.message, variant:'destructive' }); }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex rounded-md overflow-hidden border border-gray-300 text-sm">
          <button onClick={() => setViewMode('monthly')} className={`px-3 py-1.5 font-medium transition-colors ${viewMode === 'monthly' ? 'bg-indigo-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`} data-testid="btn-cipla-summary-monthly">Monthly</button>
          <button onClick={() => setViewMode('yearly')} className={`px-3 py-1.5 font-medium transition-colors border-l border-gray-300 ${viewMode === 'yearly' ? 'bg-indigo-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`} data-testid="btn-cipla-summary-yearly">Yearly</button>
        </div>
        {viewMode === 'yearly' && (
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-gray-500">Year:</span>
            <select value={summaryYear} onChange={e => setSummaryYear(Number(e.target.value))} className="border border-gray-300 rounded px-2 py-1 text-sm" data-testid="select-cipla-summary-year">
              {Array.from({ length: 6 }, (_, i) => year - 2 + i).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        )}
        <span className="text-sm font-semibold text-gray-600">Cipla {viewMode === 'yearly' ? `Yearly Summary — ${yearLabel}` : `Monthly Summary — ${monthLabel}`}</span>
        <div className="flex gap-2 ml-auto">
          <button onClick={() => choosePrint(handlePrint)} className="px-3 py-1.5 border rounded text-xs font-medium flex items-center gap-1 hover:bg-gray-50" data-testid="btn-cipla-summary-print"><Printer className="w-3.5 h-3.5"/>Print</button>
          <button onClick={handleExportExcel} className="px-3 py-1.5 border rounded text-xs font-medium flex items-center gap-1 text-indigo-700 border-indigo-300 hover:bg-indigo-50" data-testid="btn-cipla-summary-export"><FileDown className="w-3.5 h-3.5"/>Export Excel</button>
        </div>
      </div>
      {isLoading && <div className="flex items-center justify-center py-10 text-muted-foreground"><RefreshCw className="w-5 h-5 animate-spin mr-2"/>Loading...</div>}

      <div ref={printRef}>
        {!isLoading && viewMode === 'monthly' && (
          <>
            <div className="text-center font-bold text-sm py-1.5 mb-1" style={{ background:'#4338ca', color:'#fff' }}>Cipla — Breakfast / Lunch / Dinner Summary — {monthLabel}</div>
            <div className="overflow-x-auto mb-5">
              <table className="w-full border-collapse" style={{ fontSize:10 }}>
                <thead>
                  <tr>
                    <th style={{ ...thI, width:30 }}>Sl.</th>
                    <th style={{ ...thI, width:80 }}>Date</th>
                    <th style={{ ...thI, width:34 }}>Day</th>
                    <th style={thI}>BF Coopen</th>
                    <th style={thI}>BF Coin</th>
                    <th style={thI}>BF Sign</th>
                    <th style={thI}>BF Machine</th>
                    <th style={{ ...thI, background:'#1a6b2e' }}>BF Total</th>
                    <th style={{ ...thI, background:'#1a3a8a' }}>Lunch Total</th>
                    <th style={{ ...thI, background:'#374151' }}>Dinner Total</th>
                  </tr>
                </thead>
                <tbody>
                  {ciplaRows.map((r, i) => {
                    const sun = isSunday(r.entryDate);
                    const bfTotal = (r.breakfastCoopen||0)+(r.breakfastCoin||0)+(r.breakfastSign||0)+(r.breakfastMachine||0);
                    const luTotal = (r.lunchCoopen||0)+(r.lunchCoin||0)+(r.lunchSign||0)+(r.lunchMachine||0);
                    const diTotal = (r.dinnerCoopen||0)+(r.dinnerCoin||0)+(r.dinnerSign||0)+(r.dinnerMachine||0);
                    return (
                      <tr key={i} style={{ background: sun ? '#ffb380' : undefined }}>
                        <td style={tdS(sun)}>{i+1}</td>
                        <td style={tdS(sun)}>{safeFormat(r.entryDate)}</td>
                        <td style={tdS(sun)}>{r.weekDay}</td>
                        <td style={tdS(sun)}>{r.breakfastCoopen || ''}</td>
                        <td style={tdS(sun)}>{r.breakfastCoin || ''}</td>
                        <td style={tdS(sun)}>{r.breakfastSign || ''}</td>
                        <td style={tdS(sun)}>{r.breakfastMachine || ''}</td>
                        <td style={{ ...tdS(sun), fontWeight:'bold', background: sun ? '#ffa060' : '#f0fdf4' }}>{bfTotal || ''}</td>
                        <td style={{ ...tdS(sun), background: sun ? '#ffa060' : '#eff6ff' }}>{luTotal || ''}</td>
                        <td style={{ ...tdS(sun), background: sun ? '#ffa060' : '#f8fafc' }}>{diTotal || ''}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td colSpan={3} style={tdTot}>Total</td>
                    {(['breakfastCoopen','breakfastCoin','breakfastSign','breakfastMachine'] as (keyof CiplaRow)[]).map(f => (
                      <td key={f as string} style={tdTot}>{sumF(ciplaRows, f as string) || ''}</td>
                    ))}
                    <td style={{ ...tdTot, background:'#d1fae5' }}>{sumF(ciplaRows,'breakfastCoopen')+sumF(ciplaRows,'breakfastCoin')+sumF(ciplaRows,'breakfastSign')+sumF(ciplaRows,'breakfastMachine') || ''}</td>
                    <td style={{ ...tdTot, background:'#dbeafe' }}>{sumF(ciplaRows,'lunchCoopen')+sumF(ciplaRows,'lunchCoin')+sumF(ciplaRows,'lunchSign')+sumF(ciplaRows,'lunchMachine') || ''}</td>
                    <td style={{ ...tdTot, background:'#f1f5f9' }}>{sumF(ciplaRows,'dinnerCoopen')+sumF(ciplaRows,'dinnerCoin')+sumF(ciplaRows,'dinnerSign')+sumF(ciplaRows,'dinnerMachine') || ''}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {/* Cipla Monthly Rate Wise Summary */}
            {(() => {
              const rates = rateForMonth(month);
              const cipRates = [
                { key:'breakfast', name:'Breakfast', rate:rates.breakfast, qty: sumF(ciplaRows,'breakfastCoopen')+sumF(ciplaRows,'breakfastCoin')+sumF(ciplaRows,'breakfastSign')+sumF(ciplaRows,'breakfastMachine') },
                { key:'lunch', name:'Lunch', rate:rates.lunch, qty: sumF(ciplaRows,'lunchCoopen')+sumF(ciplaRows,'lunchCoin')+sumF(ciplaRows,'lunchSign')+sumF(ciplaRows,'lunchMachine') },
                { key:'dinner', name:'Dinner', rate:rates.dinner, qty: sumF(ciplaRows,'dinnerCoopen')+sumF(ciplaRows,'dinnerCoin')+sumF(ciplaRows,'dinnerSign')+sumF(ciplaRows,'dinnerMachine') },
              ];
              const cipGrand = cipRates.reduce((s, r) => s + r.qty * r.rate, 0);
              const fmt = (n: number) => n ? `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
              return (
                <div className="border rounded-lg overflow-hidden mb-4 mt-3">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#4338ca' }}>
                    Rate Wise Summary — {monthLabel}
                  </div>
                  <table className="w-full border-collapse" style={{ fontSize:10 }}>
                    <thead>
                      <tr>
                        <th style={{ ...thI, textAlign:'left', paddingLeft:8, width:130, fontSize:10 }}>Meal Type</th>
                        <th style={{ ...thI, fontSize:10 }}>Qty</th>
                        <th style={{ ...thI, fontSize:10 }}>Rate (₹)</th>
                        <th style={{ ...thI, fontSize:10 }}>Date Entry Amount (₹)</th>
                        <th style={{ ...thI, background:'#7c3aed', fontSize:10 }}>Non-GST Invoice (₹)</th>
                        <th style={{ ...thI, background:'#1e3a8a', fontSize:10 }}>Grand Total (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cipRates.map((r, i) => (
                        <tr key={i} style={{ background: i%2===0 ? '#f9fafb' : '#fff' }}>
                          <td style={{ border:'1px solid #ddd', padding:'2px 8px', textAlign:'left', fontSize:10 }}>{r.name}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>{r.qty || ''}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>₹{r.rate}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'right', fontSize:10 }}>{r.qty ? fmt(r.qty * r.rate) : ''}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'right', fontSize:10 }}></td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'right', fontSize:10 }}></td>
                        </tr>
                      ))}
                      <tr>
                        <td colSpan={3} style={{ ...tdTot, textAlign:'right' }}>Date Entry Total</td>
                        <td style={{ ...tdTot, textAlign:'right' }}>{fmt(cipGrand)}</td>
                        <td style={tdTot}></td>
                        <td style={tdTot}></td>
                      </tr>
                      <tr>
                        <td colSpan={4} style={{ ...tdTot, background:'#ede9fe', textAlign:'right' }}>Non-GST Invoice Total Bill ({getCiplaInvoiceMonthLabel(month, year)})</td>
                        <td style={{ ...tdTot, background:'#ede9fe', textAlign:'right' }}>{fmt(ciplaInvoiceTotal)}</td>
                        <td style={tdTot}></td>
                      </tr>
                      <tr>
                        <td colSpan={5} style={{ ...tdTot, background:'#c7d2fe', textAlign:'right' }}>Grand Total Including Non-GST Invoice</td>
                        <td style={{ ...tdTot, background:'#c7d2fe', textAlign:'right' }}>{fmt(cipGrand + ciplaInvoiceTotal)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </>
        )}
        {!isLoading && viewMode === 'yearly' && (
          <div className="mb-5">
            <div className="text-center font-bold text-sm py-1.5" style={{ background:'#4338ca', color:'#fff' }}>Cipla — Yearly Summary — {yearLabel}</div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse" style={{ fontSize:11 }}>
                <thead><tr>
                  <th style={{ ...thI, minWidth:165, textAlign:'left', paddingLeft:8 }}>Billing Period</th>
                  <th style={thI}>Breakfast</th>
                  <th style={thI}>Lunch</th>
                  <th style={thI}>Dinner</th>
                  <th style={{ ...thI, background:'#374151' }}>Grand Total</th>
                </tr></thead>
                <tbody>
                  {MONTHS.map((_mName, mi) => {
                    const row = yrCipla.find(r => r.month === mi + 1);
                    const tot = (row?.breakfast||0)+(row?.lunch||0)+(row?.dinner||0);
                    return (
                      <tr key={mi} style={{ background: mi % 2 === 0 ? '#f9fafb' : '#fff' }}>
                        <td style={{ border:'1px solid #ddd', padding:'2px 6px', fontWeight:500, textAlign:'left', fontSize:10 }}>{getCiplaBillingRowLabel(mi + 1)}</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 }}>{row?.breakfast || '—'}</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 }}>{row?.lunch || '—'}</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 }}>{row?.dinner || '—'}</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10, fontWeight:'bold', background:'#f0fdf4' }}>{tot || '—'}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td style={tdTot}>Grand Total</td>
                    <td style={tdTot}>{sumF(yrCipla,'breakfast') || '—'}</td>
                    <td style={tdTot}>{sumF(yrCipla,'lunch') || '—'}</td>
                    <td style={tdTot}>{sumF(yrCipla,'dinner') || '—'}</td>
                    <td style={{ ...tdTot, background:'#bbf7d0' }}>{sumF(yrCipla,'breakfast')+sumF(yrCipla,'lunch')+sumF(yrCipla,'dinner') || '—'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {/* Cipla Yearly Rate Wise Summary */}
            {(() => {
              const fmt = (n: number) => n ? `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
              const cipRates = [
                { field:'breakfast', name:'Breakfast' },
                { field:'lunch', name:'Lunch' },
                { field:'dinner', name:'Dinner' },
              ];
              return (
                <div className="border rounded-lg overflow-hidden mb-4 mt-3">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#4338ca' }}>
                    Rate Wise Yearly Summary — {yearLabel}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse" style={{ fontSize:10 }}>
                      <thead>
                        <tr>
                          <th style={{ ...thI, textAlign:'left', paddingLeft:6, width:165, fontSize:10 }}>Billing Period</th>
                          <th colSpan={2} style={{ ...thI, fontSize:10 }}>Breakfast (rate by month)</th>
                          <th colSpan={2} style={{ ...thI, fontSize:10 }}>Lunch (rate by month)</th>
                          <th colSpan={2} style={{ ...thI, fontSize:10 }}>Dinner (rate by month)</th>
                          <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', padding:'3px 5px', textAlign:'center', fontWeight:'bold', fontSize:10 }}>Meal Data Entry Total</th>
                          <th style={{ ...thI, background:'#7c3aed', fontSize:10 }}>Non-GST Invoice Total Bill</th>
                          <th style={{ background:'#1e3a8a', color:'#fff', border:'1px solid #333', padding:'3px 5px', textAlign:'center', fontWeight:'bold', fontSize:10 }}>Grand Total</th>
                        </tr>
                        <tr>
                          <th style={{ ...thI, fontSize:9, padding:'2px 4px' }}></th>
                          {['Qty','Amt','Qty','Amt','Qty','Amt'].map((h,i)=><th key={i} style={{ ...thI, fontSize:9, padding:'2px 4px' }}>{h}</th>)}
                          <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', fontSize:9, padding:'2px 4px' }}></th>
                          <th style={{ ...thI, background:'#7c3aed', fontSize:9, padding:'2px 4px' }}></th>
                          <th style={{ background:'#1e3a8a', color:'#fff', border:'1px solid #333', fontSize:9, padding:'2px 4px' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {MONTHS.map((_mName, mi) => {
                          const row = yrCipla.find(r => r.month === mi + 1);
                          const bf = row?.breakfast||0, lu = row?.lunch||0, di = row?.dinner||0;
                          const rates = rateForMonth(mi + 1);
                          const mealTotal = bf*rates.breakfast+lu*rates.lunch+di*rates.dinner;
                          const invoiceTotal = getInvoiceTotalForPeriod(mi + 1);
                          const grand = mealTotal + invoiceTotal;
                          const bg = mi%2===0 ? '#f9fafb' : '#fff';
                          return (
                            <tr key={mi} style={{ background: bg }}>
                              <td style={{ border:'1px solid #ddd', padding:'2px 5px', fontWeight:500, textAlign:'left', fontSize:10 }}>{getCiplaBillingRowLabel(mi+1)}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10 }}>{bf||''}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{bf ? (bf*rates.breakfast).toLocaleString('en-IN') : ''}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10 }}>{lu||''}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{lu ? (lu*rates.lunch).toLocaleString('en-IN') : ''}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10 }}>{di||''}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{di ? (di*rates.dinner).toLocaleString('en-IN') : ''}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, fontWeight:'bold', background:'#eff6ff' }}>{mealTotal ? fmt(mealTotal) : '—'}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, background:'#f5f3ff' }}>{invoiceTotal ? fmt(invoiceTotal) : '—'}</td>
                              <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, fontWeight:'bold', background:'#e0e7ff' }}>{grand ? fmt(grand) : '—'}</td>
                            </tr>
                          );
                        })}
                        {(() => {
                          const totBf = sumF(yrCipla,'breakfast'), totLu = sumF(yrCipla,'lunch'), totDi = sumF(yrCipla,'dinner');
                          const mealGrand = yrCipla.reduce((total, row) => {
                            const rates = rateForMonth(row.month);
                            return total + (row.breakfast || 0) * rates.breakfast + (row.lunch || 0) * rates.lunch + (row.dinner || 0) * rates.dinner;
                          }, 0);
                          const invoiceGrand = ciplaInvoiceTotals.reduce((total, row) => total + Number(row.invoiceTotal || 0), 0);
                          const grand = mealGrand + invoiceGrand;
                          return (
                            <tr>
                              <td style={tdTot}>Grand Total</td>
                              <td style={tdTot}>{totBf||'—'}</td><td style={tdTot}>{totBf ? `₹${yrCipla.reduce((sum, row) => sum + (row.breakfast || 0) * rateForMonth(row.month).breakfast, 0).toLocaleString('en-IN')}` : '—'}</td>
                              <td style={tdTot}>{totLu||'—'}</td><td style={tdTot}>{totLu ? `₹${yrCipla.reduce((sum, row) => sum + (row.lunch || 0) * rateForMonth(row.month).lunch, 0).toLocaleString('en-IN')}` : '—'}</td>
                              <td style={tdTot}>{totDi||'—'}</td><td style={tdTot}>{totDi ? `₹${yrCipla.reduce((sum, row) => sum + (row.dinner || 0) * rateForMonth(row.month).dinner, 0).toLocaleString('en-IN')}` : '—'}</td>
                              <td style={{ ...tdTot, background:'#bfdbfe' }}>{mealGrand ? fmt(mealGrand) : '—'}</td>
                              <td style={{ ...tdTot, background:'#ede9fe' }}>{invoiceGrand ? fmt(invoiceGrand) : '—'}</td>
                              <td style={{ ...tdTot, background:'#bfdbfe' }}>{grand ? fmt(grand) : '—'}</td>
                            </tr>
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
            <div className="border rounded-lg overflow-hidden mb-4 mt-3">
              <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#1a3a5a' }}>
                Cipla Unit 1 — Special Lunch Yearly Summary — {yearLabel}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse" style={{ fontSize:10 }}>
                  <thead>
                    <tr>
                      {["Month", "Qty", "Weighted Rate (₹)", "Amount (₹)"].map(label => (
                        <th key={label} style={{ ...thI, background:'#1a3a5a', fontSize:10 }}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {specialLunchByMonth.map(row => (
                      <tr key={row.month}>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'left', fontSize:10 }}>{MONTHS[row.month - 1]}</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 }}>{row.qty || '—'}</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'right', fontSize:10 }}>{row.qty ? `₹${row.rate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}</td>
                        <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'right', fontSize:10 }}>{row.amount ? `₹${row.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}</td>
                      </tr>
                    ))}
                    {(() => {
                      const qty = specialLunchByMonth.reduce((sum, row) => sum + row.qty, 0);
                      const amount = specialLunchByMonth.reduce((sum, row) => sum + row.amount, 0);
                      return (
                        <tr>
                          <td style={tdTot}>Year Total</td>
                          <td style={tdTot}>{qty || '—'}</td>
                          <td style={tdTot}>{qty ? `₹${(amount / qty).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}</td>
                          <td style={tdTot}>{amount ? `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}</td>
                        </tr>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// UNICHEM SUMMARY TAB
// ============================================================
function UnichemSummaryTab({ month, year }: { month: number; year: number }) {
  const choosePrint = useDateEntryPrint();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<'monthly' | 'yearly'>('monthly');
  const [summaryYear, setSummaryYear] = useState(year);
  const rateQuery = useDateEntryRates("unichem", viewMode === 'yearly' ? summaryYear : year);
  const rateForMonth = (m: number) => rateQuery.data?.find(row => row.month === m)?.rates ?? DATE_ENTRY_RATE_DEFAULTS.unichem;
  const monthLabel = `${MONTHS[month - 1]} ${year}`;
  const yearLabel = String(summaryYear);

  // Monthly: fetch all 3 locations explicitly (hooks cannot be in loops)
  const mkSnackFn = (loc: string) => async () => {
    const r = await fetch(`/api/unichem-snack-entries?month=${month}&year=${year}&location=${encodeURIComponent(loc)}`, { credentials: 'include' });
    const d = await r.json(); return d.map((x: SnackRow) => ({ ...x, entryDate: normDate(x.entryDate) }));
  };
  const mkLunchFn = (loc: string, mealType: string) => async () => {
    const r = await fetch(`/api/unichem-lunch-entries?month=${month}&year=${year}&location=${encodeURIComponent(loc)}&mealType=${mealType}`, { credentials: 'include' });
    const d = await r.json(); return d.map((x: LunchRow) => ({ ...x, entryDate: normDate(x.entryDate) }));
  };
  const { data: sMain = [], isLoading: sMainL } = useQuery<SnackRow[]>({ queryKey:['/api/unichem-snack-entries',month,year,'Main Plant'], enabled:viewMode==='monthly', queryFn:mkSnackFn('Main Plant') });
  const { data: sUnit2 = [], isLoading: sUnit2L } = useQuery<SnackRow[]>({ queryKey:['/api/unichem-snack-entries',month,year,'Unit-2'], enabled:viewMode==='monthly', queryFn:mkSnackFn('Unit-2') });
  const { data: sCoe = [], isLoading: sCoeL } = useQuery<SnackRow[]>({ queryKey:['/api/unichem-snack-entries',month,year,'COE'], enabled:viewMode==='monthly', queryFn:mkSnackFn('COE') });
  const { data: lMain = [], isLoading: lMainL } = useQuery<LunchRow[]>({ queryKey:['/api/unichem-lunch-entries',month,year,'Main Plant','lunch'], enabled:viewMode==='monthly', queryFn:mkLunchFn('Main Plant','lunch') });
  const { data: lUnit2 = [], isLoading: lUnit2L } = useQuery<LunchRow[]>({ queryKey:['/api/unichem-lunch-entries',month,year,'Unit-2','lunch'], enabled:viewMode==='monthly', queryFn:mkLunchFn('Unit-2','lunch') });
  const { data: lCoe = [], isLoading: lCoeL } = useQuery<LunchRow[]>({ queryKey:['/api/unichem-lunch-entries',month,year,'COE','lunch'], enabled:viewMode==='monthly', queryFn:mkLunchFn('COE','lunch') });
  const { data: dMain = [], isLoading: dMainL } = useQuery<LunchRow[]>({ queryKey:['/api/unichem-lunch-entries',month,year,'Main Plant','dinner'], enabled:viewMode==='monthly', queryFn:mkLunchFn('Main Plant','dinner') });
  const { data: dUnit2 = [], isLoading: dUnit2L } = useQuery<LunchRow[]>({ queryKey:['/api/unichem-lunch-entries',month,year,'Unit-2','dinner'], enabled:viewMode==='monthly', queryFn:mkLunchFn('Unit-2','dinner') });
  const { data: dCoe = [], isLoading: dCoeL } = useQuery<LunchRow[]>({ queryKey:['/api/unichem-lunch-entries',month,year,'COE','dinner'], enabled:viewMode==='monthly', queryFn:mkLunchFn('COE','dinner') });

  const { data: yrSnacks = [], isLoading: yrSnacksLoading } = useQuery<any[]>({
    queryKey: ['/api/unichem-snack-entries/yearly-summary', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: () => fetch(`/api/unichem-snack-entries/yearly-summary?year=${summaryYear}`, { credentials: 'include' }).then(r => r.json()),
  });
  const { data: yrLunchData = [], isLoading: yrLunchLoading } = useQuery<any[]>({
    queryKey: ['/api/unichem-lunch-entries/yearly-summary', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: () => fetch(`/api/unichem-lunch-entries/yearly-summary?year=${summaryYear}`, { credentials: 'include' }).then(r => r.json()),
  });
  const monthlyLoading = sMainL || sUnit2L || sCoeL || lMainL || lUnit2L || lCoeL || dMainL || dUnit2L || dCoeL;
  const isLoading = rateQuery.isLoading || (viewMode === 'monthly' ? monthlyLoading : (yrSnacksLoading || yrLunchLoading));
  const sumF = (arr: any[], f: string) => arr.reduce((s: number, r: any) => s + (r[f] || 0), 0);

  // Build aggregated daily rows for snacks (all locations combined by date)
  const allSnackRows = [...sMain, ...sUnit2, ...sCoe];
  const allLunchRows = [...lMain, ...lUnit2, ...lCoe];
  const allDinnerRows = [...dMain, ...dUnit2, ...dCoe];

  // Get all unique dates
  const allDates = [...new Set([...allSnackRows, ...allLunchRows, ...allDinnerRows].map(r => r.entryDate))].sort();
  const aggSnackByDate = allDates.map(d => {
    const lunchQtyOnDay = allLunchRows.filter(r => r.entryDate === d).reduce((s, r) => s + (r.billQty || 0), 0);
    return {
      entryDate: d,
      weekDay: allSnackRows.find(r => r.entryDate === d)?.weekDay || allLunchRows.find(r => r.entryDate === d)?.weekDay || '',
      breakfast: allSnackRows.filter(r => r.entryDate === d).reduce((s, r) => s + (r.breakfast || 0), 0),
      eveningSnacks: allSnackRows.filter(r => r.entryDate === d).reduce((s, r) => s + (r.eveningSnacks || 0), 0),
      nightSnacks: allSnackRows.filter(r => r.entryDate === d).reduce((s, r) => s + (r.nightSnacks || 0), 0),
      sundayExtraSnacks: isSunday(d) ? allSnackRows.filter(r => r.entryDate === d).reduce((s, r) => s + (r.sundayExtraSnacks || 0), 0) : 0,
      lunch: lunchQtyOnDay,
      dinner: allDinnerRows.filter(r => r.entryDate === d).reduce((s, r) => s + (r.billQty || 0), 0),
    };
  });

  const thT: React.CSSProperties = { background:'#0f766e', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const thB: React.CSSProperties = { background:'#1a3a8a', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const tdS = (sun?: boolean): React.CSSProperties => ({ background: sun ? '#ffb380' : undefined, border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 });
  const tdTot: React.CSSProperties = { background:'#e8f0fe', border:'1px solid #333', padding:'3px 6px', textAlign:'center', fontWeight:'bold', fontSize:10 };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const content = printRef.current?.innerHTML;
    if (!content) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    const yearly = [
      ...(['breakfast', 'eveningSnacks', 'nightSnacks', 'sundayExtraSnacks'] as const).map(f => hasColumnData(yrSnacks.map(r => r[f]))),
      ...(['lunch', 'dinner'] as const).map(f => hasColumnData(yrLunchData.map(r => r[f]))),
    ];
    const daily = (['breakfast', 'eveningSnacks', 'nightSnacks', 'sundayExtraSnacks', 'lunch', 'dinner'] as const)
      .map(f => hasColumnData(aggSnackByDate.map(r => r[f])));
    const hideCss = viewMode === 'monthly'
      ? hiddenColumnCss('.uni-daily tr', [...daily, daily.some(Boolean)])
      : hiddenColumnCss('.uni-yearly tr', [...yearly, yearly.some(Boolean)])
        + hiddenColumnCss('.uni-rates thead tr:first-child', yearly, 1, 1)
        + hiddenColumnCss('.uni-rates thead tr:last-child', yearly, 2, 1)
        + hiddenColumnCss('.uni-rates tbody tr', yearly, 2, 1);
    writeDateEntryPrint(win, `<html><head><title>Unichem Summary ${viewMode === 'yearly' ? yearLabel : monthLabel}</title><style>
      ${hideCss}
      *{box-sizing:border-box;}body{font-family:"Times New Roman",Times,serif;margin:0;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      table{width:100%;border-collapse:collapse;margin-bottom:10px;}th,td{border:1px solid #333;padding:2px 4px;text-align:center;font-size:10pt;}
      @media print{@page{margin:5mm;size:A4 landscape;}body{margin:0;}}
    </style></head><body>${content}</body></html>`, mode);

  };

  const handleExportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
      const mkFill = (argb: string) => ({ type:'pattern' as const, pattern:'solid' as const, fgColor:{argb} });
      const wFont = { bold:true, color:{argb:'FFFFFFFF'} };
      const label = viewMode === 'yearly' ? yearLabel : monthLabel;

      if (viewMode === 'monthly') {
        const ws = wb.addWorksheet('Monthly Combined');
        ws.mergeCells('A1:J1');
        const t = ws.getCell('A1'); t.value = `Unichem — Combined Summary (All Locations) — ${label}`; t.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t.fill=mkFill('FF0F766E'); t.alignment={horizontal:'center'}; t.border=thin;
        const h = ws.addRow(['Sl.','Date','Day','Breakfast','Ev. Snacks','Night Snacks','Sun Extra','Lunch','Dinner','Row Total']);
        h.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF0F766E'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws.columns=[5,14,8,12,12,13,12,12,12,12].map((w: number)=>({width:w}));
        aggSnackByDate.forEach((r, i) => {
          const tot = r.breakfast + r.eveningSnacks + r.nightSnacks + r.sundayExtraSnacks + r.lunch + r.dinner;
          const dr = ws.addRow([i+1, safeFormat(r.entryDate), r.weekDay, r.breakfast||'', r.eveningSnacks||'', r.nightSnacks||'', r.sundayExtraSnacks||'', r.lunch||'', r.dinner||'', tot||'']);
          if (isSunday(r.entryDate)) dr.eachCell((c: any) => { c.fill=mkFill('FFFFA500'); });
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
      } else {
        const ws = wb.addWorksheet('Yearly Summary');
        ws.mergeCells('A1:H1');
        const t = ws.getCell('A1'); t.value = `Unichem — Yearly Summary — ${yearLabel}`; t.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t.fill=mkFill('FF0F766E'); t.alignment={horizontal:'center'}; t.border=thin;
        const h = ws.addRow(['Month','Breakfast','Ev. Snacks','Night Snacks','Sun Extra','Lunch','Dinner','Grand Total']);
        h.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FF0F766E'); c.border=thin; c.alignment={horizontal:'center'}; });
        ws.columns=[14,12,12,14,12,12,12,14].map((w: number)=>({width:w}));
        MONTHS.forEach((mName, mi) => {
          const s = yrSnacks.find((r: any) => r.month === mi + 1);
          const l = yrLunchData.find((r: any) => r.month === mi + 1);
          const se = s?.sundayExtraSnacks || 0;
          const tot = (s?.breakfast||0)+(s?.eveningSnacks||0)+(s?.nightSnacks||0)+se+(l?.lunch||0)+(l?.dinner||0);
          const dr = ws.addRow([mName, s?.breakfast||'', s?.eveningSnacks||'', s?.nightSnacks||'', se||'', l?.lunch||'', l?.dinner||'', tot||'']);
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const totalSE = sumF(yrSnacks, 'sundayExtraSnacks');
        const totRow = ws.addRow(['Grand Total', sumF(yrSnacks,'breakfast')||'', sumF(yrSnacks,'eveningSnacks')||'', sumF(yrSnacks,'nightSnacks')||'', totalSE||'', sumF(yrLunchData,'lunch')||'', sumF(yrLunchData,'dinner')||'',
          sumF(yrSnacks,'breakfast')+sumF(yrSnacks,'eveningSnacks')+sumF(yrSnacks,'nightSnacks')+totalSE+sumF(yrLunchData,'lunch')+sumF(yrLunchData,'dinner')||'']);
        totRow.eachCell((c: any) => { c.font={bold:true}; c.fill=mkFill('FFE8F0FE'); c.border=thin; c.alignment={horizontal:'center'}; });
      }
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`Unichem_Summary_${viewMode === 'yearly' ? yearLabel : `${MONTHS[month-1]}_${year}`}.xlsx`; a.click();
    } catch(err: any) { toast({ title:'Export Failed', description:err.message, variant:'destructive' }); }
  };

  const YearlyTable = ({ snacksData, lunchData, title, hStyle }: { snacksData: any[]; lunchData: any[]; title: string; hStyle: React.CSSProperties }) => {
    const totalSundayExtra = snacksData.reduce((s, r) => s + (r.sundayExtraSnacks||0), 0);
    return (
      <div className="mb-5">
        <div className="text-center font-bold text-sm py-1.5" style={{ background: hStyle.background as string, color:'#fff' }}>{title} — {yearLabel}</div>
        <div className="overflow-x-auto">
          <table className="uni-yearly w-full border-collapse" style={{ fontSize:11 }}>
            <thead><tr>
              <th style={{ ...hStyle, width:90, textAlign:'left', paddingLeft:8 }}>Month</th>
              <th style={hStyle}>Breakfast</th>
              <th style={hStyle}>Ev. Snacks</th>
              <th style={hStyle}>Night Snacks</th>
              <th style={hStyle}>Sunday Extra</th>
              <th style={thB}>Lunch</th>
              <th style={thB}>Dinner</th>
              <th style={{ ...hStyle, background:'#374151' }}>Total</th>
            </tr></thead>
            <tbody>
              {MONTHS.map((mName, mi) => {
                const s = snacksData.find(r => r.month === mi + 1);
                const l = lunchData.find(r => r.month === mi + 1);
                const se = s?.sundayExtraSnacks || 0;
                const tot = (s?.breakfast||0)+(s?.eveningSnacks||0)+(s?.nightSnacks||0)+se+(l?.lunch||0)+(l?.dinner||0);
                return (
                  <tr key={mi} style={{ background: mi % 2 === 0 ? '#f9fafb' : '#fff' }}>
                    <td style={{ border:'1px solid #ddd', padding:'2px 6px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                    {[s?.breakfast,s?.eveningSnacks,s?.nightSnacks,se||undefined,l?.lunch,l?.dinner].map((v, fi) => (
                      <td key={fi} style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 }}>{v || '—'}</td>
                    ))}
                    <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10, fontWeight:'bold', background:'#f0fdf4' }}>{tot || '—'}</td>
                  </tr>
                );
              })}
              <tr>
                <td style={tdTot}>Grand Total</td>
                {[sumF(yrSnacks,'breakfast'),sumF(yrSnacks,'eveningSnacks'),sumF(yrSnacks,'nightSnacks'),totalSundayExtra,sumF(yrLunchData,'lunch'),sumF(yrLunchData,'dinner')].map((v, fi) => (
                  <td key={fi} style={tdTot}>{v || '—'}</td>
                ))}
                <td style={{ ...tdTot, background:'#bbf7d0' }}>{sumF(yrSnacks,'breakfast')+sumF(yrSnacks,'eveningSnacks')+sumF(yrSnacks,'nightSnacks')+totalSundayExtra+sumF(yrLunchData,'lunch')+sumF(yrLunchData,'dinner') || '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex rounded-md overflow-hidden border border-gray-300 text-sm">
          <button onClick={() => setViewMode('monthly')} className={`px-3 py-1.5 font-medium transition-colors ${viewMode === 'monthly' ? 'bg-teal-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`} data-testid="btn-unichem-summary-monthly">Monthly</button>
          <button onClick={() => setViewMode('yearly')} className={`px-3 py-1.5 font-medium transition-colors border-l border-gray-300 ${viewMode === 'yearly' ? 'bg-teal-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`} data-testid="btn-unichem-summary-yearly">Yearly</button>
        </div>
        {viewMode === 'yearly' && (
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-gray-500">Year:</span>
            <select value={summaryYear} onChange={e => setSummaryYear(Number(e.target.value))} className="border border-gray-300 rounded px-2 py-1 text-sm" data-testid="select-unichem-summary-year">
              {Array.from({ length: 6 }, (_, i) => year - 2 + i).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        )}
        <span className="text-sm font-semibold text-gray-600">Unichem {viewMode === 'yearly' ? `Yearly Summary — ${yearLabel}` : `Monthly Summary — ${monthLabel}`}</span>
        <div className="flex gap-2 ml-auto">
          <button onClick={() => choosePrint(handlePrint)} className="px-3 py-1.5 border rounded text-xs font-medium flex items-center gap-1 hover:bg-gray-50" data-testid="btn-unichem-summary-print"><Printer className="w-3.5 h-3.5"/>Print</button>
          <button onClick={handleExportExcel} className="px-3 py-1.5 border rounded text-xs font-medium flex items-center gap-1 text-teal-700 border-teal-300 hover:bg-teal-50" data-testid="btn-unichem-summary-export"><FileDown className="w-3.5 h-3.5"/>Export Excel</button>
        </div>
      </div>
      {isLoading && <div className="flex items-center justify-center py-10 text-muted-foreground"><RefreshCw className="w-5 h-5 animate-spin mr-2"/>Loading...</div>}

      <div ref={printRef}>
        {!isLoading && viewMode === 'monthly' && (
          <>
            <div className="text-center font-bold text-sm py-1.5 mb-1" style={{ background:'#0f766e', color:'#fff' }}>Unichem — All Locations Combined Summary — {monthLabel}</div>
            <div className="overflow-x-auto mb-4">
              <table className="uni-daily w-full border-collapse" style={{ fontSize:10 }}>
                <thead>
                  <tr>
                    <th style={{ ...thT, width:30 }}>Sl.</th>
                    <th style={{ ...thT, width:80 }}>Date</th>
                    <th style={{ ...thT, width:34 }}>Day</th>
                    <th style={thT}>Breakfast</th>
                    <th style={thT}>Ev. Snacks</th>
                    <th style={thT}>Night Snacks</th>
                    <th style={thT}>Sun. Extra</th>
                    <th style={thB}>Lunch</th>
                    <th style={thB}>Dinner</th>
                    <th style={{ ...thT, background:'#374151' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {aggSnackByDate.map((r, i) => {
                    const sun = isSunday(r.entryDate);
                    const rowTot = r.breakfast + r.eveningSnacks + r.nightSnacks + r.sundayExtraSnacks + r.lunch + r.dinner;
                    return (
                      <tr key={i} style={{ background: sun ? '#ffb380' : undefined }}>
                        <td style={tdS(sun)}>{i+1}</td>
                        <td style={tdS(sun)}>{safeFormat(r.entryDate)}</td>
                        <td style={tdS(sun)}>{r.weekDay}</td>
                        <td style={tdS(sun)}>{r.breakfast || ''}</td>
                        <td style={tdS(sun)}>{r.eveningSnacks || ''}</td>
                        <td style={tdS(sun)}>{r.nightSnacks || ''}</td>
                        <td style={tdS(sun)}>{r.sundayExtraSnacks || ''}</td>
                        <td style={{ ...tdS(sun), background: sun ? '#ffa060' : '#eff6ff' }}>{r.lunch || ''}</td>
                        <td style={{ ...tdS(sun), background: sun ? '#ffa060' : '#f8fafc' }}>{r.dinner || ''}</td>
                        <td style={{ ...tdS(sun), fontWeight:'bold', background: sun ? '#ff9050' : '#f0fdf4' }}>{rowTot || ''}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td colSpan={3} style={tdTot}>Total</td>
                    <td style={tdTot}>{aggSnackByDate.reduce((s, r) => s + r.breakfast, 0) || ''}</td>
                    <td style={tdTot}>{aggSnackByDate.reduce((s, r) => s + r.eveningSnacks, 0) || ''}</td>
                    <td style={tdTot}>{aggSnackByDate.reduce((s, r) => s + r.nightSnacks, 0) || ''}</td>
                    <td style={tdTot}>{aggSnackByDate.reduce((s, r) => s + r.sundayExtraSnacks, 0) || ''}</td>
                    <td style={{ ...tdTot, background:'#dbeafe' }}>{aggSnackByDate.reduce((s, r) => s + r.lunch, 0) || ''}</td>
                    <td style={{ ...tdTot, background:'#dbeafe' }}>{aggSnackByDate.reduce((s, r) => s + r.dinner, 0) || ''}</td>
                    <td style={{ ...tdTot, background:'#bbf7d0' }}>{aggSnackByDate.reduce((s, r) => s + r.breakfast + r.eveningSnacks + r.nightSnacks + r.sundayExtraSnacks + r.lunch + r.dinner, 0) || ''}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {/* Unichem Monthly Rate Wise Summary */}
            {(() => {
              const rates = rateForMonth(month);
              const uniRates = [
                { name:'Breakfast', rate:rates.breakfast, qty: aggSnackByDate.reduce((s,r)=>s+r.breakfast,0) },
                { name:'Evening Snacks', rate:rates.evening, qty: aggSnackByDate.reduce((s,r)=>s+r.eveningSnacks,0) },
                { name:'Night Snacks', rate:rates.night, qty: aggSnackByDate.reduce((s,r)=>s+r.nightSnacks,0) },
                { name:'Sunday Extra', rate:rates.sunday, qty: aggSnackByDate.reduce((s,r)=>s+r.sundayExtraSnacks,0) },
                { name:'Lunch', rate:rates.lunch, qty: aggSnackByDate.reduce((s,r)=>s+r.lunch,0) },
                { name:'Dinner', rate:rates.dinner, qty: aggSnackByDate.reduce((s,r)=>s+r.dinner,0) },
              ];
              const uniGrand = uniRates.reduce((s, r) => s + r.qty * r.rate, 0);
              const fmt = (n: number) => n ? `₹${n.toLocaleString('en-IN')}` : '—';
              return (
                <div className="border rounded-lg overflow-hidden mb-4 mt-3">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#0f766e' }}>
                    Rate Wise Summary — {monthLabel}
                  </div>
                  <table className="w-full border-collapse" style={{ fontSize:10 }}>
                    <thead>
                      <tr>
                        <th style={{ ...thT, textAlign:'left', paddingLeft:8, width:150, fontSize:10 }}>Meal Type</th>
                        <th style={{ ...thT, fontSize:10 }}>Qty</th>
                        <th style={{ ...thT, fontSize:10 }}>Rate (₹)</th>
                        <th style={{ ...thT, fontSize:10 }}>Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {uniRates.map((r, i) => (
                        <tr key={i} style={{ background: i%2===0 ? '#f9fafb' : '#fff' }}>
                          <td style={{ border:'1px solid #ddd', padding:'2px 8px', textAlign:'left', fontSize:10 }}>{r.name}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>{r.qty || ''}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'center', fontSize:10 }}>₹{r.rate}</td>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', textAlign:'right', fontSize:10 }}>{r.qty ? fmt(r.qty * r.rate) : ''}</td>
                        </tr>
                      ))}
                      <tr style={{ background:'#0f766e' }}>
                        <td colSpan={3} style={{ border:'1px solid #333', padding:'3px 8px', fontWeight:'bold', textAlign:'right', fontSize:11, color:'#fff' }}>Grand Total</td>
                        <td style={{ border:'1px solid #333', padding:'3px 6px', textAlign:'right', fontWeight:'bold', fontSize:11, color:'#fff' }}>{fmt(uniGrand)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </>
        )}
        {!isLoading && viewMode === 'yearly' && (<>
          <YearlyTable snacksData={yrSnacks} lunchData={yrLunchData} title="Unichem — All Locations Combined Yearly Summary" hStyle={thT} />
          {/* Unichem Yearly Rate Wise Summary */}
          {(() => {
            const fmt = (n: number) => n ? `₹${n.toLocaleString('en-IN')}` : '—';
            const sumS = (f: string) => yrSnacks.reduce((s: number, r: any) => s + (r[f]||0), 0);
            const sumL = (f: string) => yrLunchData.reduce((s: number, r: any) => s + (r[f]||0), 0);
            const sumAmount = (field: string, rateField: string, rows: any[]) => rows.reduce((total: number, row: any) =>
              total + Number(row[field] || 0) * rateForMonth(row.month)[rateField], 0);
            const sumLunchAmount = (field: string) => yrLunchData.reduce((total: number, row: any) =>
              total + Number(row[field] || 0) * rateForMonth(row.month)[field], 0);
            return (
              <div className="border rounded-lg overflow-hidden mb-4 mt-1">
                <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#0f766e' }}>
                  Rate Wise Yearly Summary — {yearLabel}
                </div>
                <div className="overflow-x-auto">
                  <table className="uni-rates w-full border-collapse" style={{ fontSize:10 }}>
                    <thead>
                      <tr>
                        <th style={{ ...thT, textAlign:'left', paddingLeft:6, width:90, fontSize:10 }}>Month</th>
                        <th colSpan={2} style={{ ...thT, fontSize:10 }}>Breakfast (Qty/Amt)</th>
                        <th colSpan={2} style={{ ...thT, fontSize:10 }}>Ev. Snacks (Qty/Amt)</th>
                        <th colSpan={2} style={{ ...thT, fontSize:10 }}>Night Snacks (Qty/Amt)</th>
                        <th colSpan={2} style={{ ...thT, fontSize:10 }}>Sun. Extra (Qty/Amt)</th>
                        <th colSpan={2} style={{ ...thB, fontSize:10 }}>Lunch (Qty/Amt)</th>
                        <th colSpan={2} style={{ ...thB, fontSize:10 }}>Dinner (Qty/Amt)</th>
                        <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', padding:'3px 5px', textAlign:'center', fontWeight:'bold', fontSize:10 }}>Grand Total</th>
                      </tr>
                      <tr>
                        <th style={{ ...thT, fontSize:9, padding:'2px 4px' }}></th>
                        {Array.from({length:12},(_,i)=><th key={i} style={{ ...(i<8?thT:thB), fontSize:9, padding:'2px 4px' }}>{i%2===0?'Qty':'Amt'}</th>)}
                        <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', fontSize:9, padding:'2px 4px' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {MONTHS.map((mName, mi) => {
                        const s = yrSnacks.find((r: any) => r.month === mi+1);
                        const l = yrLunchData.find((r: any) => r.month === mi+1);
                        const bf=s?.breakfast||0, es=s?.eveningSnacks||0, ns=s?.nightSnacks||0;
                        const se = s?.sundayExtraSnacks || 0;
                        const lu=l?.lunch||0, di=l?.dinner||0;
                        const rates = rateForMonth(mi + 1);
                        const grand = bf*rates.breakfast+es*rates.evening+ns*rates.night+se*rates.sunday+lu*rates.lunch+di*rates.dinner;
                        const bg = mi%2===0 ? '#f9fafb' : '#fff';
                        const c = (n:number) => n||'';
                        const a = (n:number,r:number) => n ? (n*r).toLocaleString('en-IN') : '';
                        return (
                          <tr key={mi} style={{ background: bg }}>
                            <td style={{ border:'1px solid #ddd', padding:'2px 5px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                            <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10 }}>{c(bf)}</td><td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{a(bf,rates.breakfast)}</td>
                            <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10 }}>{c(es)}</td><td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{a(es,rates.evening)}</td>
                            <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10 }}>{c(ns)}</td><td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10 }}>{a(ns,rates.night)}</td>
                            <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10, background:'#fef9c3' }}>{c(se)}</td><td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, background:'#fef9c3' }}>{a(se,rates.sunday)}</td>
                            <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10, background:'#eff6ff' }}>{c(lu)}</td><td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, background:'#eff6ff' }}>{a(lu,rates.lunch)}</td>
                            <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10, background:'#f8fafc' }}>{c(di)}</td><td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, background:'#f8fafc' }}>{a(di,rates.dinner)}</td>
                            <td style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'right', fontSize:10, fontWeight:'bold', background:'#f0fdf4' }}>{grand ? fmt(grand) : '—'}</td>
                          </tr>
                        );
                      })}
                      {(() => {
                        const bf=sumS('breakfast'), es=sumS('eveningSnacks'), ns=sumS('nightSnacks');
                        const se = sumS('sundayExtraSnacks');
                        const lu=sumL('lunch'), di=sumL('dinner');
                        const grand = MONTHS.reduce((total, _name, index) => {
                          const monthNumber = index + 1;
                          const snack = yrSnacks.find((entry: any) => entry.month === monthNumber);
                          const lunch = yrLunchData.find((entry: any) => entry.month === monthNumber);
                          const rates = rateForMonth(monthNumber);
                          return total + Number(snack?.breakfast || 0) * rates.breakfast +
                            Number(snack?.eveningSnacks || 0) * rates.evening + Number(snack?.nightSnacks || 0) * rates.night +
                            Number(snack?.sundayExtraSnacks || 0) * rates.sunday +
                            Number(lunch?.lunch || 0) * rates.lunch + Number(lunch?.dinner || 0) * rates.dinner;
                        }, 0);
                        return (
                          <tr>
                            <td style={tdTot}>Grand Total</td>
                            <td style={tdTot}>{bf||'—'}</td><td style={tdTot}>{fmt(sumAmount('breakfast', 'breakfast', yrSnacks))}</td>
                            <td style={tdTot}>{es||'—'}</td><td style={tdTot}>{fmt(sumAmount('eveningSnacks', 'evening', yrSnacks))}</td>
                            <td style={tdTot}>{ns||'—'}</td><td style={tdTot}>{fmt(sumAmount('nightSnacks', 'night', yrSnacks))}</td>
                            <td style={tdTot}>{se||'—'}</td><td style={tdTot}>{fmt(sumAmount('sundayExtraSnacks', 'sunday', yrSnacks))}</td>
                            <td style={{ ...tdTot, background:'#bfdbfe' }}>{lu||'—'}</td><td style={{ ...tdTot, background:'#bfdbfe' }}>{fmt(sumLunchAmount('lunch'))}</td>
                            <td style={{ ...tdTot, background:'#e2e8f0' }}>{di||'—'}</td><td style={{ ...tdTot, background:'#e2e8f0' }}>{fmt(sumLunchAmount('dinner'))}</td>
                            <td style={{ ...tdTot, background:'#bbf7d0' }}>{grand ? fmt(grand) : '—'}</td>
                          </tr>
                        );
                      })()}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </>)}
      </div>
    </div>
  );
}

// HUL Summary Tab
// ============================================================

type YearlyMealRow = { month: number; breakfast: number; lunch: number; eveningSnacks: number; nightSnacks: number; guestBreakfast: number; guestLunch: number; guestEveningSnacks: number; guestNightSnacks: number };
type YearlyExecRow = { month: number; snacks: number; biscuit: number; chips: number; coldDrinkWater: number; shiftOfficerBreakfast: number };

function HulSummaryTab({ month, year }: { month: number; year: number }) {
  const choosePrint = useDateEntryPrint();
  const { toast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<'monthly' | 'yearly'>('monthly');
  const [summaryYear, setSummaryYear] = useState(year);
  const rateQuery = useDateEntryRates("hul", viewMode === 'yearly' ? summaryYear : year);
  const rateForMonth = (m: number) => rateQuery.data?.find(row => row.month === m)?.rates ?? DATE_ENTRY_RATE_DEFAULTS.hul;
  const [selectedMonths, setSelectedMonths] = useState<Set<number>>(new Set(Array.from({length:12},(_,i)=>i+1)));
  const toggleMonth = (m: number) => setSelectedMonths(prev => { const s = new Set(prev); s.has(m) ? s.delete(m) : s.add(m); return s; });
  const allMonthsSelected = selectedMonths.size === 12;
  const monthLabel = `${MONTHS[month - 1]} - ${year}`;
  const yearLabel = String(summaryYear);

  // Monthly data
  const { data: kpfRows = [], isLoading: kpfLoading } = useQuery<HulRow[]>({
    queryKey: ['/api/hul-date-entries', month, year, 'KPF'],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-date-entries?month=${month}&year=${year}&location=KPF`, { credentials: 'include' });
      const d = await res.json();
      return d.map((r: HulRow) => ({ ...r, entryDate: normDate(r.entryDate) }));
    },
  });
  const { data: tecRows = [], isLoading: tecLoading } = useQuery<HulRow[]>({
    queryKey: ['/api/hul-date-entries', month, year, 'TEC'],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-date-entries?month=${month}&year=${year}&location=TEC`, { credentials: 'include' });
      const d = await res.json();
      return d.map((r: HulRow) => ({ ...r, entryDate: normDate(r.entryDate) }));
    },
  });
  const { data: execRows = [], isLoading: execLoading } = useQuery<ExecSnackRow[]>({
    queryKey: ['/api/hul-kpf-exec-snacks', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-kpf-exec-snacks?month=${month}&year=${year}`, { credentials: 'include' });
      const d = await res.json();
      return d.map((r: ExecSnackRow) => ({ ...r, entryDate: normDate(r.entryDate) }));
    },
  });
  const { data: specialOrderRows = [], isLoading: specialLoading } = useQuery<SpecialOrderRow[]>({
    queryKey: ['/api/hul-special-orders', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-special-orders?month=${month}&year=${year}`, { credentials: 'include' });
      return res.json();
    },
  });
  const { data: tecSpecialOrderRows = [], isLoading: tecSpecialLoading } = useQuery<SpecialOrderRow[]>({
    queryKey: ['/api/tec-special-orders', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const res = await fetch(`/api/tec-special-orders?month=${month}&year=${year}`, { credentials: 'include' });
      return res.json();
    },
  });

  const { data: kpfSugarRows = [], isLoading: kpfSugarLoading } = useQuery<SpecialOrderRow[]>({
    queryKey: ['/api/kpf-sugar-supply', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const res = await fetch(`/api/kpf-sugar-supply?month=${month}&year=${year}`, { credentials: 'include' });
      return res.json();
    },
  });

  const { data: snackSupplyData } = useQuery<{ rows: any[]; sugarRate: number }>({
    queryKey: ['/api/hul-snack-supply', month, year],
    enabled: viewMode === 'monthly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-snack-supply?month=${month}&year=${year}`, { credentials: 'include' });
      return res.ok ? res.json() : { rows: [], sugarRate: 0 };
    },
  });
  const snackSupplyRows = snackSupplyData?.rows ?? [];
  const snackSugarRate = Number(snackSupplyData?.sugarRate) || 0;

  // Yearly data
  const { data: yrKpf = [], isLoading: yrKpfLoading } = useQuery<YearlyMealRow[]>({
    queryKey: ['/api/hul-date-entries/yearly-summary', summaryYear, 'KPF'],
    enabled: viewMode === 'yearly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-date-entries/yearly-summary?year=${summaryYear}&location=KPF`, { credentials: 'include' });
      return res.json();
    },
  });
  const { data: yrTec = [], isLoading: yrTecLoading } = useQuery<YearlyMealRow[]>({
    queryKey: ['/api/hul-date-entries/yearly-summary', summaryYear, 'TEC'],
    enabled: viewMode === 'yearly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-date-entries/yearly-summary?year=${summaryYear}&location=TEC`, { credentials: 'include' });
      return res.json();
    },
  });
  const { data: yrExec = [], isLoading: yrExecLoading } = useQuery<YearlyExecRow[]>({
    queryKey: ['/api/hul-kpf-exec-snacks/yearly-summary', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-kpf-exec-snacks/yearly-summary?year=${summaryYear}`, { credentials: 'include' });
      return res.json();
    },
  });

  const { data: yrSpecialOrders = [], isLoading: yrSpecialLoading } = useQuery<any[]>({
    queryKey: ['/api/hul-special-orders/yearly-summary', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-special-orders?year=${summaryYear}`, { credentials: 'include' });
      return res.json();
    },
  });
  const { data: yrTecSpecialOrders = [], isLoading: yrTecSpecialLoading } = useQuery<any[]>({
    queryKey: ['/api/tec-special-orders', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: async () => {
      const res = await fetch(`/api/tec-special-orders?year=${summaryYear}`, { credentials: 'include' });
      return res.json();
    },
  });

  const { data: yrKpfSugar = [], isLoading: yrKpfSugarLoading } = useQuery<any[]>({
    queryKey: ['/api/kpf-sugar-supply', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: async () => {
      const res = await fetch(`/api/kpf-sugar-supply?year=${summaryYear}`, { credentials: 'include' });
      return res.json();
    },
  });

  const { data: yrSnackSupply = [] } = useQuery<any[]>({
    queryKey: ['/api/hul-snack-supply/yearly', summaryYear],
    enabled: viewMode === 'yearly',
    queryFn: async () => {
      const res = await fetch(`/api/hul-snack-supply/yearly?year=${summaryYear}`, { credentials: 'include' });
      return res.ok ? res.json() : [];
    },
  });

  const isLoading = rateQuery.isLoading || (viewMode === 'monthly'
    ? (kpfLoading || tecLoading || execLoading || specialLoading || tecSpecialLoading || kpfSugarLoading)
    : (yrKpfLoading || yrTecLoading || yrExecLoading || yrSpecialLoading || yrTecSpecialLoading || yrKpfSugarLoading));

  const sum = (arr: any[], field: string) => arr.reduce((s, r) => s + (r[field] || 0), 0);
  const kpfT = { breakfast: sum(kpfRows,'breakfast'), lunch: sum(kpfRows,'lunch'), eveningSnacks: sum(kpfRows,'eveningSnacks'), nightSnacks: sum(kpfRows,'nightSnacks'), guestBreakfast: sum(kpfRows,'guestBreakfast'), guestLunch: sum(kpfRows,'guestLunch'), guestEveningSnacks: sum(kpfRows,'guestEveningSnacks'), guestNightSnacks: sum(kpfRows,'guestNightSnacks') };
  const tecT = { breakfast: sum(tecRows,'breakfast'), lunch: sum(tecRows,'lunch'), eveningSnacks: sum(tecRows,'eveningSnacks'), nightSnacks: sum(tecRows,'nightSnacks'), guestBreakfast: sum(tecRows,'guestBreakfast'), guestLunch: sum(tecRows,'guestLunch'), guestEveningSnacks: sum(tecRows,'guestEveningSnacks'), guestNightSnacks: sum(tecRows,'guestNightSnacks') };
  const exT = { snacks: sum(execRows,'snacks'), biscuit: sum(execRows,'biscuit'), chips: sum(execRows,'chips'), coldDrinkWater: sum(execRows,'coldDrinkWater'), shiftOfficerBreakfast: sum(execRows,'shiftOfficerBreakfast') };
  const specialTotal = specialOrderRows.reduce((s, r) => s + Number(r.total || 0), 0);
  const tecSpecialTotal = tecSpecialOrderRows.reduce((s, r) => s + Number(r.total || 0), 0);
  const kpfSugarTotal = kpfSugarRows.reduce((s, r) => s + Number(r.total || 0), 0);

  const thG: React.CSSProperties = { background:'#1a6b2e', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const thB: React.CSSProperties = { background:'#1a3a8a', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const thBr: React.CSSProperties = { background:'#b45309', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const thPurple: React.CSSProperties = { background:'#6b21a8', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:11 };
  const td = (sun?: boolean): React.CSSProperties => ({ background: sun ? '#ffb380' : undefined, border:'1px solid #333', padding:'2px 5px', textAlign:'center', fontSize:10 });
  const tdTot: React.CSSProperties = { background:'#e8f0fe', border:'1px solid #333', padding:'3px 6px', textAlign:'center', fontWeight:'bold', fontSize:10 };

  const MEAL_RATES = [
    { key: 'breakfast', name: 'Breakfast', rate: rateForMonth(month).breakfast },
    { key: 'lunch', name: 'Lunch', rate: rateForMonth(month).lunch },
    { key: 'eveningSnacks', name: 'Evening Snacks', rate: rateForMonth(month).eveningSnacks },
    { key: 'nightSnacks', name: 'Night Snacks', rate: rateForMonth(month).nightSnacks },
  ];
  const GUEST_RATES = [
    { key: 'guestBreakfast', name: 'Breakfast', rate: rateForMonth(month).guestBreakfast },
    { key: 'guestLunch', name: 'Lunch', rate: rateForMonth(month).guestLunch },
    { key: 'guestEveningSnacks', name: 'Evening Snacks', rate: rateForMonth(month).guestEveningSnacks },
    { key: 'guestNightSnacks', name: 'Night Snacks', rate: rateForMonth(month).guestNightSnacks },
  ];
  const EXEC_RATES = [
    { key: 'snacks', name: 'Snacks Per Day', rate: rateForMonth(month).snacks },
    { key: 'biscuit', name: 'Biscuit', rate: rateForMonth(month).biscuit },
    { key: 'chips', name: 'Chips', rate: rateForMonth(month).chips },
    { key: 'coldDrinkWater', name: 'Cold Drink & Water', rate: rateForMonth(month).coldDrinkWater },
    { key: 'shiftOfficerBreakfast', name: 'Shift Officer Breakfast', rate: rateForMonth(month).shiftOfficerBreakfast },
  ];

  const fmtINR = (n: number) => n ? `₹${n.toLocaleString('en-IN')}` : '—';

  const tdR: React.CSSProperties = { border:'1px solid #ddd', padding:'2px 6px', textAlign:'right', fontSize:10 };
  const tdC: React.CSSProperties = { border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 };
  const tdL: React.CSSProperties = { border:'1px solid #ddd', padding:'2px 8px', textAlign:'left', fontSize:10 };

  const MealTable = ({ rows, locName, hStyle }: { rows: HulRow[]; locName: string; hStyle: React.CSSProperties }) => (
    <div className="mb-5">
      <div className="text-center font-bold text-sm py-1.5" style={{ background: hStyle.background as string, color: '#fff' }}>
        {locName} — Meal Charges &amp; Guest Meal Charges — {monthLabel}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse" style={{ fontSize: 11, minWidth: 700 }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...hStyle, width: 28 }}>Sl.</th>
              <th rowSpan={2} style={{ ...hStyle, width: 90 }}>Date</th>
              <th rowSpan={2} style={{ ...hStyle, width: 40 }}>Days</th>
              <th colSpan={4} style={hStyle}>Meal Charges</th>
              <th colSpan={4} style={thB}>Guest Meal Charges</th>
            </tr>
            <tr>
              {['Breakfast','Lunch','Evng Snacks','Night Snacks'].map(h => <th key={h} style={hStyle}>{h}</th>)}
              {['G.Breakfast','G.Lunch','G.Evng','G.Night'].map(h => <th key={h} style={thB}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const sun = isSunday(row.entryDate);
              return (
                <tr key={i} style={{ background: sun ? '#ffb380' : i%2===0 ? '#fff' : '#f9fafb' }}>
                  <td style={td(sun)}>{i+1}</td>
                  <td style={td(sun)}>{safeFormat(row.entryDate)}</td>
                  <td style={td(sun)}>{row.weekDay}</td>
                  {(['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'] as (keyof HulRow)[]).map(f => (
                    <td key={f as string} style={td(sun)}>{row[f] || ''}</td>
                  ))}
                </tr>
              );
            })}
            <tr>
              <td colSpan={3} style={tdTot}>Total</td>
              {(['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'] as (keyof HulRow)[]).map(f => (
                <td key={f as string} style={tdTot}>{rows.reduce((s,r) => s+(Number(r[f])||0), 0) || ''}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );

  const handlePrint = (mode: DateEntryPrintMode) => {
    const content = printRef.current?.innerHTML;
    if (!content) return;
    const win = openDateEntryPrintWindow();
    if (!win) return;
    writeDateEntryPrint(win, `<html><head><title>HUL Summary ${monthLabel}</title><style>
      *{box-sizing:border-box;}body{font-family:"Times New Roman",Times,serif;margin:0;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
      h3,h4,p{text-align:center;margin:2px 0;}
      table{width:100%;border-collapse:collapse;margin-top:4px;margin-bottom:10px;}
      th,td{border:1px solid #333;padding:2px 4px;text-align:center;font-size:10pt;}
      @media print{@page{margin:5mm;size:A4 landscape;}body{margin:0;}}
    </style></head><body>${content}</body></html>`, mode);

  };

  const handleExportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
      const mkFill = (argb: string) => ({ type:'pattern' as const, pattern:'solid' as const, fgColor:{argb} });
      const wFont = { bold:true, color:{argb:'FFFFFFFF'} };

      // ===== YEARLY EXPORT =====
      if (viewMode === 'yearly') {
        const filtKpfEx = yrKpf.filter(r => selectedMonths.has(r.month));
        const filtTecEx = yrTec.filter(r => selectedMonths.has(r.month));
        const filtExecEx = yrExec.filter(r => selectedMonths.has(r.month));
        const filtSpecialEx = yrSpecialOrders.filter(r => selectedMonths.has(Number(r.month)));
        const filtSnackSupplyEx = yrSnackSupply.filter(r => selectedMonths.has(Number(r.month)));
        const visMths = Array.from({length:12},(_,i)=>i+1).filter(m => selectedMonths.has(m));

        const makeMealYrSheet = (ws: any, loc: string, filtData: YearlyMealRow[], hArgb: string) => {
          const cols = ['Month','Breakfast','Lunch','Evng Snacks','Night Snacks','Meal Sub (₹)','G.Breakfast','G.Lunch','G.Evng Snacks','G.Night Snacks','Guest Sub (₹)','Grand Total (₹)'];
          ws.mergeCells(1,1,1,cols.length);
          const t=ws.getCell('A1'); t.value=`HUL ${loc} — Rate Wise Yearly Summary — ${summaryYear}`; t.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t.fill=mkFill(hArgb); t.alignment={horizontal:'center'}; t.border=thin;
          const hdr=ws.addRow(cols); hdr.eachCell((c:any)=>{c.font=wFont;c.fill=mkFill(hArgb);c.border=thin;c.alignment={horizontal:'center'};});
          ws.columns=cols.map((_:any,i:number)=>({width:i===0?14:14}));
          visMths.forEach(m=>{
            const r=filtData.find(x=>x.month===m);
            const bf=r?.breakfast||0,ln=r?.lunch||0,es=r?.eveningSnacks||0,ns=r?.nightSnacks||0;
            const gbf=r?.guestBreakfast||0,gln=r?.guestLunch||0,ges=r?.guestEveningSnacks||0,gns=r?.guestNightSnacks||0;
            const rates = rateForMonth(m);
            const mSub=bf*rates.breakfast+ln*rates.lunch+es*rates.eveningSnacks+ns*rates.nightSnacks,gSub=gbf*rates.guestBreakfast+gln*rates.guestLunch+ges*rates.guestEveningSnacks+gns*rates.guestNightSnacks;
            const dr=ws.addRow([MONTHS[m-1],bf||'',ln||'',es||'',ns||'',mSub||'',gbf||'',gln||'',ges||'',gns||'',gSub||'',(mSub+gSub)||'']);
            dr.eachCell((c:any)=>{c.border=thin;c.alignment={horizontal:'center'};});
          });
          const tbf=filtData.reduce((s,r)=>s+(r.breakfast||0),0),tln=filtData.reduce((s,r)=>s+(r.lunch||0),0);
          const tes=filtData.reduce((s,r)=>s+(r.eveningSnacks||0),0),tns=filtData.reduce((s,r)=>s+(r.nightSnacks||0),0);
          const tgbf=filtData.reduce((s,r)=>s+(r.guestBreakfast||0),0),tgln=filtData.reduce((s,r)=>s+(r.guestLunch||0),0);
          const tges=filtData.reduce((s,r)=>s+(r.guestEveningSnacks||0),0),tgns=filtData.reduce((s,r)=>s+(r.guestNightSnacks||0),0);
          const tmSub=filtData.reduce((total, row) => {
            const rates = rateForMonth(row.month);
            return total + (row.breakfast || 0) * rates.breakfast + (row.lunch || 0) * rates.lunch +
              (row.eveningSnacks || 0) * rates.eveningSnacks + (row.nightSnacks || 0) * rates.nightSnacks;
          }, 0);
          const tgSub=filtData.reduce((total, row) => {
            const rates = rateForMonth(row.month);
            return total + (row.guestBreakfast || 0) * rates.guestBreakfast + (row.guestLunch || 0) * rates.guestLunch +
              (row.guestEveningSnacks || 0) * rates.guestEveningSnacks + (row.guestNightSnacks || 0) * rates.guestNightSnacks;
          }, 0);
          const tot=ws.addRow(['GRAND TOTAL',tbf||'',tln||'',tes||'',tns||'',tmSub||'',tgbf||'',tgln||'',tges||'',tgns||'',tgSub||'',(tmSub+tgSub)||'']);
          tot.eachCell((c:any)=>{c.font={bold:true};c.fill=mkFill('FFFFF2CC');c.border=thin;c.alignment={horizontal:'center'};});
        };

        const makeExecYrSheet = (ws: any, filtData: YearlyExecRow[]) => {
          const cols = ['Month','Snacks Qty','Snacks Amt (₹)','Biscuit Qty','Biscuit Amt (₹)','Chips Qty','Chips Amt (₹)','Cold Drink & Water Qty','Cold Drink & Water Amt (₹)','Shift Officer Breakfast Qty','Shift Officer Breakfast Amt (₹)','Grand Total (₹)'];
          ws.mergeCells(1,1,1,cols.length);
          const t=ws.getCell('A1'); t.value=`HUL KPF Exec Snacks — Rate Wise Yearly Summary — ${summaryYear}`; t.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t.fill=mkFill('FFB45309'); t.alignment={horizontal:'center'}; t.border=thin;
          const hdr=ws.addRow(cols); hdr.eachCell((c:any)=>{c.font=wFont;c.fill=mkFill('FFB45309');c.border=thin;c.alignment={horizontal:'center'};});
          ws.columns=cols.map((_:any,i:number)=>({width:i===0?14:16}));
          visMths.forEach(m=>{
            const r=filtData.find(x=>x.month===m);
            const sn=r?.snacks||0,bi=r?.biscuit||0,ch=r?.chips||0,cw=r?.coldDrinkWater||0,sob=r?.shiftOfficerBreakfast||0;
            const rates = rateForMonth(m);
            const grand=sn*rates.snacks+bi*rates.biscuit+ch*rates.chips+cw*rates.coldDrinkWater+sob*rates.shiftOfficerBreakfast;
            const dr=ws.addRow([MONTHS[m-1],sn||'',sn?sn*rates.snacks:'',bi||'',bi?bi*rates.biscuit:'',ch||'',ch?ch*rates.chips:'',cw||'',cw?cw*rates.coldDrinkWater:'',sob||'',sob?sob*rates.shiftOfficerBreakfast:'',grand||'']);
            dr.eachCell((c:any)=>{c.border=thin;c.alignment={horizontal:'center'};});
          });
          const tsn=filtData.reduce((s,r)=>s+(r.snacks||0),0),tbi=filtData.reduce((s,r)=>s+(r.biscuit||0),0);
          const tch=filtData.reduce((s,r)=>s+(r.chips||0),0),tcw=filtData.reduce((s,r)=>s+(r.coldDrinkWater||0),0);
          const tsob=filtData.reduce((s,r)=>s+(r.shiftOfficerBreakfast||0),0);
          const execAmount = (key: keyof YearlyExecRow) => filtData.reduce((total, row) =>
            total + Number(row[key] || 0) * rateForMonth(row.month)[key], 0);
          const snAmt=execAmount('snacks'), biAmt=execAmount('biscuit'), chAmt=execAmount('chips');
          const cwAmt=execAmount('coldDrinkWater'), sobAmt=execAmount('shiftOfficerBreakfast');
          const tg=snAmt+biAmt+chAmt+cwAmt+sobAmt;
          const tot=ws.addRow(['GRAND TOTAL',tsn||'',snAmt||'',tbi||'',biAmt||'',tch||'',chAmt||'',tcw||'',cwAmt||'',tsob||'',sobAmt||'',tg||'']);
          tot.eachCell((c:any)=>{c.font={bold:true};c.fill=mkFill('FFFFF2CC');c.border=thin;c.alignment={horizontal:'center'};});
        };

        makeMealYrSheet(wb.addWorksheet('KPF'), 'KPF', filtKpfEx, 'FF1A6B2E');
        makeMealYrSheet(wb.addWorksheet('TEC'), 'TEC', filtTecEx, 'FF1A3A8A');
        makeExecYrSheet(wb.addWorksheet('KPF Exec Snacks'), filtExecEx);

        // ---- Combined Summary Sheet ----
        const wsSumm = wb.addWorksheet('Combined Summary');
        const summCols = [
          'Month',
          'KPF Breakfast','KPF Lunch','KPF Evng Snacks','KPF Night Snacks','KPF Meal Sub (₹)',
          'KPF G.Bfast','KPF G.Lunch','KPF G.Evng','KPF G.Night','KPF Guest Sub (₹)','KPF Total (₹)',
          'TEC Breakfast','TEC Lunch','TEC Evng Snacks','TEC Night Snacks','TEC Meal Sub (₹)',
          'TEC G.Bfast','TEC G.Lunch','TEC G.Evng','TEC G.Night','TEC Guest Sub (₹)','TEC Total (₹)',
          'Exec Snacks','Exec Biscuit','Exec Chips','Exec Cold Drink & Water','Exec Shift Officer Breakfast','Exec Total (₹)',
          'HUL Special Orders (₹)',
          'TEC Special Orders (₹)',
          'TEC Snacks For Sugar Supply (₹)',
          'KPF Sugar Supply (₹)',
          'Grand Total (₹)',
        ];
        wsSumm.mergeCells(1,1,1,summCols.length);
        const sTit = wsSumm.getCell('A1');
        sTit.value = `HUL Combined Yearly Summary — ${summaryYear}`;
        sTit.font={bold:true,size:13,color:{argb:'FFFFFFFF'}}; sTit.fill=mkFill('FF374151'); sTit.alignment={horizontal:'center'}; sTit.border=thin;
        // Sub-header groups
        wsSumm.mergeCells(2,1,2,1);
        [[2,12,'FF1A6B2E','KPF — Meal & Guest'],[13,23,'FF1A3A8A','TEC — Meal & Guest'],[24,29,'FFB45309','KPF Exec Snacks'],[30,31,'FF7C3AED','Special Orders'],[32,32,'FF0F766E','TEC Snacks Supply'],[33,33,'FF0369A1','KPF Sugar Supply'],[34,34,'FF374151','']].forEach(([s,e,c,label])=>{
          if (label) { wsSumm.mergeCells(2,Number(s),2,Number(e)); const cell=wsSumm.getCell(2,Number(s)); cell.value=label; cell.font=wFont; cell.fill=mkFill(c as string); cell.alignment={horizontal:'center'}; cell.border=thin; }
          else { const cell=wsSumm.getCell(2,Number(s)); cell.fill=mkFill(c as string); cell.border=thin; }
        });
        const summHdr = wsSumm.addRow(summCols);
        summHdr.eachCell((c:any,ci:number)=>{
          const argb = ci<=12?'FF1A6B2E':ci<=23?'FF1A3A8A':ci<=29?'FFB45309':ci<=31?'FF7C3AED':ci===32?'FF0F766E':ci===33?'FF0369A1':'FF374151';
          c.font=wFont; c.fill=mkFill(argb); c.border=thin; c.alignment={horizontal:'center',wrapText:true};
        });
        wsSumm.getRow(3).height=32;
        wsSumm.columns = summCols.map((_,i)=>({width:i===0?14:16}));

        // Grand totals accumulators
        let gKpfMeal=0,gKpfGuest=0,gTecMeal=0,gTecGuest=0,gExec=0,gSpecial=0,gTecSpecial=0,gSnackSupply=0,gKpfSugar=0;
        visMths.forEach(m=>{
          const kpf=filtKpfEx.find(r=>r.month===m);
          const tec=filtTecEx.find(r=>r.month===m);
          const exc=filtExecEx.find(r=>r.month===m);
          const kbf=kpf?.breakfast||0,kln=kpf?.lunch||0,kes=kpf?.eveningSnacks||0,kns=kpf?.nightSnacks||0;
          const kgbf=kpf?.guestBreakfast||0,kgln=kpf?.guestLunch||0,kges=kpf?.guestEveningSnacks||0,kgns=kpf?.guestNightSnacks||0;
          const rates = rateForMonth(m);
          const kMeal=kbf*rates.breakfast+kln*rates.lunch+kes*rates.eveningSnacks+kns*rates.nightSnacks, kGuest=kgbf*rates.guestBreakfast+kgln*rates.guestLunch+kges*rates.guestEveningSnacks+kgns*rates.guestNightSnacks;
          const tbf=tec?.breakfast||0,tln=tec?.lunch||0,tes=tec?.eveningSnacks||0,tns=tec?.nightSnacks||0;
          const tgbf=tec?.guestBreakfast||0,tgln=tec?.guestLunch||0,tges=tec?.guestEveningSnacks||0,tgns=tec?.guestNightSnacks||0;
          const tMeal=tbf*rates.breakfast+tln*rates.lunch+tes*rates.eveningSnacks+tns*rates.nightSnacks, tGuest=tgbf*rates.guestBreakfast+tgln*rates.guestLunch+tges*rates.guestEveningSnacks+tgns*rates.guestNightSnacks;
          const esn=exc?.snacks||0,ebi=exc?.biscuit||0,ech=exc?.chips||0,ecw=exc?.coldDrinkWater||0,esob=exc?.shiftOfficerBreakfast||0;
          const eTotal=esn*rates.snacks+ebi*rates.biscuit+ech*rates.chips+ecw*rates.coldDrinkWater+esob*rates.shiftOfficerBreakfast;
          const specialTotal=filtSpecialEx.filter(r=>Number(r.month)===m).reduce((s,r)=>s+Number(r.total||0),0);
          const tecSpecialTotal=yrTecSpecialOrders.filter(r=>Number(r.month)===m && selectedMonths.has(Number(r.month))).reduce((s,r)=>s+Number(r.total||0),0);
          const snackSupply=filtSnackSupplyEx.find(r=>Number(r.month)===m);
          const snackSupplyTotal=Number(snackSupply?.chips||0)*rates.snackSupplyChips+Number(snackSupply?.biscuit||0)*rates.snackSupplyBiscuit+Number(snackSupply?.sugar||0)*Number(snackSupply?.sugarRate||0);
          const kpfSugarTotal=yrKpfSugar.filter(r=>Number(r.month)===m && selectedMonths.has(Number(r.month))).reduce((s,r)=>s+Number(r.total||0),0);
          const grand=kMeal+kGuest+tMeal+tGuest+eTotal+specialTotal+tecSpecialTotal+snackSupplyTotal+kpfSugarTotal;
          gKpfMeal+=kMeal; gKpfGuest+=kGuest; gTecMeal+=tMeal; gTecGuest+=tGuest; gExec+=eTotal; gSpecial+=specialTotal; gTecSpecial+=tecSpecialTotal; gSnackSupply+=snackSupplyTotal; gKpfSugar+=kpfSugarTotal;
          const dr=wsSumm.addRow([
            MONTHS[m-1],
            kbf||'',kln||'',kes||'',kns||'',kMeal||'',
            kgbf||'',kgln||'',kges||'',kgns||'',kGuest||'',kMeal+kGuest||'',
            tbf||'',tln||'',tes||'',tns||'',tMeal||'',
            tgbf||'',tgln||'',tges||'',tgns||'',tGuest||'',tMeal+tGuest||'',
            esn||'',ebi||'',ech||'',ecw||'',esob||'',eTotal||'',
            specialTotal||'',
            tecSpecialTotal||'',
            snackSupplyTotal||'',
            kpfSugarTotal||'',
            grand||'',
          ]);
          dr.eachCell((c:any)=>{c.border=thin;c.alignment={horizontal:'center'};});
        });
        const gKpf=gKpfMeal+gKpfGuest, gTec=gTecMeal+gTecGuest, gGrand=gKpf+gTec+gExec+gSpecial+gTecSpecial+gSnackSupply+gKpfSugar;
        const totR=wsSumm.addRow(['GRAND TOTAL','','','','',gKpfMeal||'','','','','',gKpfGuest||'',gKpf||'','','','','',gTecMeal||'','','','','',gTecGuest||'',gTec||'','','','','','',gExec||'',gSpecial||'',gTecSpecial||'',gSnackSupply||'',gKpfSugar||'',gGrand||'']);
        totR.eachCell((c:any)=>{c.font={bold:true};c.fill=mkFill('FFFFF2CC');c.border=thin;c.alignment={horizontal:'center'};});

        const buf = await wb.xlsx.writeBuffer();
        const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        const a = document.createElement('a'); a.href=URL.createObjectURL(blob);
        a.download=`HUL_Yearly_Summary_${summaryYear}.xlsx`; a.click();
        return;
      }

      // ===== MONTHLY EXPORT =====
      const makeMealSheet = (ws: any, loc: string, rows: HulRow[]) => {
        ws.mergeCells('A1:K1');
        const t = ws.getCell('A1');
        t.value = `HUL ${loc} — Meal Charges & Guest Meal Charges — ${monthLabel}`;
        t.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; t.fill=mkFill('FF1A6B2E'); t.alignment={horizontal:'center'}; t.border=thin;
        ws.mergeCells('A2:C2'); ws.getCell('A2').fill=mkFill('FF1A6B2E'); ws.getCell('A2').border=thin;
        ws.mergeCells('D2:G2'); const mc=ws.getCell('D2'); mc.value='Meal Charges'; mc.font=wFont; mc.fill=mkFill('FF1A6B2E'); mc.alignment={horizontal:'center'}; mc.border=thin;
        ws.mergeCells('H2:K2'); const gc=ws.getCell('H2'); gc.value='Guest Meal Charges'; gc.font=wFont; gc.fill=mkFill('FF1A3A8A'); gc.alignment={horizontal:'center'}; gc.border=thin;
        const hdr = ws.addRow(['Sl.','Date','Days','Breakfast','Lunch','Evng Snacks','Night Snacks','G.Breakfast','G.Lunch','G.Evng Snacks','G.Night Snacks']);
        hdr.eachCell((cell: any, ci: number) => { cell.font=wFont; cell.fill=mkFill(ci<=7?'FF1A6B2E':'FF1A3A8A'); cell.border=thin; cell.alignment={horizontal:'center'}; });
        ws.columns=[5,14,8,11,11,13,13,14,12,15,15].map((w: number)=>({width:w}));
        rows.forEach((r, i) => {
          const dr = ws.addRow([i+1, safeFormat(r.entryDate), r.weekDay, r.breakfast||'', r.lunch||'', r.eveningSnacks||'', r.nightSnacks||'', r.guestBreakfast||'', r.guestLunch||'', r.guestEveningSnacks||'', r.guestNightSnacks||'']);
          if (isSunday(r.entryDate)) dr.eachCell((c: any) => { c.fill=mkFill('FFFFA500'); });
          dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
        });
        const totRow = ws.addRow(['','Total','', sum(rows,'breakfast')||'', sum(rows,'lunch')||'', sum(rows,'eveningSnacks')||'', sum(rows,'nightSnacks')||'', sum(rows,'guestBreakfast')||'', sum(rows,'guestLunch')||'', sum(rows,'guestEveningSnacks')||'', sum(rows,'guestNightSnacks')||'']);
        totRow.eachCell((c: any) => { c.font={bold:true}; c.fill=mkFill('FFE8F0FE'); c.border=thin; c.alignment={horizontal:'center'}; });
      };

      makeMealSheet(wb.addWorksheet('KPF'), 'KPF', kpfRows);
      makeMealSheet(wb.addWorksheet('TEC'), 'TEC', tecRows);

      const wsExec = wb.addWorksheet('KPF Exec Snacks');
      wsExec.mergeCells('A1:G1');
      const et = wsExec.getCell('A1');
      et.value = `HUL KPF Exec Snacks — Number of Snacks Per Day For Executives & Managers — ${monthLabel}`;
      et.font={bold:true,size:12,color:{argb:'FFFFFFFF'}}; et.fill=mkFill('FFB45309'); et.alignment={horizontal:'center'}; et.border=thin;
      const eHdr = wsExec.addRow(['Sl.','Date','Days','Snacks','Biscuit','Chips','Cold Drink & Water']);
      eHdr.eachCell((c: any) => { c.font=wFont; c.fill=mkFill('FFB45309'); c.border=thin; c.alignment={horizontal:'center'}; });
      wsExec.columns=[5,14,8,10,10,10,16].map((w: number)=>({width:w}));
      execRows.forEach((r, i) => {
        const dr = wsExec.addRow([i+1, safeFormat(r.entryDate), r.weekDay, r.snacks||'', r.biscuit||'', r.chips||'', r.coldDrinkWater||'']);
        if (isSunday(r.entryDate)) dr.eachCell((c: any) => { c.fill=mkFill('FFFFA500'); });
        dr.eachCell((c: any) => { c.border=thin; c.alignment={horizontal:'center'}; });
      });
      const etot = wsExec.addRow(['','Total','', exT.snacks||'', exT.biscuit||'', exT.chips||'', exT.coldDrinkWater||'']);
      etot.eachCell((c: any) => { c.font={bold:true}; c.fill=mkFill('FFE8F0FE'); c.border=thin; c.alignment={horizontal:'center'}; });

      const wsSumm = wb.addWorksheet('Summary');
      wsSumm.mergeCells('A1:O1');
      const st = wsSumm.getCell('A1');
      st.value = `HUL Combined Summary Report — ${monthLabel}`;
      st.font={bold:true,size:13,color:{argb:'FFFFFFFF'}}; st.fill=mkFill('FF1A6B2E'); st.alignment={horizontal:'center'}; st.border=thin;
      const sHdr = wsSumm.addRow(['Section','Breakfast','Lunch','Evng Snacks','Night Snacks','G.Breakfast','G.Lunch','G.Evng Snacks','G.Night Snacks','Snacks','Biscuit','Chips','Cold Drink & Water','HUL Special Orders (₹)','TEC Special Orders (₹)','KPF Sugar Supply (₹)']);
      sHdr.eachCell((c: any, ci: number) => { c.font=wFont; c.fill=mkFill(ci<=5?'FF1A6B2E':ci<=9?'FF1A3A8A':ci>=14?'FF7C3AED':'FFB45309'); c.border=thin; c.alignment={horizontal:'center'}; });
      const sRows = [
        ['KPF',kpfT.breakfast||'',kpfT.lunch||'',kpfT.eveningSnacks||'',kpfT.nightSnacks||'',kpfT.guestBreakfast||'',kpfT.guestLunch||'',kpfT.guestEveningSnacks||'',kpfT.guestNightSnacks||'','—','—','—','—','—','—','—'],
        ['TEC',tecT.breakfast||'',tecT.lunch||'',tecT.eveningSnacks||'',tecT.nightSnacks||'',tecT.guestBreakfast||'',tecT.guestLunch||'',tecT.guestEveningSnacks||'',tecT.guestNightSnacks||'','—','—','—','—','—','—','—'],
        ['KPF Exec Snacks','—','—','—','—','—','—','—','—',exT.snacks||'',exT.biscuit||'',exT.chips||'',exT.coldDrinkWater||'','—','—','—'],
        ['HUL Special Orders (₹)','','','','','','','','','','','','',specialTotal||'','—','—'],
        ['TEC Special Orders (₹)','','','','','','','','','','','','','—',tecSpecialTotal||'','—'],
        ['KPF Sugar Supply (₹)','','','','','','','','','','','','','—','—',kpfSugarTotal||''],
      ];
      const sFills = ['FFD1FAE5','FFDBEAFE','FFFEF9C3','FFF3E8FF','FFF3E8FF','FFE0F2FE'];
      sRows.forEach((r, i) => {
        const row = wsSumm.addRow(r);
        row.eachCell((c: any) => { c.fill=mkFill(sFills[i]); c.border=thin; c.alignment={horizontal:'center'}; });
        wsSumm.getCell(row.number,1).font={bold:true};
      });
      wsSumm.columns=[18,12,12,13,13,14,12,15,15,12,12,10,16,20,20].map((w: number)=>({width:w}));

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`HUL_Summary_${MONTHS[month-1]}_${year}.xlsx`; a.click();
    } catch (err: any) { toast({ title:'Export Failed', description:err.message, variant:'destructive' }); }
  };

  return (
    <div>
      {/* View Toggle + Actions */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex rounded-md overflow-hidden border border-gray-300 text-sm">
          <button
            onClick={() => setViewMode('monthly')}
            className={`px-3 py-1.5 font-medium transition-colors ${viewMode === 'monthly' ? 'bg-green-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
            data-testid="btn-summary-monthly">
            Monthly
          </button>
          <button
            onClick={() => setViewMode('yearly')}
            className={`px-3 py-1.5 font-medium transition-colors border-l border-gray-300 ${viewMode === 'yearly' ? 'bg-green-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
            data-testid="btn-summary-yearly">
            Yearly
          </button>
        </div>
        {viewMode === 'yearly' && (
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-gray-500">Year:</span>
            <select
              value={summaryYear}
              onChange={e => setSummaryYear(Number(e.target.value))}
              className="border border-gray-300 rounded px-2 py-1 text-sm"
              data-testid="select-summary-year">
              {Array.from({ length: 6 }, (_, i) => year - 2 + i).map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
        )}
        {viewMode === 'monthly' && <span className="text-sm font-semibold text-gray-600">HUL Monthly Summary — {monthLabel}</span>}
        {viewMode === 'yearly' && <span className="text-sm font-semibold text-gray-600">HUL Yearly Summary — {yearLabel}</span>}
        <div className="flex flex-wrap gap-2 ml-auto">
          <Button size="sm" variant="outline" onClick={() => choosePrint(handlePrint)} className="h-9" data-testid="btn-hul-summary-print">
            <Printer className="w-3.5 h-3.5 mr-1"/>Print
          </Button>
          <Button size="sm" variant="outline" onClick={handleExportExcel} className="h-9 text-green-700 border-green-300 hover:bg-green-50" data-testid="btn-hul-summary-export">
            <FileDown className="w-3.5 h-3.5 mr-1"/>Export Excel
          </Button>
        </div>
      </div>

      {/* Month filter — yearly mode only */}
      {viewMode === 'yearly' && (
        <div className="flex flex-wrap gap-1.5 p-3 rounded-lg bg-muted/40 border mb-4">
          <span className="text-xs font-semibold text-muted-foreground self-center mr-1">Filter Months:</span>
          <button onClick={()=>setSelectedMonths(allMonthsSelected?new Set():new Set(Array.from({length:12},(_,i)=>i+1)))}
            className={`px-2 py-0.5 rounded text-xs font-medium border ${allMonthsSelected?'bg-green-700 text-white border-green-700':'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
            data-testid="btn-hul-month-all">All</button>
          {MONTHS.map((mn,i)=>(
            <button key={i} onClick={()=>toggleMonth(i+1)}
              className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${selectedMonths.has(i+1)?'bg-green-700 text-white border-green-700':'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
              data-testid={`btn-hul-month-${i+1}`}>{mn.slice(0,3)}</button>
          ))}
        </div>
      )}

      {isLoading && <div className="flex items-center justify-center py-12 text-muted-foreground"><RefreshCw className="w-5 h-5 animate-spin mr-2"/>Loading...</div>}

      {/* ===================== YEARLY VIEW ===================== */}
      {!isLoading && viewMode === 'yearly' && (() => {
        const mealFields: (keyof YearlyMealRow)[] = ['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'];
        const mealHeaders = ['Breakfast','Lunch','Evng Snacks','Night Snacks','G.Breakfast','G.Lunch','G.Evng Snacks','G.Night Snacks'];
        const execFields: (keyof YearlyExecRow)[] = ['snacks','biscuit','chips','coldDrinkWater','shiftOfficerBreakfast'];
        const execHeaders = ['Snacks','Biscuit','Chips','Cold Drink & Water','Shift Officer Breakfast'];

        const YearlyTable = ({ data, fields, headers, locName, hStyle, guestStart }: {
          data: any[]; fields: string[]; headers: string[]; locName: string;
          hStyle: React.CSSProperties; guestStart?: number;
        }) => {
          const filteredData = data.filter(r => selectedMonths.has(r.month));
          const totals = fields.reduce((acc, f) => ({ ...acc, [f]: filteredData.reduce((s, r) => s + (r[f] || 0), 0) }), {} as Record<string,number>);
          const visibleMonths = Array.from({length:12},(_,i)=>i+1).filter(m => selectedMonths.has(m));
          return (
            <div className="mb-5">
              <div className="text-center font-bold text-sm py-1.5" style={{ background: hStyle.background as string, color:'#fff' }}>
                {locName} — {yearLabel}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse" style={{ fontSize:11 }}>
                  <thead>
                    <tr>
                      <th style={{ ...hStyle, width:90, textAlign:'left', paddingLeft:8 }}>Month</th>
                      {headers.map((h, i) => <th key={i} style={guestStart !== undefined && i >= guestStart ? thB : hStyle}>{h}</th>)}
                      <th style={{ ...hStyle, background:'#374151' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleMonths.map((m, idx) => {
                      const mi = m - 1; const mName = MONTHS[mi];
                      const row = data.find(r => r.month === m);
                      const vals = fields.map(f => row ? (row[f] || 0) : 0);
                      const rowTotal = vals.reduce((s, v) => s + v, 0);
                      if (!row && rowTotal === 0) return (
                        <tr key={m} style={{ background: idx % 2 === 0 ? '#f9fafb' : '#ffffff' }}>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                          {fields.map((_, fi) => <td key={fi} style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10, color:'#ccc' }}>—</td>)}
                          <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10, color:'#ccc' }}>—</td>
                        </tr>
                      );
                      return (
                        <tr key={m} style={{ background: idx % 2 === 0 ? '#f9fafb' : '#ffffff' }}>
                          <td style={{ border:'1px solid #ddd', padding:'2px 6px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                          {vals.map((v, fi) => <td key={fi} style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10 }}>{v || ''}</td>)}
                          <td style={{ border:'1px solid #ddd', padding:'2px 5px', textAlign:'center', fontSize:10, fontWeight:'bold', background:'#f0fdf4' }}>{rowTotal || ''}</td>
                        </tr>
                      );
                    })}
                    <tr>
                      <td style={tdTot}>Grand Total</td>
                      {fields.map((f, fi) => <td key={fi} style={tdTot}>{totals[f] || ''}</td>)}
                      <td style={{ ...tdTot, background:'#bbf7d0' }}>{Object.values(totals).reduce((s, v) => s + v, 0) || ''}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          );
        };

        const filtKpf = yrKpf.filter(r => selectedMonths.has(r.month));
        const filtTec = yrTec.filter(r => selectedMonths.has(r.month));
        const filtExec = yrExec.filter(r => selectedMonths.has(r.month));
        const yrKpfT = mealFields.reduce((a, f) => ({ ...a, [f]: filtKpf.reduce((s, r) => s + (r[f] || 0), 0) }), {} as Record<string,number>);
        const yrTecT = mealFields.reduce((a, f) => ({ ...a, [f]: filtTec.reduce((s, r) => s + (r[f] || 0), 0) }), {} as Record<string,number>);
        const yrExT = execFields.reduce((a, f) => ({ ...a, [f]: filtExec.reduce((s, r) => s + (r[f] || 0), 0) }), {} as Record<string,number>);
        const visibleMonthsList = Array.from({length:12},(_,i)=>i+1).filter(m => selectedMonths.has(m));
        const monthlyAmountRows = visibleMonthsList.map(m => {
          const kpf = yrKpf.find(r => Number(r.month) === m);
          const tec = yrTec.find(r => Number(r.month) === m);
          const exec = yrExec.find(r => Number(r.month) === m);
          const rates = rateForMonth(m);
          const mealAmount = (r?: YearlyMealRow) =>
            Number(r?.breakfast || 0) * rates.breakfast + Number(r?.lunch || 0) * rates.lunch +
            Number(r?.eveningSnacks || 0) * rates.eveningSnacks + Number(r?.nightSnacks || 0) * rates.nightSnacks +
            Number(r?.guestBreakfast || 0) * rates.guestBreakfast + Number(r?.guestLunch || 0) * rates.guestLunch +
            Number(r?.guestEveningSnacks || 0) * rates.guestEveningSnacks + Number(r?.guestNightSnacks || 0) * rates.guestNightSnacks;
          const kpfAmount = mealAmount(kpf);
          const tecAmount = mealAmount(tec);
          const execAmount = Number(exec?.snacks || 0) * rates.snacks + Number(exec?.biscuit || 0) * rates.biscuit +
            Number(exec?.chips || 0) * rates.chips + Number(exec?.coldDrinkWater || 0) * rates.coldDrinkWater;
          const shiftOfficerAmount = Number(exec?.shiftOfficerBreakfast || 0) * rates.shiftOfficerBreakfast;
          const hulSpecialAmount = yrSpecialOrders
            .filter(r => Number(r.month) === m)
            .reduce((s, r) => s + Number(r.total || 0), 0);
          const tecSpecialAmount = yrTecSpecialOrders
            .filter(r => Number(r.month) === m)
            .reduce((s, r) => s + Number(r.total || 0), 0);
          const kpfSugarAmount = yrKpfSugar
            .filter(r => Number(r.month) === m)
            .reduce((s, r) => s + Number(r.total || 0), 0);
          const snackSupply = yrSnackSupply.find(r => Number(r.month) === m);
          const snackSupplyAmount = Number(snackSupply?.chips || 0) * rates.snackSupplyChips +
            Number(snackSupply?.biscuit || 0) * rates.snackSupplyBiscuit +
            Number(snackSupply?.sugar || 0) * Number(snackSupply?.sugarRate || 0);
          return {
            month: m,
            kpfAmount,
            tecAmount,
            execAmount,
            shiftOfficerAmount,
            hulSpecialAmount,
            tecSpecialAmount,
            snackSupplyAmount,
            kpfSugarAmount,
            grandTotal: kpfAmount + tecAmount + execAmount + shiftOfficerAmount + hulSpecialAmount + tecSpecialAmount + snackSupplyAmount + kpfSugarAmount,
          };
        });
        const monthlyAmountTotals = monthlyAmountRows.reduce((totals, row) => ({
          kpfAmount: totals.kpfAmount + row.kpfAmount,
          tecAmount: totals.tecAmount + row.tecAmount,
          execAmount: totals.execAmount + row.execAmount,
          shiftOfficerAmount: totals.shiftOfficerAmount + row.shiftOfficerAmount,
          hulSpecialAmount: totals.hulSpecialAmount + row.hulSpecialAmount,
          tecSpecialAmount: totals.tecSpecialAmount + row.tecSpecialAmount,
          snackSupplyAmount: totals.snackSupplyAmount + row.snackSupplyAmount,
          kpfSugarAmount: totals.kpfSugarAmount + row.kpfSugarAmount,
          grandTotal: totals.grandTotal + row.grandTotal,
        }), { kpfAmount:0, tecAmount:0, execAmount:0, shiftOfficerAmount:0, hulSpecialAmount:0, tecSpecialAmount:0, snackSupplyAmount:0, kpfSugarAmount:0, grandTotal:0 });
        const selectedSpecialOrderTotal = yrSpecialOrders
          .filter(r => selectedMonths.has(Number(r.month)))
          .reduce((s, r) => s + Number(r.total || 0), 0);

        return (
          <>
            <YearlyTable data={yrKpf} fields={mealFields as string[]} headers={mealHeaders} locName="KPF — Meal Charges & Guest Meal Charges" hStyle={thG} guestStart={4} />
            <YearlyTable data={yrTec} fields={mealFields as string[]} headers={mealHeaders} locName="TEC — Meal Charges & Guest Meal Charges" hStyle={thB} />
            <YearlyTable data={yrExec} fields={execFields as string[]} headers={execHeaders} locName="KPF Exec Snacks — Snacks Per Day For Executives & Managers" hStyle={thBr} />

            {/* Yearly Combined Totals */}
            <div className="border rounded-lg overflow-hidden mb-4">
              <div className="bg-gray-800 text-white px-3 py-2 text-sm font-bold text-center">Combined Yearly Totals — {yearLabel}</div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse" style={{ fontSize:11 }}>
                  <thead>
                    <tr>
                      <th style={{ ...thG, textAlign:'left', paddingLeft:8, minWidth:110 }}>Section</th>
                      {['Breakfast','Lunch','Evng Snacks','Night Snacks'].map(h=><th key={h} style={thG}>{h}</th>)}
                      {['G.Breakfast','G.Lunch','G.Evng','G.Night'].map(h=><th key={h} style={thB}>{h}</th>)}
                      {['Snacks','Biscuit','Chips','Cold Drink'].map(h=><th key={h} style={thBr}>{h}</th>)}
                      <th style={{ ...thG, background:'#374151' }}>Grand Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ background:'#d1fae5' }}>
                      <td style={{ ...tdTot, textAlign:'left', paddingLeft:8 }}>KPF</td>
                      {mealFields.map(f=><td key={f as string} style={tdTot}>{yrKpfT[f as string]||'—'}</td>)}
                      {execFields.map(f=><td key={f as string} style={tdTot}>—</td>)}
                      <td style={{ ...tdTot, fontWeight:'bold' }}>{Object.values(yrKpfT).reduce((s,v)=>s+v,0)||'—'}</td>
                    </tr>
                    <tr style={{ background:'#dbeafe' }}>
                      <td style={{ ...tdTot, textAlign:'left', paddingLeft:8 }}>TEC</td>
                      {mealFields.map(f=><td key={f as string} style={tdTot}>{yrTecT[f as string]||'—'}</td>)}
                      {execFields.map(f=><td key={f as string} style={tdTot}>—</td>)}
                      <td style={{ ...tdTot, fontWeight:'bold' }}>{Object.values(yrTecT).reduce((s,v)=>s+v,0)||'—'}</td>
                    </tr>
                    <tr style={{ background:'#fef9c3' }}>
                      <td style={{ ...tdTot, textAlign:'left', paddingLeft:8 }}>KPF Exec Snacks</td>
                      {mealFields.map(f=><td key={f as string} style={tdTot}>—</td>)}
                      {execFields.map(f=><td key={f as string} style={tdTot}>{yrExT[f as string]||'—'}</td>)}
                      <td style={{ ...tdTot, fontWeight:'bold' }}>{Object.values(yrExT).reduce((s,v)=>s+v,0)||'—'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="border rounded-lg overflow-hidden mb-4">
              <div className="bg-gray-800 text-white px-3 py-2 text-sm font-bold text-center">
                Monthly Amount Summary — {yearLabel}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse" style={{ fontSize:10, minWidth:900 }}>
                  <thead>
                    <tr>
                      <th style={{ ...thG, minWidth:90 }}>Month</th>
                      <th style={thG}>KPF (₹)</th>
                      <th style={thB}>TEC (₹)</th>
                      <th style={thBr}>KPF Exec Snacks (₹)</th>
                      <th style={thBr}>Shift Officer Bfast (₹)</th>
                      <th style={thPurple}>HUL Special Order (₹)</th>
                      <th style={thB}>TEC Special Order (₹)</th>
                      <th style={{ ...thPurple, background:'#0f766e' }}>TEC Snacks/Sugar Supply (₹)</th>
                      <th style={{ ...thPurple, background:'#0369a1' }}>KPF Sugar Supply (₹)</th>
                      <th style={{ ...thG, background:'#374151' }}>Monthly Total (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyAmountRows.map((row, i) => (
                      <tr key={row.month} style={{ background:i%2===0?'#f9fafb':'#fff' }}>
                        <td style={tdL}>{MONTHS[row.month-1]}</td>
                        <td style={tdR}>{fmtINR(row.kpfAmount)}</td>
                        <td style={tdR}>{fmtINR(row.tecAmount)}</td>
                        <td style={tdR}>{fmtINR(row.execAmount)}</td>
                        <td style={tdR}>{fmtINR(row.shiftOfficerAmount)}</td>
                        <td style={tdR}>{fmtINR(row.hulSpecialAmount)}</td>
                        <td style={tdR}>{fmtINR(row.tecSpecialAmount)}</td>
                        <td style={tdR}>{fmtINR(row.snackSupplyAmount)}</td>
                        <td style={tdR}>{fmtINR(row.kpfSugarAmount)}</td>
                        <td style={{ ...tdR, fontWeight:'bold', background:'#f0fdf4' }}>{fmtINR(row.grandTotal)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td style={tdTot}>{selectedMonths.size === 12 ? 'Year Total' : 'Selected Months Total'}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.kpfAmount)}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.tecAmount)}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.execAmount)}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.shiftOfficerAmount)}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.hulSpecialAmount)}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.tecSpecialAmount)}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.snackSupplyAmount)}</td>
                      <td style={tdTot}>{fmtINR(monthlyAmountTotals.kpfSugarAmount)}</td>
                      <td style={{ ...tdTot, background:'#bbf7d0' }}>{fmtINR(monthlyAmountTotals.grandTotal)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="border rounded-lg overflow-hidden mb-4 bg-purple-50">
              <div className="px-3 py-2 text-sm font-bold text-white text-center" style={{ background:'#7c3aed' }}>
                HUL Special Order Amount — {yearLabel}
              </div>
              <div className="flex items-center justify-between px-4 py-3 text-sm">
                <span>Selected months total (not mixed with meal counts)</span>
                <strong>{fmtINR(selectedSpecialOrderTotal)}</strong>
              </div>
            </div>

            {/* ===== YEARLY RATE WISE SUMMARY ===== */}
            {[
              { label:'KPF', data: yrKpf, hStyle: thG },
              { label:'TEC', data: yrTec, hStyle: thB },
            ].map(({ label, data, hStyle }) => {
              const thH = (extra?: object): React.CSSProperties => ({ ...hStyle, ...extra, fontSize:10, padding:'3px 5px' });
              const filtData = data.filter((r: any) => selectedMonths.has(r.month));
              const grandTotRow = (() => {
                const bf = filtData.reduce((s:number,r:any)=>s+(r.breakfast||0),0);
                const ln = filtData.reduce((s:number,r:any)=>s+(r.lunch||0),0);
                const es = filtData.reduce((s:number,r:any)=>s+(r.eveningSnacks||0),0);
                const ns = filtData.reduce((s:number,r:any)=>s+(r.nightSnacks||0),0);
                const gbf = filtData.reduce((s:number,r:any)=>s+(r.guestBreakfast||0),0);
                const gln = filtData.reduce((s:number,r:any)=>s+(r.guestLunch||0),0);
                const ges = filtData.reduce((s:number,r:any)=>s+(r.guestEveningSnacks||0),0);
                const gns = filtData.reduce((s:number,r:any)=>s+(r.guestNightSnacks||0),0);
                const amount = (field: string) => filtData.reduce((total: number, row: any) =>
                  total + Number(row[field] || 0) * rateForMonth(row.month)[field], 0);
                const mealSub = amount('breakfast')+amount('lunch')+amount('eveningSnacks')+amount('nightSnacks');
                const guestSub = amount('guestBreakfast')+amount('guestLunch')+amount('guestEveningSnacks')+amount('guestNightSnacks');
                return {
                  bf,ln,es,ns,gbf,gln,ges,gns,mealSub,guestSub,
                  bfAmt:amount('breakfast'), lnAmt:amount('lunch'), esAmt:amount('eveningSnacks'), nsAmt:amount('nightSnacks'),
                  gbfAmt:amount('guestBreakfast'), glnAmt:amount('guestLunch'), gesAmt:amount('guestEveningSnacks'), gnsAmt:amount('guestNightSnacks'),
                };
              })();
              return (
                <div key={label} className="border rounded-lg overflow-hidden mb-4">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#6b21a8' }}>
                    {label} — Rate Wise Yearly Summary — {yearLabel}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse" style={{ fontSize:10 }}>
                      <thead>
                        <tr>
                          <th style={{ ...hStyle, textAlign:'left', paddingLeft:6, width:80, fontSize:10, padding:'3px 5px' }}>Month</th>
                          <th colSpan={2} style={thH()}>Breakfast (rate by month)</th>
                          <th colSpan={2} style={thH()}>Lunch (rate by month)</th>
                          <th colSpan={2} style={thH()}>Eve.Snk (rate by month)</th>
                          <th colSpan={2} style={thH()}>Night.Snk (rate by month)</th>
                          <th style={thH({ background:'#14532d' })}>Meal Sub</th>
                          <th colSpan={2} style={{ ...thB, fontSize:10, padding:'3px 5px' }}>G.Brkfst (rate by month)</th>
                          <th colSpan={2} style={{ ...thB, fontSize:10, padding:'3px 5px' }}>G.Lunch (rate by month)</th>
                          <th colSpan={2} style={{ ...thB, fontSize:10, padding:'3px 5px' }}>G.Eve (rate by month)</th>
                          <th colSpan={2} style={{ ...thB, fontSize:10, padding:'3px 5px' }}>G.Night (rate by month)</th>
                          <th style={{ ...thB, background:'#1e3a8a', fontSize:10, padding:'3px 5px' }}>Guest Sub</th>
                          <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', padding:'3px 5px', textAlign:'center', fontWeight:'bold', fontSize:10 }}>Grand Total</th>
                        </tr>
                        <tr>
                          <th style={{ ...hStyle, textAlign:'left', paddingLeft:6, fontSize:9, padding:'2px 4px' }}></th>
                          {['Qty','Amt','Qty','Amt','Qty','Amt','Qty','Amt'].map((h,i)=><th key={i} style={thH({ fontSize:9, padding:'2px 4px' })}>{h}</th>)}
                          <th style={thH({ background:'#14532d', fontSize:9, padding:'2px 4px' })}></th>
                          {['Qty','Amt','Qty','Amt','Qty','Amt','Qty','Amt'].map((h,i)=><th key={i} style={{ ...thB, fontSize:9, padding:'2px 4px' }}>{h}</th>)}
                          <th style={{ ...thB, background:'#1e3a8a', fontSize:9, padding:'2px 4px' }}></th>
                          <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', padding:'2px 4px', fontSize:9 }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleMonthsList.map((m, idx) => {
                          const mi = m - 1; const mName = MONTHS[mi];
                          const row = data.find((r:any) => r.month === m);
                          const bf = row?.breakfast||0, ln = row?.lunch||0, es = row?.eveningSnacks||0, ns = row?.nightSnacks||0;
                          const gbf = row?.guestBreakfast||0, gln = row?.guestLunch||0, ges = row?.guestEveningSnacks||0, gns = row?.guestNightSnacks||0;
                          const rates = rateForMonth(m);
                          const mealSub = bf*rates.breakfast+ln*rates.lunch+es*rates.eveningSnacks+ns*rates.nightSnacks;
                          const guestSub = gbf*rates.guestBreakfast+gln*rates.guestLunch+ges*rates.guestEveningSnacks+gns*rates.guestNightSnacks;
                          const bg = idx%2===0 ? '#f9fafb' : '#fff';
                          const fmt = (n: number) => n ? n.toLocaleString('en-IN') : '';
                          if (!row) return (
                            <tr key={m} style={{ background: bg }}>
                              <td style={{ border:'1px solid #ddd', padding:'2px 5px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                              {Array.from({length:19},(_,i)=><td key={i} style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10, color:'#ccc' }}>—</td>)}
                            </tr>
                          );
                          return (
                            <tr key={m} style={{ background: bg }}>
                              <td style={{ border:'1px solid #ddd', padding:'2px 5px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                              <td style={tdC}>{bf||''}</td><td style={tdR}>{fmt(bf*rates.breakfast)}</td>
                              <td style={tdC}>{ln||''}</td><td style={tdR}>{fmt(ln*rates.lunch)}</td>
                              <td style={tdC}>{es||''}</td><td style={tdR}>{fmt(es*rates.eveningSnacks)}</td>
                              <td style={tdC}>{ns||''}</td><td style={tdR}>{fmt(ns*rates.nightSnacks)}</td>
                              <td style={{ ...tdR, background:'#f0fdf4', fontWeight:'bold' }}>{fmt(mealSub)}</td>
                              <td style={tdC}>{gbf||''}</td><td style={tdR}>{fmt(gbf*rates.guestBreakfast)}</td>
                              <td style={tdC}>{gln||''}</td><td style={tdR}>{fmt(gln*rates.guestLunch)}</td>
                              <td style={tdC}>{ges||''}</td><td style={tdR}>{fmt(ges*rates.guestEveningSnacks)}</td>
                              <td style={tdC}>{gns||''}</td><td style={tdR}>{fmt(gns*rates.guestNightSnacks)}</td>
                              <td style={{ ...tdR, background:'#eff6ff', fontWeight:'bold' }}>{fmt(guestSub)}</td>
                              <td style={{ ...tdR, background:'#f0fdf4', fontWeight:'bold' }}>{fmt(mealSub+guestSub)}</td>
                            </tr>
                          );
                        })}
                        <tr>
                          <td style={tdTot}>Grand Total</td>
                          <td style={tdTot}>{grandTotRow.bf||'—'}</td><td style={tdTot}>{grandTotRow.bfAmt ? `₹${grandTotRow.bfAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{grandTotRow.ln||'—'}</td><td style={tdTot}>{grandTotRow.lnAmt ? `₹${grandTotRow.lnAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{grandTotRow.es||'—'}</td><td style={tdTot}>{grandTotRow.esAmt ? `₹${grandTotRow.esAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{grandTotRow.ns||'—'}</td><td style={tdTot}>{grandTotRow.nsAmt ? `₹${grandTotRow.nsAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={{ ...tdTot, background:'#bbf7d0' }}>{grandTotRow.mealSub ? `₹${grandTotRow.mealSub.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{grandTotRow.gbf||'—'}</td><td style={tdTot}>{grandTotRow.gbfAmt ? `₹${grandTotRow.gbfAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{grandTotRow.gln||'—'}</td><td style={tdTot}>{grandTotRow.glnAmt ? `₹${grandTotRow.glnAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{grandTotRow.ges||'—'}</td><td style={tdTot}>{grandTotRow.gesAmt ? `₹${grandTotRow.gesAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{grandTotRow.gns||'—'}</td><td style={tdTot}>{grandTotRow.gnsAmt ? `₹${grandTotRow.gnsAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={{ ...tdTot, background:'#bfdbfe' }}>{grandTotRow.guestSub ? `₹${grandTotRow.guestSub.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={{ ...tdTot, background:'#bbf7d0' }}>{(grandTotRow.mealSub+grandTotRow.guestSub) ? `₹${(grandTotRow.mealSub+grandTotRow.guestSub).toLocaleString('en-IN')}` : '—'}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}

            {/* KPF Exec Snacks Yearly Rate Summary */}
            <div className="border rounded-lg overflow-hidden mb-4">
              <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#b45309' }}>
                KPF Exec Snacks — Rate Wise Yearly Summary — {yearLabel}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse" style={{ fontSize:10 }}>
                  <thead>
                    <tr>
                      <th style={{ ...thBr, textAlign:'left', paddingLeft:6, width:80, fontSize:10, padding:'3px 5px' }}>Month</th>
                      <th colSpan={2} style={{ ...thBr, fontSize:10, padding:'3px 5px' }}>Snacks (rate by month)</th>
                      <th colSpan={2} style={{ ...thBr, fontSize:10, padding:'3px 5px' }}>Biscuit (rate by month)</th>
                      <th colSpan={2} style={{ ...thBr, fontSize:10, padding:'3px 5px' }}>Chips (rate by month)</th>
                      <th colSpan={2} style={{ ...thBr, fontSize:10, padding:'3px 5px' }}>Cold Drink & Water (rate by month)</th>
                      <th colSpan={2} style={{ ...thBr, fontSize:10, padding:'3px 5px', background:'#92400e', color:'#fff' }}>Shift Officer Bfast (rate by month)</th>
                      <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', padding:'3px 5px', textAlign:'center', fontWeight:'bold', fontSize:10 }}>Grand Total</th>
                    </tr>
                    <tr>
                      <th style={{ ...thBr, fontSize:9, padding:'2px 4px' }}></th>
                      {['Qty','Amt','Qty','Amt','Qty','Amt','Qty','Amt','Qty','Amt'].map((h,i)=><th key={i} style={{ ...thBr, fontSize:9, padding:'2px 4px' }}>{h}</th>)}
                      <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', fontSize:9, padding:'2px 4px' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleMonthsList.map((m, idx) => {
                      const mName = MONTHS[m-1];
                      const row = yrExec.find(r => r.month === m);
                      const sn = row?.snacks||0, bi = row?.biscuit||0, ch = row?.chips||0, cw = row?.coldDrinkWater||0, sob = row?.shiftOfficerBreakfast||0;
                      const rates = rateForMonth(m);
                      const grand = sn*rates.snacks+bi*rates.biscuit+ch*rates.chips+cw*rates.coldDrinkWater+sob*rates.shiftOfficerBreakfast;
                      const bg = idx%2===0 ? '#f9fafb' : '#fff';
                      const fmt = (n: number) => n ? n.toLocaleString('en-IN') : '';
                      if (!row) return (
                        <tr key={m} style={{ background: bg }}>
                          <td style={{ border:'1px solid #ddd', padding:'2px 5px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                          {Array.from({length:11},(_,i)=><td key={i} style={{ border:'1px solid #ddd', padding:'2px 4px', textAlign:'center', fontSize:10, color:'#ccc' }}>—</td>)}
                        </tr>
                      );
                      return (
                        <tr key={m} style={{ background: bg }}>
                          <td style={{ border:'1px solid #ddd', padding:'2px 5px', fontWeight:500, textAlign:'left', fontSize:10 }}>{mName}</td>
                          <td style={tdC}>{sn||''}</td><td style={tdR}>{fmt(sn*rates.snacks)}</td>
                          <td style={tdC}>{bi||''}</td><td style={tdR}>{fmt(bi*rates.biscuit)}</td>
                          <td style={tdC}>{ch||''}</td><td style={tdR}>{fmt(ch*rates.chips)}</td>
                          <td style={tdC}>{cw||''}</td><td style={tdR}>{fmt(cw*rates.coldDrinkWater)}</td>
                          <td style={tdC}>{sob||''}</td><td style={tdR}>{fmt(sob*rates.shiftOfficerBreakfast)}</td>
                          <td style={{ ...tdR, background:'#fff7ed', fontWeight:'bold' }}>{fmt(grand)}</td>
                        </tr>
                      );
                    })}
                    {(() => {
                      const totSn = filtExec.reduce((s,r)=>s+(r.snacks||0),0);
                      const totBi = filtExec.reduce((s,r)=>s+(r.biscuit||0),0);
                      const totCh = filtExec.reduce((s,r)=>s+(r.chips||0),0);
                      const totCw = filtExec.reduce((s,r)=>s+(r.coldDrinkWater||0),0);
                      const totSob = filtExec.reduce((s,r)=>s+(r.shiftOfficerBreakfast||0),0);
                      const amount = (field: keyof YearlyExecRow) => filtExec.reduce((total, row) =>
                        total + Number(row[field] || 0) * rateForMonth(row.month)[field], 0);
                      const snAmt=amount('snacks'), biAmt=amount('biscuit'), chAmt=amount('chips');
                      const cwAmt=amount('coldDrinkWater'), sobAmt=amount('shiftOfficerBreakfast');
                      const grand = snAmt+biAmt+chAmt+cwAmt+sobAmt;
                      return (
                        <tr>
                          <td style={tdTot}>Grand Total</td>
                          <td style={tdTot}>{totSn||'—'}</td><td style={tdTot}>{snAmt ? `₹${snAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{totBi||'—'}</td><td style={tdTot}>{biAmt ? `₹${biAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{totCh||'—'}</td><td style={tdTot}>{chAmt ? `₹${chAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{totCw||'—'}</td><td style={tdTot}>{cwAmt ? `₹${cwAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={tdTot}>{totSob||'—'}</td><td style={tdTot}>{sobAmt ? `₹${sobAmt.toLocaleString('en-IN')}` : '—'}</td>
                          <td style={{ ...tdTot, background:'#fed7aa' }}>{grand ? `₹${grand.toLocaleString('en-IN')}` : '—'}</td>
                        </tr>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Special Order Yearly Summary */}
            {(() => {
              const monthlySpecial = Array.from({length:12},(_,i)=>i+1).map(m => ({
                month: m,
                amount: yrSpecialOrders.filter(r=>Number(r.month)===m).reduce((s,r)=>s+Number(r.total||0),0),
              })).filter(r => selectedMonths.has(r.month));
              const yrSpecialGrand = monthlySpecial.reduce((s,r)=>s+r.amount,0);
              return (
                <div className="border rounded-lg overflow-hidden mb-4">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#7c3aed' }}>
                    Special Order — Rate Summary — {yearLabel}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse" style={{ fontSize:10 }}>
                      <thead>
                        <tr>
                          <th style={{ ...thPurple, textAlign:'center', width:40, fontSize:10 }}>Sl.</th>
                          <th style={{ ...thPurple, textAlign:'left', paddingLeft:8, fontSize:10 }}>Month</th>
                          <th style={{ ...thPurple, textAlign:'right', paddingRight:8, fontSize:10 }}>Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {monthlySpecial.length === 0 ? (
                          <tr>
                            <td colSpan={3} style={{ border:'1px solid #ddd', padding:'6px', textAlign:'center', color:'#888', fontSize:10 }}>
                              No special orders for {yearLabel}
                            </td>
                          </tr>
                        ) : monthlySpecial.map((r, i) => (
                          <tr key={r.month} style={{ background: i%2===0 ? '#f5f3ff' : '#fff' }}>
                            <td style={tdC}>{i+1}</td>
                            <td style={{ ...tdL }}>{MONTHS[r.month-1]}</td>
                            <td style={tdR}>{r.amount > 0 ? fmtINR(r.amount) : '—'}</td>
                          </tr>
                        ))}
                        <tr style={{ background:'#7c3aed' }}>
                          <td colSpan={2} style={{ border:'1px solid #4c1d95', padding:'3px 8px', fontWeight:'bold', textAlign:'right', fontSize:11, color:'#fff' }}>Grand Total</td>
                          <td style={{ border:'1px solid #4c1d95', padding:'3px 8px', textAlign:'right', fontWeight:'bold', fontSize:11, color:'#fff' }}>
                            {yrSpecialGrand > 0 ? fmtINR(yrSpecialGrand) : '—'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {/* TEC Special Order Yearly Summary */}
            {(() => {
              const monthlyTecSpecial = Array.from({length:12},(_,i)=>i+1).map(m => ({
                month: m,
                amount: yrTecSpecialOrders.filter(r=>Number(r.month)===m).reduce((s,r)=>s+Number(r.total||0),0),
              })).filter(r => selectedMonths.has(r.month));
              const total = monthlyTecSpecial.reduce((s,r)=>s+r.amount,0);
              return (
                <div className="border rounded-lg overflow-hidden mb-4">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#1d4ed8' }}>
                    TEC Special Order — Amount Summary — {yearLabel}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse" style={{ fontSize:10 }}>
                      <thead><tr>
                        <th style={{ ...thB, width:40, fontSize:10 }}>Sl.</th>
                        <th style={{ ...thB, textAlign:'left', paddingLeft:8, fontSize:10 }}>Month</th>
                        <th style={{ ...thB, textAlign:'right', paddingRight:8, fontSize:10 }}>Amount (₹)</th>
                      </tr></thead>
                      <tbody>
                        {monthlyTecSpecial.map((r, i) => <tr key={r.month} style={{ background:i%2===0?'#eff6ff':'#fff' }}>
                          <td style={tdC}>{i+1}</td><td style={tdL}>{MONTHS[r.month-1]}</td><td style={tdR}>{r.amount ? fmtINR(r.amount) : '—'}</td>
                        </tr>)}
                        {!monthlyTecSpecial.length && <tr><td colSpan={3} style={{ ...tdC, color:'#888' }}>No TEC special orders for {yearLabel}</td></tr>}
                        <tr style={{ background:'#1d4ed8' }}>
                          <td colSpan={2} style={{ border:'1px solid #1e3a8a', padding:'3px 8px', fontWeight:'bold', textAlign:'right', color:'#fff' }}>Grand Total</td>
                          <td style={{ border:'1px solid #1e3a8a', padding:'3px 8px', textAlign:'right', fontWeight:'bold', color:'#fff' }}>{fmtINR(total)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {/* KPF Sugar Supply Yearly Summary */}
            {(() => {
              const monthlyKpfSugar = Array.from({length:12},(_,i)=>i+1).map(m => ({
                month: m,
                amount: yrKpfSugar.filter(r=>Number(r.month)===m).reduce((s,r)=>s+Number(r.total||0),0),
              })).filter(r => selectedMonths.has(r.month));
              const total = monthlyKpfSugar.reduce((s,r)=>s+r.amount,0);
              return (
                <div className="border rounded-lg overflow-hidden mb-4">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#0369a1' }}>
                    KPF Sugar Supply — Amount Summary — {yearLabel}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse" style={{ fontSize:10 }}>
                      <thead><tr>
                        <th style={{ ...thB, background:'#0369a1', width:40, fontSize:10 }}>Sl.</th>
                        <th style={{ ...thB, background:'#0369a1', textAlign:'left', paddingLeft:8, fontSize:10 }}>Month</th>
                        <th style={{ ...thB, background:'#0369a1', textAlign:'right', paddingRight:8, fontSize:10 }}>Amount (₹)</th>
                      </tr></thead>
                      <tbody>
                        {monthlyKpfSugar.map((r, i) => <tr key={r.month} style={{ background:i%2===0?'#f0f9ff':'#fff' }}>
                          <td style={tdC}>{i+1}</td><td style={tdL}>{MONTHS[r.month-1]}</td><td style={tdR}>{r.amount ? fmtINR(r.amount) : '—'}</td>
                        </tr>)}
                        <tr style={{ background:'#0369a1' }}>
                          <td colSpan={2} style={{ border:'1px solid #075985', padding:'3px 8px', fontWeight:'bold', textAlign:'right', color:'#fff' }}>Grand Total</td>
                          <td style={{ border:'1px solid #075985', padding:'3px 8px', textAlign:'right', fontWeight:'bold', color:'#fff' }}>{fmtINR(total)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {/* TEC Special Order Snacks Supply — Yearly */}
            {(() => {
              const rowsY = yrSnackSupply.filter(r => selectedMonths.has(Number(r.month)));
              const calc = (r: any) => r.chips * 5 + r.biscuit * 5 + r.sugar * r.sugarRate;
              const gt = (f: 'chips'|'biscuit'|'sugar') => rowsY.reduce((s, r) => s + r[f], 0);
              const grand = rowsY.reduce((s, r) => s + calc(r), 0);
              const teal: React.CSSProperties = { ...thPurple, background:'#0f766e', fontSize:10 };
              const totSt: React.CSSProperties = { border:'1px solid #115e59', padding:'3px 6px', textAlign:'center', fontWeight:'bold', fontSize:11, color:'#fff', background:'#0f766e' };
              return (
                <div className="border rounded-lg overflow-hidden mb-4">
                  <div className="px-3 py-1.5 text-sm font-bold text-center text-white" style={{ background:'#0f766e' }}>
                    TEC Special Order — Snacks For Sugar Supply — {yearLabel}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse" style={{ fontSize:10 }}>
                      <thead>
                        <tr>
                          {['Month','Chips','Biscuit','Sugar','Sugar Rate (₹)','Amount (₹)'].map(h => <th key={h} style={teal}>{h}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {rowsY.length === 0 ? (
                          <tr><td colSpan={6} style={{ border:'1px solid #ddd', padding:'6px', textAlign:'center', color:'#888', fontSize:10 }}>No snacks supply data for {yearLabel}</td></tr>
                        ) : rowsY.map(r => (
                          <tr key={r.month}>
                            <td style={tdL}>{MONTHS[r.month-1]}</td>
                            <td style={tdC}>{r.chips || '—'}</td>
                            <td style={tdC}>{r.biscuit || '—'}</td>
                            <td style={tdC}>{r.sugar || '—'}</td>
                            <td style={tdC}>{r.sugarRate || '—'}</td>
                            <td style={tdR}>{fmtINR(calc(r))}</td>
                          </tr>
                        ))}
                        <tr>
                          <td style={{ ...totSt, textAlign:'left' }}>Total</td>
                          <td style={totSt}>{gt('chips')}</td>
                          <td style={totSt}>{gt('biscuit')}</td>
                          <td style={totSt}>{gt('sugar')}</td>
                          <td style={totSt}></td>
                          <td style={{ ...totSt, textAlign:'right' }}>{fmtINR(grand)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </>
        );
      })()}

      {/* ===================== MONTHLY VIEW ===================== */}
      {!isLoading && viewMode === 'monthly' && <>

      {/* KPF Table */}
      <MealTable rows={kpfRows} locName="KPF" hStyle={thG} />

      {/* TEC Table */}
      <MealTable rows={tecRows} locName="TEC" hStyle={thB} />

      {/* Exec Snacks Table */}
      <div className="mb-5">
        <div className="text-center font-bold text-sm py-1.5" style={{ background:'#b45309', color:'#fff' }}>
          KPF Exec Snacks — Number of Snacks Per Day For Executives &amp; Managers — {monthLabel}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse" style={{ fontSize:11, minWidth:620 }}>
            <thead>
              <tr>
                <th style={{ ...thBr, width:28 }}>Sl.</th>
                <th style={{ ...thBr, width:90 }}>Date</th>
                <th style={{ ...thBr, width:40 }}>Days</th>
                {['Snacks','Biscuit','Chips','Cold Drink & Water','Shift Officer Breakfast'].map(h => <th key={h} style={thBr}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {execRows.map((row, i) => {
                const sun = isSunday(row.entryDate);
                return (
                  <tr key={i} style={{ background: sun ? '#ffb380' : i%2===0 ? '#fff' : '#fffbeb' }}>
                    <td style={td(sun)}>{i+1}</td>
                    <td style={td(sun)}>{safeFormat(row.entryDate)}</td>
                    <td style={td(sun)}>{row.weekDay}</td>
                    {(['snacks','biscuit','chips','coldDrinkWater','shiftOfficerBreakfast'] as (keyof ExecSnackRow)[]).map(f => (
                      <td key={f as string} style={td(sun)}>{row[f] || ''}</td>
                    ))}
                  </tr>
                );
              })}
              <tr>
                <td colSpan={3} style={tdTot}>Total</td>
                {(['snacks','biscuit','chips','coldDrinkWater','shiftOfficerBreakfast'] as (keyof ExecSnackRow)[]).map(f => (
                  <td key={f as string} style={tdTot}>{execRows.reduce((s,r) => s+(Number(r[f])||0), 0) || ''}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Combined Totals */}
      <div className="border rounded-lg overflow-hidden mb-4">
        <div className="bg-gray-800 text-white px-3 py-2 text-sm font-bold text-center">
          Combined Monthly Totals — {monthLabel}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse" style={{ fontSize:11 }}>
            <thead>
              <tr>
                <th style={{ ...thG, textAlign:'left', paddingLeft:8, minWidth:110 }}>Section</th>
                {['Breakfast','Lunch','Evng Snacks','Night Snacks'].map(h=><th key={h} style={thG}>{h}</th>)}
                {['G.Breakfast','G.Lunch','G.Evng','G.Night'].map(h=><th key={h} style={thB}>{h}</th>)}
                {['Snacks','Biscuit','Chips','Cold Drink'].map(h=><th key={h} style={thBr}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr style={{ background:'#d1fae5' }}>
                <td style={{ ...tdTot, textAlign:'left', paddingLeft:8 }}>KPF</td>
                <td style={tdTot}>{kpfT.breakfast||'—'}</td><td style={tdTot}>{kpfT.lunch||'—'}</td>
                <td style={tdTot}>{kpfT.eveningSnacks||'—'}</td><td style={tdTot}>{kpfT.nightSnacks||'—'}</td>
                <td style={tdTot}>{kpfT.guestBreakfast||'—'}</td><td style={tdTot}>{kpfT.guestLunch||'—'}</td>
                <td style={tdTot}>{kpfT.guestEveningSnacks||'—'}</td><td style={tdTot}>{kpfT.guestNightSnacks||'—'}</td>
                <td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td>
              </tr>
              <tr style={{ background:'#dbeafe' }}>
                <td style={{ ...tdTot, textAlign:'left', paddingLeft:8 }}>TEC</td>
                <td style={tdTot}>{tecT.breakfast||'—'}</td><td style={tdTot}>{tecT.lunch||'—'}</td>
                <td style={tdTot}>{tecT.eveningSnacks||'—'}</td><td style={tdTot}>{tecT.nightSnacks||'—'}</td>
                <td style={tdTot}>{tecT.guestBreakfast||'—'}</td><td style={tdTot}>{tecT.guestLunch||'—'}</td>
                <td style={tdTot}>{tecT.guestEveningSnacks||'—'}</td><td style={tdTot}>{tecT.guestNightSnacks||'—'}</td>
                <td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td>
              </tr>
              <tr style={{ background:'#fef9c3' }}>
                <td style={{ ...tdTot, textAlign:'left', paddingLeft:8 }}>KPF Exec Snacks</td>
                <td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td>
                <td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td>
                <td style={tdTot}>{exT.snacks||'—'}</td><td style={tdTot}>{exT.biscuit||'—'}</td>
                <td style={tdTot}>{exT.chips||'—'}</td><td style={tdTot}>{exT.coldDrinkWater||'—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="border rounded-lg overflow-hidden mb-4 bg-purple-50">
        <div className="px-3 py-2 text-sm font-bold text-white text-center" style={{ background:'#7c3aed' }}>
          HUL Special Order Amount — {monthLabel}
        </div>
        <div className="flex items-center justify-between px-4 py-3 text-sm">
          <span>Special orders total (not mixed with meal counts)</span>
          <strong>{fmtINR(specialTotal)}</strong>
        </div>
      </div>
      <div className="border rounded-lg overflow-hidden mb-4 bg-blue-50">
        <div className="px-3 py-2 text-sm font-bold text-white text-center" style={{ background:'#1d4ed8' }}>
          TEC Special Order Amount — {monthLabel}
        </div>
        <div className="flex items-center justify-between px-4 py-3 text-sm">
          <span>TEC special orders total (not mixed with meal counts)</span>
          <strong>{fmtINR(tecSpecialTotal)}</strong>
        </div>
      </div>
      <div className="border rounded-lg overflow-hidden mb-4 bg-sky-50">
        <div className="px-3 py-2 text-sm font-bold text-white text-center" style={{ background:'#0369a1' }}>
          KPF Sugar Supply Amount — {monthLabel}
        </div>
        <div className="flex items-center justify-between px-4 py-3 text-sm">
          <span>KPF sugar supply total (not mixed with meal counts)</span>
          <strong>{fmtINR(kpfSugarTotal)}</strong>
        </div>
      </div>

      {/* ===== MONTHLY RATE WISE SUMMARY ===== */}
      <div className="border rounded-lg overflow-hidden mb-4">
        <div className="px-3 py-2 text-sm font-bold text-center text-white" style={{ background:'#6b21a8' }}>
          Rate Wise Summary — {monthLabel}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-0">
          {([{ label:'KPF', totals:kpfT, hStyle:thG }, { label:'TEC', totals:tecT, hStyle:thB }] as const).map(({ label, totals, hStyle }) => {
            const mealSub = MEAL_RATES.reduce((s, r) => s + (totals as any)[r.key] * r.rate, 0);
            const guestSub = GUEST_RATES.reduce((s, r) => s + (totals as any)[r.key] * r.rate, 0);
            return (
              <div key={label} className="border-r last:border-r-0">
                <div className="px-3 py-1 font-bold text-white text-xs" style={{ background: hStyle.background as string }}>
                  {label} — HUL Meal Charges Rate Summary
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse" style={{ fontSize:10 }}>
                    <thead>
                      <tr>
                        <th style={{ ...hStyle, textAlign:'left', paddingLeft:8, width:130, fontSize:10 }}>Meal Type</th>
                        <th style={{ ...hStyle, fontSize:10 }}>Qty</th>
                        <th style={{ ...hStyle, fontSize:10 }}>Rate (₹)</th>
                        <th style={{ ...hStyle, fontSize:10 }}>Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr><td colSpan={4} style={{ background:'#f0fdf4', border:'1px solid #ddd', padding:'2px 8px', fontWeight:'bold', fontSize:10, color:'#166534' }}>Meal Charges</td></tr>
                      {MEAL_RATES.map((r, i) => {
                        const qty = (totals as any)[r.key] || 0;
                        return (
                          <tr key={i} style={{ background: i%2===0 ? '#f9fafb' : '#fff' }}>
                            <td style={tdL}>{r.name}</td>
                            <td style={tdC}>{qty || ''}</td>
                            <td style={tdC}>₹{r.rate}</td>
                            <td style={tdR}>{qty ? fmtINR(qty * r.rate) : ''}</td>
                          </tr>
                        );
                      })}
                      <tr style={{ background:'#dcfce7' }}>
                        <td colSpan={3} style={{ border:'1px solid #ddd', padding:'2px 8px', fontWeight:'bold', textAlign:'right', fontSize:10 }}>Meal Charges Sub Total</td>
                        <td style={{ ...tdR, fontWeight:'bold' }}>{fmtINR(mealSub)}</td>
                      </tr>
                      <tr><td colSpan={4} style={{ background:'#eff6ff', border:'1px solid #ddd', padding:'2px 8px', fontWeight:'bold', fontSize:10, color:'#1e40af' }}>Guest Meal Charges</td></tr>
                      {GUEST_RATES.map((r, i) => {
                        const qty = (totals as any)[r.key] || 0;
                        return (
                          <tr key={i} style={{ background: i%2===0 ? '#f9fafb' : '#fff' }}>
                            <td style={tdL}>{r.name}</td>
                            <td style={tdC}>{qty || ''}</td>
                            <td style={tdC}>₹{r.rate}</td>
                            <td style={tdR}>{qty ? fmtINR(qty * r.rate) : ''}</td>
                          </tr>
                        );
                      })}
                      <tr style={{ background:'#dbeafe' }}>
                        <td colSpan={3} style={{ border:'1px solid #ddd', padding:'2px 8px', fontWeight:'bold', textAlign:'right', fontSize:10 }}>Guest Meal Charges Sub Total</td>
                        <td style={{ ...tdR, fontWeight:'bold' }}>{fmtINR(guestSub)}</td>
                      </tr>
                      <tr style={{ background: hStyle.background as string }}>
                        <td colSpan={3} style={{ border:'1px solid #333', padding:'3px 8px', fontWeight:'bold', textAlign:'right', fontSize:11, color:'#fff' }}>Grand Total</td>
                        <td style={{ border:'1px solid #333', padding:'3px 6px', textAlign:'right', fontWeight:'bold', fontSize:11, color:'#fff' }}>{fmtINR(mealSub + guestSub)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
        {/* KPF + TEC Combined Row */}
        {(() => {
          const combined = { ...kpfT };
          (Object.keys(combined) as (keyof typeof combined)[]).forEach(k => { (combined as any)[k] = (kpfT as any)[k] + (tecT as any)[k]; });
          const mealSub = MEAL_RATES.reduce((s, r) => s + (combined as any)[r.key] * r.rate, 0);
          const guestSub = GUEST_RATES.reduce((s, r) => s + (combined as any)[r.key] * r.rate, 0);
          return (
            <div className="overflow-x-auto border-t">
              <table className="w-full border-collapse" style={{ fontSize:10 }}>
                <thead>
                  <tr>
                    <th style={{ ...thPurple, textAlign:'left', paddingLeft:8, minWidth:180, fontSize:10 }}>KPF + TEC Combined</th>
                    {MEAL_RATES.map(r => <th key={r.key} style={{ ...thPurple, fontSize:10 }}>{r.name} (×₹{r.rate})</th>)}
                    <th style={{ ...thPurple, background:'#4c1d95', fontSize:10 }}>Meal Sub</th>
                    {GUEST_RATES.map(r => <th key={r.key} style={{ ...thB, fontSize:10 }}>G.{r.name} (×₹{r.rate})</th>)}
                    <th style={{ ...thB, background:'#1e3a8a', fontSize:10 }}>Guest Sub</th>
                    <th style={{ background:'#374151', color:'#fff', border:'1px solid #333', padding:'4px 6px', textAlign:'center', fontWeight:'bold', fontSize:10 }}>Grand Total</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ background:'#faf5ff' }}>
                    <td style={{ ...tdL, fontWeight:'bold' }}>Qty</td>
                    {MEAL_RATES.map(r => <td key={r.key} style={tdC}>{(combined as any)[r.key] || ''}</td>)}
                    <td style={{ ...tdC, background:'#ede9fe', fontWeight:'bold' }}>—</td>
                    {GUEST_RATES.map(r => <td key={r.key} style={tdC}>{(combined as any)[r.key] || ''}</td>)}
                    <td style={{ ...tdC, background:'#dbeafe', fontWeight:'bold' }}>—</td>
                    <td style={{ ...tdC, background:'#f0fdf4', fontWeight:'bold' }}>—</td>
                  </tr>
                  <tr style={{ background:'#f3e8ff' }}>
                    <td style={{ ...tdL, fontWeight:'bold' }}>Amount</td>
                    {MEAL_RATES.map(r => <td key={r.key} style={tdR}>{(combined as any)[r.key] ? fmtINR((combined as any)[r.key] * r.rate) : ''}</td>)}
                    <td style={{ ...tdR, background:'#ede9fe', fontWeight:'bold' }}>{fmtINR(mealSub)}</td>
                    {GUEST_RATES.map(r => <td key={r.key} style={tdR}>{(combined as any)[r.key] ? fmtINR((combined as any)[r.key] * r.rate) : ''}</td>)}
                    <td style={{ ...tdR, background:'#dbeafe', fontWeight:'bold' }}>{fmtINR(guestSub)}</td>
                    <td style={{ ...tdR, background:'#bbf7d0', fontWeight:'bold' }}>{fmtINR(mealSub + guestSub)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          );
        })()}

        {/* KPF Exec Snacks Rate Summary */}
        <div className="overflow-x-auto border-t">
          <div className="px-3 py-1 font-bold text-white text-xs" style={{ background:'#b45309' }}>
            KPF Exec Snacks — Rate Summary — {monthLabel}
          </div>
          <table className="w-full border-collapse" style={{ fontSize:10 }}>
            <thead>
              <tr>
                <th style={{ ...thBr, textAlign:'left', paddingLeft:8, width:180, fontSize:10 }}>Item</th>
                <th style={{ ...thBr, fontSize:10 }}>Qty</th>
                <th style={{ ...thBr, fontSize:10 }}>Rate (₹)</th>
                <th style={{ ...thBr, fontSize:10 }}>Amount (₹)</th>
              </tr>
            </thead>
            <tbody>
              {EXEC_RATES.map((r, i) => {
                const qty = (exT as any)[r.key] || 0;
                return (
                  <tr key={i} style={{ background: i%2===0 ? '#fff7ed' : '#fff' }}>
                    <td style={tdL}>{r.name}</td>
                    <td style={tdC}>{qty || ''}</td>
                    <td style={tdC}>₹{r.rate}</td>
                    <td style={tdR}>{qty ? fmtINR(qty * r.rate) : ''}</td>
                  </tr>
                );
              })}
              <tr style={{ background:'#b45309' }}>
                <td colSpan={3} style={{ border:'1px solid #333', padding:'3px 8px', fontWeight:'bold', textAlign:'right', fontSize:11, color:'#fff' }}>Grand Total</td>
                <td style={{ border:'1px solid #333', padding:'3px 6px', textAlign:'right', fontWeight:'bold', fontSize:11, color:'#fff' }}>
                  {fmtINR(EXEC_RATES.reduce((s, r) => s + ((exT as any)[r.key] || 0) * r.rate, 0))}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Special Order Rate Summary */}
        <div className="overflow-x-auto border-t">
          <div className="px-3 py-1 font-bold text-white text-xs" style={{ background:'#7c3aed' }}>
            Special Order — Rate Summary — {monthLabel}
          </div>
          <table className="w-full border-collapse" style={{ fontSize:10 }}>
            <thead>
              <tr>
                <th style={{ ...thPurple, textAlign:'center', width:36, fontSize:10 }}>Sl.</th>
                <th style={{ ...thPurple, textAlign:'center', width:90, fontSize:10 }}>Date</th>
                <th style={{ ...thPurple, textAlign:'left', paddingLeft:8, fontSize:10 }}>Particulars</th>
                <th style={{ ...thPurple, fontSize:10 }}>Qty</th>
                <th style={{ ...thPurple, fontSize:10 }}>Rate/Plate (₹)</th>
                <th style={{ ...thPurple, fontSize:10 }}>Amount (₹)</th>
              </tr>
            </thead>
            <tbody>
              {specialOrderRows.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ border:'1px solid #ddd', padding:'6px', textAlign:'center', color:'#888', fontSize:10 }}>
                    No special orders for {monthLabel}
                  </td>
                </tr>
              ) : specialOrderRows.map((r, i) => (
                <tr key={i} style={{ background: i % 2 === 0 ? '#f5f3ff' : '#fff' }}>
                  <td style={tdC}>{r.slNo}</td>
                  <td style={tdC}>{safeFormat(r.dateOfSupply)}</td>
                  <td style={tdL}>{r.particulars}</td>
                  <td style={tdC}>{r.qty || ''}</td>
                  <td style={tdC}>{r.ratePerPlate ? `₹${r.ratePerPlate}` : ''}</td>
                  <td style={tdR}>{r.total ? fmtINR(Number(r.total)) : ''}</td>
                </tr>
              ))}
              <tr style={{ background:'#7c3aed' }}>
                <td colSpan={5} style={{ border:'1px solid #4c1d95', padding:'3px 8px', fontWeight:'bold', textAlign:'right', fontSize:11, color:'#fff' }}>Grand Total</td>
                <td style={{ border:'1px solid #4c1d95', padding:'3px 6px', textAlign:'right', fontWeight:'bold', fontSize:11, color:'#fff' }}>
                  {specialTotal > 0 ? fmtINR(specialTotal) : '—'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* TEC Special Order — Snacks For Sugar Supply */}
        <div className="overflow-x-auto border-t">
          <div className="px-3 py-1 font-bold text-white text-xs" style={{ background:'#0f766e' }}>
            TEC Special Order — Snacks For Sugar Supply — {monthLabel}
          </div>
          <table className="border-collapse" style={{ fontSize:10, minWidth:360 }}>
            <thead>
              <tr>
                {['Date','Chips','Biscuit','Sugar'].map(h => (
                  <th key={h} style={{ ...thPurple, background:'#0f766e', fontSize:10 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snackSupplyRows.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ border:'1px solid #ddd', padding:'6px', textAlign:'center', color:'#888', fontSize:10 }}>
                    No snacks supply data for {monthLabel}
                  </td>
                </tr>
              ) : snackSupplyRows.map((r, i) => (
                <tr key={i}>
                  <td style={tdC}>{safeFormat(r.entryDate)}</td>
                  <td style={tdC}>{r.chips || ''}</td>
                  <td style={tdC}>{r.biscuit || ''}</td>
                  <td style={tdC}>{r.sugar || ''}</td>
                </tr>
              ))}
              <tr style={{ background:'#0f766e' }}>
                {[ 'Total', ...(['chips','biscuit','sugar'] as const).map(f => snackSupplyRows.reduce((s, r) => s + (Number(r[f]) || 0), 0)) ].map((v, i) => (
                  <td key={i} style={{ border:'1px solid #115e59', padding:'3px 6px', textAlign:'center', fontWeight:'bold', fontSize:11, color:'#fff' }}>{v}</td>
                ))}
              </tr>
              {(() => {
                const q = (f: string) => snackSupplyRows.reduce((s, r) => s + (Number(r[f]) || 0), 0);
                const amts = [q('chips') * 5, q('biscuit') * 5, q('sugar') * snackSugarRate];
                const bt = { ...tdTot };
                return (
                  <>
                    <tr><td style={bt}>Rate (₹)</td><td style={bt}>5</td><td style={bt}>5</td><td style={bt}>{snackSugarRate || '—'}</td></tr>
                    <tr><td style={bt}>Amount (₹)</td>{amts.map((a, i) => <td key={i} style={bt}>{fmtINR(a)}</td>)}</tr>
                    <tr><td style={bt} colSpan={3}>Grand Total (₹)</td><td style={bt}>{fmtINR(amts[0] + amts[1] + amts[2])}</td></tr>
                  </>
                );
              })()}
            </tbody>
          </table>
        </div>
      </div>

      </>}

      {/* Hidden print content */}
      <div className="hidden" ref={printRef}>
        <h3 style={{ textAlign:'center', margin:'4px 0', fontSize:14 }}>DJ Hospitality &amp; Facility Management Pvt. Ltd.</h3>
        <h4 style={{ textAlign:'center', margin:'2px 0', fontSize:13 }}>HUL Summary Report — {monthLabel}</h4>
        {/* KPF print table */}
        <p style={{ textAlign:'center', fontWeight:'bold', margin:'6px 0 2px' }}>KPF — Meal Charges &amp; Guest Meal Charges</p>
        <table style={{ width:'100%', borderCollapse:'collapse', marginBottom:10 }}>
          <thead>
            <tr>
              <th rowSpan={2} style={thG}>Sl.</th><th rowSpan={2} style={thG}>Date</th><th rowSpan={2} style={thG}>Days</th>
              <th colSpan={4} style={thG}>Meal Charges</th><th colSpan={4} style={thB}>Guest Meal Charges</th>
            </tr>
            <tr>
              {['Breakfast','Lunch','Evng Snacks','Night Snacks'].map(h=><th key={h} style={thG}>{h}</th>)}
              {['G.Breakfast','G.Lunch','G.Evng','G.Night'].map(h=><th key={h} style={thB}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {kpfRows.map((row, i) => {
              const sun = isSunday(row.entryDate);
              return (
                <tr key={i} style={{ background: sun ? '#ffa500' : undefined }}>
                  <td style={td(sun)}>{i+1}</td><td style={td(sun)}>{safeFormat(row.entryDate)}</td><td style={td(sun)}>{row.weekDay}</td>
                  {(['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'] as (keyof HulRow)[]).map(f=><td key={f as string} style={td(sun)}>{row[f]||''}</td>)}
                </tr>
              );
            })}
            <tr><td colSpan={3} style={tdTot}>Total</td>
              {(['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'] as (keyof HulRow)[]).map(f=><td key={f as string} style={tdTot}>{kpfRows.reduce((s,r)=>s+(Number(r[f])||0),0)||''}</td>)}
            </tr>
          </tbody>
        </table>
        {/* TEC print table */}
        <p style={{ textAlign:'center', fontWeight:'bold', margin:'6px 0 2px' }}>TEC — Meal Charges &amp; Guest Meal Charges</p>
        <table style={{ width:'100%', borderCollapse:'collapse', marginBottom:10 }}>
          <thead>
            <tr>
              <th rowSpan={2} style={thB}>Sl.</th><th rowSpan={2} style={thB}>Date</th><th rowSpan={2} style={thB}>Days</th>
              <th colSpan={4} style={thB}>Meal Charges</th><th colSpan={4} style={thB}>Guest Meal Charges</th>
            </tr>
            <tr>
              {['Breakfast','Lunch','Evng Snacks','Night Snacks'].map(h=><th key={h} style={thB}>{h}</th>)}
              {['G.Breakfast','G.Lunch','G.Evng','G.Night'].map(h=><th key={h} style={thB}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {tecRows.map((row, i) => {
              const sun = isSunday(row.entryDate);
              return (
                <tr key={i} style={{ background: sun ? '#ffa500' : undefined }}>
                  <td style={td(sun)}>{i+1}</td><td style={td(sun)}>{safeFormat(row.entryDate)}</td><td style={td(sun)}>{row.weekDay}</td>
                  {(['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'] as (keyof HulRow)[]).map(f=><td key={f as string} style={td(sun)}>{row[f]||''}</td>)}
                </tr>
              );
            })}
            <tr><td colSpan={3} style={tdTot}>Total</td>
              {(['breakfast','lunch','eveningSnacks','nightSnacks','guestBreakfast','guestLunch','guestEveningSnacks','guestNightSnacks'] as (keyof HulRow)[]).map(f=><td key={f as string} style={tdTot}>{tecRows.reduce((s,r)=>s+(Number(r[f])||0),0)||''}</td>)}
            </tr>
          </tbody>
        </table>
        {/* Exec Snacks print table */}
        <p style={{ textAlign:'center', fontWeight:'bold', margin:'6px 0 2px' }}>KPF Exec Snacks — Number of Snacks Per Day For Executives &amp; Managers</p>
        <table style={{ width:'100%', borderCollapse:'collapse', marginBottom:10 }}>
          <thead>
            <tr><th style={thBr}>Sl.</th><th style={thBr}>Date</th><th style={thBr}>Days</th><th style={thBr}>Snacks</th><th style={thBr}>Biscuit</th><th style={thBr}>Chips</th><th style={thBr}>Cold Drink &amp; Water</th><th style={thBr}>Shift Officer Breakfast (@₹40)</th></tr>
          </thead>
          <tbody>
            {execRows.map((row, i) => {
              const sun = isSunday(row.entryDate);
              return (
                <tr key={i} style={{ background: sun ? '#ffa500' : undefined }}>
                  <td style={td(sun)}>{i+1}</td><td style={td(sun)}>{safeFormat(row.entryDate)}</td><td style={td(sun)}>{row.weekDay}</td>
                  <td style={td(sun)}>{row.snacks||''}</td><td style={td(sun)}>{row.biscuit||''}</td><td style={td(sun)}>{row.chips||''}</td><td style={td(sun)}>{row.coldDrinkWater||''}</td><td style={td(sun)}>{row.shiftOfficerBreakfast||''}</td>
                </tr>
              );
            })}
            <tr><td colSpan={3} style={tdTot}>Total</td><td style={tdTot}>{exT.snacks||''}</td><td style={tdTot}>{exT.biscuit||''}</td><td style={tdTot}>{exT.chips||''}</td><td style={tdTot}>{exT.coldDrinkWater||''}</td><td style={tdTot}>{exT.shiftOfficerBreakfast||''}</td></tr>
          </tbody>
        </table>
        {/* Combined totals print */}
        <p style={{ textAlign:'center', fontWeight:'bold', margin:'6px 0 2px', background:'#333', color:'#fff', padding:4 }}>Combined Monthly Totals</p>
        <table style={{ width:'100%', borderCollapse:'collapse' }}>
          <thead>
            <tr>
              <th style={{ ...thG, textAlign:'left' }}>Section</th>
              {['Breakfast','Lunch','Evng Snacks','Night Snacks'].map(h=><th key={h} style={thG}>{h}</th>)}
              {['G.Breakfast','G.Lunch','G.Evng','G.Night'].map(h=><th key={h} style={thB}>{h}</th>)}
              {['Snacks','Biscuit','Chips','Cold Drink','SO Bfast'].map(h=><th key={h} style={thBr}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr><td style={{ ...tdTot, textAlign:'left' }}>KPF</td><td style={tdTot}>{kpfT.breakfast||'—'}</td><td style={tdTot}>{kpfT.lunch||'—'}</td><td style={tdTot}>{kpfT.eveningSnacks||'—'}</td><td style={tdTot}>{kpfT.nightSnacks||'—'}</td><td style={tdTot}>{kpfT.guestBreakfast||'—'}</td><td style={tdTot}>{kpfT.guestLunch||'—'}</td><td style={tdTot}>{kpfT.guestEveningSnacks||'—'}</td><td style={tdTot}>{kpfT.guestNightSnacks||'—'}</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td></tr>
            <tr><td style={{ ...tdTot, textAlign:'left' }}>TEC</td><td style={tdTot}>{tecT.breakfast||'—'}</td><td style={tdTot}>{tecT.lunch||'—'}</td><td style={tdTot}>{tecT.eveningSnacks||'—'}</td><td style={tdTot}>{tecT.nightSnacks||'—'}</td><td style={tdTot}>{tecT.guestBreakfast||'—'}</td><td style={tdTot}>{tecT.guestLunch||'—'}</td><td style={tdTot}>{tecT.guestEveningSnacks||'—'}</td><td style={tdTot}>{tecT.guestNightSnacks||'—'}</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td></tr>
            <tr><td style={{ ...tdTot, textAlign:'left' }}>KPF Exec Snacks</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>—</td><td style={tdTot}>{exT.snacks||'—'}</td><td style={tdTot}>{exT.biscuit||'—'}</td><td style={tdTot}>{exT.chips||'—'}</td><td style={tdTot}>{exT.coldDrinkWater||'—'}</td><td style={tdTot}>{exT.shiftOfficerBreakfast||'—'}</td></tr>
          </tbody>
        </table>
        <p style={{ textAlign:'right', fontWeight:'bold', margin:'6px 0', padding:6, background:'#f3e8ff', color:'#4c1d95' }}>
          HUL Special Order Amount: {fmtINR(specialTotal)}
        </p>
        <p style={{ textAlign:'right', fontWeight:'bold', margin:'6px 0', padding:6, background:'#dbeafe', color:'#1e3a8a' }}>
          TEC Special Order Amount: {fmtINR(tecSpecialTotal)}
        </p>
        <p style={{ textAlign:'right', fontWeight:'bold', margin:'6px 0', padding:6, background:'#e0f2fe', color:'#075985' }}>
          KPF Sugar Supply Amount: {fmtINR(kpfSugarTotal)}
        </p>
      </div>
    </div>
  );
}

// ============================================================
// PEC VENTURES PRIVATE LIMITED — Canteen Expense Per Day
// ============================================================

const PEC_RATES = PEC_DEFAULT_RATES;

type PecRateMap = typeof PEC_RATES;

// Order + labels/units used for the admin-editable rate panel and rate column headers
const PEC_RATE_FIELDS: { key: keyof PecRateMap; label: string; unit: string }[] = [
  { key: 'redLabel',     label: 'Red Label Tea', unit: '/kg'  },
  { key: 'tataTea',      label: 'Tata Tea',      unit: '/kg'  },
  { key: 'coffee',       label: 'Coffee',        unit: '/gm'  },
  { key: 'sugar',        label: 'Sugar',         unit: '/kg'  },
  { key: 'ginger',       label: 'Ginger',        unit: '/kg'  },
  { key: 'biscuit',      label: 'Biscuit',       unit: '/pcs' },
  { key: 'teaCup',       label: 'Tea Cup',       unit: '/pcs' },
  { key: 'greenElaychi', label: 'Green Elaychi', unit: '/gm'  },
  { key: 'greenTea',     label: 'Green Tea',     unit: '/pkt' },
  { key: 'blackSalt',    label: 'Black Salt',    unit: '/kg'  },
  { key: 'milk',         label: 'Milk',          unit: '/L'   },
];

// Convert a rate row from the API (decimal strings) into a numeric PecRateMap
function pecRowToRateMap(row: any): PecRateMap {
  const num = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
  return {
    redLabel: num(row.redLabel), tataTea: num(row.tataTea), coffee: num(row.coffee),
    sugar: num(row.sugar), ginger: num(row.ginger), biscuit: num(row.biscuit),
    teaCup: num(row.teaCup), greenElaychi: num(row.greenElaychi), greenTea: num(row.greenTea),
    blackSalt: num(row.blackSalt), milk: num(row.milk),
  };
}

type PecRow = {
  id?: number;
  entryDate: string;
  month: number;
  year: number;
  weekDay: string;
  redLabelQty: number;
  tataTeaQty: number;
  coffeeQty: number;
  sugarQty: number;
  gingerQty: number;
  biscuitQty: number;
  teaCupQty: number;
  greenElaychiQty: number;
  greenTeaQty: number;
  blackSaltQty: number;
  milkMorningQty: number;
  milkEveningQty: number;
  _dirty?: boolean;
};

function pecRowDefaults(dateStr: string, month: number, year: number): PecRow {
  return {
    entryDate: dateStr, month, year, weekDay: getWeekDay(dateStr),
    redLabelQty: 0, tataTeaQty: 0, coffeeQty: 0, sugarQty: 0, gingerQty: 0,
    biscuitQty: 0, teaCupQty: 0, greenElaychiQty: 0, greenTeaQty: 0,
    blackSaltQty: 0, milkMorningQty: 0, milkEveningQty: 0,
    _dirty: true,
  };
}

function generatePecMonthRows(month: number, year: number, saved: any[]): PecRow[] {
  const days = getDaysInMonth(month, year);
  const savedMap = new Map<string, any>();
  for (const row of saved) savedMap.set(normDate(row.entryDate), row);
  const rows: PecRow[] = [];
  for (let d = 1; d <= days; d++) {
    const ds = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const s = savedMap.get(ds);
    if (s) {
      rows.push({
        id: s.id, entryDate: ds, month, year, weekDay: s.weekDay || getWeekDay(ds),
        redLabelQty: Number(s.redLabelQty) || 0,
        tataTeaQty: Number(s.tataTeaQty) || 0,
        coffeeQty: Number(s.coffeeQty) || 0,
        sugarQty: Number(s.sugarQty) || 0,
        gingerQty: Number(s.gingerQty) || 0,
        biscuitQty: Number(s.biscuitQty) || 0,
        teaCupQty: Number(s.teaCupQty) || 0,
        greenElaychiQty: Number(s.greenElaychiQty) || 0,
        greenTeaQty: Number(s.greenTeaQty) || 0,
        blackSaltQty: Number(s.blackSaltQty) || 0,
        milkMorningQty: Number(s.milkMorningQty) || 0,
        milkEveningQty: Number(s.milkEveningQty) || 0,
      });
    } else {
      rows.push(pecRowDefaults(ds, month, year));
    }
  }
  return rows;
}

function PecVenturesTab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const choosePrint = useDateEntryPrint();
  const { toast } = useToast();
  const qc = useQueryClient();
  const n = (v: any) => typeof v === 'number' ? v : Number(v) || 0;

  const { data: savedRows = [], isLoading } = useQuery<any[]>({
    queryKey: ['/api/pec-ventures-entries', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/pec-ventures-entries?month=${month}&year=${year}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to fetch');
      return res.json();
    },
  });

  const [rows, setRows] = useState<PecRow[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const importRefPec = useRef<HTMLInputElement>(null);

  const { data: currentUser } = useCurrentUser();
  const isAdmin = currentUser?.role === 'admin';

  // Non-admins may only fill days that haven't been saved yet, and only in the CURRENT month.
  // Once a day is saved (the row has an id) it is locked — only an admin can change saved data.
  const _now = new Date();
  const isPastMonth = year < _now.getFullYear() || (year === _now.getFullYear() && month < _now.getMonth() + 1);
  const isCurrentMonth = year === _now.getFullYear() && month === _now.getMonth() + 1;
  const canEditMonth = isAdmin || isCurrentMonth; // can the user save/import anything in this month?
  const canEditRow = (row: PecRow) => isAdmin || (isCurrentMonth && !(row as any).id); // per-day editability

  // Effective item rates for this month. A month is "locked" once it has its own saved
  // snapshot — locked months (and previously-saved data) never change when rates are updated later.
  const { data: ratesData, isLoading: ratesLoading, isError: ratesError } = useQuery<{ rate: any; default: any }>({
    queryKey: ['/api/pec-ventures-rates', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/pec-ventures-rates?month=${month}&year=${year}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load PEC rates');
      return res.json();
    },
  });
  const [rates, setRates] = useState<PecRateMap>({ ...PEC_RATES });
  const ratesLocked = !!ratesData?.rate;
  const [savingRates, setSavingRates] = useState(false);

  // Custom (user-added) expense items, stored in their own DB tables
  type PecCustomItem = { id: number; name: string; unit: string; rate: number; active: boolean };
  const { data: customData, refetch: refetchCustom } = useQuery<{ items: PecCustomItem[]; qty: { itemId: number; entryDate: string; qty: number; rate: number }[] }>({
    queryKey: ['/api/pec-custom-items', month, year],
    queryFn: async () => {
      const res = await fetch(`/api/pec-custom-items?month=${month}&year=${year}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load custom items');
      return res.json();
    },
  });
  const customItems = customData?.items ?? [];
  const [customQty, setCustomQty] = useState<Record<string, string>>({});
  const [newItem, setNewItem] = useState({ name: '', unit: 'pcs', rate: '' });
  const ckey = (itemId: number, date: string) => `${itemId}|${date}`;
  const savedCustomRate = useMemo(() => {
    const m: Record<string, number> = {};
    (customData?.qty ?? []).forEach(q => { m[ckey(q.itemId, q.entryDate)] = q.rate; });
    return m;
  }, [customData]);
  useEffect(() => {
    const m: Record<string, string> = {};
    (customData?.qty ?? []).forEach(q => { if (q.qty > 0) m[ckey(q.itemId, q.entryDate)] = String(q.qty); });
    setCustomQty(m);
  }, [customData, month, year, loadKey]);
  const cQty = (itemId: number, date: string) => parseFloat(customQty[ckey(itemId, date)]) || 0;
  const cRate = (it: PecCustomItem, date: string) => savedCustomRate[ckey(it.id, date)] ?? it.rate;
  const customTotals = (it: PecCustomItem, list: { entryDate: string }[]) =>
    list.reduce((s, r) => ({ qty: s.qty + cQty(it.id, r.entryDate), amt: s.amt + cQty(it.id, r.entryDate) * cRate(it, r.entryDate) }), { qty: 0, amt: 0 });

  const addCustomItem = async () => {
    const name = newItem.name.trim();
    const rate = parseFloat(newItem.rate);
    if (!name || !Number.isFinite(rate) || rate < 0) {
      toast({ title: 'Item name aur rate daalein', variant: 'destructive' });
      return;
    }
    try {
      const res = await fetch('/api/pec-custom-items', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ name, unit: newItem.unit.trim() || 'pcs', rate }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'Failed to add item');
      setNewItem({ name: '', unit: 'pcs', rate: '' });
      await refetchCustom();
      toast({ title: 'Item added', description: `${name} column add ho gaya.` });
    } catch (err: any) { toast({ title: 'Error', description: err.message, variant: 'destructive' }); }
  };

  const removeCustomItem = async (it: PecCustomItem) => {
    if (!window.confirm(`"${it.name}" column hataana hai? Purani months ka saved data safe rahega.`)) return;
    try {
      const res = await fetch(`/api/pec-custom-items/${it.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error('Failed to remove item');
      await refetchCustom();
    } catch (err: any) { toast({ title: 'Error', description: err.message, variant: 'destructive' }); }
  };

  const saveCustomQty = async () => {
    const entries: any[] = [];
    customItems.filter(it => it.active).forEach(it => {
      rows.forEach(r => entries.push({ itemId: it.id, entryDate: r.entryDate, qty: cQty(it.id, r.entryDate), rate: cRate(it, r.entryDate) }));
    });
    if (!entries.length) return;
    const res = await fetch('/api/pec-custom-items/qty', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ entries }),
    });
    if (!res.ok) throw new Error('Failed to save custom items');
    await qc.invalidateQueries({ queryKey: ['/api/pec-custom-items', month, year] });
    await qc.invalidateQueries({ queryKey: ['/api/pec-custom-items/yearly'] });
  };

  useEffect(() => {
    if (!isLoading) setRows(generatePecMonthRows(month, year, savedRows));
  }, [isLoading, savedRows, month, year, loadKey]);

  useEffect(() => {
    if (!ratesData) return;
    const src = ratesData.rate ?? ratesData.default;
    setRates(src ? pecRowToRateMap(src) : { ...PEC_RATES });
  }, [ratesData, month, year, loadKey]);

  const updateRate = (key: keyof PecRateMap, value: number) => {
    setRates(prev => ({ ...prev, [key]: Number.isFinite(value) ? value : 0 }));
  };

  const originalRates = ratesData ? pecRowToRateMap(ratesData.rate ?? ratesData.default) : PEC_RATES;
  const changedRateKeys = PEC_RATE_FIELDS.filter(f => rates[f.key] !== originalRates[f.key]);
  const handleSaveRates = async () => {
    setSavingRates(true);
    try {
      const changes = Object.fromEntries(changedRateKeys.map(f => [f.key, rates[f.key]]));
      const res = await fetch('/api/pec-ventures-rates', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, year, ...changes }), credentials: 'include',
      });
      if (!res.ok) throw new Error((await res.json()).message || 'Failed to save rates');
      await qc.invalidateQueries({ queryKey: ['/api/pec-ventures-rates'] });
      toast({ title: 'Rates saved', description: 'Rates apply from the selected month; saved month snapshots remain unchanged.' });
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally { setSavingRates(false); }
  };

  const updateCell = (idx: number, field: keyof PecRow, value: number) => {
    if (!canEditRow(rows[idx])) return;
    setRows(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value, _dirty: true };
      return next;
    });
  };

  const handleSave = async () => {
    if (!canEditMonth) {
      toast({ title: 'Not allowed', description: 'Only an admin can edit previous months.', variant: 'destructive' });
      return;
    }
    setIsSaving(true);
    try {
      if (!ratesData || changedRateKeys.length) throw new Error('Save or discard rate changes before saving entries.');
      const snapshot = await fetch('/api/pec-ventures-rates/ensure', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, year }), credentials: 'include',
      });
      if (!snapshot.ok) throw new Error('Failed to lock rates for this month');
      const dirty = rows.filter(r => r._dirty);
      for (const row of dirty) {
        const { _dirty, id, ...data } = row as any;
        if (id) {
          const res = await fetch(`/api/pec-ventures-entries/${id}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data), credentials: 'include',
          });
          if (!res.ok) throw new Error('Save failed');
        } else {
          const res = await fetch('/api/pec-ventures-entries', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data), credentials: 'include',
          });
          if (!res.ok) throw new Error('Save failed');
        }
      }
      await saveCustomQty();
      await qc.invalidateQueries({ queryKey: ['/api/pec-ventures-entries', month, year] });
      await qc.invalidateQueries({ queryKey: ['/api/pec-ventures-entries/yearly-summary'] });
      await qc.invalidateQueries({ queryKey: ['/api/pec-ventures-entries/lunch-yearly-summary'] });
      await qc.invalidateQueries({ queryKey: ['/api/pec-ventures-rates', month, year] });
      toast({ title: 'Saved', description: 'PEC Ventures canteen data saved successfully.' });
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally { setIsSaving(false); }
  };

  const PEC_COLS: { header: string; field: keyof PecRow; isDate?: boolean; isDay?: boolean }[] = [
    { header: 'Date',              field: 'entryDate', isDate: true },
    { header: 'Day',               field: 'weekDay',   isDay: true  },
    { header: 'Red Label Qty (Kg)',field: 'redLabelQty'    },
    { header: 'Tata Tea Qty (Kg)', field: 'tataTeaQty'     },
    { header: 'Coffee Qty (Gm)',   field: 'coffeeQty'      },
    { header: 'Sugar Qty (Kg)',    field: 'sugarQty'       },
    { header: 'Ginger Qty (Kg)',   field: 'gingerQty'      },
    { header: 'Biscuit Qty (Pcs)', field: 'biscuitQty'     },
    { header: 'Tea Cup Qty (Pcs)', field: 'teaCupQty'      },
    { header: 'Green Elaychi (Gm)',field: 'greenElaychiQty'},
    { header: 'Green Tea (Pkt)',   field: 'greenTeaQty'    },
    { header: 'Black Salt Qty (Kg)',field:'blackSaltQty'   },
    { header: 'Milk Morning (L)',  field: 'milkMorningQty' },
    { header: 'Milk Evening (L)',  field: 'milkEveningQty' },
  ];

  const pecDateDisplay = (ds: string) => {
    const d = new Date(ds + 'T00:00:00');
    return `${String(d.getDate()).padStart(2,'0')}-${String(d.getMonth()+1).padStart(2,'0')}-${d.getFullYear()}`;
  };

  const handleExportExcelPec = async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('PEC Ventures Canteen');
    const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
    const activeCustom = customItems.filter(it => rows.some(r => cQty(it.id, r.entryDate) > 0));
    const customHeaders = activeCustom.flatMap(it => [`${it.name} Qty (${it.unit})`, `${it.name} Rate`, `${it.name} Amt (₹)`]);
    const totalCols = PEC_COLS.length + customHeaders.length;
    // Title row
    ws.mergeCells(1, 1, 1, totalCols);
    const title = ws.getCell('A1');
    title.value = `DJ Hospitality — PEC Ventures Canteen — ${MONTHS[month-1]} ${year}`;
    title.font={bold:true,color:{argb:'FFFFFFFF'}}; title.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF4F2B91'}}; title.alignment={horizontal:'center'}; title.border=thin;
    // Header row
    const hdr = ws.addRow([...PEC_COLS.map(c => c.header), ...customHeaders]);
    hdr.eachCell(cell => { cell.font={bold:true,color:{argb:'FFFFFFFF'}}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A3A5A'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    ws.columns = [...PEC_COLS, ...customHeaders].map((c,i) => ({ width: i<=1?14:18 }));
    // Data rows
    rows.forEach(r => {
      const row = ws.addRow([...PEC_COLS.map(c => {
        if (c.isDate) return pecDateDisplay(r.entryDate);
        if (c.isDay) return r.weekDay;
        return n(r[c.field]) || '';
      }), ...activeCustom.flatMap(it => {
        const q = cQty(it.id, r.entryDate); const rt = cRate(it, r.entryDate);
        return [q || '', q ? rt : '', q ? q * rt : ''];
      })]);
      if (r.weekDay === 'Sun') row.eachCell(cell => { cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF3CD'}}; });
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:'center'}; });
    });
    // Totals row
    const totRow = ws.addRow(['', 'TOTAL', ...PEC_COLS.slice(2).map(c => rows.reduce((s,r)=>s+n(r[c.field]),0)||''),
      ...activeCustom.flatMap(it => { const t = customTotals(it, rows); return [t.qty || '', '', t.amt || '']; })]);
    totRow.eachCell(cell => { cell.font={bold:true}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    if (activeCustom.length) {
      const extra = activeCustom.reduce((s, it) => s + customTotals(it, rows).amt, 0);
      const gr = ws.addRow(['', 'Additional Items Total (₹)', extra]);
      gr.eachCell(cell => { cell.font={bold:true}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    }
  };

  const handleDownloadPecTemplate = async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('PEC Ventures Template');
    const thin = { top:{style:'thin' as const}, bottom:{style:'thin' as const}, left:{style:'thin' as const}, right:{style:'thin' as const} };
    ws.mergeCells(1, 1, 1, PEC_COLS.length);
    const title = ws.getCell('A1');
    title.value = `PEC Ventures — Import Template — ${MONTHS[month-1]} ${year}`;
    title.font={bold:true,color:{argb:'FFFFFFFF'}}; title.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF4F2B91'}}; title.alignment={horizontal:'center'}; title.border=thin;
    const hdr = ws.addRow(PEC_COLS.map(c => c.header));
    hdr.eachCell(cell => { cell.font={bold:true,color:{argb:'FFFFFFFF'}}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1A3A5A'}}; cell.border=thin; cell.alignment={horizontal:'center'}; });
    ws.columns = PEC_COLS.map((c,i) => ({ width: i<=1?14:18 }));
    const days = getDaysInMonth(month, year);
    for (let d = 1; d <= days; d++) {
      const ds = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const row = ws.addRow([pecDateDisplay(ds), getWeekDay(ds), ...PEC_COLS.slice(2).map(()=>'')]);
      if (getWeekDay(ds) === 'Sun') row.eachCell(cell => { cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF3CD'}}; });
      row.eachCell(cell => { cell.border=thin; cell.alignment={horizontal:'center'}; });
    }
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const a = document.createElement('a'); a.href=URL.createObjectURL(blob);
    a.download=`PEC_Ventures_Template_${MONTHS[month-1]}_${year}.xlsx`; a.click();
  };

  const handleImportExcelPec = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    if (!canEditMonth) {
      toast({ title: 'Not allowed', description: 'Only an admin can edit previous months.', variant: 'destructive' });
      return;
    }
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      // Find header row (first row with 'Date' cell)
      let headerRowIdx = -1;
      ws.eachRow((row, ri) => {
        if (headerRowIdx >= 0) return;
        row.eachCell(cell => { if (String(cell.value??'').trim()==='Date') headerRowIdx=ri; });
      });
      if (headerRowIdx < 0) { toast({ title:'Import Failed', description:'Could not find header row with "Date" column.', variant:'destructive'}); return; }
      const headers: string[] = [];
      ws.getRow(headerRowIdx).eachCell(cell => headers.push(String(cell.value??'').trim()));
      const fieldMap: Record<number,keyof PecRow> = {};
      PEC_COLS.forEach(c => { const i = headers.indexOf(c.header); if (i>=0) fieldMap[i]=c.field; });
      const dateIdx = headers.indexOf('Date');
      const importedMap = new Map<string,PecRow>();
      ws.eachRow((row, ri) => {
        if (ri <= headerRowIdx) return;
        const rawDate = row.getCell(dateIdx+1).value;
        if (!rawDate) return;
        let ds = '';
        if (rawDate instanceof Date) {
          ds = `${rawDate.getFullYear()}-${String(rawDate.getMonth()+1).padStart(2,'0')}-${String(rawDate.getDate()).padStart(2,'0')}`;
        } else {
          const s = String(rawDate).trim();
          const dmy = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
          if (dmy) ds = `${dmy[3]}-${dmy[2].padStart(2,'0')}-${dmy[1].padStart(2,'0')}`;
          else if (/^\d{4}-\d{2}-\d{2}/.test(s)) ds = s.substring(0,10);
        }
        if (!ds) return;
        const existing = importedMap.get(ds) ?? { ...pecRowDefaults(ds, month, year) };
        row.eachCell((cell, ci) => {
          const f = fieldMap[ci-1];
          if (!f || f==='entryDate' || f==='weekDay' || f==='month' || f==='year') return;
          (existing as any)[f] = parseFloat(String(cell.value??0))||0;
        });
        existing._dirty = true;
        importedMap.set(ds, existing);
      });
      // Merge imported data into current rows
      setRows(prev => prev.map(r => (importedMap.has(r.entryDate) && canEditRow(r)) ? { ...importedMap.get(r.entryDate)!, id: r.id } : r));
      toast({ title:`Imported ${importedMap.size} rows`, description:'Review and click Save to persist.' });
    } catch(err:any) {
      toast({ title:'Import Failed', description:err.message, variant:'destructive' });
    }
  };

  const handlePrint = (mode: DateEntryPrintMode) => {
    const MN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const fq = (v: number) => v === 0 ? '' : v % 1 === 0 ? String(v) : v.toFixed(3).replace(/\.?0+$/, '');
    const fa = (v: number) => v === 0 ? '' : v.toFixed(2);
    const th = `border:1px solid #000;padding:3px 4px;text-align:center;font-size:9px;font-weight:600;background:#d9e1f2;`;
    const td = `border:1px solid #000;padding:2px 4px;text-align:center;font-size:8.5px;`;
    const tdr = `border:1px solid #000;padding:2px 4px;text-align:right;font-size:8.5px;`;
    const tdl = `border:1px solid #000;padding:2px 3px;text-align:left;font-size:8.5px;`;

    // First pass: compute column totals across ALL rows
    const tot = { redLabel:0,tataTea:0,coffee:0,sugar:0,ginger:0,biscuit:0,teaCup:0,greenElaychi:0,greenTea:0,blackSalt:0,milkMorning:0,milkEvening:0 };
    rows.forEach(r => {
      tot.redLabel += n(r.redLabelQty); tot.tataTea += n(r.tataTeaQty); tot.coffee += n(r.coffeeQty);
      tot.sugar += n(r.sugarQty); tot.ginger += n(r.gingerQty); tot.biscuit += n(r.biscuitQty);
      tot.teaCup += n(r.teaCupQty); tot.greenElaychi += n(r.greenElaychiQty); tot.greenTea += n(r.greenTeaQty);
      tot.blackSalt += n(r.blackSaltQty); tot.milkMorning += n(r.milkMorningQty); tot.milkEvening += n(r.milkEveningQty);
    });
    const milkTotTotal = tot.milkMorning + tot.milkEvening;

    // Column definitions — each item that may be shown/hidden
    const COLS: Array<{
      show: boolean; label: string; colspan: number;
      h2: string;
      cell: (r: PecRow) => string;
      totCell: () => string;
      amount: () => number;
    }> = [
      {
        show: tot.redLabel > 0, label: 'Red Label Tea Powder', colspan: 3,
        h2: `<th style="${th}">Qty in Kg</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.redLabelQty))}</td><td style="${tdr}">${n(r.redLabelQty)?rates.redLabel:''}</td><td style="${tdr}">${fa(n(r.redLabelQty)*rates.redLabel)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.redLabel)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.redLabel*rates.redLabel)}</td>`,
        amount: () => tot.redLabel*rates.redLabel,
      },
      {
        show: tot.tataTea > 0, label: 'Tata Tea Powder', colspan: 3,
        h2: `<th style="${th}">Qty in Kg</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.tataTeaQty))}</td><td style="${tdr}">${n(r.tataTeaQty)?rates.tataTea:''}</td><td style="${tdr}">${fa(n(r.tataTeaQty)*rates.tataTea)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.tataTea)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.tataTea*rates.tataTea)}</td>`,
        amount: () => tot.tataTea*rates.tataTea,
      },
      {
        show: tot.coffee > 0, label: 'Coffee', colspan: 3,
        h2: `<th style="${th}">Qty in Gm</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.coffeeQty))}</td><td style="${tdr}">${n(r.coffeeQty)?rates.coffee:''}</td><td style="${tdr}">${fa(n(r.coffeeQty)*rates.coffee)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.coffee)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.coffee*rates.coffee)}</td>`,
        amount: () => tot.coffee*rates.coffee,
      },
      {
        show: tot.sugar > 0, label: 'Sugar', colspan: 3,
        h2: `<th style="${th}">Qty in Kg</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.sugarQty))}</td><td style="${tdr}">${n(r.sugarQty)?rates.sugar:''}</td><td style="${tdr}">${fa(n(r.sugarQty)*rates.sugar)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.sugar)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.sugar*rates.sugar)}</td>`,
        amount: () => tot.sugar*rates.sugar,
      },
      {
        show: tot.ginger > 0, label: 'Ginger', colspan: 3,
        h2: `<th style="${th}">Qty in Kg</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.gingerQty))}</td><td style="${tdr}">${n(r.gingerQty)?rates.ginger:''}</td><td style="${tdr}">${fa(n(r.gingerQty)*rates.ginger)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.ginger)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.ginger*rates.ginger)}</td>`,
        amount: () => tot.ginger*rates.ginger,
      },
      {
        show: tot.biscuit > 0, label: 'Biscuit', colspan: 3,
        h2: `<th style="${th}">Qty in Pcs</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.biscuitQty))}</td><td style="${tdr}">${n(r.biscuitQty)?rates.biscuit:''}</td><td style="${tdr}">${fa(n(r.biscuitQty)*rates.biscuit)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.biscuit)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.biscuit*rates.biscuit)}</td>`,
        amount: () => tot.biscuit*rates.biscuit,
      },
      {
        show: tot.teaCup > 0, label: 'Tea Cup', colspan: 3,
        h2: `<th style="${th}">Qty in Pcs</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.teaCupQty))}</td><td style="${tdr}">${n(r.teaCupQty)?rates.teaCup:''}</td><td style="${tdr}">${fa(n(r.teaCupQty)*rates.teaCup)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.teaCup)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.teaCup*rates.teaCup)}</td>`,
        amount: () => tot.teaCup*rates.teaCup,
      },
      {
        show: tot.greenElaychi > 0, label: 'Green Elaychi', colspan: 3,
        h2: `<th style="${th}">Qty in Gm</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.greenElaychiQty))}</td><td style="${tdr}">${n(r.greenElaychiQty)?rates.greenElaychi:''}</td><td style="${tdr}">${fa(n(r.greenElaychiQty)*rates.greenElaychi)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.greenElaychi)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.greenElaychi*rates.greenElaychi)}</td>`,
        amount: () => tot.greenElaychi*rates.greenElaychi,
      },
      {
        show: tot.greenTea > 0, label: 'Green Tea', colspan: 3,
        h2: `<th style="${th}">Qty in Pkt</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.greenTeaQty))}</td><td style="${tdr}">${n(r.greenTeaQty)?rates.greenTea:''}</td><td style="${tdr}">${fa(n(r.greenTeaQty)*rates.greenTea)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.greenTea)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.greenTea*rates.greenTea)}</td>`,
        amount: () => tot.greenTea*rates.greenTea,
      },
      {
        show: tot.blackSalt > 0, label: 'Black Salt', colspan: 3,
        h2: `<th style="${th}">Qty in Kg</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r) => `<td style="${tdr}">${fq(n(r.blackSaltQty))}</td><td style="${tdr}">${n(r.blackSaltQty)?rates.blackSalt:''}</td><td style="${tdr}">${fa(n(r.blackSaltQty)*rates.blackSalt)}</td>`,
        totCell: () => `<td style="${tdr}">${fq(tot.blackSalt)}</td><td style="${td}"></td><td style="${tdr}">${fa(tot.blackSalt*rates.blackSalt)}</td>`,
        amount: () => tot.blackSalt*rates.blackSalt,
      },
      {
        show: milkTotTotal > 0, label: 'Milk', colspan: 5,
        h2: `<th style="${th}">Morning Qty</th><th style="${th}">Evning Qty</th><th style="${th}">Total</th><th style="${th}">Rate</th><th style="${th}">Total Amt</th>`,
        cell: (r) => { const mt = n(r.milkMorningQty)+n(r.milkEveningQty); return `<td style="${tdr}">${fq(n(r.milkMorningQty))}</td><td style="${tdr}">${fq(n(r.milkEveningQty))}</td><td style="${tdr}">${mt||''}</td><td style="${tdr}">${mt?rates.milk:''}</td><td style="${tdr}">${fa(mt*rates.milk)}</td>`; },
        totCell: () => `<td style="${tdr}">${fq(tot.milkMorning)}</td><td style="${tdr}">${fq(tot.milkEvening)}</td><td style="${tdr}">${milkTotTotal||''}</td><td style="${td}"></td><td style="${tdr}">${fa(milkTotTotal*rates.milk)}</td>`,
        amount: () => milkTotTotal*rates.milk,
      },
    ];

    const customCols = customItems.filter(it => rows.some(r => cQty(it.id, r.entryDate) > 0)).map(it => {
      const tt = customTotals(it, rows);
      return {
        show: true, label: it.name, colspan: 3,
        h2: `<th style="${th}">Qty in ${it.unit}</th><th style="${th}">Rate</th><th style="${th}">Total</th>`,
        cell: (r: PecRow) => { const q = cQty(it.id, r.entryDate); const rt = cRate(it, r.entryDate); return `<td style="${tdr}">${fq(q)}</td><td style="${tdr}">${q ? rt : ''}</td><td style="${tdr}">${fa(q * rt)}</td>`; },
        totCell: () => `<td style="${tdr}">${fq(tt.qty)}</td><td style="${td}"></td><td style="${tdr}">${fa(tt.amt)}</td>`,
        amount: () => tt.amt,
      };
    });
    const visCols = [...COLS.filter(c => c.show), ...customCols];
    const totalColspan = 2 + visCols.reduce((s, c) => s + c.colspan, 0);
    const grandTotal = visCols.reduce((s, c) => s + c.amount(), 0);

    // Build a lookup: dateStr → row
    const rowByDate = new Map(rows.map(r => [r.entryDate, r]));
    const DAYS_LABEL = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    const daysInMonth = getDaysInMonth(month, year);

    // Generate one row per day 1→last, using saved data or zeros
    const dataRows = Array.from({ length: daysInMonth }, (_, i) => {
      const dayNum = i + 1;
      const dateStr = `${year}-${String(month).padStart(2,'0')}-${String(dayNum).padStart(2,'0')}`;
      const r: PecRow = rowByDate.get(dateStr) ?? {
        entryDate: dateStr, month, year,
        weekDay: DAYS_LABEL[new Date(dateStr + 'T00:00:00').getDay()],
        redLabelQty:0, tataTeaQty:0, coffeeQty:0, sugarQty:0, gingerQty:0,
        biscuitQty:0, teaCupQty:0, greenElaychiQty:0, greenTeaQty:0, blackSaltQty:0,
        milkMorningQty:0, milkEveningQty:0,
      };
      const dd = `${String(dayNum).padStart(2,'0')}-${String(month).padStart(2,'0')}-${year}`;
      return `<tr><td style="${tdl}">${dd}</td><td style="${td}">${r.weekDay}</td>${visCols.map(c => c.cell(r)).join('')}</tr>`;
    }).join('');

    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>PEC Ventures Canteen</title>
    <style>@page{size:A3 landscape;margin:8mm}body{font-family:Arial,sans-serif;margin:0}table{border-collapse:collapse;width:100%}@media print{.no-print{display:none}}</style>
    </head><body>
    <table>
      <tr><td colspan="${totalColspan}" style="text-align:center;font-size:13px;font-weight:bold;border:1px solid #000;padding:4px;background:#d9e1f2;">DJ Hospitality &amp; Facility Management Pvt. Ltd.</td></tr>
      <tr><td colspan="${totalColspan}" style="text-align:center;font-size:12px;font-weight:bold;border:1px solid #000;padding:4px;background:#fff2cc;">Number of Lunch Plates Per Day - PEC Ventures Private Limited - ${MN[month-1]} ${year}</td></tr>
      <tr>
        <th style="${th}" rowspan="2">Date</th><th style="${th}" rowspan="2">Days</th>
        ${visCols.map(c => `<th style="${th}" colspan="${c.colspan}">${c.label}</th>`).join('')}
      </tr>
      <tr>
        ${visCols.map(c => c.h2).join('')}
      </tr>
      ${dataRows}
      <tr style="font-weight:bold;background:#fff2cc;">
        <td style="${tdl}" colspan="2">TOTAL</td>
        ${visCols.map(c => c.totCell()).join('')}
      </tr>
      <tr><td colspan="${totalColspan}" style="text-align:right;font-weight:bold;font-size:10px;border:1px solid #000;padding:4px;background:#fff2cc;">Grand Total: ₹${fa(grandTotal)}</td></tr>
    </table>

    </body></html>`;
    const w = openDateEntryPrintWindow();
    if (w) { writeDateEntryPrint(w, html, mode);  }
  };

  const totals = rows.reduce((acc, r) => ({
    redLabel: acc.redLabel + n(r.redLabelQty),
    tataTea: acc.tataTea + n(r.tataTeaQty),
    coffee: acc.coffee + n(r.coffeeQty),
    sugar: acc.sugar + n(r.sugarQty),
    ginger: acc.ginger + n(r.gingerQty),
    biscuit: acc.biscuit + n(r.biscuitQty),
    teaCup: acc.teaCup + n(r.teaCupQty),
    greenElaychi: acc.greenElaychi + n(r.greenElaychiQty),
    greenTea: acc.greenTea + n(r.greenTeaQty),
    blackSalt: acc.blackSalt + n(r.blackSaltQty),
    milkMorning: acc.milkMorning + n(r.milkMorningQty),
    milkEvening: acc.milkEvening + n(r.milkEveningQty),
  }), { redLabel:0, tataTea:0, coffee:0, sugar:0, ginger:0, biscuit:0, teaCup:0, greenElaychi:0, greenTea:0, blackSalt:0, milkMorning:0, milkEvening:0 });

  const fq = (v: number) => v === 0 ? '' : v % 1 === 0 ? String(v) : v.toFixed(3).replace(/\.?0+$/, '');
  const fa = (v: number) => v === 0 ? '' : v.toFixed(2);

  const inputSx = "w-16 h-6 text-right text-xs border rounded px-1 focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-slate-900";
  const thSx = "border border-gray-300 dark:border-gray-600 bg-blue-100 dark:bg-blue-900/40 text-center text-xs font-semibold px-1 py-1 whitespace-nowrap";
  const tdSx = "border border-gray-200 dark:border-gray-700 text-center text-xs px-1 py-0.5";
  const tdRSx = "border border-gray-200 dark:border-gray-700 text-right text-xs px-1 py-0.5 text-gray-500 dark:text-gray-400";
  const totSx = "border border-gray-300 dark:border-gray-600 text-center text-xs font-bold px-1 py-1 bg-amber-50 dark:bg-amber-900/20";
  const totRSx = "border border-gray-300 dark:border-gray-600 text-right text-xs font-bold px-1 py-1 bg-amber-50 dark:bg-amber-900/20 text-emerald-700 dark:text-emerald-400";

  const COLS_PER_ROW = 12; // Red Label, Tata Tea, Coffee, Sugar, Ginger, Biscuit, Tea Cup, Green Elaychi, Green Tea, Black Salt, Milk Morning, Milk Evening
  const handlePecEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const all = Array.from(document.querySelectorAll<HTMLInputElement>('[data-pec-input]'));
    const idx = all.indexOf(e.currentTarget);
    if (idx < 0) return;
    const nextRowFirst = (Math.floor(idx / COLS_PER_ROW) + 1) * COLS_PER_ROW;
    if (nextRowFirst < all.length) {
      all[nextRowFirst].focus();
      all[nextRowFirst].select();
    }
  };

  if (isLoading || ratesLoading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-blue-500" /></div>;
  if (ratesError || !ratesData) return <div role="alert">Could not load PEC rates. Please retry before viewing or exporting amounts.</div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Button onClick={handleSave} disabled={isSaving || !canEditMonth} className="h-8 px-4 bg-blue-600 hover:bg-blue-700 text-white text-sm gap-2" data-testid="btn-pec-save">
          {isSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
          {isSaving ? "Saving..." : "Save"}
        </Button>
        <Button onClick={() => choosePrint(handlePrint)} disabled={changedRateKeys.length > 0} variant="outline" className="h-8 px-4 text-sm gap-2" data-testid="btn-pec-print">
          <Printer className="w-3 h-3" /> Print
        </Button>
        <Button onClick={handleExportExcelPec} disabled={changedRateKeys.length > 0} variant="outline" className="h-8 px-4 text-sm gap-2 text-green-700 border-green-300 hover:bg-green-50" data-testid="btn-pec-export">
          <FileDown className="w-3 h-3" /> Export Excel
        </Button>
        <Button onClick={() => importRefPec.current?.click()} disabled={!canEditMonth} variant="outline" className="h-8 px-4 text-sm gap-2 text-blue-700 border-blue-300 hover:bg-blue-50" data-testid="btn-pec-import">
          <FileUp className="w-3 h-3" /> Import Excel
        </Button>
        <Button onClick={handleDownloadPecTemplate} variant="outline" className="h-8 px-4 text-sm gap-2 text-purple-700 border-purple-300 hover:bg-purple-50" data-testid="btn-pec-template">
          <FileDown className="w-3 h-3" /> Template
        </Button>
        <input ref={importRefPec} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcelPec} />
        <span className="text-xs text-muted-foreground">Rates: {PEC_RATE_FIELDS.map(f => `${f.label} ₹${rates[f.key]}${f.unit}`).join(' · ')}</span>
      </div>

      {!isAdmin && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30 px-3 py-2 text-sm text-amber-800 dark:text-amber-300" data-testid="banner-pec-readonly">
          {isPastMonth
            ? 'This is a previous month and is view-only. Only an admin can edit past months.'
            : isCurrentMonth
              ? 'Saved days are locked — only an admin can change saved entries. You can still fill in and save days that haven\u2019t been saved yet.'
              : 'This month is view-only. Only an admin can edit other months.'}
        </div>
      )}

      {isAdmin && (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 bg-muted/30" data-testid="panel-pec-rates">
          <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
            <span className="text-sm font-medium">Item Rates {ratesLocked && <span className="text-xs text-muted-foreground">(locked for this month)</span>}</span>
            <div className="flex items-center gap-2">
              {ratesLocked && <span className="text-xs text-amber-600 dark:text-amber-400">Select an unsaved month to update rates.</span>}
              {!!changedRateKeys.length && <Button size="sm" variant="outline" onClick={() => setRates(originalRates)} disabled={savingRates}>Discard</Button>}
              <Button size="sm" variant="outline" onClick={handleSaveRates} disabled={!ratesData || ratesLocked || !changedRateKeys.length || savingRates} data-testid="btn-pec-save-rates">Save rates</Button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
            {PEC_RATE_FIELDS.map(f => (
              <label key={f.key} className="flex flex-col gap-0.5 text-xs">
                <span className="text-muted-foreground">{f.label} ({f.unit.replace('/', '')})</span>
                <input
                  type="number"
                  min="0"
                  step="0.001"
                  value={rates[f.key]}
                  disabled={!ratesData || ratesLocked || savingRates}
                  onChange={e => updateRate(f.key, parseFloat(e.target.value))}
                  className="border rounded px-2 py-1 bg-background disabled:opacity-60 disabled:cursor-not-allowed"
                  data-testid={`input-pec-rate-${f.key}`}
                />
              </label>
            ))}
          </div>
          {!ratesLocked && <p className="text-xs text-muted-foreground mt-2">Save changes to apply them from this month onward. Previously saved month snapshots remain unchanged.</p>}
        </div>
      )}

      <div className="rounded-lg border border-gray-200 dark:border-gray-700 overflow-x-auto">
        <table className="border-collapse min-w-max">
          <thead>
            <tr>
              <th className={`${thSx} sticky left-0 z-30 min-w-[88px]`} rowSpan={2}>Date</th>
              <th className={`${thSx} sticky left-[88px] z-30 min-w-[36px]`} rowSpan={2}>Day</th>
              <th className={`${thSx} bg-red-100 dark:bg-red-900/30`} colSpan={3}>Red Label Tea<br/>{rates.redLabel}/kg</th>
              <th className={`${thSx} bg-orange-100 dark:bg-orange-900/30`} colSpan={3}>Tata Tea<br/>{rates.tataTea}/kg</th>
              <th className={`${thSx} bg-amber-100 dark:bg-amber-900/30`} colSpan={3}>Coffee<br/>{rates.coffee}/gm</th>
              <th className={`${thSx} bg-yellow-100 dark:bg-yellow-900/30`} colSpan={3}>Sugar<br/>{rates.sugar}/kg</th>
              <th className={`${thSx} bg-lime-100 dark:bg-lime-900/30`} colSpan={3}>Ginger<br/>{rates.ginger}/kg</th>
              <th className={`${thSx} bg-green-100 dark:bg-green-900/30`} colSpan={3}>Biscuit<br/>{rates.biscuit}/pcs</th>
              <th className={`${thSx} bg-teal-100 dark:bg-teal-900/30`} colSpan={3}>Tea Cup<br/>{rates.teaCup}/pcs</th>
              <th className={`${thSx} bg-cyan-100 dark:bg-cyan-900/30`} colSpan={3}>Grn Elaychi<br/>{rates.greenElaychi}/gm</th>
              <th className={`${thSx} bg-sky-100 dark:bg-sky-900/30`} colSpan={3}>Green Tea<br/>{rates.greenTea}/pkt</th>
              <th className={`${thSx} bg-indigo-100 dark:bg-indigo-900/30`} colSpan={3}>Black Salt<br/>{rates.blackSalt}/kg</th>
              <th className={`${thSx} bg-purple-100 dark:bg-purple-900/30`} colSpan={5}>Milk · {rates.milk}/L</th>
            </tr>
            <tr>
              {[["Qty","Rate","Amt"],["Qty","Rate","Amt"],["Qty(gm)","Rate","Amt"],["Qty","Rate","Amt"],["Qty","Rate","Amt"],
                ["Qty(pcs)","Rate","Amt"],["Qty(pcs)","Rate","Amt"],["Qty(gm)","Rate","Amt"],["Qty(pkt)","Rate","Amt"],["Qty","Rate","Amt"]].map((g,gi) =>
                g.map((h,hi) => <th key={`${gi}-${hi}`} className={thSx}>{h}</th>)
              )}
              <th className={thSx}>Morning</th><th className={thSx}>Evening</th><th className={thSx}>Total</th><th className={thSx}>Rate</th><th className={thSx}>Amt</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const milkTot = n(r.milkMorningQty) + n(r.milkEveningQty);
              const isSun = r.weekDay === 'Sun';
              const rowBg = isSun ? 'bg-red-50 dark:bg-red-950/20' : '';
              return (
                <tr key={r.entryDate} className={rowBg}>
                  <td className={`${tdSx} sticky left-0 z-10 text-left font-medium whitespace-nowrap ${isSun ? 'bg-red-50 dark:bg-red-950/20' : 'bg-white dark:bg-slate-900'}`}>{safeFormat(r.entryDate)}</td>
                  <td className={`${tdSx} sticky left-[88px] z-10 ${isSun ? 'bg-red-50 dark:bg-red-950/20 text-red-600 font-semibold' : 'bg-white dark:bg-slate-900'}`}>{r.weekDay}</td>
                  {/* Red Label */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.redLabelQty)||''} onChange={e=>updateCell(i,'redLabelQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-redlabel-${i}`}/></td>
                  <td className={tdRSx}>{n(r.redLabelQty)?rates.redLabel:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.redLabelQty)*rates.redLabel)}</td>
                  {/* Tata Tea */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.tataTeaQty)||''} onChange={e=>updateCell(i,'tataTeaQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-tata-${i}`}/></td>
                  <td className={tdRSx}>{n(r.tataTeaQty)?rates.tataTea:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.tataTeaQty)*rates.tataTea)}</td>
                  {/* Coffee */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.coffeeQty)||''} onChange={e=>updateCell(i,'coffeeQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-coffee-${i}`}/></td>
                  <td className={tdRSx}>{n(r.coffeeQty)?rates.coffee:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.coffeeQty)*rates.coffee)}</td>
                  {/* Sugar */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.sugarQty)||''} onChange={e=>updateCell(i,'sugarQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-sugar-${i}`}/></td>
                  <td className={tdRSx}>{n(r.sugarQty)?rates.sugar:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.sugarQty)*rates.sugar)}</td>
                  {/* Ginger */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.gingerQty)||''} onChange={e=>updateCell(i,'gingerQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-ginger-${i}`}/></td>
                  <td className={tdRSx}>{n(r.gingerQty)?rates.ginger:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.gingerQty)*rates.ginger)}</td>
                  {/* Biscuit */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.biscuitQty)||''} onChange={e=>updateCell(i,'biscuitQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-biscuit-${i}`}/></td>
                  <td className={tdRSx}>{n(r.biscuitQty)?rates.biscuit:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.biscuitQty)*rates.biscuit)}</td>
                  {/* Tea Cup */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.teaCupQty)||''} onChange={e=>updateCell(i,'teaCupQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-teacup-${i}`}/></td>
                  <td className={tdRSx}>{n(r.teaCupQty)?rates.teaCup:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.teaCupQty)*rates.teaCup)}</td>
                  {/* Green Elaychi */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.greenElaychiQty)||''} onChange={e=>updateCell(i,'greenElaychiQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-elaychi-${i}`}/></td>
                  <td className={tdRSx}>{n(r.greenElaychiQty)?rates.greenElaychi:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.greenElaychiQty)*rates.greenElaychi)}</td>
                  {/* Green Tea */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.greenTeaQty)||''} onChange={e=>updateCell(i,'greenTeaQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-greentea-${i}`}/></td>
                  <td className={tdRSx}>{n(r.greenTeaQty)?rates.greenTea:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.greenTeaQty)*rates.greenTea)}</td>
                  {/* Black Salt */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.blackSaltQty)||''} onChange={e=>updateCell(i,'blackSaltQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-blacksalt-${i}`}/></td>
                  <td className={tdRSx}>{n(r.blackSaltQty)?rates.blackSalt:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(n(r.blackSaltQty)*rates.blackSalt)}</td>
                  {/* Milk */}
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.milkMorningQty)||''} onChange={e=>updateCell(i,'milkMorningQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-milk-morning-${i}`}/></td>
                  <td className={tdSx}><input type="number" min="0" step="0.001" className={inputSx} value={n(r.milkEveningQty)||''} onChange={e=>updateCell(i,'milkEveningQty',Number(e.target.value))} onKeyDown={handlePecEnter} data-pec-input disabled={!canEditRow(r)} data-testid={`pec-milk-evening-${i}`}/></td>
                  <td className={tdRSx}>{milkTot||''}</td>
                  <td className={tdRSx}>{milkTot?rates.milk:''}</td>
                  <td className={`${tdRSx} font-medium`}>{fa(milkTot*rates.milk)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td className={`${totSx} sticky left-0 z-10 text-left font-bold`} colSpan={2}>TOTAL</td>
              <td className={totSx}>{fq(totals.redLabel)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.redLabel*rates.redLabel)}</td>
              <td className={totSx}>{fq(totals.tataTea)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.tataTea*rates.tataTea)}</td>
              <td className={totSx}>{fq(totals.coffee)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.coffee*rates.coffee)}</td>
              <td className={totSx}>{fq(totals.sugar)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.sugar*rates.sugar)}</td>
              <td className={totSx}>{fq(totals.ginger)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.ginger*rates.ginger)}</td>
              <td className={totSx}>{fq(totals.biscuit)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.biscuit*rates.biscuit)}</td>
              <td className={totSx}>{fq(totals.teaCup)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.teaCup*rates.teaCup)}</td>
              <td className={totSx}>{fq(totals.greenElaychi)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.greenElaychi*rates.greenElaychi)}</td>
              <td className={totSx}>{fq(totals.greenTea)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.greenTea*rates.greenTea)}</td>
              <td className={totSx}>{fq(totals.blackSalt)}</td><td className={totSx}></td><td className={totRSx}>{fa(totals.blackSalt*rates.blackSalt)}</td>
              <td className={totSx}>{fq(totals.milkMorning)}</td><td className={totSx}>{fq(totals.milkEvening)}</td>
              <td className={totSx}>{fq(totals.milkMorning+totals.milkEvening)}</td><td className={totSx}></td>
              <td className={totRSx}>{fa((totals.milkMorning+totals.milkEvening)*rates.milk)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Additional items (user-added columns) */}
      <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-3" data-testid="panel-pec-custom-items">
        <div className="flex items-end gap-2 flex-wrap">
          <span className="text-sm font-medium mr-2">Additional Items (Lemon etc.)</span>
          <input className="border rounded px-2 py-1 text-xs bg-background w-36" placeholder="Item name" value={newItem.name}
            onChange={e => setNewItem(p => ({ ...p, name: e.target.value }))} disabled={!canEditMonth} data-testid="input-pec-new-item-name" />
          <input className="border rounded px-2 py-1 text-xs bg-background w-20" placeholder="Unit" value={newItem.unit}
            onChange={e => setNewItem(p => ({ ...p, unit: e.target.value }))} disabled={!canEditMonth} data-testid="input-pec-new-item-unit" />
          <input type="number" min="0" step="0.001" className="border rounded px-2 py-1 text-xs bg-background w-24" placeholder="Rate (₹)" value={newItem.rate}
            onChange={e => setNewItem(p => ({ ...p, rate: e.target.value }))} disabled={!canEditMonth} data-testid="input-pec-new-item-rate" />
          <Button size="sm" onClick={addCustomItem} disabled={!canEditMonth} className="h-7 px-3 text-xs gap-1" data-testid="btn-pec-add-item">
            <Plus className="w-3 h-3" /> Add Item
          </Button>
          <span className="text-xs text-muted-foreground">Naya column automatically database me save hota hai. Qty bharke Save dabayein.</span>
        </div>
        {customItems.length > 0 && (
          <div className="overflow-x-auto">
            <table className="border-collapse min-w-max">
              <thead>
                <tr>
                  <th className={thSx} rowSpan={2}>Date</th>
                  {customItems.map(it => (
                    <th key={it.id} className={thSx} colSpan={3}>
                      {it.name} · ₹{it.rate}/{it.unit}
                      {it.active && canEditMonth && (
                        <button type="button" className="ml-2 text-red-600 hover:text-red-800" title="Remove column" onClick={() => removeCustomItem(it)} data-testid={`btn-pec-remove-item-${it.id}`}>
                          <Trash2 className="w-3 h-3 inline" />
                        </button>
                      )}
                    </th>
                  ))}
                </tr>
                <tr>{customItems.map(it => (<Fragment key={it.id}><th className={thSx}>Qty</th><th className={thSx}>Rate</th><th className={thSx}>Amt</th></Fragment>))}</tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.entryDate}>
                    <td className={`${tdSx} text-left whitespace-nowrap`}>{safeFormat(r.entryDate)} {r.weekDay}</td>
                    {customItems.map(it => {
                      const q = cQty(it.id, r.entryDate);
                      const rt = cRate(it, r.entryDate);
                      return (
                        <Fragment key={it.id}>
                          <td className={tdSx}>
                            <input type="number" min="0" step="0.001" className={inputSx} value={customQty[ckey(it.id, r.entryDate)] ?? ''}
                              disabled={!canEditMonth || (!it.active && q === 0)}
                              onChange={e => setCustomQty(p => ({ ...p, [ckey(it.id, r.entryDate)]: e.target.value }))}
                              data-testid={`pec-custom-${it.id}-${i}`} />
                          </td>
                          <td className={tdRSx}>{q ? rt : ''}</td>
                          <td className={`${tdRSx} font-medium`}>{fa(q * rt)}</td>
                        </Fragment>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className={`${totSx} text-left`}>TOTAL</td>
                  {customItems.map(it => { const t = customTotals(it, rows); return (
                    <Fragment key={it.id}><td className={totSx}>{fq(t.qty)}</td><td className={totSx}></td><td className={totRSx}>{fa(t.amt)}</td></Fragment>
                  ); })}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {(() => {
        const mainAmt = totals.redLabel*rates.redLabel + totals.tataTea*rates.tataTea + totals.coffee*rates.coffee + totals.sugar*rates.sugar
          + totals.ginger*rates.ginger + totals.biscuit*rates.biscuit + totals.teaCup*rates.teaCup + totals.greenElaychi*rates.greenElaychi
          + totals.greenTea*rates.greenTea + totals.blackSalt*rates.blackSalt + (totals.milkMorning+totals.milkEvening)*rates.milk;
        const extraAmt = customItems.reduce((s, it) => s + customTotals(it, rows).amt, 0);
        return (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/20 px-3 py-2 text-sm font-semibold flex gap-6 flex-wrap" data-testid="pec-grand-total">
            <span>Main Items: ₹{mainAmt.toFixed(2)}</span>
            <span>Additional Items: ₹{extraAmt.toFixed(2)}</span>
            <span className="text-emerald-700 dark:text-emerald-400">Grand Total: ₹{(mainAmt + extraAmt).toFixed(2)}</span>
          </div>
        );
      })()}
    </div>
  );
}

type PecYearRow = {
  month: number;
  redLabel: number; tataTea: number; coffee: number; sugar: number; ginger: number;
  biscuit: number; teaCup: number; greenElaychi: number; greenTea: number;
  blackSalt: number; milkMorning: number; milkEvening: number;
};

const PEC_ITEMS: { key: keyof PecYearRow; label: string; rate: number }[] = [
  { key: 'redLabel',    label: 'Red Label Tea',  rate: PEC_RATES.redLabel    },
  { key: 'tataTea',     label: 'Tata Tea',       rate: PEC_RATES.tataTea     },
  { key: 'coffee',      label: 'Coffee',         rate: PEC_RATES.coffee      },
  { key: 'sugar',       label: 'Sugar',          rate: PEC_RATES.sugar       },
  { key: 'ginger',      label: 'Ginger',         rate: PEC_RATES.ginger      },
  { key: 'biscuit',     label: 'Biscuit',        rate: PEC_RATES.biscuit     },
  { key: 'teaCup',      label: 'Tea Cup',        rate: PEC_RATES.teaCup      },
  { key: 'greenElaychi',label: 'Green Elaychi',  rate: PEC_RATES.greenElaychi},
  { key: 'greenTea',    label: 'Green Tea',      rate: PEC_RATES.greenTea    },
  { key: 'blackSalt',   label: 'Black Salt',     rate: PEC_RATES.blackSalt   },
];

function PecVentureSummaryTab({ currentYear }: { currentYear: number }) {
  const { toast } = useToast();
  const [summaryYear, setSummaryYear] = useState(currentYear);
  const [selectedMonths, setSelectedMonths] = useState<Set<number>>(new Set(Array.from({length:12},(_,i)=>i+1)));

  const { data: yrData = [], isLoading } = useQuery<PecYearRow[]>({
    queryKey: ['/api/pec-ventures-entries/yearly-summary', summaryYear],
    queryFn: () => fetch(`/api/pec-ventures-entries/yearly-summary?year=${summaryYear}`,{credentials:'include'}).then(r=>r.json()),
  });

  const { data: lunchData = [] } = useQuery<{ month: number; lunchOrder: number; lunchBill: number; lunchTotal: number; dinnerOrder: number; dinnerBill: number; dinnerTotal: number }[]>({
    queryKey: ['/api/pec-ventures-entries/lunch-yearly-summary', summaryYear],
    queryFn: () => fetch(`/api/pec-ventures-entries/lunch-yearly-summary?year=${summaryYear}`,{credentials:'include'}).then(r=>r.json()),
  });
  const { data: dateEntryRates, isLoading: dateEntryRatesLoading, isError: dateEntryRatesError } =
    useDateEntryRates("pec", summaryYear);

  // The API resolves snapshots and effective changes separately for each month.
  const { data: yearRates, isLoading: ratesLoading, isError: ratesError } = useQuery<{ monthly: any[]; default: any }>({
    queryKey: ['/api/pec-ventures-rates', 'year', summaryYear],
    queryFn: async () => {
      const res = await fetch(`/api/pec-ventures-rates?year=${summaryYear}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load PEC rates');
      return res.json();
    },
  });
  const rateMonthMap = new Map<number, PecRateMap>((yearRates?.monthly||[]).map((row:any)=>[row.month, pecRowToRateMap(row)]));
  const defaultRate: PecRateMap = yearRates?.default ? pecRowToRateMap(yearRates.default) : { ...PEC_RATES };
  const rateForMonth = (m: number): PecRateMap => rateMonthMap.get(m) ?? defaultRate;
  const billRateForMonth = (m: number, item: "lunch" | "dinner") =>
    dateEntryRates?.find(row => row.month === m)?.rates[item] ?? DATE_ENTRY_RATE_DEFAULTS.pec[item];

  const { data: customYr = [] } = useQuery<{ itemId: number; name: string; unit: string; month: number; qty: number; amount: number }[]>({
    queryKey: ['/api/pec-custom-items/yearly', summaryYear],
    queryFn: () => fetch(`/api/pec-custom-items/yearly?year=${summaryYear}`,{credentials:'include'}).then(r=>r.ok?r.json():[]),
  });
  const customList = Array.from(new Map(customYr.map(c => [c.itemId, c])).values());
  const customCell = (itemId: number, m: number) => customYr.find(c => c.itemId === itemId && c.month === m);
  const extraAmtMonth = (m: number) => customYr.filter(c => c.month === m).reduce((s, c) => s + c.amount, 0);

  const toggleMonth = (m: number) => setSelectedMonths(prev => {
    const s = new Set(prev); s.has(m) ? s.delete(m) : s.add(m); return s;
  });
  const allSelected = selectedMonths.size === 12;

  const rowsMap = new Map(yrData.map(r => [r.month, r]));
  const lunchMap = new Map(lunchData.map(r => [r.month, r]));
  const filteredMonths = Array.from({length:12},(_,i)=>i+1).filter(m => selectedMonths.has(m));

  const fq = (v: number) => v === 0 ? '' : v % 1 === 0 ? String(v) : v.toFixed(3).replace(/\.?0+$/,'');
  const fa = (v: number) => v === 0 ? '' : '₹'+v.toFixed(2);

  const getMilkQty = (r: PecYearRow) => (r.milkMorning||0) + (r.milkEvening||0);
  const getMilkAmt = (r: PecYearRow) => getMilkQty(r) * rateForMonth(r.month).milk;
  const getRowTotal = (r: PecYearRow) =>
    PEC_ITEMS.reduce((s,c)=>s+(r[c.key]||0)*rateForMonth(r.month)[c.key as keyof PecRateMap], 0) + getMilkAmt(r) + extraAmtMonth(r.month);

  const grandTotQty = (key: keyof PecYearRow) =>
    filteredMonths.reduce((s,m) => s + ((rowsMap.get(m)?.[key] as number)||0), 0);
  const grandTotAmt = (key: keyof PecYearRow) =>
    filteredMonths.reduce((s,m) => { const r=rowsMap.get(m); return s + (r?((r[key] as number)||0)*rateForMonth(m)[key as keyof PecRateMap]:0); }, 0);
  const grandMilkQty = () => filteredMonths.reduce((s,m) => { const r=rowsMap.get(m); return s+(r?(getMilkQty(r)):0); }, 0);
  const grandMilkAmt = () => filteredMonths.reduce((s,m) => { const r=rowsMap.get(m); return s+(r?getMilkQty(r)*rateForMonth(m).milk:0); }, 0);
  const grandTotal = () => filteredMonths.reduce((s,m) => { const r=rowsMap.get(m); return s+(r?getRowTotal(r):extraAmtMonth(m)); }, 0);
  const grandCustomQty = (id: number) => filteredMonths.reduce((s,m) => s + (customCell(id,m)?.qty||0), 0);
  const grandCustomAmt = (id: number) => filteredMonths.reduce((s,m) => s + (customCell(id,m)?.amount||0), 0);
  const grandLunchOrder  = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.lunchOrder||0), 0);
  const grandLunchBill   = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.lunchBill||0), 0);
  const grandLunchAmount = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.lunchBill||0)*billRateForMonth(m, "lunch"), 0);
  const grandLunchTotal  = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.lunchTotal||0), 0);
  const grandDinnerOrder = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.dinnerOrder||0), 0);
  const grandDinnerBill  = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.dinnerBill||0), 0);
  const grandDinnerAmount = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.dinnerBill||0)*billRateForMonth(m, "dinner"), 0);
  const grandDinnerTotal = () => filteredMonths.reduce((s,m) => s + (lunchMap.get(m)?.dinnerTotal||0), 0);

  const thS = "border border-gray-400 bg-blue-900 text-white text-center text-xs font-bold px-2 py-1 whitespace-nowrap";
  const tdS = "border border-gray-300 text-center text-xs px-2 py-1";
  const tdA = "border border-gray-300 text-right text-xs px-2 py-1 text-emerald-700 font-medium";
  const totS = "border border-gray-400 bg-amber-50 text-center text-xs font-bold px-2 py-1";
  const totA = "border border-gray-400 bg-amber-50 text-right text-xs font-bold px-2 py-1 text-emerald-800";
  const thLunch = "border border-gray-400 bg-orange-700 text-white text-center text-xs font-bold px-2 py-1 whitespace-nowrap";
  const tdLunch = "border border-gray-300 text-center text-xs px-2 py-1 text-orange-700 font-medium";
  const thAmt  = "border border-gray-400 bg-teal-800 text-white text-center text-xs font-bold px-2 py-1 whitespace-nowrap";
  const tdAmt  = "border border-gray-300 text-right text-xs px-2 py-1 text-teal-700 font-medium";
  const totAmt = "border border-gray-400 bg-amber-50 text-right text-xs font-bold px-2 py-1 text-teal-800";

  const handleExportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('PEC Ventures Summary');
      const thin = { top:{style:'thin'as const},bottom:{style:'thin'as const},left:{style:'thin'as const},right:{style:'thin'as const} };
      const mkFill = (argb: string) => ({type:'pattern'as const,pattern:'solid'as const,fgColor:{argb}});
      const wFont = {bold:true,color:{argb:'FFFFFFFF'}};

      // Columns: Month | L-Bill | L-Amt | D-Bill | D-Amt | 10×Qty + MilkQty | 10×Amt + MilkAmt | Grand Total
      const allCols = [
        'Month',
        'Lunch Bill Qty Total', 'Lunch Amount (₹)',
        'Dinner Bill Qty Total', 'Dinner Amount (₹)',
        ...PEC_ITEMS.map(c=>c.label+' Qty'), 'Milk Qty (L)',
        ...PEC_ITEMS.map(c=>c.label+' Amt (₹)'), 'Milk Amt (₹)',
        ...customList.flatMap(c=>[`${c.name} Qty (${c.unit})`, `${c.name} Amt (₹)`]),
        'Grand Total (₹)',
      ];

      // Title row
      ws.mergeCells(1,1,1,allCols.length);
      const t=ws.getCell('A1'); t.value=`DJ Hospitality — PEC Ventures Yearly Summary — ${summaryYear}`; t.font={bold:true,size:13,color:{argb:'FFFFFFFF'}}; t.fill=mkFill('FF4F2B91'); t.alignment={horizontal:'center'}; t.border=thin;

      // Header row
      const hdr = ws.addRow(allCols);
      const ORG='FFB45309', BLU='FF1A3A5A', TEA='FF0F766E';
      hdr.eachCell((c:any,col:number)=>{
        const fill = col<=5?ORG:(col<=16?BLU:TEA);
        c.font=wFont; c.fill=mkFill(fill); c.border=thin; c.alignment={horizontal:'center',wrapText:true};
      });
      ws.columns = allCols.map((_,i)=>({width: i===0?16 : i<=4?20 : 15}));
      ws.getRow(2).height = 32;

      // Data rows
      filteredMonths.forEach(m => {
        const r: PecYearRow = rowsMap.get(m) ?? { month:m,redLabel:0,tataTea:0,coffee:0,sugar:0,ginger:0,biscuit:0,teaCup:0,greenElaychi:0,greenTea:0,blackSalt:0,milkMorning:0,milkEvening:0 };
        const ld = lunchMap.get(m);
        const milkQ = getMilkQty(r);
        const lBill = ld?.lunchBill||0; const dBill = ld?.dinnerBill||0;
        const vals = [
          MONTHS[m-1],
          lBill||'', lBill ? lBill*billRateForMonth(m, "lunch") : '',
          dBill||'', dBill ? dBill*billRateForMonth(m, "dinner") : '',
          ...PEC_ITEMS.map(c=>(r[c.key]||0)||''), milkQ||'',
          ...PEC_ITEMS.map(c=>((r[c.key]||0)*rateForMonth(m)[c.key as keyof PecRateMap])||''), (milkQ*rateForMonth(m).milk)||'',
          ...customList.flatMap(c=>[customCell(c.itemId,m)?.qty||'', customCell(c.itemId,m)?.amount||'']),
          getRowTotal(r)||'',
        ];
        const dr = ws.addRow(vals);
        dr.eachCell((c:any,col:number)=>{
          c.border=thin;
          c.alignment={horizontal: col<=5||col===allCols.length?'center':'right'};
          if(col>=2&&col<=5) c.font={color:{argb:'FF92400E'}};
          if(col>=17) c.font={color:{argb:'FF0F766E'}};
        });
      });

      // Grand total row
      const glb=grandLunchBill(), gdb=grandDinnerBill();
      const totVals = [
        'GRAND TOTAL',
        glb||'-', grandLunchAmount()||'-',
        gdb||'-', grandDinnerAmount()||'-',
        ...PEC_ITEMS.map(c=>grandTotQty(c.key)||''), grandMilkQty()||'',
        ...PEC_ITEMS.map(c=>grandTotAmt(c.key)||''), grandMilkAmt()||'',
        ...customList.flatMap(c=>[grandCustomQty(c.itemId)||'', grandCustomAmt(c.itemId)||'']),
        grandTotal()||'',
      ];
      const totRow = ws.addRow(totVals);
      totRow.eachCell((c:any)=>{c.font={bold:true};c.fill=mkFill('FFFFF2CC');c.border=thin;c.alignment={horizontal:'center'};});

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const a = document.createElement('a'); a.href=URL.createObjectURL(blob);
      a.download=`PEC_Ventures_Summary_${summaryYear}.xlsx`; a.click();
    } catch(err:any){ toast({title:'Export Failed',description:err.message,variant:'destructive'}); }
  };

  if (ratesLoading || dateEntryRatesLoading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-blue-500" /></div>;
  if (ratesError || !yearRates || dateEntryRatesError || !dateEntryRates) return <div role="alert">Could not load PEC rates. Please retry before viewing or exporting amounts.</div>;

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-muted-foreground">Year:</span>
          <select value={summaryYear} onChange={e=>setSummaryYear(Number(e.target.value))} className="border border-gray-300 rounded px-2 py-1 text-sm" data-testid="select-pec-summary-year">
            {Array.from({length:6},(_,i)=>currentYear-2+i).map(y=><option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <button onClick={handleExportExcel} className="px-3 py-1.5 border rounded text-xs font-medium flex items-center gap-1 text-green-700 border-green-300 hover:bg-green-50" data-testid="btn-pec-summary-export">
          <FileDown className="w-3.5 h-3.5"/>Export Excel
        </button>
      </div>

      {/* Month filter */}
      <div className="flex flex-wrap gap-1.5 p-3 rounded-lg bg-muted/40 border">
        <span className="text-xs font-semibold text-muted-foreground self-center mr-1">Filter Months:</span>
        <button onClick={()=>setSelectedMonths(allSelected?new Set():new Set(Array.from({length:12},(_,i)=>i+1)))}
          className={`px-2 py-0.5 rounded text-xs font-medium border ${allSelected?'bg-blue-600 text-white border-blue-600':'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
          data-testid="btn-pec-summary-all">
          All
        </button>
        {MONTHS.map((mn,i)=>(
          <button key={i} onClick={()=>toggleMonth(i+1)}
            className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${selectedMonths.has(i+1)?'bg-blue-600 text-white border-blue-600':'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
            data-testid={`btn-pec-month-${i+1}`}>
            {mn.slice(0,3)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-blue-500"/></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="border-collapse min-w-max">
            <thead>
              <tr>
                <th className={thS} rowSpan={2}>Month</th>
                <th className={thLunch} colSpan={4}>🍱 Lunch &amp; Dinner (effective monthly rate)</th>
                <th className={thS} colSpan={11}>Qty (Items)</th>
                <th className={thAmt} colSpan={11}>Amount (₹) (Items)</th>
                {customList.length > 0 && <th className={thLunch} colSpan={customList.length * 2}>Additional Items</th>}
                <th className={thS} rowSpan={2}>Grand Total (Items ₹)</th>
              </tr>
              <tr>
                <th className={thLunch}>Lunch Bill Qty</th><th className={thLunch}>Lunch Amount (₹)</th>
                <th className={thLunch}>Dinner Bill Qty</th><th className={thLunch}>Dinner Amount (₹)</th>
                {PEC_ITEMS.flatMap(c=>[<th key={c.key+'q'} className={thS}>{c.label}</th>])}
                <th className={thS}>Milk (L)</th>
                {PEC_ITEMS.flatMap(c=>[<th key={c.key+'a'} className={thAmt}>{c.label}</th>])}
                <th className={thAmt}>Milk</th>
                {customList.flatMap(c=>[<th key={c.itemId+'cq'} className={thLunch}>{c.name} Qty ({c.unit})</th>, <th key={c.itemId+'ca'} className={thLunch}>{c.name} Amt</th>])}
                             </tr>
                           </thead>
            <tbody>
              {filteredMonths.map(m => {
                const r: PecYearRow = rowsMap.get(m) ?? { month:m, redLabel:0,tataTea:0,coffee:0,sugar:0,ginger:0,biscuit:0,teaCup:0,greenElaychi:0,greenTea:0,blackSalt:0,milkMorning:0,milkEvening:0 };
                const milkQ = getMilkQty(r);
                const ld = lunchMap.get(m);
                return (
                  <tr key={m} className="hover:bg-muted/30">
                    <td className={`${tdS} font-semibold`}>{MONTHS[m-1]}</td>
                    <td className={tdLunch}>{fq(ld?.lunchBill||0)}</td>
                    <td className={tdLunch}>{ld?.lunchBill ? fa(ld.lunchBill*billRateForMonth(m, "lunch")) : ''}</td>
                    <td className={tdLunch}>{fq(ld?.dinnerBill||0)}</td>
                    <td className={tdLunch}>{ld?.dinnerBill ? fa(ld.dinnerBill*billRateForMonth(m, "dinner")) : ''}</td>
                    {PEC_ITEMS.flatMap(c=>[
                      <td key={c.key+'q'} className={tdS}>{fq(r[c.key] as number)}</td>
                    ])}
                    <td className={tdS}>{fq(milkQ)}</td>
                    {PEC_ITEMS.flatMap(c=>[
                      <td key={c.key+'a'} className={tdAmt}>{fa((r[c.key] as number)*rateForMonth(m)[c.key as keyof PecRateMap])}</td>
                    ])}
                    <td className={tdAmt}>{fa(milkQ*rateForMonth(m).milk)}</td>
                    {customList.flatMap(c=>[<td key={c.itemId+'cq'} className={tdS}>{fq(customCell(c.itemId,m)?.qty||0)}</td>, <td key={c.itemId+'ca'} className={tdAmt}>{fa(customCell(c.itemId,m)?.amount||0)}</td>])}
                    <td className={`${tdAmt} font-bold`}>{fa(getRowTotal(r))}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="font-bold">
                <td className={totS}>TOTAL</td>
                <td className={`${totS} text-orange-800`}>{fq(grandLunchBill()) || '-'}</td>
                <td className={`${totS} text-orange-800`}>{grandLunchBill() ? fa(grandLunchAmount()) : '-'}</td>
                <td className={`${totS} text-orange-800`}>{fq(grandDinnerBill()) || '-'}</td>
                <td className={`${totS} text-orange-800`}>{grandDinnerBill() ? fa(grandDinnerAmount()) : '-'}</td>
                {PEC_ITEMS.flatMap(c=>[
                  <td key={c.key+'q'} className={totS}>{fq(grandTotQty(c.key)) || '-'}</td>
                ])}
                <td className={totS}>{fq(grandMilkQty()) || '-'}</td>
                {PEC_ITEMS.flatMap(c=>[
                  <td key={c.key+'a'} className={totAmt}>{fa(grandTotAmt(c.key)) || '-'}</td>
                ])}
                <td className={totAmt}>{fa(grandMilkAmt()) || '-'}</td>
                {customList.flatMap(c=>[<td key={c.itemId+'cq'} className={totS}>{fq(grandCustomQty(c.itemId)) || '-'}</td>, <td key={c.itemId+'ca'} className={totAmt}>{fa(grandCustomAmt(c.itemId)) || '-'}</td>])}
                <td className={`${totAmt} text-sm font-bold`}>{fa(grandTotal()) || '-'}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function PecVenturesForm2Tab({ month, year, loadKey = 0 }: { month: number; year: number; loadKey?: number }) {
  const [activeMeal, setActiveMeal] = useState<'lunch'|'dinner'>('lunch');
  const { data: currentUser } = useCurrentUser();
  const isAdmin = currentUser?.role === 'admin';
  const _now = new Date();
  const isPastMonth = year < _now.getFullYear() || (year === _now.getFullYear() && month < _now.getMonth() + 1);
  const canEdit = isAdmin || !isPastMonth;
  return (
    <div className="space-y-3">
      <div className="flex rounded-lg border overflow-hidden text-sm font-medium w-fit">
        <button
          onClick={() => setActiveMeal('lunch')}
          className={`px-4 py-1.5 transition-colors ${activeMeal==='lunch' ? 'bg-orange-500 text-white' : 'hover:bg-muted text-muted-foreground'}`}
          data-testid="btn-pec-meal-lunch">
          🍱 Lunch
        </button>
        <button
          onClick={() => setActiveMeal('dinner')}
          className={`px-4 py-1.5 transition-colors border-l ${activeMeal==='dinner' ? 'bg-indigo-600 text-white' : 'hover:bg-muted text-muted-foreground'}`}
          data-testid="btn-pec-meal-dinner">
          🍽️ Dinner
        </button>
      </div>
      <UnichemMealSubTab key={`pec-${activeMeal}-${month}-${year}`} month={month} year={year} location="PEC Ventures" mealType={activeMeal} loadKey={loadKey} canEdit={canEdit} />
    </div>
  );
}

// Main Date Entry Tab — with UBL sub-tabs
// ============================================================

const CLIENT_OPTIONS = [
  { value: "dashboard", label: "📊 All Clients Dashboard" },
  { value: "ubl", label: "United Breweries Ltd (UBL)" },
  { value: "unichem", label: "Unichem Laboratories Ltd" },
  { value: "cipla", label: "Cipla Limited" },
  { value: "hul", label: "Hindustan Unilever Limited (HUL)" },
  { value: "pec_ventures", label: "PEC Ventures Private Limited" },
];

export function DateEntryTab() {
  return <DateEntryPrintProvider><DateEntryContent /></DateEntryPrintProvider>;
}

function DateEntryContent() {
  const now = new Date();
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();
  const { tr } = useLang();

  const { data: managedClients = [] } = useClientNames();
  const customClientOptions = useMemo(() => {
    const builtIn = /united breweries|\bubl\b|unichem|cipla|hindustan unilever|\bhul\b|pec ventures/i;
    return managedClients
      .filter(c => !builtIn.test(c.name))
      .map(c => ({ value: `custom_${c.id}`, label: c.name }));
  }, [managedClients]);

  const allowedClients = useMemo(() => {
    if (!currentUser) return [];
    const allOptions = [...CLIENT_OPTIONS, ...customClientOptions];
    return allOptions.filter(o => {
      if (o.value === "dashboard") return currentUser.role === "admin";
      const key = o.value.startsWith("custom_")
        ? customDateEntryPermission(o.value.slice("custom_".length))
        : DATE_ENTRY_CLIENT_PERMISSIONS[o.value];
      return hasPermission(currentUser, key);
    });
  }, [currentUser, customClientOptions]);

  const [selectedClient, setSelectedClient] = useState("");
  const [month, setMonth] = useState(String(now.getMonth() + 1));
  const [year, setYear] = useState(String(now.getFullYear()));
  const [ublSubTab, setUblSubTab] = useState("format1");
  const [unichEmSubTab, setUnichEmSubTab] = useState("unichem_snacks");
  const [loadKey, setLoadKey] = useState(0);
  const [isLoadPending, setIsLoadPending] = useState(false);
  const [rateDialogOpen, setRateDialogOpen] = useState(false);
  const [isUnichemExporting, setIsUnichemExporting] = useState(false);

  const exportUnichemAllLocations = async () => {
    setIsUnichemExporting(true);
    try {
      const selectedMonth = Number(month);
      const selectedYear = Number(year);
      const [data, excel] = await Promise.all([
        loadUnichemExportData(selectedMonth, selectedYear),
        import("exceljs"),
      ]);
      const wb = new excel.default.Workbook();
      createUnichemWorkbook(wb, selectedMonth, selectedYear, data);
      const buffer = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `Unichem_All_Locations_${MONTHS[selectedMonth - 1]}_${selectedYear}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast({ title: "Export failed", description: error instanceof Error ? error.message : "Unable to export Unichem data", variant: "destructive" });
    } finally {
      setIsUnichemExporting(false);
    }
  };

  useEffect(() => {
    if (allowedClients.length > 0 && !allowedClients.find(o => o.value === selectedClient)) {
      setSelectedClient(allowedClients[0].value);
    }
  }, [allowedClients, selectedClient]);

  const handleLoad = () => {
    setIsLoadPending(true);
    setLoadKey(k => k + 1);
    setTimeout(() => setIsLoadPending(false), 1500);
  };

  const years = Array.from({ length: 6 }, (_, i) => String(now.getFullYear() - 2 + i));
  const { label: billingLabel } = getBillingRange(parseInt(month), parseInt(year));
  const periodLabel = useMemo(() => {
    if (selectedClient === "unichem" || selectedClient === "hul" || selectedClient === "pec_ventures" || selectedClient.startsWith("custom_")) {
      const m = parseInt(month); const y = parseInt(year);
      const lastDay = getDaysInMonth(m, y);
      return `1 ${MONTHS[m-1].slice(0,3)} ${y} – ${lastDay} ${MONTHS[m-1].slice(0,3)} ${y}`;
    }
    return billingLabel;
  }, [selectedClient, month, year, billingLabel]);

  if (allowedClients.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center gap-3">
        <div className="text-4xl">🔒</div>
        <p className="text-muted-foreground text-sm">You don't have permission to access Date Entry for any client.</p>
        <p className="text-muted-foreground text-xs">Contact your administrator to request access.</p>
      </div>
    );
  }

  return (
    <div>
      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 mb-5 p-4 rounded-xl bg-muted/40 border">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-muted-foreground shrink-0">Client:</label>
          <Select value={selectedClient} onValueChange={setSelectedClient}>
            <SelectTrigger className="flex-1 sm:w-56 h-10" data-testid="select-date-entry-client"><SelectValue/></SelectTrigger>
            <SelectContent>
              {allowedClients.map(o=>(
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2">
          {selectedClient !== "dashboard" && (
            <div className="flex items-center gap-2 flex-1">
              <label className="text-sm font-medium text-muted-foreground shrink-0">Month:</label>
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger className="flex-1 sm:w-32 h-10" data-testid="select-date-entry-month"><SelectValue/></SelectTrigger>
                <SelectContent>
                  {MONTHS.map((m,i)=>(<SelectItem key={i} value={String(i+1)}>{m}</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex items-center gap-2">
            <label className="text-sm font-medium text-muted-foreground shrink-0">Year:</label>
            <Select value={year} onValueChange={setYear}>
              <SelectTrigger className="w-24 h-10" data-testid="select-date-entry-year"><SelectValue/></SelectTrigger>
              <SelectContent>
                {years.map(y=><SelectItem key={y} value={y}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        {selectedClient !== "dashboard" && (
          <div className="flex items-center gap-2 sm:ml-auto">
            <Badge variant="outline" className="text-xs font-medium bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-700 w-fit hidden sm:flex">
              Period: {periodLabel}
            </Badge>
            <Button
              onClick={handleLoad}
              disabled={isLoadPending}
              className="h-10 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-2"
              data-testid="btn-load-data"
            >
              {isLoadPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {isLoadPending ? "Loading..." : "Load Data"}
            </Button>
          </div>
        )}
        {currentUser?.role === "admin" && (
          <Button type="button" variant="outline" className="h-10 gap-2" onClick={() => setRateDialogOpen(true)}>
            {tr("updateRates")}
          </Button>
        )}
      </div>
      {selectedClient !== "dashboard" && (
        <Badge variant="outline" className="text-xs font-medium bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-700 w-fit mb-3 sm:hidden">
          Period: {periodLabel}
        </Badge>
      )}

      {/* Client-specific content */}
      {selectedClient === "dashboard" && (
        <DateEntryDashboard year={parseInt(year)} />
      )}
      {isManagedRateClient(selectedClient) && currentUser?.role === "admin" &&
        <DateEntryRateEditor client={selectedClient} month={parseInt(month)} year={parseInt(year)} />}
      {selectedClient === "pec_ventures" && currentUser?.role === "admin" &&
        <DateEntryRateEditor client="pec" month={parseInt(month)} year={parseInt(year)} />}
      <RateUpdateDialog open={rateDialogOpen} onOpenChange={setRateDialogOpen} />
      {selectedClient === "ubl" && (
        <Tabs value={ublSubTab} onValueChange={setUblSubTab}>
          <TabsList className="mb-4 flex-wrap h-auto">
            <TabsTrigger value="format1" className="text-xs sm:text-sm" data-testid="tab-ubl-format1">
              Format 1 — Bill Data Sheet
            </TabsTrigger>
            <TabsTrigger value="format2" className="text-xs sm:text-sm" data-testid="tab-ubl-format2">
              Format 2 — Lunch Per Day
            </TabsTrigger>
            <TabsTrigger value="format3" className="text-xs sm:text-sm" data-testid="tab-ubl-format3">
              Format 3 — Bill Data Sheet
            </TabsTrigger>
            <TabsTrigger value="format4" className="text-xs sm:text-sm" data-testid="tab-ubl-format4">
              Format 4 — Manpower
            </TabsTrigger>
            <TabsTrigger value="ubl_summary" className="text-xs sm:text-sm" data-testid="tab-ubl-summary">
              Summary
            </TabsTrigger>
          </TabsList>
          <TabsContent value="format1">
            <div className="mb-2 text-sm text-muted-foreground font-medium">United Breweries Ltd — Food Items Bill Data Sheet (with rates)</div>
            <UblDateEntryTab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="format2">
            <div className="mb-2 text-sm text-muted-foreground font-medium">United Breweries Ltd — Number of Lunch Per Day (Permanent / Casual / Contractual / Canteen)</div>
            <UblLunchEntryTab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="format3">
            <div className="mb-2 text-sm text-muted-foreground font-medium">United Breweries Ltd — Contractor Meals Bill Data Sheet (Contractor Breakfast total feeds Format 1 Cont. Brkft)</div>
            <UblFormat3Tab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="format4">
            <div className="mb-2 text-sm text-muted-foreground font-medium">United Breweries Ltd — Manpower Amount Per Billing Month</div>
            <UblFormat4Tab month={parseInt(month)} year={parseInt(year)}/>
          </TabsContent>
          <TabsContent value="ubl_summary">
            <div className="mb-2 text-sm text-muted-foreground font-medium">UBL — Combined Summary — Format 1 (Bill Data) + Format 2 (Lunch Per Day) — Monthly &amp; Yearly view</div>
            <UblSummaryTab month={parseInt(month)} year={parseInt(year)}/>
          </TabsContent>
        </Tabs>
      )}
      {selectedClient === "unichem" && (
        <Tabs value={unichEmSubTab} onValueChange={setUnichEmSubTab}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={exportUnichemAllLocations} disabled={isUnichemExporting} className="text-green-700 border-green-300 hover:bg-green-50" data-testid="btn-unichem-export-all-locations">
              <FileDown className="w-4 h-4 mr-1" /> {isUnichemExporting ? "Exporting..." : "Export All Locations Excel"}
            </Button>
            <span className="text-xs text-muted-foreground">Exports saved entries only. Save changes before exporting.</span>
          </div>
          <TabsList className="mb-4 flex-wrap h-auto">
            <TabsTrigger value="unichem_snacks" className="text-xs sm:text-sm" data-testid="tab-unichem-snacks">
              Form 1 — Snacks
            </TabsTrigger>
            <TabsTrigger value="unichem_lunch" className="text-xs sm:text-sm" data-testid="tab-unichem-lunch">
              Form 2 — Lunch &amp; Dinner
            </TabsTrigger>
            <TabsTrigger value="unichem_summary" className="text-xs sm:text-sm" data-testid="tab-unichem-summary">
              Summary
            </TabsTrigger>
          </TabsList>
          <TabsContent value="unichem_snacks">
            <div className="mb-2 text-sm text-muted-foreground font-medium">Unichem Laboratories Ltd — Breakfast, Evening Snacks, Night Snacks &amp; Sunday Extra Snacks (1st to last day of month)</div>
            <UnichemSnackTab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="unichem_lunch">
            <div className="mb-2 text-sm text-muted-foreground font-medium">Unichem Laboratories Ltd — Lunch &amp; Dinner per Location (1st to last day of month)</div>
            <UnichemLunchTab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="unichem_summary">
            <div className="mb-2 text-sm text-muted-foreground font-medium">Unichem — Combined Summary — All Locations (Snacks + Lunch + Dinner) — Monthly &amp; Yearly view</div>
            <UnichemSummaryTab month={parseInt(month)} year={parseInt(year)}/>
          </TabsContent>
        </Tabs>
      )}
      {selectedClient === "cipla" && (
        <Tabs defaultValue="cipla_entry">
          <TabsList className="mb-4 flex-wrap h-auto">
            <TabsTrigger value="cipla_entry" className="text-xs sm:text-sm" data-testid="tab-cipla-entry">
              Data Entry
            </TabsTrigger>
            <TabsTrigger value="cipla_summary" className="text-xs sm:text-sm" data-testid="tab-cipla-summary">
              Summary
            </TabsTrigger>
          </TabsList>
          <TabsContent value="cipla_entry">
            <div className="mb-2 text-sm text-muted-foreground font-medium">Cipla Limited — Breakfast / Lunch / Dinner (Coopen / Coin / Sign / Machine)</div>
            <CiplaDateEntryTab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="cipla_summary">
            <div className="mb-2 text-sm text-muted-foreground font-medium">Cipla — Summary — Breakfast / Lunch / Dinner (All Methods Combined) — Monthly &amp; Yearly view</div>
            <CiplaSummaryTab month={parseInt(month)} year={parseInt(year)}/>
          </TabsContent>
        </Tabs>
      )}
      {selectedClient.startsWith("custom_") && (() => {
        const opt = customClientOptions.find(o => o.value === selectedClient);
        if (!opt) return null;
        const isCurrent = parseInt(year) === now.getFullYear() && parseInt(month) === now.getMonth() + 1;
        return (
          <CustomClientFormTab
            key={`${selectedClient}-${loadKey}`}
            clientId={Number(selectedClient.slice(7))}
            clientName={opt.label}
            month={parseInt(month)}
            year={parseInt(year)}
            canEdit={currentUser?.role === "admin" || isCurrent}
            canManageRates={currentUser?.role === "admin"}
          />
        );
      })()}
      {selectedClient === "pec_ventures" && (
        <Tabs defaultValue="pec_form1">
          <TabsList className="mb-4 flex-wrap h-auto">
            <TabsTrigger value="pec_form1" className="text-xs sm:text-sm" data-testid="tab-pec-form1">
              Form 1 — Canteen Expense
            </TabsTrigger>
            <TabsTrigger value="pec_form2" className="text-xs sm:text-sm" data-testid="tab-pec-form2">
              Form 2 — Lunch &amp; Dinner
            </TabsTrigger>
            <TabsTrigger value="pec_summary" className="text-xs sm:text-sm" data-testid="tab-pec-summary">
              Yearly Summary
            </TabsTrigger>
          </TabsList>
          <TabsContent value="pec_form1">
            <div className="mb-2 text-sm text-muted-foreground font-medium">PEC Ventures Private Limited — Canteen Expense Per Day (1st to last day of month)</div>
            <PecVenturesTab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="pec_form2">
            <div className="mb-2 text-sm text-muted-foreground font-medium">PEC Ventures Private Limited — Lunch &amp; Dinner Meal Count (1st to last day of month)</div>
            <PecVenturesForm2Tab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="pec_summary">
            <div className="mb-2 text-sm text-muted-foreground font-medium">PEC Ventures — Year-wise Summary (all 11 items · Qty &amp; Amount · Month filter · Excel export)</div>
            <PecVentureSummaryTab currentYear={parseInt(year)}/>
          </TabsContent>
        </Tabs>
      )}
      {selectedClient === "hul" && (
        <Tabs defaultValue="hul_kpf">
          <TabsList className="mb-4 flex-wrap h-auto">
            <TabsTrigger value="hul_kpf" className="text-xs sm:text-sm" data-testid="tab-hul-kpf">
              KPF
            </TabsTrigger>
            <TabsTrigger value="hul_kpf_exec" className="text-xs sm:text-sm" data-testid="tab-hul-kpf-exec">
              KPF Exec Snacks
            </TabsTrigger>
            <TabsTrigger value="hul_tec" className="text-xs sm:text-sm" data-testid="tab-hul-tec">
              TEC
            </TabsTrigger>
            <TabsTrigger value="hul_special_order" className="text-xs sm:text-sm" data-testid="tab-hul-special-order">
              Special Order
            </TabsTrigger>
            <TabsTrigger value="hul_tec_special_order" className="text-xs sm:text-sm" data-testid="tab-hul-tec-special-order">
              TEC Special Order
            </TabsTrigger>
            <TabsTrigger value="hul_kpf_sugar_supply" className="text-xs sm:text-sm" data-testid="tab-hul-kpf-sugar-supply">
              KPF Sugar Supply
            </TabsTrigger>
            <TabsTrigger value="hul_snack_supply" className="text-xs sm:text-sm" data-testid="tab-hul-snack-supply">
              TEC Snacks Supply
            </TabsTrigger>
            <TabsTrigger value="hul_summary" className="text-xs sm:text-sm" data-testid="tab-hul-summary">
              Summary
            </TabsTrigger>
          </TabsList>
          <TabsContent value="hul_kpf">
            <div className="mb-2 text-sm text-muted-foreground font-medium">Hindustan Unilever Limited — KPF — Meal Charges &amp; Guest Meal Charges (1st to last day of month)</div>
            <HulLocationTab location="KPF" month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="hul_kpf_exec">
            <div className="mb-2 text-sm text-muted-foreground font-medium">HUL KPF — Number of Snacks Per Day For Executives &amp; Managers (1st to last day of month)</div>
            <HulKpfExecSnacksTab month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="hul_tec">
            <div className="mb-2 text-sm text-muted-foreground font-medium">Hindustan Unilever Limited — TEC — Meal Charges &amp; Guest Meal Charges (1st to last day of month)</div>
            <HulLocationTab location="TEC" month={parseInt(month)} year={parseInt(year)} loadKey={loadKey}/>
          </TabsContent>
          <TabsContent value="hul_special_order">
            <div className="mb-2 text-sm text-muted-foreground font-medium">HUL — Special Order Entry (Order Type, Sl. No., Date of Supply, Particulars, Qty, Rate Per Plate, Total)</div>
            <SpecialOrderTab month={parseInt(month)} year={parseInt(year)} apiPath="/api/hul-special-orders" title="HUL — Special Order" splitByCategory />
          </TabsContent>
          <TabsContent value="hul_tec_special_order">
            <div className="mb-2 text-sm text-muted-foreground font-medium">TEC — Special Order Entry (Sl. No., Date of Supply, Particulars, Qty, Rate Per Plate, Total)</div>
            <SpecialOrderTab month={parseInt(month)} year={parseInt(year)} apiPath="/api/tec-special-orders" title="TEC — Special Order" splitByCategory />
          </TabsContent>
          <TabsContent value="hul_kpf_sugar_supply">
            <div className="mb-2 text-sm text-muted-foreground font-medium">KPF Sugar Supply Entry (Sl. No., Date of Supply, Particulars, Qty, Rate Per Plate, Total)</div>
            <SpecialOrderTab month={parseInt(month)} year={parseInt(year)} apiPath="/api/kpf-sugar-supply" title="KPF Sugar Supply" />
          </TabsContent>
          <TabsContent value="hul_snack_supply">
            <HulSnackSupplyTab month={parseInt(month)} year={parseInt(year)}/>
          </TabsContent>
          <TabsContent value="hul_summary">
            <div className="mb-2 text-sm text-muted-foreground font-medium">HUL Combined Summary — KPF, TEC, KPF Exec Snacks (full month data + combined totals)</div>
            <HulSummaryTab month={parseInt(month)} year={parseInt(year)}/>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
