import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookUser, Download, Pencil, Plus, Printer, Search, Trash2, Upload } from "lucide-react";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useLang } from "@/contexts/language-context";
import { useMealRegisterClient } from "@/hooks/use-meal-register-client";
import { apiRequest } from "@/lib/queryClient";
import { normalizeDinerCode } from "@shared/meal-register";
import { canteenEmployeeHeaders, parseCanteenEmployeeRows } from "@shared/canteen-employee-spreadsheet";

type Diner = {
  id: number;
  dinerCode: string;
  oldEmployeeId: string;
  name: string;
  companyName: string;
  department: string;
  shift: string;
  foodPreference: string;
  designation: string;
  mobile: string;
  dinerType: string;
  notes: string;
  isActive: boolean;
};

type DinerForm = Omit<Diner, "id">;
const emptyDiner: DinerForm = {
  dinerCode: "", oldEmployeeId: "", name: "", companyName: "", department: "", shift: "", foodPreference: "", designation: "",
  mobile: "", dinerType: "regular", notes: "", isActive: true,
};

export default function MealDinersPage() {
  const { tr } = useLang();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { clients, clientsLoading, selectedClient, setSelectedClient, canSelectClient, hasClientAssignment } = useMealRegisterClient();
  const [search, setSearch] = useState("");
  const [active, setActive] = useState("true");
  const [selectedDinersById, setSelectedDinersById] = useState<Map<number, Diner>>(() => new Map());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Diner | null>(null);
  const [form, setForm] = useState<DinerForm>(emptyDiner);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Diner | null>(null);
  const excelRef = useRef<HTMLInputElement>(null);
  const [excelBusy, setExcelBusy] = useState(false);

  const query = useQuery({
    queryKey: ["/api/meal-diners", selectedClient, { search, active }],
    queryFn: async () => {
      const params = new URLSearchParams({ active, clientName: selectedClient });
      if (search.trim()) params.set("search", search.trim());
      const response = await apiRequest("GET", `/api/meal-diners?${params}`);
      return response.json() as Promise<Diner[]>;
    },
    enabled: !!selectedClient,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["/api/meal-diners"] });
  const save = useMutation({
    mutationFn: async () => {
      const payload = { ...form, dinerCode: normalizeDinerCode(form.dinerCode), clientName: selectedClient };
      return editing
        ? apiRequest("PATCH", `/api/meal-diners/${editing.id}`, payload)
        : apiRequest("POST", "/api/meal-diners", payload);
    },
    onSuccess: () => {
      toast({ title: tr("save") });
      setDialogOpen(false);
      setEditing(null);
      setForm(emptyDiner);
      setSelectedDinersById(new Map());
      refresh();
    },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const deactivate = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/meal-diners/${id}?clientName=${encodeURIComponent(selectedClient)}`),
    onSuccess: () => { setPendingDelete(null); setSelectedDinersById(new Map()); refresh(); },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const bulkImport = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/meal-diners/bulk", { lines: bulkText, clientName: selectedClient });
      return response.json() as Promise<{ created: number; updated: number; skipped: number }>;
    },
    onSuccess: (counts) => {
      toast({ title: `${tr("created")}: ${counts.created} · ${tr("updated")}: ${counts.updated} · ${tr("skipped")}: ${counts.skipped}` });
      setBulkOpen(false);
      setBulkText("");
      setSelectedDinersById(new Map());
      refresh();
    },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });
  const diners = useMemo(() => query.data || [], [query.data]);
  const selectedDiners = useMemo(() => {
    const currentDiners = new Map<number, Diner>(diners.map((diner): [number, Diner] => [diner.id, diner]));
    return [...selectedDinersById].map(([id, diner]) => currentDiners.get(id) || diner);
  }, [diners, selectedDinersById]);
  const allVisibleSelected = diners.length > 0 && diners.every((diner) => selectedDinersById.has(diner.id));
  const reportDiners = selectedDiners.length ? selectedDiners : diners;
  const toggleDinerSelection = (diner: Diner, selected: boolean) => {
    setSelectedDinersById((current) => {
      const next = new Map(current);
      if (selected) next.set(diner.id, diner);
      else next.delete(diner.id);
      return next;
    });
  };
  const toggleVisibleSelection = (selected: boolean) => {
    setSelectedDinersById((current) => {
      const next = new Map(current);
      for (const diner of diners) {
        if (selected) next.set(diner.id, diner);
        else next.delete(diner.id);
      }
      return next;
    });
  };
  const openNew = () => {
    setEditing(null);
    setForm(emptyDiner);
    setDialogOpen(true);
  };
  const openEdit = (diner: Diner) => {
    setEditing(diner);
    setForm({ ...diner, isActive: Boolean(diner.isActive) });
    setDialogOpen(true);
  };
  const setField = (field: keyof DinerForm, value: string | boolean) => setForm((current) => ({ ...current, [field]: value }));
  const fields: Array<[keyof DinerForm, string]> = [
    ["dinerCode", "employeeId"], ["oldEmployeeId", "oldEmployeeId"], ["name", "employeeName"], ["companyName", "company"],
    ["department", "department"], ["shift", "shift"], ["mobile", "mobile"], ["foodPreference", "foodPreference"], ["designation", "designation"],
    ["dinerType", "dinerType"], ["notes", "notes"],
  ];

  const exportEmployees = async () => {
    setExcelBusy(true);
    try {
      const XLSX = await import("xlsx");
      const exportDiners = selectedDiners.length
        ? selectedDiners
        : await (await apiRequest("GET", `/api/meal-diners?active=all&clientName=${encodeURIComponent(selectedClient)}`)).json() as Diner[];
      const rows = exportDiners.map((diner, index) => [
        index + 1, diner.dinerCode, diner.oldEmployeeId, diner.name, diner.companyName, diner.department,
        diner.shift, diner.mobile, diner.foodPreference, diner.isActive ? "Active" : "Inactive",
      ]);
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet([
        [...canteenEmployeeHeaders],
        ...rows,
      ]);
      sheet["!cols"] = canteenEmployeeHeaders.map((header) => ({ wch: Math.max(header.length + 2, 16) }));
      XLSX.utils.book_append_sheet(workbook, sheet, "Employees");
      const scope = selectedDiners.length ? "Selected" : "All";
      XLSX.writeFile(workbook, `Canteen_Employees_${scope}_${selectedClient.replace(/[^A-Za-z0-9_-]+/g, "_")}.xlsx`);
    } catch (error) {
      toast({ title: tr("exportExcel"), description: error instanceof Error ? error.message : String(error), variant: "destructive" });
    } finally {
      setExcelBusy(false);
    }
  };
  const downloadTemplate = async () => {
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet([[...canteenEmployeeHeaders]]);
      sheet["!cols"] = canteenEmployeeHeaders.map((header) => ({ wch: Math.max(header.length + 2, 16) }));
      XLSX.utils.book_append_sheet(workbook, sheet, "Employees");
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ["Instructions"],
        ["Enter employees on the Employees sheet. Employee ID is required."],
        ["Active: leave blank for Active, or enter Active or Inactive."],
        ["Company must match a name in Client Names; it may be left blank."],
        ["Format employee IDs and mobile numbers as text to preserve leading zeroes."],
        ["Import updates existing Employee IDs for the selected client, including Active status."],
      ]), "Instructions");
      XLSX.writeFile(workbook, "Canteen_Employee_Import_Template.xlsx");
    } catch (error) {
      toast({ title: tr("excelTemplate"), description: error instanceof Error ? error.message : String(error), variant: "destructive" });
    }
  };
  const importEmployees = async (file: File) => {
    setExcelBusy(true);
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("Spreadsheet has no worksheet");
      const data = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: "" });
      const rows = parseCanteenEmployeeRows(data);
      if (!window.confirm(tr("excelImportConfirm").replace("{count}", String(rows.length)))) return;
      const response = await apiRequest("POST", "/api/meal-diners/excel", { rows, clientName: selectedClient });
      const result = await response.json() as { imported: number };
      toast({ title: `${tr("import")}: ${result.imported}` });
      setSelectedDinersById(new Map());
      refresh();
    } catch (error) {
      toast({ title: tr("import"), description: error instanceof Error ? error.message : String(error), variant: "destructive" });
    } finally {
      setExcelBusy(false);
    }
  };

  return (
    <Layout>
      <div className="space-y-4">
        <header className="flex flex-col gap-4 rounded-2xl bg-slate-900 p-4 text-white shadow-md sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white"><BookUser className="h-5 w-5" /></div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight sm:text-xl">{tr("canteenEmployeeMaster")}</h1>
              <p className="text-xs text-slate-300">{tr("employeeId")} · {tr("employeeName")}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            {canSelectClient ? (
              <div className="min-w-52 space-y-1">
                <Label htmlFor="meal-diner-client" className="text-xs text-slate-300">{tr("selectClient")}</Label>
                <select id="meal-diner-client" value={selectedClient} disabled={clientsLoading} onChange={(event) => { setSelectedDinersById(new Map()); setSelectedClient(event.target.value); }} className="h-10 w-full rounded-md border border-slate-600 bg-slate-800 px-3 text-sm text-white">
                  <option value="">{tr("selectClient")}</option>
                  {clients.map((client) => <option key={client.id} value={client.name}>{client.name}</option>)}
                </select>
              </div>
            ) : <div className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm"><span className="text-slate-300">{tr("selectClient")}: </span><strong>{selectedClient || "—"}</strong></div>}
            <Button disabled={!selectedClient} className="border-slate-600 bg-slate-800 text-amber-300 hover:bg-slate-700" variant="outline" onClick={() => setBulkOpen(true)}><Upload className="mr-2 h-4 w-4" />{tr("bulkImport")}</Button>
            <input ref={excelRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importEmployees(file); }} />
            <Button disabled={excelBusy} variant="outline" onClick={() => void downloadTemplate()}><Download className="mr-2 h-4 w-4" />{tr("excelTemplate")}</Button>
            <Button disabled={!selectedClient || excelBusy} variant="outline" onClick={() => excelRef.current?.click()}><Upload className="mr-2 h-4 w-4" />{tr("import")} Excel</Button>
            <Button disabled={!selectedClient || excelBusy} variant="outline" onClick={() => void exportEmployees()}><Download className="mr-2 h-4 w-4" />{tr("exportExcel")}{selectedDiners.length ? ` (${selectedDiners.length})` : ""}</Button>
            <Button disabled={!reportDiners.length} variant="outline" onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />{tr("printA4")}{selectedDiners.length ? ` (${selectedDiners.length})` : ""}</Button>
            <Button disabled={!selectedClient} className="bg-amber-500 font-bold text-slate-950 hover:bg-amber-400" onClick={openNew}><Plus className="mr-2 h-4 w-4" />{tr("addDiner")}</Button>
          </div>
        </header>

        {!selectedClient ? <Card className="border-amber-200 bg-amber-50 shadow-sm"><CardContent className="p-5 text-sm font-medium text-amber-900">{hasClientAssignment ? tr("clientRequired") : tr("clientAssignmentMissing")}</CardContent></Card> : <Card className="meal-diners-print overflow-hidden border-slate-200 shadow-sm">
          <CardHeader className="border-b bg-slate-50 p-3 pb-3">
            <div className="print-only mb-3 text-center">
              <h2 className="text-lg font-bold">{tr("canteenEmployeeMaster")}</h2>
              <p>{selectedClient} · {reportDiners.length} employees</p>
            </div>
            <div className="no-print flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("searchDiners")} className="pl-9" />
              </div>
              <select aria-label={tr("active")} value={active} onChange={(event) => setActive(event.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm sm:w-44 no-print">
                <option value="all">{tr("allDiners")}</option>
                <option value="true">{tr("active")}</option>
                <option value="false">{tr("inactive")}</option>
              </select>
              {selectedDiners.length > 0 && <Button variant="outline" onClick={() => setSelectedDinersById(new Map())}>{tr("clearSelection")}</Button>}
            </div>
          </CardHeader>
          <CardContent>
            {query.isLoading ? <p className="py-8 text-center text-muted-foreground">…</p> : (
              <div className="overflow-x-auto">
                <table className="screen-table w-full min-w-[760px] text-sm">
                  <thead><tr className="border-b bg-slate-800 text-left text-[11px] font-bold uppercase text-white">
                    <th className="select-column p-2 no-print"><input type="checkbox" aria-label="Select all visible employees" checked={allVisibleSelected} onChange={(event) => toggleVisibleSelection(event.target.checked)} /></th>
                    <th className="p-2">Sl No</th><th className="p-2">{tr("employeeId")}</th><th className="p-2">{tr("oldEmployeeId")}</th><th className="p-2">{tr("employeeName")}</th>
                    <th className="p-2">{tr("company")}</th><th className="p-2">{tr("department")}</th>
                    <th className="p-2">{tr("shift")}</th><th className="p-2">{tr("mobile")}</th><th className="p-2">{tr("foodPreference")}</th><th className="p-2">{tr("active")}</th><th className="p-2 no-print">{tr("actions")}</th>
                  </tr></thead>
                  <tbody>
                    {diners.map((diner, index) => (
                      <tr key={diner.id} className={`border-b border-slate-200 text-xs last:border-0 ${Boolean(diner.isActive) ? "odd:bg-white even:bg-slate-50" : "bg-slate-100 text-slate-500"}`}>
                        <td className="select-column p-2 no-print"><input type="checkbox" aria-label={`Select ${diner.dinerCode}`} checked={selectedDinersById.has(diner.id)} onChange={(event) => toggleDinerSelection(diner, event.target.checked)} /></td>
                        <td className="p-2">{index + 1}</td><td className="p-2 font-semibold">{diner.dinerCode}</td><td className="p-2">{diner.oldEmployeeId || "—"}</td><td className="p-2">{diner.name || "—"}</td>
                        <td className="p-2">{diner.companyName || "—"}</td><td className="p-2">{diner.department || "—"}</td>
                        <td className="p-2">{diner.shift || "—"}</td><td className="p-2">{diner.mobile || "—"}</td><td className="p-2">{diner.foodPreference || "—"}</td>
                        <td className="p-2">{Boolean(diner.isActive) ? tr("active") : tr("inactive")}</td>
                        <td className="p-2 no-print">
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => openEdit(diner)} aria-label={tr("editDiner")}><Pencil className="h-4 w-4" /></Button>
                            <Button size="sm" variant="outline" onClick={() => setPendingDelete(diner)} aria-label={tr("inactive")}><Trash2 className="h-4 w-4" /></Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!diners.length && <tr><td colSpan={12} className="p-8 text-center text-muted-foreground">{tr("noDiners")}</td></tr>}
                  </tbody>
                </table>
                <table className="print-selected-table w-full text-sm">
                  <thead><tr className="border-b bg-slate-800 text-left text-[11px] font-bold uppercase text-white">
                    <th className="p-2">Sl No</th><th className="p-2">{tr("employeeId")}</th><th className="p-2">{tr("oldEmployeeId")}</th><th className="p-2">{tr("employeeName")}</th>
                    <th className="p-2">{tr("company")}</th><th className="p-2">{tr("department")}</th><th className="p-2">{tr("shift")}</th>
                    <th className="p-2">{tr("mobile")}</th><th className="p-2">{tr("foodPreference")}</th><th className="p-2">{tr("active")}</th>
                  </tr></thead>
                  <tbody>{reportDiners.map((diner, index) => (
                    <tr key={diner.id}>
                      <td className="p-2">{index + 1}</td><td className="p-2">{diner.dinerCode}</td><td className="p-2">{diner.oldEmployeeId || "—"}</td><td className="p-2">{diner.name || "—"}</td>
                      <td className="p-2">{diner.companyName || "—"}</td><td className="p-2">{diner.department || "—"}</td><td className="p-2">{diner.shift || "—"}</td>
                      <td className="p-2">{diner.mobile || "—"}</td><td className="p-2">{diner.foodPreference || "—"}</td><td className="p-2">{Boolean(diner.isActive) ? tr("active") : tr("inactive")}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>}

        <style>{`.print-only,.print-selected-table{display:none}@page{size:A4 landscape;margin:10mm}@media print{body *{visibility:hidden!important}.meal-diners-print,.meal-diners-print *{visibility:visible!important}.meal-diners-print{position:absolute;left:0;top:0;width:100%;padding:0!important;overflow:visible!important}.meal-diners-print .overflow-x-auto{overflow:visible!important}.meal-diners-print .no-print,.meal-diners-print .select-column,.meal-diners-print .screen-table{display:none!important}.meal-diners-print .print-only{display:block}.meal-diners-print .print-selected-table{display:table!important}.meal-diners-print table{min-width:0!important;width:100%;border-collapse:collapse}.meal-diners-print th,.meal-diners-print td{border:1px solid #64748b;padding:4px;font-size:8pt}.meal-diners-print tr{break-inside:avoid}}`}</style>

        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader><DialogTitle>{editing ? tr("editDiner") : tr("addDiner")}</DialogTitle><DialogDescription>{tr("canteenEmployeeMaster")}</DialogDescription></DialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map(([field, label]) => (
                <div key={field} className="space-y-1">
                  <Label htmlFor={`diner-${field}`}>{tr(label as Parameters<typeof tr>[0])}</Label>
                  {field === "companyName" ? <select id={`diner-${field}`} value={form.companyName} onChange={(event) => setField(field, event.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                    <option value="">—</option>
                    {form.companyName && !clients.some((client) => client.name === form.companyName) && <option value={form.companyName}>{form.companyName}</option>}
                    {clients.map((client) => <option key={client.id} value={client.name}>{client.name}</option>)}
                  </select> : <Input id={`diner-${field}`} maxLength={field === "notes" ? 500 : field === "mobile" ? 20 : field === "dinerCode" || field === "oldEmployeeId" || field === "dinerType" ? 30 : 255} value={form[field] as string} onChange={(event) => setField(field, event.target.value)} />}
                </div>
              ))}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(event) => setField("isActive", event.target.checked)} />{tr("active")}</label>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>{tr("cancel")}</Button>
              <Button disabled={save.isPending || !form.dinerCode.trim()} onClick={() => save.mutate()}>{tr("save")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
          <DialogContent>
            <DialogHeader><DialogTitle>{tr("bulkImport")}</DialogTitle><DialogDescription>{tr("bulkImportPlaceholder")}</DialogDescription></DialogHeader>
            <Textarea rows={8} value={bulkText} onChange={(event) => setBulkText(event.target.value)} placeholder={`${tr("dinerCode")},${tr("dinerName")},${tr("company")},${tr("department")},${tr("mobile")}`} />
            <DialogFooter><Button variant="outline" onClick={() => setBulkOpen(false)}>{tr("cancel")}</Button><Button disabled={bulkImport.isPending} onClick={() => bulkImport.mutate()}>{tr("import")}</Button></DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!pendingDelete} onOpenChange={(open) => !open && setPendingDelete(null)}>
          <DialogContent>
            <DialogHeader><DialogTitle>{tr("inactive")}</DialogTitle><DialogDescription>{pendingDelete?.dinerCode} — {pendingDelete?.name}</DialogDescription></DialogHeader>
            <p className="text-sm">{tr("confirmDeactivate")}</p>
            <DialogFooter><Button variant="outline" onClick={() => setPendingDelete(null)}>{tr("cancel")}</Button><Button variant="destructive" disabled={deactivate.isPending} onClick={() => pendingDelete && deactivate.mutate(pendingDelete.id)}>{tr("inactive")}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </Layout>
  );
}
