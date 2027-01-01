import { mysqlTable, varchar, text, longtext, int, bigint, decimal, date, datetime, timestamp, boolean, json, index, uniqueIndex } from "drizzle-orm/mysql-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import { relations, sql } from "drizzle-orm";
import type { ClientBranch } from "./client-offices";
import { permissionKeySchema } from "./permissions";

// === TABLE DEFINITIONS ===

// Stores the header information for each day's report
export const dailyReports = mysqlTable("daily_reports", {
  id: int("id").autoincrement().primaryKey(),
  reportNumber: int("report_number"), // Auto-incrementing report number
  date: date("date", { mode: "string" }).notNull().unique(), // One report per day
  openingBalance: decimal("opening_balance", { precision: 10, scale: 2 }).default("0").notNull(),
  receivedAmount: decimal("received_amount", { precision: 10, scale: 2 }).default("0").notNull(),
  giveByWahid: decimal("give_by_wahid", { precision: 10, scale: 2 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Stores predefined vegetable names for selection
export const vegetableItems = mysqlTable("vegetable_items", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull().unique(),
});

// Stores individual line items (both fixed and vegetable)
export const expenseItems = mysqlTable("expense_items", {
  id: int("id").autoincrement().primaryKey(),
  reportId: int("report_id").notNull().references(() => dailyReports.id, { onDelete: 'cascade' }),
  category: text("category").notNull(), // 'fixed' | 'vegetable'
  description: text("description").notNull(),
  uom: text("uom").notNull(), // Unit of Measure (Kg, Pcs, etc.)
  qty: decimal("qty", { precision: 10, scale: 2 }).default("0"),
  rate: decimal("rate", { precision: 10, scale: 2 }).default("0"),
  amount: decimal("amount", { precision: 10, scale: 2 }).default("0"),
});

// Stores the date-effective Banana expense rate schedule (admin-editable).
// Each Cash Seal is priced with the rate in effect on that seal's date.
export const bananaRates = mysqlTable("banana_rates", {
  id: int("id").autoincrement().primaryKey(),
  effectiveDate: varchar("effective_date", { length: 10 }).notNull().unique(), // YYYY-MM-DD
  rate: decimal("rate", { precision: 10, scale: 2 }).notNull(),
});
export const insertBananaRateSchema = createInsertSchema(bananaRates).omit({ id: true });
export type InsertBananaRate = z.infer<typeof insertBananaRateSchema>;
export type BananaRate = typeof bananaRates.$inferSelect;

// Fixed Asset Management — canteen fixed asset registry with QR tag printing
export const fixedAssets = mysqlTable("fixed_assets", {
  id: int("id").autoincrement().primaryKey(),
  assetTag: varchar("asset_tag", { length: 100 }).notNull().unique(),
  name: varchar("name", { length: 255 }).notNull(),
  purchaseDate: varchar("purchase_date", { length: 10 }).notNull(), // YYYY-MM-DD
  vendor: varchar("vendor", { length: 255 }).default(""),
  category: varchar("category", { length: 100 }).default(""),
  location: varchar("location", { length: 200 }).default(""),
  cost: decimal("cost", { precision: 12, scale: 2 }).default("0"),
  depreciationPercent: decimal("depreciation_percent", { precision: 5, scale: 2 }).default("0"),
  status: varchar("status", { length: 30 }).default("Active"),
  createdAt: timestamp("created_at").defaultNow(),
});
export const insertFixedAssetSchema = createInsertSchema(fixedAssets).omit({ id: true, createdAt: true });
export type InsertFixedAsset = z.infer<typeof insertFixedAssetSchema>;
export type FixedAsset = typeof fixedAssets.$inferSelect;

// Editable dropdown options (categories & locations) for Fixed Asset Management
export const fixedAssetOptions = mysqlTable("fixed_asset_options", {
  id: int("id").autoincrement().primaryKey(),
  optionType: varchar("option_type", { length: 20 }).notNull(), // 'category' | 'location'
  name: varchar("name", { length: 200 }).notNull(),
});
export type FixedAssetOption = typeof fixedAssetOptions.$inferSelect;

// Stores cash seal (income vs expense) per day
export const cashSeals = mysqlTable("cash_seals", {
  id: int("id").autoincrement().primaryKey(),
  serialNumber: int("serial_number"),
  reportId: int("report_id").notNull().references(() => dailyReports.id, { onDelete: 'cascade' }),
  incomeMorningQty: decimal("income_morning_qty", { precision: 10, scale: 2 }).default("0"),
  incomeLunchQty: decimal("income_lunch_qty", { precision: 10, scale: 2 }).default("0"),
  incomeEveningQty: decimal("income_evening_qty", { precision: 10, scale: 2 }).default("0"),
  incomeNightQty: decimal("income_night_qty", { precision: 10, scale: 2 }).default("0"),
  incomeNonVegRate: decimal("income_non_veg_rate", { precision: 10, scale: 2 }).default("0"),
  incomeNonVegQty: decimal("income_non_veg_qty", { precision: 10, scale: 2 }).default("0"),
  incomeVegRate: decimal("income_veg_rate", { precision: 10, scale: 2 }).default("0"),
  incomeVegQty: decimal("income_veg_qty", { precision: 10, scale: 2 }).default("0"),
  incomeMorningCashRate: decimal("income_morning_cash_rate", { precision: 10, scale: 2 }).default("0"),
  incomeMorningCashQty: decimal("income_morning_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeEveningCashRate: decimal("income_evening_cash_rate", { precision: 10, scale: 2 }).default("0"),
  incomeEveningCashQty: decimal("income_evening_cash_qty", { precision: 10, scale: 2 }).default("0"),
  expenseBananaQty: decimal("expense_banana_qty", { precision: 10, scale: 2 }).default("0"),
  expenseDahiBharQty: decimal("expense_dahi_bhar_qty", { precision: 10, scale: 2 }).default("0"),
  expenseDahiBharRate: decimal("expense_dahi_bhar_rate", { precision: 10, scale: 2 }).default("0"),
  expenseOtherAmount: decimal("expense_other_amount", { precision: 10, scale: 2 }).default("0"),
  totalGivenToAkbarAli: decimal("total_given_to_akbar_ali", { precision: 10, scale: 2 }).default("0"),
  incomeOnlineBreakfastQty: decimal("income_online_breakfast_qty", { precision: 10, scale: 2 }).default("0"),
  incomeOnlineLunchQty: decimal("income_online_lunch_qty", { precision: 10, scale: 2 }).default("0"),
  incomeOnlineEveningSnacksQty: decimal("income_online_evening_snacks_qty", { precision: 10, scale: 2 }).default("0"),
  incomeOnlineNightQty: decimal("income_online_night_qty", { precision: 10, scale: 2 }).default("0"),
  // Permanent Staff - Cash
  incomePsBreakfastCashQty: decimal("income_ps_breakfast_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsLunchCashQty: decimal("income_ps_lunch_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsEveningCashQty: decimal("income_ps_evening_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsNightCashQty: decimal("income_ps_night_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsRechargeRate: decimal("income_ps_recharge_rate", { precision: 10, scale: 2 }).default("0"),
  incomePsRechargeCashQty: decimal("income_ps_recharge_cash_qty", { precision: 10, scale: 2 }).default("0"),
  // Permanent Staff - Online
  incomePsBreakfastOnlineQty: decimal("income_ps_breakfast_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsLunchOnlineQty: decimal("income_ps_lunch_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsEveningOnlineQty: decimal("income_ps_evening_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsNightOnlineQty: decimal("income_ps_night_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomePsRechargeOnlineQty: decimal("income_ps_recharge_online_qty", { precision: 10, scale: 2 }).default("0"),
  // Third Party - Cash
  incomeTpBreakfastCashQty: decimal("income_tp_breakfast_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchVegCashQty: decimal("income_tp_lunch_veg_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchNvRate: decimal("income_tp_lunch_nv_rate", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchNvCashQty: decimal("income_tp_lunch_nv_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchEggCashQty: decimal("income_tp_lunch_egg_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchFishCashQty: decimal("income_tp_lunch_fish_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchChickenCashQty: decimal("income_tp_lunch_chicken_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchOutsideCashQty: decimal("income_tp_lunch_outside_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpEveningCashQty: decimal("income_tp_evening_cash_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpNightCashQty: decimal("income_tp_night_cash_qty", { precision: 10, scale: 2 }).default("0"),
  // Third Party - Online
  incomeTpBreakfastOnlineQty: decimal("income_tp_breakfast_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchVegOnlineQty: decimal("income_tp_lunch_veg_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchNvOnlineQty: decimal("income_tp_lunch_nv_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchEggOnlineQty: decimal("income_tp_lunch_egg_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchFishOnlineQty: decimal("income_tp_lunch_fish_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchChickenOnlineQty: decimal("income_tp_lunch_chicken_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpLunchOutsideOnlineQty: decimal("income_tp_lunch_outside_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpEveningOnlineQty: decimal("income_tp_evening_online_qty", { precision: 10, scale: 2 }).default("0"),
  incomeTpNightOnlineQty: decimal("income_tp_night_online_qty", { precision: 10, scale: 2 }).default("0"),
  putDays: int("put_days").default(0),
});

// Daily Inventory records
export const dailyInventory = mysqlTable("daily_inventory", {
  id: int("id").autoincrement().primaryKey(),
  serialNumber: int("serial_number"),
  date: date("date", { mode: "string" }).notNull().unique(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Kitchen stock items for daily inventory
export const kitchenStockItems = mysqlTable("kitchen_stock_items", {
  id: int("id").autoincrement().primaryKey(),
  inventoryId: int("inventory_id").notNull().references(() => dailyInventory.id, { onDelete: 'cascade' }),
  name: text("name").notNull(),
  unit: text("unit").notNull(),
  open: decimal("open", { precision: 10, scale: 2 }).default("0"),
  used: decimal("used", { precision: 10, scale: 2 }).default("0"),
  balance: decimal("balance", { precision: 10, scale: 2 }).default("0"),
  remarks: varchar("remarks", { length: 500 }).default(""),
});

// Biscuit items for daily inventory
export const biscuitItems = mysqlTable("biscuit_items", {
  id: int("id").autoincrement().primaryKey(),
  inventoryId: int("inventory_id").notNull().references(() => dailyInventory.id, { onDelete: 'cascade' }),
  name: text("name").notNull(),
  expDate: varchar("exp_date", { length: 500 }).default(""),
  brand: varchar("brand", { length: 500 }).default(""),
  given: decimal("given", { precision: 10, scale: 2 }).default("0"),
  used: decimal("used", { precision: 10, scale: 2 }).default("0"),
  balance: decimal("balance", { precision: 10, scale: 2 }).default("0"),
});

// Client names for menu manager
export const clientNames = mysqlTable("client_names", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull().unique(),
  address: varchar("address", { length: 500 }).default(""),
  gstNo: varchar("gst_no", { length: 500 }).default(""),
  branches: json("branches").$type<ClientBranch[]>(),
  stateName: varchar("state_name", { length: 100 }).default(""),
  stateCode: varchar("state_code", { length: 10 }).default(""),
  clientCode: varchar("client_code", { length: 100 }).default(""),
  agreementValidTill: date("agreement_valid_till", { mode: "string" }),
  attendanceLat: decimal("attendance_lat", { precision: 10, scale: 7 }),
  attendanceLng: decimal("attendance_lng", { precision: 10, scale: 7 }),
  attendanceRadius: int("attendance_radius").default(200),
});

export const clientItemRateHistory = mysqlTable("client_item_rate_history", {
  id: int("id").autoincrement().primaryKey(),
  clientId: int("client_id").notNull(),
  itemId: int("item_id").notNull(),
  rate: decimal("rate", { precision: 12, scale: 3 }).notNull(),
  effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, table => ({
  clientItemEffective: uniqueIndex("uq_client_item_effective").on(table.clientId, table.itemId, table.effectiveFrom),
  lookup: index("idx_client_item_effective_lookup").on(table.clientId, table.itemId, table.effectiveFrom),
}));

// Saved menus
export const savedMenus = mysqlTable("saved_menus", {
  id: int("id").autoincrement().primaryKey(),
  clientName: text("client_name").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  menuData: text("menu_data").notNull(), // JSON string of cell values
  createdAt: timestamp("created_at").defaultNow(),
});

// Purchase requests
export const purchaseRequests = mysqlTable("purchase_requests", {
  id: int("id").autoincrement().primaryKey(),
  serialNumber: int("serial_number"),
  prCode: varchar("pr_code", { length: 50 }),
  clientName: text("client_name").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  status: varchar("status", { length: 500 }).notNull().default("pending"),
  invoiced: int("invoiced").default(0),
  createdBy: text("created_by"),
  approvedBy: text("approved_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Purchase request line items
export const purchaseRequestItems = mysqlTable("purchase_request_items", {
  id: int("id").autoincrement().primaryKey(),
  requestId: int("request_id").notNull().references(() => purchaseRequests.id, { onDelete: 'cascade' }),
  itemName: text("item_name").notNull(),
  uom: text("uom").notNull(),
  requestQty: decimal("request_qty", { precision: 10, scale: 2 }).default("0"),
  approveQty: decimal("approve_qty", { precision: 10, scale: 2 }),
  approved: boolean("approved").notNull().default(false),
});

// Vendors
export const vendors = mysqlTable("vendors", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull().unique(),
  phone: varchar("phone", { length: 500 }).default(""),
  address: varchar("address", { length: 500 }).default(""),
  gstNo: varchar("gst_no", { length: 500 }).default(""),
  linkedClients: text("linked_clients"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const vendorPaymentDetails = mysqlTable("vendor_payment_details", {
  vendorId: int("vendor_id").primaryKey().references(() => vendors.id, { onDelete: "cascade" }),
  bankName: varchar("bank_name", { length: 255 }).notNull().default(""),
  accountNo: varchar("account_no", { length: 100 }).notNull().default(""),
  ifscCode: varchar("ifsc_code", { length: 20 }).notNull().default(""),
  branch: varchar("branch", { length: 255 }).notNull().default(""),
  upiId: varchar("upi_id", { length: 255 }).notNull().default(""),
  qrImage: longtext("qr_image").notNull(),
});

// Purchase invoices
export const purchaseInvoices = mysqlTable("purchase_invoices", {
  id: int("id").autoincrement().primaryKey(),
  serialNumber: int("serial_number"),
  djInvoiceNo: varchar("dj_invoice_no", { length: 20 }),
  purchaseRequestId: int("purchase_request_id").references(() => purchaseRequests.id),
  clientName: text("client_name").notNull(),
  vendorName: text("vendor_name").notNull(),
  vendorInvoiceNo: varchar("vendor_invoice_no", { length: 500 }).notNull().default(""),
  date: date("date", { mode: "string" }).notNull(),
  totalAmount: decimal("total_amount", { precision: 12, scale: 2 }).default("0"),
  totalGst: decimal("total_gst", { precision: 12, scale: 2 }).default("0"),
  grandTotal: decimal("grand_total", { precision: 12, scale: 2 }).default("0"),
  paymentGiven: boolean("payment_given").default(false).notNull(),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Purchase invoice payment records (partial payments)
export const purchaseInvoicePayments = mysqlTable("purchase_invoice_payments", {
  id: int("id").autoincrement().primaryKey(),
  invoiceId: int("invoice_id").notNull().references(() => purchaseInvoices.id, { onDelete: 'cascade' }),
  paymentDate: varchar("payment_date", { length: 10 }).notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
  notes: varchar("notes", { length: 500 }),
  createdAt: timestamp("created_at").defaultNow(),
});

// Purchase invoice line items
export const purchaseInvoiceItems = mysqlTable("purchase_invoice_items", {
  id: int("id").autoincrement().primaryKey(),
  invoiceId: int("invoice_id").notNull().references(() => purchaseInvoices.id, { onDelete: 'cascade' }),
  itemName: text("item_name").notNull(),
  uom: text("uom").notNull(),
  qty: decimal("qty", { precision: 10, scale: 2 }).default("0"),
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).default("0"),
  totalPrice: decimal("total_price", { precision: 12, scale: 2 }).default("0"),
  gstRate: decimal("gst_rate", { precision: 5, scale: 2 }).default("0"),
  gstAmount: decimal("gst_amount", { precision: 12, scale: 2 }).default("0"),
  netAmount: decimal("net_amount", { precision: 12, scale: 2 }).default("0"),
  mfgDate: varchar("mfg_date", { length: 10 }),
  expiryDate: varchar("expiry_date", { length: 10 }),
});

// Tax invoices (GST format)
export const taxInvoices = mysqlTable("tax_invoices", {
  id: int("id").autoincrement().primaryKey(),
  invoiceNumber: varchar("invoice_number", { length: 50 }).notNull(),
  invoiceDate: varchar("invoice_date", { length: 10 }).notNull(),
  poNumber: varchar("po_number", { length: 500 }).default(""),
  poDate: varchar("po_date", { length: 255 }).default(""),
  vendorCode: varchar("vendor_code", { length: 50 }).default(""),
  billToName: varchar("bill_to_name", { length: 255 }).notNull(),
  billToAddress: text("bill_to_address"),
  placeOfSupply: varchar("place_of_supply", { length: 100 }).default(""),
  billToGstin: varchar("bill_to_gstin", { length: 30 }).default(""),
  shipToName: varchar("ship_to_name", { length: 255 }).default(""),
  shipToAddress: text("ship_to_address"),
  notes: text("notes"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Tax invoice line items
export const taxInvoiceItems = mysqlTable("tax_invoice_items", {
  id: int("id").autoincrement().primaryKey(),
  invoiceId: int("invoice_id").notNull().references(() => taxInvoices.id, { onDelete: 'cascade' }),
  itemName: varchar("item_name", { length: 255 }).notNull(),
  description: text("description"),
  hsn: varchar("hsn", { length: 20 }).default(""),
  quantity: decimal("quantity", { precision: 12, scale: 2 }).default("0"),
  uom: varchar("uom", { length: 30 }).default(""),
  rate: decimal("rate", { precision: 12, scale: 2 }).default("0"),
  igstPercent: decimal("igst_percent", { precision: 5, scale: 2 }).default("0"),
});

// Item Master - unified item database
export const itemMaster = mysqlTable("item_master", {
  id: int("id").autoincrement().primaryKey(),
  itemName: varchar("item_name", { length: 255 }).notNull().unique(),
  uom: varchar("uom", { length: 500 }).notNull().default("Kg"),
  rate: decimal("rate", { precision: 10, scale: 2 }).default("0"),
  hsnCode: varchar("hsn_code", { length: 500 }).notNull().default(""),
  gstPercent: decimal("gst_percent", { precision: 5, scale: 2 }).default("0"),
  itemType: varchar("item_type", { length: 500 }).notNull().default("purchase"),
  itemCategory: varchar("item_category", { length: 500 }).notNull().default("General"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const whatsappItemAliases = mysqlTable("whatsapp_item_aliases", {
  aliasKey: varchar("alias_key", { length: 64 }).primaryKey(),
  itemId: int("item_id").notNull().references(() => itemMaster.id, { onDelete: "cascade" }),
});

// === SALARY & PAYROLL TABLES ===

// Employee Master
export const employees = mysqlTable("employees", {
  id: int("id").autoincrement().primaryKey(),
  employeeCode: varchar("employee_code", { length: 255 }).notNull().unique(),
  name: text("name").notNull(),
  fatherName: varchar("father_name", { length: 500 }).default(""),
  designation: varchar("designation", { length: 500 }).default(""),
  department: varchar("department", { length: 500 }).default(""),
  clientName: text("client_name").notNull(),
  esicNo: varchar("esic_no", { length: 500 }).default(""),
  pfNo: varchar("pf_no", { length: 500 }).default(""),
  uanNo: varchar("uan_no", { length: 500 }).default(""),
  aadhaarNo: varchar("aadhaar_no", { length: 500 }).default(""),
  panNo: varchar("pan_no", { length: 500 }).default(""),
  bankName: varchar("bank_name", { length: 500 }).default(""),
  accountNo: varchar("account_no", { length: 500 }).default(""),
  ifscCode: varchar("ifsc_code", { length: 500 }).default(""),
  dailyRate: decimal("daily_rate", { precision: 10, scale: 2 }).default("0"),
  fixedHra: decimal("fixed_hra", { precision: 10, scale: 2 }).default("0"),
  daAmount: decimal("da_amount", { precision: 10, scale: 2 }).default("0"),
  gender: varchar("gender", { length: 500 }).default("Male"),
  
  // -- NAYE COLUMNS --
  maritalStatus: varchar("marital_status", { length: 50 }),
  religion: varchar("religion", { length: 100 }), 
  email: varchar("email", { length: 255 }),
  
  dob: date("dob", { mode: "string" }),
  address: varchar("address", { length: 500 }).default(""),
  permanentAddress: varchar("permanent_address", { length: 500 }).default(""),
  localAddress: varchar("local_address", { length: 500 }).default(""),
  skills: varchar("skills", { length: 500 }).default(""),
  joiningDate: date("joining_date", { mode: "string" }),
  leavingDate: date("leaving_date", { mode: "string" }),
  leavingReason: varchar("leaving_reason", { length: 500 }).default(""),
  mobile: varchar("mobile", { length: 500 }).default(""),
  weeklyOffDay: varchar("weekly_off_day", { length: 50 }).default(""),
  identificationMarks: varchar("identification_marks", { length: 500 }).default(""),
  isActive: boolean("is_active").notNull().default(true),
  faceDescriptor: text("face_descriptor"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const employeePhotos = mysqlTable("employee_photos", {
  employeeId: int("employee_id").primaryKey().references(() => employees.id, { onDelete: "cascade" }),
  photoData: longtext("photo_data").notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Attendance / Muster Roll (Form XVI)
export const attendance = mysqlTable("attendance", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: text("client_name").notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  day1: text("day1"), day2: text("day2"), day3: text("day3"), day4: text("day4"), day5: text("day5"),
  day6: text("day6"), day7: text("day7"), day8: text("day8"), day9: text("day9"), day10: text("day10"),
  day11: text("day11"), day12: text("day12"), day13: text("day13"), day14: text("day14"), day15: text("day15"),
  day16: text("day16"), day17: text("day17"), day18: text("day18"), day19: text("day19"), day20: text("day20"),
  day21: text("day21"), day22: text("day22"), day23: text("day23"), day24: text("day24"), day25: text("day25"),
  day26: text("day26"), day27: text("day27"), day28: text("day28"), day29: text("day29"), day30: text("day30"),
  day31: text("day31"),
  totalPresent: decimal("total_present", { precision: 5, scale: 1 }).default("0"),
  totalAbsent: decimal("total_absent", { precision: 5, scale: 1 }).default("0"),
  overtimeHours: decimal("overtime_hours", { precision: 6, scale: 2 }).default("0"),
  remarks: varchar("remarks", { length: 500 }).default(""),
  createdAt: timestamp("created_at").defaultNow(),
});

// Salary Records / Register of Wages (Form XVII)
export const salaryRecords = mysqlTable("salary_records", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: text("client_name").notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  daysWorked: decimal("days_worked", { precision: 5, scale: 1 }).default("0"),
  basicWage: decimal("basic_wage", { precision: 12, scale: 2 }).default("0"),
  da: decimal("da", { precision: 12, scale: 2 }).default("0"),
  hra: decimal("hra", { precision: 12, scale: 2 }).default("0"),
  otherAllowance: decimal("other_allowance", { precision: 12, scale: 2 }).default("0"),
  grossWage: decimal("gross_wage", { precision: 12, scale: 2 }).default("0"),
  pfDeduction: decimal("pf_deduction", { precision: 12, scale: 2 }).default("0"),
  esicDeduction: decimal("esic_deduction", { precision: 12, scale: 2 }).default("0"),
  professionalTax: decimal("professional_tax", { precision: 12, scale: 2 }).default("0"),
  advanceDeduction: decimal("advance_deduction", { precision: 12, scale: 2 }).default("0"),
  fineDeduction: decimal("fine_deduction", { precision: 12, scale: 2 }).default("0"),
  lwf: decimal("lwf", { precision: 12, scale: 2 }).default("0"),
  otherDeduction: decimal("other_deduction", { precision: 12, scale: 2 }).default("0"),
  totalDeduction: decimal("total_deduction", { precision: 12, scale: 2 }).default("0"),
  netPay: decimal("net_pay", { precision: 12, scale: 2 }).default("0"),
  overtimeHours: decimal("overtime_hours", { precision: 6, scale: 2 }).default("0"),
  overtimeRate: decimal("overtime_rate", { precision: 10, scale: 2 }).default("0"),
  overtimeAmount: decimal("overtime_amount", { precision: 12, scale: 2 }).default("0"),
  paymentMode: varchar("payment_mode", { length: 500 }).default("Bank Transfer"),
  paidOn: datetime("paid_on", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow(),
});

// Register of Fines (Form XXI)
export const fines = mysqlTable("fines", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: text("client_name").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).default("0"),
  reason: varchar("reason", { length: 500 }).default(""),
  realized: boolean("realized").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

// Register of Advances (Form XXII)
export const advances = mysqlTable("advances", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: text("client_name").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).default("0"),
  purpose: varchar("purpose", { length: 500 }).default(""),
  installments: int("installments").default(1),
  recoveredAmount: decimal("recovered_amount", { precision: 10, scale: 2 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Register of Overtime (Form XXIII)
export const overtimeRegister = mysqlTable("overtime_register", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: text("client_name").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  normalHours: decimal("normal_hours", { precision: 5, scale: 2 }).default("8"),
  overtimeHours: decimal("overtime_hours", { precision: 5, scale: 2 }).default("0"),
  overtimeRate: decimal("overtime_rate", { precision: 10, scale: 2 }).default("0"),
  overtimeAmount: decimal("overtime_amount", { precision: 12, scale: 2 }).default("0"),
  paidDate: date("paid_date", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow(),
});

// Register of Deductions for Damage or Loss (Form XX)
export const damageDeductions = mysqlTable("damage_deductions", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: text("client_name").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).default("0"),
  description: varchar("description", { length: 500 }).default(""),
  createdAt: timestamp("created_at").defaultNow(),
});

// Register of Leave With Wages (Form No. 15)
export const leaveWithWages = mysqlTable("leave_with_wages", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: text("client_name").notNull(),
  calendarYear: int("calendar_year").notNull(),
  daysLeaveEarned: decimal("days_leave_earned", { precision: 6, scale: 1 }).default("0"),
  daysLeaveBroughtForward: decimal("days_leave_brought_forward", { precision: 6, scale: 1 }).default("0"),
  layOffDays: decimal("lay_off_days", { precision: 6, scale: 1 }).default("0"),
  maternityLeaveDays: decimal("maternity_leave_days", { precision: 6, scale: 1 }).default("0"),
  leaveEarned: decimal("leave_earned", { precision: 6, scale: 1 }).default("0"),
  leaveEnjoyed: decimal("leave_enjoyed", { precision: 6, scale: 1 }).default("0"),
  otherAbsenceDays: decimal("other_absence_days", { precision: 6, scale: 1 }).default("0"),
  actualDaysWorked: decimal("actual_days_worked", { precision: 6, scale: 1 }).default("0"),
  leaveAllowedDate: varchar("leave_allowed_date", { length: 500 }).default("NA"),
  leaveAllowedDays: varchar("leave_allowed_days", { length: 500 }).default("NA"),
  rateOfWagesRs: decimal("rate_of_wages_rs", { precision: 10, scale: 2 }).default("0"),
  rateOfWagesP: decimal("rate_of_wages_p", { precision: 4, scale: 0 }).default("0"),
  amountOfWagesRs: decimal("amount_of_wages_rs", { precision: 10, scale: 2 }).default("0"),
  amountOfWagesP: decimal("amount_of_wages_p", { precision: 4, scale: 0 }).default("0"),
  dateOfPayment: varchar("date_of_payment", { length: 500 }).default(""),
  remarks: varchar("remarks", { length: 500 }).default(""),
  createdAt: timestamp("created_at").defaultNow(),
});

export const employeeWageRates = mysqlTable("employee_wage_rates", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  calendarYear: int("calendar_year").notNull(),
  dailyRate: decimal("daily_rate", { precision: 10, scale: 2 }).notNull().default("0"),
  effectiveFrom: varchar("effective_from", { length: 500 }).default(""),
  remarks: varchar("remarks", { length: 500 }).default(""),
  createdAt: timestamp("created_at").defaultNow(),
});

export const skillWageRates = mysqlTable("skill_wage_rates", {
  id: int("id").autoincrement().primaryKey(),
  stateName: varchar("state_name", { length: 100 }).notNull().default(""),
  skillCategory: text("skill_category").notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  dailyRate: decimal("daily_rate", { precision: 10, scale: 2 }).notNull().default("0"),
  remarks: varchar("remarks", { length: 500 }).default(""),
  createdAt: timestamp("created_at").defaultNow(),
});

// Saved item names for autocomplete in purchase requests and menus
export const savedItemNames = mysqlTable("saved_item_names", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull().unique(),
  source: varchar("source", { length: 500 }).notNull().default("purchase"),
  categoryId: int("category_id"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Custom menu items added per category in the Menu Manager (persisted, editable).
export const menuCategoryItems = mysqlTable("menu_category_items", {
  id: int("id").autoincrement().primaryKey(),
  categoryName: varchar("category_name", { length: 100 }).notNull(),
  itemName: varchar("item_name", { length: 200 }).notNull(),
});

// Users table for authentication
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  username: varchar("username", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull(),
  role: varchar("role", { length: 500 }).notNull().default("user"),
  clientName: text("client_name"),
  permissions: json("permissions").$type<string[]>().notNull().default([]),
  employeeId: int("employee_id"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export const mealDiners = mysqlTable("meal_diners", {
  id: int("id").autoincrement().primaryKey(),
  clientName: varchar("client_name", { length: 255 }).notNull().default(""),
  dinerCode: varchar("diner_code", { length: 30 }).notNull(),
  name: varchar("name", { length: 255 }).notNull().default(""),
  companyName: varchar("company_name", { length: 255 }).notNull().default(""),
  department: varchar("department", { length: 255 }).notNull().default(""),
  designation: varchar("designation", { length: 255 }).notNull().default(""),
  mobile: varchar("mobile", { length: 20 }).notNull().default(""),
  dinerType: varchar("diner_type", { length: 30 }).notNull().default("regular"),
  notes: varchar("notes", { length: 500 }).notNull().default(""),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: int("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow(),
}, (table) => ({
  clientCode: uniqueIndex("uq_meal_diners_client_code").on(table.clientName, table.dinerCode),
  dinerName: index("idx_meal_diners_name").on(table.name),
}));

export const mealRegisterEntries = mysqlTable("meal_register_entries", {
  id: int("id").autoincrement().primaryKey(),
  clientName: varchar("client_name", { length: 255 }).notNull().default(""),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  dinerCode: varchar("diner_code", { length: 30 }).notNull(),
  dinerName: varchar("diner_name", { length: 255 }).notNull().default(""),
  mealType: varchar("meal_type", { length: 10 }).notNull(),
  paymentMethod: varchar("payment_method", { length: 10 }).$type<"cash" | "online" | null>(),
  initialPaymentAmount: decimal("initial_payment_amount", { precision: 10, scale: 2 }),
  morningCash: decimal("morning_cash", { precision: 10, scale: 2 }).notNull().default("0"),
  lunchCash: decimal("lunch_cash", { precision: 10, scale: 2 }).notNull().default("0"),
  originalDue: decimal("original_due", { precision: 10, scale: 2 }).notNull().default("0"),
  originalReturn: decimal("original_return", { precision: 10, scale: 2 }).notNull().default("0"),
  dueSettled: boolean("due_settled").notNull().default(false),
  returnSettled: boolean("return_settled").notNull().default(false),
  legacyUid: bigint("legacy_uid", { mode: "number" }),
  createdBy: int("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow(),
}, (table) => ({
  dayDiner: uniqueIndex("uq_meal_entry_day_diner").on(table.clientName, table.entryDate, table.dinerCode),
  entryDate: index("idx_meal_entry_date").on(table.entryDate),
}));

export const mealRegisterTpEntries = mysqlTable("meal_register_tp_entries", {
  id: int("id").autoincrement().primaryKey(),
  clientName: varchar("client_name", { length: 255 }).notNull().default(""),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  mealCode: varchar("meal_code", { length: 20 }).notNull(),
  qty: int("qty").notNull(),
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).notNull(),
  totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
  paymentMethod: varchar("payment_method", { length: 10 }).$type<"cash" | "online" | null>(),
  legacyUid: bigint("legacy_uid", { mode: "number" }),
  createdBy: int("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  entryDate: index("idx_meal_tp_date").on(table.entryDate),
}));

export const mealRegisterSnackEntries = mysqlTable("meal_register_snack_entries", {
  id: int("id").autoincrement().primaryKey(),
  clientName: varchar("client_name", { length: 255 }).notNull(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  dinerCode: varchar("diner_code", { length: 30 }).notNull(),
  dinerName: varchar("diner_name", { length: 255 }).notNull(),
  snackType: varchar("snack_type", { length: 10 }).$type<"evening" | "night">().notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  paymentMethod: varchar("payment_method", { length: 10 }).$type<"cash" | "online">().notNull(),
  createdBy: int("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dayDinerSnack: uniqueIndex("uq_meal_snack_day_diner").on(table.clientName, table.entryDate, table.dinerCode, table.snackType),
}));

export const mealRegisterPaymentTransactions = mysqlTable("meal_register_payment_transactions", {
  id: int("id").autoincrement().primaryKey(),
  entryId: int("entry_id").notNull(),
  clientName: varchar("client_name", { length: 255 }).notNull(),
  action: varchar("action", { length: 20 }).notNull(),
  kind: varchar("kind", { length: 10 }).$type<"payment" | "return">().notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  paymentMethod: varchar("payment_method", { length: 10 }).$type<"cash" | "online" | null>(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  entry: index("idx_meal_payment_entry").on(table.clientName, table.entryId, table.id),
}));

// Admin settings for access control
export const adminSettings = mysqlTable("admin_settings", {
  id: int("id").autoincrement().primaryKey(),
  adminPin: varchar("admin_pin", { length: 500 }).notNull(),
});

export const halfYearlyReturns = mysqlTable("half_yearly_returns", {
  id: int("id").autoincrement().primaryKey(),
  clientName: text("client_name").notNull(),
  halfYear: text("half_year").notNull(),
  year: int("year").notNull(),
  refNumber: text("ref_number"),
  letterDate: text("letter_date"),
  formDate: text("form_date"),
  contractFrom: text("contract_from"),
  contractTo: text("contract_to"),
  principalDays: text("principal_days"),
  contractorDays: text("contractor_days"),
  dailyHours: text("daily_hours"),
  weeklyHoliday: text("weekly_holiday"),
  holidayPaid: text("holiday_paid"),
  lwfMen: text("lwf_men"),
  lwfWomen: text("lwf_women"),
  canteen: text("canteen"),
  restRoom: text("rest_room"),
  drinkingWater: text("drinking_water"),
  creches: text("creches"),
  firstAid: text("first_aid"),
  licenceNo: text("licence_no"),
  principalAddress: text("principal_address"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const bonusReturns = mysqlTable("bonus_returns", {
  id: int("id").autoincrement().primaryKey(),
  clientName: text("client_name").notNull(),
  fyStartYear: int("fy_start_year").notNull(),
  bonusDate: text("bonus_date"),
  workingDays: text("working_days"),
  refNumber: text("ref_number"),
  letterDate: text("letter_date"),
  formDNatureOfIndustry: text("form_d_nature_of_industry"),
  formDEmployerName: text("form_d_employer_name"),
  formDSettlement: text("form_d_settlement"),
  formDPercentage: text("form_d_percentage"),
  formDPaidToAll: text("form_d_paid_to_all"),
  formDRemarks: text("form_d_remarks"),
  formDPaymentDate: text("form_d_payment_date"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type BonusReturn = typeof bonusReturns.$inferSelect;

export const letters = mysqlTable("letters", {
  id: int("id").autoincrement().primaryKey(),
  serialNumber: int("serial_number"),
  refNumber: text("ref_number").notNull(),
  letterDate: text("letter_date").notNull(),
  toName: text("to_name"),
  toAddress: text("to_address"),
  toGstin: text("to_gstin"),
  subject: text("subject"),
  body: text("body"),
  regards: text("regards"),
  clientName: text("client_name"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type Letter = typeof letters.$inferSelect;
export const insertLetterSchema = createInsertSchema(letters).omit({ id: true, serialNumber: true, createdAt: true, updatedAt: true });

export const purchaseOrders = mysqlTable("purchase_orders", {
  id: int("id").autoincrement().primaryKey(),
  poNumber: varchar("po_number", { length: 100 }).notNull(),
  poDate: text("po_date").notNull(),
  poAmount: decimal("po_amount", { precision: 14, scale: 2 }).default("0").notNull(),
  clientName: text("client_name").notNull(),
  closed: boolean("closed").default(false).notNull(),
  closeRemarks: text("close_remarks"),
  closedAt: timestamp("closed_at"),
  closedBy: text("closed_by"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export const insertPurchaseOrderSchema = createInsertSchema(purchaseOrders).omit({ id: true, createdAt: true, updatedAt: true });

export const salesInvoices = mysqlTable("sales_invoices", {
  id: int("id").autoincrement().primaryKey(),
  slNo: int("sl_no"),
  poId: int("po_id"),
  poIds: varchar("po_ids", { length: 255 }),
  clientName: text("client_name").notNull(),
  branchName: varchar("branch_name", { length: 255 }),
  branchAddress: text("branch_address"),
  branchGstNo: varchar("branch_gst_no", { length: 500 }),
  billDate: text("bill_date").notNull(),
  billNumber: varchar("bill_number", { length: 100 }).notNull(),
  billAmount: decimal("bill_amount", { precision: 12, scale: 2 }).default("0").notNull(),
  gstPercent: decimal("gst_percent", { precision: 5, scale: 2 }).default("0").notNull(),
  gstAmount: decimal("gst_amount", { precision: 12, scale: 2 }).default("0").notNull(),
  totalBillAmount: decimal("total_bill_amount", { precision: 12, scale: 2 }).default("0").notNull(),
  tdsPercent: decimal("tds_percent", { precision: 5, scale: 2 }).default("0").notNull(),
  tdsAmount: decimal("tds_amount", { precision: 12, scale: 2 }).default("0").notNull(),
  paymentReceivedDate: text("payment_received_date"),
  paymentReceivedAmount: decimal("payment_received_amount", { precision: 12, scale: 2 }).default("0").notNull(),
  utrNo: varchar("utr_no", { length: 100 }),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// === RELATIONS ===
export const dailyReportsRelations = relations(dailyReports, ({ many, one }) => ({
  items: many(expenseItems),
  cashSeal: one(cashSeals, {
    fields: [dailyReports.id],
    references: [cashSeals.reportId],
  }),
}));

export const expenseItemsRelations = relations(expenseItems, ({ one }) => ({
  report: one(dailyReports, {
    fields: [expenseItems.reportId],
    references: [dailyReports.id],
  }),
}));

// === ZOD SCHEMAS ===
export const insertDailyReportSchema = createInsertSchema(dailyReports).omit({ 
  id: true, 
  createdAt: true, 
  updatedAt: true 
}).extend({
  date: z.string(),
  openingBalance: z.coerce.number().min(0),
  receivedAmount: z.coerce.number().min(0),
  giveByWahid: z.coerce.number().min(0).optional(),
});

export const insertExpenseItemSchema = createInsertSchema(expenseItems).omit({ 
  id: true 
}).extend({
  reportId: z.coerce.number().optional(),
  qty: z.coerce.number().min(0),
  rate: z.coerce.number().min(0),
  amount: z.coerce.number().min(0),
});

export const selectDailyReportSchema = createSelectSchema(dailyReports, {
  date: z.string(),
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
});
export const selectExpenseItemSchema = createSelectSchema(expenseItems);
export const selectVegetableItemSchema = createSelectSchema(vegetableItems);

// === API TYPES ===
export type DailyReport = typeof dailyReports.$inferSelect;
export type ExpenseItem = typeof expenseItems.$inferSelect;

export type CreateReportRequest = z.infer<typeof insertDailyReportSchema> & {
  items: z.infer<typeof insertExpenseItemSchema>[];
};

export type UpdateReportRequest = Partial<z.infer<typeof insertDailyReportSchema>> & {
  items?: (z.infer<typeof insertExpenseItemSchema> & { id?: number })[];
};

export type ReportWithItems = DailyReport & {
  items: ExpenseItem[];
};

export type VegetableItem = typeof vegetableItems.$inferSelect;

// Inventory types
export type DailyInventoryRecord = typeof dailyInventory.$inferSelect;
export type KitchenStockItem = typeof kitchenStockItems.$inferSelect;
export type BiscuitItem = typeof biscuitItems.$inferSelect;

export type InventoryWithItems = DailyInventoryRecord & {
  kitchenStock: KitchenStockItem[];
  biscuits: BiscuitItem[];
};

export type CreateInventoryRequest = {
  date: string;
  kitchenStock: { name: string; unit: string; open: number; used: number; balance: number; remarks: string; }[];
  biscuits: { name: string; expDate: string; brand: string; given: number; used: number; balance: number; }[];
};

export type SavedMenu = typeof savedMenus.$inferSelect;
export const selectSavedMenuSchema = createSelectSchema(savedMenus, {
  startDate: z.string(),
  endDate: z.string(),
  createdAt: z.string().or(z.date()),
});

export type AdminSettingsType = typeof adminSettings.$inferSelect;
export type ClientName = typeof clientNames.$inferSelect;
export const selectClientNameSchema = createSelectSchema(clientNames);

// Purchase request types and schemas
export type PurchaseRequest = typeof purchaseRequests.$inferSelect;
export type PurchaseRequestItem = typeof purchaseRequestItems.$inferSelect;
export type PurchaseRequestWithItems = PurchaseRequest & { items: PurchaseRequestItem[] };

export const insertPurchaseRequestSchema = createInsertSchema(purchaseRequests).omit({ id: true, serialNumber: true, createdAt: true });
export const insertPurchaseRequestItemSchema = createInsertSchema(purchaseRequestItems).omit({ id: true });
export const selectPurchaseRequestSchema = createSelectSchema(purchaseRequests, {
  date: z.string(),
  createdAt: z.string().or(z.date()),
});
export const selectPurchaseRequestItemSchema = createSelectSchema(purchaseRequestItems);

export const purchaseRequestWithItemsSchema = selectPurchaseRequestSchema.extend({
  items: z.array(selectPurchaseRequestItemSchema),
});

export type SavedItemName = typeof savedItemNames.$inferSelect;
export const insertSavedItemNameSchema = createInsertSchema(savedItemNames).omit({ id: true, createdAt: true });
export const selectSavedItemNameSchema = createSelectSchema(savedItemNames, { createdAt: z.string().or(z.date()) });

export type MenuCategoryItem = typeof menuCategoryItems.$inferSelect;
export const insertMenuCategoryItemSchema = createInsertSchema(menuCategoryItems).omit({ id: true });
export type InsertMenuCategoryItem = z.infer<typeof insertMenuCategoryItemSchema>;

// Item Master types and schemas
export type ItemMaster = typeof itemMaster.$inferSelect;
export const insertItemMasterSchema = createInsertSchema(itemMaster).omit({ id: true, createdAt: true });
export const selectItemMasterSchema = createSelectSchema(itemMaster, { createdAt: z.string().or(z.date()) });

export type User = typeof users.$inferSelect;
export const insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true, passwordHash: true }).extend({
  password: z.string().min(4),
  permissions: z.array(permissionKeySchema).default([]),
});
export const selectUserSchema = createSelectSchema(users, {
  createdAt: z.string().or(z.date()),
}).omit({ passwordHash: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type SafeUser = z.infer<typeof selectUserSchema>;

export const insertKitchenStockSchema = createInsertSchema(kitchenStockItems).omit({ id: true });
export const insertBiscuitSchema = createInsertSchema(biscuitItems).omit({ id: true });
export const selectKitchenStockSchema = createSelectSchema(kitchenStockItems);
export const selectBiscuitSchema = createSelectSchema(biscuitItems);
export const selectDailyInventorySchema = createSelectSchema(dailyInventory, {
  date: z.string(),
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
});

export const inventoryWithItemsSchema = selectDailyInventorySchema.extend({
  kitchenStock: z.array(selectKitchenStockSchema),
  biscuits: z.array(selectBiscuitSchema),
});

// Vendor types and schemas
export type Vendor = typeof vendors.$inferSelect;
export const insertVendorSchema = createInsertSchema(vendors).omit({ id: true, createdAt: true });
export const selectVendorSchema = createSelectSchema(vendors, { createdAt: z.string().or(z.date()) });

// Purchase invoice types and schemas
export type PurchaseInvoice = typeof purchaseInvoices.$inferSelect;
export type PurchaseInvoiceItem = typeof purchaseInvoiceItems.$inferSelect;
export type PurchaseInvoicePayment = typeof purchaseInvoicePayments.$inferSelect;
export type PurchaseInvoiceWithItems = PurchaseInvoice & { items: PurchaseInvoiceItem[]; payments?: PurchaseInvoicePayment[] };

export const insertPurchaseInvoiceSchema = createInsertSchema(purchaseInvoices).omit({ id: true, serialNumber: true, createdAt: true });
export const insertPurchaseInvoiceItemSchema = createInsertSchema(purchaseInvoiceItems).omit({ id: true });
export const insertPurchaseInvoicePaymentSchema = createInsertSchema(purchaseInvoicePayments).omit({ id: true, createdAt: true });
export const selectPurchaseInvoiceSchema = createSelectSchema(purchaseInvoices, {
  date: z.string(),
  createdAt: z.string().or(z.date()),
});
export const selectPurchaseInvoiceItemSchema = createSelectSchema(purchaseInvoiceItems);
export const selectPurchaseInvoicePaymentSchema = createSelectSchema(purchaseInvoicePayments, {
  createdAt: z.string().or(z.date()).optional(),
});

export const purchaseInvoiceWithItemsSchema = selectPurchaseInvoiceSchema.extend({
  items: z.array(selectPurchaseInvoiceItemSchema),
  payments: z.array(selectPurchaseInvoicePaymentSchema).optional(),
});

export type TaxInvoice = typeof taxInvoices.$inferSelect;
export type TaxInvoiceItem = typeof taxInvoiceItems.$inferSelect;
export type TaxInvoiceWithItems = TaxInvoice & { items: TaxInvoiceItem[] };
export const insertTaxInvoiceSchema = createInsertSchema(taxInvoices).omit({ id: true, createdAt: true });
export const insertTaxInvoiceItemSchema = createInsertSchema(taxInvoiceItems).omit({ id: true, invoiceId: true });
export type InsertTaxInvoice = z.infer<typeof insertTaxInvoiceSchema>;
export type InsertTaxInvoiceItem = z.infer<typeof insertTaxInvoiceItemSchema>;

// === SALARY & PAYROLL TYPES ===

export type Employee = typeof employees.$inferSelect;
export const insertEmployeeSchema = createInsertSchema(employees).omit({ id: true, createdAt: true });
export const selectEmployeeSchema = createSelectSchema(employees, {
  dob: z.string().nullable(),
  joiningDate: z.string().nullable(),
  leavingDate: z.string().nullable(),
  createdAt: z.string().or(z.date()),
});
export type InsertEmployee = z.infer<typeof insertEmployeeSchema>;

export type Attendance = typeof attendance.$inferSelect;
export const insertAttendanceSchema = createInsertSchema(attendance).omit({ id: true, createdAt: true });
export const selectAttendanceSchema = createSelectSchema(attendance, {
  createdAt: z.string().or(z.date()),
});

export type SalaryRecord = typeof salaryRecords.$inferSelect;
export const insertSalaryRecordSchema = createInsertSchema(salaryRecords).omit({ id: true, createdAt: true });
export const selectSalaryRecordSchema = createSelectSchema(salaryRecords, {
  paidOn: z.string().nullable(),
  createdAt: z.string().or(z.date()),
});

export type Fine = typeof fines.$inferSelect;
export const insertFineSchema = createInsertSchema(fines).omit({ id: true, createdAt: true });
export const selectFineSchema = createSelectSchema(fines, { date: z.string(), createdAt: z.string().or(z.date()) });

export type Advance = typeof advances.$inferSelect;
export const insertAdvanceSchema = createInsertSchema(advances).omit({ id: true, createdAt: true });
export const selectAdvanceSchema = createSelectSchema(advances, { date: z.string(), createdAt: z.string().or(z.date()) });

export type OvertimeRecord = typeof overtimeRegister.$inferSelect;
export const insertOvertimeSchema = createInsertSchema(overtimeRegister).omit({ id: true, createdAt: true });
export const selectOvertimeSchema = createSelectSchema(overtimeRegister, { date: z.string(), createdAt: z.string().or(z.date()) });

export type DamageDeduction = typeof damageDeductions.$inferSelect;
export const insertDamageDeductionSchema = createInsertSchema(damageDeductions).omit({ id: true, createdAt: true });
export const selectDamageDeductionSchema = createSelectSchema(damageDeductions, { date: z.string(), createdAt: z.string().or(z.date()) });

export type LeaveWithWages = typeof leaveWithWages.$inferSelect;
export const insertLeaveWithWagesSchema = createInsertSchema(leaveWithWages).omit({ id: true, createdAt: true });
export const selectLeaveWithWagesSchema = createSelectSchema(leaveWithWages, { createdAt: z.string().or(z.date()) });

export type EmployeeWageRate = typeof employeeWageRates.$inferSelect;
export const insertEmployeeWageRateSchema = createInsertSchema(employeeWageRates).omit({ id: true, createdAt: true });
export const selectEmployeeWageRateSchema = createSelectSchema(employeeWageRates, { createdAt: z.string().or(z.date()) });

export type SkillWageRate = typeof skillWageRates.$inferSelect;
export const insertSkillWageRateSchema = createInsertSchema(skillWageRates).omit({ id: true, createdAt: true });
export const selectSkillWageRateSchema = createSelectSchema(skillWageRates, { createdAt: z.string().or(z.date()) });

export const SKILL_CATEGORIES = ["Unskilled", "Semi Skilled", "Skilled", "High Skilled", "Partner"] as const;

export type SalesInvoice = typeof salesInvoices.$inferSelect;
export function salesInvoicePoIds(inv: { poId?: number | null; poIds?: string | null }): number[] {
  const ids = (inv.poIds || "").split(",").map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0);
  if (ids.length > 0) return ids;
  return inv.poId ? [inv.poId] : [];
}
export const insertSalesInvoiceSchema = createInsertSchema(salesInvoices).omit({ id: true, slNo: true, createdAt: true, updatedAt: true });
export const selectSalesInvoiceSchema = createSelectSchema(salesInvoices, {
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
});

export const pankajReports = mysqlTable("pankaj_reports", {
  id: int("id").autoincrement().primaryKey(),
  slNo: int("sl_no").notNull(),
  clientName: text("client_name").notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  toReceive: decimal("to_receive", { precision: 12, scale: 2 }).default("0").notNull(),
  gstMinusTds: decimal("gst_minus_tds", { precision: 12, scale: 2 }).default("0").notNull(),
  fixedAmount: decimal("fixed_amount", { precision: 12, scale: 2 }).default("0").notNull(),
  total: decimal("total", { precision: 12, scale: 2 }).default("0").notNull(),
  givenDate: date("given_date", { mode: "string" }),
  givenAmount: decimal("given_amount", { precision: 12, scale: 2 }),
  payments: text("payments"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type PankajReport = typeof pankajReports.$inferSelect;
export const insertPankajReportSchema = createInsertSchema(pankajReports)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    givenDate: z.string().nullable().optional(),
    givenAmount: z.string().nullable().optional(),
    payments: z.string().nullable().optional(),
  });
export const selectPankajReportSchema = createSelectSchema(pankajReports, {
  givenDate: z.string().nullable(),
  givenAmount: z.string().nullable(),
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
});

// === UBL DATE ENTRIES (United Breweries Ltd format) ===
export const ublDateEntries = mysqlTable("ubl_date_entries", {
  id: int("id").autoincrement().primaryKey(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  tea1: int("tea1").default(0),
  biscuit1: int("biscuit1").default(0),
  breakfast: int("breakfast").default(0),
  contractorBreakfast: int("contractor_breakfast").default(0),
  manpowerAmount: decimal("manpower_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  tea2: int("tea2").default(0),
  lunch: int("lunch").default(0),
  mutton: int("mutton").default(0),
  tea3: int("tea3").default(0),
  biscuit2: int("biscuit2").default(0),
  tiffin: int("tiffin").default(0),
  boiledEgg: int("boiled_egg").default(0),
  tea4: int("tea4").default(0),
  dinner: int("dinner").default(0),
  tea5: int("tea5").default(0),
  tea6: int("tea6").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type UblDateEntry = typeof ublDateEntries.$inferSelect;
export const insertUblDateEntrySchema = createInsertSchema(ublDateEntries).omit({ id: true, createdAt: true, updatedAt: true });
export const selectUblDateEntrySchema = createSelectSchema(ublDateEntries, {
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
  weekDay: z.string().nullable(),
});

export const ublManpowerAmounts = mysqlTable("ubl_manpower_amounts", {
  id: int("id").autoincrement().primaryKey(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  monthYearUnique: uniqueIndex("uq_ubl_manpower_month_year").on(table.year, table.month),
}));
export type UblManpowerAmount = typeof ublManpowerAmounts.$inferSelect;

// === UBL FORMAT 3 — Contractor meals (Bill Data Sheet) ===
export const ublF3Contractors = mysqlTable("ubl_f3_contractors", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  sortOrder: int("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});
export const ublF3MealEntries = mysqlTable("ubl_f3_meal_entries", {
  id: int("id").autoincrement().primaryKey(),
  entryDate: varchar("entry_date", { length: 10 }).notNull(),
  contractorId: int("contractor_id").notNull(),
  mealType: varchar("meal_type", { length: 20 }).notNull(),
  qty: int("qty").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
});
export const ublF3MealTypes = mysqlTable("ubl_f3_meal_types", {
  mealType: varchar("meal_type", { length: 20 }).primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
});

// === CIPLA DATE ENTRIES (Cipla Limited format) ===
export const ciplaDateEntries = mysqlTable("cipla_date_entries", {
  id: int("id").autoincrement().primaryKey(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  breakfastCoopen: int("breakfast_coopen").default(0),
  breakfastCoin: int("breakfast_coin").default(0),
  breakfastSign: int("breakfast_sign").default(0),
  lunchCoopen: int("lunch_coopen").default(0),
  lunchCoin: int("lunch_coin").default(0),
  lunchSign: int("lunch_sign").default(0),
  dinnerCoopen: int("dinner_coopen").default(0),
  dinnerCoin: int("dinner_coin").default(0),
  dinnerSign: int("dinner_sign").default(0),
  breakfastMachine: int("breakfast_machine").default(0),
  lunchMachine: int("lunch_machine").default(0),
  dinnerMachine: int("dinner_machine").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type CiplaDateEntry = typeof ciplaDateEntries.$inferSelect;
export const insertCiplaDateEntrySchema = createInsertSchema(ciplaDateEntries).omit({ id: true, createdAt: true, updatedAt: true });
export const selectCiplaDateEntrySchema = createSelectSchema(ciplaDateEntries, {
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
  weekDay: z.string().nullable(),
});

// === UBL LUNCH ENTRIES (Lunch Per Day count format) ===
export const ublLunchEntries = mysqlTable("ubl_lunch_entries", {
  id: int("id").autoincrement().primaryKey(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  perment: int("perment").default(0),
  casual: int("casual").default(0),
  contractual: int("contractual").default(0),
  canteen: int("canteen").default(7),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type UblLunchEntry = typeof ublLunchEntries.$inferSelect;
export const insertUblLunchEntrySchema = createInsertSchema(ublLunchEntries).omit({ id: true, createdAt: true, updatedAt: true });
export const selectUblLunchEntrySchema = createSelectSchema(ublLunchEntries, {
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
  weekDay: z.string().nullable(),
});

// === UNICHEM SNACK ENTRIES (Form 1 — Breakfast, Evening, Night, Sunday Extra Snacks per location) ===
export const unichEmSnackEntries = mysqlTable("unichem_snack_entries", {
  id: int("id").autoincrement().primaryKey(),
  location: varchar("location", { length: 100 }).notNull(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  breakfast: int("breakfast").default(0),
  eveningSnacks: int("evening_snacks").default(0),
  nightSnacks: int("night_snacks").default(0),
  sundayExtraSnacks: int("sunday_extra_snacks").default(0),
  remarks: varchar("remarks", { length: 500 }).default(""),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type UnichEmSnackEntry = typeof unichEmSnackEntries.$inferSelect;

// === UNICHEM LUNCH ENTRIES (Form 2 — Lunch & Dinner per location) ===
export const unichEmLunchEntries = mysqlTable("unichem_lunch_entries", {
  id: int("id").autoincrement().primaryKey(),
  location: varchar("location", { length: 100 }).notNull(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  mealType: varchar("meal_type", { length: 20 }).notNull().default("lunch"),
  orderQty: int("order_qty").default(0),
  actual: int("actual").default(0),
  total: int("total").default(0),
  billQty: int("bill_qty").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type UnichEmLunchEntry = typeof unichEmLunchEntries.$inferSelect;

// === CIPLA MACHINE SUMMARY (billing-period machine totals) ===
export const ciplaaMachineSummary = mysqlTable("cipla_machine_summary", {
  id: int("id").autoincrement().primaryKey(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  bfMachine: int("bf_machine").default(0),
  luMachine: int("lu_machine").default(0),
  diMachine: int("di_machine").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type CiplaaMachineSummary = typeof ciplaaMachineSummary.$inferSelect;
export const insertCiplaaMachineSummarySchema = createInsertSchema(ciplaaMachineSummary).omit({ id: true, createdAt: true, updatedAt: true });

// === HUL DATE ENTRIES (Hindustan Unilever Limited — KPF and TEC locations) ===
export const hulDateEntries = mysqlTable("hul_date_entries", {
  id: int("id").autoincrement().primaryKey(),
  location: varchar("location", { length: 20 }).notNull(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  breakfast: int("breakfast").default(0),
  lunch: int("lunch").default(0),
  eveningSnacks: int("evening_snacks").default(0),
  nightSnacks: int("night_snacks").default(0),
  guestBreakfast: int("guest_breakfast").default(0),
  guestLunch: int("guest_lunch").default(0),
  guestEveningSnacks: int("guest_evening_snacks").default(0),
  guestNightSnacks: int("guest_night_snacks").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type HulDateEntry = typeof hulDateEntries.$inferSelect;
export const insertHulDateEntrySchema = createInsertSchema(hulDateEntries).omit({ id: true, createdAt: true, updatedAt: true });
export const selectHulDateEntrySchema = createSelectSchema(hulDateEntries, {
  createdAt: z.string().or(z.date()),
  updatedAt: z.string().or(z.date()),
  weekDay: z.string().nullable(),
});

// === HUL KPF Executive/Manager Snacks (Number of Snacks Per Day For Executives & Managers) ===
export const hulKpfExecSnacks = mysqlTable("hul_kpf_exec_snacks", {
  id: int("id").autoincrement().primaryKey(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  snacks: int("snacks").default(0),
  biscuit: int("biscuit").default(0),
  chips: int("chips").default(0),
  coldDrinkWater: int("cold_drink_water").default(0),
  shiftOfficerBreakfast: int("shift_officer_breakfast").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type HulKpfExecSnack = typeof hulKpfExecSnacks.$inferSelect;
export const insertHulKpfExecSnackSchema = createInsertSchema(hulKpfExecSnacks).omit({ id: true, createdAt: true, updatedAt: true });

export type HalfYearlyReturn = typeof halfYearlyReturns.$inferSelect;
export const insertHalfYearlyReturnSchema = createInsertSchema(halfYearlyReturns).omit({ id: true, createdAt: true, updatedAt: true });
export const selectHalfYearlyReturnSchema = createSelectSchema(halfYearlyReturns, { createdAt: z.string().or(z.date()), updatedAt: z.string().or(z.date()) });

// === DAILY P&L ENTRIES ===
export const dailyPnlEntries = mysqlTable("daily_pnl_entries", {
  id: int("id").autoincrement().primaryKey(),
  entryDate: date("entry_date", { mode: "string" }).notNull(),
  clientName: varchar("client_name", { length: 255 }).notNull().default("KPF"),
  breakfastItems: text("breakfast_items"),
  lunchItems: text("lunch_items"),
  eveningItems: text("evening_items"),
  nightItems: text("night_items"),
  manpowerItems: text("manpower_items"),
  saleItems: text("sale_items"),
  psSaleItems: text("ps_sale_items"),
  otherExpense: decimal("other_expense", { precision: 10, scale: 2 }).default("0"),
  totalExpense: decimal("total_expense", { precision: 10, scale: 2 }).default("0"),
  totalSale: decimal("total_sale", { precision: 10, scale: 2 }).default("0"),
  profitLoss: decimal("profit_loss", { precision: 10, scale: 2 }).default("0"),
  openingBalance: decimal("opening_balance", { precision: 10, scale: 2 }).default("0"),
  balanceInHand: decimal("balance_in_hand", { precision: 10, scale: 2 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type DailyPnlEntry = typeof dailyPnlEntries.$inferSelect;
export const insertDailyPnlEntrySchema = createInsertSchema(dailyPnlEntries).omit({ id: true, createdAt: true, updatedAt: true });

// === PEC VENTURES PRIVATE LIMITED — Canteen Expense Per Day ===
export const pecVenturesEntries = mysqlTable("pec_ventures_entries", {
  id: int("id").autoincrement().primaryKey(),
  entryDate: date("entry_date", { mode: "string" }).notNull().unique(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  weekDay: varchar("week_day", { length: 10 }),
  redLabelQty: decimal("red_label_qty", { precision: 10, scale: 3 }).default("0"),
  tataTeaQty: decimal("tata_tea_qty", { precision: 10, scale: 3 }).default("0"),
  coffeeQty: decimal("coffee_qty", { precision: 10, scale: 3 }).default("0"),
  sugarQty: decimal("sugar_qty", { precision: 10, scale: 3 }).default("0"),
  gingerQty: decimal("ginger_qty", { precision: 10, scale: 3 }).default("0"),
  biscuitQty: decimal("biscuit_qty", { precision: 10, scale: 3 }).default("0"),
  teaCupQty: decimal("tea_cup_qty", { precision: 10, scale: 3 }).default("0"),
  greenElaychiQty: decimal("green_elaychi_qty", { precision: 10, scale: 3 }).default("0"),
  greenTeaQty: decimal("green_tea_qty", { precision: 10, scale: 3 }).default("0"),
  blackSaltQty: decimal("black_salt_qty", { precision: 10, scale: 3 }).default("0"),
  milkMorningQty: decimal("milk_morning_qty", { precision: 10, scale: 3 }).default("0"),
  milkEveningQty: decimal("milk_evening_qty", { precision: 10, scale: 3 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type PecVenturesEntry = typeof pecVenturesEntries.$inferSelect;
export const insertPecVenturesEntrySchema = createInsertSchema(pecVenturesEntries).omit({ id: true, createdAt: true, updatedAt: true });

// === PEC VENTURES — Canteen Item Rates (snapshot per month; month=0/year=0 = current default) ===
export const pecVenturesRates = mysqlTable("pec_ventures_rates", {
  id: int("id").autoincrement().primaryKey(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  redLabel: decimal("red_label", { precision: 10, scale: 3 }).default("0"),
  tataTea: decimal("tata_tea", { precision: 10, scale: 3 }).default("0"),
  coffee: decimal("coffee", { precision: 10, scale: 3 }).default("0"),
  sugar: decimal("sugar", { precision: 10, scale: 3 }).default("0"),
  ginger: decimal("ginger", { precision: 10, scale: 3 }).default("0"),
  biscuit: decimal("biscuit", { precision: 10, scale: 3 }).default("0"),
  teaCup: decimal("tea_cup", { precision: 10, scale: 3 }).default("0"),
  greenElaychi: decimal("green_elaychi", { precision: 10, scale: 3 }).default("0"),
  greenTea: decimal("green_tea", { precision: 10, scale: 3 }).default("0"),
  blackSalt: decimal("black_salt", { precision: 10, scale: 3 }).default("0"),
  milk: decimal("milk", { precision: 10, scale: 3 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type PecVenturesRate = typeof pecVenturesRates.$inferSelect;
export const insertPecVenturesRateSchema = createInsertSchema(pecVenturesRates).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertPecVenturesRate = z.infer<typeof insertPecVenturesRateSchema>;

export const pecVenturesRateChanges = mysqlTable("pec_ventures_rate_changes", {
  id: int("id").autoincrement().primaryKey(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  item: varchar("item", { length: 40 }).notNull(),
  rate: decimal("rate", { precision: 10, scale: 3 }).notNull(),
}, table => ({
  monthItem: uniqueIndex("uq_pec_rate_change").on(table.year, table.month, table.item),
}));

// === BILL OF MATERIAL ===
export const bomItems = mysqlTable("bom_items", {
  id: int("id").autoincrement().primaryKey(),
  clientName: varchar("client_name", { length: 100 }).notNull(),
  mealType: varchar("meal_type", { length: 50 }).notNull(),
  dishName: varchar("dish_name", { length: 255 }).notNull().default(""),
  categoryName: varchar("category_name", { length: 255 }).notNull(),
  ingredientName: varchar("ingredient_name", { length: 255 }).notNull(),
  qtyPerPerson: decimal("qty_per_person", { precision: 10, scale: 4 }).default("0").notNull(),
  uom: varchar("uom", { length: 50 }).notNull().default("kg"),
  manualRate: decimal("manual_rate", { precision: 12, scale: 4 }),
  notes: text("notes"),
  sortOrder: int("sort_order").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type BomItem = typeof bomItems.$inferSelect;
export const insertBomItemSchema = createInsertSchema(bomItems).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertBomItem = z.infer<typeof insertBomItemSchema>;

// === EMPLOYEE SHIFT DUTIES — Monthly Chart ===
export const employeeShiftDuties = mysqlTable("employee_shift_duties", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  day1: varchar("day1", { length: 5 }).default(""),
  day2: varchar("day2", { length: 5 }).default(""),
  day3: varchar("day3", { length: 5 }).default(""),
  day4: varchar("day4", { length: 5 }).default(""),
  day5: varchar("day5", { length: 5 }).default(""),
  day6: varchar("day6", { length: 5 }).default(""),
  day7: varchar("day7", { length: 5 }).default(""),
  day8: varchar("day8", { length: 5 }).default(""),
  day9: varchar("day9", { length: 5 }).default(""),
  day10: varchar("day10", { length: 5 }).default(""),
  day11: varchar("day11", { length: 5 }).default(""),
  day12: varchar("day12", { length: 5 }).default(""),
  day13: varchar("day13", { length: 5 }).default(""),
  day14: varchar("day14", { length: 5 }).default(""),
  day15: varchar("day15", { length: 5 }).default(""),
  day16: varchar("day16", { length: 5 }).default(""),
  day17: varchar("day17", { length: 5 }).default(""),
  day18: varchar("day18", { length: 5 }).default(""),
  day19: varchar("day19", { length: 5 }).default(""),
  day20: varchar("day20", { length: 5 }).default(""),
  day21: varchar("day21", { length: 5 }).default(""),
  day22: varchar("day22", { length: 5 }).default(""),
  day23: varchar("day23", { length: 5 }).default(""),
  day24: varchar("day24", { length: 5 }).default(""),
  day25: varchar("day25", { length: 5 }).default(""),
  day26: varchar("day26", { length: 5 }).default(""),
  day27: varchar("day27", { length: 5 }).default(""),
  day28: varchar("day28", { length: 5 }).default(""),
  day29: varchar("day29", { length: 5 }).default(""),
  day30: varchar("day30", { length: 5 }).default(""),
  day31: varchar("day31", { length: 5 }).default(""),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type EmployeeShiftDuty = typeof employeeShiftDuties.$inferSelect;
export const insertEmployeeShiftDutySchema = createInsertSchema(employeeShiftDuties).omit({ id: true, createdAt: true, updatedAt: true });

// === DAILY ATTENDANCE LOG (Face Recognition) ===
export const dailyAttendanceLogs = mysqlTable("daily_attendance_logs", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull().references(() => employees.id, { onDelete: 'cascade' }),
  clientName: varchar("client_name", { length: 500 }).notNull(),
  attendanceDate: date("attendance_date", { mode: "string" }).notNull(),
  status: varchar("status", { length: 10 }).notNull().default("P"),
  scannedAt: timestamp("scanned_at").defaultNow(),
  scannedLat: decimal("scanned_lat", { precision: 10, scale: 7 }),
  scannedLng: decimal("scanned_lng", { precision: 10, scale: 7 }),
  scannedBy: varchar("scanned_by", { length: 200 }),
});
export type DailyAttendanceLog = typeof dailyAttendanceLogs.$inferSelect;
export const insertDailyAttendanceLogSchema = createInsertSchema(dailyAttendanceLogs).omit({ id: true, scannedAt: true });

// === FLASH MESSAGES — Admin to Employee Notifications ===
export const flashMessages = mysqlTable("flash_messages", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 200 }).notNull(),
  message: text("message").notNull(),
  type: varchar("type", { length: 20 }).default("info"),
  isActive: boolean("is_active").default(true),
  createdBy: varchar("created_by", { length: 100 }),
  expiresAt: date("expires_at", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow(),
});
export type FlashMessage = typeof flashMessages.$inferSelect;
export const insertFlashMessageSchema = createInsertSchema(flashMessages).omit({ id: true, createdAt: true });

// === HUL SPECIAL ORDERS ===
export const hulSpecialOrders = mysqlTable("hul_special_orders", {
  id: int("id").autoincrement().primaryKey(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  slNo: int("sl_no").notNull(),
  orderType: varchar("order_type", { length: 20 }).notNull().default("Canteen"),
  dateOfSupply: varchar("date_of_supply", { length: 20 }).default(""),
  particulars: varchar("particulars", { length: 500 }).notNull().default(""),
  qty: decimal("qty", { precision: 10, scale: 2 }).default("0"),
  ratePerPlate: decimal("rate_per_plate", { precision: 10, scale: 2 }).default("0"),
  total: decimal("total", { precision: 10, scale: 2 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type HulSpecialOrder = typeof hulSpecialOrders.$inferSelect;
export const insertHulSpecialOrderSchema = createInsertSchema(hulSpecialOrders).omit({ id: true, createdAt: true, updatedAt: true });

export const tecSpecialOrders = mysqlTable("tec_special_orders", {
  id: int("id").autoincrement().primaryKey(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  slNo: int("sl_no").notNull(),
  orderType: varchar("order_type", { length: 20 }).notNull().default("Canteen"),
  dateOfSupply: varchar("date_of_supply", { length: 20 }).default(""),
  particulars: varchar("particulars", { length: 500 }).notNull().default(""),
  qty: decimal("qty", { precision: 10, scale: 2 }).default("0"),
  ratePerPlate: decimal("rate_per_plate", { precision: 10, scale: 2 }).default("0"),
  total: decimal("total", { precision: 10, scale: 2 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type TecSpecialOrder = typeof tecSpecialOrders.$inferSelect;

export const kpfSugarSupplies = mysqlTable("kpf_sugar_supply", {
  id: int("id").autoincrement().primaryKey(),
  month: int("month").notNull(),
  year: int("year").notNull(),
  slNo: int("sl_no").notNull(),
  dateOfSupply: varchar("date_of_supply", { length: 20 }).default(""),
  particulars: varchar("particulars", { length: 500 }).notNull().default(""),
  qty: decimal("qty", { precision: 10, scale: 2 }).default("0"),
  ratePerPlate: decimal("rate_per_plate", { precision: 10, scale: 2 }).default("0"),
  total: decimal("total", { precision: 10, scale: 2 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type KpfSugarSupply = typeof kpfSugarSupplies.$inferSelect;

// === EMPLOYEE WEBAUTHN CREDENTIALS (Fingerprint/Biometric) ===
export const employeeWebAuthnCredentials = mysqlTable("employee_webauthn_credentials", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull(),
  credentialId: text("credential_id").notNull(),
  publicKey: text("public_key").notNull(),
  counter: int("counter").notNull().default(0),
  deviceType: varchar("device_type", { length: 50 }).default(""),
  transports: text("transports"),
  createdAt: timestamp("created_at").defaultNow(),
});
export type EmployeeWebAuthnCredential = typeof employeeWebAuthnCredentials.$inferSelect;

// === WEEKLY MENU PLAN ===
export const weeklyMenuItems = mysqlTable("weekly_menu_items", {
  id: int("id").autoincrement().primaryKey(),
  clientName: varchar("client_name", { length: 100 }).notNull(),
  weekDay: varchar("week_day", { length: 20 }).notNull(),
  mealType: varchar("meal_type", { length: 50 }).notNull(),
  category: varchar("category", { length: 20 }).notNull().default("veg"),
  dishName: varchar("dish_name", { length: 255 }).notNull(),
  quantity: varchar("quantity", { length: 100 }).notNull().default(""),
  notes: text("notes"),
  sortOrder: int("sort_order").default(0),
  createdAt: timestamp("created_at").defaultNow(),
});
export type WeeklyMenuItem = typeof weeklyMenuItems.$inferSelect;
export const insertWeeklyMenuItemSchema = createInsertSchema(weeklyMenuItems).omit({ id: true, createdAt: true });
export type InsertWeeklyMenuItem = z.infer<typeof insertWeeklyMenuItemSchema>;

// === CANTEEN SALES TABLE ===
export const canteenSales = mysqlTable("canteen_sales", {
  recordDate: date("record_date", { mode: "string" }).primaryKey(),
  bfCount: int("bf_count").default(0),
  bfAmt: int("bf_amt").default(0),
  luVeg: int("lu_veg").default(0),
  luNonVeg: int("lu_nonveg").default(0),
  luAmt: int("lu_amt").default(0),
  evVeg: int("ev_veg").default(0),
  evNonVeg: int("ev_nonveg").default(0),
  evAmt: int("ev_amt").default(0),
  niCount: int("ni_count").default(0),
  niAmt: int("ni_amt").default(0),
  grandTotal: int("grand_total").default(0),
  totalRevenue: int("total_revenue").default(0),
});

// 1. Nomination Master Record
export const employeeNominations = mysqlTable("employee_nominations", {
  id: int("id").autoincrement().primaryKey(),
  employeeId: int("employee_id").notNull(),
  formType: varchar("form_type", { length: 30 }).notNull(), // 'FORM_VII_WAGES' | 'FORM_II_PF' | 'FORM_III_GRATUITY'
  
  // Specific Form Declarations & Details
  dateOfSubmission: date("date_of_submission", { mode: "string" }).notNull(),
  place: varchar("place", { length: 100 }).default("Kolkata"),
  
  // Form II (PF) Specific
  epsAccountNo: varchar("eps_account_no", { length: 50 }),
  hasFamily: varchar("has_family", { length: 10 }).default("yes"), // 'yes' | 'no'
  parentsDependent: varchar("parents_dependent", { length: 10 }).default("yes"), // 'yes' | 'no'
  
  // Form III (Gratuity) Specific
  religion: varchar("religion", { length: 50 }),
  ticketOrSerialNo: varchar("ticket_serial_no", { length: 50 }),
  dateOfAppointment: date("date_of_appointment", { mode: "string" }),
  dateOfSuperannuation: date("date_of_superannuation", { mode: "string" }),
  village: varchar("village", { length: 100 }),
  postOffice: varchar("post_office", { length: 100 }),
  thana: varchar("thana", { length: 100 }),
  district: varchar("district", { length: 100 }),
  state: varchar("state", { length: 100 }),
  pinCode: varchar("pin_code", { length: 10 }),
  
  // Employer Attestation
  employerName: varchar("employer_name", { length: 150 }).default("DJ Hospitality & Facility Management Pvt Ltd"),
  employerDesignation: varchar("employer_designation", { length: 100 }).default("Authorized Signatory"),
  employerRefNo: varchar("employer_ref_no", { length: 100 }),
  
  createdAt: timestamp("created_at").defaultNow(),
});

// 2. Nominees Line Items Table
export const nominationNominees = mysqlTable("nomination_nominees", {
  id: int("id").autoincrement().primaryKey(),
  nominationId: int("nomination_id").notNull(),
  nomineeCategory: varchar("nominee_category", { length: 20 }).default("GENERAL"), // 'GENERAL' | 'EPS_PENSION' | 'EPS_UNMARRIED'
  name: varchar("name", { length: 150 }).notNull(),
  address: text("address").notNull(),
  relationship: varchar("relationship", { length: 50 }).notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  age: int("age"),
  sharePercentage: decimal("share_percentage", { precision: 5, scale: 2 }).notNull(), // e.g. 100.00
  shareIsAuto: boolean("share_is_auto").notNull().default(false),
  guardianName: varchar("guardian_name", { length: 150 }),
  guardianRelationship: varchar("guardian_relationship", { length: 50 }),
  guardianAddress: text("guardian_address"),
});

export const insertNominationSchema = createInsertSchema(employeeNominations);
export const insertNomineeSchema = createInsertSchema(nominationNominees);

export type EmployeeNomination = typeof employeeNominations.$inferSelect;
export type NominationNominee = typeof nominationNominees.$inferSelect;
