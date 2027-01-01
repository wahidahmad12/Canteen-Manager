import { useState, useEffect, useRef, Fragment } from "react";
import { Layout } from "@/components/layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { format, parse } from "date-fns";
import { FileText, Plus, Trash2, Save, Loader2, ArrowLeft, Receipt, Store, ChevronDown, ChevronUp, IndianRupee, CalendarCheck, CheckCircle2, Clock, ListChecks, X, Pencil, Printer, Calculator, RefreshCw, Copy, Search } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useCreatePurchaseInvoice, useClientNames, useVendors, useCreateVendor, usePurchaseRequests, usePurchaseInvoice, usePurchaseInvoices, useUpdatePurchaseInvoice, useLastPurchasePrices, useItemMaster, useNextDjInvoiceNo, useAddPurchaseInvoicePayment, useUpdatePurchaseInvoicePayment, useDeletePurchaseInvoicePayment, useApplyVendorAdvance } from "@/hooks/use-reports";
import { useLocation, useRoute, Link } from "wouter";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import PaymentOutTab from "@/components/payment-out-tab";
import { copyPurchaseInvoiceItems } from "@/lib/purchase-invoice-copy";
import { findLastPurchasePrice } from "@/lib/purchase-invoice-pricing";
import { lastPurchaseInvoiceId, searchPurchaseInvoices, type PurchaseInvoiceSummary } from "@/lib/purchase-invoice-search";

// ── Qty Calculator ─────────────────────────────────────────────────────────────
function QtyCalculator({ itemName, uom, current, onConfirm, onClose }: {
  itemName: string; uom: string; current: number;
  onConfirm: (v: number) => void; onClose: () => void;
}) {
  const [expr, setExpr] = useState(current > 0 ? String(current) : "");
  const [justEvaled, setJustEvaled] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (k >= "0" && k <= "9") { e.preventDefault(); press(k); }
      else if (k === ".") { e.preventDefault(); press("."); }
      else if (k === "+" ) { e.preventDefault(); press("+"); }
      else if (k === "-" ) { e.preventDefault(); press("-"); }
      else if (k === "*" ) { e.preventDefault(); press("×"); }
      else if (k === "/" ) { e.preventDefault(); press("÷"); }
      else if (k === "Enter" || k === "=") { e.preventDefault(); press("="); }
      else if (k === "Backspace") { e.preventDefault(); press("⌫"); }
      else if (k === "Escape") { e.preventDefault(); onClose(); }
      else if (k === "c" || k === "C" || k === "Delete") { e.preventDefault(); press("C"); }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expr, justEvaled]);

  const safeEval = (e: string): number | null => {
    try {
      const sanitized = e.replace(/×/g, "*").replace(/÷/g, "/");
      // eslint-disable-next-line no-new-func
      const result = Function(`"use strict"; return (${sanitized})`)();
      if (typeof result === "number" && isFinite(result)) return Math.round(result * 1000) / 1000;
    } catch {}
    return null;
  };

  const press = (key: string) => {
    if (key === "C") { setExpr(""); setJustEvaled(false); return; }
    if (key === "⌫") { setExpr(e => e.slice(0, -1)); setJustEvaled(false); return; }
    if (key === "=") {
      const r = safeEval(expr);
      if (r !== null) { setExpr(String(r)); setJustEvaled(true); }
      return;
    }
    const isOp = ["÷", "×", "-", "+"].includes(key);
    if (justEvaled && !isOp) { setExpr(key); setJustEvaled(false); return; }
    setJustEvaled(false);
    setExpr(e => e + key);
  };

  const confirm = () => {
    const r = safeEval(expr) ?? (Number(expr) || 0);
    onConfirm(r);
    onClose();
  };

  const display = expr || "0";
  const preview = expr && !justEvaled ? safeEval(expr) : null;

  const ROWS = [
    ["7","8","9","÷"],
    ["4","5","6","×"],
    ["1","2","3","-"],
    [".","0","⌫","+"],
  ];

  const btnClass = (key: string) => {
    if (["÷","×","-","+"].includes(key)) return "bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-700 font-bold text-lg h-12 rounded-xl hover:bg-amber-100 dark:hover:bg-amber-800/40 transition-colors";
    if (key === "⌫") return "bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-700 font-bold text-base h-12 rounded-xl hover:bg-red-100 dark:hover:bg-red-800/40 transition-colors";
    if (key === "C") return "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 font-bold text-sm h-12 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors";
    if (key === "=") return "bg-blue-600 text-white font-bold text-xl h-12 rounded-xl hover:bg-blue-700 transition-colors shadow";
    return "bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 font-semibold text-lg h-12 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-600 transition-colors";
  };

  return (
    <div className="p-4 space-y-3 w-72">
      {itemName && (
        <div className="text-xs text-muted-foreground font-medium truncate">
          {itemName} <span className="text-primary">({uom})</span>
        </div>
      )}
      {/* Display */}
      <div className="bg-slate-50 dark:bg-slate-800 rounded-xl p-3 text-right border border-slate-200 dark:border-slate-600 min-h-[64px]">
        <div className="text-xs text-muted-foreground h-4">{preview !== null ? `= ${preview}` : ""}</div>
        <div className="text-2xl font-mono font-bold text-slate-800 dark:text-slate-100 break-all">{display}</div>
      </div>
      {/* Keypad */}
      <div className="space-y-2">
        {ROWS.map((row, ri) => (
          <div key={ri} className="grid grid-cols-4 gap-2">
            {row.map(key => (
              <button key={key} onClick={() => press(key)} className={btnClass(key)}>{key}</button>
            ))}
          </div>
        ))}
        <div className="grid grid-cols-4 gap-2">
          <button onClick={() => press("C")} className={btnClass("C")}>C</button>
          <button onClick={() => press("=")} className={`${btnClass("=")} col-span-2`}>=</button>
          <button
            onClick={confirm}
            className="bg-green-600 text-white font-bold text-sm h-12 rounded-xl hover:bg-green-700 transition-colors shadow col-span-1"
          >OK</button>
        </div>
      </div>
    </div>
  );
}

interface InvoiceItem {
  itemName: string;
  uom: string;
  qty: number;
  unitPrice: number;
  totalPrice: number;
  gstRate: number;
  gstAmount: number;
  netAmount: number;
  lastEdited?: "unitPrice" | "netAmount";
  prDate?: string;
  mfgDate?: string;
  expiryDate?: string;
}

const DATE_REQUIRED_CATEGORIES = ["Grocery", "Spice & Masala", "Dry Fruit", "Sauce & Condiment"];
const UOM_OPTIONS = ["Kg", "Gm", "Ltr", "Ml", "Pcs", "Pkt", "Box", "Dz", "Nos", "Bag", "Tin", "Cyl", "Plats", "Cup", "Set"];
const GST_RATES = [0, 5, 12, 18, 28];

function parseLinkedClients(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
}

export default function PurchaseInvoice() {
  const [, editParams] = useRoute("/purchase-invoice/:id/edit");
  const editId = editParams?.id ? Number(editParams.id) : null;
  const [, duplicateParams] = useRoute("/purchase-invoice/:id/duplicate");
  const duplicateId = duplicateParams?.id ? Number(duplicateParams.id) : null;
  const { data: existingInvoice, isLoading: sourceLoading, isError: sourceError, refetch: refetchSource } = usePurchaseInvoice(editId || duplicateId);
  const copiedInvoiceId = useRef<number | null>(null);

  const [, prParams] = useRoute("/purchase-invoice/from/:prId");
  const fromPrId = prParams?.prId ? Number(prParams.prId) : null;

  const [date, setDate] = useState<Date>(new Date());
  const [clientName, setClientName] = useState("");
  const [mainTab, setMainTab] = useState<"invoice" | "paymentout">("invoice");
  const [vendorName, setVendorName] = useState("");
  const [newVendorName, setNewVendorName] = useState("");
  const [vendorInvoiceNo, setVendorInvoiceNo] = useState("");
  const [djInvoiceNo, setDjInvoiceNo] = useState("");
  const [purchaseRequestId, setPurchaseRequestId] = useState<number | null>(null);
  const [selectedPrIds, setSelectedPrIds] = useState<number[]>([]);
  const [prPopoverOpen, setPrPopoverOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcIndex, setCalcIndex] = useState<number>(0);
  const [showCalcBtn, setShowCalcBtn] = useState(false);
  const [items, setItems] = useState<InvoiceItem[]>([
    { itemName: "", uom: "Kg", qty: 0, unitPrice: 0, totalPrice: 0, gstRate: 0, gstAmount: 0, netAmount: 0 },
  ]);
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [lastSavedId, setLastSavedId] = useState<number | null>(() => {
    const v = Number(localStorage.getItem("lastPurchaseInvoiceId"));
    return v > 0 ? v : null;
  });
  const rememberSaved = (id?: number | null) => {
    if (!id) return;
    localStorage.setItem("lastPurchaseInvoiceId", String(id));
    setLastSavedId(id);
  };
  const createMutation = useCreatePurchaseInvoice();
  const updateMutation = useUpdatePurchaseInvoice();
  const { data: invoices, isLoading: invoicesLoading, isError: invoicesError, refetch: refetchInvoices } = usePurchaseInvoices();
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const invoiceSummaries: PurchaseInvoiceSummary[] = invoices || [];
  const lastInvoiceId = invoices ? lastPurchaseInvoiceId(invoiceSummaries, lastSavedId) : lastSavedId;
  const matchingInvoices = searchPurchaseInvoices(invoiceSummaries, invoiceSearch);
  const { data: clients } = useClientNames();
  const { data: vendorsList } = useVendors();
  const createVendorMutation = useCreateVendor();
  const { data: purchaseRequests } = usePurchaseRequests();
  const { data: lastPrices } = useLastPurchasePrices();
  const { data: purchaseItemMaster, isFetched: purchaseItemMasterFetched } = useItemMaster("purchase");
  const { data: nextDjNo } = useNextDjInvoiceNo();
  const addPaymentMutation = useAddPurchaseInvoicePayment();
  const applyAdvanceMutation = useApplyVendorAdvance();
  const updatePaymentMutation = useUpdatePurchaseInvoicePayment();
  const deletePaymentMutation = useDeletePurchaseInvoicePayment();

  const [showNewVendor, setShowNewVendor] = useState(false);
  const [showPrSection, setShowPrSection] = useState(false);

  // Payment form state
  const [newPaymentDate, setNewPaymentDate] = useState<Date>(new Date());
  const [newPaymentAmount, setNewPaymentAmount] = useState("");
  const [newPaymentNotes, setNewPaymentNotes] = useState("");

  // Payment edit state
  const [editingPaymentId, setEditingPaymentId] = useState<number | null>(null);
  const [editPaymentDate, setEditPaymentDate] = useState<Date>(new Date());
  const [editPaymentAmount, setEditPaymentAmount] = useState("");
  const [editPaymentNotes, setEditPaymentNotes] = useState("");

  const startEditPayment = (p: any) => {
    setEditingPaymentId(p.id);
    setEditPaymentDate(new Date(p.paymentDate));
    setEditPaymentAmount(String(Number(p.amount)));
    setEditPaymentNotes(p.notes || "");
  };

  const handleUpdatePayment = () => {
    if (!editingPaymentId) return;
    const amount = parseFloat(editPaymentAmount);
    if (!editPaymentDate || !amount || amount <= 0) { toast({ title: "Error", description: "Please enter a valid date and amount", variant: "destructive" }); return; }
    updatePaymentMutation.mutate({
      paymentId: editingPaymentId,
      paymentDate: format(editPaymentDate, "yyyy-MM-dd"),
      amount,
      notes: editPaymentNotes.trim() || undefined,
    }, {
      onSuccess: () => {
        toast({ title: "Payment updated" });
        setEditingPaymentId(null);
      },
      onError: (err) => toast({ title: "Error", description: err.message, variant: "destructive" }),
    });
  };

  // Filter vendors by selected client — vendors with no linked clients always show
  const filteredVendors = (vendorsList || []).filter((v: any) => {
    const linked = parseLinkedClients(v.linkedClients);
    if (linked.length === 0) return true;
    if (!clientName) return true;
    return linked.includes(clientName);
  });

  const allApprovedPRs = (purchaseRequests || []).filter((pr: any) => pr.status === 'approved');
  const approvedPRs = allApprovedPRs.filter((pr: any) => !pr.invoiced);

  // Clear vendor if it's not valid for the newly selected client
  useEffect(() => {
    if (!vendorName || !vendorsList) return;
    const isStillValid = filteredVendors.some((v: any) => v.name === vendorName);
    if (!isStillValid) setVendorName("");
  }, [clientName, vendorsList]);

  // Auto-fill DJ Invoice No for new invoices
  useEffect(() => {
    if (!editId && nextDjNo && !djInvoiceNo) {
      setDjInvoiceNo(nextDjNo);
    }
  }, [nextDjNo, editId]);

  useEffect(() => {
    if (existingInvoice && editId) {
      setDate(new Date(existingInvoice.date));
      setClientName(existingInvoice.clientName);
      setVendorName(existingInvoice.vendorName);
      setVendorInvoiceNo(existingInvoice.vendorInvoiceNo || "");
      setDjInvoiceNo(existingInvoice.djInvoiceNo || "");
      setPurchaseRequestId(existingInvoice.purchaseRequestId || null);
      if (existingInvoice.items?.length > 0) {
        setItems(copyPurchaseInvoiceItems(existingInvoice.items));
      }
    }
  }, [existingInvoice, editId]);

  useEffect(() => {
    if (!duplicateId || !existingInvoice || copiedInvoiceId.current === duplicateId) return;
    copiedInvoiceId.current = duplicateId;
    setClientName(existingInvoice.clientName);
    setVendorName(existingInvoice.vendorName);
    if (existingInvoice.items?.length > 0) setItems(copyPurchaseInvoiceItems(existingInvoice.items));
  }, [duplicateId, existingInvoice]);

  useEffect(() => {
    if (fromPrId && purchaseRequests) {
      const pr = purchaseRequests.find((p: any) => p.id === fromPrId);
      if (pr) {
        setClientName(pr.clientName);
        setPurchaseRequestId(pr.id);
        setSelectedPrIds([pr.id]);
        setShowPrSection(true);
        const approvedItems = (pr.items || []).filter((item: any) => item.approved);
        if (approvedItems.length > 0) {
          setItems(approvedItems.map((item: any) => {
            const base: InvoiceItem = {
              itemName: item.itemName,
              uom: item.uom,
              qty: Number(item.approveQty) || 0,
              unitPrice: 0, totalPrice: 0, gstRate: 0, gstAmount: 0, netAmount: 0,
            };
            return applyLastPrice(base);
          }));
        }
      }
    }
  }, [fromPrId, purchaseRequests, lastPrices]);

  const togglePrSelection = (prId: number) => {
    setSelectedPrIds(prev =>
      prev.includes(prId) ? prev.filter(id => id !== prId) : [...prev, prId]
    );
  };

  const loadItemsFromSelectedPRs = () => {
    if (selectedPrIds.length === 0) return;
    const selectedPRs = approvedPRs.filter((p: any) => selectedPrIds.includes(p.id));
    if (selectedPRs.length === 0) return;

    // Auto-set client name from the first selected PR if not set
    if (!clientName && selectedPRs[0]?.clientName) {
      setClientName(selectedPRs[0].clientName);
    }
    // Set purchaseRequestId to first PR's id (for legacy single-link support)
    setPurchaseRequestId(selectedPRs[0].id);

    // Combine all approved items from all selected PRs
    const allItems: InvoiceItem[] = [];
    selectedPRs.forEach((pr: any) => {
      const approvedItems = (pr.items || []).filter((item: any) => item.approved);
      approvedItems.forEach((item: any) => {
        const base: InvoiceItem = { itemName: item.itemName, uom: item.uom, qty: Number(item.approveQty) || 0, unitPrice: 0, totalPrice: 0, gstRate: 0, gstAmount: 0, netAmount: 0, prDate: pr.date };
        allItems.push(applyLastPrice(base));
      });
    });

    if (allItems.length > 0) {
      setItems(allItems);
      toast({ title: `${allItems.length} items loaded from ${selectedPRs.length} Purchase Request${selectedPRs.length > 1 ? 's' : ''}` });
    }
    setPrPopoverOpen(false);
    setShowPrSection(false);
  };

  const recalcFromUnitPrice = (item: InvoiceItem): InvoiceItem => {
    const totalPrice = item.qty * item.unitPrice;
    const gstAmount = totalPrice * item.gstRate / 100;
    return { ...item, totalPrice, gstAmount, netAmount: totalPrice + gstAmount };
  };

  const recalcFromNetAmount = (item: InvoiceItem): InvoiceItem => {
    const gstMultiplier = 1 + item.gstRate / 100;
    const totalPrice = item.netAmount / gstMultiplier;
    const unitPrice = item.qty > 0 ? totalPrice / item.qty : 0;
    const gstAmount = item.netAmount - totalPrice;
    return { ...item, unitPrice: Math.round(unitPrice * 100) / 100, totalPrice: Math.round(totalPrice * 100) / 100, gstAmount: Math.round(gstAmount * 100) / 100 };
  };

  const recalcItem = (item: InvoiceItem): InvoiceItem =>
    item.lastEdited === "netAmount" ? recalcFromNetAmount(item) : recalcFromUnitPrice(item);

  const applyLastPrice = (item: InvoiceItem): InvoiceItem => {
    if (!lastPrices || item.unitPrice > 0) return item;
    const match = findLastPurchasePrice(lastPrices, item.itemName);
    if (match) return recalcItem({ ...item, unitPrice: match.unitPrice, gstRate: match.gstRate });
    return item;
  };

  useEffect(() => {
    if (!lastPrices || !purchaseItemMasterFetched || editId) return;
    setItems(current => {
      let changed = false;
      const next = current.map(item => {
        if (item.unitPrice > 0 || item.lastEdited || !item.itemName.trim()) return item;
        const lastPrice = findLastPurchasePrice(lastPrices, item.itemName);
        if (!lastPrice || lastPrice.unitPrice <= 0) return item;
        const master = purchaseItemMaster?.find(
          (entry: any) => entry.itemName.trim().toLocaleLowerCase() === item.itemName.trim().toLocaleLowerCase(),
        );
        const masterRate = Number(master?.rate) || 0;
        const updated = {
          ...item,
          unitPrice: masterRate > 0 ? masterRate : lastPrice.unitPrice,
          gstRate: item.gstRate || lastPrice.gstRate || Number(master?.gstPercent) || 0,
          uom: item.uom || lastPrice.uom || master?.uom || item.uom,
          lastEdited: "unitPrice" as const,
        };
        changed = true;
        return recalcItem(updated);
      });
      return changed ? next : current;
    });
  }, [lastPrices, purchaseItemMaster, purchaseItemMasterFetched, editId]);

  const addItem = () =>
    setItems([...items, { itemName: "", uom: "Kg", qty: 0, unitPrice: 0, totalPrice: 0, gstRate: 0, gstAmount: 0, netAmount: 0 }]);

  const removeItem = (index: number) => {
    if (items.length <= 1) return;
    setItems(items.filter((_, i) => i !== index));
  };

  const updateItem = (index: number, field: keyof InvoiceItem, value: any) => {
    const newItems = [...items];
    newItems[index] = { ...newItems[index], [field]: value };
    if (field === "unitPrice") newItems[index].lastEdited = "unitPrice";
    else if (field === "netAmount") newItems[index].lastEdited = "netAmount";
    if (field === "itemName") {
      const nameVal = String(value).trim().toLocaleLowerCase();
      if (lastPrices) {
        const match = findLastPurchasePrice(lastPrices, String(value));
        if (match) { newItems[index].unitPrice = match.unitPrice; newItems[index].gstRate = match.gstRate; newItems[index].lastEdited = "unitPrice"; }
      }
      if (purchaseItemMaster) {
        const masterMatch = purchaseItemMaster.find((p: any) => p.itemName.trim().toLocaleLowerCase() === nameVal.trim());
        if (masterMatch) {
          // Item Master rate wins — auto-fill unit price (user can still change it)
          const masterRate = Number(masterMatch.rate) || 0;
          if (masterRate > 0) { newItems[index].unitPrice = masterRate; newItems[index].lastEdited = "unitPrice"; }
          if (!newItems[index].gstRate || newItems[index].gstRate === 0) newItems[index].gstRate = Number(masterMatch.gstPercent) || 0;
          newItems[index].uom = masterMatch.uom || newItems[index].uom;
        }
      }
    }
    newItems[index] = recalcItem(newItems[index]);
    setItems(newItems);
  };

  const handleAddVendor = () => {
    if (!newVendorName.trim()) return;
    createVendorMutation.mutate({ name: newVendorName.trim() }, {
      onSuccess: () => { setVendorName(newVendorName.trim()); setNewVendorName(""); setShowNewVendor(false); toast({ title: "Vendor added" }); },
      onError: (err) => toast({ title: "Error", description: err.message, variant: "destructive" }),
    });
  };

  const itemCategory = (name: string): string => {
    const m = (purchaseItemMaster || []).find((p: any) => p.itemName.toLowerCase() === name.trim().toLowerCase());
    return m?.itemCategory || "";
  };
  const needsDates = (name: string) => DATE_REQUIRED_CATEGORIES.includes(itemCategory(name));

  const handleSave = () => {
    if (!clientName) { toast({ title: "Error", description: "Please select a client name", variant: "destructive" }); return; }
    if (!vendorName) { toast({ title: "Error", description: "Please select a vendor", variant: "destructive" }); return; }
    const validItems = items.filter(item => item.itemName.trim() !== "");
    if (validItems.length === 0) { toast({ title: "Error", description: "Please add at least one item", variant: "destructive" }); return; }
    for (const it of validItems) {
      if (needsDates(it.itemName) && (!it.mfgDate || !it.expiryDate)) {
        toast({ title: "Mfg / Expiry Date required", description: `"${it.itemName}" (${itemCategory(it.itemName)}) ke liye Manufacturing aur Expiry Date bharein`, variant: "destructive" });
        return;
      }
      if (it.mfgDate && it.expiryDate && it.expiryDate < it.mfgDate) {
        toast({ title: "Invalid dates", description: `"${it.itemName}": Expiry Date Mfg Date se pehle nahi ho sakti`, variant: "destructive" });
        return;
      }
    }

    const payload = {
      purchaseRequestId: purchaseRequestId || null,
      allPrIds: selectedPrIds.length > 0 ? selectedPrIds : undefined,
      djInvoiceNo: djInvoiceNo.trim() || undefined,
      clientName,
      vendorName,
      vendorInvoiceNo,
      date: format(date, "yyyy-MM-dd"),
      items: validItems.map(({ lastEdited, prDate, ...rest }) => rest),
    };

    if (editId) {
      updateMutation.mutate({ id: editId, ...payload }, {
        onSuccess: () => { rememberSaved(editId); toast({ title: "Invoice updated successfully" }); },
        onError: (err) => toast({ title: "Error", description: err.message, variant: "destructive" }),
      });
    } else {
      createMutation.mutate(payload, {
        onSuccess: async (inv: any) => {
          rememberSaved(inv?.id);
          toast({ title: `Invoice ${djInvoiceNo} created successfully` });
          // Stay on the form for quick entry: keep Date, Client and Vendor;
          // clear items and move DJ Invoice No to the next number automatically
          setItems([{ itemName: "", uom: "Kg", qty: 0, unitPrice: 0, totalPrice: 0, gstRate: 0, gstAmount: 0, netAmount: 0 }]);
          setVendorInvoiceNo("");
          setPurchaseRequestId(null);
          setSelectedPrIds([]);
          if (duplicateId) navigate("/purchase-invoice");
          try {
            const res = await fetch("/api/purchase-invoices/next-dj-no", { credentials: "include" });
            if (res.ok) {
              const d = await res.json();
              if (d?.djInvoiceNo) setDjInvoiceNo(d.djInvoiceNo);
            }
          } catch { /* keep old number; user can edit it */ }
        },
        onError: (err) => toast({ title: "Error", description: err.message, variant: "destructive" }),
      });
    }
  };

  const handleAddPayment = () => {
    if (!editId) { toast({ title: "Please save the invoice first before adding payments", variant: "destructive" }); return; }
    const amount = parseFloat(newPaymentAmount);
    if (!newPaymentDate || !amount || amount <= 0) { toast({ title: "Error", description: "Please enter a valid date and amount", variant: "destructive" }); return; }
    addPaymentMutation.mutate({
      invoiceId: editId,
      paymentDate: format(newPaymentDate, "yyyy-MM-dd"),
      amount,
      notes: newPaymentNotes.trim() || undefined,
    }, {
      onSuccess: () => {
        toast({ title: "Payment recorded" });
        setNewPaymentAmount("");
        setNewPaymentNotes("");
        setNewPaymentDate(new Date());
      },
      onError: (err) => toast({ title: "Error", description: err.message, variant: "destructive" }),
    });
  };

  const totals = items.reduce((acc, item) => ({
    qty: acc.qty + (Number(item.qty) || 0),
    totalPrice: acc.totalPrice + item.totalPrice,
    gstAmount: acc.gstAmount + item.gstAmount,
    netAmount: acc.netAmount + item.netAmount,
  }), { qty: 0, totalPrice: 0, gstAmount: 0, netAmount: 0 });

  const payments = editId ? (existingInvoice as any)?.payments || [] : [];
  const totalPaid = payments.reduce((sum: number, p: any) => sum + Number(p.amount), 0);
  const balance = totals.netAmount - totalPaid;
  const isPaid = balance <= 0 && totals.netAmount > 0;

  const isPending = createMutation.isPending || updateMutation.isPending;

  if (duplicateId && (sourceLoading || sourceError || !existingInvoice)) {
    return (
      <Layout>
        <div className="flex flex-col items-center gap-3 py-12">
          {sourceLoading ? <Loader2 className="w-8 h-8 animate-spin" /> : <>
            <p>Could not load the invoice to duplicate.</p>
            <Button onClick={() => refetchSource()}>Retry</Button>
            <Link href="/"><Button variant="outline">Back to Dashboard</Button></Link>
          </>}
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <datalist id="invoice-item-suggestions">
        {(purchaseItemMaster || []).map((item: any) => (
          <option key={item.id} value={item.itemName} />
        ))}
      </datalist>

      <div className="max-w-5xl mx-auto space-y-4">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Link href={lastInvoiceId ? `/purchase-invoice/${lastInvoiceId}/pdf` : "/"}>
            <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground" data-testid="button-back">
              <ArrowLeft className="w-4 h-4" /> Back{lastInvoiceId ? " (Last Invoice)" : ""}
            </Button>
          </Link>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setSearchOpen(true)} data-testid="button-search-purchase-invoice">
            <Search className="w-4 h-4" /> Search Invoices
          </Button>
        </div>

        <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader><DialogTitle>Search Purchase Invoices</DialogTitle></DialogHeader>
            <Input
              aria-label="Search purchase invoices"
              placeholder="Invoice number, vendor, client or date"
              value={invoiceSearch}
              onChange={event => setInvoiceSearch(event.target.value)}
              data-testid="input-search-purchase-invoice"
            />
            <div className="max-h-80 overflow-y-auto divide-y">
              {invoicesLoading ? <p className="py-4 text-sm text-muted-foreground">Loading invoices...</p> :
                invoicesError ? <div className="py-4 space-y-2"><p className="text-sm text-destructive">Could not load invoices.</p><Button variant="outline" size="sm" onClick={() => refetchInvoices()}>Retry</Button></div> :
                matchingInvoices.length === 0 ? <p className="py-4 text-sm text-muted-foreground">No invoices found.</p> :
                matchingInvoices.map(invoice => (
                  <div key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`search-invoice-${invoice.id}`}>
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold">{invoice.djInvoiceNo || `#${invoice.serialNumber ?? invoice.id}`}</p>
                      <p className="text-xs text-muted-foreground">{invoice.clientName} · {invoice.vendorName} · {String(invoice.date).slice(0, 10)}</p>
                      {invoice.vendorInvoiceNo && <p className="text-xs text-muted-foreground">Vendor invoice: {invoice.vendorInvoiceNo}</p>}
                    </div>
                    <div className="flex gap-1">
                      <Link href={`/purchase-invoice/${invoice.id}/pdf`}><Button variant="outline" size="sm" onClick={() => setSearchOpen(false)} data-testid={`button-view-search-invoice-${invoice.id}`}>View</Button></Link>
                      <Link href={`/purchase-invoice/${invoice.id}/duplicate`}><Button variant="outline" size="sm" onClick={() => setSearchOpen(false)} data-testid={`button-duplicate-search-invoice-${invoice.id}`}><Copy className="w-4 h-4 mr-1" /> Duplicate</Button></Link>
                    </div>
                  </div>
                ))}
            </div>
          </DialogContent>
        </Dialog>

        {/* Tab switcher: Invoice / Payment Out */}
        {!editId && (
          <div className="flex gap-2">
            <Button
              variant={mainTab === "invoice" ? "default" : "outline"}
              size="sm"
              className={mainTab === "invoice" ? "bg-gradient-to-r from-rose-500 to-pink-600 text-white" : ""}
              onClick={() => setMainTab("invoice")}
              data-testid="tab-invoice"
            >
              <Receipt className="w-4 h-4 mr-1.5" /> Purchase Invoice
            </Button>
            <Button
              variant={mainTab === "paymentout" ? "default" : "outline"}
              size="sm"
              className={mainTab === "paymentout" ? "bg-gradient-to-r from-indigo-500 to-violet-600 text-white" : ""}
              onClick={() => setMainTab("paymentout")}
              data-testid="tab-payment-out"
            >
              <IndianRupee className="w-4 h-4 mr-1.5" /> Payment Out
            </Button>
          </div>
        )}

        {mainTab === "paymentout" && !editId ? <PaymentOutTab /> : <>

        {/* Hero card */}
        <Card className="border-0 shadow-lg overflow-hidden">
          <div className="bg-gradient-to-r from-rose-500 to-pink-600 px-5 py-4 text-white">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center">
                  <Receipt className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold flex items-center gap-2">
                    {editId ? "Edit Purchase Invoice" : duplicateId ? "Duplicate Purchase Invoice" : "New Purchase Invoice"}
                    {djInvoiceNo && <span className="bg-white/20 text-white text-sm px-2.5 py-0.5 rounded-full font-mono">{djInvoiceNo}</span>}
                  </h1>
                  <p className="text-rose-100 text-xs">{editId ? "Update invoice details and manage payments" : duplicateId ? "Review the copied items and enter a new vendor invoice number before saving." : "Create a direct purchase invoice"}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {editId && (
                  <Link href={`/purchase-invoice/${editId}/duplicate`}>
                    <Button variant="ghost" className="bg-white/10 hover:bg-white/20 text-white border-0 gap-1.5" data-testid="button-duplicate-invoice">
                      <Copy className="w-4 h-4" /> Duplicate
                    </Button>
                  </Link>
                )}
                {editId && (
                  <Link href={`/purchase-invoice/${editId}/pdf`}>
                    <Button variant="ghost" className="bg-white/10 hover:bg-white/20 text-white border-0 gap-1.5" data-testid="button-print-invoice">
                      <Printer className="w-4 h-4" /> Print
                    </Button>
                  </Link>
                )}
                <Button
                  onClick={handleSave}
                  disabled={isPending}
                  className="bg-white text-rose-600 hover:bg-rose-50 border-0 shadow-md font-semibold"
                  data-testid="button-save-invoice"
                >
                  {isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
                  {editId ? "Update Invoice" : "Save Invoice"}
                </Button>
              </div>
            </div>
          </div>

          <CardContent className="p-4 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              {/* DJ Invoice No */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">DJ Invoice No.</Label>
                <div className="relative">
                  <Input
                    value={djInvoiceNo}
                    onChange={(e) => setDjInvoiceNo(e.target.value.toUpperCase())}
                    placeholder="DJ001"
                    className="font-mono font-bold text-rose-600 dark:text-rose-400 pl-3"
                    data-testid="input-dj-invoice-no"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Date</Label>
                <DatePicker date={date} setDate={(d) => d && setDate(d)} dateFormat="dd-MM-yyyy (EEEE)" />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Client Name</Label>
                <Select value={clientName} onValueChange={setClientName}>
                  <SelectTrigger data-testid="select-client-name">
                    <SelectValue placeholder="Select client" />
                  </SelectTrigger>
                  <SelectContent>
                    {(clients || []).map((c: any) => (
                      <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Vendor Name</Label>
                {showNewVendor ? (
                  <div className="flex gap-2">
                    <Input placeholder="New vendor name" value={newVendorName} onChange={(e) => setNewVendorName(e.target.value)} data-testid="input-new-vendor" />
                    <Button size="sm" onClick={handleAddVendor} disabled={createVendorMutation.isPending}>
                      {createVendorMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Add"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setShowNewVendor(false)}>Cancel</Button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Select value={vendorName} onValueChange={setVendorName}>
                      <SelectTrigger data-testid="select-vendor"><SelectValue placeholder="Select vendor" /></SelectTrigger>
                      <SelectContent>
                        {filteredVendors.map((v: any) => (
                          <SelectItem key={v.id} value={v.name}>{v.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" onClick={() => setShowNewVendor(true)} title="Add new vendor">
                      <Store className="w-4 h-4" />
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Vendor Invoice No.</Label>
                <Input placeholder="Invoice number" value={vendorInvoiceNo} onChange={(e) => setVendorInvoiceNo(e.target.value)} data-testid="input-vendor-invoice-no" />
              </div>
            </div>

            {/* Optional: Load from multiple PRs */}
            {!editId && allApprovedPRs.length > 0 && (
              <div className="border border-dashed border-rose-200 dark:border-rose-800/50 rounded-xl p-3 space-y-2">
                <div className="flex items-center gap-2 text-sm font-medium text-rose-700 dark:text-rose-400">
                  <ListChecks className="w-4 h-4" />
                  Load items from Purchase Requests
                  {selectedPrIds.length > 0 && (
                    <span className="bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400 text-xs px-2 py-0.5 rounded-full font-semibold">
                      {selectedPrIds.length} selected
                    </span>
                  )}
                </div>

                <Popover open={prPopoverOpen} onOpenChange={setPrPopoverOpen}>
                  <PopoverTrigger asChild>
                    <Button type="button" variant="outline" className="w-full justify-start border-rose-200 dark:border-rose-800 text-left font-normal" data-testid="button-select-prs">
                      <FileText className="w-4 h-4 mr-2 text-rose-500 shrink-0" />
                      {selectedPrIds.length === 0
                        ? <span className="text-muted-foreground">Select approved Purchase Requests…</span>
                        : <span className="truncate">{allApprovedPRs.filter((p: any) => selectedPrIds.includes(p.id)).map((p: any) => (p as any).prCode || `#${p.serialNumber}`).join(", ")}</span>
                      }
                      <ChevronDown className="w-4 h-4 ml-auto shrink-0 text-muted-foreground" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-96 p-2" align="start">
                    <p className="text-xs font-semibold text-muted-foreground uppercase px-2 pb-2">Approved Purchase Requests</p>
                    <div className="space-y-1 max-h-60 overflow-y-auto">
                      {allApprovedPRs.map((pr: any) => {
                        const isInvoiced = !!pr.invoiced;
                        return (
                          <label key={pr.id} className={`flex items-start gap-2.5 px-2 py-2 rounded-lg transition-colors ${isInvoiced ? 'opacity-50 cursor-not-allowed' : selectedPrIds.includes(pr.id) ? 'bg-rose-50 dark:bg-rose-950/20 cursor-pointer' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer'}`}>
                            <Checkbox
                              checked={selectedPrIds.includes(pr.id)}
                              onCheckedChange={() => !isInvoiced && togglePrSelection(pr.id)}
                              disabled={isInvoiced}
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium flex items-center gap-1.5">
                                {(pr as any).prCode || `#${pr.serialNumber}`} — {pr.clientName}
                                {isInvoiced && <span className="text-[10px] bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 px-1.5 py-0.5 rounded font-semibold">Invoiced</span>}
                              </div>
                              <div className="text-xs text-muted-foreground">{format(new Date(pr.date), "dd-MM-yyyy")} · {(pr.items || []).filter((i: any) => i.approved).length} approved items</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                    <div className="pt-2 border-t mt-2 flex gap-2">
                      <Button size="sm" variant="ghost" className="text-xs" onClick={() => setSelectedPrIds(approvedPRs.map((p: any) => p.id))}>
                        Select All
                      </Button>
                      <Button size="sm" variant="ghost" className="text-xs" onClick={() => setSelectedPrIds([])}>
                        Clear
                      </Button>
                    </div>
                  </PopoverContent>
                </Popover>

                {selectedPrIds.length > 0 && (
                  <Button
                    type="button"
                    onClick={loadItemsFromSelectedPRs}
                    className="w-full bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 border-0 text-white"
                    data-testid="button-load-pr-items"
                  >
                    <ListChecks className="w-4 h-4 mr-2" />
                    Load Items from {selectedPrIds.length} Selected PR{selectedPrIds.length > 1 ? 's' : ''}
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Items card */}
        <Card className="border-0 shadow-lg overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-slate-700 to-slate-800 text-white pb-3 pt-4">
            <CardTitle className="flex items-center justify-between text-base">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5" />
                Invoice Items
                <span className="text-sm font-normal bg-white/20 px-2 py-0.5 rounded-full">{items.filter(i => i.itemName).length}</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer select-none text-white/80 hover:text-white text-xs font-normal" title="Show calculator button next to Qty">
                  <input
                    type="checkbox"
                    checked={showCalcBtn}
                    onChange={e => setShowCalcBtn(e.target.checked)}
                    className="w-3.5 h-3.5 accent-emerald-400 cursor-pointer"
                    data-testid="checkbox-show-calc"
                  />
                  <Calculator className="w-3.5 h-3.5" /> Calc
                </label>
                <Button size="sm" variant="ghost" onClick={addItem} className="text-white/90 hover:text-white hover:bg-white/20 gap-1" data-testid="button-add-item">
                  <Plus className="w-4 h-4" /> Add Item
                </Button>
              </div>
            </CardTitle>
          </CardHeader>

          <CardContent className="p-0">
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/50 border-b">
                    <th className="text-left py-2.5 px-3 text-xs font-semibold text-muted-foreground w-8">#</th>
                    <th className="text-left py-2.5 px-2 text-xs font-semibold text-muted-foreground">Item Name</th>
                    <th className="text-left py-2.5 px-2 text-xs font-semibold text-muted-foreground w-20">UOM</th>
                    <th className="text-right py-2.5 px-2 text-xs font-semibold text-muted-foreground w-20">Qty</th>
                    <th className="text-right py-2.5 px-2 text-xs font-semibold text-muted-foreground w-24">Unit Price</th>
                    <th className="text-right py-2.5 px-2 text-xs font-semibold text-muted-foreground w-24">Total Price</th>
                    <th className="text-center py-2.5 px-2 text-xs font-semibold text-muted-foreground w-20">GST %</th>
                    <th className="text-right py-2.5 px-2 text-xs font-semibold text-muted-foreground w-24">GST Amt</th>
                    <th className="text-right py-2.5 px-2 text-xs font-semibold text-rose-600 dark:text-rose-400 w-24">Net Amt</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, index) => (
                    <Fragment key={index}>
                    <tr className={`${item.itemName.trim() ? "" : "border-b "}last:border-0 hover:bg-slate-50/50 dark:hover:bg-slate-800/20 transition-colors`}>
                      <td className="py-2 px-3 text-muted-foreground text-xs">{index + 1}</td>
                      <td className="py-2 px-2">
                        <Input value={item.itemName} onChange={(e) => updateItem(index, "itemName", e.target.value)} list="invoice-item-suggestions" placeholder="Item name" className="h-8" data-testid={`input-item-name-${index}`} />
                        {item.prDate && (
                          <div className="text-[10px] text-rose-500 dark:text-rose-400 font-medium mt-0.5 pl-1">PR: {format(new Date(item.prDate), "dd-MM-yyyy")}</div>
                        )}
                      </td>
                      <td className="py-2 px-2">
                        <Select value={item.uom} onValueChange={(v) => updateItem(index, "uom", v)}>
                          <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                          <SelectContent>{UOM_OPTIONS.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1">
                          <Input type="number" value={item.qty || ""} onChange={(e) => updateItem(index, "qty", Number(e.target.value) || 0)} className="h-8 text-right w-full" data-testid={`input-qty-${index}`} />
                          {showCalcBtn && (
                            <button type="button" onClick={() => { setCalcIndex(index); setCalcOpen(true); }} className="h-8 w-7 shrink-0 flex items-center justify-center rounded border border-input bg-background hover:bg-accent hover:border-primary transition-colors" data-testid={`button-qty-calc-${index}`} title="Open calculator">
                              <Calculator className="w-3.5 h-3.5 text-muted-foreground" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-2">
                        <Input type="number" value={item.unitPrice || ""} onChange={(e) => updateItem(index, "unitPrice", Number(e.target.value) || 0)} className="h-8 text-right" />
                        {findLastPurchasePrice(lastPrices, item.itemName) && (
                          <div className="mt-0.5 text-[10px] text-muted-foreground text-right">
                            Last purchase: ₹{findLastPurchasePrice(lastPrices, item.itemName)?.unitPrice}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-xs text-muted-foreground">{item.totalPrice.toFixed(2)}</td>
                      <td className="py-2 px-2">
                        <Select value={item.gstRate.toString()} onValueChange={(v) => updateItem(index, "gstRate", Number(v))}>
                          <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                          <SelectContent>{GST_RATES.map(r => <SelectItem key={r} value={r.toString()}>{r}%</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-xs text-muted-foreground">{item.gstAmount.toFixed(2)}</td>
                      <td className="py-2 px-2">
                        <Input type="number" value={item.netAmount || ""} onChange={(e) => updateItem(index, "netAmount", Number(e.target.value) || 0)} className="h-8 text-right font-mono font-semibold text-rose-600 dark:text-rose-400" />
                      </td>
                      <td className="py-2 px-2">
                        <Button size="sm" variant="ghost" onClick={() => removeItem(index)} className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10" disabled={items.length <= 1}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                    {item.itemName.trim() !== "" && (
                      <tr className="border-b bg-slate-50/40 dark:bg-slate-800/10">
                        <td></td>
                        <td colSpan={9} className="pb-2 px-2">
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <span className="text-muted-foreground">
                              {needsDates(item.itemName)
                                ? <>Mfg / Expiry Date <span className="text-red-500 font-semibold">* required ({itemCategory(item.itemName)})</span></>
                                : <>Mfg / Expiry Date <span className="text-muted-foreground/70">(optional)</span></>}
                            </span>
                            <label className="flex items-center gap-1">Mfg
                              <Input type="date" value={item.mfgDate || ""} onChange={(e) => updateItem(index, "mfgDate", e.target.value)} className="h-7 w-36 text-xs" data-testid={`input-mfg-date-${index}`} />
                            </label>
                            <label className="flex items-center gap-1">Expiry
                              <Input type="date" value={item.expiryDate || ""} min={item.mfgDate || undefined} onChange={(e) => updateItem(index, "expiryDate", e.target.value)} className="h-7 w-36 text-xs" data-testid={`input-expiry-date-${index}`} />
                            </label>
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-rose-50 dark:bg-rose-950/20 border-t-2 border-rose-200 dark:border-rose-800/50 font-semibold">
                    <td colSpan={3} className="py-3 px-3 text-right text-sm">Totals:</td>
                    <td className="py-3 px-2 text-right font-mono text-sm" data-testid="text-total-qty">{totals.qty.toFixed(2)}</td>
                    <td></td>
                    <td className="py-3 px-2 text-right font-mono text-sm">{totals.totalPrice.toFixed(2)}</td>
                    <td></td>
                    <td className="py-3 px-2 text-right font-mono text-sm">{totals.gstAmount.toFixed(2)}</td>
                    <td className="py-3 px-2 text-right font-mono text-sm text-rose-600 dark:text-rose-400 font-bold">₹{totals.netAmount.toFixed(2)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile item cards */}
            <div className="md:hidden divide-y">
              {items.map((item, index) => (
                <div key={index} className="p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted-foreground bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full">Item #{index + 1}</span>
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:bg-destructive/10" onClick={() => removeItem(index)} disabled={items.length <= 1}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Item Name</Label>
                    <Input value={item.itemName} onChange={(e) => updateItem(index, "itemName", e.target.value)} list="invoice-item-suggestions" placeholder="Enter item name" className="h-9 mt-1" />
                    {item.prDate && (
                      <div className="text-[10px] text-rose-500 dark:text-rose-400 font-medium mt-1 pl-0.5">PR Date: {format(new Date(item.prDate), "dd-MM-yyyy")}</div>
                    )}
                  </div>
                  {item.itemName.trim() !== "" && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs text-muted-foreground">Mfg Date{needsDates(item.itemName) && <span className="text-red-500"> *</span>}</Label>
                        <Input type="date" value={item.mfgDate || ""} onChange={(e) => updateItem(index, "mfgDate", e.target.value)} className="h-9 mt-1" />
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground">Expiry Date{needsDates(item.itemName) && <span className="text-red-500"> *</span>}</Label>
                        <Input type="date" value={item.expiryDate || ""} min={item.mfgDate || undefined} onChange={(e) => updateItem(index, "expiryDate", e.target.value)} className="h-9 mt-1" />
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <Label className="text-xs text-muted-foreground">UOM</Label>
                      <Select value={item.uom} onValueChange={(v) => updateItem(index, "uom", v)}>
                        <SelectTrigger className="h-9 mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>{UOM_OPTIONS.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Qty</Label>
                      <div className="flex items-center gap-1 mt-1">
                        <Input type="number" value={item.qty || ""} onChange={(e) => updateItem(index, "qty", Number(e.target.value) || 0)} className="h-9 text-right w-full" data-testid={`input-qty-mobile-${index}`} />
                        {showCalcBtn && (
                          <button type="button" onClick={() => { setCalcIndex(index); setCalcOpen(true); }} className="h-9 w-8 shrink-0 flex items-center justify-center rounded border border-input bg-background hover:bg-accent hover:border-primary transition-colors" data-testid={`button-qty-calc-mobile-${index}`} title="Open calculator">
                            <Calculator className="w-4 h-4 text-muted-foreground" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Unit Price</Label>
                      <Input type="number" value={item.unitPrice || ""} onChange={(e) => updateItem(index, "unitPrice", Number(e.target.value) || 0)} className="h-9 text-right mt-1" />
                      {findLastPurchasePrice(lastPrices, item.itemName) && (
                        <div className="mt-0.5 text-[10px] text-muted-foreground text-right">
                          Last purchase: ₹{findLastPurchasePrice(lastPrices, item.itemName)?.unitPrice}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <Label className="text-xs text-muted-foreground">GST %</Label>
                      <Select value={item.gstRate.toString()} onValueChange={(v) => updateItem(index, "gstRate", Number(v))}>
                        <SelectTrigger className="h-9 mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>{GST_RATES.map(r => <SelectItem key={r} value={r.toString()}>{r}%</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">GST Amt</Label>
                      <div className="h-9 mt-1 flex items-center justify-end font-mono text-sm bg-muted/30 rounded-md px-2 text-muted-foreground">₹{item.gstAmount.toFixed(2)}</div>
                    </div>
                    <div>
                      <Label className="text-xs font-semibold text-rose-600 dark:text-rose-400">Net Amt</Label>
                      <Input type="number" value={item.netAmount || ""} onChange={(e) => updateItem(index, "netAmount", Number(e.target.value) || 0)} className="h-9 mt-1 text-right font-mono font-semibold text-rose-600 dark:text-rose-400" />
                    </div>
                  </div>
                </div>
              ))}
              <div className="p-3 bg-rose-50 dark:bg-rose-950/20 space-y-1.5">
                <div className="flex justify-between text-sm text-muted-foreground"><span>Total Qty</span><span className="font-mono" data-testid="text-total-qty-mobile">{totals.qty.toFixed(2)}</span></div>
                <div className="flex justify-between text-sm text-muted-foreground"><span>Total Price</span><span className="font-mono">₹{totals.totalPrice.toFixed(2)}</span></div>
                <div className="flex justify-between text-sm text-muted-foreground"><span>Total GST</span><span className="font-mono">₹{totals.gstAmount.toFixed(2)}</span></div>
                <div className="flex justify-between text-base font-bold text-rose-600 dark:text-rose-400 border-t border-rose-200 dark:border-rose-800/50 pt-1.5"><span>Grand Total</span><span className="font-mono">₹{totals.netAmount.toFixed(2)}</span></div>
              </div>
            </div>

            <div className="p-3 border-t">
              <Button variant="outline" onClick={addItem} className="w-full gap-1.5" data-testid="button-add-item-bottom">
                <Plus className="w-4 h-4" /> Add Another Item
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Payment Tracking Card — shown in both new and edit mode */}
        <Card className="border-0 shadow-lg overflow-hidden">
          <CardHeader className={`pb-3 pt-4 text-white ${isPaid ? 'bg-gradient-to-r from-emerald-500 to-green-600' : 'bg-gradient-to-r from-violet-600 to-purple-700'}`}>
            <CardTitle className="flex items-center justify-between text-base">
              <div className="flex items-center gap-2">
                {isPaid ? <CheckCircle2 className="w-5 h-5" /> : <IndianRupee className="w-5 h-5" />}
                Payment Tracking
                {isPaid && <span className="bg-white/20 text-white text-xs px-2 py-0.5 rounded-full font-semibold">FULLY PAID</span>}
              </div>
              {editId && (
                <div className="flex items-center gap-3 text-xs text-white/80">
                  <button
                    type="button"
                    onClick={() => applyAdvanceMutation.mutate(editId, {
                      onSuccess: () => toast({ title: "Advance adjustment updated" }),
                      onError: (e: any) => toast({ title: e.message || "Update failed", variant: "destructive" }),
                    })}
                    disabled={applyAdvanceMutation.isPending}
                    className="flex items-center gap-1 bg-white/15 hover:bg-white/25 rounded px-2 py-1 font-semibold text-white transition-colors disabled:opacity-60"
                    title="Re-check this vendor's bills and apply any advance automatically"
                    data-testid="button-apply-advance"
                  >
                    {applyAdvanceMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Update
                  </button>
                  <span>Grand Total: <span className="font-mono font-bold text-white">₹{totals.netAmount.toFixed(2)}</span></span>
                  <span>Paid: <span className="font-mono font-bold text-white">₹{totalPaid.toFixed(2)}</span></span>
                  {!isPaid && balance > 0 && <span>Balance: <span className="font-mono font-bold text-yellow-200">₹{balance.toFixed(2)}</span></span>}
                  {balance < 0 && <span>Extra Paid: <span className="font-mono font-bold text-emerald-200">₹{Math.abs(balance).toFixed(2)}</span></span>}
                </div>
              )}
            </CardTitle>
          </CardHeader>

          <CardContent className="p-4 sm:p-6 space-y-4">
            {!editId && (
              <p className="text-sm text-muted-foreground text-center py-2 bg-muted/30 rounded-lg">
                Save the invoice first, then come back to record payments here.
              </p>
            )}

            {editId && (
              <>
                {/* Payment progress bar */}
                {totals.netAmount > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Payment Progress</span>
                      <span className="font-semibold">{Math.round((totalPaid / totals.netAmount) * 100)}%</span>
                    </div>
                    <div className="h-2.5 bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${isPaid ? 'bg-emerald-500' : 'bg-violet-500'}`}
                        style={{ width: `${Math.min(100, (totalPaid / totals.netAmount) * 100)}%` }}
                      />
                    </div>
                    <div className="flex justify-end text-xs font-semibold">
                      {balance > 0 && <span className="text-rose-600">Balance: ₹{balance.toFixed(2)}</span>}
                      {balance < 0 && <span className="text-emerald-600">Extra Paid: ₹{Math.abs(balance).toFixed(2)} — will adjust against this vendor's next bill</span>}
                      {balance === 0 && <span className="text-emerald-600">Fully settled</span>}
                    </div>
                  </div>
                )}

                {/* Existing payments list */}
                {payments.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold text-muted-foreground flex items-center gap-1.5">
                      <CalendarCheck className="w-4 h-4" /> Payment Records ({djInvoiceNo})
                    </h4>
                    <div className="border rounded-lg divide-y overflow-hidden">
                      {payments.map((p: any, idx: number) => (
                        <div key={p.id} data-testid={`payment-record-${p.id}`}>
                          {editingPaymentId === p.id ? (
                            /* Inline edit form */
                            <div className="px-3 py-3 bg-violet-50 dark:bg-violet-950/20 space-y-2">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <div className="space-y-1">
                                  <Label className="text-xs text-muted-foreground">Payment Date</Label>
                                  <DatePicker date={editPaymentDate} setDate={(d) => d && setEditPaymentDate(d)} />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-xs text-muted-foreground">Amount (₹)</Label>
                                  <Input type="number" value={editPaymentAmount} onChange={(e) => setEditPaymentAmount(e.target.value)} className="font-mono h-9" data-testid={`input-edit-payment-amount-${p.id}`} />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-xs text-muted-foreground">Notes</Label>
                                  <Input value={editPaymentNotes} onChange={(e) => setEditPaymentNotes(e.target.value)} placeholder="e.g. Cheque No." className="h-9" data-testid={`input-edit-payment-notes-${p.id}`} />
                                </div>
                              </div>
                              <div className="flex gap-2 justify-end">
                                <Button size="sm" variant="outline" onClick={() => setEditingPaymentId(null)} className="h-8 text-xs" data-testid={`button-cancel-edit-payment-${p.id}`}>Cancel</Button>
                                <Button size="sm" onClick={handleUpdatePayment} disabled={updatePaymentMutation.isPending} className="h-8 text-xs bg-violet-600 hover:bg-violet-700 text-white" data-testid={`button-save-edit-payment-${p.id}`}>
                                  {updatePaymentMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <Save className="w-3 h-3 mr-1" />} Save
                                </Button>
                              </div>
                            </div>
                          ) : (
                            /* Normal view row */
                            <div className="flex items-center justify-between px-3 py-2.5 bg-white dark:bg-transparent hover:bg-slate-50 dark:hover:bg-slate-800/20">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-full bg-violet-100 dark:bg-violet-900/30 text-violet-600 dark:text-violet-400 flex items-center justify-center text-xs font-bold shrink-0">{idx + 1}</div>
                                <div>
                                  <div className="text-sm font-semibold">₹{Number(p.amount).toFixed(2)}</div>
                                  <div className="text-xs text-muted-foreground">{format(new Date(p.paymentDate), "dd-MM-yyyy")}{p.notes && ` · ${p.notes}`}</div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1">
                                <Button size="icon" variant="ghost" className="h-7 w-7 text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/30" onClick={() => startEditPayment(p)} data-testid={`button-edit-payment-${p.id}`}>
                                  <Pencil className="w-3.5 h-3.5" />
                                </Button>
                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:bg-destructive/10" data-testid={`button-delete-payment-${p.id}`}>
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </Button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent>
                                    <AlertDialogHeader>
                                      <AlertDialogTitle>Delete this payment record?</AlertDialogTitle>
                                      <AlertDialogDescription>Payment of ₹{Number(p.amount).toFixed(2)} on {format(new Date(p.paymentDate), "dd-MM-yyyy")} will be removed.</AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                                      <AlertDialogAction onClick={() => deletePaymentMutation.mutate(p.id)} className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">Delete</AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Add payment form */}
                <div className="space-y-3 border border-dashed border-violet-200 dark:border-violet-800/50 rounded-lg p-4">
                  <h4 className="text-sm font-semibold flex items-center gap-1.5 text-violet-700 dark:text-violet-400">
                    <Plus className="w-4 h-4" /> Add Payment Record
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Payment Date</Label>
                      <DatePicker date={newPaymentDate} setDate={(d) => d && setNewPaymentDate(d)} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Amount (₹)</Label>
                      <Input
                        type="number"
                        placeholder="0.00"
                        value={newPaymentAmount}
                        onChange={(e) => setNewPaymentAmount(e.target.value)}
                        className="font-mono"
                        data-testid="input-payment-amount"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Notes (optional)</Label>
                      <Input
                        placeholder="e.g. Cheque No."
                        value={newPaymentNotes}
                        onChange={(e) => setNewPaymentNotes(e.target.value)}
                        data-testid="input-payment-notes"
                      />
                    </div>
                  </div>
                  <Button
                    onClick={handleAddPayment}
                    disabled={addPaymentMutation.isPending || !newPaymentAmount}
                    className="w-full bg-gradient-to-r from-violet-600 to-purple-700 hover:from-violet-700 hover:to-purple-800 text-white gap-2"
                    data-testid="button-add-payment"
                  >
                    {addPaymentMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />}
                    Record Payment
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Bottom save button */}
        <div className="pb-4">
          <Button onClick={handleSave} disabled={isPending} className="w-full bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 text-white shadow-lg gap-2" size="lg" data-testid="button-save-invoice-bottom">
            {isPending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
            {editId ? "Update Invoice" : "Save Invoice"}
          </Button>
        </div>
        </>}
      </div>

      {/* Qty Calculator Dialog */}
      <Dialog open={calcOpen} onOpenChange={setCalcOpen}>
        <DialogContent className="p-0 w-auto max-w-[320px]">
          <DialogHeader className="px-4 pt-4 pb-0">
            <DialogTitle className="text-base flex items-center gap-2">
              <Calculator className="w-4 h-4 text-primary" /> Qty Calculator
            </DialogTitle>
          </DialogHeader>
          <QtyCalculator
            itemName={items[calcIndex]?.itemName || ""}
            uom={items[calcIndex]?.uom || ""}
            current={items[calcIndex]?.qty || 0}
            onConfirm={(v) => updateItem(calcIndex, "qty", v)}
            onClose={() => setCalcOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
