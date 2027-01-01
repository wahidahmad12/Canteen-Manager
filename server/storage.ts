
import { db, pool } from "./db";
import type { RowDataPacket } from "mysql2/promise";
import { saveDailyEntry } from "./daily-entry-save";
import { CONTRACTOR_MEALS } from "../shared/contractor-meals";
import { filterAndSortFlashMessages } from "../shared/flash-messages";
import { calculateLegacyHra, calculatePfAndEsic, usesLegacyHra } from "../shared/payroll-utils";
import type { ClientBranch } from "../shared/client-offices";
import { employeeRowToInsert, type EmployeeSpreadsheetRow } from "../shared/employee-spreadsheet";
import { 
  dailyReports, 
  expenseItems, 
  vegetableItems,
  dailyInventory,
  kitchenStockItems,
  biscuitItems,
  cashSeals,
  clientNames,
  savedMenus,
  adminSettings,
  users,
  purchaseRequests,
  purchaseRequestItems,
  savedItemNames,
  vendors,
  vendorPaymentDetails,
  purchaseInvoices,
  purchaseInvoiceItems,
  purchaseInvoicePayments,
  taxInvoices,
  taxInvoiceItems,
  type TaxInvoiceWithItems,
  type InsertTaxInvoice,
  type InsertTaxInvoiceItem,
  itemMaster,
  employees,
  employeePhotos,
  attendance,
  salaryRecords,
  fines,
  advances,
  overtimeRegister,
  damageDeductions,
  leaveWithWages,
  employeeWageRates,
  skillWageRates,
  halfYearlyReturns,
  bonusReturns,
  letters,
  purchaseOrders,
  salesInvoices,
  ublDateEntries,
  ciplaDateEntries,
  dailyAttendanceLogs,
  ublLunchEntries,
  ciplaaMachineSummary,
  unichEmSnackEntries,
  unichEmLunchEntries,
  hulDateEntries,
  hulKpfExecSnacks,
  dailyPnlEntries,
  pecVenturesEntries,
  type PecVenturesEntry,
  pecVenturesRates,
  type PecVenturesRate,
  bananaRates,
  type BananaRate,
  fixedAssets,
  type FixedAsset,
  type InsertFixedAsset,
  fixedAssetOptions,
  type FixedAssetOption,
  type MenuCategoryItem,
  menuCategoryItems,
  type DailyPnlEntry,
  type UblDateEntry,
  type CiplaDateEntry,
  type UblLunchEntry,
  type CiplaaMachineSummary,
  type UnichEmSnackEntry,
  type UnichEmLunchEntry,
  type HulDateEntry,
  type HulKpfExecSnack,
  type HulSpecialOrder,
  hulSpecialOrders,
  type TecSpecialOrder,
  tecSpecialOrders,
  type KpfSugarSupply,
  kpfSugarSupplies,
  type DailyReport, 
  type ExpenseItem,
  type CreateReportRequest,
  type UpdateReportRequest,
  type ReportWithItems,
  type VegetableItem,
  type InventoryWithItems,
  type CreateInventoryRequest,
  type AdminSettingsType,
  type ClientName,
  type SavedMenu,
  type User,
  type SafeUser,
  type PurchaseRequestWithItems,
  type SavedItemName,
  type Vendor,
  type PurchaseInvoiceWithItems,
  type PurchaseInvoicePayment,
  type ItemMaster,
  type Employee,
  type Attendance,
  type SalaryRecord,
  type Fine,
  type Advance,
  type OvertimeRecord,
  type DamageDeduction,
  type LeaveWithWages,
  type EmployeeWageRate,
  type SkillWageRate,
  type HalfYearlyReturn,
  type BonusReturn,
  type Letter,
  type SalesInvoice,
  type PurchaseOrder,
  type PankajReport,
  pankajReports,
} from "@shared/schema";
import { emptyVendorPayment, type VendorPayment } from "@shared/vendor-payment";
import { ALL_PERMISSIONS, expandLegacyPermissions } from "@shared/permissions";
import { eq, desc, lt, and, sql, gte, lte, or, asc, inArray } from "drizzle-orm";
import { bananaRateSqlCase } from "@shared/banana-rate";
import { calculateProfessionalTax } from "@shared/professional-tax";
import bcrypt from "bcryptjs";

function normalizePaymentTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return null;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  const timestamp = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  const date = new Date(timestamp);
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day) ||
    date.getUTCHours() !== Number(hour) ||
    date.getUTCMinutes() !== Number(minute) ||
    date.getUTCSeconds() !== Number(second)
  ) return null;
  return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
}

function addPaymentMinutes(value: string, minutes: number): string {
  const [datePart, timePart] = value.split(" ");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute, second] = timePart.split(":").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  date.setUTCMinutes(date.getUTCMinutes() + minutes);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function generateStaggeredPaymentTimestamps(base: string, count: number): string[] {
  const timestamps: string[] = [];
  let current = base;
  for (let index = 0; index < count; index++) {
    timestamps.push(current);
    if (index < count - 1) current = addPaymentMinutes(current, 1 + Math.floor(Math.random() * 3));
  }
  return timestamps;
}

async function getInsertId(dbOrTx: any): Promise<number> {
  const result = await dbOrTx.execute(sql`SELECT LAST_INSERT_ID() as insertId`);
  const rows = Array.isArray(result[0]) ? result[0] : result;
  const row = rows[0];
  return Number(row?.insertId ?? 0);
}

async function insertAndGet<T>(table: any, values: any, dbOrTx: any = db): Promise<T> {
  return await dbOrTx.transaction(async (tx: any) => {
    await tx.insert(table).values(values);
    const id = await getInsertId(tx);
    const [row] = await tx.select().from(table).where(eq(table.id, id));
    return row as T;
  });
}

export interface IStorage {
  getReports(): Promise<ReportWithItems[]>;
  getReport(id: number): Promise<ReportWithItems | undefined>;
  getPreviousDayBalance(date: string): Promise<number>;
  getReportByDate(date: string): Promise<ReportWithItems | undefined>;
  getLatestFixedItemRates(): Promise<Record<string, number>>;
  createReport(report: CreateReportRequest): Promise<ReportWithItems>;
  updateReport(id: number, report: UpdateReportRequest): Promise<ReportWithItems>;
  deleteReport(id: number): Promise<void>;
  getVegetableItems(): Promise<VegetableItem[]>;
  createVegetableItem(item: { name: string }): Promise<VegetableItem>;
  updateVegetableItem(id: number, item: { name: string }): Promise<VegetableItem>;
  deleteVegetableItem(id: number): Promise<void>;
  seedVegetableItems(names: string[]): Promise<void>;
  getInventories(): Promise<InventoryWithItems[]>;
  getInventory(id: number): Promise<InventoryWithItems | undefined>;
  createInventory(data: CreateInventoryRequest): Promise<InventoryWithItems>;
  updateInventory(id: number, data: CreateInventoryRequest): Promise<InventoryWithItems>;
  deleteInventory(id: number): Promise<void>;
  getCashSeals(): Promise<any[]>;
  getCashSeal(id: number): Promise<any | undefined>;
  deleteCashSeal(id: number): Promise<void>;
  syncCashSealToReport(reportId: number, akbarAliAmount: number): Promise<void>;
  getSavedMenus(): Promise<SavedMenu[]>;
  getSavedMenu(id: number): Promise<SavedMenu | undefined>;
  createSavedMenu(data: { clientName: string; startDate: string; endDate: string; menuData: string }): Promise<SavedMenu>;
  updateSavedMenu(id: number, data: { clientName?: string; startDate?: string; endDate?: string; menuData?: string }): Promise<SavedMenu>;
  deleteSavedMenu(id: number): Promise<void>;
  getClientNames(): Promise<ClientName[]>;
  createClientName(item: { name: string; address?: string; gstNo?: string; branches?: ClientBranch[]; stateName?: string; stateCode?: string; agreementValidTill?: string | null }): Promise<ClientName>;
  updateClientName(id: number, item: { name?: string; address?: string; gstNo?: string; branches?: ClientBranch[]; stateName?: string; stateCode?: string; agreementValidTill?: string | null; attendanceLat?: number | null; attendanceLng?: number | null; attendanceRadius?: number | null }): Promise<ClientName>;
  deleteClientName(id: number): Promise<void>;
  seedClientNames(names: string[]): Promise<void>;
  getAdminPin(): Promise<string>;
  setAdminPin(pin: string): Promise<void>;
  verifyAdminPin(pin: string): Promise<boolean>;
  isAdminPinDefault(): Promise<boolean>;
  getUsers(): Promise<SafeUser[]>;
  getUserById(id: number): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(data: { username: string; password: string; displayName: string; role: string; clientName: string | null; permissions?: string[]; employeeId?: number | null }): Promise<SafeUser>;
  updateUser(id: number, data: { displayName?: string; password?: string; role?: string; clientName?: string | null; permissions?: string[] }): Promise<SafeUser>;
  deleteUser(id: number): Promise<void>;
  seedAdminUser(): Promise<void>;
  migrateLegacyPermissions(): Promise<number>;
  getPurchaseRequests(): Promise<PurchaseRequestWithItems[]>;
  getPurchaseRequest(id: number): Promise<PurchaseRequestWithItems | undefined>;
  createPurchaseRequest(data: { clientName: string; date: string; createdBy?: string; items: { itemName: string; uom: string; requestQty: number }[] }): Promise<PurchaseRequestWithItems>;
  updatePurchaseRequest(id: number, data: { clientName?: string; date?: string; status?: string; approvedBy?: string; items?: { id?: number; itemName: string; uom: string; requestQty: number; approveQty?: number | null; approved: boolean }[] }): Promise<PurchaseRequestWithItems>;
  deletePurchaseRequest(id: number): Promise<void>;
  getSavedItemNames(source?: string): Promise<SavedItemName[]>;
  saveItemNames(names: string[], source: string, categoryId?: number): Promise<void>;
  getVendors(): Promise<Vendor[]>;
  createVendor(data: { name: string; phone?: string; address?: string; gstNo?: string; linkedClients?: string[]; payment?: VendorPayment }): Promise<Vendor>;
  getVendorPayment(id: number): Promise<VendorPayment | undefined>;
  updateVendor(id: number, data: { name: string; phone?: string; address?: string; gstNo?: string; linkedClients?: string[]; payment?: VendorPayment }): Promise<Vendor>;
  deleteVendor(id: number): Promise<void>;
  getPurchaseInvoices(): Promise<PurchaseInvoiceWithItems[]>;
  getPurchaseInvoice(id: number): Promise<PurchaseInvoiceWithItems | undefined>;
  createPurchaseInvoice(data: { purchaseRequestId?: number | null; allPrIds?: number[]; clientName: string; vendorName: string; vendorInvoiceNo: string; date: string; paymentGiven?: boolean; createdBy?: string; items: { itemName: string; uom: string; qty: number; unitPrice: number; totalPrice: number; gstRate: number; gstAmount: number; netAmount: number }[] }): Promise<PurchaseInvoiceWithItems>;
  updatePurchaseInvoice(id: number, data: { purchaseRequestId?: number | null; clientName?: string; vendorName?: string; vendorInvoiceNo?: string; date?: string; paymentGiven?: boolean; items?: { id?: number; itemName: string; uom: string; qty: number; unitPrice: number; totalPrice: number; gstRate: number; gstAmount: number; netAmount: number }[] }): Promise<PurchaseInvoiceWithItems>;
  deletePurchaseInvoice(id: number): Promise<void>;
  getTaxInvoices(): Promise<TaxInvoiceWithItems[]>;
  createTaxInvoice(data: InsertTaxInvoice & { items: InsertTaxInvoiceItem[] }): Promise<TaxInvoiceWithItems>;
  updateTaxInvoice(id: number, data: Partial<InsertTaxInvoice> & { items?: InsertTaxInvoiceItem[] }): Promise<TaxInvoiceWithItems>;
  deleteTaxInvoice(id: number): Promise<void>;
  getLastPurchasePrices(): Promise<{ itemName: string; unitPrice: number; gstRate: number; uom: string }[]>;
  getLastVegetablePrices(): Promise<{ description: string; rate: number }[]>;
  getItemMasterItems(itemType?: string): Promise<ItemMaster[]>;
  createItemMasterItem(data: { itemName: string; uom?: string; rate?: string; hsnCode?: string; gstPercent?: string; itemType?: string }): Promise<ItemMaster>;
  updateItemMasterItem(id: number, data: { itemName?: string; uom?: string; rate?: string; hsnCode?: string; gstPercent?: string; itemType?: string }): Promise<ItemMaster>;
  deleteItemMasterItem(id: number): Promise<void>;
  syncItemMasterRates(): Promise<{ updated: number; skipped: number; noMatch: number; details: Array<{ name: string; oldRate: string; newRate: string; source: string }> }>;
  getPriceHistory(itemSearch: string, from?: string, to?: string): Promise<{ id: number; date: string; djInvoiceNo: string | null; vendorName: string; clientName: string; itemName: string; uom: string; qty: number; unitPrice: number; gstRate: number; totalPrice: number }[]>;
  getItemStockReport(year: number, clientName?: string): Promise<{ itemName: string; uom: string; month: number; totalQty: number; totalAmount: number }[]>;
  getItemStockClients(): Promise<string[]>;
  getExpenseItemStockReport(year: number, category?: string): Promise<{ itemName: string; uom: string; category: string; month: number; totalQty: number; totalAmount: number }[]>;
  getExpenseItemStockYears(): Promise<number[]>;
  getPurchaseItemStockYears(): Promise<number[]>;
  renumberDjInvoiceNos(): Promise<{ updated: number }>;
  getEmployees(clientName?: string): Promise<Employee[]>;
  importEmployees(rows: EmployeeSpreadsheetRow[]): Promise<void>;
  getEmployee(id: number): Promise<Employee | undefined>;
  getEmployeePhoto(id: number): Promise<string | undefined>;
  createEmployee(data: any): Promise<Employee>;
  updateEmployee(id: number, data: any): Promise<Employee>;
  deleteEmployee(id: number): Promise<void>;
  updateEmployeeFace(id: number, descriptor: string): Promise<void>;
  getEmployeeFaceDescriptors(clientName: string): Promise<{ id: number; name: string; employeeCode: string; faceDescriptor: string }[]>;
  getEmployeeWebAuthnCredentials(employeeId: number): Promise<any[]>;
  saveEmployeeWebAuthnCredential(data: { employeeId: number; credentialId: string; publicKey: string; counter: number; deviceType: string; transports: string }): Promise<void>;
  updateWebAuthnCounter(credentialId: string, counter: number): Promise<void>;
  getDailyAttendanceLogs(clientName: string, date: string): Promise<any[]>;
  getDailyAttendanceMonth(clientName: string, month: number, year: number): Promise<any[]>;
  saveDailyAttendanceLog(data: any): Promise<any>;
  updateDailyAttendanceLog(id: number, status: string): Promise<any>;
  deleteDailyAttendanceLog(id: number): Promise<void>;
  pushDailyAttendanceToMusterRoll(clientName: string, month: number, year: number): Promise<{ pushed: number }>;
  getAttendanceByEmployeeId(employeeId: number, month: number, year: number): Promise<Attendance | undefined>;
  getSalaryByEmployeeId(employeeId: number, month: number, year: number): Promise<SalaryRecord | undefined>;
  getAttendance(clientName: string, month: number, year: number): Promise<Attendance[]>;
  saveAttendance(data: any): Promise<Attendance>;
  getSalaryRecords(clientName: string, month: number, year: number): Promise<SalaryRecord[]>;
  getSalaryRecord(id: number): Promise<SalaryRecord | undefined>;
  saveSalaryRecord(data: any): Promise<SalaryRecord>;
  deleteSalaryRecord(id: number): Promise<void>;
  generateSalary(clientName: string, month: number, year: number, paidOn?: string): Promise<SalaryRecord[]>;
  updateSalaryPaidDate(clientName: string, month: number, year: number, paidOn: string | null): Promise<number>;
  getAnnualSalary(clientName: string, fyStartYear: number): Promise<SalaryRecord[]>;
  getFines(clientName?: string): Promise<Fine[]>;
  createFine(data: any): Promise<Fine>;
  updateFine(id: number, data: any): Promise<Fine>;
  deleteFine(id: number): Promise<void>;
  getAdvances(clientName?: string): Promise<Advance[]>;
  createAdvance(data: any): Promise<Advance>;
  updateAdvance(id: number, data: any): Promise<Advance>;
  deleteAdvance(id: number): Promise<void>;
  getOvertimeRecords(clientName?: string): Promise<OvertimeRecord[]>;
  createOvertimeRecord(data: any): Promise<OvertimeRecord>;
  updateOvertimeRecordFull(id: number, data: any): Promise<OvertimeRecord>;
  deleteOvertimeRecord(id: number): Promise<void>;
  updateOvertimeRecord(id: number, data: { overtimeRate?: string; overtimeAmount?: string }): Promise<void>;
  getDamageDeductions(clientName?: string): Promise<DamageDeduction[]>;
  createDamageDeduction(data: any): Promise<DamageDeduction>;
  updateDamageDeduction(id: number, data: any): Promise<DamageDeduction>;
  deleteDamageDeduction(id: number): Promise<void>;
  getLeaveWithWages(employeeId: number): Promise<LeaveWithWages[]>;
  getLeaveWithWagesByClient(clientName: string): Promise<LeaveWithWages[]>;
  createLeaveWithWages(data: any): Promise<LeaveWithWages>;
  updateLeaveWithWages(id: number, data: any): Promise<LeaveWithWages>;
  deleteLeaveWithWages(id: number): Promise<void>;
  getEmployeeWageRates(employeeId: number): Promise<EmployeeWageRate[]>;
  getEmployeeWageRate(employeeId: number, year: number): Promise<EmployeeWageRate | undefined>;
  createEmployeeWageRate(data: any): Promise<EmployeeWageRate>;
  updateEmployeeWageRate(id: number, data: any): Promise<EmployeeWageRate>;
  deleteEmployeeWageRate(id: number): Promise<void>;
  getSkillWageRates(year?: number, stateName?: string): Promise<SkillWageRate[]>;
  getSkillWageRate(skillCategory: string, month: number, year: number, stateName?: string): Promise<SkillWageRate | undefined>;
  createOrUpdateSkillWageRate(data: any): Promise<SkillWageRate>;
  deleteSkillWageRate(id: number): Promise<void>;
  getHalfYearlyReturns(clientName?: string): Promise<HalfYearlyReturn[]>;
  getHalfYearlyReturn(clientName: string, halfYear: string, year: number): Promise<HalfYearlyReturn | undefined>;
  saveHalfYearlyReturn(data: any): Promise<HalfYearlyReturn>;
  deleteHalfYearlyReturn(id: number): Promise<void>;
  getBonusReturn(clientName: string, fyStartYear: number): Promise<BonusReturn | undefined>;
  saveBonusReturn(data: any): Promise<BonusReturn>;
  deleteBonusReturn(id: number): Promise<void>;
  getLetters(): Promise<Letter[]>;
  getLetter(id: number): Promise<Letter | undefined>;
  getNextLetterSerialNumber(): Promise<number>;
  createLetter(data: any): Promise<Letter>;
  updateLetter(id: number, data: any): Promise<Letter>;
  deleteLetter(id: number): Promise<void>;
  getPurchaseOrders(): Promise<PurchaseOrder[]>;
  getPurchaseOrder(id: number): Promise<PurchaseOrder | undefined>;
  createPurchaseOrder(data: any): Promise<PurchaseOrder>;
  updatePurchaseOrder(id: number, data: any): Promise<PurchaseOrder>;
  deletePurchaseOrder(id: number): Promise<void>;
  getSalesInvoices(): Promise<SalesInvoice[]>;
  getSalesInvoice(id: number): Promise<SalesInvoice | undefined>;
  createSalesInvoice(data: any): Promise<SalesInvoice>;
  updateSalesInvoice(id: number, data: any): Promise<SalesInvoice>;
  deleteSalesInvoice(id: number): Promise<void>;
  getPankajReports(month: number, year: number): Promise<PankajReport[]>;
  savePankajReport(data: any): Promise<PankajReport>;
  updatePankajReport(id: number, data: any): Promise<PankajReport>;
  deletePankajReport(id: number): Promise<void>;
  // UBL Date Entries
  getUblDateEntries(month: number, year: number): Promise<UblDateEntry[]>;
  createUblDateEntry(data: any): Promise<UblDateEntry>;
  updateUblDateEntry(id: number, data: any): Promise<UblDateEntry>;
  deleteUblDateEntry(id: number): Promise<void>;
  // Cipla Date Entries
  getCiplaDateEntries(month: number, year: number): Promise<CiplaDateEntry[]>;
  createCiplaDateEntry(data: any): Promise<CiplaDateEntry>;
  updateCiplaDateEntry(id: number, data: any): Promise<CiplaDateEntry>;
  deleteCiplaDateEntry(id: number): Promise<void>;
  // UBL Lunch Entries (Format 2)
  getUblLunchEntries(month: number, year: number): Promise<UblLunchEntry[]>;
  createUblLunchEntry(data: any): Promise<UblLunchEntry>;
  updateUblLunchEntry(id: number, data: any): Promise<UblLunchEntry>;
  deleteUblLunchEntry(id: number): Promise<void>;
  getCiplaaMachineSummary(month: number, year: number): Promise<CiplaaMachineSummary | null>;
  upsertCiplaaMachineSummary(month: number, year: number, data: { bfMachine: number; luMachine: number; diMachine: number }): Promise<CiplaaMachineSummary>;
  // Unichem Snack Entries (Form 1)
  getUnichEmSnackEntries(month: number, year: number, location: string): Promise<UnichEmSnackEntry[]>;
  createUnichEmSnackEntry(data: any): Promise<UnichEmSnackEntry>;
  updateUnichEmSnackEntry(id: number, data: any): Promise<UnichEmSnackEntry>;
  deleteUnichEmSnackEntry(id: number): Promise<void>;
  // Unichem Lunch Entries (Form 2)
  getUnichEmLunchEntries(month: number, year: number, location: string, mealType?: string): Promise<UnichEmLunchEntry[]>;
  getUnichEmLunchEntryById(id: number): Promise<UnichEmLunchEntry | undefined>;
  createUnichEmLunchEntry(data: any): Promise<UnichEmLunchEntry>;
  updateUnichEmLunchEntry(id: number, data: any): Promise<UnichEmLunchEntry>;
  deleteUnichEmLunchEntry(id: number): Promise<void>;
  getUnichEmSundayLunchYearlySummary(year: number): Promise<{ month: number; sundayLunch: number }[]>;
  // Daily P&L
  getDailyPnlEntry(date: string, clientName: string): Promise<any | null>;
  saveDailyPnlEntry(data: any): Promise<number>;
  getPrevDailyPnlBalance(date: string, clientName: string): Promise<number>;
  getDailyPnlMonthSummary(month: number, year: number): Promise<any[]>;
  getDailyPnlMonthlySummary(year: number, clientName?: string): Promise<any[]>;
  getDailyPnlYearlySummary(clientName?: string): Promise<any[]>;
  getCashSealForDate(date: string): Promise<any | null>;
  getLastPurchasePrice(itemName: string): Promise<number>;
  // PEC Ventures Entries
  getPecVenturesEntries(month: number, year: number): Promise<PecVenturesEntry[]>;
  getPecVenturesEntryByDate(entryDate: string): Promise<PecVenturesEntry | undefined>;
  createPecVenturesEntry(data: any): Promise<PecVenturesEntry>;
  updatePecVenturesEntry(id: number, data: any): Promise<PecVenturesEntry>;
  deletePecVenturesEntry(id: number): Promise<void>;
  getPecVenturesYearlySummary(year: number): Promise<any[]>;
  getPecVenturesLunchYearlySummary(year: number): Promise<{ month: number; lunchOrder: number; lunchBill: number; lunchTotal: number; dinnerOrder: number; dinnerBill: number; dinnerTotal: number }[]>;
  // PEC Ventures Rates (per-month snapshot; month=0/year=0 = current default)
  getPecVenturesRate(month: number, year: number): Promise<PecVenturesRate | null>;
  getPecVenturesRatesByYear(year: number): Promise<PecVenturesRate[]>;
  upsertPecVenturesRate(data: any): Promise<PecVenturesRate>;
  ensurePecVenturesRateSnapshot(month: number, year: number): Promise<PecVenturesRate | null>;
  getMonthlyPnl(month: number, year: number, clients?: string[]): Promise<any>;
  // Banana expense rate schedule (date-effective, admin-editable)
  getBananaRates(): Promise<BananaRate[]>;
  getFixedAssets(): Promise<FixedAsset[]>;
  getFixedAssetOptions(): Promise<FixedAssetOption[]>;
  createFixedAssetOption(optionType: string, name: string): Promise<FixedAssetOption>;
  renameFixedAssetOption(id: number, newName: string): Promise<FixedAssetOption | undefined>;
  deleteFixedAssetOption(id: number): Promise<void>;
  createFixedAsset(data: InsertFixedAsset): Promise<FixedAsset>;
  updateFixedAsset(id: number, data: Partial<InsertFixedAsset>): Promise<FixedAsset | undefined>;
  deleteFixedAsset(id: number): Promise<void>;
  createBananaRate(data: { effectiveDate: string; rate: string | number }): Promise<BananaRate>;
  updateBananaRate(id: number, data: { effectiveDate?: string; rate?: string | number }): Promise<BananaRate | undefined>;
  deleteBananaRate(id: number): Promise<void>;
  // Menu category custom items
  getMenuCategoryItems(): Promise<MenuCategoryItem[]>;
  createMenuCategoryItem(data: { categoryName: string; itemName: string }): Promise<MenuCategoryItem>;
  updateMenuCategoryItem(id: number, data: { itemName: string }): Promise<MenuCategoryItem | undefined>;
  deleteMenuCategoryItem(id: number): Promise<void>;
  // Weekly Menu
  getWeeklyMenu(clientName: string): Promise<any[]>;
  saveWeeklyMenuItem(data: any): Promise<any>;
  updateWeeklyMenuItem(id: number, data: any): Promise<any>;
  deleteWeeklyMenuItem(id: number): Promise<void>;
  ensureWeeklyMenuTable(): Promise<void>;
  // Weekly Menu Rates
  getWeeklyMenuRates(clientName: string): Promise<any[]>;
  upsertWeeklyMenuRate(clientName: string, ingredientName: string, unit: string, rate: number): Promise<void>;
}

// Bill Qty is auto: max(order, actual); total mirrors actual
function withLunchBillQty<T extends { orderQty?: any; actual?: any }>(r: T): T {
  const o = Number(r.orderQty) || 0, a = Number(r.actual) || 0;
  return { ...r, orderQty: o, actual: a, total: a, billQty: Math.max(o, a) };
}

export class DatabaseStorage implements IStorage {
  async getVegetableItems(): Promise<VegetableItem[]> {
    return await db.select().from(vegetableItems).orderBy(vegetableItems.name);
  }

  async createVegetableItem(item: { name: string }): Promise<VegetableItem> {
    const [newItem] = await db.transaction(async (tx) => {

      await tx.insert(vegetableItems).values(item);

      const __iid = await getInsertId(tx);

      return await tx.select().from(vegetableItems).where(eq(vegetableItems.id, __iid));

    });
    return newItem;
  }

  async updateVegetableItem(id: number, item: { name: string }): Promise<VegetableItem> {
    await db.update(vegetableItems).set(item).where(eq(vegetableItems.id, id));
    const [updated] = await db.select().from(vegetableItems).where(eq(vegetableItems.id, id));
    if (!updated) throw new Error("Vegetable not found");
    return updated;
  }

  async deleteVegetableItem(id: number): Promise<void> {
    await db.delete(vegetableItems).where(eq(vegetableItems.id, id));
  }

  async seedVegetableItems(names: string[]): Promise<void> {
    for (const name of names) {
      try { await db.insert(vegetableItems).values({ name }); } catch(e: any) { if (e?.code !== 'ER_DUP_ENTRY') throw e; }
    }
  }

  async getReports(): Promise<ReportWithItems[]> {
    const reports = await db.select().from(dailyReports).orderBy(desc(dailyReports.date));
    return await Promise.all(reports.map(async (report) => {
      const items = await db.select().from(expenseItems).where(eq(expenseItems.reportId, report.id));
      return { ...report, items: items.sort((a, b) => a.id - b.id) };
    }));
  }

  async getReport(id: number): Promise<ReportWithItems | undefined> {
    const report = await db.select().from(dailyReports).where(eq(dailyReports.id, id));
    
    if (report.length === 0) {
      return undefined;
    }

    const items = await db.select().from(expenseItems).where(eq(expenseItems.reportId, id));

    return {
      ...report[0],
      items: items.sort((a, b) => a.id - b.id), // Maintain insertion order roughly
    };
  }

  async getReportByDate(dateStr: string): Promise<ReportWithItems | undefined> {
    const [report] = await db.select().from(dailyReports).where(eq(dailyReports.date, dateStr));
    return report ? await this.getReport(report.id) : undefined;
  }

  async getLatestFixedItemRates(): Promise<Record<string, number>> {
    const rows = await db.select({ description: expenseItems.description, rate: expenseItems.rate })
      .from(expenseItems)
      .where(eq(expenseItems.category, "fixed"))
      .orderBy(desc(expenseItems.id))
      .limit(500);
    const rates: Record<string, number> = {};
    for (const r of rows) {
      if (!(r.description in rates) && Number(r.rate) > 0) rates[r.description] = Number(r.rate);
    }
    return rates;
  }

  async getPreviousDayBalance(dateStr: string): Promise<number> {
    const prevReport = await db.select()
      .from(dailyReports)
      .where(lt(dailyReports.date, dateStr))
      .orderBy(desc(dailyReports.date))
      .limit(1);

    if (prevReport.length === 0) return 0;

    const report = prevReport[0];
    const items = await db.select().from(expenseItems).where(eq(expenseItems.reportId, report.id));
    
    const totalExpense = items.reduce((sum, item) => sum + Number(item.amount), 0);
    const totalCash = Number(report.openingBalance) + Number(report.receivedAmount) + Number(report.giveByWahid || 0);
    return totalCash - totalExpense;
  }

  async createReport(request: CreateReportRequest): Promise<ReportWithItems> {
    return await db.transaction(async (tx) => {
      const [maxRow] = await tx.select({ maxNum: sql<number>`COALESCE(MAX(report_number), 0)` }).from(dailyReports);
      const nextReportNumber = (maxRow?.maxNum ?? 0) + 1;
      await tx.insert(dailyReports).values({
        date: request.date,
        openingBalance: request.openingBalance.toString(),
        receivedAmount: request.receivedAmount.toString(),
        giveByWahid: (request.giveByWahid ?? 0).toString(),
        reportNumber: nextReportNumber,
      });
      const __iid = await getInsertId(tx);
      const [report] = await tx.select().from(dailyReports).where(eq(dailyReports.id, __iid));

      if (request.items.length > 0) {
        await tx.insert(expenseItems).values(
          request.items.map(item => ({
            ...item,
            reportId: report.id,
            qty: item.qty.toString(),
            rate: item.rate.toString(),
            amount: item.amount.toString(),
          }))
        );
      }

      const items = await tx.select().from(expenseItems).where(eq(expenseItems.reportId, report.id));
      
      return { ...report, items };
    });
  }

  async updateReport(id: number, request: UpdateReportRequest): Promise<ReportWithItems> {
    return await db.transaction(async (tx) => {
      // Update report header
      await tx.update(dailyReports)
        .set({
          ...(request.date ? { date: request.date } : {}),
          ...(request.openingBalance !== undefined ? { openingBalance: request.openingBalance.toString() } : {}),
          ...(request.receivedAmount !== undefined ? { receivedAmount: request.receivedAmount.toString() } : {}),
          ...(request.giveByWahid !== undefined ? { giveByWahid: request.giveByWahid.toString() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(dailyReports.id, id));
      const [report] = await tx.select().from(dailyReports).where(eq(dailyReports.id, id));

      if (!report) throw new Error("Report not found");

      // Handle items if provided
      if (request.items) {
        // Simple strategy: Delete all and recreate (or we could try to diff, but replace is safer for full form saves)
        // However, for better UX with IDs, let's just delete all for this report and re-insert.
        // In a high-concurrency app, this might be bad, but for a single-user canteen app, it's fine.
        
        await tx.delete(expenseItems).where(eq(expenseItems.reportId, id));

        if (request.items.length > 0) {
          await tx.insert(expenseItems).values(
            request.items.map(item => ({
              reportId: id,
              category: item.category,
              description: item.description,
              uom: item.uom,
              qty: item.qty.toString(),
              rate: item.rate.toString(),
              amount: item.amount.toString(),
            }))
          );
        }
      }

      const items = await tx.select().from(expenseItems).where(eq(expenseItems.reportId, id));
      return { ...report, items };
    });
  }

  async deleteReport(id: number): Promise<void> {
    await db.delete(dailyReports).where(eq(dailyReports.id, id));
  }

  async getInventories(): Promise<InventoryWithItems[]> {
    const inventories = await db.select().from(dailyInventory).orderBy(desc(dailyInventory.date));
    return await Promise.all(inventories.map(async (inv) => {
      const stock = await db.select().from(kitchenStockItems).where(eq(kitchenStockItems.inventoryId, inv.id));
      const biscuits = await db.select().from(biscuitItems).where(eq(biscuitItems.inventoryId, inv.id));
      return { ...inv, kitchenStock: stock, biscuits };
    }));
  }

  async getInventory(id: number): Promise<InventoryWithItems | undefined> {
    const inv = await db.select().from(dailyInventory).where(eq(dailyInventory.id, id));
    if (inv.length === 0) return undefined;
    const stock = await db.select().from(kitchenStockItems).where(eq(kitchenStockItems.inventoryId, id));
    const biscuits = await db.select().from(biscuitItems).where(eq(biscuitItems.inventoryId, id));
    return { ...inv[0], kitchenStock: stock, biscuits };
  }

  async createInventory(data: CreateInventoryRequest): Promise<InventoryWithItems> {
    return await db.transaction(async (tx) => {
      await tx.insert(dailyInventory).values({ date: data.date });
      const __iid = await getInsertId(tx);
      const [inv] = await tx.select().from(dailyInventory).where(eq(dailyInventory.id, __iid));
      if (data.kitchenStock.length > 0) {
        await tx.insert(kitchenStockItems).values(
          data.kitchenStock.map(item => ({
            ...item,
            inventoryId: inv.id,
            open: (item.open || 0).toString(),
            used: (item.used || 0).toString(),
            balance: (item.balance || 0).toString(),
          }))
        );
      }
      if (data.biscuits.length > 0) {
        await tx.insert(biscuitItems).values(
          data.biscuits.map(item => ({
            ...item,
            inventoryId: inv.id,
            given: (item.given || 0).toString(),
            used: (item.used || 0).toString(),
            balance: (item.balance || 0).toString(),
          }))
        );
      }
      const stock = await tx.select().from(kitchenStockItems).where(eq(kitchenStockItems.inventoryId, inv.id));
      const biscuitsResult = await tx.select().from(biscuitItems).where(eq(biscuitItems.inventoryId, inv.id));
      return { ...inv, kitchenStock: stock, biscuits: biscuitsResult };
    });
  }

  async updateInventory(id: number, data: CreateInventoryRequest): Promise<InventoryWithItems> {
    return await db.transaction(async (tx) => {
      await tx.update(dailyInventory)
        .set({ date: data.date, updatedAt: new Date() })
        .where(eq(dailyInventory.id, id));
      const [inv] = await tx.select().from(dailyInventory).where(eq(dailyInventory.id, id));
      if (!inv) throw new Error("Inventory not found");
      await tx.delete(kitchenStockItems).where(eq(kitchenStockItems.inventoryId, id));
      await tx.delete(biscuitItems).where(eq(biscuitItems.inventoryId, id));
      if (data.kitchenStock.length > 0) {
        await tx.insert(kitchenStockItems).values(
          data.kitchenStock.map(item => ({
            ...item,
            inventoryId: id,
            open: (item.open || 0).toString(),
            used: (item.used || 0).toString(),
            balance: (item.balance || 0).toString(),
          }))
        );
      }
      if (data.biscuits.length > 0) {
        await tx.insert(biscuitItems).values(
          data.biscuits.map(item => ({
            ...item,
            inventoryId: id,
            given: (item.given || 0).toString(),
            used: (item.used || 0).toString(),
            balance: (item.balance || 0).toString(),
          }))
        );
      }
      const stock = await tx.select().from(kitchenStockItems).where(eq(kitchenStockItems.inventoryId, id));
      const biscuitsResult = await tx.select().from(biscuitItems).where(eq(biscuitItems.inventoryId, id));
      return { ...inv, kitchenStock: stock, biscuits: biscuitsResult };
    });
  }

  async deleteInventory(id: number): Promise<void> {
    await db.delete(dailyInventory).where(eq(dailyInventory.id, id));
  }

  async getCashSeals(): Promise<any[]> {
    const seals = await db.select({
      cashSeal: cashSeals,
      report: dailyReports,
    }).from(cashSeals)
      .innerJoin(dailyReports, eq(cashSeals.reportId, dailyReports.id))
      .orderBy(desc(dailyReports.date));
    return seals.map(s => ({ ...s.cashSeal, date: s.report.date }));
  }

  async getCashSeal(id: number): Promise<any | undefined> {
    const result = await db.select({
      cashSeal: cashSeals,
      report: dailyReports,
    }).from(cashSeals)
      .innerJoin(dailyReports, eq(cashSeals.reportId, dailyReports.id))
      .where(eq(cashSeals.id, id));
    if (result.length === 0) return undefined;
    return { ...result[0].cashSeal, date: result[0].report.date };
  }

  async createCashSeal(data: any): Promise<any> {
    return await db.transaction(async (tx) => {
      let report = await tx.select().from(dailyReports).where(eq(dailyReports.date, data.date));
      let reportId: number;
      if (report.length === 0) {
        await tx.insert(dailyReports).values({
          date: data.date,
          openingBalance: "0",
          receivedAmount: "0",
        });
        const __iid = await getInsertId(tx);
        const [newReport] = await tx.select().from(dailyReports).where(eq(dailyReports.id, __iid));
        reportId = newReport.id;
      } else {
        reportId = report[0].id;
      }
      const existing = await tx.select().from(cashSeals).where(eq(cashSeals.reportId, reportId));
      if (existing.length > 0) {
        await tx.update(cashSeals).set({
          incomeMorningQty: data.incomeMorningQty?.toString() || "0",
          incomeLunchQty: data.incomeLunchQty?.toString() || "0",
          incomeEveningQty: data.incomeEveningQty?.toString() || "0",
          incomeNightQty: data.incomeNightQty?.toString() || "0",
          incomeNonVegRate: data.incomeNonVegRate?.toString() || "0",
          incomeNonVegQty: data.incomeNonVegQty?.toString() || "0",
          incomeVegRate: data.incomeVegRate?.toString() || "0",
          incomeVegQty: data.incomeVegQty?.toString() || "0",
          incomeMorningCashRate: data.incomeMorningCashRate?.toString() || "0",
          incomeMorningCashQty: data.incomeMorningCashQty?.toString() || "0",
          incomeEveningCashRate: data.incomeEveningCashRate?.toString() || "0",
          incomeEveningCashQty: data.incomeEveningCashQty?.toString() || "0",
          expenseBananaQty: data.expenseBananaQty?.toString() || "0",
          expenseDahiBharQty: data.expenseDahiBharQty?.toString() || "0",
          expenseDahiBharRate: data.expenseDahiBharRate?.toString() || "0",
          expenseOtherAmount: data.expenseOtherAmount?.toString() || "0",
          totalGivenToAkbarAli: data.totalGivenToAkbarAli?.toString() || "0",
          incomeOnlineBreakfastQty: data.incomeOnlineBreakfastQty?.toString() || "0",
          incomeOnlineLunchQty: data.incomeOnlineLunchQty?.toString() || "0",
          incomeOnlineEveningSnacksQty: data.incomeOnlineEveningSnacksQty?.toString() || "0",
          incomeOnlineNightQty: data.incomeOnlineNightQty?.toString() || "0",
          incomePsBreakfastCashQty: data.incomePsBreakfastCashQty?.toString() || "0",
          incomePsLunchCashQty: data.incomePsLunchCashQty?.toString() || "0",
          incomePsEveningCashQty: data.incomePsEveningCashQty?.toString() || "0",
          incomePsNightCashQty: data.incomePsNightCashQty?.toString() || "0",
          incomePsRechargeRate: data.incomePsRechargeRate?.toString() || "0",
          incomePsRechargeCashQty: data.incomePsRechargeCashQty?.toString() || "0",
          incomePsBreakfastOnlineQty: data.incomePsBreakfastOnlineQty?.toString() || "0",
          incomePsLunchOnlineQty: data.incomePsLunchOnlineQty?.toString() || "0",
          incomePsEveningOnlineQty: data.incomePsEveningOnlineQty?.toString() || "0",
          incomePsNightOnlineQty: data.incomePsNightOnlineQty?.toString() || "0",
          incomePsRechargeOnlineQty: data.incomePsRechargeOnlineQty?.toString() || "0",
          incomeTpBreakfastCashQty: data.incomeTpBreakfastCashQty?.toString() || "0",
          incomeTpLunchVegCashQty: data.incomeTpLunchVegCashQty?.toString() || "0",
          incomeTpLunchNvRate: data.incomeTpLunchNvRate?.toString() || "0",
          incomeTpLunchNvCashQty: data.incomeTpLunchNvCashQty?.toString() || "0",
          incomeTpLunchEggCashQty: data.incomeTpLunchEggCashQty?.toString() || "0",
          incomeTpLunchFishCashQty: data.incomeTpLunchFishCashQty?.toString() || "0",
          incomeTpLunchChickenCashQty: data.incomeTpLunchChickenCashQty?.toString() || "0",
          incomeTpLunchOutsideCashQty: data.incomeTpLunchOutsideCashQty?.toString() || "0",
          incomeTpEveningCashQty: data.incomeTpEveningCashQty?.toString() || "0",
          incomeTpNightCashQty: data.incomeTpNightCashQty?.toString() || "0",
          incomeTpBreakfastOnlineQty: data.incomeTpBreakfastOnlineQty?.toString() || "0",
          incomeTpLunchVegOnlineQty: data.incomeTpLunchVegOnlineQty?.toString() || "0",
          incomeTpLunchNvOnlineQty: data.incomeTpLunchNvOnlineQty?.toString() || "0",
          incomeTpLunchEggOnlineQty: data.incomeTpLunchEggOnlineQty?.toString() || "0",
          incomeTpLunchFishOnlineQty: data.incomeTpLunchFishOnlineQty?.toString() || "0",
          incomeTpLunchChickenOnlineQty: data.incomeTpLunchChickenOnlineQty?.toString() || "0",
          incomeTpLunchOutsideOnlineQty: data.incomeTpLunchOutsideOnlineQty?.toString() || "0",
          incomeTpEveningOnlineQty: data.incomeTpEveningOnlineQty?.toString() || "0",
          incomeTpNightOnlineQty: data.incomeTpNightOnlineQty?.toString() || "0",
          putDays: data.putDays != null ? Number(data.putDays) : 0,
        }).where(eq(cashSeals.id, existing[0].id));
        const [updated] = await tx.select().from(cashSeals).where(eq(cashSeals.id, existing[0].id));
        return { ...updated, date: data.date };
      } else {
        await tx.insert(cashSeals).values({
          reportId,
          incomeMorningQty: data.incomeMorningQty?.toString() || "0",
          incomeLunchQty: data.incomeLunchQty?.toString() || "0",
          incomeEveningQty: data.incomeEveningQty?.toString() || "0",
          incomeNightQty: data.incomeNightQty?.toString() || "0",
          incomeNonVegRate: data.incomeNonVegRate?.toString() || "0",
          incomeNonVegQty: data.incomeNonVegQty?.toString() || "0",
          incomeVegRate: data.incomeVegRate?.toString() || "0",
          incomeVegQty: data.incomeVegQty?.toString() || "0",
          incomeMorningCashRate: data.incomeMorningCashRate?.toString() || "0",
          incomeMorningCashQty: data.incomeMorningCashQty?.toString() || "0",
          incomeEveningCashRate: data.incomeEveningCashRate?.toString() || "0",
          incomeEveningCashQty: data.incomeEveningCashQty?.toString() || "0",
          expenseBananaQty: data.expenseBananaQty?.toString() || "0",
          expenseDahiBharQty: data.expenseDahiBharQty?.toString() || "0",
          expenseDahiBharRate: data.expenseDahiBharRate?.toString() || "0",
          expenseOtherAmount: data.expenseOtherAmount?.toString() || "0",
          totalGivenToAkbarAli: data.totalGivenToAkbarAli?.toString() || "0",
          incomeOnlineBreakfastQty: data.incomeOnlineBreakfastQty?.toString() || "0",
          incomeOnlineLunchQty: data.incomeOnlineLunchQty?.toString() || "0",
          incomeOnlineEveningSnacksQty: data.incomeOnlineEveningSnacksQty?.toString() || "0",
          incomeOnlineNightQty: data.incomeOnlineNightQty?.toString() || "0",
          incomePsBreakfastCashQty: data.incomePsBreakfastCashQty?.toString() || "0",
          incomePsLunchCashQty: data.incomePsLunchCashQty?.toString() || "0",
          incomePsEveningCashQty: data.incomePsEveningCashQty?.toString() || "0",
          incomePsNightCashQty: data.incomePsNightCashQty?.toString() || "0",
          incomePsRechargeRate: data.incomePsRechargeRate?.toString() || "0",
          incomePsRechargeCashQty: data.incomePsRechargeCashQty?.toString() || "0",
          incomePsBreakfastOnlineQty: data.incomePsBreakfastOnlineQty?.toString() || "0",
          incomePsLunchOnlineQty: data.incomePsLunchOnlineQty?.toString() || "0",
          incomePsEveningOnlineQty: data.incomePsEveningOnlineQty?.toString() || "0",
          incomePsNightOnlineQty: data.incomePsNightOnlineQty?.toString() || "0",
          incomePsRechargeOnlineQty: data.incomePsRechargeOnlineQty?.toString() || "0",
          incomeTpBreakfastCashQty: data.incomeTpBreakfastCashQty?.toString() || "0",
          incomeTpLunchVegCashQty: data.incomeTpLunchVegCashQty?.toString() || "0",
          incomeTpLunchNvRate: data.incomeTpLunchNvRate?.toString() || "0",
          incomeTpLunchNvCashQty: data.incomeTpLunchNvCashQty?.toString() || "0",
          incomeTpLunchEggCashQty: data.incomeTpLunchEggCashQty?.toString() || "0",
          incomeTpLunchFishCashQty: data.incomeTpLunchFishCashQty?.toString() || "0",
          incomeTpLunchChickenCashQty: data.incomeTpLunchChickenCashQty?.toString() || "0",
          incomeTpLunchOutsideCashQty: data.incomeTpLunchOutsideCashQty?.toString() || "0",
          incomeTpEveningCashQty: data.incomeTpEveningCashQty?.toString() || "0",
          incomeTpNightCashQty: data.incomeTpNightCashQty?.toString() || "0",
          incomeTpBreakfastOnlineQty: data.incomeTpBreakfastOnlineQty?.toString() || "0",
          incomeTpLunchVegOnlineQty: data.incomeTpLunchVegOnlineQty?.toString() || "0",
          incomeTpLunchNvOnlineQty: data.incomeTpLunchNvOnlineQty?.toString() || "0",
          incomeTpLunchEggOnlineQty: data.incomeTpLunchEggOnlineQty?.toString() || "0",
          incomeTpLunchFishOnlineQty: data.incomeTpLunchFishOnlineQty?.toString() || "0",
          incomeTpLunchChickenOnlineQty: data.incomeTpLunchChickenOnlineQty?.toString() || "0",
          incomeTpLunchOutsideOnlineQty: data.incomeTpLunchOutsideOnlineQty?.toString() || "0",
          incomeTpEveningOnlineQty: data.incomeTpEveningOnlineQty?.toString() || "0",
          incomeTpNightOnlineQty: data.incomeTpNightOnlineQty?.toString() || "0",
          putDays: data.putDays != null ? Number(data.putDays) : 0,
        });
        const __iid = await getInsertId(tx);
        const [created] = await tx.select().from(cashSeals).where(eq(cashSeals.id, __iid));
        return { ...created, date: data.date };
      }
    });
  }

  async updateCashSeal(id: number, data: any): Promise<any> {
    await db.update(cashSeals).set({
      incomeMorningQty: data.incomeMorningQty?.toString() || "0",
      incomeLunchQty: data.incomeLunchQty?.toString() || "0",
      incomeEveningQty: data.incomeEveningQty?.toString() || "0",
      incomeNightQty: data.incomeNightQty?.toString() || "0",
      incomeNonVegRate: data.incomeNonVegRate?.toString() || "0",
      incomeNonVegQty: data.incomeNonVegQty?.toString() || "0",
      incomeVegRate: data.incomeVegRate?.toString() || "0",
      incomeVegQty: data.incomeVegQty?.toString() || "0",
      incomeMorningCashRate: data.incomeMorningCashRate?.toString() || "0",
      incomeMorningCashQty: data.incomeMorningCashQty?.toString() || "0",
      incomeEveningCashRate: data.incomeEveningCashRate?.toString() || "0",
      incomeEveningCashQty: data.incomeEveningCashQty?.toString() || "0",
      expenseBananaQty: data.expenseBananaQty?.toString() || "0",
      expenseDahiBharQty: data.expenseDahiBharQty?.toString() || "0",
      expenseDahiBharRate: data.expenseDahiBharRate?.toString() || "0",
      expenseOtherAmount: data.expenseOtherAmount?.toString() || "0",
      totalGivenToAkbarAli: data.totalGivenToAkbarAli?.toString() || "0",
      incomeOnlineBreakfastQty: data.incomeOnlineBreakfastQty?.toString() || "0",
      incomeOnlineLunchQty: data.incomeOnlineLunchQty?.toString() || "0",
      incomeOnlineEveningSnacksQty: data.incomeOnlineEveningSnacksQty?.toString() || "0",
      incomeOnlineNightQty: data.incomeOnlineNightQty?.toString() || "0",
      incomePsBreakfastCashQty: data.incomePsBreakfastCashQty?.toString() || "0",
      incomePsLunchCashQty: data.incomePsLunchCashQty?.toString() || "0",
      incomePsEveningCashQty: data.incomePsEveningCashQty?.toString() || "0",
      incomePsNightCashQty: data.incomePsNightCashQty?.toString() || "0",
      incomePsRechargeRate: data.incomePsRechargeRate?.toString() || "0",
      incomePsRechargeCashQty: data.incomePsRechargeCashQty?.toString() || "0",
      incomePsBreakfastOnlineQty: data.incomePsBreakfastOnlineQty?.toString() || "0",
      incomePsLunchOnlineQty: data.incomePsLunchOnlineQty?.toString() || "0",
      incomePsEveningOnlineQty: data.incomePsEveningOnlineQty?.toString() || "0",
      incomePsNightOnlineQty: data.incomePsNightOnlineQty?.toString() || "0",
      incomePsRechargeOnlineQty: data.incomePsRechargeOnlineQty?.toString() || "0",
      incomeTpBreakfastCashQty: data.incomeTpBreakfastCashQty?.toString() || "0",
      incomeTpLunchVegCashQty: data.incomeTpLunchVegCashQty?.toString() || "0",
      incomeTpLunchNvRate: data.incomeTpLunchNvRate?.toString() || "0",
      incomeTpLunchNvCashQty: data.incomeTpLunchNvCashQty?.toString() || "0",
      incomeTpLunchEggCashQty: data.incomeTpLunchEggCashQty?.toString() || "0",
      incomeTpLunchFishCashQty: data.incomeTpLunchFishCashQty?.toString() || "0",
      incomeTpLunchChickenCashQty: data.incomeTpLunchChickenCashQty?.toString() || "0",
      incomeTpLunchOutsideCashQty: data.incomeTpLunchOutsideCashQty?.toString() || "0",
      incomeTpEveningCashQty: data.incomeTpEveningCashQty?.toString() || "0",
      incomeTpNightCashQty: data.incomeTpNightCashQty?.toString() || "0",
      incomeTpBreakfastOnlineQty: data.incomeTpBreakfastOnlineQty?.toString() || "0",
      incomeTpLunchVegOnlineQty: data.incomeTpLunchVegOnlineQty?.toString() || "0",
      incomeTpLunchNvOnlineQty: data.incomeTpLunchNvOnlineQty?.toString() || "0",
      incomeTpLunchEggOnlineQty: data.incomeTpLunchEggOnlineQty?.toString() || "0",
      incomeTpLunchFishOnlineQty: data.incomeTpLunchFishOnlineQty?.toString() || "0",
      incomeTpLunchChickenOnlineQty: data.incomeTpLunchChickenOnlineQty?.toString() || "0",
      incomeTpLunchOutsideOnlineQty: data.incomeTpLunchOutsideOnlineQty?.toString() || "0",
      incomeTpEveningOnlineQty: data.incomeTpEveningOnlineQty?.toString() || "0",
      incomeTpNightOnlineQty: data.incomeTpNightOnlineQty?.toString() || "0",
      putDays: data.putDays != null ? Number(data.putDays) : 0,
    }).where(eq(cashSeals.id, id));
    return this.getCashSeal(id);
  }

  async deleteCashSeal(id: number): Promise<void> {
    await db.delete(cashSeals).where(eq(cashSeals.id, id));
  }

  async syncCashSealToReport(reportId: number, akbarAliAmount: number): Promise<void> {
    await db.update(dailyReports)
      .set({ receivedAmount: akbarAliAmount.toFixed(2) })
      .where(eq(dailyReports.id, reportId));
  }

  async getSavedMenus(): Promise<SavedMenu[]> {
    return await db.select().from(savedMenus).orderBy(desc(savedMenus.createdAt));
  }

  async getSavedMenu(id: number): Promise<SavedMenu | undefined> {
    const [menu] = await db.select().from(savedMenus).where(eq(savedMenus.id, id));
    return menu;
  }

  async createSavedMenu(data: { clientName: string; startDate: string; endDate: string; menuData: string }): Promise<SavedMenu> {
    const [menu] = await db.transaction(async (tx) => {

      await tx.insert(savedMenus).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(savedMenus).where(eq(savedMenus.id, __iid));

    });
    return menu;
  }

  async updateSavedMenu(id: number, data: { clientName?: string; startDate?: string; endDate?: string; menuData?: string }): Promise<SavedMenu> {
    await db.update(savedMenus).set(data).where(eq(savedMenus.id, id));
    const [updated] = await db.select().from(savedMenus).where(eq(savedMenus.id, id));
    return updated;
  }

  async deleteSavedMenu(id: number): Promise<void> {
    await db.delete(savedMenus).where(eq(savedMenus.id, id));
  }

  async getClientNames(): Promise<ClientName[]> {
    return await db.select().from(clientNames).orderBy(clientNames.name);
  }

  async createClientName(item: { name: string; address?: string; gstNo?: string; branches?: ClientBranch[]; stateName?: string; stateCode?: string; clientCode?: string; agreementValidTill?: string | null }): Promise<ClientName> {
    const [newItem] = await db.transaction(async (tx) => {

      await tx.insert(clientNames).values(item);

      const __iid = await getInsertId(tx);

      return await tx.select().from(clientNames).where(eq(clientNames.id, __iid));

    });
    return newItem;
  }

  async updateClientName(id: number, item: { name?: string; address?: string; gstNo?: string; branches?: ClientBranch[]; stateName?: string; stateCode?: string; clientCode?: string; agreementValidTill?: string | null; attendanceLat?: number | null; attendanceLng?: number | null; attendanceRadius?: number | null }): Promise<ClientName> {
    await db.update(clientNames).set(item as any).where(eq(clientNames.id, id));
    const [updated] = await db.select().from(clientNames).where(eq(clientNames.id, id));
    if (!updated) throw new Error("Client not found");
    return updated;
  }

  async deleteClientName(id: number): Promise<void> {
    await db.delete(clientNames).where(eq(clientNames.id, id));
  }

  async seedClientNames(names: string[]): Promise<void> {
    for (const name of names) {
      try { await db.insert(clientNames).values({ name }); } catch(e: any) { if (e?.code !== 'ER_DUP_ENTRY') throw e; }
    }
  }

  async getAdminPin(): Promise<string> {
    const settings = await db.select().from(adminSettings);
    if (settings.length === 0) {
      const hashed = await bcrypt.hash("1234", 10);
      await db.insert(adminSettings).values({ adminPin: hashed });
      return hashed;
    }
    const stored = settings[0].adminPin;
    if (stored && !stored.startsWith("$2")) {
      const hashed = await bcrypt.hash(stored, 10);
      await db.update(adminSettings).set({ adminPin: hashed }).where(eq(adminSettings.id, settings[0].id));
      return hashed;
    }
    return stored;
  }

  async setAdminPin(pin: string): Promise<void> {
    const hashed = await bcrypt.hash(pin, 10);
    const settings = await db.select().from(adminSettings);
    if (settings.length === 0) {
      await db.insert(adminSettings).values({ adminPin: hashed });
    } else {
      await db.update(adminSettings).set({ adminPin: hashed }).where(eq(adminSettings.id, settings[0].id));
    }
  }

  async verifyAdminPin(pin: string): Promise<boolean> {
    const storedPin = await this.getAdminPin();
    if (!storedPin) return false;
    if (!storedPin.startsWith("$2")) {
      if (storedPin !== pin) return false;
      await this.setAdminPin(pin);
      return true;
    }
    return bcrypt.compare(pin, storedPin);
  }

  async isAdminPinDefault(): Promise<boolean> {
    const storedPin = await this.getAdminPin();
    if (!storedPin) return true;
    if (!storedPin.startsWith("$2")) return storedPin === "1234";
    return bcrypt.compare("1234", storedPin);
  }

  async getUsers(): Promise<SafeUser[]> {
    const allUsers = await db.select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      clientName: users.clientName,
      permissions: users.permissions,
      employeeId: users.employeeId,
      isActive: users.isActive,
      createdAt: users.createdAt,
    }).from(users).orderBy(users.username);
    return allUsers as SafeUser[];
  }

  async getUserById(id: number): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user;
  }

  // Rewrites permissions saved before the per-tab split. Only rows that change are updated.
  async migrateLegacyPermissions(): Promise<number> {
    const rows = await db.select({ id: users.id, permissions: users.permissions }).from(users);
    let updated = 0;
    for (const row of rows) {
      const current = row.permissions ?? [];
      const next = expandLegacyPermissions(current);
      const same = next.length === current.length && next.every((k, i) => k === current[i]);
      if (same) continue;
      await db.update(users).set({ permissions: next }).where(eq(users.id, row.id));
      updated++;
    }
    return updated;
  }

  async createUser(data: { username: string; password: string; displayName: string; role: string; clientName: string | null; permissions?: string[]; employeeId?: number | null }): Promise<SafeUser> {
    const passwordHash = await bcrypt.hash(data.password, 10);
    const [user] = await db.transaction(async (tx) => {

      await tx.insert(users).values({
      username: data.username,
      passwordHash,
      displayName: data.displayName,
      role: data.role,
      clientName: data.clientName,
      permissions: data.permissions ?? [],
      employeeId: data.employeeId || null,
    });

      const __iid = await getInsertId(tx);

      return await tx.select().from(users).where(eq(users.id, __iid));

    });
    const { passwordHash: _, ...safeUser } = user;
    return safeUser as SafeUser;
  }

  async updateUser(id: number, data: { displayName?: string; password?: string; role?: string; clientName?: string | null; permissions?: string[]; employeeId?: number | null }): Promise<SafeUser> {
    const updates: any = {};
    if (data.displayName !== undefined) updates.displayName = data.displayName;
    if (data.role !== undefined) updates.role = data.role;
    if (data.clientName !== undefined) updates.clientName = data.clientName;
    if (data.permissions !== undefined) updates.permissions = data.permissions;
    if (data.password) updates.passwordHash = await bcrypt.hash(data.password, 10);
    if ('employeeId' in data) updates.employeeId = data.employeeId ?? null;
    await db.update(users).set(updates).where(eq(users.id, id));
    const [user] = await db.select().from(users).where(eq(users.id, id));
    if (!user) throw new Error("User not found");
    const { passwordHash: _, ...safeUser } = user;
    return safeUser as SafeUser;
  }

  async deleteUser(id: number): Promise<void> {
    await db.delete(users).where(eq(users.id, id));
  }

  async getPurchaseRequests(): Promise<PurchaseRequestWithItems[]> {
    const requests = await db.select().from(purchaseRequests).orderBy(desc(purchaseRequests.createdAt));
    return await Promise.all(requests.map(async (req) => {
      const items = await db.select().from(purchaseRequestItems).where(eq(purchaseRequestItems.requestId, req.id));
      return { ...req, items };
    }));
  }

  async getPurchaseRequest(id: number): Promise<PurchaseRequestWithItems | undefined> {
    const [req] = await db.select().from(purchaseRequests).where(eq(purchaseRequests.id, id));
    if (!req) return undefined;
    const items = await db.select().from(purchaseRequestItems).where(eq(purchaseRequestItems.requestId, id));
    return { ...req, items };
  }

  private generateClientAbbr(clientName: string): string {
    const words = clientName.trim().split(/\s+/).filter(Boolean);
    if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
    return words.map(w => w[0]).join('').toUpperCase();
  }

  private async getNextPrCode(clientName: string, year: string): Promise<string> {
    const abbr = this.generateClientAbbr(clientName);
    const prefix = `DJ-${abbr}-${year}-`;
    const existing = await db.select({ prCode: purchaseRequests.prCode })
      .from(purchaseRequests)
      .where(sql`${purchaseRequests.prCode} LIKE ${prefix + '%'}`);
    let maxNum = 0;
    for (const row of existing) {
      if (row.prCode) {
        const parts = row.prCode.split('-');
        const num = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(num) && num > maxNum) maxNum = num;
      }
    }
    return `${prefix}${maxNum + 1}`;
  }

  async createPurchaseRequest(data: { clientName: string; date: string; createdBy?: string; items: { itemName: string; uom: string; requestQty: number }[] }): Promise<PurchaseRequestWithItems> {
    const year = data.date.slice(2, 4); // YY from YYYY-MM-DD
    const prCode = await this.getNextPrCode(data.clientName, year);
    return await db.transaction(async (tx) => {
      await tx.insert(purchaseRequests).values({
        clientName: data.clientName,
        date: data.date,
        createdBy: data.createdBy || null,
        prCode,
      });
      const __iid = await getInsertId(tx);
      const [req] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, __iid));
      if (data.items.length > 0) {
        await tx.insert(purchaseRequestItems).values(
          data.items.map(item => ({
            requestId: req.id,
            itemName: item.itemName,
            uom: item.uom,
            requestQty: item.requestQty.toString(),
          }))
        );
      }
      const items = await tx.select().from(purchaseRequestItems).where(eq(purchaseRequestItems.requestId, req.id));
      return { ...req, items };
    });
  }

  async updatePurchaseRequest(id: number, data: { clientName?: string; date?: string; status?: string; approvedBy?: string; items?: { id?: number; itemName: string; uom: string; requestQty: number; approveQty?: number | null; approved: boolean }[] }): Promise<PurchaseRequestWithItems> {
    return await db.transaction(async (tx) => {
      await tx.update(purchaseRequests).set({
        ...(data.clientName ? { clientName: data.clientName } : {}),
        ...(data.date ? { date: data.date } : {}),
        ...(data.status ? { status: data.status } : {}),
        ...(data.approvedBy !== undefined ? { approvedBy: data.approvedBy } : {}),
      }).where(eq(purchaseRequests.id, id));
      const [req] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, id));
      if (!req) throw new Error("Purchase request not found");
      if (data.items) {
        await tx.delete(purchaseRequestItems).where(eq(purchaseRequestItems.requestId, id));
        if (data.items.length > 0) {
          await tx.insert(purchaseRequestItems).values(
            data.items.map(item => ({
              requestId: id,
              itemName: item.itemName,
              uom: item.uom,
              requestQty: item.requestQty.toString(),
              approveQty: item.approveQty != null ? item.approveQty.toString() : null,
              approved: item.approved,
            }))
          );
        }
      }
      const items = await tx.select().from(purchaseRequestItems).where(eq(purchaseRequestItems.requestId, id));
      return { ...req, items };
    });
  }

  async deletePurchaseRequest(id: number): Promise<void> {
    await db.delete(purchaseRequests).where(eq(purchaseRequests.id, id));
  }

  async getSavedItemNames(source?: string): Promise<SavedItemName[]> {
    if (source) {
      return await db.select().from(savedItemNames).where(eq(savedItemNames.source, source)).orderBy(savedItemNames.name);
    }
    return await db.select().from(savedItemNames).orderBy(savedItemNames.name);
  }

  async saveItemNames(names: string[], source: string, categoryId?: number): Promise<void> {
    for (const name of names) {
      const trimmed = name.trim();
      if (!trimmed) continue;
      try {
        await db.insert(savedItemNames).values({
          name: trimmed,
          source,
          categoryId: categoryId || null,
        });
      } catch {
      }
    }
  }

  async seedAdminUser(): Promise<void> {
    const isDev = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";

    if (!isDev) {
      const bootstrapPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
      if (!bootstrapPassword) {
        console.warn(
          "[security] seedAdminUser: default admin credentials are disabled outside development/test. " +
          "Set ADMIN_BOOTSTRAP_PASSWORD to provision the initial admin account on first startup."
        );
        return;
      }
      const existing = await db.select().from(users).where(eq(users.username, "admin"));
      if (existing.length === 0) {
        const passwordHash = await bcrypt.hash(bootstrapPassword, 10);
        await db.insert(users).values({
          username: "admin",
          passwordHash,
          displayName: "Administrator",
          role: "admin",
          clientName: null,
          permissions: [...ALL_PERMISSIONS],
        });
        console.info("[security] seedAdminUser: initial admin account created from ADMIN_BOOTSTRAP_PASSWORD.");
      }
      return;
    }

    const existing = await db.select().from(users).where(eq(users.username, "admin"));
    if (existing.length === 0) {
      const passwordHash = await bcrypt.hash("admin123", 10);
      await db.insert(users).values({
        username: "admin",
        passwordHash,
        displayName: "Administrator",
        role: "admin",
        clientName: null,
        permissions: [...ALL_PERMISSIONS],
      });
    }
  }

  async getVendors(): Promise<Vendor[]> {
    return await db.select().from(vendors).orderBy(vendors.name);
  }

  async createVendor(data: { name: string; phone?: string; address?: string; gstNo?: string; linkedClients?: string[]; payment?: VendorPayment }): Promise<Vendor> {
    const [vendor] = await db.transaction(async (tx) => {
      const insertData = {
        name: data.name,
        phone: data.phone ?? "",
        address: data.address ?? "",
        gstNo: data.gstNo ?? "",
        linkedClients: data.linkedClients && data.linkedClients.length > 0 ? JSON.stringify(data.linkedClients) : null,
      };
      await tx.insert(vendors).values(insertData);
      const __iid = await getInsertId(tx);
      if (data.payment !== undefined) {
        await tx.insert(vendorPaymentDetails).values({ vendorId: __iid, ...data.payment });
      }
      return await tx.select().from(vendors).where(eq(vendors.id, __iid));
    });
    return vendor;
  }

  async getVendorPayment(id: number): Promise<VendorPayment | undefined> {
    const [vendor] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, id));
    if (!vendor) return undefined;
    const [payment] = await db.select().from(vendorPaymentDetails).where(eq(vendorPaymentDetails.vendorId, id));
    if (!payment) return { ...emptyVendorPayment };
    const { vendorId, ...details } = payment;
    return details;
  }

  async updateVendor(id: number, data: { name: string; phone?: string; address?: string; gstNo?: string; linkedClients?: string[]; payment?: VendorPayment }): Promise<Vendor> {
    const updateData: Record<string, any> = { name: data.name };
    if (data.phone !== undefined) updateData.phone = data.phone;
    if (data.address !== undefined) updateData.address = data.address;
    if (data.gstNo !== undefined) updateData.gstNo = data.gstNo;
    updateData.linkedClients = data.linkedClients && data.linkedClients.length > 0 ? JSON.stringify(data.linkedClients) : null;
    return await db.transaction(async (tx) => {
      await tx.update(vendors).set(updateData).where(eq(vendors.id, id));
      const [vendor] = await tx.select().from(vendors).where(eq(vendors.id, id));
      if (!vendor) throw new Error("Vendor not found");
      if (data.payment !== undefined) {
        await tx.insert(vendorPaymentDetails).values({ vendorId: id, ...data.payment })
          .onDuplicateKeyUpdate({ set: data.payment });
      }
      return vendor;
    });
  }

  async deleteVendor(id: number): Promise<void> {
    await db.delete(vendors).where(eq(vendors.id, id));
  }

  async getPurchaseInvoices(): Promise<PurchaseInvoiceWithItems[]> {
    const invoices = await db.select().from(purchaseInvoices).orderBy(desc(purchaseInvoices.createdAt));
    return await Promise.all(invoices.map(async (inv) => {
      const items = await db.select().from(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, inv.id));
      const payments = await db.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, inv.id)).orderBy(purchaseInvoicePayments.paymentDate);
      return { ...inv, items, payments };
    }));
  }

  async getPurchaseInvoice(id: number): Promise<PurchaseInvoiceWithItems | undefined> {
    const [inv] = await db.select().from(purchaseInvoices).where(eq(purchaseInvoices.id, id));
    if (!inv) return undefined;
    const items = await db.select().from(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, id));
    const payments = await db.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, id)).orderBy(purchaseInvoicePayments.paymentDate);
    return { ...inv, items, payments };
  }

  async getTaxInvoices(): Promise<TaxInvoiceWithItems[]> {
    const invoices = await db.select().from(taxInvoices).orderBy(desc(taxInvoices.createdAt));
    return await Promise.all(invoices.map(async (inv) => {
      const items = await db.select().from(taxInvoiceItems).where(eq(taxInvoiceItems.invoiceId, inv.id));
      return { ...inv, items };
    }));
  }

  async createTaxInvoice(data: InsertTaxInvoice & { items: InsertTaxInvoiceItem[] }): Promise<TaxInvoiceWithItems> {
    const { items, ...inv } = data;
    return await db.transaction(async (tx) => {
      await tx.insert(taxInvoices).values(inv);
      const [idRow] = await tx.execute(sql`SELECT LAST_INSERT_ID() AS id`) as any;
      const newId = Number((Array.isArray(idRow) ? idRow[0] : idRow)?.id);
      if (items.length > 0) {
        await tx.insert(taxInvoiceItems).values(items.map(it => ({ ...it, invoiceId: newId })));
      }
      const [created] = await tx.select().from(taxInvoices).where(eq(taxInvoices.id, newId));
      const createdItems = await tx.select().from(taxInvoiceItems).where(eq(taxInvoiceItems.invoiceId, newId));
      return { ...created, items: createdItems };
    });
  }

  async updateTaxInvoice(id: number, data: Partial<InsertTaxInvoice> & { items?: InsertTaxInvoiceItem[] }): Promise<TaxInvoiceWithItems> {
    const { items, ...inv } = data;
    return await db.transaction(async (tx) => {
      if (Object.keys(inv).length > 0) {
        await tx.update(taxInvoices).set(inv).where(eq(taxInvoices.id, id));
      }
      if (items) {
        await tx.delete(taxInvoiceItems).where(eq(taxInvoiceItems.invoiceId, id));
        if (items.length > 0) {
          await tx.insert(taxInvoiceItems).values(items.map(it => ({ ...it, invoiceId: id })));
        }
      }
      const [updated] = await tx.select().from(taxInvoices).where(eq(taxInvoices.id, id));
      if (!updated) throw new Error("Tax invoice not found");
      const updatedItems = await tx.select().from(taxInvoiceItems).where(eq(taxInvoiceItems.invoiceId, id));
      return { ...updated, items: updatedItems };
    });
  }

  async deleteTaxInvoice(id: number): Promise<void> {
    await db.delete(taxInvoices).where(eq(taxInvoices.id, id));
  }

  async renumberDjInvoiceNos(): Promise<{ updated: number }> {
    const [rows] = await db.execute(sql`SELECT id FROM purchase_invoices ORDER BY id ASC`) as any;
    const allRows = Array.isArray(rows) ? rows : [];
    let updated = 0;
    for (let i = 0; i < allRows.length; i++) {
      const newNo = 'DJ' + String(i + 1).padStart(3, '0');
      await db.execute(sql`UPDATE purchase_invoices SET dj_invoice_no = ${newNo} WHERE id = ${allRows[i].id}`);
      updated++;
    }
    return { updated };
  }

  async getNextDjInvoiceNo(): Promise<string> {
    // Use MAX of numeric part so we never produce a duplicate regardless of ordering
    const [row] = await db.execute(sql`SELECT MAX(CAST(REGEXP_REPLACE(dj_invoice_no, '[^0-9]', '') AS UNSIGNED)) AS maxNum FROM purchase_invoices WHERE dj_invoice_no IS NOT NULL`) as any;
    const rows = Array.isArray(row) ? row : [];
    const maxNum = Number(rows[0]?.maxNum) || 0;
    return 'DJ' + String(maxNum + 1).padStart(3, '0');
  }

  async createPurchaseInvoice(data: { purchaseRequestId?: number | null; allPrIds?: number[]; clientName: string; vendorName: string; vendorInvoiceNo: string; date: string; paymentGiven?: boolean; djInvoiceNo?: string; createdBy?: string; items: { itemName: string; uom: string; qty: number; unitPrice: number; totalPrice: number; gstRate: number; gstAmount: number; netAmount: number }[] }): Promise<PurchaseInvoiceWithItems> {
    // Block duplicate DJ invoice numbers
    if (data.djInvoiceNo) {
      const [dupRows] = await db.execute(sql`SELECT id FROM purchase_invoices WHERE dj_invoice_no = ${data.djInvoiceNo} LIMIT 1`) as any;
      if (Array.isArray(dupRows) && dupRows.length > 0) {
        throw new Error(`DJ Invoice No "${data.djInvoiceNo}" already exists. Use a different number.`);
      }
    }
    const result = await db.transaction(async (tx) => {
      const totalAmount = data.items.reduce((sum, i) => sum + i.totalPrice, 0);
      const totalGst = data.items.reduce((sum, i) => sum + i.gstAmount, 0);
      const grandTotal = data.items.reduce((sum, i) => sum + i.netAmount, 0);
      await tx.insert(purchaseInvoices).values({
        purchaseRequestId: data.purchaseRequestId || null,
        djInvoiceNo: data.djInvoiceNo || null,
        clientName: data.clientName,
        vendorName: data.vendorName,
        vendorInvoiceNo: data.vendorInvoiceNo || "",
        date: data.date,
        paymentGiven: data.paymentGiven || false,
        createdBy: data.createdBy || null,
        totalAmount: totalAmount.toString(),
        totalGst: totalGst.toString(),
        grandTotal: grandTotal.toString(),
      });
      const __iid = await getInsertId(tx);
      const [inv] = await tx.select().from(purchaseInvoices).where(eq(purchaseInvoices.id, __iid));
      if (data.items.length > 0) {
        await tx.insert(purchaseInvoiceItems).values(
          data.items.map(item => ({
            invoiceId: inv.id,
            itemName: item.itemName,
            uom: item.uom,
            qty: item.qty.toString(),
            unitPrice: item.unitPrice.toString(),
            totalPrice: item.totalPrice.toString(),
            gstRate: item.gstRate.toString(),
            gstAmount: item.gstAmount.toString(),
            netAmount: item.netAmount.toString(),
            mfgDate: (item as any).mfgDate || null,
            expiryDate: (item as any).expiryDate || null,
          }))
        );
      }
      const items = await tx.select().from(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, inv.id));
      return { ...inv, items, payments: [] };
    });
    // Mark all linked PRs as invoiced
    const prIds = data.allPrIds?.length ? data.allPrIds : (data.purchaseRequestId ? [data.purchaseRequestId] : []);
    if (prIds.length > 0) {
      await db.update(purchaseRequests).set({ invoiced: 1 }).where(sql`${purchaseRequests.id} IN (${sql.join(prIds.map(id => sql`${id}`), sql`, `)})`);
    }
    // Auto-adjust vendor advance (excess payments on older bills) against this new bill
    try {
      await this.applyVendorAdvanceToInvoice(result.id);
    } catch (e) {
      console.error("Vendor advance auto-adjust failed:", e);
    }
    // Also pull any unallocated Payment Out advance of this vendor onto the new bill
    try {
      await this.applyPaymentOutAdvancesToInvoice(result.id);
    } catch (e) {
      console.error("Payment Out advance auto-adjust failed:", e);
    }
    const payments = await db.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, result.id)).orderBy(purchaseInvoicePayments.paymentDate);
    return { ...result, payments };
  }

  // If this vendor overpaid earlier bills, move that extra money onto the new bill
  // (adds a positive "adjusted from advance" payment on the new bill and a matching
  // negative "advance transferred" entry on the old bill so totals stay correct everywhere).
  async applyVendorAdvanceToInvoice(invoiceId: number): Promise<void> {
    // All money math is done in paise (integer) to avoid floating-point drift.
    const toPaise = (v: unknown) => Math.round((Number(v) || 0) * 100);
    const fromPaise = (p: number) => (p / 100).toFixed(2);

    await db.transaction(async (tx) => {
      // Lock the new invoice row so concurrent adjustments for this vendor serialize
      const [newRows] = await tx.execute(sql`SELECT * FROM purchase_invoices WHERE id = ${invoiceId} FOR UPDATE`) as any;
      const newInv = (Array.isArray(newRows) ? newRows[0] : newRows) as any;
      if (!newInv) return;
      const billTotal = toPaise(newInv.grand_total);
      if (billTotal <= 0) return;

      const existingPayments = await tx.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, invoiceId));
      const alreadyPaid = existingPayments.reduce((s, p) => s + toPaise(p.amount), 0);
      let need = billTotal - alreadyPaid;
      if (need <= 0) return;

      // Only bills strictly earlier than this one (by date, then id), oldest first,
      // locked so two simultaneous new bills can't consume the same advance twice.
      const [oldRows] = await tx.execute(sql`
        SELECT * FROM purchase_invoices
        WHERE vendor_name = ${newInv.vendor_name}
          AND (date < ${newInv.date} OR (date = ${newInv.date} AND id < ${invoiceId}))
        ORDER BY date ASC, id ASC
        FOR UPDATE`) as any;
      const vendorInvoices: any[] = Array.isArray(oldRows) ? oldRows : [];
      if (vendorInvoices.length === 0) return;

      const today = new Date().toISOString().slice(0, 10);
      const newRef = newInv.dj_invoice_no || newInv.vendor_invoice_no || `#${newInv.id}`;

      for (const oldInv of vendorInvoices) {
        if (need <= 0) break;
        const oldPayments = await tx.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, oldInv.id));
        const oldPaid = oldPayments.reduce((s, p) => s + toPaise(p.amount), 0);
        const excess = oldPaid - toPaise(oldInv.grand_total);
        if (excess <= 0) continue;
        const transfer = Math.min(excess, need);
        const oldRef = oldInv.dj_invoice_no || oldInv.vendor_invoice_no || `#${oldInv.id}`;
        await tx.insert(purchaseInvoicePayments).values({
          invoiceId: oldInv.id,
          paymentDate: today,
          amount: fromPaise(-transfer),
          notes: `Advance transferred to bill ${newRef}`,
        });
        await tx.insert(purchaseInvoicePayments).values({
          invoiceId: invoiceId,
          paymentDate: today,
          amount: fromPaise(transfer),
          notes: `Auto adjusted from advance of bill ${oldRef}`,
        });
        need -= transfer;
      }
    });
  }

  async updatePurchaseInvoice(id: number, data: { purchaseRequestId?: number | null; clientName?: string; vendorName?: string; vendorInvoiceNo?: string; date?: string; paymentGiven?: boolean; djInvoiceNo?: string; items?: { id?: number; itemName: string; uom: string; qty: number; unitPrice: number; totalPrice: number; gstRate: number; gstAmount: number; netAmount: number }[] }): Promise<PurchaseInvoiceWithItems> {
    // Block duplicate DJ invoice numbers (allow same invoice to keep its own number)
    if (data.djInvoiceNo) {
      const [dupRows] = await db.execute(sql`SELECT id FROM purchase_invoices WHERE dj_invoice_no = ${data.djInvoiceNo} AND id != ${id} LIMIT 1`) as any;
      if (Array.isArray(dupRows) && dupRows.length > 0) {
        throw new Error(`DJ Invoice No "${data.djInvoiceNo}" already exists. Use a different number.`);
      }
    }
    return await db.transaction(async (tx) => {
      const updateFields: any = {};
      if (data.clientName) updateFields.clientName = data.clientName;
      if (data.vendorName) updateFields.vendorName = data.vendorName;
      if (data.vendorInvoiceNo !== undefined) updateFields.vendorInvoiceNo = data.vendorInvoiceNo;
      if (data.date) updateFields.date = data.date;
      if (data.purchaseRequestId !== undefined) updateFields.purchaseRequestId = data.purchaseRequestId;
      if (data.paymentGiven !== undefined) updateFields.paymentGiven = data.paymentGiven;
      if (data.djInvoiceNo !== undefined) updateFields.djInvoiceNo = data.djInvoiceNo;
      if (data.items) {
        const totalAmount = data.items.reduce((sum, i) => sum + i.totalPrice, 0);
        const totalGst = data.items.reduce((sum, i) => sum + i.gstAmount, 0);
        const grandTotal = data.items.reduce((sum, i) => sum + i.netAmount, 0);
        updateFields.totalAmount = totalAmount.toString();
        updateFields.totalGst = totalGst.toString();
        updateFields.grandTotal = grandTotal.toString();
      }
      await tx.update(purchaseInvoices).set(updateFields).where(eq(purchaseInvoices.id, id));
      const [inv] = await tx.select().from(purchaseInvoices).where(eq(purchaseInvoices.id, id));
      if (!inv) throw new Error("Purchase invoice not found");
      if (data.items) {
        await tx.delete(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, id));
        if (data.items.length > 0) {
          await tx.insert(purchaseInvoiceItems).values(
            data.items.map(item => ({
              invoiceId: id,
              itemName: item.itemName,
              uom: item.uom,
              qty: item.qty.toString(),
              unitPrice: item.unitPrice.toString(),
              totalPrice: item.totalPrice.toString(),
              gstRate: item.gstRate.toString(),
              gstAmount: item.gstAmount.toString(),
              netAmount: item.netAmount.toString(),
              mfgDate: (item as any).mfgDate || null,
              expiryDate: (item as any).expiryDate || null,
            }))
          );
        }
      }
      const items = await tx.select().from(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, id));
      const payments = await tx.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, id)).orderBy(purchaseInvoicePayments.paymentDate);
      return { ...inv, items, payments };
    });
  }

  async deletePurchaseInvoice(id: number): Promise<void> {
    await db.transaction(async (tx) => {
      // Give back any Payment Out money tagged to this bill, so it becomes advance again
      const [linked] = await tx.execute(sql`
        SELECT payment_out_id, SUM(amount) AS total FROM purchase_invoice_payments
        WHERE invoice_id = ${id} AND payment_out_id IS NOT NULL
        GROUP BY payment_out_id`) as any;
      for (const row of (Array.isArray(linked) ? linked : [])) {
        await tx.execute(sql`UPDATE payment_outs SET allocated_amount = GREATEST(0, allocated_amount - ${Number(row.total) || 0}) WHERE id = ${row.payment_out_id}`);
      }
      await tx.delete(purchaseInvoices).where(eq(purchaseInvoices.id, id));
    });
  }

  async getPurchaseInvoicePayments(invoiceId: number): Promise<PurchaseInvoicePayment[]> {
    return await db.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, invoiceId)).orderBy(purchaseInvoicePayments.paymentDate);
  }

  async getPurchaseInvoicePaymentById(paymentId: number): Promise<PurchaseInvoicePayment | null> {
    const [payment] = await db.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.id, paymentId));
    return payment ?? null;
  }

  async addPurchaseInvoicePayment(data: { invoiceId: number; paymentDate: string; amount: number; notes?: string }): Promise<PurchaseInvoicePayment> {
    await db.insert(purchaseInvoicePayments).values({
      invoiceId: data.invoiceId,
      paymentDate: data.paymentDate,
      amount: data.amount.toString(),
      notes: data.notes || null,
    });
    const id = await getInsertId(db);
    const [payment] = await db.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.id, id));
    // If this payment overpaid the bill, auto-move the extra onto the vendor's later unpaid bills
    try {
      await this.applyExcessToLaterInvoices(data.invoiceId);
    } catch (e) {
      console.error("Vendor advance forward auto-adjust failed:", e);
    }
    return payment;
  }

  // If this bill is now overpaid, move the extra money forward onto the vendor's
  // later bills (oldest first) using the same paired transfer entries.
  async applyExcessToLaterInvoices(invoiceId: number): Promise<void> {
    const toPaise = (v: unknown) => Math.round((Number(v) || 0) * 100);
    const fromPaise = (p: number) => (p / 100).toFixed(2);

    await db.transaction(async (tx) => {
      const [srcRows] = await tx.execute(sql`SELECT * FROM purchase_invoices WHERE id = ${invoiceId} FOR UPDATE`) as any;
      const srcInv = (Array.isArray(srcRows) ? srcRows[0] : srcRows) as any;
      if (!srcInv) return;

      const srcPayments = await tx.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, invoiceId));
      const srcPaid = srcPayments.reduce((s, p) => s + toPaise(p.amount), 0);
      let excess = srcPaid - toPaise(srcInv.grand_total);
      if (excess <= 0) return;

      // Later bills of the same vendor (by date, then id), oldest first, locked
      const [laterRows] = await tx.execute(sql`
        SELECT * FROM purchase_invoices
        WHERE vendor_name = ${srcInv.vendor_name}
          AND (date > ${srcInv.date} OR (date = ${srcInv.date} AND id > ${invoiceId}))
        ORDER BY date ASC, id ASC
        FOR UPDATE`) as any;
      const laterInvoices: any[] = Array.isArray(laterRows) ? laterRows : [];
      if (laterInvoices.length === 0) return;

      const today = new Date().toISOString().slice(0, 10);
      const srcRef = srcInv.dj_invoice_no || srcInv.vendor_invoice_no || `#${srcInv.id}`;

      for (const nextInv of laterInvoices) {
        if (excess <= 0) break;
        const nextPayments = await tx.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.invoiceId, nextInv.id));
        const nextPaid = nextPayments.reduce((s, p) => s + toPaise(p.amount), 0);
        const need = toPaise(nextInv.grand_total) - nextPaid;
        if (need <= 0) continue;
        const transfer = Math.min(excess, need);
        const nextRef = nextInv.dj_invoice_no || nextInv.vendor_invoice_no || `#${nextInv.id}`;
        await tx.insert(purchaseInvoicePayments).values({
          invoiceId: invoiceId,
          paymentDate: today,
          amount: fromPaise(-transfer),
          notes: `Advance transferred to bill ${nextRef}`,
        });
        await tx.insert(purchaseInvoicePayments).values({
          invoiceId: nextInv.id,
          paymentDate: today,
          amount: fromPaise(transfer),
          notes: `Auto adjusted from advance of bill ${srcRef}`,
        });
        excess -= transfer;
      }
    });
  }

  // ── Payment Out: vendor-level payments allocated across bills ──────────────
  async getVendorUnpaidInvoices(vendorName: string, onlyCreatedBy?: string[], clientName?: string): Promise<any[]> {
    const creatorFilter = onlyCreatedBy && onlyCreatedBy.length > 0
      ? sql` AND pi.created_by IN (${sql.join(onlyCreatedBy.map(n => sql`${n}`), sql`, `)})`
      : sql``;
    const clientFilter = clientName ? sql` AND pi.client_name = ${clientName}` : sql``;
    const [rows] = await db.execute(sql`
      SELECT pi.id, pi.dj_invoice_no AS djInvoiceNo, pi.vendor_invoice_no AS vendorInvoiceNo,
             pi.date, pi.grand_total AS grandTotal, pi.client_name AS clientName,
             COALESCE((SELECT SUM(p.amount) FROM purchase_invoice_payments p WHERE p.invoice_id = pi.id), 0) AS paid
      FROM purchase_invoices pi
      WHERE pi.vendor_name = ${vendorName}${creatorFilter}${clientFilter}
      HAVING CAST(grandTotal AS DECIMAL(14,2)) - CAST(paid AS DECIMAL(14,2)) > 0.009
      ORDER BY pi.date ASC, pi.id ASC`) as any;
    return (Array.isArray(rows) ? rows : []).map((r: any) => ({
      id: r.id,
      djInvoiceNo: r.djInvoiceNo,
      vendorInvoiceNo: r.vendorInvoiceNo,
      clientName: r.clientName || '',
      date: r.date,
      grandTotal: Number(r.grandTotal) || 0,
      paid: Number(r.paid) || 0,
      balance: Math.round(((Number(r.grandTotal) || 0) - (Number(r.paid) || 0)) * 100) / 100,
    }));
  }

  async getPaymentOuts(vendorName?: string): Promise<any[]> {
    const [rows] = vendorName
      ? await db.execute(sql`SELECT * FROM payment_outs WHERE vendor_name = ${vendorName} ORDER BY payment_date DESC, id DESC`) as any
      : await db.execute(sql`SELECT * FROM payment_outs ORDER BY payment_date DESC, id DESC`) as any;
    return (Array.isArray(rows) ? rows : []).map((r: any) => ({
      id: r.id,
      vendorName: r.vendor_name,
      clientName: r.client_name || '',
      paymentDate: typeof r.payment_date === 'string' ? r.payment_date : String(r.payment_date).slice(0, 10),
      amount: Number(r.amount) || 0,
      utrNo: r.utr_no || '',
      allocatedAmount: Number(r.allocated_amount) || 0,
      advance: Math.round(((Number(r.amount) || 0) - (Number(r.allocated_amount) || 0)) * 100) / 100,
      createdBy: r.created_by || '',
      createdAt: r.created_at,
    }));
  }

  async createPaymentOut(data: {
    vendorName: string; clientName?: string; paymentDate: string; amount: number; utrNo?: string; createdBy?: string;
    allocations: { invoiceId: number; amount: number }[];
    allowedCreators?: string[]; // non-admin: may only tag their own invoices
  }): Promise<{ id: number; allocated: number; advance: number }> {
    const toPaise = (v: unknown) => Math.round((Number(v) || 0) * 100);
    const fromPaise = (p: number) => (p / 100).toFixed(2);
    const totalPaise = toPaise(data.amount);
    if (totalPaise <= 0) throw new Error("Payment amount must be greater than 0");
    // Merge duplicate invoice ids and lock in ascending id order (avoids deadlocks)
    const merged = new Map<number, number>();
    for (const a of data.allocations) {
      merged.set(a.invoiceId, (merged.get(a.invoiceId) || 0) + toPaise(a.amount));
    }
    const allocations = Array.from(merged.entries())
      .map(([invoiceId, paise]) => ({ invoiceId, paise }))
      .filter(a => a.paise > 0)
      .sort((a, b) => a.invoiceId - b.invoiceId);
    const allocSum = allocations.reduce((s, a) => s + a.paise, 0);
    if (allocSum > totalPaise) throw new Error("Tagged amounts cannot be more than the payment amount");

    return await db.transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO payment_outs (vendor_name, client_name, payment_date, amount, utr_no, allocated_amount, created_by)
        VALUES (${data.vendorName}, ${data.clientName || ''}, ${data.paymentDate}, ${fromPaise(totalPaise)}, ${data.utrNo || ''}, 0, ${data.createdBy || ''})`);
      const [idRows] = await tx.execute(sql`SELECT LAST_INSERT_ID() AS id`) as any;
      const poId = Number((Array.isArray(idRows) ? idRows[0] : idRows).id);
      const utrTag = data.utrNo ? ` (UTR ${data.utrNo})` : '';

      let allocated = 0;
      for (const alloc of allocations) {
        const amt = alloc.paise;
        const [invRows] = await tx.execute(sql`SELECT * FROM purchase_invoices WHERE id = ${alloc.invoiceId} FOR UPDATE`) as any;
        const inv = (Array.isArray(invRows) ? invRows[0] : invRows) as any;
        if (!inv) throw new Error(`Bill #${alloc.invoiceId} not found`);
        if (inv.vendor_name !== data.vendorName) throw new Error(`Bill #${alloc.invoiceId} belongs to a different vendor`);
        if (data.allowedCreators && data.allowedCreators.length > 0 && !data.allowedCreators.includes(inv.created_by)) {
          throw new Error(`You can only tag bills you created (bill #${alloc.invoiceId} was created by someone else)`);
        }
        const [paidRows] = await tx.execute(sql`SELECT COALESCE(SUM(amount),0) AS paid FROM purchase_invoice_payments WHERE invoice_id = ${alloc.invoiceId}`) as any;
        const paid = toPaise((Array.isArray(paidRows) ? paidRows[0] : paidRows).paid);
        const balance = toPaise(inv.grand_total) - paid;
        if (amt > balance) {
          const ref = inv.dj_invoice_no || inv.vendor_invoice_no || `#${inv.id}`;
          throw new Error(`Tagged amount for bill ${ref} is more than its balance of ₹${fromPaise(balance)}`);
        }
        await tx.execute(sql`
          INSERT INTO purchase_invoice_payments (invoice_id, payment_date, amount, notes, payment_out_id)
          VALUES (${alloc.invoiceId}, ${data.paymentDate}, ${fromPaise(amt)}, ${`Payment Out${utrTag}`}, ${poId})`);
        allocated += amt;
      }
      if (allocated > 0) {
        await tx.execute(sql`UPDATE payment_outs SET allocated_amount = ${fromPaise(allocated)} WHERE id = ${poId}`);
      }
      return { id: poId, allocated: Number(fromPaise(allocated)), advance: Number(fromPaise(totalPaise - allocated)) };
    });
  }

  // When a new bill is created, automatically pull any unallocated Payment Out
  // advance of the same vendor onto the new bill (oldest payment out first).
  async applyPaymentOutAdvancesToInvoice(invoiceId: number): Promise<void> {
    const toPaise = (v: unknown) => Math.round((Number(v) || 0) * 100);
    const fromPaise = (p: number) => (p / 100).toFixed(2);

    await db.transaction(async (tx) => {
      const [invRows] = await tx.execute(sql`SELECT * FROM purchase_invoices WHERE id = ${invoiceId} FOR UPDATE`) as any;
      const inv = (Array.isArray(invRows) ? invRows[0] : invRows) as any;
      if (!inv) return;
      const [paidRows] = await tx.execute(sql`SELECT COALESCE(SUM(amount),0) AS paid FROM purchase_invoice_payments WHERE invoice_id = ${invoiceId}`) as any;
      let need = toPaise(inv.grand_total) - toPaise((Array.isArray(paidRows) ? paidRows[0] : paidRows).paid);
      if (need <= 0) return;

      const [poRows] = await tx.execute(sql`
        SELECT * FROM payment_outs
        WHERE vendor_name = ${inv.vendor_name} AND amount > allocated_amount
        ORDER BY payment_date ASC, id ASC
        FOR UPDATE`) as any;
      const pos: any[] = Array.isArray(poRows) ? poRows : [];
      const today = new Date().toISOString().slice(0, 10);

      for (const po of pos) {
        if (need <= 0) break;
        const avail = toPaise(po.amount) - toPaise(po.allocated_amount);
        if (avail <= 0) continue;
        const use = Math.min(avail, need);
        const utrTag = po.utr_no ? ` (UTR ${po.utr_no})` : '';
        await tx.execute(sql`
          INSERT INTO purchase_invoice_payments (invoice_id, payment_date, amount, notes, payment_out_id)
          VALUES (${invoiceId}, ${today}, ${fromPaise(use)}, ${`Auto adjusted from Payment Out advance${utrTag}`}, ${po.id})`);
        await tx.execute(sql`UPDATE payment_outs SET allocated_amount = allocated_amount + ${fromPaise(use)} WHERE id = ${po.id}`);
        need -= use;
      }
    });
  }

  async deletePaymentOut(id: number): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM purchase_invoice_payments WHERE payment_out_id = ${id}`);
      await tx.execute(sql`DELETE FROM payment_outs WHERE id = ${id}`);
    });
  }

  async updatePurchaseInvoicePayment(id: number, data: { paymentDate: string; amount: number; notes?: string }): Promise<PurchaseInvoicePayment> {
    await db.update(purchaseInvoicePayments).set({
      paymentDate: data.paymentDate,
      amount: String(data.amount),
      notes: data.notes ?? null,
    }).where(eq(purchaseInvoicePayments.id, id));
    const [payment] = await db.select().from(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.id, id));
    return payment;
  }

  async deletePurchaseInvoicePayment(id: number): Promise<void> {
    await db.delete(purchaseInvoicePayments).where(eq(purchaseInvoicePayments.id, id));
  }

  async getLastVegetablePrices(): Promise<{ description: string; rate: number }[]> {
    const result = await db.execute(sql`
      SELECT e.description, e.rate
      FROM expense_items e
      INNER JOIN (
        SELECT description, MAX(id) AS max_id
        FROM expense_items
        WHERE category = 'vegetable' AND description IS NOT NULL AND description != ''
        GROUP BY description
      ) latest ON e.id = latest.max_id
      ORDER BY e.description
    `);
    const rows = Array.isArray((result as any)[0]) ? (result as any)[0] : ((result as any).rows || []);
    return rows.map((row: any) => ({
      description: row.description,
      rate: Number(row.rate) || 0,
    }));
  }

  async getLastPurchasePrices(): Promise<{ itemName: string; unitPrice: number; gstRate: number; uom: string }[]> {
    const result = await db.execute(sql`
      SELECT t.item_name, t.unit_price, t.gst_rate, t.uom
      FROM purchase_invoice_items t
      INNER JOIN (
        SELECT item_name, MAX(id) AS max_id
        FROM purchase_invoice_items
        GROUP BY item_name
      ) latest ON t.id = latest.max_id
      ORDER BY t.item_name
    `);
    return (((result as any).rows || []) as unknown as any[]).map((row: any) => ({
      itemName: row.item_name,
      unitPrice: Number(row.unit_price) || 0,
      gstRate: Number(row.gst_rate) || 0,
      uom: String(row.uom || ''),
    }));
  }

  async getItemMasterItems(itemType?: string): Promise<ItemMaster[]> {
    if (itemType) {
      return await db.select().from(itemMaster)
        .where(sql`${itemMaster.itemType} = ${itemType} OR ${itemMaster.itemType} = 'both'`)
        .orderBy(itemMaster.itemName);
    }
    return await db.select().from(itemMaster).orderBy(itemMaster.itemName);
  }

  async createItemMasterItem(data: { itemName: string; uom?: string; rate?: string; hsnCode?: string; gstPercent?: string; itemType?: string; itemCategory?: string }): Promise<ItemMaster> {
    const normalizedName = data.itemName.trim();
    const existing = await db.select({ id: itemMaster.id }).from(itemMaster).where(eq(itemMaster.itemName, normalizedName));
    if (existing.length > 0) {
      throw new Error(`Item "${normalizedName}" already exists in Item Master.`);
    }
    const [item] = await db.transaction(async (tx) => {
      await tx.insert(itemMaster).values({
        itemName: normalizedName,
        uom: data.uom || "Kg",
        rate: data.rate || "0",
        hsnCode: data.hsnCode || "",
        gstPercent: data.gstPercent || "0",
        itemType: data.itemType || "purchase",
        itemCategory: data.itemCategory || "General",
      });
      const __iid = await getInsertId(tx);
      return await tx.select().from(itemMaster).where(eq(itemMaster.id, __iid));
    });
    return item;
  }

  async updateItemMasterItem(id: number, data: { itemName?: string; uom?: string; rate?: string; hsnCode?: string; gstPercent?: string; itemType?: string; itemCategory?: string }): Promise<ItemMaster> {
    const updateFields: any = {};
    if (data.itemName !== undefined) updateFields.itemName = data.itemName;
    if (data.uom !== undefined) updateFields.uom = data.uom;
    if (data.rate !== undefined) updateFields.rate = data.rate;
    if (data.hsnCode !== undefined) updateFields.hsnCode = data.hsnCode;
    if (data.gstPercent !== undefined) updateFields.gstPercent = data.gstPercent;
    if (data.itemType !== undefined) updateFields.itemType = data.itemType;
    if (data.itemCategory !== undefined) updateFields.itemCategory = data.itemCategory;
    await db.update(itemMaster).set(updateFields).where(eq(itemMaster.id, id));
    const [item] = await db.select().from(itemMaster).where(eq(itemMaster.id, id));
    if (!item) throw new Error("Item not found");
    return item;
  }

  async deleteItemMasterItem(id: number): Promise<void> {
    await db.delete(itemMaster).where(eq(itemMaster.id, id));
  }

  async getPriceHistory(itemSearch: string, from?: string, to?: string): Promise<{ id: number; date: string; djInvoiceNo: string | null; vendorName: string; clientName: string; itemName: string; uom: string; qty: number; unitPrice: number; gstRate: number; totalPrice: number }[]> {
    const likePattern = `%${itemSearch}%`;
    const fromVal = from || null;
    const toVal   = to   || null;
    const query = sql`
      SELECT
        pii.id,
        pi.date,
        pi.dj_invoice_no,
        pi.vendor_name,
        pi.client_name,
        pii.item_name,
        pii.uom,
        pii.qty,
        pii.unit_price,
        pii.gst_rate,
        pii.total_price
      FROM purchase_invoice_items pii
      JOIN purchase_invoices pi ON pii.invoice_id = pi.id
      WHERE pii.item_name LIKE ${likePattern}
        AND (${fromVal} IS NULL OR pi.date >= ${fromVal})
        AND (${toVal}   IS NULL OR pi.date <= ${toVal})
      ORDER BY pi.date DESC, pii.id DESC
      LIMIT 500
    `;
    const [rows] = await db.execute(query) as any;
    const purchaseRows = (Array.isArray(rows) ? rows : []).map((row: any) => ({
      id: Number(row.id),
      date: String(row.date || ''),
      djInvoiceNo: row.dj_invoice_no ? String(row.dj_invoice_no) : null,
      vendorName: String(row.vendor_name || ''),
      clientName: String(row.client_name || ''),
      itemName: String(row.item_name || ''),
      uom: String(row.uom || ''),
      qty: Number(row.qty || 0),
      unitPrice: Number(row.unit_price || 0),
      gstRate: Number(row.gst_rate || 0),
      totalPrice: Number(row.total_price || 0),
    }));

    // Also include items bought through Daily Cash Expense reports
    const cashQuery = sql`
      SELECT
        ei.id,
        dr.date,
        ei.description,
        ei.uom,
        ei.qty,
        ei.rate,
        ei.amount
      FROM expense_items ei
      JOIN daily_reports dr ON ei.report_id = dr.id
      WHERE ei.description LIKE ${likePattern}
        AND (${fromVal} IS NULL OR dr.date >= ${fromVal})
        AND (${toVal}   IS NULL OR dr.date <= ${toVal})
      ORDER BY dr.date DESC, ei.id DESC
      LIMIT 500
    `;
    const [cashRows] = await db.execute(cashQuery) as any;
    const expenseRows = (Array.isArray(cashRows) ? cashRows : []).map((row: any) => ({
      id: 100000000 + Number(row.id),
      date: String(row.date || ''),
      djInvoiceNo: null as string | null,
      vendorName: 'Daily Cash Expense',
      clientName: '',
      itemName: String(row.description || ''),
      uom: String(row.uom || ''),
      qty: Number(row.qty || 0),
      unitPrice: Number(row.rate || 0),
      gstRate: 0,
      totalPrice: Number(row.amount || 0),
    }));

    return [...purchaseRows, ...expenseRows]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id))
      .slice(0, 500);
  }

  async getItemStockReport(year: number, clientName?: string): Promise<{ itemName: string; uom: string; month: number; totalQty: number; totalAmount: number }[]> {
    const clientVal = clientName || null;
    const query = sql`
      SELECT
        pii.item_name,
        pii.uom,
        MONTH(pi.date) AS month,
        SUM(pii.qty) AS total_qty,
        SUM(pii.total_price) AS total_amount
      FROM purchase_invoice_items pii
      JOIN purchase_invoices pi ON pii.invoice_id = pi.id
      WHERE YEAR(pi.date) = ${year}
        AND (${clientVal} IS NULL OR pi.client_name = ${clientVal})
      GROUP BY pii.item_name, pii.uom, MONTH(pi.date)
      ORDER BY pii.item_name, MONTH(pi.date)
    `;
    const [rows] = await db.execute(query) as any;
    return (Array.isArray(rows) ? rows : []).map((row: any) => ({
      itemName: String(row.item_name || ''),
      uom: String(row.uom || ''),
      month: Number(row.month),
      totalQty: Number(row.total_qty || 0),
      totalAmount: Number(row.total_amount || 0),
    }));
  }

  async getItemStockClients(): Promise<string[]> {
    const [rows] = await db.execute(sql`SELECT DISTINCT client_name FROM purchase_invoices ORDER BY client_name`) as any;
    return (Array.isArray(rows) ? rows : []).map((r: any) => String(r.client_name || '')).filter(Boolean);
  }

  async getExpenseItemStockYears(): Promise<number[]> {
    const [rows] = await db.execute(sql`
      SELECT DISTINCT yr FROM (
        SELECT YEAR(dr.date) AS yr FROM expense_items ei JOIN daily_reports dr ON ei.report_id = dr.id
        UNION
        SELECT YEAR(dr.date) AS yr FROM cash_seals cs JOIN daily_reports dr ON cs.report_id = dr.id WHERE COALESCE(cs.expense_banana_qty, 0) > 0
      ) t ORDER BY yr DESC`) as any;
    return (Array.isArray(rows) ? rows : []).map((r: any) => Number(r.yr)).filter(Boolean);
  }

  async getPurchaseItemStockYears(): Promise<number[]> {
    const [rows] = await db.execute(sql`SELECT DISTINCT YEAR(date) AS yr FROM purchase_invoices ORDER BY yr DESC`) as any;
    return (Array.isArray(rows) ? rows : []).map((r: any) => Number(r.yr)).filter(Boolean);
  }

  async getExpenseItemStockReport(year: number, category?: string): Promise<{ itemName: string; uom: string; category: string; month: number; totalQty: number; totalAmount: number }[]> {
    const useCat = !!(category && category !== 'all');
    let rows: any[];
    if (useCat) {
      const [r] = await db.execute(sql`
        SELECT
          ei.description AS item_name,
          ei.uom,
          ei.category,
          MONTH(dr.date) AS month,
          SUM(COALESCE(ei.qty, 0)) AS total_qty,
          SUM(COALESCE(ei.amount, 0)) AS total_amount
        FROM expense_items ei
        JOIN daily_reports dr ON ei.report_id = dr.id
        WHERE YEAR(dr.date) = ${year}
          AND ei.category = ${category}
        GROUP BY ei.description, ei.uom, ei.category, MONTH(dr.date)
        ORDER BY ei.description, MONTH(dr.date)
      `) as any;
      rows = Array.isArray(r) ? r : [];
    } else {
      const [r] = await db.execute(sql`
        SELECT
          ei.description AS item_name,
          ei.uom,
          ei.category,
          MONTH(dr.date) AS month,
          SUM(COALESCE(ei.qty, 0)) AS total_qty,
          SUM(COALESCE(ei.amount, 0)) AS total_amount
        FROM expense_items ei
        JOIN daily_reports dr ON ei.report_id = dr.id
        WHERE YEAR(dr.date) = ${year}
        GROUP BY ei.description, ei.uom, ei.category, MONTH(dr.date)
        ORDER BY ei.description, MONTH(dr.date)
      `) as any;
      rows = Array.isArray(r) ? r : [];
    }
    const result = rows.map((row: any) => ({
      itemName: String(row.item_name || ''),
      uom: String(row.uom || ''),
      category: String(row.category || ''),
      month: Number(row.month),
      totalQty: Number(row.total_qty || 0),
      totalAmount: Number(row.total_amount || 0),
    }));

    // Banana from the Daily Cash Seal (KPF) — stored on cash_seals, not expense_items.
    // Amount uses the date-effective banana rate for each seal's date.
    if (!useCat || category === 'kpf') {
      const bananaSchedule = await this.getBananaRates();
      const rateCase = bananaRateSqlCase('dr.date', bananaSchedule);
      const [br] = await db.execute(sql`
        SELECT
          MONTH(dr.date) AS month,
          SUM(COALESCE(cs.expense_banana_qty, 0)) AS total_qty,
          SUM(COALESCE(cs.expense_banana_qty, 0) * ${sql.raw(rateCase)}) AS total_amount
        FROM cash_seals cs
        JOIN daily_reports dr ON cs.report_id = dr.id
        WHERE YEAR(dr.date) = ${year}
        GROUP BY MONTH(dr.date)
        ORDER BY MONTH(dr.date)
      `) as any;
      for (const row of (Array.isArray(br) ? br : [])) {
        if (Number(row.total_qty || 0) === 0 && Number(row.total_amount || 0) === 0) continue;
        result.push({
          itemName: 'Banana (Cash Seal KPF)',
          uom: 'Pcs',
          category: 'kpf',
          month: Number(row.month),
          totalQty: Number(row.total_qty || 0),
          totalAmount: Number(row.total_amount || 0),
        });
      }
    }
    return result;
  }

  async syncItemMasterRates(): Promise<{ updated: number; skipped: number; noMatch: number; details: Array<{ name: string; oldRate: string; newRate: string; source: string }> }> {
    // 1. All item master entries
    const items = await db.select().from(itemMaster).orderBy(itemMaster.itemName);

    // 2. Last purchase invoice price per item (MySQL-compatible MAX(id) subquery)
    const invResult = await db.execute(sql`
      SELECT t.item_name, t.unit_price
      FROM purchase_invoice_items t
      INNER JOIN (
        SELECT item_name, MAX(id) AS max_id
        FROM purchase_invoice_items
        WHERE unit_price > 0
        GROUP BY item_name
      ) latest ON t.id = latest.max_id
    `);
    const invPrices = new Map<string, number>();
    ((invResult as any).rows || []).forEach((row: any) => {
      const k = String(row.item_name || '').toLowerCase().trim();
      if (k) invPrices.set(k, Number(row.unit_price) || 0);
    });

    // 3. Last daily cash expense price per description (all categories)
    const expResult = await db.execute(sql`
      SELECT ei.description, ei.rate
      FROM expense_items ei
      INNER JOIN (
        SELECT description, MAX(id) AS max_id
        FROM expense_items
        WHERE description IS NOT NULL AND description != '' AND rate > 0
        GROUP BY description
      ) latest ON ei.id = latest.max_id
    `);
    const expPrices = new Map<string, number>();
    ((expResult as any).rows || []).forEach((row: any) => {
      const k = String(row.description || '').toLowerCase().trim();
      if (k) expPrices.set(k, Number(row.rate) || 0);
    });

    let updated = 0, skipped = 0, noMatch = 0;
    const details: Array<{ name: string; oldRate: string; newRate: string; source: string }> = [];

    for (const item of items) {
      const nameKey = item.itemName.toLowerCase().trim();
      let newRate: number | null = null;
      let source = '';

      // Step 1: Exact match — Purchase Invoice
      if (invPrices.has(nameKey) && invPrices.get(nameKey)! > 0) {
        newRate = invPrices.get(nameKey)!;
        source = 'Purchase Invoice';
      }
      // Step 2: Fuzzy match — Purchase Invoice
      if (!newRate) {
        for (const [ik, iv] of invPrices) {
          if (iv > 0 && (nameKey.includes(ik) || ik.includes(nameKey))) {
            newRate = iv; source = `Purchase Invoice (~${ik})`; break;
          }
        }
      }
      // Step 3: Exact match — Daily Cash Expense
      if (!newRate && expPrices.has(nameKey) && expPrices.get(nameKey)! > 0) {
        newRate = expPrices.get(nameKey)!;
        source = 'Cash Expense';
      }
      // Step 4: Fuzzy match — Daily Cash Expense
      if (!newRate) {
        for (const [ek, ev] of expPrices) {
          if (ev > 0 && (nameKey.includes(ek) || ek.includes(nameKey))) {
            newRate = ev; source = `Cash Expense (~${ek})`; break;
          }
        }
      }

      if (!newRate || newRate <= 0) { noMatch++; continue; }

      const oldRate = Number(item.rate || '0');
      if (Math.abs(oldRate - newRate) < 0.005) { skipped++; continue; }

      await db.update(itemMaster).set({ rate: String(newRate.toFixed(2)) }).where(eq(itemMaster.id, item.id));
      details.push({ name: item.itemName, oldRate: oldRate.toFixed(2), newRate: newRate.toFixed(2), source });
      updated++;
    }

    return { updated, skipped, noMatch, details };
  }

  // === EMPLOYEE MASTER ===
  async getEmployees(clientName?: string): Promise<Employee[]> {
    if (clientName) {
      return await db.select().from(employees).where(eq(employees.clientName, clientName)).orderBy(employees.name);
    }
    return await db.select().from(employees).orderBy(employees.name);
  }

  async importEmployees(rows: EmployeeSpreadsheetRow[]): Promise<void> {
    await db.transaction(async tx => {
      const codes = rows.map(row => row.employeeCode.trim());
      const existing = await tx.select({ employeeCode: employees.employeeCode })
        .from(employees).where(inArray(employees.employeeCode, codes));
      if (existing.length) throw new Error(`Employee code already exists: ${existing.map(emp => emp.employeeCode).join(", ")}`);
      for (let offset = 0; offset < rows.length; offset += 250) {
        const batch = rows.slice(offset, offset + 250).map(row => this.normalizeEmployeeData(employeeRowToInsert(row)));
        await tx.insert(employees).values(batch);
      }
    });
  }

  async getEmployee(id: number): Promise<Employee | undefined> {
    const [emp] = await db.select().from(employees).where(eq(employees.id, id));
    return emp;
  }

  async getEmployeePhoto(id: number): Promise<string | undefined> {
    const [photo] = await db.select({ photoData: employeePhotos.photoData })
      .from(employeePhotos)
      .where(eq(employeePhotos.employeeId, id));
    return photo?.photoData;
  }

  private normalizeEmployeeData(data: any): any {
    const out = { ...data };
    for (const key of ["dailyRate", "fixedHra", "daAmount"]) {
      if (out[key] === "" || out[key] === null) out[key] = "0";
    }
    for (const key of ["dob", "joiningDate", "leavingDate"]) {
      if (out[key] === "") out[key] = null;
    }
    return out;
  }

  async createEmployee(data: any): Promise<Employee> {
    const { photoData, ...employeeData } = this.normalizeEmployeeData(data);
    const [emp] = await db.transaction(async (tx) => {
      await tx.insert(employees).values(employeeData);
      const __iid = await getInsertId(tx);
      if (photoData) {
        await tx.insert(employeePhotos).values({ employeeId: __iid, photoData });
      }
      return await tx.select().from(employees).where(eq(employees.id, __iid));
    });
    return emp;
  }

  async updateEmployee(id: number, data: any): Promise<Employee> {
    const { photoData, ...employeeData } = this.normalizeEmployeeData(data);
    const updateFields: any = {};
    for (const key of Object.keys(employeeData)) {
      if (employeeData[key] !== undefined) updateFields[key] = employeeData[key];
    }
    if (updateFields.leavingDate) {
      const leaveDate = new Date(updateFields.leavingDate);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (leaveDate <= today) {
        updateFields.isActive = false;
      }
    }
    if (updateFields.leavingDate === null || updateFields.leavingDate === '') {
      updateFields.leavingDate = null;
      updateFields.isActive = true;
    }
    return await db.transaction(async (tx) => {
      if (Object.keys(updateFields).length > 0) {
        await tx.update(employees).set(updateFields).where(eq(employees.id, id));
      }
      if (photoData !== undefined) {
        if (photoData) {
          await tx.insert(employeePhotos).values({ employeeId: id, photoData })
            .onDuplicateKeyUpdate({ set: { photoData } });
        } else {
          await tx.delete(employeePhotos).where(eq(employeePhotos.employeeId, id));
        }
      }
      const [emp] = await tx.select().from(employees).where(eq(employees.id, id));
      if (!emp) throw new Error("Employee not found");
      return emp;
    });
  }

  async deleteEmployee(id: number): Promise<void> {
    await db.delete(employees).where(eq(employees.id, id));
  }

  async updateEmployeeFace(id: number, descriptor: string): Promise<void> {
    await db.update(employees).set({ faceDescriptor: descriptor } as any).where(eq(employees.id, id));
  }

  async getEmployeeWebAuthnCredentials(employeeId: number): Promise<any[]> {
    const [rows] = await pool.execute(
      `SELECT * FROM employee_webauthn_credentials WHERE employee_id = ?`,
      [employeeId]
    ) as any;
    return rows;
  }

  async saveEmployeeWebAuthnCredential(data: { employeeId: number; credentialId: string; publicKey: string; counter: number; deviceType: string; transports: string }): Promise<void> {
    await pool.execute(
      `INSERT INTO employee_webauthn_credentials (employee_id, credential_id, public_key, counter, device_type, transports)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [data.employeeId, data.credentialId, data.publicKey, data.counter, data.deviceType, data.transports]
    );
  }

  async updateWebAuthnCounter(credentialId: string, counter: number): Promise<void> {
    await pool.execute(
      `UPDATE employee_webauthn_credentials SET counter = ? WHERE credential_id = ?`,
      [counter, credentialId]
    );
  }

  async getEmployeeFaceDescriptors(clientName: string): Promise<{ id: number; name: string; employeeCode: string; faceDescriptor: string }[]> {
    const rows = await db.select({
      id: employees.id,
      name: employees.name,
      employeeCode: employees.employeeCode,
      faceDescriptor: employees.faceDescriptor,
    }).from(employees).where(eq(employees.clientName, clientName));
    return rows.filter(r => r.faceDescriptor) as any;
  }

  async getDailyAttendanceLogs(clientName: string, date: string): Promise<any[]> {
    const [rows] = await pool.execute(
      `SELECT d.id, d.employee_id, d.client_name, d.attendance_date, d.status, d.scanned_at, d.scanned_lat, d.scanned_lng, d.scanned_by,
              e.name AS employee_name, e.employee_code
       FROM daily_attendance_logs d
       JOIN employees e ON e.id = d.employee_id
       WHERE d.client_name = ? AND d.attendance_date = ?
       ORDER BY d.scanned_at DESC`,
      [clientName, date]
    ) as any;
    return rows;
  }

  async getDailyAttendanceMonth(clientName: string, month: number, year: number): Promise<any[]> {
    const [rows] = await pool.execute(
      `SELECT d.id, d.employee_id, d.client_name, d.attendance_date, d.status, d.scanned_at, d.scanned_lat, d.scanned_lng, d.scanned_by,
              e.name AS employee_name, e.employee_code
       FROM daily_attendance_logs d
       JOIN employees e ON e.id = d.employee_id
       WHERE d.client_name = ? AND MONTH(d.attendance_date) = ? AND YEAR(d.attendance_date) = ?
       ORDER BY d.attendance_date, e.name`,
      [clientName, month, year]
    ) as any;
    return rows;
  }

  async saveDailyAttendanceLog(data: any): Promise<any> {
    const { employeeId, clientName, attendanceDate, status = 'P', scannedLat, scannedLng, scannedBy } = data;
    const [existing] = await pool.execute(
      `SELECT id FROM daily_attendance_logs WHERE employee_id = ? AND attendance_date = ?`,
      [employeeId, attendanceDate]
    ) as any;
    if (existing.length > 0) {
      throw new Error('Attendance already recorded for this employee today');
    }
    await pool.execute(
      `INSERT INTO daily_attendance_logs (employee_id, client_name, attendance_date, status, scanned_lat, scanned_lng, scanned_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [employeeId, clientName, attendanceDate, status, scannedLat ?? null, scannedLng ?? null, scannedBy ?? null]
    );
    const [rows] = await pool.execute(
      `SELECT d.id, d.employee_id, d.client_name, d.attendance_date, d.status, d.scanned_at,
              e.name AS employee_name, e.employee_code
       FROM daily_attendance_logs d JOIN employees e ON e.id = d.employee_id
       WHERE d.employee_id = ? AND d.attendance_date = ?`,
      [employeeId, attendanceDate]
    ) as any;
    return rows[0];
  }

  async updateDailyAttendanceLog(id: number, status: string): Promise<any> {
    await pool.execute(`UPDATE daily_attendance_logs SET status = ? WHERE id = ?`, [status, id]);
    const [rows] = await pool.execute(
      `SELECT d.id, d.employee_id, d.client_name, d.attendance_date, d.status, d.scanned_at,
              e.name AS employee_name, e.employee_code
       FROM daily_attendance_logs d JOIN employees e ON e.id = d.employee_id WHERE d.id = ?`,
      [id]
    ) as any;
    return rows[0];
  }

  async deleteDailyAttendanceLog(id: number): Promise<void> {
    await pool.execute(`DELETE FROM daily_attendance_logs WHERE id = ?`, [id]);
  }

  async pushDailyAttendanceToMusterRoll(clientName: string, month: number, year: number): Promise<{ pushed: number }> {
    const [logs] = await pool.execute(
      `SELECT employee_id, attendance_date, status FROM daily_attendance_logs
       WHERE client_name = ? AND MONTH(attendance_date) = ? AND YEAR(attendance_date) = ?`,
      [clientName, month, year]
    ) as any;
    if (!logs.length) return { pushed: 0 };
    const byEmp: Record<number, Record<number, string>> = {};
    for (const log of logs) {
      const empId = Number(log.employee_id);
      const day = new Date(log.attendance_date).getDate();
      if (!byEmp[empId]) byEmp[empId] = {};
      byEmp[empId][day] = log.status;
    }
    let pushed = 0;
    for (const [empIdStr, days] of Object.entries(byEmp)) {
      const empId = Number(empIdStr);
      const [existing] = await pool.execute(
        `SELECT id FROM attendance WHERE employee_id = ? AND month = ? AND year = ?`,
        [empId, month, year]
      ) as any;
      if (existing.length > 0) {
        const sets = Object.keys(days).map(d => `day${d} = ?`).join(', ');
        const vals: any[] = [...Object.values(days), existing[0].id];
        await pool.execute(`UPDATE attendance SET ${sets} WHERE id = ?`, vals);
      } else {
        const [empRows] = await pool.execute(`SELECT client_name FROM employees WHERE id = ?`, [empId]) as any;
        if (!empRows.length) continue;
        const cols = ['employee_id', 'client_name', 'month', 'year', ...Object.keys(days).map(d => `day${d}`)];
        const vals: any[] = [empId, empRows[0].client_name, month, year, ...Object.values(days)];
        const placeholders = cols.map(() => '?').join(', ');
        await pool.execute(`INSERT INTO attendance (${cols.join(', ')}) VALUES (${placeholders})`, vals);
      }
      pushed++;
    }
    return { pushed };
  }

  // === ATTENDANCE / MUSTER ROLL ===
  async getAttendanceByEmployeeId(employeeId: number, month: number, year: number): Promise<Attendance | undefined> {
    const [record] = await db.select().from(attendance)
      .where(and(eq(attendance.employeeId, employeeId), eq(attendance.month, month), eq(attendance.year, year)));
    return record;
  }

  async getSalaryByEmployeeId(employeeId: number, month: number, year: number): Promise<SalaryRecord | undefined> {
    const [record] = await db.select().from(salaryRecords)
      .where(and(eq(salaryRecords.employeeId, employeeId), eq(salaryRecords.month, month), eq(salaryRecords.year, year)));
    return record;
  }

  async getAttendance(clientName: string, month: number, year: number): Promise<Attendance[]> {
    return await db.select().from(attendance)
      .where(and(eq(attendance.clientName, clientName), eq(attendance.month, month), eq(attendance.year, year)));
  }

  async saveAttendance(data: any): Promise<Attendance> {
    const existing = await db.select().from(attendance)
      .where(and(eq(attendance.employeeId, data.employeeId), eq(attendance.month, data.month), eq(attendance.year, data.year)));
    if (existing.length > 0) {
      await db.update(attendance).set(data)
        .where(eq(attendance.id, existing[0].id));
      const [updated] = await db.select().from(attendance).where(eq(attendance.id, existing[0].id));
      return updated;
    }
    const [created] = await db.transaction(async (tx) => {

      await tx.insert(attendance).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(attendance).where(eq(attendance.id, __iid));

    });
    return created;
  }

  // === SALARY RECORDS ===
  async getSalaryRecords(clientName: string, month: number, year: number): Promise<SalaryRecord[]> {
    return await db.select().from(salaryRecords)
      .where(and(eq(salaryRecords.clientName, clientName), eq(salaryRecords.month, month), eq(salaryRecords.year, year)));
  }

  async getSalaryRecord(id: number): Promise<SalaryRecord | undefined> {
    const [record] = await db.select().from(salaryRecords).where(eq(salaryRecords.id, id));
    return record;
  }

  async saveSalaryRecord(data: any): Promise<SalaryRecord> {
    if (data.id) {
      const { id, ...updateData } = data;
      await db.update(salaryRecords).set(updateData).where(eq(salaryRecords.id, id));
      const [updated] = await db.select().from(salaryRecords).where(eq(salaryRecords.id, id));
      return updated;
    }
    const existing = await db.select().from(salaryRecords)
      .where(and(eq(salaryRecords.employeeId, data.employeeId), eq(salaryRecords.month, data.month), eq(salaryRecords.year, data.year)));
    if (existing.length > 0) {
      await db.update(salaryRecords).set(data).where(eq(salaryRecords.id, existing[0].id));
      const [updated] = await db.select().from(salaryRecords).where(eq(salaryRecords.id, existing[0].id));
      return updated;
    }
    const [created] = await db.transaction(async (tx) => {

      await tx.insert(salaryRecords).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(salaryRecords).where(eq(salaryRecords.id, __iid));

    });
    return created;
  }

  async deleteSalaryRecord(id: number): Promise<void> {
    await db.delete(salaryRecords).where(eq(salaryRecords.id, id));
  }

  async updateSalaryPaidDate(clientName: string, month: number, year: number, paidOn: string | null): Promise<number> {
    const records = await db.select({ id: salaryRecords.id })
      .from(salaryRecords)
      .where(and(eq(salaryRecords.clientName, clientName), eq(salaryRecords.month, month), eq(salaryRecords.year, year)))
      .orderBy(asc(salaryRecords.id));
    if (records.length === 0) return 0;
    if (!paidOn) {
      await db.update(salaryRecords)
        .set({ paidOn: null })
        .where(and(eq(salaryRecords.clientName, clientName), eq(salaryRecords.month, month), eq(salaryRecords.year, year)));
      return records.length;
    }
    const normalizedPaidOn = normalizePaymentTimestamp(paidOn);
    if (!normalizedPaidOn) throw new Error("Invalid payment date or time");
    const timestamps = generateStaggeredPaymentTimestamps(normalizedPaidOn, records.length);
    await db.transaction(async (tx) => {
      for (let index = 0; index < records.length; index++) {
        await tx.update(salaryRecords)
          .set({ paidOn: timestamps[index] })
          .where(eq(salaryRecords.id, records[index].id));
      }
    });
    return records.length;
  }

  async generateSalary(clientName: string, month: number, year: number, paidOn?: string): Promise<SalaryRecord[]> {
    const emps = await this.getEmployees(clientName);
    const client = (await this.getClientNames()).find(c => c.name === clientName);
    const stateName = client?.stateName?.trim() || "";
    const lastDayOfMonth = new Date(year, month, 0);
    const firstDayOfMonth = new Date(year, month - 1, 1);
    const activeEmps = emps.filter(e => {
      if (!e.isActive) return false;
      if (e.joiningDate) {
        const joinDate = new Date(e.joiningDate);
        if (joinDate > lastDayOfMonth) return false;
      }
      if (e.leavingDate) {
        const leaveDate = new Date(e.leavingDate);
        if (leaveDate < firstDayOfMonth) return false;
      }
      return true;
    });
    const attendanceRecords = await this.getAttendance(clientName, month, year);
    const allOtRecords = await this.getOvertimeRecords(clientName);
    const results: SalaryRecord[] = [];
    let paymentTimestamps: string[] = [];
    if (paidOn) {
      const normalizedPaidOn = normalizePaymentTimestamp(paidOn);
      if (!normalizedPaidOn) throw new Error("Invalid payment date or time");
      paymentTimestamps = generateStaggeredPaymentTimestamps(normalizedPaidOn, activeEmps.length);
    }

    for (let empIndex = 0; empIndex < activeEmps.length; empIndex++) {
      const emp = activeEmps[empIndex];
      const att = attendanceRecords.find(a => a.employeeId === emp.id);
      const paidDays = att ? Number(att.totalPresent) : 0;
      const skillRate = await this.getSkillWageRate((emp.skills || "").trim(), month, year, stateName);
      const dailyRate = skillRate ? Number(skillRate.dailyRate) : (Number(emp.dailyRate) || 0);
      const basicWage = paidDays * dailyRate;
      const daAmount = Number(emp.daAmount) || 0;
      const da = Math.round(paidDays * daAmount * 100) / 100;
      const includeHra = usesLegacyHra(clientName, stateName);
      const { hra5, fixedHra } = includeHra
        ? calculateLegacyHra(basicWage, Number(emp.fixedHra) || 0, paidDays)
        : { hra5: 0, fixedHra: 0 };
      const empOtRecords = allOtRecords.filter(ot => {
        if (ot.employeeId !== emp.id) return false;
        const d = new Date(ot.date);
        return d.getMonth() + 1 === month && d.getFullYear() === year;
      });
      let overtimeHrs = 0;
      let overtimeAmountSum = 0;
      for (const ot of empOtRecords) {
        overtimeHrs += Number(ot.overtimeHours) || 0;
        // Auto-fetch actual OT amount from OT register
        overtimeAmountSum += Number(ot.overtimeAmount) || 0;
      }
      overtimeHrs = Math.round(overtimeHrs * 100) / 100;
      const overtimeRate = Math.round((dailyRate * 1.05) / 4 * 100) / 100;
      const overtimeAmount = Math.round(overtimeAmountSum);
      const grossWage = Math.round((basicWage + da + hra5 + fixedHra + overtimeAmount) * 100) / 100;
      const { pfDeduction, esicDeduction } = calculatePfAndEsic(basicWage, grossWage);
      const professionalTax = calculateProfessionalTax(grossWage, month, year);
      const lwf = (month === 6 || month === 12) ? 3 : 0;
      const totalDeduction = pfDeduction + esicDeduction + professionalTax + lwf;
      const netPay = grossWage - totalDeduction;

      const record = await this.saveSalaryRecord({
        employeeId: emp.id,
        clientName,
        month,
        year,
        daysWorked: String(paidDays),
        basicWage: String(basicWage),
        da: String(da),
        hra: String(fixedHra),
        otherAllowance: String(hra5),
        grossWage: String(grossWage),
        pfDeduction: String(pfDeduction),
        esicDeduction: String(esicDeduction),
        professionalTax: String(professionalTax),
        advanceDeduction: "0",
        fineDeduction: "0",
        lwf: String(lwf),
        otherDeduction: "0",
        totalDeduction: String(totalDeduction),
        netPay: String(netPay),
        overtimeHours: String(overtimeHrs),
        overtimeRate: String(overtimeRate),
        overtimeAmount: String(overtimeAmount),
        ...(paymentTimestamps.length > 0 ? { paidOn: paymentTimestamps[empIndex] } : {}),
      });
      results.push(record);
    }
    return results;
  }

  async getAnnualSalary(clientName: string, fyStartYear: number): Promise<SalaryRecord[]> {
    const results = await db.select().from(salaryRecords)
      .where(eq(salaryRecords.clientName, clientName));
    return results.filter(r => {
      const m = r.month;
      const y = r.year;
      return (y === fyStartYear && m >= 4) || (y === fyStartYear + 1 && m <= 3);
    });
  }

  // === FINES ===
  async getFines(clientName?: string): Promise<Fine[]> {
    if (clientName) return await db.select().from(fines).where(eq(fines.clientName, clientName)).orderBy(desc(fines.date));
    return await db.select().from(fines).orderBy(desc(fines.date));
  }
  async createFine(data: any): Promise<Fine> {
    const [fine] = await db.transaction(async (tx) => {

      await tx.insert(fines).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(fines).where(eq(fines.id, __iid));

    });
    return fine;
  }
  async updateFine(id: number, data: any): Promise<Fine> {
    const updates: any = {};
    if (data.date !== undefined) updates.date = data.date;
    if (data.amount !== undefined) updates.amount = data.amount;
    if (data.reason !== undefined) updates.reason = data.reason;
    if (data.realized !== undefined) updates.realized = data.realized;
    await db.update(fines).set(updates).where(eq(fines.id, id));
    const [updated] = await db.select().from(fines).where(eq(fines.id, id));
    return updated;
  }
  async deleteFine(id: number): Promise<void> {
    await db.delete(fines).where(eq(fines.id, id));
  }

  // === ADVANCES ===
  async getAdvances(clientName?: string): Promise<Advance[]> {
    if (clientName) return await db.select().from(advances).where(eq(advances.clientName, clientName)).orderBy(desc(advances.date));
    return await db.select().from(advances).orderBy(desc(advances.date));
  }
  async createAdvance(data: any): Promise<Advance> {
    const [adv] = await db.transaction(async (tx) => {

      await tx.insert(advances).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(advances).where(eq(advances.id, __iid));

    });
    return adv;
  }
  async updateAdvance(id: number, data: any): Promise<Advance> {
    const updates: any = {};
    if (data.date !== undefined) updates.date = data.date;
    if (data.amount !== undefined) updates.amount = data.amount;
    if (data.purpose !== undefined) updates.purpose = data.purpose;
    if (data.installments !== undefined) updates.installments = data.installments;
    if (data.recoveredAmount !== undefined) updates.recoveredAmount = data.recoveredAmount;
    await db.update(advances).set(updates).where(eq(advances.id, id));
    const [updated] = await db.select().from(advances).where(eq(advances.id, id));
    return updated;
  }
  async deleteAdvance(id: number): Promise<void> {
    await db.delete(advances).where(eq(advances.id, id));
  }

  // === OVERTIME ===
  async getOvertimeRecords(clientName?: string): Promise<OvertimeRecord[]> {
    if (clientName) return await db.select().from(overtimeRegister).where(eq(overtimeRegister.clientName, clientName)).orderBy(desc(overtimeRegister.date));
    return await db.select().from(overtimeRegister).orderBy(desc(overtimeRegister.date));
  }
  async createOvertimeRecord(data: any): Promise<OvertimeRecord> {
    const [ot] = await db.transaction(async (tx) => {

      await tx.insert(overtimeRegister).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(overtimeRegister).where(eq(overtimeRegister.id, __iid));

    });
    return ot;
  }
  async deleteOvertimeRecord(id: number): Promise<void> {
    await db.delete(overtimeRegister).where(eq(overtimeRegister.id, id));
  }

  async updateOvertimeRecordFull(id: number, data: any): Promise<OvertimeRecord> {
    const updates: any = {};
    if (data.date !== undefined) updates.date = data.date;
    if (data.normalHours !== undefined) updates.normalHours = data.normalHours;
    if (data.overtimeHours !== undefined) updates.overtimeHours = data.overtimeHours;
    if (data.overtimeRate !== undefined) updates.overtimeRate = data.overtimeRate;
    if (data.overtimeAmount !== undefined) updates.overtimeAmount = data.overtimeAmount;
    if (data.paidDate !== undefined) updates.paidDate = data.paidDate;
    await db.update(overtimeRegister).set(updates).where(eq(overtimeRegister.id, id));
    const [updated] = await db.select().from(overtimeRegister).where(eq(overtimeRegister.id, id));
    return updated;
  }
  async updateOvertimeRecord(id: number, data: { overtimeRate?: string; overtimeAmount?: string }): Promise<void> {
    await db.update(overtimeRegister).set(data).where(eq(overtimeRegister.id, id));
  }

  // === DAMAGE DEDUCTIONS ===
  async getDamageDeductions(clientName?: string): Promise<DamageDeduction[]> {
    if (clientName) return await db.select().from(damageDeductions).where(eq(damageDeductions.clientName, clientName)).orderBy(desc(damageDeductions.date));
    return await db.select().from(damageDeductions).orderBy(desc(damageDeductions.date));
  }
  async createDamageDeduction(data: any): Promise<DamageDeduction> {
    const [dd] = await db.transaction(async (tx) => {

      await tx.insert(damageDeductions).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(damageDeductions).where(eq(damageDeductions.id, __iid));

    });
    return dd;
  }
  async updateDamageDeduction(id: number, data: any): Promise<DamageDeduction> {
    const updates: any = {};
    if (data.date !== undefined) updates.date = data.date;
    if (data.amount !== undefined) updates.amount = data.amount;
    if (data.description !== undefined) updates.description = data.description;
    await db.update(damageDeductions).set(updates).where(eq(damageDeductions.id, id));
    const [updated] = await db.select().from(damageDeductions).where(eq(damageDeductions.id, id));
    return updated;
  }
  async deleteDamageDeduction(id: number): Promise<void> {
    await db.delete(damageDeductions).where(eq(damageDeductions.id, id));
  }

  // === LEAVE WITH WAGES (Form 15) ===
  async getLeaveWithWages(employeeId: number): Promise<LeaveWithWages[]> {
    return await db.select().from(leaveWithWages).where(eq(leaveWithWages.employeeId, employeeId)).orderBy(leaveWithWages.calendarYear);
  }
  async getLeaveWithWagesByClient(clientName: string): Promise<LeaveWithWages[]> {
    return await db.select().from(leaveWithWages).where(eq(leaveWithWages.clientName, clientName)).orderBy(leaveWithWages.calendarYear);
  }
  async createLeaveWithWages(data: any): Promise<LeaveWithWages> {
    const [rec] = await db.transaction(async (tx) => {

      await tx.insert(leaveWithWages).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(leaveWithWages).where(eq(leaveWithWages.id, __iid));

    });
    return rec;
  }
  async updateLeaveWithWages(id: number, data: any): Promise<LeaveWithWages> {
    await db.update(leaveWithWages).set(data).where(eq(leaveWithWages.id, id));
    const [rec] = await db.select().from(leaveWithWages).where(eq(leaveWithWages.id, id));
    return rec;
  }
  async deleteLeaveWithWages(id: number): Promise<void> {
    await db.delete(leaveWithWages).where(eq(leaveWithWages.id, id));
  }

  // === EMPLOYEE WAGE RATES (Year-wise) ===
  async getEmployeeWageRates(employeeId: number): Promise<EmployeeWageRate[]> {
    return await db.select().from(employeeWageRates).where(eq(employeeWageRates.employeeId, employeeId)).orderBy(desc(employeeWageRates.calendarYear));
  }
  async getEmployeeWageRate(employeeId: number, year: number): Promise<EmployeeWageRate | undefined> {
    const [rec] = await db.select().from(employeeWageRates).where(and(eq(employeeWageRates.employeeId, employeeId), eq(employeeWageRates.calendarYear, year)));
    return rec;
  }
  async createEmployeeWageRate(data: any): Promise<EmployeeWageRate> {
    const [rec] = await db.transaction(async (tx) => {

      await tx.insert(employeeWageRates).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(employeeWageRates).where(eq(employeeWageRates.id, __iid));

    });
    return rec;
  }
  async updateEmployeeWageRate(id: number, data: any): Promise<EmployeeWageRate> {
    await db.update(employeeWageRates).set(data).where(eq(employeeWageRates.id, id));
    const [rec] = await db.select().from(employeeWageRates).where(eq(employeeWageRates.id, id));
    return rec;
  }
  async deleteEmployeeWageRate(id: number): Promise<void> {
    await db.delete(employeeWageRates).where(eq(employeeWageRates.id, id));
  }

  // === SKILL WAGE RATES (Month/Year-wise by Skill Category) ===
  async getSkillWageRates(year?: number, stateName?: string): Promise<SkillWageRate[]> {
    const filters = [];
    if (year) filters.push(eq(skillWageRates.year, year));
    if (stateName !== undefined) filters.push(eq(skillWageRates.stateName, stateName.trim()));
    const where = filters.length ? and(...filters) : undefined;
    return await db.select().from(skillWageRates)
      .where(where)
      .orderBy(desc(skillWageRates.year), skillWageRates.stateName, skillWageRates.skillCategory, skillWageRates.month);
  }
  async getSkillWageRate(skillCategory: string, month: number, year: number, stateName = ""): Promise<SkillWageRate | undefined> {
    const [rec] = await db.select().from(skillWageRates).where(
      and(
        eq(skillWageRates.skillCategory, skillCategory.trim()),
        eq(skillWageRates.month, month),
        eq(skillWageRates.year, year),
        eq(skillWageRates.stateName, stateName.trim()),
      )
    );
    if (rec || !stateName.trim()) return rec;
    const [legacyRate] = await db.select().from(skillWageRates).where(
      and(
        eq(skillWageRates.skillCategory, skillCategory.trim()),
        eq(skillWageRates.month, month),
        eq(skillWageRates.year, year),
        eq(skillWageRates.stateName, ""),
      )
    );
    return legacyRate;
  }
  async createOrUpdateSkillWageRate(data: any): Promise<SkillWageRate> {
    const stateName = String(data.stateName || "").trim();
    const [existing] = await db.select().from(skillWageRates).where(
      and(
        eq(skillWageRates.skillCategory, data.skillCategory.trim()),
        eq(skillWageRates.month, data.month),
        eq(skillWageRates.year, data.year),
        eq(skillWageRates.stateName, stateName),
      )
    );
    if (existing) {
      await db.update(skillWageRates).set({ dailyRate: data.dailyRate, remarks: data.remarks || "" }).where(eq(skillWageRates.id, existing.id));
      const [rec] = await db.select().from(skillWageRates).where(eq(skillWageRates.id, existing.id));
      return rec;
    }
    data = { ...data, stateName };
    const [rec] = await db.transaction(async (tx) => {

      await tx.insert(skillWageRates).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(skillWageRates).where(eq(skillWageRates.id, __iid));

    });
    return rec;
  }
  async deleteSkillWageRate(id: number): Promise<void> {
    await db.delete(skillWageRates).where(eq(skillWageRates.id, id));
  }

  async getHalfYearlyReturns(clientName?: string): Promise<HalfYearlyReturn[]> {
    if (clientName) {
      return await db.select().from(halfYearlyReturns).where(eq(halfYearlyReturns.clientName, clientName)).orderBy(desc(halfYearlyReturns.year));
    }
    return await db.select().from(halfYearlyReturns).orderBy(desc(halfYearlyReturns.year));
  }

  async getHalfYearlyReturn(clientName: string, halfYear: string, year: number): Promise<HalfYearlyReturn | undefined> {
    const [record] = await db.select().from(halfYearlyReturns).where(
      and(eq(halfYearlyReturns.clientName, clientName), eq(halfYearlyReturns.halfYear, halfYear), eq(halfYearlyReturns.year, year))
    );
    return record;
  }

  async saveHalfYearlyReturn(data: any): Promise<HalfYearlyReturn> {
    const existing = await this.getHalfYearlyReturn(data.clientName, data.halfYear, data.year);
    if (existing) {
      await db.update(halfYearlyReturns).set({ ...data, updatedAt: new Date() }).where(eq(halfYearlyReturns.id, existing.id));
      const [updated] = await db.select().from(halfYearlyReturns).where(eq(halfYearlyReturns.id, existing.id));
      return updated;
    }
    const [created] = await db.transaction(async (tx) => {

      await tx.insert(halfYearlyReturns).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(halfYearlyReturns).where(eq(halfYearlyReturns.id, __iid));

    });
    return created;
  }

  async deleteHalfYearlyReturn(id: number): Promise<void> {
    await db.delete(halfYearlyReturns).where(eq(halfYearlyReturns.id, id));
  }

  async getBonusReturn(clientName: string, fyStartYear: number): Promise<BonusReturn | undefined> {
    const [record] = await db.select().from(bonusReturns).where(
      and(eq(bonusReturns.clientName, clientName), eq(bonusReturns.fyStartYear, fyStartYear))
    );
    return record;
  }

  async saveBonusReturn(data: any): Promise<BonusReturn> {
    const existing = await this.getBonusReturn(data.clientName, data.fyStartYear);
    if (existing) {
      await db.update(bonusReturns).set({ ...data, updatedAt: new Date() }).where(eq(bonusReturns.id, existing.id));
      const [updated] = await db.select().from(bonusReturns).where(eq(bonusReturns.id, existing.id));
      return updated;
    }
    const [created] = await db.transaction(async (tx) => {

      await tx.insert(bonusReturns).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(bonusReturns).where(eq(bonusReturns.id, __iid));

    });
    return created;
  }

  async deleteBonusReturn(id: number): Promise<void> {
    await db.delete(bonusReturns).where(eq(bonusReturns.id, id));
  }

  async getLetters(): Promise<Letter[]> {
    return await db.select().from(letters).orderBy(desc(letters.id));
  }

  async getLetter(id: number): Promise<Letter | undefined> {
    const [letter] = await db.select().from(letters).where(eq(letters.id, id));
    return letter;
  }

  async getNextLetterSerialNumber(): Promise<number> {
    const result = await db.select({ maxSerial: sql<number>`COALESCE(MAX(${letters.serialNumber}), 0)` }).from(letters);
    return (result[0]?.maxSerial || 0) + 1;
  }

  async createLetter(data: any): Promise<Letter> {
    const [created] = await db.transaction(async (tx) => {

      await tx.insert(letters).values(data);

      const __iid = await getInsertId(tx);

      return await tx.select().from(letters).where(eq(letters.id, __iid));

    });
    return created;
  }

  async updateLetter(id: number, data: any): Promise<Letter> {
    await db.update(letters).set({ ...data, updatedAt: new Date() }).where(eq(letters.id, id));
    const [updated] = await db.select().from(letters).where(eq(letters.id, id));
    return updated;
  }

  async deleteLetter(id: number): Promise<void> {
    await db.delete(letters).where(eq(letters.id, id));
  }

  async getPurchaseOrders(): Promise<PurchaseOrder[]> {
    return await db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.id));
  }

  async getPurchaseOrder(id: number): Promise<PurchaseOrder | undefined> {
    const [row] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
    return row;
  }

  async createPurchaseOrder(data: any): Promise<PurchaseOrder> {
    return await insertAndGet<PurchaseOrder>(purchaseOrders, data);
  }

  async updatePurchaseOrder(id: number, data: any): Promise<PurchaseOrder> {
    await db.update(purchaseOrders).set({ ...data, updatedAt: new Date() }).where(eq(purchaseOrders.id, id));
    const [updated] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
    return updated;
  }

  async deletePurchaseOrder(id: number): Promise<void> {
    await db.delete(purchaseOrders).where(eq(purchaseOrders.id, id));
  }

  async getSalesInvoices(): Promise<SalesInvoice[]> {
    return await db.select().from(salesInvoices).orderBy(desc(salesInvoices.id));
  }

  async getSalesInvoice(id: number): Promise<SalesInvoice | undefined> {
    const [row] = await db.select().from(salesInvoices).where(eq(salesInvoices.id, id));
    return row;
  }

  async createSalesInvoice(data: any): Promise<SalesInvoice> {
    const nextSlNo = await db.select({ maxSl: sql<number>`COALESCE(MAX(${salesInvoices.slNo}), 0)` }).from(salesInvoices);
    const slNo = (nextSlNo[0]?.maxSl || 0) + 1;
    return await insertAndGet<SalesInvoice>(salesInvoices, { ...data, slNo });
  }

  async updateSalesInvoice(id: number, data: any): Promise<SalesInvoice> {
    await db.update(salesInvoices).set({ ...data, updatedAt: new Date() }).where(eq(salesInvoices.id, id));
    const [updated] = await db.select().from(salesInvoices).where(eq(salesInvoices.id, id));
    return updated;
  }

  async deleteSalesInvoice(id: number): Promise<void> {
    await db.delete(salesInvoices).where(eq(salesInvoices.id, id));
  }

  async getPankajReports(month: number, year: number): Promise<PankajReport[]> {
    return await db.select().from(pankajReports)
      .where(and(eq(pankajReports.month, month), eq(pankajReports.year, year)))
      .orderBy(pankajReports.slNo);
  }

  async savePankajReport(data: any): Promise<PankajReport> {
    return await insertAndGet<PankajReport>(pankajReports, data);
  }

  async updatePankajReport(id: number, data: any): Promise<PankajReport> {
    await db.update(pankajReports).set({ ...data, updatedAt: new Date() }).where(eq(pankajReports.id, id));
    const [updated] = await db.select().from(pankajReports).where(eq(pankajReports.id, id));
    return updated;
  }

  async deletePankajReport(id: number): Promise<void> {
    await db.delete(pankajReports).where(eq(pankajReports.id, id));
  }

  async getUblDateEntries(month: number, year: number): Promise<UblDateEntry[]> {
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear  = month === 12 ? year + 1 : year;
    const startDate = `${year}-${String(month).padStart(2,'0')}-21`;
    const endDate   = `${nextYear}-${String(nextMonth).padStart(2,'0')}-20`;
    return await db.select().from(ublDateEntries)
      .where(and(gte(ublDateEntries.entryDate, startDate), lte(ublDateEntries.entryDate, endDate)))
      .orderBy(ublDateEntries.entryDate);
  }
  async createUblDateEntry(data: any): Promise<UblDateEntry> {
    return saveDailyEntry(pool, { table: ublDateEntries, scope: [], syncUblBreakfast: true }, data);
  }
  async updateUblDateEntry(id: number, data: any): Promise<UblDateEntry> {
    return saveDailyEntry(pool, { table: ublDateEntries, scope: [], syncUblBreakfast: true }, data, id);
  }
  async deleteUblDateEntry(id: number): Promise<void> {
    await db.delete(ublDateEntries).where(eq(ublDateEntries.id, id));
  }

  async getUblManpowerAmount(month: number, year: number): Promise<number> {
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT amount FROM ubl_manpower_amounts WHERE month = ? AND year = ?",
      [month, year],
    );
    return Number(rows[0]?.amount ?? 0);
  }
  async saveUblManpowerAmount(month: number, year: number, amount: number): Promise<number> {
    await pool.execute(
      `INSERT INTO ubl_manpower_amounts (month, year, amount) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE amount = VALUES(amount), updated_at = NOW()`,
      [month, year, amount],
    );
    return amount;
  }

  async getCiplaDateEntries(month: number, year: number): Promise<CiplaDateEntry[]> {
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear  = month === 12 ? year + 1 : year;
    const startDate = `${year}-${String(month).padStart(2,'0')}-21`;
    const endDate   = `${nextYear}-${String(nextMonth).padStart(2,'0')}-20`;
    return await db.select().from(ciplaDateEntries)
      .where(and(gte(ciplaDateEntries.entryDate, startDate), lte(ciplaDateEntries.entryDate, endDate)))
      .orderBy(ciplaDateEntries.entryDate);
  }
  async createCiplaDateEntry(data: any): Promise<CiplaDateEntry> {
    return saveDailyEntry(pool, { table: ciplaDateEntries, scope: [] }, data);
  }
  async updateCiplaDateEntry(id: number, data: any): Promise<CiplaDateEntry> {
    return saveDailyEntry(pool, { table: ciplaDateEntries, scope: [] }, data, id);
  }
  async deleteCiplaDateEntry(id: number): Promise<void> {
    await db.delete(ciplaDateEntries).where(eq(ciplaDateEntries.id, id));
  }

  async getUblLunchEntries(month: number, year: number): Promise<UblLunchEntry[]> {
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear  = month === 12 ? year + 1 : year;
    const startDate = `${year}-${String(month).padStart(2,'0')}-21`;
    const endDate   = `${nextYear}-${String(nextMonth).padStart(2,'0')}-20`;
    return await db.select().from(ublLunchEntries)
      .where(and(gte(ublLunchEntries.entryDate, startDate), lte(ublLunchEntries.entryDate, endDate)))
      .orderBy(ublLunchEntries.entryDate);
  }
  async createUblLunchEntry(data: any): Promise<UblLunchEntry> {
    return saveDailyEntry(pool, { table: ublLunchEntries, scope: [] }, data);
  }
  async updateUblLunchEntry(id: number, data: any): Promise<UblLunchEntry> {
    return saveDailyEntry(pool, { table: ublLunchEntries, scope: [] }, data, id);
  }
  async deleteUblLunchEntry(id: number): Promise<void> {
    await db.delete(ublLunchEntries).where(eq(ublLunchEntries.id, id));
  }

  async getCiplaaMachineSummary(month: number, year: number): Promise<CiplaaMachineSummary | null> {
    const rows = await db.select().from(ciplaaMachineSummary)
      .where(and(eq(ciplaaMachineSummary.month, month), eq(ciplaaMachineSummary.year, year)));
    return rows[0] || null;
  }

  async upsertCiplaaMachineSummary(month: number, year: number, data: { bfMachine: number; luMachine: number; diMachine: number }): Promise<CiplaaMachineSummary> {
    const existing = await this.getCiplaaMachineSummary(month, year);
    if (existing) {
      await db.update(ciplaaMachineSummary)
        .set({ bfMachine: data.bfMachine, luMachine: data.luMachine, diMachine: data.diMachine })
        .where(eq(ciplaaMachineSummary.id, existing.id));
      const updated = await this.getCiplaaMachineSummary(month, year);
      return updated!;
    } else {
      return await insertAndGet<CiplaaMachineSummary>(ciplaaMachineSummary, { month, year, ...data });
    }
  }

  // Unichem Snack Entries (Form 1)
  async getUnichEmSnackEntries(month: number, year: number, location: string): Promise<UnichEmSnackEntry[]> {
    return await db.select().from(unichEmSnackEntries)
      .where(and(eq(unichEmSnackEntries.month, month), eq(unichEmSnackEntries.year, year), eq(unichEmSnackEntries.location, location)))
      .orderBy(unichEmSnackEntries.entryDate);
  }
  async createUnichEmSnackEntry(data: any): Promise<UnichEmSnackEntry> {
    return saveDailyEntry(pool, { table: unichEmSnackEntries, scope: ["location"] }, data);
  }
  async updateUnichEmSnackEntry(id: number, data: any): Promise<UnichEmSnackEntry> {
    return saveDailyEntry(pool, { table: unichEmSnackEntries, scope: ["location"], immutableDate: true }, data, id);
  }
  async deleteUnichEmSnackEntry(id: number): Promise<void> {
    await db.delete(unichEmSnackEntries).where(eq(unichEmSnackEntries.id, id));
  }

  // Unichem Lunch Entries (Form 2)
  async getUnichEmLunchEntries(month: number, year: number, location: string, mealType?: string): Promise<UnichEmLunchEntry[]> {
    const conditions = [
      eq(unichEmLunchEntries.month, month),
      eq(unichEmLunchEntries.year, year),
      eq(unichEmLunchEntries.location, location),
    ];
    if (mealType) conditions.push(eq(unichEmLunchEntries.mealType, mealType));
    const rows = await db.select().from(unichEmLunchEntries).where(and(...conditions)).orderBy(unichEmLunchEntries.entryDate);
    return rows.map(withLunchBillQty);
  }
  async getUnichEmLunchEntryById(id: number): Promise<UnichEmLunchEntry | undefined> {
    const rows = await db.select().from(unichEmLunchEntries).where(eq(unichEmLunchEntries.id, id));
    return rows[0];
  }
  async createUnichEmLunchEntry(data: any): Promise<UnichEmLunchEntry> {
    return saveDailyEntry(pool, { table: unichEmLunchEntries, scope: ["location", "mealType"] }, withLunchBillQty({ ...data, mealType: data.mealType || "lunch" }));
  }
  async updateUnichEmLunchEntry(id: number, data: any): Promise<UnichEmLunchEntry> {
    return saveDailyEntry(pool, { table: unichEmLunchEntries, scope: ["location", "mealType"], immutableDate: true }, withLunchBillQty(data), id);
  }
  async deleteUnichEmLunchEntry(id: number): Promise<void> {
    await db.delete(unichEmLunchEntries).where(eq(unichEmLunchEntries.id, id));
  }

  // HUL Date Entries (Hindustan Unilever Limited — KPF / TEC)
  async getHulDateEntries(month: number, year: number, location: string): Promise<HulDateEntry[]> {
    return await db.select().from(hulDateEntries)
      .where(and(eq(hulDateEntries.month, month), eq(hulDateEntries.year, year), eq(hulDateEntries.location, location)))
      .orderBy(hulDateEntries.entryDate);
  }
  async createHulDateEntry(data: any): Promise<HulDateEntry> {
    return saveDailyEntry(pool, { table: hulDateEntries, scope: ["location"] }, data);
  }
  async updateHulDateEntry(id: number, data: any): Promise<HulDateEntry> {
    return saveDailyEntry(pool, { table: hulDateEntries, scope: ["location"], immutableDate: true }, data, id);
  }
  async deleteHulDateEntry(id: number): Promise<void> {
    await db.delete(hulDateEntries).where(eq(hulDateEntries.id, id));
  }

  // United Breweries Ltd 
  async getUblDateYearlySummary(year: number): Promise<{ month: number; breakfast: number; contractorBreakfast: number; lunch: number; dinner: number; tea: number; mutton: number; tiffin: number; boiledEgg: number; biscuit: number; manpowerAmount: number }[]> {
    // Group by billing period (21st–20th) using entry_date, consistent with monthly view
    const startDate = `${year}-01-21`;
    const endDate = `${year + 1}-01-20`;
    const [rows] = await db.execute(sql`
      SELECT
        CASE
          WHEN DAY(entry_date) >= 21 THEN MONTH(entry_date)
          ELSE IF(MONTH(entry_date) = 1, 12, MONTH(entry_date) - 1)
        END AS billing_month,
        COALESCE(SUM(breakfast),0) AS breakfast,
        COALESCE(SUM(contractor_breakfast),0) AS contractorBreakfast, 
        COALESCE(SUM(lunch),0) AS lunch,
        COALESCE(SUM(dinner),0) AS dinner,
        COALESCE(SUM(tea1)+SUM(tea2)+SUM(tea3)+SUM(tea4)+SUM(tea5)+SUM(tea6),0) AS tea,
        COALESCE(SUM(mutton),0) AS mutton,
        COALESCE(SUM(tiffin),0) AS tiffin,
        COALESCE(SUM(boiled_egg),0) AS boiledEgg,
        COALESCE(SUM(biscuit1)+SUM(biscuit2),0) AS biscuit
      FROM ubl_date_entries
      WHERE entry_date >= ${startDate} AND entry_date <= ${endDate}
      GROUP BY billing_month ORDER BY billing_month
    `) as any;
    const [manpowerRows] = await pool.execute<RowDataPacket[]>(
      "SELECT month, amount FROM ubl_manpower_amounts WHERE year = ?",
      [year],
    );
    const manpowerByMonth = new Map(manpowerRows.map((row) => [Number(row.month), Number(row.amount)]));
    const dailyByMonth = new Map((rows as unknown as unknown as any[]).map((row: any) => [Number(row.billing_month), row]));
    return Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      const row = dailyByMonth.get(month) as any;
      return {
        month,
        breakfast: Number(row?.breakfast ?? 0),
        contractorBreakfast: Number(row?.contractorBreakfast ?? 0),
        lunch: Number(row?.lunch ?? 0),
        dinner: Number(row?.dinner ?? 0),
        tea: Number(row?.tea ?? 0),
        mutton: Number(row?.mutton ?? 0),
        tiffin: Number(row?.tiffin ?? 0),
        boiledEgg: Number(row?.boiledEgg ?? 0),
        biscuit: Number(row?.biscuit ?? 0),
        manpowerAmount: manpowerByMonth.get(month) ?? 0,
      };
    });
  }

  async getUblLunchYearlySummary(year: number): Promise<{ month: number; perment: number; casual: number; contractual: number; canteen: number }[]> {
    // Group by billing period (21st–20th) using entry_date, consistent with monthly view
    const startDate = `${year}-01-21`;
    const endDate = `${year + 1}-01-20`;
    const [rows] = await db.execute(sql`
      SELECT
        CASE
          WHEN DAY(entry_date) >= 21 THEN MONTH(entry_date)
          ELSE IF(MONTH(entry_date) = 1, 12, MONTH(entry_date) - 1)
        END AS billing_month,
        COALESCE(SUM(perment),0) AS perment,
        COALESCE(SUM(casual),0) AS casual,
        COALESCE(SUM(contractual),0) AS contractual,
        COALESCE(SUM(canteen),0) AS canteen
      FROM ubl_lunch_entries
      WHERE entry_date >= ${startDate} AND entry_date <= ${endDate}
      GROUP BY billing_month ORDER BY billing_month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.billing_month), perment: Number(r.perment), casual: Number(r.casual),
      contractual: Number(r.contractual), canteen: Number(r.canteen),
    }));
  }

  async getCiplaYearlySummary(year: number): Promise<{ month: number; breakfast: number; lunch: number; dinner: number }[]> {
    // Group by billing period (21st–20th) using entry_date, consistent with monthly view
    const startDate = `${year}-01-21`;
    const endDate = `${year + 1}-01-20`;
    const [rows] = await db.execute(sql`
      SELECT
        CASE
          WHEN DAY(entry_date) >= 21 THEN MONTH(entry_date)
          ELSE IF(MONTH(entry_date) = 1, 12, MONTH(entry_date) - 1)
        END AS billing_month,
        COALESCE(SUM(breakfast_coopen)+SUM(breakfast_coin)+SUM(breakfast_sign)+SUM(breakfast_machine),0) AS breakfast,
        COALESCE(SUM(lunch_coopen)+SUM(lunch_coin)+SUM(lunch_sign)+SUM(lunch_machine),0) AS lunch,
        COALESCE(SUM(dinner_coopen)+SUM(dinner_coin)+SUM(dinner_sign)+SUM(dinner_machine),0) AS dinner
      FROM cipla_date_entries
      WHERE entry_date >= ${startDate} AND entry_date <= ${endDate}
      GROUP BY billing_month ORDER BY billing_month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.billing_month), breakfast: Number(r.breakfast), lunch: Number(r.lunch), dinner: Number(r.dinner),
    }));
  }

  async getUnichEmSnackYearlySummary(year: number): Promise<{ month: number; breakfast: number; eveningSnacks: number; nightSnacks: number; sundayExtraSnacks: number }[]> {
    const [rows] = await db.execute(sql`
      SELECT month,
        COALESCE(SUM(breakfast),0) AS breakfast,
        COALESCE(SUM(evening_snacks),0) AS eveningSnacks,
        COALESCE(SUM(night_snacks),0) AS nightSnacks,
        COALESCE(SUM(sunday_extra_snacks),0) AS sundayExtraSnacks
      FROM unichem_snack_entries WHERE year = ${year}
      GROUP BY month ORDER BY month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.month), breakfast: Number(r.breakfast), eveningSnacks: Number(r.eveningSnacks),
      nightSnacks: Number(r.nightSnacks), sundayExtraSnacks: Number(r.sundayExtraSnacks),
    }));
  }

  async getUnichEmLunchYearlySummary(year: number): Promise<{ month: number; lunch: number; dinner: number }[]> {
    const [rows] = await db.execute(sql`
      SELECT month,
        COALESCE(SUM(CASE WHEN meal_type='lunch' THEN GREATEST(order_qty, actual) ELSE 0 END),0) AS lunch,
        COALESCE(SUM(CASE WHEN meal_type='dinner' THEN GREATEST(order_qty, actual) ELSE 0 END),0) AS dinner
      FROM unichem_lunch_entries WHERE year = ${year}
      GROUP BY month ORDER BY month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.month), lunch: Number(r.lunch), dinner: Number(r.dinner),
    }));
  }

  async getUnichEmSundayLunchYearlySummary(year: number): Promise<{ month: number; sundayLunch: number }[]> {
    const [rows] = await db.execute(sql`
      SELECT month,
        COALESCE(SUM(CASE WHEN meal_type='lunch' THEN GREATEST(order_qty, actual) ELSE 0 END),0) AS sundayLunch
      FROM unichem_lunch_entries
      WHERE year = ${year} AND DAYOFWEEK(entry_date) = 1
      GROUP BY month ORDER BY month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.month), sundayLunch: Number(r.sundayLunch),
    }));
  }

  async getHulYearlySummary(year: number, location: string): Promise<{ month: number; breakfast: number; lunch: number; eveningSnacks: number; nightSnacks: number; guestBreakfast: number; guestLunch: number; guestEveningSnacks: number; guestNightSnacks: number }[]> {
    const [rows] = await db.execute(sql`
      SELECT month,
        COALESCE(SUM(breakfast),0) AS breakfast,
        COALESCE(SUM(lunch),0) AS lunch,
        COALESCE(SUM(evening_snacks),0) AS eveningSnacks,
        COALESCE(SUM(night_snacks),0) AS nightSnacks,
        COALESCE(SUM(guest_breakfast),0) AS guestBreakfast,
        COALESCE(SUM(guest_lunch),0) AS guestLunch,
        COALESCE(SUM(guest_evening_snacks),0) AS guestEveningSnacks,
        COALESCE(SUM(guest_night_snacks),0) AS guestNightSnacks
      FROM hul_date_entries
      WHERE year = ${year} AND location = ${location}
      GROUP BY month
      ORDER BY month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.month),
      breakfast: Number(r.breakfast), lunch: Number(r.lunch),
      eveningSnacks: Number(r.eveningSnacks), nightSnacks: Number(r.nightSnacks),
      guestBreakfast: Number(r.guestBreakfast), guestLunch: Number(r.guestLunch),
      guestEveningSnacks: Number(r.guestEveningSnacks), guestNightSnacks: Number(r.guestNightSnacks),
    }));
  }

  async getHulExecYearlySummary(year: number): Promise<{ month: number; snacks: number; biscuit: number; chips: number; coldDrinkWater: number; shiftOfficerBreakfast: number }[]> {
    const [rows] = await db.execute(sql`
      SELECT month,
        COALESCE(SUM(snacks),0) AS snacks,
        COALESCE(SUM(biscuit),0) AS biscuit,
        COALESCE(SUM(chips),0) AS chips,
        COALESCE(SUM(cold_drink_water),0) AS coldDrinkWater,
        COALESCE(SUM(shift_officer_breakfast),0) AS shiftOfficerBreakfast
      FROM hul_kpf_exec_snacks
      WHERE year = ${year}
      GROUP BY month
      ORDER BY month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.month),
      snacks: Number(r.snacks), biscuit: Number(r.biscuit),
      chips: Number(r.chips), coldDrinkWater: Number(r.coldDrinkWater),
      shiftOfficerBreakfast: Number(r.shiftOfficerBreakfast),
    }));
  }

  async getHulKpfExecSnacks(month: number, year: number): Promise<HulKpfExecSnack[]> {
    return await db.select().from(hulKpfExecSnacks)
      .where(and(eq(hulKpfExecSnacks.month, month), eq(hulKpfExecSnacks.year, year)))
      .orderBy(hulKpfExecSnacks.entryDate);
  }
  async createHulKpfExecSnack(data: any): Promise<HulKpfExecSnack> {
    return saveDailyEntry(pool, { table: hulKpfExecSnacks, scope: [] }, data);
  }
  async updateHulKpfExecSnack(id: number, data: any): Promise<HulKpfExecSnack> {
    return saveDailyEntry(pool, { table: hulKpfExecSnacks, scope: [], immutableDate: true }, data, id);
  }
  async deleteHulKpfExecSnack(id: number): Promise<void> {
    await db.delete(hulKpfExecSnacks).where(eq(hulKpfExecSnacks.id, id));
  }

  // === HUL SPECIAL ORDERS ===
  async getHulSpecialOrders(month: number, year: number): Promise<HulSpecialOrder[]> {
    return await db.select().from(hulSpecialOrders)
      .where(and(eq(hulSpecialOrders.month, month), eq(hulSpecialOrders.year, year)))
      .orderBy(hulSpecialOrders.slNo);
  }
  async getHulSpecialOrdersByYear(year: number): Promise<HulSpecialOrder[]> {
    const [rows] = await db.execute(sql`
      SELECT id, \`month\`, \`year\`, sl_no as slNo, order_type as orderType, date_of_supply as dateOfSupply,
             particulars, qty, rate_per_plate as ratePerPlate, total,
             created_at as createdAt, updated_at as updatedAt
      FROM hul_special_orders
      WHERE \`year\` = ${year}
      ORDER BY \`month\`, sl_no
    `);
    return rows as unknown as HulSpecialOrder[];
  }
  async createHulSpecialOrder(data: any): Promise<HulSpecialOrder> {
    const { month, year, slNo, orderType, dateOfSupply, particulars, qty, ratePerPlate, total } = data;
    const [result] = await db.execute(sql`
      INSERT INTO hul_special_orders (month, year, sl_no, order_type, date_of_supply, particulars, qty, rate_per_plate, total)
      VALUES (${month}, ${year}, ${slNo}, ${orderType === 'Outside' ? 'Outside' : 'Canteen'}, ${dateOfSupply || ''}, ${particulars || ''}, ${qty || 0}, ${ratePerPlate || 0}, ${total || 0})
    `);
    const id = (result as any).insertId;
    const rows = await db.select().from(hulSpecialOrders).where(eq(hulSpecialOrders.id, id));
    return rows[0];
  }
  async updateHulSpecialOrder(id: number, data: any): Promise<HulSpecialOrder> {
    const { id: _id, createdAt, orderType, ...safeData } = data;
    if (orderType !== undefined) safeData.orderType = orderType === 'Outside' ? 'Outside' : 'Canteen';
    await db.update(hulSpecialOrders).set({ ...safeData, updatedAt: new Date() }).where(eq(hulSpecialOrders.id, id));
    const rows = await db.select().from(hulSpecialOrders).where(eq(hulSpecialOrders.id, id));
    return rows[0];
  }
  async deleteHulSpecialOrder(id: number): Promise<void> {
    await db.delete(hulSpecialOrders).where(eq(hulSpecialOrders.id, id));
  }

  // === TEC SPECIAL ORDERS ===
  async getTecSpecialOrders(month: number, year: number): Promise<TecSpecialOrder[]> {
    return await db.select().from(tecSpecialOrders)
      .where(and(eq(tecSpecialOrders.month, month), eq(tecSpecialOrders.year, year)))
      .orderBy(tecSpecialOrders.slNo);
  }
  async getTecSpecialOrdersByYear(year: number): Promise<TecSpecialOrder[]> {
    return await db.select().from(tecSpecialOrders)
      .where(eq(tecSpecialOrders.year, year))
      .orderBy(tecSpecialOrders.month, tecSpecialOrders.slNo);
  }
  async createTecSpecialOrder(data: any): Promise<TecSpecialOrder> {
    const { month, year, slNo, orderType, dateOfSupply, particulars, qty, ratePerPlate, total } = data;
    const [result] = await db.execute(sql`
      INSERT INTO tec_special_orders (month, year, sl_no, order_type, date_of_supply, particulars, qty, rate_per_plate, total)
      VALUES (${month}, ${year}, ${slNo}, ${orderType === 'Outside' ? 'Outside' : 'Canteen'}, ${dateOfSupply || ''}, ${particulars || ''}, ${qty || 0}, ${ratePerPlate || 0}, ${total || 0})
    `);
    const id = (result as any).insertId;
    const rows = await db.select().from(tecSpecialOrders).where(eq(tecSpecialOrders.id, id));
    return rows[0];
  }
  async updateTecSpecialOrder(id: number, data: any): Promise<TecSpecialOrder> {
    const { id: _id, createdAt, orderType, ...safeData } = data;
    if (orderType !== undefined) safeData.orderType = orderType === 'Outside' ? 'Outside' : 'Canteen';
    await db.update(tecSpecialOrders).set({ ...safeData, updatedAt: new Date() }).where(eq(tecSpecialOrders.id, id));
    const rows = await db.select().from(tecSpecialOrders).where(eq(tecSpecialOrders.id, id));
    return rows[0];
  }
  async deleteTecSpecialOrder(id: number): Promise<void> {
    await db.delete(tecSpecialOrders).where(eq(tecSpecialOrders.id, id));
  }

  // === KPF SUGAR SUPPLY ===
  async getKpfSugarSupplys(month: number, year: number): Promise<KpfSugarSupply[]> {
    return await db.select().from(kpfSugarSupplies)
      .where(and(eq(kpfSugarSupplies.month, month), eq(kpfSugarSupplies.year, year)))
      .orderBy(kpfSugarSupplies.slNo);
  }
  async getKpfSugarSupplysByYear(year: number): Promise<KpfSugarSupply[]> {
    return await db.select().from(kpfSugarSupplies)
      .where(eq(kpfSugarSupplies.year, year))
      .orderBy(kpfSugarSupplies.month, kpfSugarSupplies.slNo);
  }
  async createKpfSugarSupply(data: any): Promise<KpfSugarSupply> {
    const { month, year, slNo, dateOfSupply, particulars, qty, ratePerPlate, total } = data;
    const [result] = await db.execute(sql`
      INSERT INTO kpf_sugar_supply (month, year, sl_no, date_of_supply, particulars, qty, rate_per_plate, total)
      VALUES (${month}, ${year}, ${slNo}, ${dateOfSupply || ''}, ${particulars || ''}, ${qty || 0}, ${ratePerPlate || 0}, ${total || 0})
    `);
    const id = (result as any).insertId;
    const rows = await db.select().from(kpfSugarSupplies).where(eq(kpfSugarSupplies.id, id));
    return rows[0];
  }
  async updateKpfSugarSupply(id: number, data: any): Promise<KpfSugarSupply> {
    const { id: _id, createdAt, ...safeData } = data;
    await db.update(kpfSugarSupplies).set({ ...safeData, updatedAt: new Date() }).where(eq(kpfSugarSupplies.id, id));
    const rows = await db.select().from(kpfSugarSupplies).where(eq(kpfSugarSupplies.id, id));
    return rows[0];
  }
  async deleteKpfSugarSupply(id: number): Promise<void> {
    await db.delete(kpfSugarSupplies).where(eq(kpfSugarSupplies.id, id));
  }

  // === HUL SNACK SUPPLY (TEC Special Order: Chips / Biscuit / Sugar per day) ===
  async getHulSnackSupply(month: number, year: number): Promise<any[]> {
    const [rows] = await db.execute(sql`
      SELECT entry_date AS entryDate, chips, biscuit, sugar
      FROM hul_snack_supply
      WHERE \`month\` = ${month} AND \`year\` = ${year}
      ORDER BY entry_date
    `);
    return (rows as unknown as unknown as any[]).map(r => ({
      entryDate: r.entryDate,
      chips: Number(r.chips) || 0,
      biscuit: Number(r.biscuit) || 0,
      sugar: Number(r.sugar) || 0,
    }));
  }
  async getHulSnackSupplyYearly(year: number): Promise<any[]> {
    const [rows] = await db.execute(sql`
      SELECT s.\`month\` AS month, SUM(s.chips) AS chips, SUM(s.biscuit) AS biscuit, SUM(s.sugar) AS sugar,
             COALESCE(MAX(r.sugar_rate), 0) AS sugarRate
      FROM hul_snack_supply s
      LEFT JOIN hul_snack_rates r ON r.\`month\` = s.\`month\` AND r.\`year\` = s.\`year\`
      WHERE s.\`year\` = ${year}
      GROUP BY s.\`month\`
      ORDER BY s.\`month\`
    `);
    return (rows as unknown as unknown as any[]).map(r => ({
      month: Number(r.month),
      chips: Number(r.chips) || 0,
      biscuit: Number(r.biscuit) || 0,
      sugar: Number(r.sugar) || 0,
      sugarRate: Number(r.sugarRate) || 0,
    }));
  }
  async getHulSnackSugarRate(month: number, year: number): Promise<number> {
    const [rows] = await db.execute(sql`SELECT sugar_rate AS r FROM hul_snack_rates WHERE \`month\` = ${month} AND \`year\` = ${year}`);
    return Number((rows as unknown as any[])[0]?.r) || 0;
  }
  async saveHulSnackSugarRate(month: number, year: number, rate: number): Promise<void> {
    await db.execute(sql`
      INSERT INTO hul_snack_rates (\`month\`, \`year\`, sugar_rate) VALUES (${month}, ${year}, ${rate})
      ON DUPLICATE KEY UPDATE sugar_rate = VALUES(sugar_rate)
    `);
  }
  async saveHulSnackSupply(month: number, year: number, rows: any[]): Promise<void> {
    await db.execute(sql`DELETE FROM hul_snack_supply WHERE \`month\` = ${month} AND \`year\` = ${year}`);
    for (const r of rows) {
      const chips = Number(r.chips) || 0;
      const biscuit = Number(r.biscuit) || 0;
      const sugar = Number(r.sugar) || 0;
      if (!r.entryDate || (!chips && !biscuit && !sugar)) continue;
      await db.execute(sql`
        INSERT INTO hul_snack_supply (\`month\`, \`year\`, entry_date, chips, biscuit, sugar)
        VALUES (${month}, ${year}, ${String(r.entryDate)}, ${chips}, ${biscuit}, ${sugar})
        ON DUPLICATE KEY UPDATE chips = VALUES(chips), biscuit = VALUES(biscuit), sugar = VALUES(sugar),
          \`month\` = VALUES(\`month\`), \`year\` = VALUES(\`year\`)
      `);
    }
  }

  // === PEC CUSTOM ITEMS (user-added canteen expense columns) ===
  async getPecCustomItems(month: number, year: number): Promise<{ items: any[]; qty: any[] }> {
    const prefix = `${year}-${String(month).padStart(2, '0')}-%`;
    const [qtyRows] = await db.execute(sql`
      SELECT item_id AS itemId, entry_date AS entryDate, qty, rate
      FROM pec_custom_item_qty
      WHERE entry_date LIKE ${prefix} AND qty > 0
    `);
    const qty = (qtyRows as unknown as any[]).map(r => ({
      itemId: Number(r.itemId), entryDate: r.entryDate, qty: Number(r.qty) || 0, rate: Number(r.rate) || 0,
    }));
    const usedIds = Array.from(new Set(qty.map(q => q.itemId)));
    const [itemRows] = await db.execute(sql`SELECT id, name, unit, rate, active FROM pec_custom_items ORDER BY id`);
    const items = (itemRows as unknown as any[])
      .filter(r => Number(r.active) === 1 || usedIds.includes(Number(r.id)))
      .map(r => ({ id: Number(r.id), name: r.name, unit: r.unit, rate: Number(r.rate) || 0, active: Number(r.active) === 1 }));
    return { items, qty };
  }
  async getPecCustomItemsYearly(year: number): Promise<any[]> {
    const prefix = `${year}-%`;
    const [rows] = await db.execute(sql`
      SELECT q.item_id AS itemId, i.name AS name, i.unit AS unit,
             CAST(SUBSTRING(q.entry_date, 6, 2) AS UNSIGNED) AS month,
             SUM(q.qty) AS qty, SUM(q.qty * q.rate) AS amount
      FROM pec_custom_item_qty q
      JOIN pec_custom_items i ON i.id = q.item_id
      WHERE q.entry_date LIKE ${prefix} AND q.qty > 0
      GROUP BY q.item_id, i.name, i.unit, month
      ORDER BY q.item_id, month
    `);
    return (rows as unknown as unknown as any[]).map(r => ({
      itemId: Number(r.itemId), name: r.name, unit: r.unit, month: Number(r.month),
      qty: Number(r.qty) || 0, amount: Number(r.amount) || 0,
    }));
  }
  async savePecCustomItem(name: string, unit: string, rate: number): Promise<void> {
    await db.execute(sql`
      INSERT INTO pec_custom_items (name, unit, rate, active) VALUES (${name}, ${unit}, ${rate}, 1)
      ON DUPLICATE KEY UPDATE unit = VALUES(unit), rate = VALUES(rate), active = 1
    `);
  }
  async deactivatePecCustomItem(id: number): Promise<void> {
    await db.execute(sql`UPDATE pec_custom_items SET active = 0 WHERE id = ${id}`);
  }
  async savePecCustomItemQty(entries: { itemId: number; entryDate: string; qty: number; rate: number }[]): Promise<void> {
    for (const e of entries) {
      if (e.qty > 0) {
        await db.execute(sql`
          INSERT INTO pec_custom_item_qty (item_id, entry_date, qty, rate)
          VALUES (${e.itemId}, ${e.entryDate}, ${e.qty}, ${e.rate})
          ON DUPLICATE KEY UPDATE qty = VALUES(qty), rate = VALUES(rate)
        `);
      } else {
        await db.execute(sql`DELETE FROM pec_custom_item_qty WHERE item_id = ${e.itemId} AND entry_date = ${e.entryDate}`);
      }
    }
  }

  // === CLIENT FORM BUILDER (user-defined date entry forms for any client) ===
  async getClientForms(clientId: number): Promise<any[]> {
    const [rows]: any = await pool.query(
      `SELECT id, client_id AS clientId, name, sort_order AS sortOrder
       FROM client_forms WHERE client_id = ? ORDER BY sort_order, id`,
      [clientId],
    );
    return rows.map((r: any) => ({
      id: Number(r.id), clientId: Number(r.clientId), name: r.name, sortOrder: Number(r.sortOrder) || 0,
    }));
  }
  async createClientForm(clientId: number, name: string): Promise<number> {
    const [mx]: any = await pool.query(`SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM client_forms WHERE client_id = ?`, [clientId]);
    const next = Number(mx[0]?.n) || 1;
    await pool.query(`INSERT INTO client_forms (client_id, name, sort_order) VALUES (?, ?, ?)`, [clientId, name, next]);
    const [rows]: any = await pool.query(`SELECT id FROM client_forms WHERE client_id = ? AND name = ?`, [clientId, name]);
    return Number(rows[0]?.id);
  }
  async renameClientForm(clientId: number, formId: number, name: string): Promise<void> {
    await pool.query(`UPDATE client_forms SET name = ? WHERE id = ? AND client_id = ?`, [name, formId, clientId]);
  }
  async deleteClientForm(clientId: number, formId: number): Promise<boolean> {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [forms]: any = await connection.query(
        `SELECT id FROM client_forms WHERE id = ? AND client_id = ? FOR UPDATE`,
        [formId, clientId],
      );
      if (forms.length === 0) {
        await connection.rollback();
        return false;
      }
      await connection.query(
        `DELETE e FROM client_form_entries e
         JOIN client_form_fields f ON f.id = e.field_id
         WHERE f.form_id = ? AND f.client_id = ?`,
        [formId, clientId],
      );
      await connection.query(`DELETE FROM client_form_fields WHERE form_id = ? AND client_id = ?`, [formId, clientId]);
      await connection.query(`DELETE FROM client_forms WHERE id = ? AND client_id = ?`, [formId, clientId]);
      await connection.commit();
      return true;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
  async getClientForm(clientId: number, formId: number, month: number, year: number): Promise<{ fields: any[]; entries: any[] }> {
    const prefix = `${year}-${String(month).padStart(2, '0')}-%`;
    const [entryRows]: any = await pool.query(
      `SELECT e.field_id AS fieldId, e.entry_date AS entryDate, e.qty,
              COALESCE((
        SELECT h.rate
        FROM client_item_rate_history h
        JOIN item_master i ON i.id = h.item_id
        WHERE h.client_id = f.client_id
          AND i.item_name = CONCAT('Custom Field ', f.id, ': ', f.label)
          AND h.effective_from <= e.entry_date
        ORDER BY h.effective_from DESC LIMIT 1
              ), e.rate) AS rate
       FROM client_form_entries e JOIN client_form_fields f ON f.id = e.field_id
       WHERE f.client_id = ? AND f.form_id = ? AND e.entry_date LIKE ? AND e.qty > 0`,
      [clientId, formId, prefix],
    );
    const entries: { fieldId: number; entryDate: string; qty: number; rate: number }[] = entryRows.map((r: any) => ({
      fieldId: Number(r.fieldId), entryDate: String(r.entryDate), qty: Number(r.qty) || 0, rate: Number(r.rate) || 0,
    }));
    const usedIds = Array.from(new Set<number>(entries.map(q => q.fieldId)));
    const [fieldRows]: any = await pool.query(
      `SELECT id, label, rate, active FROM client_form_fields
       WHERE client_id = ? AND form_id = ? ORDER BY sort_order, id`,
      [clientId, formId],
    );
    const fields = (fieldRows as unknown as any[])
      .filter((r: any) => Number(r.active) === 1 || usedIds.includes(Number(r.id)))
      .map((r: any) => ({ id: Number(r.id), label: r.label, rate: Number(r.rate) || 0, active: Number(r.active) === 1 }));
    return { fields, entries };
  }
  async getClientFormsYearly(year: number, clientId?: number): Promise<any[]> {
    const prefix = `${year}-%`;
    const clientFilter = clientId ? `AND cf.client_id = ?` : "";
    const params = clientId ? [prefix, clientId] : [prefix];
    const [rows]: any = await pool.query(
      `SELECT cf.client_id AS clientId, c.name AS clientName,
              cf.id AS formId, cf.name AS formName,
              CAST(SUBSTRING(e.entry_date, 6, 2) AS UNSIGNED) AS month,
              COALESCE(SUM(e.qty * COALESCE((
                SELECT h.rate
                FROM client_item_rate_history h
                JOIN item_master i ON i.id = h.item_id
                WHERE h.client_id = cf.client_id
                  AND i.item_name = CONCAT('Custom Field ', f.id, ': ', f.label)
                  AND h.effective_from <= e.entry_date
                ORDER BY h.effective_from DESC LIMIT 1
              ), e.rate)), 0) AS amount
       FROM client_forms cf
       JOIN client_names c ON c.id = cf.client_id
       LEFT JOIN client_form_fields f ON f.form_id = cf.id
       LEFT JOIN client_form_entries e ON e.field_id = f.id AND e.entry_date LIKE ? AND e.qty > 0
       WHERE 1=1 ${clientFilter}
       GROUP BY cf.client_id, c.name, cf.id, cf.name, month
       ORDER BY c.name, cf.sort_order, cf.id, month`,
      params,
    );
    return rows.map((r: any) => ({
      clientId: Number(r.clientId), clientName: r.clientName,
      formId: Number(r.formId), formName: r.formName,
      month: Number(r.month) || 0, amount: Number(r.amount) || 0,
    }));
  }
  async saveClientFormField(clientId: number, formId: number, label: string, rate: number): Promise<void> {
    const [forms]: any = await pool.query(`SELECT id FROM client_forms WHERE id = ? AND client_id = ?`, [formId, clientId]);
    if (!forms.length) throw new Error("Form not found for this client");
    const [mx]: any = await pool.query(`SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM client_form_fields WHERE form_id = ?`, [formId]);
    const next = Number(mx[0]?.n) || 1;
    await pool.query(
      `INSERT INTO client_form_fields (client_id, form_id, label, rate, sort_order, active) VALUES (?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE rate = VALUES(rate), sort_order = IF(active = 1, sort_order, VALUES(sort_order)), active = 1`,
      [clientId, formId, label, rate, next],
    );
  }
  async reorderClientFormFields(clientId: number, formId: number, ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i++) {
      await pool.query(
        `UPDATE client_form_fields SET sort_order = ? WHERE id = ? AND client_id = ? AND form_id = ?`,
        [i + 1, ids[i], clientId, formId],
      );
    }
  }
  async updateClientFormFieldRate(id: number, rate: number): Promise<void> {
    await pool.query(`UPDATE client_form_fields SET rate = ? WHERE id = ?`, [rate, id]);
  }
  async deactivateClientFormField(id: number): Promise<void> {
    await pool.query(`UPDATE client_form_fields SET active = 0 WHERE id = ?`, [id]);
  }
  async deleteClientFormMonthEntries(clientId: number, formId: number, month: number, year: number): Promise<void> {
    const prefix = `${year}-${String(month).padStart(2, '0')}-%`;
    await pool.query(
      `DELETE e FROM client_form_entries e JOIN client_form_fields f ON f.id = e.field_id
       WHERE f.client_id = ? AND f.form_id = ? AND e.entry_date LIKE ?`,
      [clientId, formId, prefix],
    );
  }
  async saveClientFormEntries(entries: { fieldId: number; entryDate: string; qty: number; rate: number }[]): Promise<void> {
    for (const e of entries) {
      if (e.qty > 0) {
        await pool.query(
          `INSERT INTO client_form_entries (field_id, entry_date, qty, rate)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE qty = VALUES(qty), rate = VALUES(rate)`,
          [e.fieldId, e.entryDate, e.qty, e.rate],
        );
      } else {
        await pool.query(`DELETE FROM client_form_entries WHERE field_id = ? AND entry_date = ?`, [e.fieldId, e.entryDate]);
      }
    }
  }

  // === QUOTATIONS (Open Quotation tracking) ===
  async getQuotations(clientScope?: string): Promise<any[]> {
    const [qRows] = await db.execute(sql`
      SELECT q.id, q.quotation_no AS quotationNo, q.quotation_date AS quotationDate, q.quotation_thru AS quotationThru,
             q.client_name AS clientName, q.total_amount AS totalAmount, q.status, q.remarks,
             q.quotation_type AS quotationType, q.gst_percent AS gstPercent, q.service_charge_percent AS serviceChargePercent, q.subject, q.attention, q.salutation,
             q.po_number AS poNumber, q.po_date AS poDate, q.po_id AS poId,
             ti.invoice_number AS taxInvoiceNo, ti.invoice_date AS taxInvoiceDate,
             q.created_by AS createdBy, q.created_at AS createdAt,
             cn.address AS clientAddress, cn.gst_no AS clientGstNo
      FROM quotations q
      LEFT JOIN client_names cn ON cn.name = q.client_name
      LEFT JOIN (
        SELECT po_number, MAX(invoice_number) AS invoice_number, MAX(invoice_date) AS invoice_date
        FROM tax_invoices WHERE po_number <> '' GROUP BY po_number
      ) ti ON ti.po_number = q.po_number
      WHERE ${clientScope ? sql`q.client_name = ${clientScope}` : sql`1=1`}
      ORDER BY q.quotation_date DESC, q.id DESC
    `) as any;
    const quotations = Array.isArray(qRows) ? qRows : [];
    if (quotations.length === 0) return [];
    const [iRows] = await db.execute(sql`
      SELECT id, quotation_id AS quotationId, item_name AS itemName, qty, rate, amount
      FROM quotation_items ORDER BY id
    `) as any;
    const itemsByQ = new Map<number, any[]>();
    for (const it of (Array.isArray(iRows) ? iRows : [])) {
      const list = itemsByQ.get(Number(it.quotationId)) || [];
      list.push({ ...it, qty: Number(it.qty), rate: Number(it.rate), amount: Number(it.amount) });
      itemsByQ.set(Number(it.quotationId), list);
    }
    return quotations.map((q: any) => {
      const totalAmount = Number(q.totalAmount);
      const scPct = Number(q.serviceChargePercent) || 0;
      const gstPct = Number(q.gstPercent) || 0;
      const serviceChargeAmount = Math.round(totalAmount * scPct) / 100;
      const gstAmount = Math.round((totalAmount + serviceChargeAmount) * gstPct) / 100;
      return {
        ...q,
        totalAmount,
        gstPercent: gstPct,
        serviceChargePercent: scPct,
        serviceChargeAmount,
        gstAmount,
        grandTotal: Math.round((totalAmount + serviceChargeAmount + gstAmount) * 100) / 100,
        items: itemsByQ.get(Number(q.id)) || [],
      };
    });
  }

  // Auto quotation number: DJ-<client state code>-<financial year>-Q<serial>, e.g. DJ-KOL-26-Q001
  private async nextQuotationNo(tx: any, quotationDate: string, clientName: string): Promise<string> {
    let code = 'GEN';
    if (clientName) {
      const [cRows] = await tx.execute(sql`SELECT state_code FROM client_names WHERE name = ${clientName} LIMIT 1`) as any;
      const c = (Array.isArray(cRows) ? cRows : [])[0];
      if (c?.state_code) code = String(c.state_code).toUpperCase();
    }
    // Indian financial year: Apr–Mar; use the 2-digit start year (e.g. Aug 2026 → 26)
    const d = new Date(quotationDate + 'T00:00:00');
    const fyStart = d.getMonth() + 1 >= 4 ? d.getFullYear() : d.getFullYear() - 1;
    const fy = String(fyStart % 100).padStart(2, '0');
    const prefix = `DJ-${code}-${fy}-Q`;
    const [mRows] = await tx.execute(sql`
      SELECT MAX(CAST(SUBSTRING(quotation_no, ${prefix.length + 1}) AS UNSIGNED)) AS maxSerial
      FROM quotations WHERE quotation_no LIKE ${prefix + '%'}
    `) as any;
    const maxSerial = Number((Array.isArray(mRows) ? mRows : [])[0]?.maxSerial) || 0;
    return `${prefix}${String(maxSerial + 1).padStart(3, '0')}`;
  }

  // Validate + normalize quotation payload; amounts always computed server-side (qty × rate).
  private normalizeQuotationInput(data: any): { quotationDate: string; quotationThru: string; clientName: string; remarks: string; subject: string; attention: string; salutation: string; quotationType: string; gstPercent: number; serviceChargePercent: number; items: { itemName: string; qty: number; rate: number; amount: number }[]; total: number } {
    const quotationDate = String(data.quotationDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(quotationDate) || isNaN(new Date(quotationDate + 'T00:00:00').getTime())) {
      throw new Error('Quotation date is required (YYYY-MM-DD)');
    }
    const items = (Array.isArray(data.items) ? data.items : [])
      .filter((it: any) => String(it?.itemName || '').trim())
      .map((it: any) => {
        const qty = Number(it.qty);
        const rate = Number(it.rate);
        if (!isFinite(qty) || qty < 0 || !isFinite(rate) || rate < 0) throw new Error('Item qty and rate must be non-negative numbers');
        const amount = Math.round(qty * rate * 100) / 100;
        return { itemName: String(it.itemName).slice(0, 500), qty, rate, amount };
      });
    if (items.length === 0) throw new Error('At least one item is required');
    const total = Math.round(items.reduce((s: number, it: any) => s + it.amount, 0) * 100) / 100;
    return {
      quotationDate,
      quotationThru: String(data.quotationThru || '').slice(0, 200),
      clientName: String(data.clientName || '').slice(0, 500),
      remarks: String(data.remarks || ''),
      subject: String(data.subject || '').slice(0, 300),
      attention: String(data.attention || '').slice(0, 200),
      salutation: ['Dear Sir,', 'Dear Madam,', 'Dear Sir/Madam,'].includes(String(data.salutation)) ? String(data.salutation) : 'Dear Sir/Madam,',
      quotationType: String(data.quotationType) === 'service' ? 'service' : 'item',
      gstPercent: (() => { const n = Number(data.gstPercent); return isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : 0; })(),
      serviceChargePercent: (() => { const n = Number(data.serviceChargePercent); return isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : 0; })(),
      items,
      total,
    };
  }

  async createQuotation(data: any): Promise<{ id: number; quotationNo: string }> {
    const q = this.normalizeQuotationInput(data);
    const createdBy = String(data.createdBy || '').slice(0, 200);
    let lastErr: any;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await db.transaction(async (tx) => {
          const quotationNo = await this.nextQuotationNo(tx, q.quotationDate, q.clientName);
          const [result] = await tx.execute(sql`
            INSERT INTO quotations (quotation_no, quotation_date, quotation_thru, client_name, total_amount, status, remarks, created_by, quotation_type, gst_percent, service_charge_percent, subject, attention, salutation)
            VALUES (${quotationNo}, ${q.quotationDate}, ${q.quotationThru}, ${q.clientName}, ${q.total}, 'open', ${q.remarks}, ${createdBy}, ${q.quotationType}, ${q.gstPercent}, ${q.serviceChargePercent}, ${q.subject}, ${q.attention}, ${q.salutation})
          `) as any;
          const qid = Number((result as any).insertId);
          for (const it of q.items) {
            await tx.execute(sql`
              INSERT INTO quotation_items (quotation_id, item_name, qty, rate, amount)
              VALUES (${qid}, ${it.itemName}, ${it.qty}, ${it.rate}, ${it.amount})
            `);
          }
          return { id: qid, quotationNo };
        });
      } catch (err: any) {
        lastErr = err;
        // Duplicate quotation_no from a concurrent save — retry with a fresh serial.
        if (String(err?.message || '').includes('Duplicate entry')) continue;
        throw err;
      }
    }
    throw lastErr;
  }

  async updateQuotation(id: number, data: any, clientScope?: string): Promise<void> {
    const q = this.normalizeQuotationInput(data);
    const status = ['open', 'converted', 'closed'].includes(String(data.status)) ? String(data.status) : 'open';
    await db.transaction(async (tx) => {
      const [result] = await tx.execute(sql`
        UPDATE quotations SET
          quotation_date = ${q.quotationDate},
          quotation_thru = ${q.quotationThru},
          client_name = ${q.clientName},
          total_amount = ${q.total},
          status = ${status},
          remarks = ${q.remarks},
          quotation_type = ${q.quotationType},
          gst_percent = ${q.gstPercent},
          service_charge_percent = ${q.serviceChargePercent},
          subject = ${q.subject},
          attention = ${q.attention},
          salutation = ${q.salutation},
          updated_at = NOW()
        WHERE id = ${id} ${clientScope ? sql`AND client_name = ${clientScope}` : sql``}
      `) as any;
      if (!Number((result as any).affectedRows)) throw new Error('Quotation not found');
      await tx.execute(sql`DELETE FROM quotation_items WHERE quotation_id = ${id}`);
      for (const it of q.items) {
        await tx.execute(sql`
          INSERT INTO quotation_items (quotation_id, item_name, qty, rate, amount)
          VALUES (${id}, ${it.itemName}, ${it.qty}, ${it.rate}, ${it.amount})
        `);
      }
    });
  }

  // Attach a received Purchase Order to a quotation: records PO no/date on the quotation
  // and creates the PO in the Purchase Orders section (if not already there).
  async attachPoToQuotation(id: number, data: any, clientScope?: string): Promise<void> {
    const poNumber = String(data.poNumber || '').trim().slice(0, 100);
    const poDate = String(data.poDate || '');
    if (!poNumber) throw new Error('PO number is required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(poDate)) throw new Error('PO date is required (YYYY-MM-DD)');
    const poAmount = Number(data.poAmount);
    await db.transaction(async (tx) => {
      const [qRows] = await tx.execute(sql`
        SELECT id, client_name AS clientName, total_amount AS totalAmount,
               gst_percent AS gstPercent, service_charge_percent AS serviceChargePercent
        FROM quotations
        WHERE id = ${id} ${clientScope ? sql`AND client_name = ${clientScope}` : sql``}
      `) as any;
      const q = (Array.isArray(qRows) ? qRows : [])[0];
      if (!q) throw new Error('Quotation not found');
      const base = Number(q.totalAmount) || 0;
      const scAmt = Math.round(base * (Number(q.serviceChargePercent) || 0)) / 100;
      const gstAmt = Math.round((base + scAmt) * (Number(q.gstPercent) || 0)) / 100;
      const grand = Math.round((base + scAmt + gstAmt) * 100) / 100;
      const amount = isFinite(poAmount) && poAmount > 0 ? poAmount : grand;
      // Reuse an existing PO with this number, otherwise create it in the PO section
      const [existing] = await tx.execute(sql`SELECT id FROM purchase_orders WHERE po_number = ${poNumber} LIMIT 1`) as any;
      let poId = Number((Array.isArray(existing) ? existing : [])[0]?.id) || 0;
      if (!poId) {
        const [ins] = await tx.execute(sql`
          INSERT INTO purchase_orders (po_number, po_date, po_amount, client_name, created_by)
          VALUES (${poNumber}, ${poDate}, ${amount}, ${q.clientName || ''}, ${String(data.createdBy || '').slice(0, 200)})
        `) as any;
        poId = Number((ins as any).insertId);
      }
      await tx.execute(sql`
        UPDATE quotations SET po_number = ${poNumber}, po_date = ${poDate}, po_id = ${poId},
          status = 'converted', updated_at = NOW()
        WHERE id = ${id}
      `);
    });
  }

  async updateQuotationStatus(id: number, status: string, clientScope?: string): Promise<void> {
    const [result] = await db.execute(sql`
      UPDATE quotations SET status = ${status}, updated_at = NOW()
      WHERE id = ${id} ${clientScope ? sql`AND client_name = ${clientScope}` : sql``}
    `) as any;
    if (!Number((result as any).affectedRows)) throw new Error('Quotation not found');
  }

  async deleteQuotation(id: number, clientScope?: string): Promise<void> {
    const [result] = await db.execute(sql`
      DELETE FROM quotations WHERE id = ${id} ${clientScope ? sql`AND client_name = ${clientScope}` : sql``}
    `) as any;
    if (!Number((result as any).affectedRows)) throw new Error('Quotation not found');
  }

  // === DAILY P&L ===
  async getDailyPnlEntry(date: string, clientName: string): Promise<DailyPnlEntry | null> {
    const rows = await db.select().from(dailyPnlEntries)
      .where(and(eq(dailyPnlEntries.entryDate, date), eq(dailyPnlEntries.clientName, clientName)));
    return rows[0] ?? null;
  }

  async saveDailyPnlEntry(data: any): Promise<number> {
    const { id, createdAt, updatedAt, ...fields } = data;
    if (id) {
      await db.update(dailyPnlEntries).set({ ...fields, updatedAt: new Date() }).where(eq(dailyPnlEntries.id, id));
      return id;
    }
    await db.insert(dailyPnlEntries).values(fields);
    const [r] = await db.execute(sql`SELECT LAST_INSERT_ID() as insertId`) as any;
    return Number(r[0]?.insertId ?? 0);
  }

  async getPrevDailyPnlBalance(date: string, clientName: string): Promise<number> {
    const [rows] = await db.execute(sql`
      SELECT balance_in_hand FROM daily_pnl_entries
      WHERE entry_date < ${date} AND client_name = ${clientName}
      ORDER BY entry_date DESC LIMIT 1
    `) as any;
    const row = (rows as unknown as any[])[0];
    return row ? Number(row.balance_in_hand) || 0 : 0;
  }

  async getDailyPnlMonthSummary(month: number, year: number): Promise<DailyPnlEntry[]> {
    const startDate = `${year}-${String(month).padStart(2,'0')}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const endDate = `${year}-${String(month).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;
    const rows = await db.select().from(dailyPnlEntries)
      .where(and(gte(dailyPnlEntries.entryDate, startDate), lte(dailyPnlEntries.entryDate, endDate)))
      .orderBy(dailyPnlEntries.entryDate);
    return rows;
  }

  async getDailyPnlMonthlySummary(year: number, clientName?: string): Promise<any[]> {
    const [rows] = await db.execute(sql`
      SELECT
        MONTH(entry_date) AS month,
        YEAR(entry_date)  AS year,
        SUM(total_expense) AS totalExpense,
        SUM(total_sale)    AS totalSale,
        SUM(profit_loss)   AS profitLoss
      FROM daily_pnl_entries
      WHERE YEAR(entry_date) = ${year}
        ${clientName ? sql`AND client_name = ${clientName}` : sql``}
      GROUP BY YEAR(entry_date), MONTH(entry_date)
      ORDER BY MONTH(entry_date)
    `) as any;
    return rows as unknown as any[];
  }

  async getDailyPnlYearlySummary(clientName?: string): Promise<any[]> {
    const [rows] = await db.execute(sql`
      SELECT
        YEAR(entry_date)   AS year,
        SUM(total_expense) AS totalExpense,
        SUM(total_sale)    AS totalSale,
        SUM(profit_loss)   AS profitLoss
      FROM daily_pnl_entries
      ${clientName ? sql`WHERE client_name = ${clientName}` : sql``}
      GROUP BY YEAR(entry_date)
      ORDER BY YEAR(entry_date)
    `) as any;
    return rows as unknown as any[];
  }

  async getCashSealForDate(date: string): Promise<any | null> {
    const [rows] = await db.execute(sql`
      SELECT cs.* FROM cash_seals cs
      JOIN daily_reports dr ON cs.report_id = dr.id
      WHERE dr.date = ${date}
      LIMIT 1
    `) as any;
    return (rows as unknown as any[])[0] ?? null;
  }

  async getLastPurchasePrice(itemName: string): Promise<number> {
    const [rows] = await db.execute(sql`
      SELECT pii.unit_price FROM purchase_invoice_items pii
      JOIN purchase_invoices pi ON pii.invoice_id = pi.id
      WHERE LOWER(pii.item_name) LIKE LOWER(${`%${itemName}%`})
      ORDER BY pi.date DESC, pi.id DESC
      LIMIT 1
    `) as any;
    const row = (rows as unknown as any[])[0];
    return row ? Number(row.unit_price) : 0;
  }

  // PEC Ventures Entries
  async getPecVenturesEntries(month: number, year: number): Promise<PecVenturesEntry[]> {
    return await db.select().from(pecVenturesEntries)
      .where(and(eq(pecVenturesEntries.month, month), eq(pecVenturesEntries.year, year)))
      .orderBy(pecVenturesEntries.entryDate);
  }
  async getPecVenturesEntryByDate(entryDate: string): Promise<PecVenturesEntry | undefined> {
    const rows = await db.select().from(pecVenturesEntries).where(eq(pecVenturesEntries.entryDate, entryDate));
    return rows[0];
  }
  async createPecVenturesEntry(data: any): Promise<PecVenturesEntry> {
    const { entryDate, month, year, weekDay, redLabelQty, tataTeaQty, coffeeQty, sugarQty, gingerQty, biscuitQty, teaCupQty, greenElaychiQty, greenTeaQty, blackSaltQty, milkMorningQty, milkEveningQty } = data;
    await db.execute(sql`
      INSERT INTO pec_ventures_entries (entry_date, month, year, week_day, red_label_qty, tata_tea_qty, coffee_qty, sugar_qty, ginger_qty, biscuit_qty, tea_cup_qty, green_elaychi_qty, green_tea_qty, black_salt_qty, milk_morning_qty, milk_evening_qty)
      VALUES (${entryDate}, ${month}, ${year}, ${weekDay || null}, ${redLabelQty || 0}, ${tataTeaQty || 0}, ${coffeeQty || 0}, ${sugarQty || 0}, ${gingerQty || 0}, ${biscuitQty || 0}, ${teaCupQty || 0}, ${greenElaychiQty || 0}, ${greenTeaQty || 0}, ${blackSaltQty || 0}, ${milkMorningQty || 0}, ${milkEveningQty || 0})
      ON DUPLICATE KEY UPDATE
        red_label_qty = VALUES(red_label_qty), tata_tea_qty = VALUES(tata_tea_qty), coffee_qty = VALUES(coffee_qty),
        sugar_qty = VALUES(sugar_qty), ginger_qty = VALUES(ginger_qty), biscuit_qty = VALUES(biscuit_qty),
        tea_cup_qty = VALUES(tea_cup_qty), green_elaychi_qty = VALUES(green_elaychi_qty), green_tea_qty = VALUES(green_tea_qty),
        black_salt_qty = VALUES(black_salt_qty), milk_morning_qty = VALUES(milk_morning_qty), milk_evening_qty = VALUES(milk_evening_qty),
        week_day = VALUES(week_day), updated_at = NOW()
    `);
    const rows = await db.select().from(pecVenturesEntries).where(eq(pecVenturesEntries.entryDate, entryDate));
    return rows[0];
  }
  async updatePecVenturesEntry(id: number, data: any): Promise<PecVenturesEntry> {
    const { id: _id, entryDate, createdAt, _dirty, ...safeData } = data;
    await db.update(pecVenturesEntries).set({ ...safeData, updatedAt: new Date() }).where(eq(pecVenturesEntries.id, id));
    const rows = await db.select().from(pecVenturesEntries).where(eq(pecVenturesEntries.id, id));
    return rows[0];
  }
  async deletePecVenturesEntry(id: number): Promise<void> {
    await db.delete(pecVenturesEntries).where(eq(pecVenturesEntries.id, id));
  }
  async getPecVenturesLunchYearlySummary(year: number): Promise<{ month: number; lunchOrder: number; lunchBill: number; lunchTotal: number; dinnerOrder: number; dinnerBill: number; dinnerTotal: number }[]> {
    const [rows] = await db.execute(sql`
      SELECT month,
        COALESCE(SUM(CASE WHEN meal_type='lunch'  THEN order_qty ELSE 0 END),0) AS lunch_order,
        COALESCE(SUM(CASE WHEN meal_type='lunch'  THEN bill_qty  ELSE 0 END),0) AS lunch_bill,
        COALESCE(SUM(CASE WHEN meal_type='lunch'  THEN total     ELSE 0 END),0) AS lunch_total,
        COALESCE(SUM(CASE WHEN meal_type='dinner' THEN order_qty ELSE 0 END),0) AS dinner_order,
        COALESCE(SUM(CASE WHEN meal_type='dinner' THEN bill_qty  ELSE 0 END),0) AS dinner_bill,
        COALESCE(SUM(CASE WHEN meal_type='dinner' THEN total     ELSE 0 END),0) AS dinner_total
      FROM unichem_lunch_entries
      WHERE year = ${year} AND location = 'PEC Ventures'
      GROUP BY month ORDER BY month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month:       Number(r.month),
      lunchOrder:  Number(r.lunch_order),  lunchBill:  Number(r.lunch_bill),  lunchTotal:  Number(r.lunch_total),
      dinnerOrder: Number(r.dinner_order), dinnerBill: Number(r.dinner_bill), dinnerTotal: Number(r.dinner_total),
    }));
  }

  async getPecVenturesYearlySummary(year: number): Promise<any[]> {
    const [rows] = await db.execute(sql`
      SELECT month,
        COALESCE(SUM(red_label_qty),0)    AS redLabel,
        COALESCE(SUM(tata_tea_qty),0)     AS tataTea,
        COALESCE(SUM(coffee_qty),0)       AS coffee,
        COALESCE(SUM(sugar_qty),0)        AS sugar,
        COALESCE(SUM(ginger_qty),0)       AS ginger,
        COALESCE(SUM(biscuit_qty),0)      AS biscuit,
        COALESCE(SUM(tea_cup_qty),0)      AS teaCup,
        COALESCE(SUM(green_elaychi_qty),0)AS greenElaychi,
        COALESCE(SUM(green_tea_qty),0)    AS greenTea,
        COALESCE(SUM(black_salt_qty),0)   AS blackSalt,
        COALESCE(SUM(milk_morning_qty),0) AS milkMorning,
        COALESCE(SUM(milk_evening_qty),0) AS milkEvening
      FROM pec_ventures_entries WHERE year = ${year}
      GROUP BY month ORDER BY month
    `) as any;
    return (rows as unknown as unknown as any[]).map((r: any) => ({
      month: Number(r.month),
      redLabel: Number(r.redLabel), tataTea: Number(r.tataTea), coffee: Number(r.coffee),
      sugar: Number(r.sugar), ginger: Number(r.ginger), biscuit: Number(r.biscuit),
      teaCup: Number(r.teaCup), greenElaychi: Number(r.greenElaychi), greenTea: Number(r.greenTea),
      blackSalt: Number(r.blackSalt), milkMorning: Number(r.milkMorning), milkEvening: Number(r.milkEvening),
    }));
  }

  // PEC Ventures Rates (per-month snapshot; month=0/year=0 = current default)
  async getPecVenturesRate(month: number, year: number): Promise<PecVenturesRate | null> {
    const rows = await db.select().from(pecVenturesRates)
      .where(and(eq(pecVenturesRates.month, month), eq(pecVenturesRates.year, year)));
    return rows[0] || null;
  }
  async getPecVenturesRatesByYear(year: number): Promise<PecVenturesRate[]> {
    return await db.select().from(pecVenturesRates)
      .where(or(eq(pecVenturesRates.year, year), and(eq(pecVenturesRates.month, 0), eq(pecVenturesRates.year, 0))));
  }
  async upsertPecVenturesRate(data: any): Promise<PecVenturesRate> {
    const { id, createdAt, updatedAt, ...rest } = data;
    const month = Number(rest.month);
    const year = Number(rest.year);
    const existing = await this.getPecVenturesRate(month, year);
    if (existing) {
      await db.update(pecVenturesRates)
        .set({ ...rest, month, year, updatedAt: new Date() })
        .where(eq(pecVenturesRates.id, existing.id));
      const rows = await db.select().from(pecVenturesRates).where(eq(pecVenturesRates.id, existing.id));
      return rows[0];
    }
    const result = await db.insert(pecVenturesRates).values({ ...rest, month, year });
    const insertId = (result as any).insertId ?? (result as any)[0]?.insertId;
    const rows = await db.select().from(pecVenturesRates).where(eq(pecVenturesRates.id, Number(insertId)));
    return rows[0];
  }
  async ensurePecVenturesRateSnapshot(month: number, year: number): Promise<PecVenturesRate | null> {
    const existing = await this.getPecVenturesRate(month, year);
    if (existing) return existing;
    const def = await this.getPecVenturesRate(0, 0);
    if (!def) return null; // no default configured yet; nothing to snapshot
    const { id, createdAt, updatedAt, month: _m, year: _y, ...rates } = def as any;
    try {
      const result = await db.insert(pecVenturesRates).values({ ...rates, month, year });
      const insertId = (result as any).insertId ?? (result as any)[0]?.insertId;
      const rows = await db.select().from(pecVenturesRates).where(eq(pecVenturesRates.id, Number(insertId)));
      return rows[0];
    } catch {
      // A concurrent request inserted the snapshot first (unique month/year). Return it instead of failing.
      return await this.getPecVenturesRate(month, year);
    }
  }

  // === EMPLOYEE SHIFT DUTIES ===
  async getShiftDuties(month: number, year: number): Promise<any[]> {
    const { employeeShiftDuties, employees } = await import('../shared/schema');
    const { eq, and } = await import('drizzle-orm');
    const rows = await db
      .select({ duty: employeeShiftDuties, emp: { id: employees.id, name: employees.name, employeeCode: employees.employeeCode, department: employees.department, designation: employees.designation, clientName: employees.clientName } })
      .from(employeeShiftDuties)
      .leftJoin(employees, eq(employeeShiftDuties.employeeId, employees.id))
      .where(and(eq(employeeShiftDuties.month, month), eq(employeeShiftDuties.year, year)));
    return rows.map(r => ({ ...r.duty, employeeName: r.emp?.name, employeeCode: r.emp?.employeeCode, department: r.emp?.department, designation: r.emp?.designation, clientName: r.emp?.clientName }));
  }

  async upsertShiftDuty(data: any): Promise<any> {
    const { employeeShiftDuties } = await import('../shared/schema');
    const { eq, and } = await import('drizzle-orm');
    const existing = await db.select({ id: employeeShiftDuties.id }).from(employeeShiftDuties).where(and(eq(employeeShiftDuties.employeeId, data.employeeId), eq(employeeShiftDuties.month, data.month), eq(employeeShiftDuties.year, data.year)));
    if (existing.length > 0) {
      await db.update(employeeShiftDuties).set({ ...data, updatedAt: new Date() }).where(eq(employeeShiftDuties.id, existing[0].id));
      const updated = await db.select().from(employeeShiftDuties).where(eq(employeeShiftDuties.id, existing[0].id));
      return updated[0];
    } else {
      const result = await db.insert(employeeShiftDuties).values(data);
      const inserted = await db.select().from(employeeShiftDuties).where(eq(employeeShiftDuties.id, (result as any).insertId));
      return inserted[0];
    }
  }

  async getEmployeeShiftDuty(employeeId: number, month: number, year: number): Promise<any | null> {
    const { employeeShiftDuties } = await import('../shared/schema');
    const { eq, and } = await import('drizzle-orm');
    const rows = await db.select().from(employeeShiftDuties).where(and(eq(employeeShiftDuties.employeeId, employeeId), eq(employeeShiftDuties.month, month), eq(employeeShiftDuties.year, year)));
    return rows[0] || null;
  }

  // === FLASH MESSAGES ===
  async getFlashMessages(activeOnly = false): Promise<any[]> {
    const { flashMessages } = await import('../shared/schema');
    const { eq } = await import('drizzle-orm');
    let rows: any[];
    if (activeOnly) {
      rows = await db.select().from(flashMessages).where(eq(flashMessages.isActive, true));
    } else {
      rows = await db.select().from(flashMessages);
    }
    const today = new Date().toISOString().split('T')[0];
    return filterAndSortFlashMessages(rows, activeOnly, today);
  }

  async createFlashMessage(data: any): Promise<any> {
    const { flashMessages } = await import('../shared/schema');
    return insertAndGet(flashMessages, data);
  }

  async updateFlashMessage(id: number, data: Partial<any>): Promise<any> {
    const { flashMessages } = await import('../shared/schema');
    const { eq } = await import('drizzle-orm');
    await db.update(flashMessages).set(data).where(eq(flashMessages.id, id));
    const rows = await db.select().from(flashMessages).where(eq(flashMessages.id, id));
    return rows[0];
  }

  async deleteFlashMessage(id: number): Promise<void> {
    const { flashMessages } = await import('../shared/schema');
    const { eq } = await import('drizzle-orm');
    await db.delete(flashMessages).where(eq(flashMessages.id, id));
  }

  // === BILL OF MATERIAL ===
  async getBomItems(clientNames: string | string[], mealType: string): Promise<any[]> {
    const { bomItems } = await import('../shared/schema');
    const { eq, and, inArray } = await import('drizzle-orm');
    const names = Array.isArray(clientNames) ? clientNames : [clientNames];
    const clientFilter = names.length === 1
      ? eq(bomItems.clientName, names[0])
      : inArray(bomItems.clientName, names);
    return db.select().from(bomItems).where(and(clientFilter, eq(bomItems.mealType, mealType))).orderBy(bomItems.dishName, bomItems.categoryName, bomItems.sortOrder, bomItems.ingredientName);
  }
  async createBomItem(data: any): Promise<any> {
    const { bomItems } = await import('../shared/schema');
    const { eq } = await import('drizzle-orm');
    const result = await db.insert(bomItems).values(data);
    const rows = await db.select().from(bomItems).where(eq(bomItems.id, (result as any).insertId));
    return rows[0];
  }
  async updateBomItem(id: number, data: any): Promise<any> {
    const { bomItems } = await import('../shared/schema');
    const { eq } = await import('drizzle-orm');
    await db.update(bomItems).set({ ...data, updatedAt: new Date() }).where(eq(bomItems.id, id));
    const rows = await db.select().from(bomItems).where(eq(bomItems.id, id));
    return rows[0];
  }
  async deleteBomItem(id: number): Promise<void> {
    const { bomItems } = await import('../shared/schema');
    const { eq } = await import('drizzle-orm');
    await db.delete(bomItems).where(eq(bomItems.id, id));
  }
  async copyBomItems(fromClient: string, fromMealType: string, toClient: string, toMealType: string): Promise<number> {
    const { bomItems } = await import('../shared/schema');
    const { eq, and } = await import('drizzle-orm');
    const sourceItems = await db.select().from(bomItems).where(and(eq(bomItems.clientName, fromClient), eq(bomItems.mealType, fromMealType)));
    if (sourceItems.length === 0) return 0;
    const newItems = sourceItems.map((item: any) => ({
      clientName: toClient,
      mealType: toMealType,
      dishName: item.dishName,
      categoryName: item.categoryName,
      ingredientName: item.ingredientName,
      qtyPerPerson: item.qtyPerPerson,
      uom: item.uom,
      manualRate: item.manualRate,
      notes: item.notes,
      sortOrder: item.sortOrder,
    }));
    await db.insert(bomItems).values(newItems);
    return newItems.length;
  }

  async ensureWeeklyMenuTable(): Promise<void> {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS weekly_menu_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_name VARCHAR(100) NOT NULL,
      week_day VARCHAR(20) NOT NULL,
      meal_type VARCHAR(50) NOT NULL,
      category VARCHAR(20) NOT NULL DEFAULT 'veg',
      dish_name VARCHAR(255) NOT NULL,
      quantity VARCHAR(100) NOT NULL DEFAULT '',
      notes TEXT,
      sort_order INT DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
  }
  async getWeeklyMenu(clientName: string): Promise<any[]> {
    const [rows] = await db.execute(sql`SELECT * FROM weekly_menu_items WHERE client_name = ${clientName} ORDER BY FIELD(week_day,'monday','tuesday','wednesday','thursday','friday','saturday'), FIELD(meal_type,'breakfast','lunch','evening','night'), category, sort_order, id`);
    return rows as unknown as any[];
  }
  async saveWeeklyMenuItem(data: any): Promise<any> {
    const [result] = await db.execute(sql`INSERT INTO weekly_menu_items (client_name, week_day, meal_type, category, dish_name, quantity, notes, sort_order) VALUES (${data.clientName}, ${data.weekDay}, ${data.mealType}, ${data.category ?? 'veg'}, ${data.dishName}, ${data.quantity ?? ''}, ${data.notes ?? null}, ${data.sortOrder ?? 0})`);
    const insertId = (result as any).insertId;
    const [rows] = await db.execute(sql`SELECT * FROM weekly_menu_items WHERE id = ${insertId}`);
    return (rows as unknown as any[])[0];
  }
  async updateWeeklyMenuItem(id: number, data: any): Promise<any> {
    await db.execute(sql`UPDATE weekly_menu_items SET dish_name = ${data.dishName}, quantity = ${data.quantity ?? ''}, category = ${data.category ?? 'veg'}, notes = ${data.notes ?? null}, sort_order = ${data.sortOrder ?? 0} WHERE id = ${id}`);
    const [rows] = await db.execute(sql`SELECT * FROM weekly_menu_items WHERE id = ${id}`);
    return (rows as unknown as any[])[0];
  }
  async deleteWeeklyMenuItem(id: number): Promise<void> {
    await db.execute(sql`DELETE FROM weekly_menu_items WHERE id = ${id}`);
  }

  async getWeeklyMenuRates(clientName: string): Promise<any[]> {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS weekly_menu_rates (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_name VARCHAR(100) NOT NULL,
      ingredient_name VARCHAR(255) NOT NULL,
      unit VARCHAR(50) NOT NULL DEFAULT '',
      rate DECIMAL(12,4) NOT NULL DEFAULT 0,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_rate (client_name, ingredient_name, unit)
    )`);
    const [rows] = await db.execute(sql`SELECT * FROM weekly_menu_rates WHERE client_name = ${clientName} ORDER BY ingredient_name`);
    return rows as unknown as any[];
  }
  async upsertWeeklyMenuRate(clientName: string, ingredientName: string, unit: string, rate: number): Promise<void> {
    await db.execute(sql`INSERT INTO weekly_menu_rates (client_name, ingredient_name, unit, rate)
      VALUES (${clientName}, ${ingredientName}, ${unit}, ${rate})
      ON DUPLICATE KEY UPDATE rate = ${rate}`);
  }

  // === BANANA EXPENSE RATE SCHEDULE ===
  async getBananaRates(): Promise<BananaRate[]> {
    return await db.select().from(bananaRates).orderBy(asc(bananaRates.effectiveDate));
  }

  async createBananaRate(data: { effectiveDate: string; rate: string | number }): Promise<BananaRate> {
    await db.insert(bananaRates).values({
      effectiveDate: data.effectiveDate,
      rate: String(data.rate),
    });
    const insertId = await getInsertId(db);
    const [row] = await db.select().from(bananaRates).where(eq(bananaRates.id, insertId));
    return row;
  }

  async updateBananaRate(id: number, data: { effectiveDate?: string; rate?: string | number }): Promise<BananaRate | undefined> {
    const patch: any = {};
    if (data.effectiveDate !== undefined) patch.effectiveDate = data.effectiveDate;
    if (data.rate !== undefined) patch.rate = String(data.rate);
    if (Object.keys(patch).length > 0) {
      await db.update(bananaRates).set(patch).where(eq(bananaRates.id, id));
    }
    const [row] = await db.select().from(bananaRates).where(eq(bananaRates.id, id));
    return row;
  }

  async deleteBananaRate(id: number): Promise<void> {
    await db.delete(bananaRates).where(eq(bananaRates.id, id));
  }

  // === FIXED ASSET MANAGEMENT ===
  async getFixedAssets(): Promise<FixedAsset[]> {
    return await db.select().from(fixedAssets).orderBy(desc(fixedAssets.id));
  }

  async createFixedAsset(data: InsertFixedAsset): Promise<FixedAsset> {
    await db.insert(fixedAssets).values(data);
    // asset_tag is unique, so look the row up by its natural key (connection-safe,
    // unlike LAST_INSERT_ID() which is connection-scoped on a shared pool).
    const [row] = await db.select().from(fixedAssets).where(eq(fixedAssets.assetTag, data.assetTag));
    return row;
  }

  async updateFixedAsset(id: number, data: Partial<InsertFixedAsset>): Promise<FixedAsset | undefined> {
    if (Object.keys(data).length > 0) {
      await db.update(fixedAssets).set(data).where(eq(fixedAssets.id, id));
    }
    const [row] = await db.select().from(fixedAssets).where(eq(fixedAssets.id, id));
    return row;
  }

  async deleteFixedAsset(id: number): Promise<void> {
    await db.delete(fixedAssets).where(eq(fixedAssets.id, id));
  }

  async getFixedAssetOptions(): Promise<FixedAssetOption[]> {
    return await db.select().from(fixedAssetOptions)
      .orderBy(asc(fixedAssetOptions.optionType), asc(fixedAssetOptions.name));
  }

  async createFixedAssetOption(optionType: string, name: string): Promise<FixedAssetOption> {
    await db.insert(fixedAssetOptions).values({ optionType, name });
    const [row] = await db.select().from(fixedAssetOptions)
      .where(and(eq(fixedAssetOptions.optionType, optionType), eq(fixedAssetOptions.name, name)));
    return row;
  }

  async renameFixedAssetOption(id: number, newName: string): Promise<FixedAssetOption | undefined> {
    const [opt] = await db.select().from(fixedAssetOptions).where(eq(fixedAssetOptions.id, id));
    if (!opt) return undefined;
    await db.update(fixedAssetOptions).set({ name: newName }).where(eq(fixedAssetOptions.id, id));
    // Propagate the rename to assets already using the old value
    if (opt.optionType === 'category') {
      await db.update(fixedAssets).set({ category: newName }).where(eq(fixedAssets.category, opt.name));
    } else if (opt.optionType === 'location') {
      await db.update(fixedAssets).set({ location: newName }).where(eq(fixedAssets.location, opt.name));
    }
    const [row] = await db.select().from(fixedAssetOptions).where(eq(fixedAssetOptions.id, id));
    return row;
  }

  async deleteFixedAssetOption(id: number): Promise<void> {
    await db.delete(fixedAssetOptions).where(eq(fixedAssetOptions.id, id));
  }

  // === MENU CATEGORY CUSTOM ITEMS ===
  async getMenuCategoryItems(): Promise<MenuCategoryItem[]> {
    return await db.select().from(menuCategoryItems).orderBy(asc(menuCategoryItems.categoryName), asc(menuCategoryItems.itemName));
  }

  async createMenuCategoryItem(data: { categoryName: string; itemName: string }): Promise<MenuCategoryItem> {
    await db.insert(menuCategoryItems).values({
      categoryName: data.categoryName,
      itemName: data.itemName,
    });
    const insertId = await getInsertId(db);
    const [row] = await db.select().from(menuCategoryItems).where(eq(menuCategoryItems.id, insertId));
    return row;
  }

  async updateMenuCategoryItem(id: number, data: { itemName: string }): Promise<MenuCategoryItem | undefined> {
    await db.update(menuCategoryItems).set({ itemName: data.itemName }).where(eq(menuCategoryItems.id, id));
    const [row] = await db.select().from(menuCategoryItems).where(eq(menuCategoryItems.id, id));
    return row;
  }

  async deleteMenuCategoryItem(id: number): Promise<void> {
    await db.delete(menuCategoryItems).where(eq(menuCategoryItems.id, id));
  }

  async getMonthlyPnl(month: number, year: number, clients?: string[]): Promise<any> {
    const monthStr = String(month).padStart(2, '0');
    const likePrefix = `${year}-${monthStr}%`;

    // Banana is priced by the rate in effect on each seal's (report) date.
    const bananaRateSchedule = await this.getBananaRates();
    const bananaRateCase = bananaRateSqlCase('dr.date', bananaRateSchedule);

    const hasClients = clients && clients.length > 0;
    const clientFilter = hasClients
      ? sql` AND client_name IN (${sql.join(clients!.map(c => sql`${c}`), sql`, `)})`
      : sql``;

    const [salesTotalR] = await db.execute(sql`
      SELECT COALESCE(SUM(CAST(bill_amount AS DECIMAL(15,2))), 0) as total
      FROM sales_invoices WHERE bill_date LIKE ${likePrefix}${clientFilter}`);
    const [salesByClientR] = await db.execute(sql`
      SELECT client_name, COALESCE(SUM(CAST(bill_amount AS DECIMAL(15,2))), 0) as total
      FROM sales_invoices WHERE bill_date LIKE ${likePrefix}${clientFilter}
      GROUP BY client_name ORDER BY total DESC`);

    const purchaseClientFilter = hasClients
      ? sql` AND client_name IN (${sql.join(clients!.map(c => sql`${c}`), sql`, `)})`
      : sql``;

    const [purchaseTotalR] = await db.execute(sql`
      SELECT COALESCE(SUM(CAST(grand_total AS DECIMAL(15,2))), 0) as total
      FROM purchase_invoices WHERE date LIKE ${likePrefix}${purchaseClientFilter}`);
    const [purchaseByVendorR] = await db.execute(sql`
      SELECT vendor_name, COALESCE(SUM(CAST(grand_total AS DECIMAL(15,2))), 0) as total
      FROM purchase_invoices WHERE date LIKE ${likePrefix}${purchaseClientFilter}
      GROUP BY vendor_name ORDER BY total DESC`);
    const [purchaseByClientR] = await db.execute(sql`
      SELECT client_name, COALESCE(SUM(CAST(grand_total AS DECIMAL(15,2))), 0) as total
      FROM purchase_invoices WHERE date LIKE ${likePrefix}${purchaseClientFilter}
      GROUP BY client_name ORDER BY total DESC`);

    // Payment Out advances paid this month but not yet tagged to any bill
    const [poAdvanceR] = await db.execute(sql`
      SELECT COALESCE(SUM(CAST(amount AS DECIMAL(15,2)) - CAST(allocated_amount AS DECIMAL(15,2))), 0) as total
      FROM payment_outs
      WHERE payment_date LIKE ${likePrefix}
        AND CAST(amount AS DECIMAL(15,2)) > CAST(allocated_amount AS DECIMAL(15,2))${hasClients ? sql` AND client_name IN (${sql.join(clients!.map(c => sql`${c}`), sql`, `)})` : sql``}`);
    const [poAdvanceByVendorR] = await db.execute(sql`
      SELECT vendor_name, COALESCE(SUM(CAST(amount AS DECIMAL(15,2)) - CAST(allocated_amount AS DECIMAL(15,2))), 0) as total
      FROM payment_outs
      WHERE payment_date LIKE ${likePrefix}
        AND CAST(amount AS DECIMAL(15,2)) > CAST(allocated_amount AS DECIMAL(15,2))${hasClients ? sql` AND client_name IN (${sql.join(clients!.map(c => sql`${c}`), sql`, `)})` : sql``}
      GROUP BY vendor_name ORDER BY total DESC`);

    const salaryClientFilter = hasClients
      ? sql` AND client_name IN (${sql.join(clients!.map(c => sql`${c}`), sql`, `)})`
      : sql``;

    const [salaryTotalR] = await db.execute(sql`
      SELECT COALESCE(SUM(CAST(net_pay AS DECIMAL(15,2))), 0) as total
      FROM salary_records WHERE month = ${month} AND year = ${year}${salaryClientFilter}`);
    const [salaryByClientR] = await db.execute(sql`
      SELECT client_name, COALESCE(SUM(CAST(net_pay AS DECIMAL(15,2))), 0) as total
      FROM salary_records WHERE month = ${month} AND year = ${year}${salaryClientFilter}
      GROUP BY client_name ORDER BY total DESC`);
    const [salaryStatutoryR] = await db.execute(sql`
      SELECT
        COALESCE(SUM(CAST(pf_deduction      AS DECIMAL(15,2))), 0) AS employee_pf,
        COALESCE(SUM(CAST(esic_deduction    AS DECIMAL(15,2))), 0) AS employee_esic,
        COALESCE(SUM(CAST(professional_tax  AS DECIMAL(15,2))), 0) AS ptax,
        COALESCE(SUM(CAST(lwf               AS DECIMAL(15,2))), 0) AS lwf,
        COALESCE(SUM(CAST(gross_wage        AS DECIMAL(15,2))), 0) AS gross_wage,
        ROUND(COALESCE(SUM(CAST(basic_wage  AS DECIMAL(15,2))), 0) * 0.0833, 2) AS bonus
      FROM salary_records WHERE month = ${month} AND year = ${year}${salaryClientFilter}`);

    const [expenseTotalR] = await db.execute(sql`
      SELECT COALESCE(SUM(CAST(ei.amount AS DECIMAL(15,2))), 0) as total
      FROM expense_items ei
      JOIN daily_reports dr ON ei.report_id = dr.id
      WHERE dr.date LIKE ${likePrefix}`);

    const [cashSealR] = await db.execute(sql`
      SELECT COALESCE(SUM(CAST(cs.total_given_to_akbar_ali AS DECIMAL(15,2))), 0) as total
      FROM cash_seals cs
      JOIN daily_reports dr ON cs.report_id = dr.id
      WHERE dr.date LIKE ${likePrefix}`);

    const [cashSealExpenseR] = await db.execute(sql`
      SELECT
        COALESCE(SUM(CAST(cs.expense_banana_qty AS DECIMAL(15,2)) * ${sql.raw(bananaRateCase)}), 0)                     AS banana_expense,
        COALESCE(SUM(CAST(cs.expense_dahi_bhar_qty AS DECIMAL(15,2)) * CAST(COALESCE(cs.expense_dahi_bhar_rate, 0) AS DECIMAL(15,2))), 0) AS dahi_bhar_expense,
        COALESCE(SUM(CAST(cs.expense_other_amount AS DECIMAL(15,2))), 0)                                               AS other_expense
      FROM cash_seals cs
      JOIN daily_reports dr ON cs.report_id = dr.id
      WHERE dr.date LIKE ${likePrefix}`);

    const [cashSealIncomeR] = await db.execute(sql`
      SELECT
        COALESCE(SUM(
          CAST(cs.income_ps_breakfast_cash_qty   AS DECIMAL(15,2)) * 5  +
          CAST(cs.income_ps_lunch_cash_qty        AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_ps_evening_cash_qty      AS DECIMAL(15,2)) * 10 +
          CAST(cs.income_ps_night_cash_qty        AS DECIMAL(15,2)) * 10 +
          CAST(cs.income_ps_recharge_cash_qty     AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_ps_recharge_rate, 1) AS DECIMAL(15,2)) +
          CAST(cs.income_ps_breakfast_online_qty  AS DECIMAL(15,2)) * 5  +
          CAST(cs.income_ps_lunch_online_qty      AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_ps_evening_online_qty    AS DECIMAL(15,2)) * 10 +
          CAST(cs.income_ps_night_online_qty      AS DECIMAL(15,2)) * 10 +
          CAST(cs.income_ps_recharge_online_qty   AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_ps_recharge_rate, 1) AS DECIMAL(15,2))
        ), 0) as ps_income,
        COALESCE(SUM(
          CAST(cs.income_tp_breakfast_cash_qty        AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_tp_lunch_veg_cash_qty        AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT veg_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 35)")} +
          CAST(cs.income_tp_lunch_nv_cash_qty         AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_tp_lunch_nv_rate, 0) AS DECIMAL(15,2)) +
          CAST(cs.income_tp_lunch_egg_cash_qty        AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT egg_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 45)")} +
          CAST(cs.income_tp_lunch_fish_cash_qty       AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT fish_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 55)")} +
          CAST(cs.income_tp_lunch_chicken_cash_qty    AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT chicken_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 65)")} +
          CAST(cs.income_tp_lunch_outside_cash_qty    AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT outside_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 80)")} +
          CAST(cs.income_tp_evening_cash_qty          AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_tp_night_cash_qty            AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_tp_breakfast_online_qty      AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_tp_lunch_veg_online_qty      AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT veg_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 35)")} +
          CAST(cs.income_tp_lunch_nv_online_qty       AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_tp_lunch_nv_rate, 0) AS DECIMAL(15,2)) +
          CAST(cs.income_tp_lunch_egg_online_qty      AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT egg_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 45)")} +
          CAST(cs.income_tp_lunch_fish_online_qty     AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT fish_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 55)")} +
          CAST(cs.income_tp_lunch_chicken_online_qty AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT chicken_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 65)")} +
          CAST(cs.income_tp_lunch_outside_online_qty AS DECIMAL(15,2)) * ${sql.raw("COALESCE((SELECT outside_rate FROM meal_register_tp_rate_history WHERE effective_from <= dr.date ORDER BY effective_from DESC LIMIT 1), 80)")} +
          CAST(cs.income_tp_evening_online_qty        AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_tp_night_online_qty          AS DECIMAL(15,2)) * 20
        ), 0) as tp_income,
        COALESCE(SUM(
          CAST(cs.income_morning_qty              AS DECIMAL(15,2)) * 5  +
          CAST(cs.income_lunch_qty                AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_evening_qty              AS DECIMAL(15,2)) * 10 +
          CAST(cs.income_night_qty                AS DECIMAL(15,2)) * 10 +
          CAST(cs.income_non_veg_qty              AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_non_veg_rate, 0) AS DECIMAL(15,2)) +
          CAST(cs.income_veg_qty                  AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_veg_rate, 0) AS DECIMAL(15,2)) +
          CAST(cs.income_morning_cash_qty         AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_morning_cash_rate, 0) AS DECIMAL(15,2)) +
          CAST(cs.income_evening_cash_qty         AS DECIMAL(15,2)) * CAST(COALESCE(cs.income_evening_cash_rate, 0) AS DECIMAL(15,2)) +
          CAST(cs.income_online_breakfast_qty     AS DECIMAL(15,2)) * 5  +
          CAST(cs.income_online_lunch_qty         AS DECIMAL(15,2)) * 20 +
          CAST(cs.income_online_evening_snacks_qty AS DECIMAL(15,2)) * 10 +
          CAST(cs.income_online_night_qty         AS DECIMAL(15,2)) * 10
        ), 0) as legacy_income
      FROM cash_seals cs
      JOIN daily_reports dr ON cs.report_id = dr.id
      WHERE dr.date LIKE ${likePrefix}`);

    const n = (v: any) => Number(v ?? 0);
    const sr = (salesTotalR as unknown as any[])[0];
    const pr = (purchaseTotalR as unknown as any[])[0];
    const salr = (salaryTotalR as unknown as any[])[0];
    const ssr = (salaryStatutoryR as unknown as any[])[0];
    const expr = (expenseTotalR as unknown as any[])[0];
    const csr = (cashSealR as unknown as any[])[0];
    const csir = (cashSealIncomeR as unknown as any[])[0];
    const cser = (cashSealExpenseR as unknown as any[])[0];

    const psIncome = n(csir?.ps_income);
    const tpIncome = n(csir?.tp_income);
    const legacyIncome = n(csir?.legacy_income);
    const cashSealIncome = psIncome + tpIncome + legacyIncome;

    const bananaExpense   = n(cser?.banana_expense);
    const dahiBharExpense = n(cser?.dahi_bhar_expense);
    const otherExpense    = n(cser?.other_expense);
    const cashSealExpense = bananaExpense + dahiBharExpense + otherExpense;

    const employeePF   = n(ssr?.employee_pf);
    const employerPF   = employeePF;                                              // 12% = 12%
    const employeeESIC = n(ssr?.employee_esic);
    const employerESIC = Math.round((employeeESIC * (3.25 / 0.75)) * 100) / 100; // 3.25% vs 0.75%
    const ptax         = n(ssr?.ptax);
    const lwfTotal     = n(ssr?.lwf);
    const grossWage    = n(ssr?.gross_wage);
    const bonusAmount  = n(ssr?.bonus);
    const epfoTotal    = employeePF + employerPF;
    const esicTotal    = employeeESIC + employerESIC;

    return {
      salesTotal: n(sr?.total),
      salesByClient: (salesByClientR as unknown as any[]).map(r => ({ clientName: r.client_name, total: n(r.total) })),
      purchaseTotal: n(pr?.total),
      purchaseByVendor: (purchaseByVendorR as unknown as any[]).map(r => ({ vendorName: r.vendor_name, total: n(r.total) })),
      purchaseByClient: (purchaseByClientR as unknown as any[]).map(r => ({ clientName: r.client_name, total: n(r.total) })),
      paymentOutAdvanceTotal: n((Array.isArray(poAdvanceR) ? (poAdvanceR as unknown as any[])[0] : poAdvanceR)?.total),
      paymentOutAdvanceByVendor: (poAdvanceByVendorR as unknown as any[]).map(r => ({ vendorName: r.vendor_name, total: n(r.total) })),
      salaryTotal: n(salr?.total),
      salaryByClient: (salaryByClientR as unknown as any[]).map(r => ({ clientName: r.client_name, total: n(r.total) })),
      grossWage,
      employeePF, employerPF, epfoTotal,
      employeeESIC, employerESIC, esicTotal,
      ptax, lwfTotal, bonusAmount,
      expenseTotal: n(expr?.total),
      cashSealIncome,
      psIncome,
      tpIncome,
      legacyIncome,
      cashSealExpense,
      bananaExpense,
      dahiBharExpense,
      otherExpense,
      cashSealTotal: n(csr?.total),
      filteredByClients: hasClients ? clients : [],
    };
  }

  // === CONTRACTORS (client-wise contractor master + monthly meal entries) ===

  async getContractors(): Promise<any[]> {
    const [rows] = await pool.query(
      `SELECT id, vendor_code AS vendorCode, name, client_name AS clientName, mobile, address FROM contractors ORDER BY vendor_code`,
    );
    return rows as unknown as any[];
  }

  async createContractor(data: { vendorCode: string; name: string; clientName: string; mobile?: string; address?: string }): Promise<any> {
    const vendorCode = String(data.vendorCode || '').trim();
    const name = String(data.name || '').trim();
    const clientName = String(data.clientName || '').trim();
    const mobile = String(data.mobile || '').trim();
    const address = String(data.address || '').trim();
    if (!vendorCode || !name) throw new Error('Vendor code and name are required');
    try {
      await pool.execute(
        `INSERT INTO contractors (vendor_code, name, client_name, mobile, address) VALUES (?,?,?,?,?)`,
        [vendorCode, name, clientName, mobile, address],
      );
    } catch (e: any) {
      if (e?.code === 'ER_DUP_ENTRY') throw new Error('This vendor code already exists');
      throw e;
    }
    const [rows]: any = await pool.query(
      `SELECT id, vendor_code AS vendorCode, name, client_name AS clientName, mobile, address FROM contractors WHERE vendor_code = ?`,
      [vendorCode],
    );
    return rows[0];
  }

  async updateContractor(id: number, data: { vendorCode?: string; name?: string; clientName?: string; mobile?: string; address?: string }): Promise<any> {
    const sets: string[] = [];
    const vals: any[] = [];
    if (data.vendorCode !== undefined) { sets.push('vendor_code = ?'); vals.push(String(data.vendorCode).trim()); }
    if (data.name !== undefined) { sets.push('name = ?'); vals.push(String(data.name).trim()); }
    if (data.clientName !== undefined) { sets.push('client_name = ?'); vals.push(String(data.clientName).trim()); }
    if (data.mobile !== undefined) { sets.push('mobile = ?'); vals.push(String(data.mobile).trim()); }
    if (data.address !== undefined) { sets.push('address = ?'); vals.push(String(data.address).trim()); }
    if (sets.length) {
      try {
        await pool.execute(`UPDATE contractors SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
      } catch (e: any) {
        if (e?.code === 'ER_DUP_ENTRY') throw new Error('This vendor code already exists');
        throw e;
      }
    }
    const [rows]: any = await pool.query(
      `SELECT id, vendor_code AS vendorCode, name, client_name AS clientName, mobile, address FROM contractors WHERE id = ?`,
      [id],
    );
    if (!rows[0]) throw new Error('Contractor not found');
    return rows[0];
  }

  async deleteContractor(id: number): Promise<void> {
    await pool.execute(`DELETE FROM contractor_meal_entries WHERE contractor_id = ?`, [id]);
    await pool.execute(`DELETE FROM contractor_contract_bills WHERE contractor_id = ?`, [id]);
    await pool.execute(`DELETE FROM contractors WHERE id = ?`, [id]);
  }

  async getContractorMealEntries(month: number, year: number): Promise<any[]> {
    const [rows] = await pool.query(
      `SELECT e.id, e.entry_date AS entryDate, e.month, e.year, e.contractor_id AS contractorId,
              e.meal_type AS mealType, e.qty, e.bill_no AS billNo, e.rate,
              c.vendor_code AS vendorCode, c.name AS contractorName, c.client_name AS clientName
       FROM contractor_meal_entries e
       JOIN contractors c ON c.id = e.contractor_id
       WHERE e.month = ? AND e.year = ?
       ORDER BY FIELD(e.meal_type,'Breakfast','Lunch','Dinner','Special'), c.vendor_code`,
      [month, year],
    );
    return rows as unknown as any[];
  }

  async getContractorContractBills(month: number, year: number): Promise<any[]> {
    const [rows] = await pool.query(
      `SELECT b.id, b.contractor_id AS contractorId, b.month, b.year,
              b.bill_period AS billPeriod, b.bill_no AS billNo, b.amount,
              c.vendor_code AS vendorCode, c.name AS contractorName, c.client_name AS clientName
       FROM contractor_contract_bills b
       JOIN contractors c ON c.id = b.contractor_id
       WHERE b.month = ? AND b.year = ?
       ORDER BY c.vendor_code`,
      [month, year],
    );
    return rows as unknown as any[];
  }

  async getContractorContractBillYearlySummary(year: number, clientName: string): Promise<{ month: number; contractBill: number }[]> {
    const [rows] = await pool.query(
      `SELECT b.month, COALESCE(SUM(b.amount), 0) AS contractBill
       FROM contractor_contract_bills b
       JOIN contractors c ON c.id = b.contractor_id
       WHERE b.year = ? AND c.client_name = ?
       GROUP BY b.month
       ORDER BY b.month`,
      [year, clientName],
    );
    return (rows as unknown as unknown as any[]).map((row) => ({
      month: Number(row.month),
      contractBill: Number(row.contractBill) || 0,
    }));
  }

  async getContractorInvoiceYearlySummary(year: number, clientName: string): Promise<{ month: number; invoiceTotal: number }[]> {
    const [rows] = await pool.query(
      `SELECT CASE WHEN e.month = 1 THEN 12 ELSE e.month - 1 END AS month,
              ROUND(SUM(e.qty * COALESCE(NULLIF(e.rate, 0),
                CASE e.meal_type WHEN 'Breakfast' THEN 4.6 WHEN 'Special' THEN 26 ELSE 11.6 END)), 2) AS invoiceTotal
       FROM contractor_meal_entries e
       JOIN contractors c ON c.id = e.contractor_id
       WHERE ((e.year = ? AND e.month BETWEEN 2 AND 12) OR (e.year = ? AND e.month = 1))
         AND c.client_name = ?
       GROUP BY CASE WHEN e.month = 1 THEN 12 ELSE e.month - 1 END
       ORDER BY CASE WHEN e.month = 1 THEN 12 ELSE e.month - 1 END`,
      [year, year + 1, clientName],
    );
    return (rows as unknown as unknown as any[]).map((row) => ({
      month: Number(row.month),
      invoiceTotal: Number(row.invoiceTotal) || 0,
    }));
  }

  async saveContractorContractBills(input: {
    month: number;
    year: number;
    rows: { contractorId: number; billPeriod?: string; billNo?: string; amount?: number | string | null }[];
  }): Promise<void> {
    const ids = input.rows.map((row) => Number(row.contractorId));
    if (ids.some((id) => !Number.isInteger(id) || id <= 0)) throw new Error('Invalid contractor in rows');
    if (ids.length) {
      const [found]: any = await pool.query(
        `SELECT id FROM contractors WHERE id IN (${ids.map(() => '?').join(',')})`,
        ids,
      );
      const foundSet = new Set((found as unknown as any[]).map((row) => Number(row.id)));
      for (const id of ids) if (!foundSet.has(id)) throw new Error('Contractor not found');
    }
    for (const row of input.rows) {
      if (row.amount === undefined || row.amount === null || row.amount === '') continue;
      const amount = Number(row.amount);
      if (!Number.isFinite(amount) || amount < 0) throw new Error('Contract bill must be a number 0 or more');
      if (String(row.billPeriod || '').length > 100 || String(row.billNo || '').length > 100) {
        throw new Error('Bill period and bill number must be 100 characters or fewer');
      }
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const row of input.rows) {
        const contractorId = Number(row.contractorId);
        const amount = row.amount === undefined || row.amount === null || row.amount === ''
          ? null
          : Number(row.amount);
        if (amount === null || amount === 0) {
          await conn.execute(
            `DELETE FROM contractor_contract_bills WHERE contractor_id = ? AND month = ? AND year = ?`,
            [contractorId, input.month, input.year],
          );
          continue;
        }
        await conn.execute(
          `INSERT INTO contractor_contract_bills (contractor_id, month, year, bill_period, bill_no, amount)
           VALUES (?,?,?,?,?,?)
           ON DUPLICATE KEY UPDATE bill_period = VALUES(bill_period), bill_no = VALUES(bill_no), amount = VALUES(amount)`,
          [contractorId, input.month, input.year, String(row.billPeriod || '').trim(), String(row.billNo || '').trim(), amount],
        );
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async saveContractorMealEntries(input: {
    entryDate: string; month: number; year: number;
    rows: { contractorId: number; billNo?: string; breakfast?: number | null; lunch?: number | null; dinner?: number | null; special?: number | null }[];
  }): Promise<void> {
    const MEALS = CONTRACTOR_MEALS.map(({ type, key }) => [type, key] as const);

    // Validate everything before touching the database.
    const ids = input.rows.map((r) => Number(r.contractorId)).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length !== input.rows.length) throw new Error('Invalid contractor in rows');
    if (ids.length) {
      const [found]: any = await pool.query(
        `SELECT id FROM contractors WHERE id IN (${ids.map(() => '?').join(',')})`,
        ids,
      );
      const foundSet = new Set((found as unknown as any[]).map((r) => r.id));
      for (const id of ids) if (!foundSet.has(id)) throw new Error('Contractor not found');
    }
    for (const r of input.rows) {
      for (const [, key] of MEALS) {
        const raw = (r as any)[key];
        if (raw === undefined || raw === null || raw === '') continue;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) throw new Error('Quantity must be a number 0 or more');
      }
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const r of input.rows) {
        const contractorId = Number(r.contractorId);
        const billNo = String(r.billNo || '').trim();
        for (const [mealType, key] of MEALS) {
          const raw = (r as any)[key];
          if (key === 'special' && raw === undefined) continue;
          if (raw === undefined || raw === null || raw === '') {
            // no value entered → remove any existing row for this meal
            await conn.execute(
              `DELETE FROM contractor_meal_entries WHERE contractor_id = ? AND month = ? AND year = ? AND meal_type = ?`,
              [contractorId, input.month, input.year, mealType],
            );
            continue;
          }
          const qty = Math.round(Number(raw));
          await conn.execute(
            `INSERT INTO contractor_meal_entries (entry_date, month, year, contractor_id, meal_type, qty, bill_no)
             VALUES (?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE entry_date = VALUES(entry_date), qty = VALUES(qty), bill_no = VALUES(bill_no)`,
            [input.entryDate, input.month, input.year, contractorId, mealType, qty, billNo],
          );
        }
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async getContractorPayments(): Promise<any[]> {
    const [rows] = await pool.query(
      `SELECT p.id, p.contractor_id AS contractorId, p.payment_date AS paymentDate, p.amount, p.note,
              c.vendor_code AS vendorCode, c.name AS contractorName
       FROM contractor_payments p
       JOIN contractors c ON c.id = p.contractor_id
       ORDER BY p.payment_date DESC, p.id DESC`,
    );
    return rows as unknown as any[];
  }

  async createContractorPayment(data: { contractorId: number; paymentDate: string; amount: number; note?: string }): Promise<void> {
    const cid = Number(data.contractorId);
    const amount = Number(data.amount);
    const paymentDate = String(data.paymentDate || '').trim();
    if (!Number.isInteger(cid) || cid <= 0) throw new Error('Contractor required');
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be more than 0');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) throw new Error('Valid date required');
    const [found]: any = await pool.query(`SELECT id FROM contractors WHERE id = ?`, [cid]);
    if (!found.length) throw new Error('Contractor not found');
    await pool.execute(
      `INSERT INTO contractor_payments (contractor_id, payment_date, amount, note) VALUES (?,?,?,?)`,
      [cid, paymentDate, amount, String(data.note || '').trim()],
    );
  }

  async deleteContractorPayment(id: number): Promise<void> {
    await pool.execute(`DELETE FROM contractor_payments WHERE id = ?`, [id]);
  }

  async getContractorBillingSummary(): Promise<any[]> {
    const [rows] = await pool.query(
      `SELECT c.id AS contractorId, c.vendor_code AS vendorCode, c.name, c.client_name AS clientName,
              COALESCE(b.billed, 0) AS billed, COALESCE(b.specialBill, 0) AS specialBill, COALESCE(cb.contractBill, 0) AS contractBill,
              COALESCE(p.received, 0) AS received
       FROM contractors c
       LEFT JOIN (SELECT contractor_id, SUM(qty * COALESCE(NULLIF(rate, 0), CASE meal_type WHEN 'Breakfast' THEN 4.6 WHEN 'Special' THEN 26 ELSE 11.6 END)) AS billed, SUM(CASE WHEN meal_type = 'Special' THEN qty * COALESCE(NULLIF(rate, 0), 26) ELSE 0 END) AS specialBill FROM contractor_meal_entries GROUP BY contractor_id) b
         ON b.contractor_id = c.id
       LEFT JOIN (SELECT contractor_id, SUM(amount) AS contractBill FROM contractor_contract_bills GROUP BY contractor_id) cb
         ON cb.contractor_id = c.id
       LEFT JOIN (SELECT contractor_id, SUM(amount) AS received FROM contractor_payments GROUP BY contractor_id) p
         ON p.contractor_id = c.id
       ORDER BY c.vendor_code`,
    );
    return (rows as unknown as unknown as any[]).map((r) => ({
      ...r,
      billed: Number(r.billed) || 0,
      specialBill: Number(r.specialBill) || 0,
      contractBill: Number(r.contractBill) || 0,
      totalBill: (Number(r.billed) || 0) + (Number(r.contractBill) || 0),
      received: Number(r.received) || 0,
      balance: Math.round((((Number(r.billed) || 0) + (Number(r.contractBill) || 0)) - (Number(r.received) || 0)) * 100) / 100,
    }));
  }

  async getContractorDashboard(year: number, contractorId?: number, month?: number, clientName?: string): Promise<any> {
    const cid = Number(contractorId) || 0;
    const mon = Number(month) || 0;
    const clientStr = String(clientName || '').trim();
    // entry-table filters (e = contractor_meal_entries alias-free, joined with contractors via subselect)
    const cFilter = cid > 0 ? ' AND contractor_id = ?' : '';
    const cArgs = cid > 0 ? [cid] : [];
    const clFilter = clientStr ? ' AND contractor_id IN (SELECT id FROM contractors WHERE client_name = ?)' : '';
    const clArgs = clientStr ? [clientStr] : [];

    // month-wise bill for the year
    const [billRows]: any = await pool.query(
      `SELECT month, SUM(qty * COALESCE(NULLIF(rate, 0), CASE meal_type WHEN 'Breakfast' THEN 4.6 WHEN 'Special' THEN 26 ELSE 11.6 END)) AS billed, SUM(CASE WHEN meal_type = 'Special' THEN qty * COALESCE(NULLIF(rate, 0), 26) ELSE 0 END) AS specialBill FROM contractor_meal_entries WHERE year = ?${cFilter}${clFilter} GROUP BY month`,
      [year, ...cArgs, ...clArgs],
    );
    const [contractBillRows]: any = await pool.query(
      `SELECT month, SUM(amount) AS contractBill FROM contractor_contract_bills WHERE year = ?${cFilter}${clFilter} GROUP BY month`,
      [year, ...cArgs, ...clArgs],
    );
    // month-wise received for the year
    const [payRows]: any = await pool.query(
      `SELECT MONTH(payment_date) AS month, SUM(amount) AS received FROM contractor_payments WHERE YEAR(payment_date) = ?${cFilter}${clFilter} GROUP BY MONTH(payment_date)`,
      [year, ...cArgs, ...clArgs],
    );
    const monthly = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      const billed = Number(billRows.find((r: any) => Number(r.month) === m)?.billed) || 0;
      const contractBill = Number(contractBillRows.find((r: any) => Number(r.month) === m)?.contractBill) || 0;
      const received = Number(payRows.find((r: any) => Number(r.month) === m)?.received) || 0;
      const totalBill = billed + contractBill;
      return {
        month: m,
        billed: Math.round(billed * 100) / 100,
        specialBill: Number(billRows.find((r: any) => Number(r.month) === m)?.specialBill) || 0,
        contractBill: Math.round(contractBill * 100) / 100,
        totalBill: Math.round(totalBill * 100) / 100,
        received: Math.round(received * 100) / 100,
        balance: Math.round((totalBill - received) * 100) / 100,
      };
    });

    // year-wise totals (all years, for year-over-year graph)
    const [yBill]: any = await pool.query(
      `SELECT year, SUM(qty * COALESCE(NULLIF(rate, 0), CASE meal_type WHEN 'Breakfast' THEN 4.6 WHEN 'Special' THEN 26 ELSE 11.6 END)) AS billed, SUM(CASE WHEN meal_type = 'Special' THEN qty * COALESCE(NULLIF(rate, 0), 26) ELSE 0 END) AS specialBill FROM contractor_meal_entries WHERE 1=1${cFilter}${clFilter} GROUP BY year ORDER BY year`,
      [...cArgs, ...clArgs],
    );
    const [yContractBill]: any = await pool.query(
      `SELECT year, SUM(amount) AS contractBill FROM contractor_contract_bills WHERE 1=1${cFilter}${clFilter} GROUP BY year ORDER BY year`,
      [...cArgs, ...clArgs],
    );
    const [yPay]: any = await pool.query(
      `SELECT YEAR(payment_date) AS year, SUM(amount) AS received FROM contractor_payments WHERE 1=1${cFilter}${clFilter} GROUP BY YEAR(payment_date) ORDER BY year`,
      [...cArgs, ...clArgs],
    );
    const yearSet = new Set<number>([
      ...yBill.map((r: any) => Number(r.year)),
      ...yContractBill.map((r: any) => Number(r.year)),
      ...yPay.map((r: any) => Number(r.year)),
    ]);
    const yearly = Array.from(yearSet).sort().map((y) => {
      const billed = Number(yBill.find((r: any) => Number(r.year) === y)?.billed) || 0;
      const contractBill = Number(yContractBill.find((r: any) => Number(r.year) === y)?.contractBill) || 0;
      const received = Number(yPay.find((r: any) => Number(r.year) === y)?.received) || 0;
      const totalBill = billed + contractBill;
      return {
        year: y,
        billed: Math.round(billed * 100) / 100,
        specialBill: Number(yBill.find((r: any) => Number(r.year) === y)?.specialBill) || 0,
        contractBill: Math.round(contractBill * 100) / 100,
        totalBill: Math.round(totalBill * 100) / 100,
        received: Math.round(received * 100) / 100,
        balance: Math.round((totalBill - received) * 100) / 100,
      };
    });

    // contractor-wise for the selected year
    const mBillFilter = mon > 0 ? ' AND month = ?' : '';
    const mPayFilter = mon > 0 ? ' AND MONTH(payment_date) = ?' : '';
    const where: string[] = [];
    const whereArgs: any[] = [];
    if (cid > 0) { where.push('c.id = ?'); whereArgs.push(cid); }
    if (clientStr) { where.push('c.client_name = ?'); whereArgs.push(clientStr); }
    const [cRows]: any = await pool.query(
      `SELECT c.id AS contractorId, c.vendor_code AS vendorCode, c.name, c.client_name AS clientName,
              COALESCE(b.billed, 0) AS billed, COALESCE(b.specialBill, 0) AS specialBill, COALESCE(cb.contractBill, 0) AS contractBill,
              COALESCE(p.received, 0) AS received, COALESCE(b.billNo, '') AS billNo,
              COALESCE(cb.billPeriod, '') AS contractBillPeriod, COALESCE(cb.billNo, '') AS contractBillNo
       FROM contractors c
       LEFT JOIN (SELECT contractor_id, SUM(qty * COALESCE(NULLIF(rate, 0), CASE meal_type WHEN 'Breakfast' THEN 4.6 WHEN 'Special' THEN 26 ELSE 11.6 END)) AS billed, SUM(CASE WHEN meal_type = 'Special' THEN qty * COALESCE(NULLIF(rate, 0), 26) ELSE 0 END) AS specialBill, GROUP_CONCAT(DISTINCT NULLIF(bill_no, '') ORDER BY month SEPARATOR ', ') AS billNo FROM contractor_meal_entries WHERE year = ?${mBillFilter} GROUP BY contractor_id) b ON b.contractor_id = c.id
       LEFT JOIN (SELECT contractor_id, SUM(amount) AS contractBill, GROUP_CONCAT(DISTINCT NULLIF(bill_period, '') ORDER BY month SEPARATOR ', ') AS billPeriod, GROUP_CONCAT(DISTINCT NULLIF(bill_no, '') ORDER BY month SEPARATOR ', ') AS billNo FROM contractor_contract_bills WHERE year = ?${mBillFilter} GROUP BY contractor_id) cb ON cb.contractor_id = c.id
       LEFT JOIN (SELECT contractor_id, SUM(amount) AS received FROM contractor_payments WHERE YEAR(payment_date) = ?${mPayFilter} GROUP BY contractor_id) p ON p.contractor_id = c.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY c.vendor_code`,
      [year, ...(mon > 0 ? [mon] : []), year, ...(mon > 0 ? [mon] : []), year, ...(mon > 0 ? [mon] : []), ...whereArgs],
    );
    const contractors = (cRows as unknown as any[]).map((r) => {
      const billed = Number(r.billed) || 0;
      const contractBill = Number(r.contractBill) || 0;
      const received = Number(r.received) || 0;
      const totalBill = billed + contractBill;
      return {
        ...r,
        billed: Math.round(billed * 100) / 100,
        specialBill: Number(r.specialBill) || 0,
        contractBill: Math.round(contractBill * 100) / 100,
        totalBill: Math.round(totalBill * 100) / 100,
        received: Math.round(received * 100) / 100,
        balance: Math.round((totalBill - received) * 100) / 100,
      };
    });

    return { monthly, yearly, contractors };
  }

 async setContractorMealRates(contractorId: number, month: number, year: number, rates: Record<string, number>): Promise<void> {
    const [found]: any = await pool.query(`SELECT id FROM contractors WHERE id = ?`, [contractorId]);
    if (!found.length) throw new Error('Contractor not found');
    for (const { type: mealType } of CONTRACTOR_MEALS) {
      const r = Number(rates?.[mealType]);
      if (!Number.isFinite(r) || r < 0) continue;
      await pool.execute(
        `UPDATE contractor_meal_entries SET rate = ? WHERE contractor_id = ? AND month = ? AND year = ? AND meal_type = ?`,
        [r, contractorId, month, year, mealType],
      );
    }
  }
} // <--- Class ka closing bracket

export const storage = new DatabaseStorage(); // <--- Export statement
