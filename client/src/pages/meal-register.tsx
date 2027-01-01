import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenCheck, ChevronDown, Download, FileUp, Printer, Search, Trash2, UserRoundPlus, UtensilsCrossed } from "lucide-react";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMealRegisterClient } from "@/hooks/use-meal-register-client";
import { useToast } from "@/hooks/use-toast";
import { useLang } from "@/contexts/language-context";
import { apiRequest } from "@/lib/queryClient";
import { calculatePaymentTotals, type PaymentMethod, type PaymentTotals, type PaymentTransaction } from "@/lib/meal-payment-report";
import { addDailyReportSheets, dailyReportCss, dailyReportHtml, makeDailyCanteenReport, saveDailyReportPdf } from "@/lib/meal-register-daily-report";
import { Link } from "wouter";
import {
  addLunch20,
  addLunchDue,
  canteenMealVisibility,
  canteenTime,
  evaluateEntry,
  MEAL_TYPES,
  matchEmployees,
  matchEmployeesByName,
  settleEntry,
  TP_MEAL_CATALOG,
  type MealEntry,
  type MealType,
  type SnackType,
  type TpMealCode,
} from "@shared/meal-register";
import {
  isTpLunchRateCode,
  resolveTpLunchRates,
  TP_LUNCH_RATE_CODES,
  TP_LUNCH_RATE_DEFAULTS,
  type TpLunchRates,
} from "@shared/third-party-lunch-rates";

type Diner = { id: number; dinerCode: string; oldEmployeeId: string; name: string };
type RegisterEntry = MealEntry & { id: number; date: string; oldEmployeeId?: string | null; payments?: PaymentTransaction[] };
type TpEntry = { id: number; date: string; mealCode: TpMealCode; qty: number; unitPrice: number; totalAmount: number; paymentMethod: PaymentMethod | null };
type RegisterData = { entries: RegisterEntry[]; tpEntries: TpEntry[] };
type SnackEntry = { id: number; date: string; dinerCode: string; dinerName: string; snackType: SnackType; amount: number; paymentMethod: PaymentMethod };
type AnonymousBreakfastEntry = { id: number; date: string; amount: number; paymentMethod: PaymentMethod };
type DuplicateError = Error & { entry?: RegisterEntry };
type EntryAction = "settle" | "add_lunch_20" | "add_lunch_due";
type PaymentReportRow = { period: string; permanent: PaymentTotals; thirdParty: PaymentTotals };
type PaymentReport = { rows: PaymentReportRow[]; totals: Omit<PaymentReportRow, "period"> };

function PaymentButtons({ value, onChange }: { value: PaymentMethod | null; onChange: (value: PaymentMethod) => void }) {
  const { tr } = useLang();
  return <div role="group" aria-label={tr("paymentMethod")} className="flex flex-wrap items-center gap-2">
    <span className="text-sm font-semibold">{tr("paymentMethod")}</span>
    {(["cash", "online"] as const).map((method) => (
      <Button key={method} type="button" size="sm" variant={value === method ? "default" : "outline"} aria-pressed={value === method} onClick={() => onChange(method)}>{tr(method)}</Button>
    ))}
  </div>;
}

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function weekdayFor(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day).getDay();
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function formatMoney(value: number) {
  return `₹${Number(value || 0).toFixed(2).replace(/\.00$/, "")}`;
}

export default function MealRegisterPage() {
  const { tr, lang } = useLang();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user, clients, clientsLoading, selectedClient, setSelectedClient, canSelectClient, hasClientAssignment } = useMealRegisterClient();
  const [date, setDate] = useState(() => canteenTime(new Date()).shiftDate);
  const [clock, setClock] = useState(() => new Date());
  const [dinerCode, setDinerCode] = useState("");
  const [employeeNameSearch, setEmployeeNameSearch] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [customMeal, setCustomMeal] = useState<MealType>("Both");
  const [customCash, setCustomCash] = useState("");
  const [anonymousBreakfastAmount, setAnonymousBreakfastAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [tpPaymentMethod, setTpPaymentMethod] = useState<PaymentMethod>("cash");
  const [pendingAction, setPendingAction] = useState<{ entry: RegisterEntry; action: EntryAction } | null>(null);
  const [reportPeriod, setReportPeriod] = useState<"month" | "year">("month");
  const [reportDate, setReportDate] = useState(() => localDateKey());
  const [filter, setFilter] = useState<"all" | "pending">("all");
  const [search, setSearch] = useState("");
  const [duplicate, setDuplicate] = useState<RegisterEntry | null>(null);
  const [confirmEntry, setConfirmEntry] = useState<RegisterEntry | null>(null);
  const [confirmSnack, setConfirmSnack] = useState<SnackEntry | null>(null);
  const [tapQty, setTapQty] = useState(1);
  const [showAllMenu, setShowAllMenu] = useState(false);
  const [confirmClearTp, setConfirmClearTp] = useState(false);
  const [tpRateDialogOpen, setTpRateDialogOpen] = useState(false);
  const [tpRateEffectiveFrom, setTpRateEffectiveFrom] = useState(() => canteenTime(new Date()).date);
  const [tpRateDraft, setTpRateDraft] = useState<TpLunchRates>({ ...TP_LUNCH_RATE_DEFAULTS });
  const dinerCodeRef = useRef<HTMLInputElement>(null);
  const legacyFileRef = useRef<HTMLInputElement>(null);
  const currentTime = canteenTime(clock);
  const today = currentTime.date;
  const isAdmin = user?.role === "admin";
  const { regular: showRegular, evening: showEvening, night: showNight } = canteenMealVisibility(isAdmin, currentTime.period);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 10000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (user && !isAdmin && currentTime.period === "night") setDate(currentTime.shiftDate);
  }, [user, isAdmin, currentTime.period, currentTime.shiftDate]);

  const dinersQuery = useQuery({
    queryKey: ["/api/meal-diners", selectedClient, { active: "true" }],
    queryFn: async () => (await apiRequest("GET", `/api/meal-diners?active=true&clientName=${encodeURIComponent(selectedClient)}`)).json() as Promise<Diner[]>,
    enabled: !!selectedClient,
  });
  const registerQuery = useQuery({
    queryKey: ["/api/meal-register", date, selectedClient],
    queryFn: async () => (await apiRequest("GET", `/api/meal-register?date=${encodeURIComponent(date)}&clientName=${encodeURIComponent(selectedClient)}`)).json() as Promise<RegisterData>,
    enabled: !!selectedClient,
  });
  const snackQuery = useQuery({
    queryKey: ["/api/meal-register/snacks", date, selectedClient],
    queryFn: async () => (await apiRequest("GET", `/api/meal-register/snacks?date=${encodeURIComponent(date)}&clientName=${encodeURIComponent(selectedClient)}`)).json() as Promise<SnackEntry[]>,
    enabled: !!selectedClient,
  });
  const anonymousBreakfastQuery = useQuery({
    queryKey: ["/api/meal-register/anonymous-breakfast", date, selectedClient],
    queryFn: async () => (await apiRequest("GET", `/api/meal-register/anonymous-breakfast?date=${encodeURIComponent(date)}&clientName=${encodeURIComponent(selectedClient)}`)).json() as Promise<AnonymousBreakfastEntry[]>,
    enabled: !!selectedClient,
  });
  const paymentReportQuery = useQuery({
    queryKey: ["/api/meal-register/payment-report", selectedClient, reportPeriod, reportDate],
    queryFn: async () => {
      const params = new URLSearchParams({ clientName: selectedClient, period: reportPeriod, date: reportDate });
      return (await apiRequest("GET", `/api/meal-register/payment-report?${params}`)).json() as Promise<PaymentReport>;
    },
    enabled: !!selectedClient && !!reportDate,
  });
  const tpRatesQuery = useQuery({
    queryKey: ["/api/meal-register/tp-rates"],
    queryFn: async () => (await apiRequest("GET", "/api/meal-register/tp-rates")).json() as Promise<{ effectiveFrom: string; rates: TpLunchRates }[]>,
  });
  const tpLunchRates = resolveTpLunchRates(date, tpRatesQuery.data);
  const entries = registerQuery.data?.entries || [];
  const tpEntries = registerQuery.data?.tpEntries || [];
  const snacks = snackQuery.data ?? [];
  const eveningDiners = new Set(snacks.filter((entry) => entry.snackType === "evening").map((entry) => entry.dinerCode));
  const diners = dinersQuery.data || [];
  const employeeMatches = dinerCode.trim()
    ? matchEmployees(diners, dinerCode)
    : matchEmployeesByName(diners, employeeNameSearch);
  const matchedEmployee = employeeMatches.find((employee) => employee.id === selectedEmployeeId)
    ?? (employeeMatches.length === 1 ? employeeMatches[0] : undefined);
  useEffect(() => {
    setDinerCode("");
    setEmployeeNameSearch("");
    setSelectedEmployeeId(null);
    setPaymentMethod("cash");
    setTpPaymentMethod("cash");
  }, [selectedClient]);
  const weekday = weekdayFor(date);
  const locale = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-BD" : "en";
  const weekdayName = new Date(2025, 0, 5 + weekday).toLocaleDateString(locale, { weekday: "long" });
  const weekdayShort = new Date(2025, 0, 5 + weekday).toLocaleDateString(locale, { weekday: "short" });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["/api/meal-register", date, selectedClient] });
    qc.invalidateQueries({ queryKey: ["/api/meal-register/snacks", date, selectedClient] });
    qc.invalidateQueries({ queryKey: ["/api/meal-register/anonymous-breakfast", date, selectedClient] });
    qc.invalidateQueries({ queryKey: ["/api/meal-register/payment-report", selectedClient] });
  };
  const tpInvalidate = invalidate;

  const entryMutation = useMutation({
    mutationFn: async ({ mealType, cash, method }: { mealType: MealType; cash: number; method: PaymentMethod | null }) => {
      if (!matchedEmployee) throw new Error(employeeMatches.length > 1 ? tr("selectEmployeeMatch") : tr("dinerNotFoundForClient"));
      const response = await fetch("/api/meal-register/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ date, dinerCode: matchedEmployee.dinerCode, mealType, cash, paymentMethod: method, clientName: selectedClient }),
      });
      const data = await response.json();
      if (response.status === 409) throw Object.assign(new Error(data.message), { entry: data.entry as RegisterEntry });
      if (response.status === 404) throw new Error(tr("dinerNotFoundForClient"));
      if (!response.ok) throw new Error(data.message || response.statusText);
      return data as RegisterEntry;
    },
    onSuccess: (entry) => {
      toast({ title: `${entry.dinerCode} · ${evaluateEntry(entry).statusLabel}` });
      setDinerCode("");
      setEmployeeNameSearch("");
      setSelectedEmployeeId(null);
      setPaymentMethod("cash");
      setCustomCash("");
      dinerCodeRef.current?.focus();
      invalidate();
    },
    onError: (error: DuplicateError) => {
      if (error.entry) setDuplicate(error.entry);
      else toast({ title: error.message, variant: "destructive" });
    },
  });
  const actionMutation = useMutation({
    mutationFn: async ({ id, action, method }: { id: number; action: EntryAction; method?: PaymentMethod }) =>
      apiRequest("PATCH", `/api/meal-register/entries/${id}/action`, { action, paymentMethod: method, clientName: selectedClient }),
    onSuccess: () => { setDuplicate(null); setPendingAction(null); invalidate(); },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const deleteEntryMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/meal-register/entries/${id}?clientName=${encodeURIComponent(selectedClient)}`),
    onSuccess: () => { setConfirmEntry(null); invalidate(); },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const tpAddMutation = useMutation({
    mutationFn: ({ mealCode, qty, method }: { mealCode: TpMealCode; qty: number; method: PaymentMethod }) =>
      apiRequest("POST", "/api/meal-register/tp-entries", { date, mealCode, qty, paymentMethod: method, clientName: selectedClient }),
    onSuccess: () => { setTpPaymentMethod("cash"); invalidate(); },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const snackMutation = useMutation({
    mutationFn: async (snackType: SnackType) => {
      if (!matchedEmployee) throw new Error(employeeMatches.length > 1 ? tr("selectEmployeeMatch") : tr("dinerNotFoundForClient"));
      if (snackQuery.isLoading || snackQuery.isError) throw new Error("Could not verify existing snack entries");
      const snackDate = !isAdmin && snackType === "night" ? currentTime.shiftDate : date;
      if (snackDate !== date) {
        setDate(snackDate);
        throw new Error(`Select shift date ${snackDate} before adding night snacks`);
      }
      const response = await fetch("/api/meal-register/snacks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ date: snackDate, dinerCode: matchedEmployee.dinerCode, snackType, paymentMethod, clientName: selectedClient }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || response.statusText);
      return data;
    },
    onSuccess: () => {
      setDinerCode("");
      setEmployeeNameSearch("");
      setSelectedEmployeeId(null);
      setPaymentMethod("cash");
      dinerCodeRef.current?.focus();
      invalidate();
    },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const deleteSnackMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/meal-register/snacks/${id}?clientName=${encodeURIComponent(selectedClient)}`),
    onSuccess: () => { setConfirmSnack(null); invalidate(); },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const anonymousBreakfastMutation = useMutation({
    mutationFn: async () => {
      const amount = Number(anonymousBreakfastAmount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) throw new Error(tr("paymentAmount"));
      if (!paymentMethod) throw new Error(tr("selectPaymentMethod"));
      return apiRequest("POST", "/api/meal-register/anonymous-breakfast", {
        date, amount, paymentMethod, clientName: selectedClient,
      });
    },
    onSuccess: () => { setAnonymousBreakfastAmount(""); invalidate(); },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const deleteAnonymousBreakfastMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/meal-register/anonymous-breakfast/${id}?clientName=${encodeURIComponent(selectedClient)}`),
    onSuccess: invalidate,
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const tpDeleteMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/meal-register/tp-entries/${id}?clientName=${encodeURIComponent(selectedClient)}`),
    onSuccess: tpInvalidate,
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const tpClearMutation = useMutation({
    mutationFn: () => apiRequest("DELETE", `/api/meal-register/tp-entries?date=${encodeURIComponent(date)}&clientName=${encodeURIComponent(selectedClient)}`),
    onSuccess: () => { setConfirmClearTp(false); invalidate(); },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const tpRateMutation = useMutation({
    mutationFn: () => apiRequest("PUT", "/api/meal-register/tp-rates", {
      effectiveFrom: tpRateEffectiveFrom,
      rates: tpRateDraft,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/meal-register/tp-rates"] });
      setTpRateDialogOpen(false);
      toast({ title: "Third-party lunch rates saved" });
    },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });

  const permanentStats = useMemo(() => entries.reduce((stats, item) => {
    const evaluated = evaluateEntry(item);
    if (item.mealType === "BF" || item.mealType === "Both") stats.bfCount++;
    if (item.mealType === "Lunch" || item.mealType === "Both") stats.lunchCount++;
    stats.due += evaluated.activeDue;
    stats.returnAmount += evaluated.activeReturn;
    stats.net += evaluated.netPaid;
    stats.pending += evaluated.activeDue > 0 || evaluated.activeReturn > 0 ? 1 : 0;
    stats.bfAmount += evaluated.bfPaidAmt;
    stats.lunchAmount += evaluated.lunchPaidAmt;
    stats.morningCash += Number(item.morningCash);
    stats.lunchCash += Number(item.lunchCash);
    return stats;
  }, { bfCount: 0, lunchCount: 0, bfAmount: 0, lunchAmount: 0, morningCash: 0, lunchCash: 0, due: 0, returnAmount: 0, net: 0, pending: 0 }), [entries]);
  const thirdPartyStats = useMemo(() => {
    const totals = Object.fromEntries(Object.keys(TP_MEAL_CATALOG).map((code) => [code, { qty: 0, amount: 0 }])) as Record<TpMealCode, { qty: number; amount: number }>;
    tpEntries.forEach((entry) => {
      totals[entry.mealCode].qty += Number(entry.qty);
      totals[entry.mealCode].amount += Number(entry.totalAmount);
    });
    return {
      totals,
      breakfastCount: totals.TP_BF.qty,
      lunchCount: Object.entries(totals).filter(([code]) => code !== "TP_BF" && code !== "TP_SNACK").reduce((sum, [, value]) => sum + value.qty, 0),
      lunchAmount: Object.entries(totals).filter(([code]) => code !== "TP_BF" && code !== "TP_SNACK").reduce((sum, [, value]) => sum + value.amount, 0),
      amount: Object.values(totals).reduce((sum, value) => sum + value.amount, 0),
    };
  }, [tpEntries]);
  const snackTotal = snacks.reduce((sum, entry) => sum + entry.amount, 0);
  const anonymousBreakfastEntries = anonymousBreakfastQuery.data ?? [];
  const anonymousBreakfastTotal = anonymousBreakfastEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const permanentNetTotal = permanentStats.net + snackTotal + anonymousBreakfastTotal;
  const permanentPayments = calculatePaymentTotals([...entries.map((entry) => ({
    net: evaluateEntry(entry).netPaid,
    payments: entry.payments ?? [],
  })), ...snacks.map((entry) => ({ net: entry.amount, payments: [{ paymentMethod: entry.paymentMethod, amount: entry.amount }] })),
  ...anonymousBreakfastEntries.map((entry) => ({ net: entry.amount, payments: [{ paymentMethod: entry.paymentMethod, amount: entry.amount }] }))]);
  const thirdPartyPayments = calculatePaymentTotals(tpEntries.map((entry) => ({
    net: Number(entry.totalAmount),
    payments: [{ paymentMethod: entry.paymentMethod, amount: Number(entry.totalAmount) }],
  })));
  const paymentBreakdown = (totals: PaymentTotals) =>
    `${tr("cash")}: ${formatMoney(totals.cash)} · ${tr("online")}: ${formatMoney(totals.online)} · ${tr("unknownPayment")}: ${formatMoney(totals.unknown)}`;
  const filteredEntries = useMemo(() => entries.filter((entry) => {
    const evaluated = evaluateEntry(entry);
    const isPending = evaluated.activeDue > 0 || evaluated.activeReturn > 0;
    const matchesSearch = `${entry.dinerCode} ${entry.oldEmployeeId ?? ""} ${entry.dinerName}`.toLowerCase().includes(search.trim().toLowerCase());
    return matchesSearch && (filter === "all" || isPending);
  }), [entries, filter, search]);
  const addEntry = (mealType: MealType, cash: number) => {
    if (!selectedClient) {
      toast({ title: tr("clientRequired"), variant: "destructive" });
      return;
    }
    if (!dinerCode.trim() && !employeeNameSearch.trim()) {
      toast({ title: tr("dinerCode"), variant: "destructive" });
      return;
    }
    if (!Number.isFinite(cash) || cash < 0 || cash > 100000) {
      toast({ title: tr("cash"), variant: "destructive" });
      return;
    }
    if (cash > 0 && !paymentMethod) {
      toast({ title: tr("selectPaymentMethod"), variant: "destructive" });
      return;
    }
    entryMutation.mutate({ mealType, cash, method: paymentMethod });
  };
  const onCodeChange = (value: string) => {
    setDinerCode(value);
    setEmployeeNameSearch("");
    setSelectedEmployeeId(null);
  };
  const onEmployeeNameSearchChange = (value: string) => {
    setEmployeeNameSearch(value);
    setDinerCode("");
    setSelectedEmployeeId(null);
  };
  const applyAction = (entry: RegisterEntry, action: EntryAction) => {
    if (action === "add_lunch_due") actionMutation.mutate({ id: entry.id, action });
    else {
      setDuplicate(null);
      setPendingAction({ entry, action });
    }
  };
  const openTpRateDialog = () => {
    const effectiveFrom = canteenTime(new Date()).date;
    setTpRateEffectiveFrom(effectiveFrom);
    setTpRateDraft(resolveTpLunchRates(effectiveFrom, tpRatesQuery.data));
    setTpRateDialogOpen(true);
  };

  const dailyReport = useMemo(() => makeDailyCanteenReport(selectedClient, date, entries, snacks, tpEntries, anonymousBreakfastEntries), [selectedClient, date, entries, snacks, tpEntries, anonymousBreakfastEntries]);
  const reportReady = !!selectedClient && !!date && registerQuery.isSuccess && !registerQuery.isFetching && snackQuery.isSuccess && !snackQuery.isFetching && anonymousBreakfastQuery.isSuccess && !anonymousBreakfastQuery.isFetching;
  const exportExcel = async () => {
    try {
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      addDailyReportSheets(workbook, dailyReport);
      const buffer = await workbook.xlsx.writeBuffer();
      const clientFilePart = selectedClient.replace(/[^A-Za-z0-9_-]+/g, "_");
      downloadBlob(new Blob([new Uint8Array(buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Canteen_Register_${clientFilePart}_${date}.xlsx`);
    } catch (error) {
      toast({ title: tr("exportExcel"), description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    }
  };
  const exportPdf = async () => {
    try {
      await saveDailyReportPdf(dailyReport, `Canteen_Register_${date}.pdf`);
    } catch (error) {
      toast({ title: tr("exportPdf"), description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    }
  };
  const printDailyReport = () => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast({ title: tr("printA4"), description: "Allow pop-ups to print the report.", variant: "destructive" });
      return;
    }
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><title>Canteen Register</title><style>${dailyReportCss}</style></head><body>${dailyReportHtml(dailyReport)}</body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };
  const exportPaymentReport = async (format: "excel" | "pdf") => {
    const report = paymentReportQuery.data;
    if (!report) return;
    const title = `${reportPeriod === "month" ? tr("monthlyReport") : tr("yearlyReport")} ${tr("paymentReport")} · ${reportPeriod === "month" ? reportDate.slice(0, 7) : reportDate.slice(0, 4)}`;
    const rows = [...report.rows, { period: tr("reportTotal"), ...report.totals }];
    try {
      if (format === "excel") {
        const ExcelJS = (await import("exceljs")).default;
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet("Payment Report");
        sheet.addRow([title, selectedClient]);
        sheet.addRow([tr("reportPeriod"), "Permanent Cash", "Permanent Online", "Permanent Unknown", "Third Party Cash", "Third Party Online", "Third Party Unknown", tr("reportTotal")]);
        rows.forEach((row) => sheet.addRow([
          row.period, row.permanent.cash, row.permanent.online, row.permanent.unknown,
          row.thirdParty.cash, row.thirdParty.online, row.thirdParty.unknown,
          row.permanent.cash + row.permanent.online + row.permanent.unknown + row.thirdParty.cash + row.thirdParty.online + row.thirdParty.unknown,
        ]));
        const buffer = await workbook.xlsx.writeBuffer();
        downloadBlob(new Blob([new Uint8Array(buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Payment_Report_${reportDate}.xlsx`);
      } else {
        const { jsPDF } = await import("jspdf");
        const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
        doc.setFontSize(12);
        doc.text(title, 10, 12);
        doc.setFontSize(9);
        doc.text(selectedClient, 10, 18);
        let y = 27;
        const headings = ["Period", "Perm Cash", "Perm Online", "Perm Unknown", "TP Cash", "TP Online", "TP Unknown", "Total"];
        const x = [10, 44, 78, 114, 152, 184, 218, 255];
        const header = () => headings.forEach((heading, index) => doc.text(heading, x[index], y));
        header();
        y += 6;
        rows.forEach((row) => {
          if (y > 195) { doc.addPage(); y = 12; header(); y += 6; }
          const cells = [row.period, row.permanent.cash, row.permanent.online, row.permanent.unknown, row.thirdParty.cash, row.thirdParty.online, row.thirdParty.unknown,
            row.permanent.cash + row.permanent.online + row.permanent.unknown + row.thirdParty.cash + row.thirdParty.online + row.thirdParty.unknown];
          cells.forEach((cell, index) => doc.text(typeof cell === "number" ? cell.toFixed(2) : cell, x[index], y));
          y += 6;
        });
        doc.save(`Payment_Report_${reportDate}.pdf`);
      }
    } catch (error) {
      toast({ title: tr(format === "excel" ? "exportExcel" : "exportPdf"), description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    }
  };
  const importLegacy = async (file?: File) => {
    if (!file) return;
    try {
      const data: unknown = JSON.parse(await file.text());
      if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error(tr("importLegacy"));
      const response = await apiRequest("POST", "/api/meal-register/import-legacy", { ...data, clientName: selectedClient });
      const counts = await response.json();
      toast({
        title: tr("importLegacyComplete"),
        description: `${tr("created")}: ${counts.diners.created} · ${tr("updated")}: ${counts.diners.updated} · ${tr("skipped")}: ${counts.diners.skipped}; entries ${counts.entries.imported}/${counts.entries.skipped}; third party ${counts.tpEntries.imported}/${counts.tpEntries.skipped}`,
      });
      invalidate();
      qc.invalidateQueries({ queryKey: ["/api/meal-diners"] });
    } catch (error) {
      toast({ title: tr("importLegacy"), description: error instanceof Error ? error.message : "Invalid backup", variant: "destructive" });
    } finally {
      if (legacyFileRef.current) legacyFileRef.current.value = "";
    }
  };

  const cards = [
    { title: tr("breakfastStat"), value: `${permanentStats.bfCount + thirdPartyStats.breakfastCount} ${tr("count")} · ${formatMoney(permanentStats.bfAmount + anonymousBreakfastTotal + thirdPartyStats.totals.TP_BF.amount)}`, detail: `Perm: ${permanentStats.bfCount} (${formatMoney(permanentStats.bfAmount + anonymousBreakfastTotal)}) + TP: ${thirdPartyStats.breakfastCount} (${formatMoney(thirdPartyStats.totals.TP_BF.amount)})`, color: "border-emerald-200 text-emerald-800", badge: "bg-emerald-100 text-emerald-800" },
    { title: tr("lunchStat"), value: `${permanentStats.lunchCount + thirdPartyStats.lunchCount} ${tr("count")} · ${formatMoney(permanentStats.lunchAmount + thirdPartyStats.lunchAmount)}`, detail: `Perm: ${permanentStats.lunchCount} (${formatMoney(permanentStats.lunchAmount)}) + TP: ${thirdPartyStats.lunchCount} (${formatMoney(thirdPartyStats.lunchAmount)})`, color: "border-indigo-200 text-indigo-800", badge: "bg-indigo-100 text-indigo-800" },
    { title: tr("pendingDue"), value: `${formatMoney(permanentStats.due)} (${permanentStats.pending})`, detail: `${tr("pendingReturn")}: ${formatMoney(permanentStats.returnAmount)}`, color: "border-amber-300 bg-amber-50 text-amber-900", badge: "bg-amber-100 text-amber-900" },
    { title: tr("netStat"), value: `${tr("netStat")}: ${formatMoney(permanentNetTotal)} Perm`, detail: `${formatMoney(thirdPartyStats.amount)} TP · Morn ${formatMoney(permanentStats.morningCash)} · Lunch ${formatMoney(permanentStats.lunchCash)}`, color: "border-slate-200 text-blue-800", badge: "bg-slate-100 text-slate-700" },
    { title: tr("netCollection"), value: formatMoney(permanentNetTotal + thirdPartyStats.amount), detail: `${permanentStats.bfCount + permanentStats.lunchCount + snacks.length + thirdPartyStats.breakfastCount + thirdPartyStats.lunchCount + thirdPartyStats.totals.TP_SNACK.qty} ${tr("count")} · Perm + TP`, color: "border-slate-900 bg-slate-900 text-emerald-400", badge: "bg-amber-500/20 text-amber-300" },
  ];

  return (
    <Layout>
      <div className="meal-register-print space-y-4">
        <style>{`@page{size:A4 portrait;margin:8mm}@media print{body *{visibility:hidden!important}.meal-register-print,.meal-register-print *{visibility:visible!important}.meal-register-print{position:absolute;left:0;top:0;width:100%;max-width:none!important;padding:0!important}.meal-register-print .no-print{display:none!important}.meal-register-print table{border-collapse:collapse;width:100%}.meal-register-print th,.meal-register-print td{border:1px solid #64748b;padding:4px;font-size:8pt}.meal-register-print tr{break-inside:avoid}.meal-register-print .print-card{break-inside:avoid}}`}</style>
        <header className="flex flex-col gap-4 rounded-2xl bg-slate-900 p-4 text-white shadow-md sm:p-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-xl font-black text-slate-950 shadow-inner">₹</div>
            <div>
              <h1 className="flex flex-wrap items-center gap-2 text-lg font-bold tracking-tight sm:text-xl">{tr("canteenRegister")}<span className="rounded-full border border-emerald-500/40 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">{weekdayName}</span></h1>
              <p className="text-xs text-slate-300">{selectedClient || tr("selectClient")} · BF ₹5 · Lunch ₹20 · Both ₹25</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canSelectClient ? (
              <div className="min-w-52 space-y-1">
                <Label htmlFor="meal-register-client" className="text-xs text-slate-300">{tr("selectClient")}</Label>
                <select id="meal-register-client" value={selectedClient} disabled={clientsLoading} onChange={(event) => setSelectedClient(event.target.value)} className="h-10 w-full rounded-md border border-slate-600 bg-slate-800 px-3 text-sm text-white">
                  <option value="">{tr("selectClient")}</option>
                  {clients.map((client) => <option key={client.id} value={client.name}>{client.name}</option>)}
                </select>
              </div>
            ) : <div className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm"><span className="text-slate-300">{tr("selectClient")}: </span><strong>{selectedClient || "—"}</strong></div>}
            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5">
              <Label htmlFor="register-date" className="text-xs font-medium text-slate-300">{tr("date")}</Label>
              <Input id="register-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="no-print h-8 w-auto border-0 bg-transparent px-1 text-sm font-semibold text-white [color-scheme:dark]" />
            </div>
            <div className="no-print flex flex-wrap gap-2">
              <Button disabled={!reportReady} className="border-0 bg-emerald-600 text-white hover:bg-emerald-500" onClick={exportExcel}><Download className="mr-2 h-4 w-4" />{tr("exportExcel")}</Button>
              <Button disabled={!reportReady} className="border-0 bg-rose-600 text-white hover:bg-rose-500" onClick={exportPdf}><Download className="mr-2 h-4 w-4" />{tr("exportPdf")}</Button>
              <Button disabled={!reportReady} className="border-0 bg-blue-600 text-white hover:bg-blue-500" onClick={printDailyReport}><Printer className="mr-2 h-4 w-4" />{tr("printA4")}</Button>
            </div>
            {user?.role === "admin" && (
              <>
                <input ref={legacyFileRef} type="file" accept=".json,application/json" className="hidden" onChange={(event) => void importLegacy(event.target.files?.[0])} />
                <Button disabled={!selectedClient} className="no-print border-amber-500 bg-slate-800 text-amber-300 hover:bg-slate-700" variant="outline" onClick={() => legacyFileRef.current?.click()}><FileUp className="mr-2 h-4 w-4" />{tr("importLegacy")}</Button>
              </>
            )}
          </div>
          </header>
        {!selectedClient && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">{hasClientAssignment ? tr("clientRequired") : tr("clientAssignmentMissing")}</div>}
        {date !== today && !(currentTime.period === "night" && date === currentTime.shiftDate) && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-800">{tr("selectedDateWarning")} {date}</div>}
        {selectedClient && snackQuery.isError && <div role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{snackQuery.error.message}</div>}
        {selectedClient && registerQuery.isError && <div role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{registerQuery.error.message}</div>}

        {snackQuery.isSuccess && <section className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
          {cards.map((card, index) => <Card key={card.title} className={`rounded-xl border-2 shadow-sm ${card.color}`}>
            <CardHeader className="flex-row items-center justify-between space-y-0 p-3 pb-1">
              <CardTitle className={`text-[11px] font-bold uppercase ${index === 4 ? "text-amber-300" : ""}`}>{card.title}</CardTitle>
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${card.badge}`}>{index < 2 ? (index === 0 ? "BF" : "LUNCH") : index === 4 ? "₹" : "TOTAL"}</span>
            </CardHeader>
            <CardContent className="p-3 pt-0">
              <div className={`text-xl font-extrabold ${index === 4 ? "text-emerald-400" : ""}`}>{card.value}</div>
              <p className={`mt-1 text-[11px] ${index === 4 ? "text-slate-300" : "text-slate-600"}`}>{card.detail}</p>
            </CardContent>
          </Card>)}
        </section>}

        <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-12">
          <section className="min-w-0 space-y-4 xl:col-span-7">
        <Card className="no-print overflow-hidden border-2 border-blue-200 shadow-sm">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-blue-100 bg-blue-50 p-3">
            <CardTitle className="flex items-center gap-2 text-sm font-extrabold text-slate-900"><span className="rounded-md bg-blue-600 px-2 py-0.5 text-[11px] text-white">PERMANENT</span><BookOpenCheck className="h-4 w-4 text-blue-700" />{tr("quickEntry")}</CardTitle>
            <Link href={`/meal-diners${selectedClient ? `?clientName=${encodeURIComponent(selectedClient)}` : ""}`} className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100">
              <UserRoundPlus className="h-3.5 w-3.5" />{tr("manageDiners")}
            </Link>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1"><Label htmlFor="quick-diner-code">{tr("employeeId")}</Label><Input ref={dinerCodeRef} id="quick-diner-code" inputMode="numeric" list="meal-diner-options" value={dinerCode} onChange={(event) => onCodeChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (!selectedClient || entryMutation.isPending || snackMutation.isPending) return; if (showRegular) addEntry("Both", 25); else snackMutation.mutate(currentTime.period === "night" ? "night" : "evening"); } }} placeholder={tr("dinerCodePlaceholder")} autoComplete="off" className="uppercase" /><datalist id="meal-diner-options">{diners.map (diner => <option key={diner.id} value={diner.dinerCode}>{diner.name}</option>)}</datalist>{matchedEmployee && <p className="text-xs">{matchedEmployee.name} · {tr("employeeId")}: {matchedEmployee.dinerCode}</p>}{matchedEmployee && showNight && eveningDiners.has(matchedEmployee.dinerCode) && <p role="status" className="font-bold text-red-700">{tr("bothSnacksWarning")}</p>}{employeeMatches.length > 1 && <div className="space-y-1"><p className="text-xs text-amber-700">{tr("selectEmployeeMatch")}</p>{employeeMatches.map((employee) => <Button key={employee.id} type="button" size="sm" variant={employee.id === matchedEmployee?.id ? "default" : "outline"} onClick={() => setSelectedEmployeeId(employee.id)}>{employee.dinerCode} · {employee.name} {employee.oldEmployeeId && `(${employee.oldEmployeeId})`}</Button>)}</div>}</div>
              <div className="min-w-0 space-y-1"><Label htmlFor="quick-diner-name">{tr("employeeName")}</Label><Input id="quick-diner-name" value={employeeNameSearch} onChange={(event) => onEmployeeNameSearchChange(event.target.value)} placeholder={tr("searchDiners")} autoComplete="off" className="md:text-base" /></div>
              {showRegular && <div className="flex min-w-0 flex-wrap items-end gap-2 sm:col-span-2">
                <div className="min-w-[10rem] flex-1 space-y-1"><Label htmlFor="custom-meal">{tr("mealType")}</Label><select id="custom-meal" value={customMeal} onChange={(event) => setCustomMeal(event.target.value as MealType)} className="h-10 w-full rounded-md border bg-background px-3 text-sm">{MEAL_TYPES.map((type) => <option key={type} value={type}>{type === "BF" ? `${tr("breakfast")} ₹5` : type === "Lunch" ? `${tr("lunch")} ₹20` : `${tr("bothMeals")} ₹25`}</option>)}</select></div>
                <div className="w-24 space-y-1"><Label htmlFor="custom-cash">{tr("paymentAmount")}</Label><Input id="custom-cash" inputMode="decimal" type="number" min="0" max="100000" value={customCash} onChange={(event) => setCustomCash(event.target.value)} /></div>
                <Button disabled={!selectedClient || entryMutation.isPending || customCash === ""} onClick={() => addEntry(customMeal, Number(customCash))}>{tr("addEntry")}</Button>
              </div>}
            </div>
            <PaymentButtons value={paymentMethod} onChange={setPaymentMethod} />
            {showRegular && <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-40 flex-1 space-y-1">
                  <Label htmlFor="anonymous-breakfast-amount">{tr("breakfastWithoutId")}</Label>
                  <Input id="anonymous-breakfast-amount" inputMode="decimal" type="number" min="0.01" max="100000" step="0.01" value={anonymousBreakfastAmount} onChange={(event) => setAnonymousBreakfastAmount(event.target.value)} />
                </div>
                <Button type="button" disabled={!selectedClient || !anonymousBreakfastAmount || anonymousBreakfastMutation.isPending} onClick={() => anonymousBreakfastMutation.mutate()}>{tr("addEntry")}</Button>
              </div>
              {anonymousBreakfastEntries.length > 0 && <div className="flex flex-wrap gap-1.5 text-xs">
                {anonymousBreakfastEntries.map((entry) => <span key={entry.id} className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-white px-2 py-1">
                  {formatMoney(entry.amount)} · {tr(entry.paymentMethod)}
                  <button type="button" aria-label={tr("confirmDelete")} onClick={() => deleteAnonymousBreakfastMutation.mutate(entry.id)} className="font-bold text-destructive">×</button>
                </span>)}
                <span className="font-bold">{tr("total")}: {formatMoney(anonymousBreakfastTotal)}</span>
              </div>}
            </div>}
            {showRegular && <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase text-slate-600">2. {tr("oneTapEntry")}</p>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-1.5">
                {([
                  ["BF", 5, "☕", tr("breakfastPaid"), tr("morningClear"), "border-emerald-500 bg-emerald-50 text-emerald-950 hover:bg-emerald-100"],
                  ["Both", 25, "🍱", tr("comboPaid"), tr("comboDetail"), "border-blue-500 bg-blue-50 text-blue-950 hover:bg-blue-100"],
                  ["BF", 0, "⏳", tr("breakfastDue"), tr("collectAtLunch"), "border-amber-500 bg-amber-50 text-amber-950 hover:bg-amber-100"],
                  ["Lunch", 20, "🍛", tr("lunchOnly"), tr("lunchOnlyDetail"), "border-indigo-400 bg-indigo-50 text-indigo-950 hover:bg-indigo-100"],
                ] as const).map(([meal, cash, icon, title, detail, color]) => (
                  <Button key={title} type="button" disabled={!selectedClient || entryMutation.isPending} variant="outline" className={`h-auto min-h-[62px] justify-start rounded-xl border-2 px-2.5 py-2 text-left ${color}`} onClick={() => addEntry(meal, cash)}>
                    <span className="min-w-0 whitespace-normal">
                      <span className="block text-xs font-extrabold">{icon} {title}</span>
                      <span className="block text-[10px] font-medium">{detail}</span>
                    </span>
                  </Button>
                ))}
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-1.5">
                {[50, 100, 200, 500].map((cash) => (
                  <Button key={cash} type="button" disabled={!selectedClient || entryMutation.isPending || paymentMethod === "online"} variant="outline" className="h-auto min-h-11 justify-between gap-1 rounded-xl border-rose-400 bg-rose-50 px-2.5 py-1.5 text-rose-950 hover:bg-rose-100" onClick={() => addEntry("Both", cash)}>
                    <span className="text-xs font-extrabold">💵 {tr("note")} ₹{cash}</span>
                    <span className="rounded border border-rose-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-rose-700">{tr("changeReturn")} ₹{cash - 25}</span>
                  </Button>
                ))}
              </div>
            </div>}
            <div className="flex flex-wrap gap-2">
              {showEvening && <Button disabled={!selectedClient || !snackQuery.isSuccess || entryMutation.isPending || snackMutation.isPending} onClick={() => snackMutation.mutate("evening")}>{tr("eveningSnacks")} ₹10</Button>}
              {showNight && <Button disabled={!selectedClient || !snackQuery.isSuccess || entryMutation.isPending || snackMutation.isPending} onClick={() => snackMutation.mutate("night")}>{tr("nightSnacks")} ₹10</Button>}
            </div>
          </CardContent>
        </Card>

        <Card className="overflow-hidden border border-slate-300 shadow-sm">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between p-4 font-semibold [&::-webkit-details-marker]:hidden">
              <span>{tr("eveningSnacks")} / {tr("nightSnacks")}</span>
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
            </summary>
          <CardContent>
            {snackQuery.isError ? <p role="alert" className="text-destructive">{snackQuery.error.message}</p> : <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr><th className="p-2 text-left">{tr("employeeId")}</th><th className="p-2 text-left">{tr("employeeName")}</th><th className="p-2 text-left">{tr("mealType")}</th><th className="p-2">{tr("paymentMethod")}</th><th className="no-print p-2">{tr("actions")}</th></tr></thead>
              <tbody>{snacks.map((entry) => <tr key={entry.id} className={entry.snackType === "night" && eveningDiners.has(entry.dinerCode) ? "border-b bg-red-100 font-bold text-red-900" : "border-b"}>
                <td className="p-2">{entry.dinerCode}</td><td className="p-2">{entry.dinerName}</td><td className="p-2">{tr(entry.snackType === "evening" ? "eveningSnacks" : "nightSnacks")}{entry.snackType === "night" && eveningDiners.has(entry.dinerCode) && ` · ${tr("bothSnacksWarning")}`}</td><td className="p-2 text-center">{formatMoney(entry.amount)} · {tr(entry.paymentMethod)}</td>
                <td className="no-print p-2 text-center"><Button size="sm" variant="ghost" aria-label={tr("confirmDelete")} onClick={() => setConfirmSnack(entry)}><Trash2 className="h-4 w-4" /></Button></td>
              </tr>)}</tbody>
            </table></div>}
          </CardContent>
          </details>
        </Card>
        <Card className="overflow-hidden border border-slate-300 shadow-sm">
          <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-slate-800 p-3 text-white [&::-webkit-details-marker]:hidden">
            <div><CardTitle className="text-sm font-extrabold">{tr("canteenRegister")} · {date} ({weekdayShort})</CardTitle><p className="text-[11px] text-slate-300">BF ₹5 · Lunch ₹20 · Both ₹25</p></div>
            <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <CardHeader className="flex flex-col gap-3 bg-slate-800 p-3 text-white sm:flex-row sm:items-center sm:justify-end">
            <div className="no-print flex flex-wrap items-center gap-2">
              <Button className="border-slate-600 bg-slate-700 text-white hover:bg-slate-600" size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>{tr("allEntries")} ({entries.length})</Button>
              <Button className="border-slate-600 bg-slate-700 text-white hover:bg-slate-600" size="sm" variant={filter === "pending" ? "default" : "outline"} onClick={() => setFilter("pending")}>{tr("pendingEntries")} ({permanentStats.pending})</Button>
              <div className="relative min-w-44 flex-1 sm:flex-none"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("searchDiners")} className="border-slate-600 bg-slate-700 pl-8 text-white placeholder:text-slate-400" /></div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-sm">
                <thead><tr className="border-b bg-slate-100 text-left text-[11px] font-bold uppercase text-slate-700">
                  <th className="p-2">{tr("employeeId")}</th><th className="p-2">{tr("oldEmployeeId")}</th><th className="p-2">{tr("employeeName")}</th><th className="p-2">{tr("mealType")}</th>
                  <th className="p-2 text-right">BF ₹</th><th className="p-2 text-right">L. ₹</th><th className="p-2 text-right">Morn</th><th className="p-2 text-right">{tr("due")}</th>
                  <th className="p-2 text-right">{tr("returnStat")}</th><th className="p-2 text-right">{tr("lunch")}</th><th className="p-2 text-right">Net</th><th className="p-2">{tr("paymentMethod")}</th><th className="p-2">{tr("status")}</th><th className="no-print p-2">{tr("actions")}</th>
                </tr></thead>
                <tbody>
                  {filteredEntries.map((entry, index) => {
                    const ev = evaluateEntry(entry);
                    return <tr key={entry.id} className={`border-b border-slate-200 text-xs last:border-0 ${ev.statusType === "due" ? "bg-amber-50" : ev.statusType === "return" ? "bg-rose-50" : index % 2 ? "bg-slate-50" : "bg-white"}`}>
                      <td className="p-2 font-semibold">{entry.dinerCode}</td><td className="p-2">{entry.oldEmployeeId || "—"}</td><td className="p-2">{entry.dinerName || "—"}</td><td className="p-2">{entry.mealType}</td>
                      <td className="p-2 text-right">{formatMoney(ev.bfPaidAmt)}</td><td className="p-2 text-right">{formatMoney(ev.lunchPaidAmt)}</td>
                      <td className="p-2 text-right">{formatMoney(entry.morningCash)}</td>
                      <td className="p-2 text-right">{entry.originalDue ? <span className={entry.dueSettled ? "line-through text-muted-foreground" : "font-bold text-amber-700"}>{formatMoney(entry.originalDue)}</span> : "—"}</td>
                      <td className="p-2 text-right">{entry.originalReturn ? <span className={entry.returnSettled ? "line-through text-muted-foreground" : "font-bold text-rose-700"}>{formatMoney(entry.originalReturn)}</span> : "—"}</td>
                      <td className="p-2 text-right">{formatMoney(entry.lunchCash)}</td><td className="p-2 text-right font-bold">{formatMoney(ev.netPaid)}</td>
                      <td className="p-2">{paymentBreakdown(calculatePaymentTotals([{ net: ev.netPaid, payments: entry.payments ?? [] }]))}</td>
                      <td className="p-2">{ev.statusLabel}</td>
                      <td className="no-print p-2"><div className="flex flex-wrap gap-1">
                        {(ev.activeDue > 0 || ev.activeReturn > 0 || (entry.mealType === "BF" && entry.originalDue === 0)) &&
                          <Button size="sm" variant="outline" onClick={() => applyAction(entry, "settle")}>{ev.activeDue ? `${tr("settle")} ${formatMoney(entry.mealType === "BF" ? entry.originalDue + 20 : entry.originalDue)}` : ev.activeReturn ? `${tr("settle")} ${formatMoney(ev.activeReturn)}` : "+L ₹20"}</Button>}
                        <Button size="sm" variant="ghost" aria-label={tr("confirmDelete")} onClick={() => setConfirmEntry(entry)}><Trash2 className="h-4 w-4" /></Button>
                      </div></td>
                    </tr>;
                  })}
                  {!filteredEntries.length && <tr><td colSpan={14} className="p-8 text-center text-muted-foreground">{tr("noEntries")}</td></tr>}
                </tbody>
              </table>
            </div>
          </CardContent>
          </details>
        </Card>
          </section>
          <section className="min-w-0 space-y-4 xl:col-span-5">
        <Card className="no-print overflow-hidden border-2 border-purple-300 shadow-sm">
          <CardHeader className="flex flex-col gap-2 border-b border-purple-200 bg-purple-50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div><CardTitle className="text-sm font-extrabold text-purple-950">{tr("thirdParty")}</CardTitle><p className="text-xs text-purple-800">{weekdayName}: BF ₹20 · {tr("lunchMenu")}</p></div>
            <div className="no-print flex flex-wrap items-center gap-2">
              <Label htmlFor="tap-quantity">{tr("tapQuantity")}</Label>
              <select id="tap-quantity" value={tapQty} onChange={(event) => setTapQty(Number(event.target.value))} className="h-9 rounded-md border border-purple-300 bg-white px-2 text-sm">{[1, 2, 5, 10].map((qty) => <option key={qty} value={qty}>+{qty}</option>)}</select>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showAllMenu} onChange={(event) => setShowAllMenu(event.target.checked)} />{tr("showAllMenu")}</label>
              {user?.role === "admin" && <Button disabled={!selectedClient} size="sm" variant="destructive" onClick={() => setConfirmClearTp(true)}>{tr("clearTp")}</Button>}
              {user?.role === "admin" && <Button disabled={tpRatesQuery.isLoading || tpRatesQuery.isError} size="sm" variant="outline" onClick={openTpRateDialog}>Change Lunch Rates</Button>}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {tpRatesQuery.isError && <p className="text-sm text-destructive" role="alert">Could not load third-party lunch rates: {tpRatesQuery.error.message}</p>}
            <PaymentButtons value={tpPaymentMethod} onChange={setTpPaymentMethod} />
            <div className="no-print grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.values(TP_MEAL_CATALOG)).map((meal) => {
                const available = (meal.days as readonly number[]).includes(weekday);
                if (meal.category === "SNACK" ? !showEvening : !showRegular) return null;
                const isHidden = !available && !showAllMenu && meal.category === "LUNCH";
                if (isHidden) return null;
                const labelKey = { TP_BF: "tpBreakfast", TP_SNACK: "eveningSnacks", TP_VEG: "tpVegLunch", TP_EGG: "tpEggLunch", TP_FISH: "tpFishLunch", TP_CHICKEN: "tpChickenLunch", TP_OUTSIDE: "tpOutsideLunch" }[meal.code] as Parameters<typeof tr>[0];
                const price = isTpLunchRateCode(meal.code) ? tpLunchRates[meal.code] : meal.price;
                return <Button key={meal.code} variant="outline" disabled={!selectedClient || !available || tpAddMutation.isPending} className={`h-auto min-h-16 justify-between whitespace-normal border-purple-200 bg-white text-left hover:bg-purple-50 ${meal.code === "TP_BF" ? "border-emerald-300 bg-emerald-50 hover:bg-emerald-100" : ""}`} onClick={() => {
                  if (!tpPaymentMethod) toast({ title: tr("selectPaymentMethod"), variant: "destructive" });
                  else tpAddMutation.mutate({ mealCode: meal.code as TpMealCode, qty: tapQty, method: tpPaymentMethod });
                }}>
                  <span>{tr(labelKey)} · ₹{price}{!available ? ` · ${tr("notAvailable")}` : ""}</span><span className="font-bold">+{tapQty} ({formatMoney(tapQty * price)})</span>
                </Button>;
              })}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-sm">
                <thead><tr className="border-b bg-purple-900 text-left text-[11px] font-bold text-white"><th className="p-2">{tr("thirdParty")}</th><th className="p-2 text-right">{tr("rate")}</th><th className="p-2 text-right">{tr("count")}</th><th className="p-2 text-right">{tr("netCollection")}</th></tr></thead>
                <tbody>{(Object.keys(TP_MEAL_CATALOG) as TpMealCode[]).map((code) => {
                  const labelKey = { TP_BF: "tpBreakfast", TP_SNACK: "eveningSnacks", TP_VEG: "tpVegLunch", TP_EGG: "tpEggLunch", TP_FISH: "tpFishLunch", TP_CHICKEN: "tpChickenLunch", TP_OUTSIDE: "tpOutsideLunch" }[code] as Parameters<typeof tr>[0];
                  const price = isTpLunchRateCode(code) ? tpLunchRates[code] : TP_MEAL_CATALOG[code].price;
                  return <tr key={code} className="border-b last:border-0"><td className="p-2">{tr(labelKey)}</td><td className="p-2 text-right">{formatMoney(price)}</td><td className="p-2 text-right">{thirdPartyStats.totals[code].qty}</td><td className="p-2 text-right">{formatMoney(thirdPartyStats.totals[code].amount)}</td></tr>;
                })}</tbody>
              </table>
            </div>
            <div className="no-print flex flex-wrap gap-2 border-t pt-3">
              {tpEntries.map((entry) => <span key={entry.id} className="inline-flex items-center gap-2 rounded-md border border-purple-200 bg-purple-50 px-2 py-1 text-xs">
                {TP_MEAL_CATALOG[entry.mealCode].shortLabel} ×{entry.qty} · {formatMoney(Number(entry.totalAmount))} · {entry.paymentMethod ? tr(entry.paymentMethod) : tr("unknownPayment")}
                <button aria-label={tr("confirmDelete")} onClick={() => tpDeleteMutation.mutate(entry.id)} className="font-bold text-destructive">×</button>
              </span>)}
              {!tpEntries.length && <span className="text-sm text-muted-foreground">{tr("noEntries")}</span>}
            </div>
          </CardContent>
        </Card>
          </section>
        </div>
        {snackQuery.isSuccess && <Card className="overflow-hidden border border-slate-300 shadow-sm">
          <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-slate-900 p-3 text-white [&::-webkit-details-marker]:hidden">
            <div><CardTitle className="text-sm font-extrabold uppercase tracking-wide">{tr("canteenRegister")} · {tr("netCollection")}</CardTitle><p className="text-[11px] text-slate-300">Permanent + {tr("thirdParty")} · {date} ({weekdayName})</p></div>
            <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full min-w-[640px] text-xs">
              <thead><tr className="bg-slate-100 text-left font-bold text-slate-700"><th className="p-2">{tr("mealType")}</th><th className="p-2 text-right">Permanent</th><th className="p-2 text-right">{tr("thirdParty")}</th><th className="bg-emerald-50 p-2 text-right text-emerald-950">{tr("netCollection")}</th></tr></thead>
              <tbody>
                <tr className="border-b"><td className="p-2 font-semibold">{tr("breakfastStat")}</td><td className="p-2 text-right">{permanentStats.bfCount} · {formatMoney(permanentStats.bfAmount + anonymousBreakfastTotal)}</td><td className="p-2 text-right">{thirdPartyStats.breakfastCount} · {formatMoney(thirdPartyStats.totals.TP_BF.amount)}</td><td className="bg-emerald-50 p-2 text-right font-bold">{permanentStats.bfCount + thirdPartyStats.breakfastCount} · {formatMoney(permanentStats.bfAmount + anonymousBreakfastTotal + thirdPartyStats.totals.TP_BF.amount)}</td></tr>
                <tr className="border-b"><td className="p-2 font-semibold">{tr("lunchStat")}</td><td className="p-2 text-right">{permanentStats.lunchCount} · {formatMoney(permanentStats.lunchAmount)}</td><td className="p-2 text-right">{thirdPartyStats.lunchCount} · {formatMoney(thirdPartyStats.lunchAmount)}</td><td className="bg-emerald-50 p-2 text-right font-bold">{permanentStats.lunchCount + thirdPartyStats.lunchCount} · {formatMoney(permanentStats.lunchAmount + thirdPartyStats.lunchAmount)}</td></tr>
                {(["evening", "night"] as const).map((type) => {
                  const count = snacks.filter((entry) => entry.snackType === type).length;
                  const amount = snacks.filter((entry) => entry.snackType === type).reduce((sum, entry) => sum + entry.amount, 0);
                  const tp = type === "evening" ? thirdPartyStats.totals.TP_SNACK : { qty: 0, amount: 0 };
                  return <tr key={type} className="border-b"><td className="p-2 font-semibold">{tr(type === "evening" ? "eveningSnacks" : "nightSnacks")}</td><td className="p-2 text-right">{count} · {formatMoney(amount)}</td><td className="p-2 text-right">{tp.qty} · {formatMoney(tp.amount)}</td><td className="bg-emerald-50 p-2 text-right font-bold">{count + tp.qty} · {formatMoney(amount + tp.amount)}</td></tr>;
                })}
                <tr className="bg-slate-100 font-extrabold"><td className="p-2">{tr("netCollection")}</td><td className="p-2 text-right">{formatMoney(permanentNetTotal)}</td><td className="p-2 text-right">{formatMoney(thirdPartyStats.amount)}</td><td className="bg-emerald-100 p-2 text-right">{formatMoney(permanentNetTotal + thirdPartyStats.amount)}</td></tr>
                {(["cash", "online", "unknown"] as const).map((method) => <tr key={method} className="border-t"><td className="p-2 font-semibold">{method === "unknown" ? tr("unknownPayment") : tr(method)}</td><td className="p-2 text-right">{formatMoney(permanentPayments[method])}</td><td className="p-2 text-right">{formatMoney(thirdPartyPayments[method])}</td><td className="bg-emerald-50 p-2 text-right">{formatMoney(permanentPayments[method] + thirdPartyPayments[method])}</td></tr>)}
              </tbody>
            </table>
          </CardContent>
          </details>
        </Card>}
        <Card className="overflow-hidden border border-slate-300 shadow-sm">
          <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-slate-900 p-3 text-white [&::-webkit-details-marker]:hidden">
            <CardTitle className="text-sm font-extrabold uppercase">{tr("paymentReport")}</CardTitle>
            <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <CardHeader className="flex flex-col gap-3 bg-slate-900 p-3 text-white">
            <div className="no-print flex flex-wrap items-end gap-2">
              {(["month", "year"] as const).map((period) => <Button key={period} type="button" size="sm" variant={reportPeriod === period ? "default" : "outline"} aria-pressed={reportPeriod === period} className={reportPeriod === period ? "" : "text-slate-900"} onClick={() => setReportPeriod(period)}>{tr(period === "month" ? "monthlyReport" : "yearlyReport")}</Button>)}
              <div className="space-y-1"><Label htmlFor="payment-report-date" className="text-xs">{tr("reportDate")}</Label><Input id="payment-report-date" type="date" value={reportDate} onChange={(event) => setReportDate(event.target.value)} className="h-9 bg-white text-slate-900" /></div>
              <Button type="button" size="sm" disabled={!paymentReportQuery.data || paymentReportQuery.isFetching || paymentReportQuery.isError} onClick={() => void exportPaymentReport("excel")}><Download className="mr-1 h-4 w-4" />{tr("exportExcel")}</Button>
              <Button type="button" size="sm" disabled={!paymentReportQuery.data || paymentReportQuery.isFetching || paymentReportQuery.isError} onClick={() => void exportPaymentReport("pdf")}><Download className="mr-1 h-4 w-4" />{tr("exportPdf")}</Button>
            </div>
            <p className="text-xs">{selectedClient} · {reportPeriod === "month" ? reportDate.slice(0, 7) : reportDate.slice(0, 4)}</p>
            <p className="text-xs text-slate-300">{tr("reportDateNote")}</p>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            {!selectedClient || !reportDate ? <p className="p-3 text-sm">{!selectedClient ? tr("clientRequired") : tr("reportDate")}</p> :
              paymentReportQuery.isLoading ? <p className="p-3 text-sm" role="status">{tr("reportLoading")}</p> :
              paymentReportQuery.isError ? <p className="p-3 text-sm text-destructive" role="alert">{tr("reportError")}: {paymentReportQuery.error.message}</p> :
              paymentReportQuery.data && <table className="w-full min-w-[780px] text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr><th rowSpan={2} className="p-2 text-left">{tr("reportPeriod")}</th><th colSpan={3} className="p-2 text-center">{tr("permanent")}</th><th colSpan={3} className="p-2 text-center">{tr("thirdParty")}</th><th rowSpan={2} className="p-2 text-right">{tr("reportTotal")}</th></tr>
                  <tr>{(["cash", "online", "unknown", "cash", "online", "unknown"] as const).map((method, index) => <th key={`${method}-${index}`} className="p-2 text-right">{method === "unknown" ? tr("unknownPayment") : tr(method)}</th>)}</tr>
                </thead>
                <tbody>
                  {[...paymentReportQuery.data.rows, { period: tr("reportTotal"), ...paymentReportQuery.data.totals }].map((row, index) => <tr key={`${row.period}-${index}`} className="border-t">
                    <td className="p-2 font-semibold">{row.period}</td>
                    {([row.permanent.cash, row.permanent.online, row.permanent.unknown, row.thirdParty.cash, row.thirdParty.online, row.thirdParty.unknown] as const).map((amount, column) => <td key={column} className="p-2 text-right">{formatMoney(amount)}</td>)}
                    <td className="bg-emerald-50 p-2 text-right font-bold">{formatMoney(row.permanent.cash + row.permanent.online + row.permanent.unknown + row.thirdParty.cash + row.thirdParty.online + row.thirdParty.unknown)}</td>
                  </tr>)}
                </tbody>
              </table>}
          </CardContent>
          </details>
        </Card>
      </div>

      <Dialog open={!!duplicate} onOpenChange={(open) => !open && setDuplicate(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{tr("duplicateEntry")}</DialogTitle><DialogDescription>{duplicate?.dinerCode} — {duplicate?.dinerName}</DialogDescription></DialogHeader>
          {duplicate && (() => {
            const ev = evaluateEntry(duplicate);
            return <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted p-3 text-center text-sm">
                <div><span className="text-muted-foreground">{tr("mealType")}</span><p className="font-semibold">{duplicate.mealType}</p></div>
                <div><span className="text-muted-foreground">{tr("paymentAmount")}</span><p className="font-semibold">{formatMoney(duplicate.morningCash + duplicate.lunchCash)}</p></div>
                <div><span className="text-muted-foreground">{tr("due")}</span><p className="font-semibold">{formatMoney(ev.activeDue || ev.activeReturn)}</p></div>
              </div>
              {ev.activeDue > 0 && <Button className="w-full" onClick={() => applyAction(duplicate, "settle")}>{tr("settle")} · {formatMoney(duplicate.mealType === "BF" ? duplicate.originalDue + 20 : duplicate.originalDue)}</Button>}
              {ev.activeReturn > 0 && <Button className="w-full" onClick={() => applyAction(duplicate, "settle")}>{tr("settle")} · {formatMoney(ev.activeReturn)}</Button>}
              {duplicate.mealType === "BF" && ev.activeDue === 0 && ev.activeReturn === 0 && <>
                <Button className="w-full" onClick={() => applyAction(duplicate, "add_lunch_20")}>{tr("addLunchPaid")}</Button>
                <Button variant="outline" className="w-full" onClick={() => applyAction(duplicate, "add_lunch_due")}>{tr("addLunchDue")}</Button>
              </>}
              {duplicate.mealType === "Lunch" && <p className="rounded-lg bg-indigo-50 p-3 text-sm">{tr("lunch")} · {tr("duplicateEntry")}</p>}
              {duplicate.mealType === "Both" && <p className="rounded-lg bg-emerald-50 p-3 text-sm">{tr("bothMeals")} · {tr("duplicateEntry")}</p>}
            </div>;
          })()}
          <DialogFooter><Button variant="outline" onClick={() => setDuplicate(null)}>{tr("cancel")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!pendingAction} onOpenChange={(open) => { if (!open && !actionMutation.isPending) setPendingAction(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{tr("paymentMethod")}</DialogTitle><DialogDescription>{tr("selectPaymentMethod")}</DialogDescription></DialogHeader>
          <div className="flex gap-2">
            {(["cash", "online"] as const).map((method) => <Button key={method} type="button" disabled={actionMutation.isPending} onClick={() => pendingAction && actionMutation.mutate({ id: pendingAction.entry.id, action: pendingAction.action, method })}>{tr(method)}</Button>)}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!confirmEntry} onOpenChange={(open) => !open && setConfirmEntry(null)}>
        <DialogContent><DialogHeader><DialogTitle>{tr("confirmDelete")}</DialogTitle><DialogDescription>{confirmEntry?.dinerCode} — {confirmEntry?.dinerName}</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setConfirmEntry(null)}>{tr("cancel")}</Button><Button variant="destructive" disabled={deleteEntryMutation.isPending} onClick={() => confirmEntry && deleteEntryMutation.mutate(confirmEntry.id)}>{tr("confirmDelete")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!confirmSnack} onOpenChange={(open) => !open && setConfirmSnack(null)}>
        <DialogContent><DialogHeader><DialogTitle>{tr("confirmDelete")}</DialogTitle><DialogDescription>{confirmSnack?.dinerCode} — {confirmSnack?.dinerName}</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setConfirmSnack(null)}>{tr("cancel")}</Button><Button variant="destructive" disabled={deleteSnackMutation.isPending} onClick={() => confirmSnack && deleteSnackMutation.mutate(confirmSnack.id)}>{tr("confirmDelete")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmClearTp} onOpenChange={setConfirmClearTp}>
        <DialogContent><DialogHeader><DialogTitle>{tr("clearTp")}</DialogTitle><DialogDescription>{tr("confirmDelete")} · {date}</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setConfirmClearTp(false)}>{tr("cancel")}</Button><Button variant="destructive" disabled={tpClearMutation.isPending} onClick={() => tpClearMutation.mutate()}>{tr("clearTp")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={tpRateDialogOpen} onOpenChange={(open) => !tpRateMutation.isPending && setTpRateDialogOpen(open)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Third-Party Lunch Rates</DialogTitle>
            <DialogDescription>Set prices by effective date. Existing register entries keep their saved amounts.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => { event.preventDefault(); tpRateMutation.mutate(); }} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="tp-rate-effective-date">Effective from</Label>
              <Input id="tp-rate-effective-date" type="date" min={currentTime.date} required value={tpRateEffectiveFrom} onChange={(event) => setTpRateEffectiveFrom(event.target.value)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {TP_LUNCH_RATE_CODES.map((code) => {
                const label = { TP_VEG: "Veg Lunch", TP_EGG: "Egg Lunch", TP_FISH: "Fish Lunch", TP_CHICKEN: "Chicken Lunch", TP_OUTSIDE: "Outside Lunch" }[code];
                return <div key={code} className="space-y-1">
                  <Label htmlFor={`tp-rate-${code}`}>{label} (₹)</Label>
                  <Input id={`tp-rate-${code}`} type="number" min={0} max={100000} step="0.01" required value={tpRateDraft[code]} onChange={(event) => setTpRateDraft((rates) => ({ ...rates, [code]: Number(event.target.value) }))} />
                </div>;
              })}
            </div>
            {tpRatesQuery.data && tpRatesQuery.data.length > 0 && <div className="space-y-1 border-t pt-3">
              <p className="text-sm font-semibold">Saved rate schedule</p>
              {tpRatesQuery.data.map((period) => <p key={period.effectiveFrom} className="text-xs text-muted-foreground">
                {period.effectiveFrom}: {TP_LUNCH_RATE_CODES.map((code) => `₹${period.rates[code]}`).join(" / ")}
              </p>)}
            </div>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={tpRateMutation.isPending} onClick={() => setTpRateDialogOpen(false)}>{tr("cancel")}</Button>
              <Button type="submit" disabled={tpRateMutation.isPending}>{tpRateMutation.isPending ? "Saving..." : "Save Rates"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
