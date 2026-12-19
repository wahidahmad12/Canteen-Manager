import { createContext, useContext, useState, type ReactNode } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { addDateEntrySignature, type DateEntryPrintMode } from "@/lib/date-entry-print";
import signaturePath from "@assets/DJ_Stamp_wahid_Sig_1785080823452.png";

export type { DateEntryPrintMode } from "@/lib/date-entry-print";
type PrintAction = (mode: DateEntryPrintMode) => void | Promise<void>;
const PrintContext = createContext<((action: PrintAction) => void) | null>(null);

export function useDateEntryPrint() {
  const choosePrint = useContext(PrintContext);
  if (!choosePrint) throw new Error("Date Entry print provider is missing");
  return choosePrint;
}

export function DateEntryPrintProvider({ children }: { children: ReactNode }) {
  const [action, setAction] = useState<PrintAction | null>(null);
  const choose = (mode: DateEntryPrintMode) => {
    setAction(null);
    if (action) void action(mode);
  };
  return (
    <PrintContext.Provider value={action => setAction(() => action)}>
      {children}
      <Dialog open={!!action} onOpenChange={open => { if (!open) setAction(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Print Date Entry</DialogTitle></DialogHeader>
          <div className="space-y-3 pt-2">
            <Button variant="outline" className="w-full" onClick={() => choose("blank")} data-testid="button-date-entry-print-blank">
              <Printer className="w-4 h-4 mr-2" /> 1. Blank (sign by hand)
            </Button>
            <Button className="w-full bg-gradient-to-r from-violet-500 to-purple-500 hover:from-violet-600 hover:to-purple-600 text-white" onClick={() => choose("stamp")} data-testid="button-date-entry-print-stamp">
              <Printer className="w-4 h-4 mr-2" /> 2. Stamp &amp; Signature
            </Button>
            <Button variant="outline" className="w-full" onClick={() => choose("dsc")} data-testid="button-date-entry-print-dsc">
              <Printer className="w-4 h-4 mr-2" /> 3. Thru DSC (digital signature)
            </Button>
            <p className="text-xs text-muted-foreground">For DSC: choose option 3, save as PDF from the print window, then sign the PDF with your DSC pendrive token utility.</p>
          </div>
        </DialogContent>
      </Dialog>
    </PrintContext.Provider>
  );
}

export function openDateEntryPrintWindow(features?: string): Window | null {
  const win = window.open("", "_blank", features);
  if (!win) window.alert("Please allow pop-ups to print.");
  return win;
}

export function writeDateEntryPrint(win: Window, html: string, mode: DateEntryPrintMode) {
  const content = addDateEntrySignature(html, mode, new URL(signaturePath, window.location.href).href);
  win.document.write(content);
  win.onload = () => {
    const image = mode === "stamp" ? win.document.querySelector<HTMLImageElement>('img[alt="Stamp and signature"]') : null;
    if (image && image.naturalWidth === 0) {
      win.alert("Stamp and signature could not be loaded. Please try printing again.");
      return;
    }
    win.focus();
    win.print();
  };
  win.document.close();
}
