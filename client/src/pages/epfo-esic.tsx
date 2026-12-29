import { useState, useEffect, useMemo } from "react";
import { useQuery, useQueries } from "@tanstack/react-query";
import { Layout } from "@/components/layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useClientNames, useCurrentUser } from "@/hooks/use-reports";
import { ArrowLeft, Download, Building2, Loader2, FileSpreadsheet, Printer } from "lucide-react";
import { Link } from "wouter";
import type { Employee, SalaryRecord } from "@shared/schema";
import { buildEpfoArrearFilename, buildEpfoArrearText, splitEpfoArrearText, type EpfoArrearSource } from "@/lib/epfo-arrear-export";
import { EpfoChallanDialog } from "@/components/epfo-challan-dialog";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function getDaysInMonth(month: number, year: number) {
  return new Date(year, month, 0).getDate();
}

// EPF/EPS/EDLI wage ceiling: Rs 15,000 up to 16 Sep 2026, Rs 25,000 from 17 Sep 2026 (pro-rata in Sep 2026)
const OLD_WAGE_CEILING = 15000;
const NEW_WAGE_CEILING = 25000;
const NEW_CEILING_START = { year: 2026, month: 9, day: 17 };

function getEpfWageCeiling(month: number, year: number) {
  const { year: sy, month: sm, day: sd } = NEW_CEILING_START;
  const key = year * 100 + month;
  const startKey = sy * 100 + sm;
  if (key < startKey) return OLD_WAGE_CEILING;
  if (key > startKey) return NEW_WAGE_CEILING;
  const total = getDaysInMonth(month, year);
  const oldDays = sd - 1;
  return Math.round((oldDays * OLD_WAGE_CEILING + (total - oldDays) * NEW_WAGE_CEILING) / total);
}

export default function EpfoEsicPage() {
  const { toast } = useToast();
  const { data: user } = useCurrentUser();
  const { data: clientNames = [] } = useClientNames();
  const [selectedClient, setSelectedClient] = useState("__all__");
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [year, setYear] = useState(new Date().getFullYear());
  const [loadTrigger, setLoadTrigger] = useState(0);
  const [challan, setChallan] = useState<{ rows: EpfoArrearSource[]; excludedCount: number; client: string; period: string } | null>(null);

  const employeesQuery = useQuery<Employee[]>({
    queryKey: ["/api/employees"],
  });
  const employees = employeesQuery.data ?? [];

  const clientsToFetch = useMemo(() => {
    if (selectedClient === "__all__") return clientNames.map(c => c.name);
    return [selectedClient];
  }, [selectedClient, clientNames]);

  const salaryQueries = useQueries({
    queries: clientsToFetch.map(cn => ({
      queryKey: ["/api/salary", { clientName: cn, month, year, trigger: loadTrigger }] as const,
      queryFn: async () => {
        const res = await fetch(`/api/salary?clientName=${encodeURIComponent(cn)}&month=${month}&year=${year}`, { credentials: "include" });
        if (!res.ok) throw new Error(`Failed to load salary data for ${cn}`);
        return res.json() as Promise<SalaryRecord[]>;
      },
      enabled: loadTrigger > 0 && !!cn && !!month && !!year,
    })),
  });

  const isLoading = salaryQueries.some(q => q.isFetching);

  const salaryMap = useMemo(() => {
    const map = new Map<number, SalaryRecord>();
    for (const q of salaryQueries) {
      if (q.data) {
        for (const sr of q.data) {
          map.set(sr.employeeId, sr);
        }
      }
    }
    return map;
  }, [salaryQueries]);

  const filteredEmployees = (selectedClient === "__all__"
    ? employees
    : employees.filter(e => e.clientName === selectedClient)
  ).filter(e => e.isActive !== false);

  const totalDays = getDaysInMonth(month, year);

  const epfoData = filteredEmployees
    .filter(e => e.uanNo && e.uanNo.trim() !== "")
    .map(emp => {
      const sal = salaryMap.get(emp.id);
      const grossWages = sal ? Math.round(Number(sal.grossWage)) : 0;
      const basicWage = sal ? Math.round(Number(sal.basicWage)) : 0;
      const da = sal ? Math.round(Number(sal.da)) : 0;
      const epfWages = basicWage + da;
      const ncpDays = grossWages > 0 ? 0 : totalDays;
      const wageCeiling = getEpfWageCeiling(month, year);
      const epsWages = epfWages > wageCeiling ? wageCeiling : epfWages;
      const edliWages = epsWages;
      const epfContri = Math.round(epfWages * 0.12);
      const epsContri = Math.round(epsWages * 0.0833);
      const epfEpsDiff = epfContri - epsContri;

      return {
        employeeId: emp.id,
        uan: emp.uanNo || "",
        memberName: emp.name,
        clientName: emp.clientName,
        grossWages,
        epfWages,
        epsWages,
        edliWages,
        epfContri,
        epsContri,
        epfEpsDiff,
        ncpDays,
        refundOfAdvances: 0,
      };
    });

  const esicData = filteredEmployees
    .filter(emp => emp.esicNo && emp.esicNo.trim() !== "")
    .map(emp => {
      const sal = salaryMap.get(emp.id);
      const totalMonthlyWages = sal ? Math.round(Number(sal.grossWage)) : 0;
      const daysWorked = sal ? Math.round(Number(sal.daysWorked)) : 0;

      return {
        ipNumber: emp.esicNo || "",
        ipName: emp.name,
        clientName: emp.clientName,
        noOfDays: daysWorked,
        totalMonthlyWages,
        reasonCode: daysWorked === 0 ? 1 : 0,
        lastWorkingDay: "",
      };
    });

  const exportEpfoExcel = async () => {
    if (epfoData.length === 0) {
      toast({ title: "No EPFO data to export", variant: "destructive" });
      return;
    }

    const ExcelJS = (await import("exceljs")).default;

    if (selectedClient === "__all__") {
      const clientGroups = new Map<string, typeof epfoData>();
      for (const row of epfoData) {
        if (!clientGroups.has(row.clientName)) clientGroups.set(row.clientName, []);
        clientGroups.get(row.clientName)!.push(row);
      }

      for (const [clientName, rows] of clientGroups) {
        const wb = new ExcelJS.Workbook();
        buildEpfoSheet(wb, rows, clientName);
        const buf = await wb.xlsx.writeBuffer();
        downloadBuffer(buf, `EPFO_${clientName.replace(/\s+/g, '_')}_${MONTHS[month - 1]}_${year}.xlsx`);
      }
    } else {
      const wb = new ExcelJS.Workbook();
      buildEpfoSheet(wb, epfoData, selectedClient);
      const buf = await wb.xlsx.writeBuffer();
      downloadBuffer(buf, `EPFO_${selectedClient.replace(/\s+/g, '_')}_${MONTHS[month - 1]}_${year}.xlsx`);
    }
    toast({ title: "EPFO Excel exported" });
  };

  const exportEcrTextFile = () => {
    if (epfoData.length === 0) {
      toast({ title: "No EPFO data to export", variant: "destructive" });
      return;
    }

    const text = buildEcrText(epfoData);
    const label = selectedClient === "__all__" ? "All" : selectedClient.replace(/\s+/g, '_');
    downloadTextFile(text, `ECR_${label}_${MONTHS[month - 1]}_${year}.txt`);
    toast({ title: "ECR Text file exported" });
  };

  const exportArrearTextFile = () => {
    if (loadTrigger === 0 || salaryQueries.length === 0 || salaryQueries.some(q => q.isFetching || !q.isSuccess)) {
      toast({ title: "Load salary data successfully before exporting arrears", variant: "destructive" });
      return;
    }
    const rows = epfoData.filter(row => salaryMap.has(row.employeeId));
    if (rows.length === 0) {
      toast({ title: "No EPFO arrear data to export", variant: "destructive" });
      return;
    }

    let files: string[];
    try {
      files = splitEpfoArrearText(buildEpfoArrearText(rows));
    } catch (error) {
      toast({ title: "Cannot export arrear data", description: error instanceof Error ? error.message : "Invalid arrear data.", variant: "destructive" });
      return;
    }
    const label = selectedClient === "__all__" ? "All" : selectedClient;
    files.forEach((text, index) => {
      downloadTextFile(text, buildEpfoArrearFilename(label, month, year, index + 1, files.length));
    });
    toast({
      title: files.length === 1 ? "EPFO arrear text file exported" : `${files.length} EPFO arrear text files exported`,
      description: files.length > 1 ? "Allow multiple downloads in your browser if prompted." : undefined,
    });
  };

  const openChallan = () => {
    if (selectedClient === "__all__") {
      toast({ title: "Select one client for the EPFO challan estimate", variant: "destructive" });
      return;
    }
    if (!employeesQuery.isSuccess || employeesQuery.isFetching || loadTrigger === 0 || salaryQueries.length === 0 || salaryQueries.some(q => q.isFetching || !q.isSuccess)) {
      toast({ title: "Load salary data successfully before printing", variant: "destructive" });
      return;
    }
    if (!epfoData.some(row => salaryMap.has(row.employeeId))) {
      toast({ title: "No saved EPFO salary records to print", variant: "destructive" });
      return;
    }
    setChallan({
      rows: epfoData.filter(row => salaryMap.has(row.employeeId)),
      excludedCount: epfoData.filter(row => !salaryMap.has(row.employeeId)).length,
      client: selectedClient,
      period: `${MONTHS[month - 1]} ${year}`,
    });
  };

  const buildEcrText = (rows: typeof epfoData) => {
    return rows.map(row =>
      [
        row.uan,
        row.memberName,
        row.grossWages,
        row.epfWages,
        row.epsWages,
        row.edliWages,
        row.epfContri,
        row.epsContri,
        row.epfEpsDiff,
        row.ncpDays,
        row.refundOfAdvances,
      ].join("#~#")
    ).join("\n");
  };

  const downloadTextFile = (content: string, filename: string) => {
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const buildEpfoSheet = (wb: any, rows: typeof epfoData, clientName: string) => {
    const ws = wb.addWorksheet("EPFO");

    const monthDate = new Date(year, month - 1, 1);
    ws.addRow([monthDate, null, null, null, null, null, null, null, null, null, null]);
    const dateCell = ws.getCell("A1");
    dateCell.numFmt = "yyyy-mm-dd";

    const headers = [
      "UAN", "MEMBER NAME", "GROSS WAGES", "EPF WAGES", "EPS WAGES",
      "EDLI WAGES", "EPF CONTRI REMITTED", "EPS CONTRI REMITTED",
      "EPF EPS DIFF REMITTED", "NCP DAYS", "REFUND OF ADVANCES"
    ];
    const headerRow = ws.addRow(headers);
    headerRow.eachCell((cell: any) => {
      cell.font = { bold: true, size: 11 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } };
      cell.border = {
        top: { style: "thin" }, bottom: { style: "thin" },
        left: { style: "thin" }, right: { style: "thin" },
      };
      cell.alignment = { horizontal: "center", wrapText: true };
    });

    for (const row of rows) {
      const dataRow = ws.addRow([
        row.uan, row.memberName, row.grossWages, row.epfWages, row.epsWages,
        row.edliWages, row.epfContri, row.epsContri, row.epfEpsDiff,
        row.ncpDays, row.refundOfAdvances,
      ]);
      dataRow.eachCell((cell: any, colNumber: number) => {
        cell.border = {
          top: { style: "thin" }, bottom: { style: "thin" },
          left: { style: "thin" }, right: { style: "thin" },
        };
        if (colNumber >= 3) {
          cell.numFmt = "#,##0";
          cell.alignment = { horizontal: "right" };
        }
      });
    }

    ws.columns = [
      { width: 16 }, { width: 25 }, { width: 14 }, { width: 14 }, { width: 14 },
      { width: 14 }, { width: 18 }, { width: 18 }, { width: 20 }, { width: 12 }, { width: 18 },
    ];
  };

  const exportEsicExcel = async () => {
    if (esicData.length === 0) {
      toast({ title: "No ESIC data to export", variant: "destructive" });
      return;
    }

    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const label = selectedClient === "__all__" ? "All_Clients" : selectedClient.replace(/\s+/g, '_');
    buildEsicSheet(wb, esicData, "Sheet1");
    addEsicInstructionsSheet(wb);
    const buf = await wb.xlsx.writeBuffer();
    downloadBuffer(buf, `ESIC_${label}_${MONTHS[month - 1]}_${year}.xlsx`);
    toast({ title: "ESIC Excel exported" });
  };

  const buildEsicSheet = (wb: any, rows: typeof esicData, clientName: string) => {
    const sheetName = clientName.length > 31 ? clientName.substring(0, 31) : clientName;
    const ws = wb.addWorksheet(sheetName);

    // Set column widths and TEXT format BEFORE adding any rows
    // so the format is inherited by all cells in each column
    ws.columns = [
      { width: 16, style: { numFmt: "@" } },
      { width: 28, style: { numFmt: "@" } },
      { width: 20, style: { numFmt: "@" } },
      { width: 18, style: { numFmt: "@" } },
      { width: 22, style: { numFmt: "@" } },
      { width: 20, style: { numFmt: "@" } },
    ];

    const headers = [
      "IP Number \n(10 Digits)",
      "IP Name\n( Only alphabets and space )",
      "No of Days for which wages paid/payable during the month",
      "Total Monthly Wages",
      " Reason Code for Zero workings days(numeric only; provide 0 for all other reasons- Click on the link for reference)",
      " Last Working Day\n( Format DD/MM/YYYY  or DD-MM-YYYY)",
    ];
    const headerRow = ws.addRow(headers);
    headerRow.eachCell((cell: any) => {
      cell.font = { bold: true, size: 10 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } };
      cell.border = {
        top: { style: "thin" }, bottom: { style: "thin" },
        left: { style: "thin" }, right: { style: "thin" },
      };
      cell.alignment = { horizontal: "center", wrapText: true, vertical: "middle" };
    });
    headerRow.height = 50;

    for (const row of rows) {
      const dataRow = ws.addRow([
        String(row.ipNumber),
        String(row.ipName),
        String(row.noOfDays),
        String(row.totalMonthlyWages),
        String(row.reasonCode),
        row.lastWorkingDay ? String(row.lastWorkingDay) : null,
      ]);
      // includeEmpty: true ensures blank cells (e.g. Last Working Day) also get text format
      dataRow.eachCell({ includeEmpty: true }, (cell: any) => {
        cell.numFmt = "@";
        cell.border = {
          top: { style: "thin" }, bottom: { style: "thin" },
          left: { style: "thin" }, right: { style: "thin" },
        };
      });
    }
  };

  const addEsicInstructionsSheet = (wb: any) => {
    const ws2 = wb.addWorksheet("Instructions & Reason Codes");

    const reasonData = [
      ["Reason", "Code", "Note"],
      ["Without Reason", 0, "Leave last working day as blank"],
      ["On Leave", 1, "Leave last working day as blank"],
      ["Left Service", 2, "Please provide last working day (dd/mm/yyyy). IP will not appear from next wage period"],
      ["Retired", 3, "Please provide last working day (dd/mm/yyyy). IP will not appear from next wage period"],
      ["Out of Coverage", 4, "Please provide last working day (dd/mm/yyyy). IP will not appear from next contribution period. This option is valid only if Wage Period is April/October. In case any other month then IP will continue to appear in the list"],
      ["Expired", 5, "Please provide last working day (dd/mm/yyyy). IP will not appear from next wage period"],
      ["Non Implemented area", 6, "Please provide last working day (dd/mm/yyyy)."],
      ["Compliance by Immediate Employer", 7, "Leave last working day as blank"],
      ["Suspension of work", 8, "Leave last working day as blank"],
      ["Strike/Lockout", 9, "Leave last working day as blank"],
      ["Retrenchment", 10, "Please provide last working day (dd/mm/yyyy). IP will not appear from next wage period"],
      ["No Work", 11, "Leave last working day as blank"],
      ["Doesnt Belong To This Employer", 12, "Leave last working day as blank"],
      ["Duplicate IP", 13, "Leave last working day as blank"],
    ];

    for (let i = 0; i < reasonData.length; i++) {
      const row = ws2.addRow(reasonData[i]);
      row.eachCell((cell: any) => {
        cell.border = {
          top: { style: "thin" }, bottom: { style: "thin" },
          left: { style: "thin" }, right: { style: "thin" },
        };
        if (i === 0) {
          cell.font = { bold: true };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00FFFF" } };
        }
      });
    }

    ws2.addRow([]);
    const linkRow = ws2.addRow(["Click Here to Go back to Data Entry Page"]);
    linkRow.getCell(1).font = { color: { argb: "FF0000FF" }, underline: true, size: 12 };

    ws2.addRow([]);
    const instrTitle = ws2.addRow(["Instructions to fill in the excel file:"]);
    instrTitle.getCell(1).font = { bold: true, underline: true, size: 11 };

    const instructions = [
      "1. Enter the IP number,  IP name, No. of Days, Total Monthly Wages, Reason for 0 wages(If Wages '0') & Last Working Day( only if employee has left service, Retired, Out of coverage, Expired, Non-Implemented area or Retrenchment. For other reasons,  last working day  must be left  BLANK).",
      "2. Number of days must me a whole number.  Fractions should be rounded up to next higher whole number/integer",
      "3. Excel sheet upload will lead to successful transaction only when all the Employees' (who are currently mapped in the system) details are entered perfectly in the excel sheet",
      "4. Reasons are to be assigned numeric code  and date has to be provided as mentioned in the table above",
      "5. Once  0 wages given and last working day is mentioned as in reason codes (2,3,4,5,10)  IP will be removed from the employer's record. Subsequent months will not have this IP listed under the employer. Last working day should be mentioned only if 'Number of days wages paid/payable' is '0'.",
      "6. In case IP has worked for part of the month(i.e. atleast 1 day wage is paid/payable) and left in between of the month, then last working day shouldn't be mentioned.",
      "7. Calculations – IP Contribution and Employer contribution calculation will be automatically done by the system",
      "8. Date  column format is  dd/mm/yyyy or dd-mm-yyyy.  Pad single digit dates with 0.  Eg:- 2/5/2010  or  2-May-2010 is NOT acceptable.  Correct format  is 02/05/2010 or 02-05-2010",
      "9. Excel file should be saved in .xls format (Excel 97-2003)",
      "10. Note that all the column including date column should be in 'Text' format",
      "10a. To convert  all columns to text,",
      "    a.  Select column A; Click Data in Menu Bar on top;  Select Text to Columns ; Click Next (keep default selection of Delimited);  Click Next (keep default selection of Tab); Select  TEXT;  Click FINISH.   Excel 97 – 2003 as well have TEXT to COLUMN  conversion facility",
      "    b.  Repeat the above step for each of the 6 columns. (Columns A – F )",
      "10b.  Another method that can be used to text conversion is – copy the column with data and paste it in NOTEPAD.  Select the column (in excel) and convert to text. Copy the data back from notepad to excel",
      "11.  If problem continues while upload,  download a fresh template by clicking 'Sample MC Excel Template'. Then copy the data area from Step 8a.a – eg:  copy Cell A2 to F8 (if there is data in 8 rows);  Paste it in cell A2 in the fresh template. Upload it",
    ];

    for (const line of instructions) {
      ws2.addRow([line]);
    }

    ws2.addRow([]);
    const noteRow = ws2.addRow(["Note :   Kindly turn  OFF  'POP UP BLOCKER' if it is ON in your  browser.  Follow the steps given to turn off  pop up blocker ."]);
    noteRow.getCell(1).font = { bold: true };
    ws2.addRow(["         This  is required to  upload Monthly contribution,  view or print  Challan /  TIC after uploading the excel"]);
    ws2.addRow([]);
    ws2.addRow(["    1.Mozilla Firefox 3.5.11 :  From Menu Bar, select  Tools → Options → Content → Uncheck (remove tick mark)  'Block Popup Windows'.  Click OK"]);
    ws2.addRow(["    2. IE 7.0 :    From Menu Bar, select  Tools → Pop up Blocker → Turn Off Pop up Blocker"]);

    ws2.columns = [{ width: 32 }, { width: 8 }, { width: 100 }];
  };

  const downloadBuffer = (buffer: any, filename: string) => {
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const years = Array.from({ length: 5 }, (_, i) => year - 2 + i);

  return (
    <Layout>
      <div className="space-y-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <Link href="/">
            <Button variant="ghost" size="icon" className="shrink-0" data-testid="button-back">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-2xl font-bold flex items-center gap-2 truncate" data-testid="text-page-title">
              <FileSpreadsheet className="w-5 h-5 sm:w-6 sm:h-6 shrink-0" /> EPFO & ESIC Export
            </h1>
            <p className="text-[10px] sm:text-sm text-muted-foreground truncate">Export monthly EPFO and ESIC data in government format</p>
          </div>
        </div>

        <Card className="no-print">
          <CardContent className="p-3 sm:p-4">
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5" /> Company / Client
                  </Label>
                  <Select value={selectedClient} onValueChange={v => { setSelectedClient(v); setLoadTrigger(0); }}>
                    <SelectTrigger data-testid="select-client"><SelectValue placeholder="Select Company" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all__">All Clients</SelectItem>
                      {clientNames.map(c => (
                        <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Month</Label>
                  <Select value={String(month)} onValueChange={v => { setMonth(Number(v)); setLoadTrigger(0); }}>
                    <SelectTrigger data-testid="select-month"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MONTHS.map((m, i) => (
                        <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Year</Label>
                  <Select value={String(year)} onValueChange={v => { setYear(Number(v)); setLoadTrigger(0); }}>
                    <SelectTrigger data-testid="select-year"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {years.map(y => (
                        <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  onClick={() => setLoadTrigger(t => t + 1)}
                  disabled={isLoading}
                  className="gap-2"
                  data-testid="button-load-data"
                >
                  {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  {isLoading ? "Loading..." : "Load Data"}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Tabs defaultValue="epfo">
          <TabsList className="w-full sm:w-auto h-auto">
            <TabsTrigger value="epfo" data-testid="tab-epfo" className="flex-1 sm:flex-none gap-1 min-h-[44px] text-xs sm:text-sm">
              EPFO <span className="text-xs opacity-70">({epfoData.length})</span>
            </TabsTrigger>
            <TabsTrigger value="esic" data-testid="tab-esic" className="flex-1 sm:flex-none gap-1 min-h-[44px] text-xs sm:text-sm">
              ESIC <span className="text-xs opacity-70">({esicData.length})</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="epfo" className="space-y-3">
            <div className="flex justify-end gap-2 flex-wrap">
              <Button variant="outline" size="sm" onClick={openChallan} className="gap-1.5 text-xs sm:text-sm" data-testid="button-print-epfo-challan">
                <Printer className="w-4 h-4 shrink-0" /> Print EPFO Estimate
              </Button>
              <Button variant="outline" size="sm" onClick={exportArrearTextFile} className="gap-1.5 text-xs sm:text-sm" data-testid="button-export-arrear-ecr">
                <FileSpreadsheet className="w-4 h-4 shrink-0" /> <span className="hidden sm:inline">Export</span> Arrear Text
              </Button>
              <Button variant="outline" size="sm" onClick={exportEcrTextFile} className="gap-1.5 text-xs sm:text-sm" data-testid="button-export-ecr">
                <FileSpreadsheet className="w-4 h-4 shrink-0" /> <span className="hidden sm:inline">Export</span> ECR Text
              </Button>
              <Button size="sm" onClick={exportEpfoExcel} className="gap-1.5 text-xs sm:text-sm" data-testid="button-export-epfo">
                <Download className="w-4 h-4 shrink-0" /> <span className="hidden sm:inline">Export</span> EPFO Excel
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Arrear Text uses the selected month's full EPFO wages and contributions for employees with saved salary records; it does not calculate wage differences. Files are split at 8 MB; allow multiple downloads if prompted.</p>
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">UAN</TableHead>
                        <TableHead className="text-xs">Member Name</TableHead>
                        {selectedClient === "__all__" && <TableHead className="text-xs">Client</TableHead>}
                        <TableHead className="text-xs text-right">Gross Wages</TableHead>
                        <TableHead className="text-xs text-right">EPF Wages</TableHead>
                        <TableHead className="text-xs text-right">EPS Wages</TableHead>
                        <TableHead className="text-xs text-right">EDLI Wages</TableHead>
                        <TableHead className="text-xs text-right">EPF Contri</TableHead>
                        <TableHead className="text-xs text-right">EPS Contri</TableHead>
                        <TableHead className="text-xs text-right">EPF-EPS Diff</TableHead>
                        <TableHead className="text-xs text-right">NCP Days</TableHead>
                        <TableHead className="text-xs text-right">Refund</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {epfoData.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={selectedClient === "__all__" ? 12 : 11} className="text-center text-muted-foreground py-8">
                            {loadTrigger === 0
                              ? "Select filters above and click Load Data to fetch EPFO records"
                              : isLoading
                              ? "Loading..."
                              : "No employees with UAN number found for the selected filter"}
                          </TableCell>
                        </TableRow>
                      ) : (
                        epfoData.map((row, i) => (
                          <TableRow key={i} data-testid={`row-epfo-${i}`}>
                            <TableCell className="text-xs font-mono">{row.uan}</TableCell>
                            <TableCell className="text-xs font-medium">{row.memberName}</TableCell>
                            {selectedClient === "__all__" && <TableCell className="text-xs">{row.clientName}</TableCell>}
                            <TableCell className="text-xs text-right">{row.grossWages.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-right">{row.epfWages.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-right">{row.epsWages.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-right">{row.edliWages.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-right">{row.epfContri.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-right">{row.epsContri.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-right">{row.epfEpsDiff.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-right">{row.ncpDays}</TableCell>
                            <TableCell className="text-xs text-right">{row.refundOfAdvances}</TableCell>
                          </TableRow>
                        ))
                      )}
                      {epfoData.length > 0 && (
                        <TableRow className="bg-muted/50 font-bold">
                          <TableCell className="text-xs" colSpan={selectedClient === "__all__" ? 3 : 2}>TOTAL</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.grossWages, 0).toLocaleString()}</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.epfWages, 0).toLocaleString()}</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.epsWages, 0).toLocaleString()}</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.edliWages, 0).toLocaleString()}</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.epfContri, 0).toLocaleString()}</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.epsContri, 0).toLocaleString()}</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.epfEpsDiff, 0).toLocaleString()}</TableCell>
                          <TableCell className="text-xs text-right">{epfoData.reduce((s, r) => s + r.ncpDays, 0)}</TableCell>
                          <TableCell className="text-xs text-right">0</TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="esic" className="space-y-3">
            <div className="flex justify-end">
              <Button size="sm" onClick={exportEsicExcel} className="gap-1.5 text-xs sm:text-sm" data-testid="button-export-esic">
                <Download className="w-4 h-4 shrink-0" /> <span className="hidden sm:inline">Export</span> ESIC Excel
              </Button>
            </div>
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">IP Number</TableHead>
                        <TableHead className="text-xs">IP Name</TableHead>
                        {selectedClient === "__all__" && <TableHead className="text-xs">Client</TableHead>}
                        <TableHead className="text-xs text-right">Days Paid</TableHead>
                        <TableHead className="text-xs text-right">Total Monthly Wages</TableHead>
                        <TableHead className="text-xs text-center">Reason Code</TableHead>
                        <TableHead className="text-xs">Last Working Day</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {esicData.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={selectedClient === "__all__" ? 7 : 6} className="text-center text-muted-foreground py-8">
                            {loadTrigger === 0
                              ? "Select filters above and click Load Data to fetch ESIC records"
                              : isLoading
                              ? "Loading..."
                              : "No employees with ESIC number found for the selected filter"}
                          </TableCell>
                        </TableRow>
                      ) : (
                        esicData.map((row, i) => (
                          <TableRow key={i} data-testid={`row-esic-${i}`}>
                            <TableCell className="text-xs font-mono">{row.ipNumber}</TableCell>
                            <TableCell className="text-xs font-medium">{row.ipName}</TableCell>
                            {selectedClient === "__all__" && <TableCell className="text-xs">{row.clientName}</TableCell>}
                            <TableCell className="text-xs text-right">{row.noOfDays}</TableCell>
                            <TableCell className="text-xs text-right">{row.totalMonthlyWages.toLocaleString()}</TableCell>
                            <TableCell className="text-xs text-center">{row.reasonCode}</TableCell>
                            <TableCell className="text-xs">{row.lastWorkingDay}</TableCell>
                          </TableRow>
                        ))
                      )}
                      {esicData.length > 0 && (
                        <TableRow className="bg-muted/50 font-bold">
                          <TableCell className="text-xs" colSpan={selectedClient === "__all__" ? 4 : 3}>TOTAL</TableCell>
                          <TableCell className="text-xs text-right">{esicData.reduce((s, r) => s + r.totalMonthlyWages, 0).toLocaleString()}</TableCell>
                          <TableCell colSpan={2}></TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
        {challan && <EpfoChallanDialog {...challan} onClose={() => setChallan(null)} />}
      </div>
    </Layout>
  );
}
