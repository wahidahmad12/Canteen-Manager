import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Printer, Mail } from "lucide-react";
import type { ClientBranch } from "@shared/client-offices";

interface EnvelopeClient {
  id: number;
  name: string;
  branches?: ClientBranch[] | null;
}

interface AddressSelection {
  clientId: string;
  branchId: string;
  mobile: string;
}

const ENVELOPE_PRESETS = {
  dl: { label: "DL (220 × 110 mm)", width: "220mm", height: "110mm", fromTop: "12mm", fromLeft: "15mm", toTop: "46mm", toLeft: "88mm", toWidth: "115mm" },
  no10: { label: "#10 (241 × 105 mm)", width: "241mm", height: "105mm", fromTop: "10mm", fromLeft: "14mm", toTop: "42mm", toLeft: "95mm", toWidth: "130mm" },
  c5: { label: "C5 (229 × 162 mm)", width: "229mm", height: "162mm", fromTop: "15mm", fromLeft: "18mm", toTop: "72mm", toLeft: "92mm", toWidth: "120mm" },
  c6: { label: "C6 (162 × 114 mm)", width: "162mm", height: "114mm", fromTop: "10mm", fromLeft: "12mm", toTop: "48mm", toLeft: "62mm", toWidth: "88mm" },
} as const;

type EnvelopeSize = keyof typeof ENVELOPE_PRESETS;

function AddressPicker({
  label,
  clients,
  selection,
  onChange,
}: {
  label: string;
  clients: EnvelopeClient[];
  selection: AddressSelection;
  onChange: (selection: AddressSelection) => void;
}) {
  const selectedClient = clients.find(client => String(client.id) === selection.clientId);
  const branches = selectedClient?.branches?.filter(branch => branch.name.trim() && branch.address.trim()) || [];

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label className="font-semibold">{label} Address <span className="text-destructive">*</span></Label>
      <Select
        value={selection.clientId}
        onValueChange={clientId => onChange({ clientId, branchId: "", mobile: "" })}
      >
        <SelectTrigger aria-label={`${label} client`} data-testid={`select-envelope-${label.toLowerCase()}-client`}>
          <SelectValue placeholder="Select client" />
        </SelectTrigger>
        <SelectContent>
          {clients.map(client => <SelectItem key={client.id} value={String(client.id)}>{client.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select
        value={selection.branchId}
        onValueChange={branchId => onChange({ ...selection, branchId, mobile: "" })}
        disabled={!selectedClient || branches.length === 0}
      >
        <SelectTrigger aria-label={`${label} branch`} data-testid={`select-envelope-${label.toLowerCase()}-branch`}>
          <SelectValue placeholder="Select branch address" />
        </SelectTrigger>
        <SelectContent>
          {branches.map(branch => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}
        </SelectContent>
      </Select>
      {selectedClient && branches.length === 0 && (
        <p className="text-xs text-muted-foreground">Add a branch with an address for this client in Manage Clients.</p>
      )}
      {branches.find(branch => branch.id === selection.branchId) && (
        <p className="text-xs text-muted-foreground whitespace-pre-line">
          {branches.find(branch => branch.id === selection.branchId)?.address}
        </p>
      )}
      <Label htmlFor={`envelope-${label.toLowerCase()}-mobile`}>{label} Mobile No. (optional)</Label>
      <Input
        id={`envelope-${label.toLowerCase()}-mobile`}
        data-testid={`input-envelope-${label.toLowerCase()}-mobile`}
        type="tel"
        autoComplete="off"
        placeholder="Enter mobile number"
        disabled={!selection.branchId}
        value={selection.mobile}
        onChange={event => onChange({ ...selection, mobile: event.target.value })}
      />
    </div>
  );
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

export function EnvelopeAddressPrinter({ clients }: { clients: EnvelopeClient[] }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<AddressSelection>({ clientId: "", branchId: "", mobile: "" });
  const [to, setTo] = useState<AddressSelection>({ clientId: "", branchId: "", mobile: "" });
  const [size, setSize] = useState<EnvelopeSize>("dl");
  const [feed, setFeed] = useState<"center" | "topleft">("center");
  const [fromSize, setFromSize] = useState(12);
  const [toSize, setToSize] = useState(15);
  const preset = ENVELOPE_PRESETS[size];

  const getAddress = (selection: AddressSelection) => {
    const client = clients.find(option => String(option.id) === selection.clientId);
    const branch = client?.branches?.find(option => option.id === selection.branchId);
    return branch ? { branchName: branch.name, address: branch.address, mobile: selection.mobile.trim() } : null;
  };

  const fromAddress = getAddress(from);
  const toAddress = getAddress(to);

  const printEnvelope = () => {
    if (!fromAddress || !toAddress) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast({ title: "Pop-up blocked", description: "Allow pop-ups for this site to print the envelope.", variant: "destructive" });
      return;
    }

    printWindow.opener = null;
    const htmlAddress = (entry: NonNullable<typeof fromAddress>, className: string, label: string) => `
      <div class="${className}">
        <div class="label">${label}</div>
        <strong>${escapeHtml(entry.branchName)}</strong><br>
        <div class="address">${escapeHtml(entry.address)}</div>
        ${entry.mobile ? `<div>Mobile: ${escapeHtml(entry.mobile)}</div>` : ""}
      </div>`;
    printWindow.document.write(`<!doctype html>
      <html lang="en"><head><meta charset="utf-8"><title>Envelope Address</title>
      <style>
        @page { size: ${feed === "center" ? "A4 landscape" : `${preset.width} ${preset.height}`}; margin: 0; }
        html, body { width: 100%; height: 100%; margin: 0; font-family: Arial, sans-serif; color: #000; }
        .sheet { width: 100%; height: 100%; display: flex; align-items: center; justify-content: ${feed === "center" ? "center" : "flex-start"}; }
        .envelope { width: ${preset.width}; height: ${preset.height}; position: relative; overflow: hidden; }
        .from, .to { position: absolute; line-height: 1.4; white-space: normal; }
        .from { top: ${preset.fromTop}; left: ${preset.fromLeft}; width: 85mm; font-size: ${fromSize}pt; }
        .to { top: ${preset.toTop}; left: ${preset.toLeft}; width: ${preset.toWidth}; font-size: ${toSize}pt; line-height: 1.5; }
        .label { font-size: .8em; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; margin-bottom: 3px; }
        .address { white-space: pre-line; }
      </style></head><body><main class="sheet"><section class="envelope">
      ${htmlAddress(fromAddress, "from", "From")}
      ${htmlAddress(toAddress, "to", "To")}
      </section></main><script>window.onload = () => window.print();</script></body></html>`);
    printWindow.document.close();
  };

  const previewAddress = (entry: NonNullable<typeof fromAddress>, className: string, label: string) => (
    <div className={className}>
      <p className="mb-[3px] text-[0.8em] font-bold uppercase tracking-[0.05em] text-slate-600">{label}</p>
      <strong>{entry.branchName}</strong><br />
      <span className="whitespace-pre-line">{entry.address}</span>
      {entry.mobile && <div>Mobile: {entry.mobile}</div>}
    </div>
  );

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="button-envelope-printer">
        <Mail className="mr-1.5 h-4 w-4" /> Envelope Printer
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Mail className="h-5 w-5 text-violet-600" /> Envelope Address Printer</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Choose a client and branch address for both sender and recipient. Branches are managed in Manage Clients.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <AddressPicker label="From" clients={clients} selection={from} onChange={setFrom} />
              <AddressPicker label="To" clients={clients} selection={to} onChange={setTo} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="envelope-size">Envelope Size</Label>
                <Select value={size} onValueChange={value => setSize(value as EnvelopeSize)}>
                  <SelectTrigger id="envelope-size"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(ENVELOPE_PRESETS).map(([key, option]) => (
                      <SelectItem key={key} value={key}>{option.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="envelope-feed">Printer Feed Position</Label>
                <Select value={feed} onValueChange={value => setFeed(value as "center" | "topleft")}>
                  <SelectTrigger id="envelope-feed"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="center">Center / Middle</SelectItem>
                    <SelectItem value="topleft">Top-Left / Edge Feed</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              {([
                { label: "From", value: fromSize, setValue: setFromSize },
                { label: "To", value: toSize, setValue: setToSize },
              ] as const).map(({ label, value, setValue }) => (
                <div key={label} className="flex items-center gap-2">
                  <span className="text-sm font-medium">{label} text size</span>
                  <Button type="button" variant="outline" size="sm" aria-label={`Decrease ${label} text size`} disabled={value <= 7} onClick={() => setValue(value - 1)}>-</Button>
                  <span className="min-w-[3rem] text-center text-sm" aria-live="polite">{value}pt</span>
                  <Button type="button" variant="outline" size="sm" aria-label={`Increase ${label} text size`} disabled={value >= 36} onClick={() => setValue(value + 1)}>+</Button>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">If an address is cut off, reduce its text size or choose a larger envelope.</p>
            <div className="overflow-x-auto rounded-lg bg-slate-100 p-4">
              <div
                className="relative mx-auto overflow-hidden border border-dashed border-slate-400 bg-white text-slate-900 shadow-sm"
                style={{ width: preset.width, height: preset.height, fontFamily: "Arial, sans-serif" }}
                data-testid="envelope-preview"
              >
                {fromAddress && <div className="absolute" style={{ top: preset.fromTop, left: preset.fromLeft, fontSize: `${fromSize}pt` }}>{previewAddress(fromAddress, "w-[85mm] leading-[1.4]", "From:")}</div>}
                {toAddress && <div className="absolute" style={{ top: preset.toTop, left: preset.toLeft, width: preset.toWidth, fontSize: `${toSize}pt` }}>{previewAddress(toAddress, "leading-[1.5]", "To:")}</div>}
              </div>
            </div>
            <div className="flex justify-end">
              <Button onClick={printEnvelope} disabled={!fromAddress || !toAddress} data-testid="button-print-envelope">
                <Printer className="mr-2 h-4 w-4" /> Print Envelope
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
