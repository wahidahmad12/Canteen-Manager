import { useEffect, useMemo, useState } from "react";
import { useLang } from "@/contexts/language-context";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

type RateItem = { itemId: number; field: string; name: string; rate: number };
type RateClient = { clientId: number; key: string; name: string; items: RateItem[] };
type RateHistoryRow = {
  id: number;
  itemName: string;
  oldRate: number | null;
  newRate: number;
  rate: number;
  effectiveFrom: string;
  createdAt: string;
};

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function RateUpdateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { tr } = useLang();
  const { toast } = useToast();
  const [effectiveFrom, setEffectiveFrom] = useState(currentMonth);
  const [clients, setClients] = useState<RateClient[]>([]);
  const [initial, setInitial] = useState<Record<string, number>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [selectedClients, setSelectedClients] = useState<number[]>([]);
  const [allItemId, setAllItemId] = useState("");
  const [allRate, setAllRate] = useState("");
  const [adjustment, setAdjustment] = useState("");
  const [adjustmentMode, setAdjustmentMode] = useState<"percent" | "amount">("percent");
  const [historyClientId, setHistoryClientId] = useState<number | null>(null);
  const [history, setHistory] = useState<RateHistoryRow[]>([]);
  const [saving, setSaving] = useState(false);

  const loadRates = async (month: string) => {
    const response = await fetch(`/api/rates/current?month=${month}`, { credentials: "include" });
    if (!response.ok) throw new Error("Failed to load rates");
    const data: RateClient[] = await response.json();
    const next: Record<string, number> = {};
    for (const client of data) for (const item of client.items) next[`${client.clientId}:${item.itemId}`] = Number(item.rate);
    setClients(data);
    setInitial(next);
    setValues(Object.fromEntries(Object.entries(next).map(([key, value]) => [key, String(value)])));
    setSelectedClients(data.map(client => client.clientId));
    if (data[0] && historyClientId === null) setHistoryClientId(data[0].clientId);
  };

  useEffect(() => {
    if (!open) return;
    loadRates(effectiveFrom).catch(error => toast({ title: "Unable to load rates", description: error.message, variant: "destructive" }));
  }, [open, effectiveFrom]);

  useEffect(() => {
    if (!open || historyClientId === null) return;
    fetch(`/api/rates/history/${historyClientId}`, { credentials: "include" })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("Failed to load history")))
      .then(setHistory)
      .catch(error => toast({ title: "Unable to load history", description: error.message, variant: "destructive" }));
  }, [open, historyClientId]);

  const items = useMemo(() => {
    const map = new Map<number, RateItem>();
    for (const client of clients) for (const item of client.items) map.set(item.itemId, item);
    return Array.from(map.values());
  }, [clients]);

  const changed = useMemo(() => Object.entries(values).filter(([key, value]) => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 && number !== initial[key];
  }), [initial, values]);

  const setForClients = (itemId: number, updater: (rate: number) => number) => {
    setValues(prev => {
      const next = { ...prev };
      for (const client of clients) {
        if (!selectedClients.includes(client.clientId)) continue;
        const item = client.items.find(entry => entry.itemId === itemId);
        if (!item) continue;
        next[`${client.clientId}:${itemId}`] = String(Math.max(0, updater(Number(prev[`${client.clientId}:${itemId}`] ?? item.rate))));
      }
      return next;
    });
  };

  const save = async () => {
    if (effectiveFrom < currentMonth()) {
      toast({ title: "Invalid month", description: "Rates cannot be updated for a previous month.", variant: "destructive" });
      return;
    }
    const changes = changed.map(([key, value]) => {
      const [clientId, itemId] = key.split(":").map(Number);
      return { clientId, itemId, rate: Number(value) };
    });
    if (!changes.length) return;
    setSaving(true);
    try {
      const response = await fetch("/api/rates/bulk-update", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ effectiveFrom, changes }),
      });
      if (!response.ok) throw new Error((await response.json()).message || "Failed to save rates");
      await loadRates(effectiveFrom);
      toast({ title: tr("rateUpdateSuccess"), description: tr("previousMonthsUnchanged") });
    } catch (error: any) {
      toast({ title: "Unable to save rates", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tr("updateRates")}</DialogTitle>
          <DialogDescription>{tr("previousMonthsUnchanged")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">{tr("effectiveFrom")}
            <input type="month" min={currentMonth()} value={effectiveFrom} onChange={event => setEffectiveFrom(event.target.value)} className="block border rounded px-2 py-1 bg-background" />
          </label>
          <div className="text-xs text-muted-foreground">{tr("changedCells")}: {changed.length}</div>
        </div>
        <div className="rounded border p-3 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{tr("applyAllClients")}
              <select value={allItemId} onChange={event => setAllItemId(event.target.value)} className="block border rounded px-2 py-1 bg-background">
                <option value="">Select item</option>
                {items.map(item => <option key={item.itemId} value={item.itemId}>{item.name}</option>)}
              </select>
            </label>
            <input type="number" min="0" step="0.001" value={allRate} onChange={event => setAllRate(event.target.value)} placeholder="Rate" className="border rounded px-2 py-1 bg-background" />
            <Button type="button" variant="outline" onClick={() => {
              const itemId = Number(allItemId);
              const rate = Number(allRate);
              if (itemId && Number.isFinite(rate) && rate >= 0) setForClients(itemId, () => rate);
            }}>Apply</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{tr("increaseBy")}</span>
            <select value={adjustmentMode} onChange={event => setAdjustmentMode(event.target.value as "percent" | "amount")} className="border rounded px-2 py-1 bg-background">
              <option value="percent">{tr("increasePercent")}</option>
              <option value="amount">{tr("increaseAmount")}</option>
            </select>
            <input type="number" value={adjustment} onChange={event => setAdjustment(event.target.value)} className="w-24 border rounded px-2 py-1 bg-background" />
            {clients.map(client => <label key={client.clientId} className="flex items-center gap-1">
              <input type="checkbox" checked={selectedClients.includes(client.clientId)} onChange={event => setSelectedClients(prev => event.target.checked ? [...prev, client.clientId] : prev.filter(id => id !== client.clientId))} />
              {client.name}
            </label>)}
            <Button type="button" variant="outline" onClick={() => {
              const amount = Number(adjustment);
              if (!Number.isFinite(amount)) return;
              for (const item of items) setForClients(item.itemId, rate => adjustmentMode === "percent" ? rate * (1 + amount / 100) : rate + amount);
            }}>Apply</Button>
          </div>
        </div>
        <div className="overflow-auto border rounded">
          <table className="text-sm min-w-max w-full">
            <thead><tr className="bg-muted/50"><th className="p-2 text-left">Client</th>{items.map(item => <th key={item.itemId} className="p-2 text-left">{item.name}</th>)}</tr></thead>
            <tbody>{clients.map(client => <tr key={client.clientId} className="border-t">
              <td className="p-2 font-medium">{client.name}</td>
              {items.map(item => {
                const key = `${client.clientId}:${item.itemId}`;
                const isChanged = Number(values[key]) !== initial[key];
                return <td key={item.itemId} className={`p-1 ${isChanged ? "bg-yellow-100 dark:bg-yellow-900/30" : ""}`}>
                  <input aria-label={`${client.name} ${item.name}`} type="number" min="0" step="0.001" value={values[key] ?? ""} onChange={event => setValues(prev => ({ ...prev, [key]: event.target.value }))} className="w-24 border rounded px-2 py-1 bg-background" />
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
        <div className="rounded border p-3">
          <div className="flex items-center gap-2 mb-2">
            <strong>{tr("rateHistory")}</strong>
            <select value={historyClientId ?? ""} onChange={event => setHistoryClientId(Number(event.target.value))} className="border rounded px-2 py-1 bg-background">
              {clients.map(client => <option key={client.clientId} value={client.clientId}>{client.name}</option>)}
            </select>
          </div>
          <div className="overflow-auto max-h-40">
            <table className="text-xs w-full"><thead><tr><th className="text-left">{tr("rateHistoryItem")}</th><th className="text-left">{tr("rateHistoryRate")}</th><th className="text-left">{tr("effectiveFrom")}</th><th className="text-left">{tr("rateHistoryChanged")}</th></tr></thead>
              <tbody>{history.map(row => <tr key={row.id} className="border-t"><td>{row.itemName}</td><td>{row.oldRate == null ? "—" : row.oldRate} → {row.newRate}</td><td>{String(row.effectiveFrom).slice(0, 7)}</td><td>{String(row.createdAt).slice(0, 10)}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving || !changed.length}>{saving ? "Saving..." : tr("saveChangedRates")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
