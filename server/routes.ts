import type { Express, Request, Response, NextFunction } from "express";
import type { Server } from "http";
import { storage } from "./storage";
import { calculatePfAndEsic, usesLegacyHra } from "../shared/payroll-utils";
import { pool, db } from "./db";
import { CLIENT_COUPON_TYPES } from "../shared/client-coupons";
import { api } from "@shared/routes";
import { apiPermissionKeys } from "@shared/permissions";
import { calculateProfessionalTax } from "@shared/professional-tax";
import { calculatePoAllocations } from "@shared/po-allocation";
import { registerVendorRoutes } from "./vendor-routes";
import { z } from "zod";
import bcrypt from "bcryptjs";
import {
  insertPankajReportSchema,
  insertTaxInvoiceSchema,
  insertTaxInvoiceItemSchema,
  employeeNominations,
  nominationNominees,
  employees,
  canteenSales,
  salesInvoicePoIds,
  whatsappItemAliases
} from "@shared/schema";
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { isoBase64URL, isoUint8Array } from '@simplewebauthn/server/helpers';
import { eq, desc } from "drizzle-orm";
import { registerEmployeeImportRoutes } from "./employee-import-routes";
import { startWhatsAppBot } from "./whatsapp-bot";
import { scanGroceryImage } from "./grocery-scan";
import { registerVoiceItemRoutes } from "./voice-item-routes";
import { registerFlashMessageRoutes } from "./flash-message-routes";
import { changePasswordHandler } from "./change-password";
import { registerMealRegisterRoutes } from "./meal-register-routes";
import { saveUblContractorMeals } from "./daily-entry-save";
import { getPecRates, setPecRates, ensurePecRates } from "./pec-rate-history";
import { PEC_RATE_KEYS, type PecRateKey } from "../shared/pec-rate-history";
import { DATE_ENTRY_RATE_DEFAULTS, type RateClient } from "../shared/date-entry-rates";
import { getCurrentRates, getRateHistory, bulkUpdateRates } from "./rate-history";

const webauthnRegChallenges = new Map<number, string>();
const webauthnAuthChallenges = new Map<number, string>();

type SalaryRecordLike = {
  month: number;
  year: number;
  clientName?: string | null;
  basicWage?: string | number | null;
  da?: string | number | null;
  hra?: string | number | null;
  otherAllowance?: string | number | null;
  overtimeHours?: string | number | null;
  overtimeAmount?: string | number | null;
  lwf?: string | number | null;
  advanceDeduction?: string | number | null;
  fineDeduction?: string | number | null;
  otherDeduction?: string | number | null;
};

function recalculateSalaryRecord(
  record: SalaryRecordLike,
  overtime?: { hours: number; amount: number },
  includeHra = false,
) {
  const overtimeHours = overtime?.hours ?? (Number(record.overtimeHours) || 0);
  const overtimeAmount = overtime?.amount ?? (Number(record.overtimeAmount) || 0);
  const basicWage = Number(record.basicWage) || 0;
  const da = Number(record.da) || 0;
  const fixedHra = includeHra ? Number(record.hra) || 0 : 0;
  const hra5 = includeHra ? Number(record.otherAllowance) || 0 : 0;
  const hra = fixedHra + hra5;
  const grossWage = Math.round((basicWage + da + hra + overtimeAmount) * 100) / 100;
  const { pfDeduction, esicDeduction } = calculatePfAndEsic(basicWage, grossWage);
  const professionalTax = calculateProfessionalTax(grossWage, record.month, record.year);
  const lwf = Number(record.lwf) || 0;
  const advanceDeduction = Number(record.advanceDeduction) || 0;
  const fineDeduction = Number(record.fineDeduction) || 0;
  const otherDeduction = Number(record.otherDeduction) || 0;
  const totalDeduction = Math.round(
    (pfDeduction + esicDeduction + professionalTax + lwf + advanceDeduction + fineDeduction + otherDeduction) * 100,
  ) / 100;
  const netPay = Math.round((grossWage - totalDeduction) * 100) / 100;

  return {
    ...record,
    hra: String(fixedHra),
    otherAllowance: String(hra5),
    overtimeHours: String(overtimeHours),
    overtimeAmount: String(overtimeAmount),
    grossWage: String(grossWage),
    pfDeduction: String(pfDeduction),
    esicDeduction: String(esicDeduction),
    professionalTax: String(professionalTax),
    totalDeduction: String(totalDeduction),
    netPay: String(netPay),
  };
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  if (req.session.role !== "admin") {
    return res.status(403).json({ message: "Admin access required" });
  }
  next();
}

// Loads the current user from the DB so permission changes apply without re-login.
async function loadLiveUser(req: Request): Promise<{ role: string; clientName: string | null; permissions: string[] } | null> {
  if (!req.session.userId) return null;
  const user = await storage.getUserById(req.session.userId);
  if (!user || !user.isActive) return null;
  req.session.role = user.role;
  req.session.clientName = user.clientName;
  req.session.permissions = user.permissions ?? [];
  return { role: user.role, clientName: user.clientName, permissions: user.permissions ?? [] };
}

// `group` is the fallback key; tab-owned API paths are resolved from API_TAB_RULES in shared/permissions.ts.
function requirePermission(group: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await loadLiveUser(req);
      if (!user) {
        return res.status(401).json({ message: "Not authenticated" });
      }
      if (user.role === "admin") {
        return next();
      }
      const needed = apiPermissionKeys(req.path, group, req.method);
      if (!needed.some(k => user.permissions.includes(k))) {
        return res.status(403).json({ message: "You do not have permission to access this feature" });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

// Sales invoice data is limited to the user's own client (admin sees all).
function salesClientScope(req: Request): string | null {
  if (req.session.role === "admin") return null;
  return req.session.clientName ?? "";
}


function isPastMonth(month: number, year: number): boolean {
  const now = new Date();
  const curY = now.getFullYear();
  const curM = now.getMonth() + 1;
  return year < curY || (year === curY && month < curM);
}

function isCurrentMonth(month: number, year: number): boolean {
  const now = new Date();
  return year === now.getFullYear() && month === now.getMonth() + 1;
}

function monthYearFromEntryDate(entryDate: unknown): { month: number; year: number } {
  const parts = String(entryDate ?? "").split("-");
  return { year: Number(parts[0]), month: Number(parts[1]) };
}

function isValidPaymentTimestamp(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string") return false;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return false;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  return parsed.getUTCFullYear() === Number(year)
    && parsed.getUTCMonth() === Number(month) - 1
    && parsed.getUTCDate() === Number(day)
    && parsed.getUTCHours() === Number(hour)
    && parsed.getUTCMinutes() === Number(minute)
    && parsed.getUTCSeconds() === Number(second);
}

function pecPastMonthBlocked(req: Request, month: number, year: number): boolean {
  if (req.session.role === "admin") return false;
  if (!Number.isFinite(month) || !Number.isFinite(year)) return false;
  return isPastMonth(month, year);
}

function effectiveClientName(req: Request, supplied: string | undefined): string | undefined | false {
  if (req.session.role === "admin") return supplied;
  const sessionClient = req.session.clientName;
  if (!sessionClient) return false;
  return sessionClient;
}
// Non-admin users may only touch employees of their own client. Returns false when out of scope.
function mayAccessEmployee(req: Request, emp: { clientName: string | null } | undefined): boolean {
  if (!emp) return false;
  if (req.session.role === "admin") return true;
  const sessionClient = req.session.clientName;
  if (!sessionClient) return false;
  return emp.clientName === sessionClient;
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  const validIsoDate = (value: unknown): value is string => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  const recordDays = (issueDate: string, expiryDate: string) =>
    Math.floor((Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${issueDate}T00:00:00Z`)) / 86400000);

  app.get("/api/canteen-coupons", requireAdmin, async (req, res) => {
    try {
      const { date, month, year, client } = req.query as Record<string, string | undefined>;
      const where: string[] = [];
      const params: any[] = [];
      if (date && validIsoDate(date)) { where.push("coupon_date = ?"); params.push(date); }
      else if (month && /^\d{4}-\d{2}$/.test(month)) { where.push("DATE_FORMAT(coupon_date, '%Y-%m') = ?"); params.push(month); }
      else if (year && /^\d{4}$/.test(year)) { where.push("YEAR(coupon_date) = ?"); params.push(Number(year)); }
      if (client && client.trim()) { where.push("client_name = ?"); params.push(client.trim()); }
      const [rows] = await pool.query(
        `SELECT id, client_name AS clientName, meal_category AS mealCategory, variant,
          DATE_FORMAT(coupon_date, '%Y-%m-%d') AS date, coupon_time AS time
         FROM canteen_coupons ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY coupon_date DESC, id DESC LIMIT 20000`,
        params,
      );
      res.json(rows);
    } catch (error) {
      console.error("GET /api/canteen-coupons failed:", error);
      res.status(500).json({ message: "Could not load coupons" });
    }
  });

  app.post("/api/canteen-coupons", requireAdmin, async (req, res) => {
    try {
      const { clientName, mealCategory, variant, date, time } = req.body ?? {};
      if (typeof clientName !== "string" || !clientName.trim()) return res.status(400).json({ message: "Client name is required" });
      if (!["Breakfast", "Lunch", "Evening Snacks", "Night Snacks"].includes(mealCategory)) return res.status(400).json({ message: "Invalid meal category" });
      if (!["Veg", "Non-Veg", "N/A"].includes(variant)) return res.status(400).json({ message: "Invalid coupon type" });
      if (!validIsoDate(date) || typeof time !== "string" || !/^\d{1,2}:\d{2}$/.test(time)) return res.status(400).json({ message: "Invalid date or time" });
      const [result]: any = await pool.query(
        `INSERT INTO canteen_coupons (client_name, meal_category, variant, coupon_date, coupon_time, issued_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [clientName.trim(), mealCategory, variant, date, time, req.session.userId ?? null],
      );
      res.status(201).json({ id: result.insertId });
    } catch (error) {
      console.error("POST /api/canteen-coupons failed:", error);
      res.status(500).json({ message: "Could not issue coupon" });
    }
  });

  app.get("/api/licence-agreements", requirePermission("labour_licence_agreement"), async (_req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT id, record_type AS recordType, client_name AS clientName,
          licence_name AS licenceName, licence_number AS licenceNumber,
          DATE_FORMAT(date_of_issue, '%Y-%m-%d') AS dateOfIssue,
          DATE_FORMAT(expiry_date, '%Y-%m-%d') AS expiryDate,
          DATE_FORMAT(renewal_date, '%Y-%m-%d') AS renewalDate,
          validity_days AS validityDays, attachment_name AS attachmentName
         FROM licence_agreements ORDER BY renewal_date ASC, id DESC`,
      );
      res.json(rows);
    } catch (error) {
      console.error("GET /api/licence-agreements failed:", error);
      res.status(500).json({ message: "Could not load licence and agreement records" });
    }
  });

  app.post("/api/licence-agreements", requirePermission("labour_licence_agreement"), async (req, res) => {
    try {
      const {
        recordType, clientName, licenceName, licenceNumber, dateOfIssue,
        expiryDate, renewalDate, attachmentBase64, attachmentName,
      } = req.body ?? {};
      if (!["LICENCE", "AGREEMENT"].includes(recordType)) {
        return res.status(400).json({ message: "Choose Licence or Agreement" });
      }
      if (![clientName, licenceName, licenceNumber].every((v) => typeof v === "string" && v.trim())) {
        return res.status(400).json({ message: "Client name, record name and number are required" });
      }
      if (![dateOfIssue, expiryDate, renewalDate].every(validIsoDate)) {
        return res.status(400).json({ message: "Issue, expiry and renewal dates must be valid dates" });
      }
      const validityDays = recordDays(dateOfIssue, expiryDate);
      if (validityDays < 0) return res.status(400).json({ message: "Expiry date cannot be before issue date" });
      let attachment: Buffer | null = null;
      if (attachmentBase64) {
        const encoded = String(attachmentBase64).replace(/^data:application\/pdf;base64,/, "");
        attachment = Buffer.from(encoded, "base64");
        if (attachment.length > 10 * 1024 * 1024) return res.status(400).json({ message: "PDF must be 10 MB or smaller" });
        if (!attachment.subarray(0, 1024).toString("latin1").includes("%PDF-")) return res.status(400).json({ message: "Attachment must be a valid PDF file" });
      }
      const [result]: any = await pool.query(
        `INSERT INTO licence_agreements
          (record_type, client_name, licence_name, licence_number, date_of_issue, expiry_date,
           renewal_date, validity_days, attachment_name, attachment)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [recordType, clientName.trim(), licenceName.trim(), licenceNumber.trim(), dateOfIssue,
          expiryDate, renewalDate, validityDays, attachment ? String(attachmentName || "document.pdf").slice(0, 255) : null, attachment],
      );
      res.status(201).json({ id: result.insertId });
    } catch (error) {
      console.error("POST /api/licence-agreements failed:", error);
      const detail = (error as any)?.sqlMessage || (error as any)?.message || "";
      res.status(500).json({ message: `Could not save licence or agreement record${detail ? `: ${String(detail).slice(0, 160)}` : ""}` });
    }
  });

  app.put("/api/licence-agreements/:id", requirePermission("labour_licence_agreement"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const {
        recordType, clientName, licenceName, licenceNumber, dateOfIssue,
        expiryDate, renewalDate, attachmentBase64, attachmentName,
      } = req.body ?? {};
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid record ID" });
      if (!["LICENCE", "AGREEMENT"].includes(recordType)) return res.status(400).json({ message: "Choose Licence or Agreement" });
      if (![clientName, licenceName, licenceNumber].every((v) => typeof v === "string" && v.trim())) {
        return res.status(400).json({ message: "Client name, record name and number are required" });
      }
      if (![dateOfIssue, expiryDate, renewalDate].every(validIsoDate)) {
        return res.status(400).json({ message: "Issue, expiry and renewal dates must be valid dates" });
      }
      const validityDays = recordDays(dateOfIssue, expiryDate);
      if (validityDays < 0) return res.status(400).json({ message: "Expiry date cannot be before issue date" });

      let attachmentUpdate = "";
      const values: any[] = [
        recordType, clientName.trim(), licenceName.trim(), licenceNumber.trim(),
        dateOfIssue, expiryDate, renewalDate, validityDays,
      ];
      if (attachmentBase64 === null) {
        attachmentUpdate = ", attachment_name = NULL, attachment = NULL";
      } else if (attachmentBase64) {
        const encoded = String(attachmentBase64).replace(/^data:application\/pdf;base64,/, "");
        const attachment = Buffer.from(encoded, "base64");
        if (attachment.length > 10 * 1024 * 1024) return res.status(400).json({ message: "PDF must be 10 MB or smaller" });
        if (!attachment.subarray(0, 1024).toString("latin1").includes("%PDF-")) return res.status(400).json({ message: "Attachment must be a valid PDF file" });
        attachmentUpdate = ", attachment_name = ?, attachment = ?";
        values.push(String(attachmentName || "document.pdf").slice(0, 255), attachment);
      }
      values.push(id);
      const [result]: any = await pool.query(
        `UPDATE licence_agreements SET record_type = ?, client_name = ?, licence_name = ?,
          licence_number = ?, date_of_issue = ?, expiry_date = ?, renewal_date = ?, validity_days = ?
          ${attachmentUpdate} WHERE id = ?`,
        values,
      );
      if (!result.affectedRows) return res.status(404).json({ message: "Record not found" });
      res.json({ success: true });
    } catch (error) {
      console.error("PUT /api/licence-agreements/:id failed:", error);
      const detail = (error as any)?.sqlMessage || (error as any)?.message || "";
      res.status(500).json({ message: `Could not update licence or agreement record${detail ? `: ${String(detail).slice(0, 160)}` : ""}` });
    }
  });

  app.get("/api/licence-agreements/:id/attachment", requirePermission("labour_licence_agreement"), async (req, res) => {
    try {
      const [rows]: any = await pool.execute(
        "SELECT attachment, attachment_name FROM licence_agreements WHERE id = ? AND attachment IS NOT NULL",
        [Number(req.params.id)],
      );
      if (!rows.length) return res.status(404).json({ message: "PDF attachment not found" });
      const filename = String(rows[0].attachment_name || "document.pdf").replace(/[^\w.-]/g, "_");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(rows[0].attachment);
    } catch (error) {
      console.error("GET licence agreement attachment failed:", error);
      res.status(500).json({ message: "Could not download attachment" });
    }
  });

  app.delete("/api/licence-agreements/:id", requirePermission("labour_licence_agreement"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid record ID" });
      const [result]: any = await pool.execute("DELETE FROM licence_agreements WHERE id = ?", [id]);
      if (!result.affectedRows) return res.status(404).json({ message: "Record not found" });
      res.json({ success: true });
    } catch (error) {
      console.error("DELETE /api/licence-agreements/:id failed:", error);
      res.status(500).json({ message: "Could not delete record" });
    }
  });

  // --- CANTEEN POS SAVE DATA API ---
  app.post('/api/save-sales', async (req: Request, res: Response) => {
    try {
      const data = req.body;
      const today = new Date().toISOString().split('T')[0];

      const values = {
        bfCount: data.bfCount,
        bfAmt: data.bfAmt,
        luVeg: data.luVeg,
        luNonVeg: data.luNonVeg,
        luAmt: data.luAmt,
        evVeg: data.evVeg,
        evNonVeg: data.evNonVeg,
        evAmt: data.evAmt,
        niCount: data.niCount,
        niAmt: data.niAmt,
        grandTotal: data.grandTotal,
        totalRevenue: data.totalRevenue,
      };

      await db
        .insert(canteenSales)
        .values({ recordDate: today, ...values })
        .onDuplicateKeyUpdate({
          set: values,
        });

      res.status(200).json({ success: true, message: "Data Saved to Database!" });
    } catch (error: any) {
      console.error("Database Insert Error:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // --- REPORT FETCH API ---
  app.get('/api/get-report', async (req: Request, res: Response) => {
    try {
      const queryDate = String(req.query.date ?? "");
      if (!queryDate) {
        return res.status(400).json({ message: "date query parameter is required" });
      }

      const record = await db
        .select()
        .from(canteenSales)
        .where(eq(canteenSales.recordDate, queryDate));

      if (record.length > 0) {
        res.status(200).json(record[0]);
      } else {
        res.status(404).json({ message: "Is date ka data maujood nahi hai." });
      }
    } catch (error: any) {
      console.error("Fetch Error:", error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // === AUTH ROUTES (no auth required) ===
  app.post(api.auth.login.path, async (req, res) => {
    try {
      const { username, password } = api.auth.login.input.parse(req.body);
      const user = await storage.getUserByUsername(username);
      if (!user) {
        return res.status(401).json({ message: "Invalid username or password" });
      }
      if (!user.isActive) {
        return res.status(401).json({ message: "Account is disabled" });
      }
      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        return res.status(401).json({ message: "Invalid username or password" });
      }
      req.session.userId = user.id;
      req.session.username = user.username;
      req.session.role = user.role;
      req.session.clientName = user.clientName;
      req.session.displayName = user.displayName;
      req.session.permissions = user.permissions;
      req.session.employeeId = user.employeeId;
      req.session.save((err) => {
        if (err) {
          console.error("Session save error:", err);
          return res.status(500).json({ message: "Session save failed" });
        }
        res.json({ id: user.id, username: user.username, displayName: user.displayName, role: user.role, clientName: user.clientName, permissions: user.permissions, employeeId: user.employeeId });
      });
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message });
      }
      throw err;
    }
  });

  app.post("/api/auth/change-password", requireAuth, changePasswordHandler(storage));

  const loginChallenges = new Map<string, string>();

  app.post("/api/auth/webauthn/login/challenge", async (req, res) => {
    try {
      const { username } = req.body;
      if (!username) return res.status(400).json({ message: "Username is required" });
      const user = await storage.getUserByUsername(username);
      if (!user || !user.isActive) return res.status(400).json({ message: "User not found or disabled" });
      if (!user.employeeId) return res.status(400).json({ message: "No fingerprint linked to this account" });
      const creds = await storage.getEmployeeWebAuthnCredentials(Number(user.employeeId));
      if (!creds.length) return res.status(400).json({ message: "No fingerprint registered. Ask admin to enrol your fingerprint first." });
      const rpID = req.hostname;
      const options = await generateAuthenticationOptions({
        rpID,
        timeout: 60000,
        allowCredentials: creds.map((c: any) => ({
          id: bufToStr(c.credential_id),
          type: "public-key" as const,
          transports: JSON.parse(bufToStr(c.transports || "[]")),
        })),
        userVerification: "required",
      });
      loginChallenges.set(username, options.challenge);
      res.json(options);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.post("/api/auth/webauthn/login/verify", async (req, res) => {
    try {
      const { username, authenticationResponse } = req.body;
      const challenge = loginChallenges.get(username);
      if (!challenge) return res.status(400).json({ message: "No challenge found. Please try again." });
      const user = await storage.getUserByUsername(username);
      if (!user || !user.isActive) return res.status(400).json({ message: "User not found or disabled" });
      if (!user.employeeId) return res.status(400).json({ message: "No fingerprint linked to this account" });
      const rpID = req.hostname;
      const origin = (req.headers.origin as string) || `https://${rpID}`;
      const creds = await storage.getEmployeeWebAuthnCredentials(Number(user.employeeId));
      const cred = creds.find((c: any) => bufToStr(c.credential_id) === authenticationResponse.id);
      if (!cred) return res.status(400).json({ message: "Credential not found for this device" });
      const verification = await verifyAuthenticationResponse({
        response: authenticationResponse,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: bufToStr(cred.credential_id),
          publicKey: isoBase64URL.toBuffer(bufToStr(cred.public_key)),
          counter: Number(cred.counter),
          transports: JSON.parse(bufToStr(cred.transports || "[]")),
        },
      });
      if (!verification.verified) return res.status(400).json({ message: "Fingerprint verification failed" });
      await storage.updateWebAuthnCounter(bufToStr(cred.credential_id), verification.authenticationInfo.newCounter);
      loginChallenges.delete(username);
      req.session.userId = user.id;
      req.session.username = user.username;
      req.session.role = user.role;
      req.session.clientName = user.clientName;
      req.session.displayName = user.displayName;
      req.session.permissions = user.permissions;
      req.session.employeeId = user.employeeId;
      req.session.save((err) => {
        if (err) return res.status(500).json({ message: "Session save failed" });
        res.json({ id: user.id, username: user.username, displayName: user.displayName, role: user.role, clientName: user.clientName, permissions: user.permissions, employeeId: user.employeeId });
      });
    } catch (err: any) { res.status(400).json({ message: err.message || "Authentication failed" }); }
  });

  app.post(api.auth.logout.path, (req, res) => {
    req.session.destroy((err) => {
      if (err) return res.status(500).json({ message: "Failed to logout" });
      res.json({ success: true });
    });
  });

  app.get(api.auth.me.path, async (req, res) => {
    if (!req.session.userId) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    const live = await loadLiveUser(req);
    if (!live) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    res.json({
      id: req.session.userId,
      displayName: req.session.displayName,
      role: live.role,
      clientName: live.clientName,
      username: req.session.username || "",
      permissions: live.permissions,
      employeeId: req.session.employeeId || null,
    });
  });

  // Brute-force protection for the admin PIN: 5 failed attempts per session/IP -> 15 min lockout.
  const pinAttempts = new Map<string, { count: number; lockedUntil: number }>();
  const pinKey = (req: any) => (req.ip || req.socket?.remoteAddress || "unknown") + ":" + (req.session?.userId || "anon");
  const pinLockout = (req: any, res: any, next: any) => {
    const key = pinKey(req);
    const state = pinAttempts.get(key);
    if (state && state.lockedUntil > Date.now()) {
      const secs = Math.ceil((state.lockedUntil - Date.now()) / 1000);
      return res.status(429).json({ message: `Too many failed attempts. Try again in ${secs}s.` });
    }
    next();
  };

  app.post(api.admin.verifyPin.path, requireAdmin, pinLockout, async (req, res) => {
    try {
      const { pin } = api.admin.verifyPin.input.parse(req.body);
      const valid = await storage.verifyAdminPin(pin);
      const key = pinKey(req);
      if (!valid) {
        const state = pinAttempts.get(key) || { count: 0, lockedUntil: 0 };
        state.count += 1;
        if (state.count >= 5) state.lockedUntil = Date.now() + 15 * 60 * 1000;
        pinAttempts.set(key, state);
      } else {
        pinAttempts.delete(key);
      }
      res.json({ valid });
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message });
      }
      throw err;
    }
  });

  // Force a PIN change when the default "1234" is still in use.
  app.get("/api/admin/pin-status", requireAdmin, async (_req, res) => {
    const isDefault = await storage.isAdminPinDefault();
    res.json({ mustChange: isDefault });
  });

  app.post(api.admin.changePin.path, requireAdmin, async (req, res) => {
    try {
      const { currentPin, newPin } = api.admin.changePin.input.parse(req.body);
      const valid = await storage.verifyAdminPin(currentPin);
      if (!valid) return res.status(400).json({ message: "Current PIN is incorrect" });
      await storage.setAdminPin(newPin);
      res.json({ success: true });
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message });
      }
      throw err;
    }
  });

  app.get("/api/rates/current", requireAdmin, async (req, res) => {
    const month = z.string().regex(/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/).safeParse(req.query.month);
    if (!month.success) return res.status(400).json({ message: "month must be YYYY-MM" });
    try {
      res.json(await getCurrentRates(month.data));
    } catch (error) {
      console.error("[rates] current lookup failed", error);
      res.status(500).json({ message: "Failed to load rates" });
    }
  });

  app.get("/api/rates/history/:clientId", requireAdmin, async (req, res) => {
    const clientId = z.coerce.number().int().positive().safeParse(req.params.clientId);
    if (!clientId.success) return res.status(400).json({ message: "Invalid client id" });
    try {
      res.json(await getRateHistory(clientId.data));
    } catch (error) {
      console.error("[rates] history lookup failed", error);
      res.status(500).json({ message: "Failed to load rate history" });
    }
  });

  app.post("/api/rates/bulk-update", requireAdmin, async (req, res) => {
    const body = z.object({
      effectiveFrom: z.string().regex(/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/),
      changes: z.array(z.object({
        clientId: z.coerce.number().int().positive(),
        itemId: z.coerce.number().int().positive(),
        rate: z.coerce.number().finite().min(0).max(9999999.999),
      })).max(500),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Invalid rate update payload", issues: body.error.issues });
    try {
      await bulkUpdateRates(body.data.effectiveFrom, body.data.changes);
      res.json({ ok: true, updated: body.data.changes.length });
    } catch (error: any) {
      const status = error?.message?.includes("previous month") ? 400 : 500;
      if (status === 500) console.error("[rates] bulk update failed", error);
      res.status(status).json({ message: status === 400 ? error.message : "Failed to update rates" });
    }
  });

  // === EMPLOYEE SELF-SERVICE ROUTES ===
  app.get("/api/employee/me", requireAuth, async (req, res) => {
    const employeeId = req.session.employeeId;
    if (!employeeId) return res.status(404).json({ message: "No linked employee" });
    const emp = await storage.getEmployee(employeeId);
    if (!emp) return res.status(404).json({ message: "Employee not found" });
    res.json(emp);
  });

  app.get("/api/employee/me/attendance", requireAuth, async (req, res) => {
    const employeeId = req.session.employeeId;
    if (!employeeId) return res.status(404).json({ message: "No linked employee" });
    const { month, year } = req.query;
    if (!month || !year) return res.status(400).json({ message: "month and year required" });
    const record = await storage.getAttendanceByEmployeeId(employeeId, Number(month), Number(year));
    if (!record) return res.status(404).json({ message: "No attendance record" });
    res.json(record);
  });

  app.get("/api/employee/me/salary", requireAuth, async (req, res) => {
    const employeeId = req.session.employeeId;
    if (!employeeId) return res.status(404).json({ message: "No linked employee" });
    const { month, year } = req.query;
    if (!month || !year) return res.status(400).json({ message: "month and year required" });
    const record = await storage.getSalaryByEmployeeId(employeeId, Number(month), Number(year));
    if (!record) return res.status(404).json({ message: "No salary record" });
    const emp = await storage.getEmployee(employeeId);
    const otRecords = await storage.getOvertimeRecords(emp?.clientName || record?.clientName || "");
    const empOt = otRecords.filter(ot => {
      if (ot.employeeId !== employeeId) return false;
      const d = new Date(ot.date);
      return d.getMonth() + 1 === Number(month) && d.getFullYear() === Number(year);
    });
    let otHours = 0, otAmount = 0;
    for (const ot of empOt) {
      otHours += Number(ot.overtimeHours) || 0;
      otAmount += Number(ot.overtimeAmount) || 0;
    }
    const salaryClientName = emp?.clientName || record.clientName || "";
    const salaryClient = (await storage.getClientNames()).find(c => c.name === salaryClientName);
    const result = recalculateSalaryRecord(record, {
      hours: Math.round(otHours * 100) / 100,
      amount: Math.round(otAmount),
    }, usesLegacyHra(salaryClientName, salaryClient?.stateName));
    res.json(result);
  });

  app.get("/api/employee/me/shift-duty", requireAuth, async (req, res) => {
    const employeeId = req.session.employeeId;
    if (!employeeId) return res.status(404).json({ message: "No linked employee" });
    const { month, year } = req.query;
    if (!month || !year) return res.status(400).json({ message: "month and year required" });
    const row = await storage.getEmployeeShiftDuty(employeeId, Number(month), Number(year));
    if (!row) return res.status(404).json({ message: "No shift duty record" });
    res.json(row);
  });

  // === USER MANAGEMENT ROUTES (admin only) ===
  app.get(api.users.list.path, requireAdmin, async (req, res) => {
    const users = await storage.getUsers();
    res.json(users);
  });

  app.post(api.users.create.path, requireAdmin, async (req, res) => {
    try {
      const input = api.users.create.input.parse(req.body);
      const user = await storage.createUser(input);
      res.status(201).json(user);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message });
      }
      if (err instanceof Error && 'code' in (err as any) && (err as any).code === '23505') {
        return res.status(400).json({ message: 'This username already exists.' });
      }
      throw err;
    }
  });

  app.patch(api.users.update.path, requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const existing = await storage.getUserById(id);
      if (!existing) return res.status(404).json({ message: "User not found" });
      if (existing.username === 'admin') return res.status(403).json({ message: "Cannot edit the admin account" });
      const input = api.users.update.input.parse(req.body);
      const user = await storage.updateUser(id, input);
      res.json(user);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message });
      }
      throw err;
    }
  });

  app.delete(api.users.delete.path, requireAdmin, async (req, res) => {
    await storage.deleteUser(Number(req.params.id));
    res.status(204).send();
  });

  // === PROTECTED ROUTES (require auth) ===
  registerVoiceItemRoutes(app, requirePermission("expense"), {
    getItems: () => storage.getItemMasterItems(),
    getAliases: async () => new Map((await db.select().from(whatsappItemAliases)).map(row => [row.aliasKey, row.itemId])),
    saveAlias: async (aliasKey, itemId) => {
      await db.insert(whatsappItemAliases).values({ aliasKey, itemId }).onDuplicateKeyUpdate({ set: { itemId } });
    },
  });

  app.get(api.reports.list.path, requirePermission('expense'), async (req, res) => {
    const reports = await storage.getReports();
    res.json(reports);
  });

  app.get(api.reports.get.path, requirePermission('expense'), async (req, res) => {
    const report = await storage.getReport(Number(req.params.id));
    if (!report) {
      return res.status(404).json({ message: 'Report not found' });
    }
    res.json(report);
  });

  app.post(api.reports.create.path, requirePermission('expense'), async (req, res) => {
    try {
      const input = api.reports.create.input.parse(req.body);
      const report = await storage.createReport(input);
      res.status(201).json(report);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      if (err instanceof Error && 'code' in (err as any) && (err as any).code === '23505') {
        return res.status(400).json({ message: 'A report for this date already exists. Each day can only have one report.' });
      }
      throw err;
    }
  });

  app.put(api.reports.update.path, requirePermission('expense'), async (req, res) => {
    try {
      const input = api.reports.update.input.parse(req.body);
      const report = await storage.updateReport(Number(req.params.id), input);
      res.json(report);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      if (err instanceof Error && err.message === "Report not found") {
        return res.status(404).json({ message: "Report not found" });
      }
      throw err;
    }
  });

  app.delete(api.reports.delete.path, requireAdmin, async (req, res) => {
    await storage.deleteReport(Number(req.params.id));
    res.status(204).send();
  });

  app.get('/api/reports/previous-balance/:date', requirePermission('expense'), async (req, res) => {
    const balance = await storage.getPreviousDayBalance(req.params.date as string);
    res.json({ balance });
  });

  app.get(api.vegetables.lastPrices.path, requirePermission('expense'), async (req, res) => {
    const prices = await storage.getLastVegetablePrices();
    res.json(prices);
  });

  app.get(api.vegetables.list.path, requirePermission('expense'), async (req, res) => {
    const items = await storage.getVegetableItems();
    res.json(items);
  });

  app.post(api.vegetables.create.path, requireAdmin, async (req, res) => {
    try {
      const input = api.vegetables.create.input.parse(req.body);
      const item = await storage.createVegetableItem(input);
      res.status(201).json(item);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      throw err;
    }
  });

  app.put(api.vegetables.update.path, requireAdmin, async (req, res) => {
    try {
      const input = api.vegetables.update.input.parse(req.body);
      const item = await storage.updateVegetableItem(Number(req.params.id), input);
      res.json(item);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      if (err instanceof Error && err.message === "Vegetable not found") {
        return res.status(404).json({ message: "Vegetable not found" });
      }
      throw err;
    }
  });

  app.delete(api.vegetables.delete.path, requireAdmin, async (req, res) => {
    await storage.deleteVegetableItem(Number(req.params.id));
    res.status(204).send();
  });

  // === CASH SEAL ROUTES ===
  app.get('/api/cash-seals/by-date/:date', requireAuth, async (req, res) => {
    const dateStr = req.params.date;
    const seals = await storage.getCashSeals();
    const seal = seals.find((s: any) => s.date === dateStr);
    res.json({ totalGivenToAkbarAli: seal ? Number(seal.totalGivenToAkbarAli) || 0 : 0 });
  });

  app.get(api.cashSeals.list.path, requirePermission('cashseal'), async (req, res) => {
    const seals = await storage.getCashSeals();
    res.json(seals);
  });

  app.get('/api/cash-seals/:id', requirePermission('cashseal'), async (req, res) => {
    const id = Number(req.params.id);
    const seal = await storage.getCashSeal(id);
    if (!seal) return res.status(404).json({ message: "Cash seal not found" });
    res.json(seal);
  });

  app.post(api.cashSeals.create.path, requirePermission('cashseal'), async (req, res) => {
    try {
      const input = api.cashSeals.create.input.parse(req.body);
      const seal = await storage.createCashSeal(input);
      if (seal?.reportId) {
        await storage.syncCashSealToReport(seal.reportId, Number(input.totalGivenToAkbarAli) || 0);
      }
      res.status(201).json(seal);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      throw err;
    }
  });

  app.put('/api/cash-seals/:id', requirePermission('cashseal'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const seal = await storage.updateCashSeal(id, req.body);
      if (seal?.reportId) {
        await storage.syncCashSealToReport(seal.reportId, Number(req.body.totalGivenToAkbarAli) || 0);
      }
      res.json(seal);
    } catch (err) {
      throw err;
    }
  });

  app.delete('/api/cash-seals/:id', requirePermission('cashseal'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      await storage.deleteCashSeal(id);
      res.json({ success: true });
    } catch (err) {
      throw err;
    }
  });

  // === INVENTORY ROUTES ===
  app.get(api.inventory.list.path, requirePermission('inventory'), async (req, res) => {
    const inventories = await storage.getInventories();
    res.json(inventories);
  });

  app.get(api.inventory.get.path, requirePermission('inventory'), async (req, res) => {
    const inv = await storage.getInventory(Number(req.params.id));
    if (!inv) return res.status(404).json({ message: 'Inventory not found' });
    res.json(inv);
  });

  app.post(api.inventory.create.path, requirePermission('inventory'), async (req, res) => {
    try {
      const input = api.inventory.create.input.parse(req.body);
      const inv = await storage.createInventory(input);
      res.status(201).json(inv);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      if (err instanceof Error && 'code' in (err as any) && (err as any).code === '23505') {
        return res.status(400).json({ message: 'An inventory record for this date already exists.' });
      }
      throw err;
    }
  });

  app.put(api.inventory.update.path, requirePermission('inventory'), async (req, res) => {
    try {
      const input = api.inventory.update.input.parse(req.body);
      const inv = await storage.updateInventory(Number(req.params.id), input);
      res.json(inv);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      if (err instanceof Error && err.message === "Inventory not found") {
        return res.status(404).json({ message: "Inventory not found" });
      }
      throw err;
    }
  });

  app.delete(api.inventory.delete.path, requireAdmin, async (req, res) => {
    await storage.deleteInventory(Number(req.params.id));
    res.status(204).send();
  });

  // === MENU ROUTES ===
  app.get(api.menus.list.path, requirePermission('menu'), async (req, res) => {
    const menus = await storage.getSavedMenus();
    res.json(menus);
  });

  app.get(api.menus.get.path, requirePermission('menu'), async (req, res) => {
    const menu = await storage.getSavedMenu(Number(req.params.id));
    if (!menu) return res.status(404).json({ message: "Menu not found" });
    res.json(menu);
  });

  app.post(api.menus.create.path, requirePermission('menu'), async (req, res) => {
    try {
      const input = api.menus.create.input.parse(req.body);
      const menu = await storage.createSavedMenu(input);
      try {
        const menuData = JSON.parse(input.menuData);
        const menuItemNames = Array.from(new Set(Object.values(menuData).filter((v): v is string => typeof v === 'string' && v.trim().length > 0)));
        if (menuItemNames.length > 0) {
          await storage.saveItemNames(menuItemNames as string[], 'menu');
        }
      } catch {}
      res.status(201).json(menu);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      throw err;
    }
  });

  app.put('/api/menus/:id', requirePermission('menu'), async (req, res) => {
    try {
      const { clientName, startDate, endDate, menuData } = req.body;
      const menu = await storage.updateSavedMenu(Number(req.params.id), {
        ...(clientName !== undefined && { clientName }),
        ...(startDate !== undefined && { startDate }),
        ...(endDate !== undefined && { endDate }),
        ...(menuData !== undefined && { menuData }),
      });
      if (!menu) return res.status(404).json({ message: "Menu not found" });
      if (menuData) {
        try {
          const parsed = JSON.parse(menuData);
          const names = Array.from(new Set(Object.values(parsed).filter((v): v is string => typeof v === 'string' && v.trim().length > 0)));
          if (names.length > 0) await storage.saveItemNames(names as string[], 'menu');
        } catch {}
      }
      res.json(menu);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete(api.menus.delete.path, requireAdmin, async (req, res) => {
    await storage.deleteSavedMenu(Number(req.params.id));
    res.status(204).send();
  });

  // === PURCHASE REQUEST ROUTES ===
  app.get(api.purchaseRequests.list.path, requirePermission('purchase'), async (req, res) => {
    const requests = await storage.getPurchaseRequests();
    if (req.session.role === 'admin') {
      res.json(requests);
    } else {
      const username = req.session.displayName || req.session.username || '';
      res.json(requests.filter(r => r.createdBy === username));
    }
  });

  app.get(api.purchaseRequests.get.path, requirePermission('purchase'), async (req, res) => {
    const request = await storage.getPurchaseRequest(Number(req.params.id));
    if (!request) return res.status(404).json({ message: "Purchase request not found" });
    if (req.session.role !== 'admin') {
      const username = req.session.displayName || req.session.username || '';
      if (request.createdBy !== username) {
        return res.status(403).json({ message: "Access denied" });
      }
    }
    res.json(request);
  });

  app.post(api.purchaseRequests.create.path, requirePermission('purchase'), async (req, res) => {
    try {
      const input = api.purchaseRequests.create.input.parse(req.body);
      const { status, ...safeInput } = input as any;
      const createdByName = req.session.displayName || req.session.username || '';
      const request = await storage.createPurchaseRequest({ ...safeInput, createdBy: createdByName });
      const itemNames = safeInput.items.map((i: any) => i.itemName).filter((n: string) => n.trim());
      if (itemNames.length > 0) {
        await storage.saveItemNames(itemNames, 'purchase');
      }
      res.status(201).json(request);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      throw err;
    }
  });

  app.put(api.purchaseRequests.update.path, requireAdmin, async (req, res) => {
    try {
      const input = api.purchaseRequests.update.input.parse(req.body);
      const updateData: any = { ...input };
      if (input.status === 'approved') {
        updateData.approvedBy = req.session.displayName || req.session.username || '';
      }
      const request = await storage.updatePurchaseRequest(Number(req.params.id), updateData);
      res.json(request);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      if (err instanceof Error && err.message === "Purchase request not found") {
        return res.status(404).json({ message: "Purchase request not found" });
      }
      throw err;
    }
  });

  app.delete(api.purchaseRequests.delete.path, requireAdmin, async (req, res) => {
    await storage.deletePurchaseRequest(Number(req.params.id));
    res.status(204).send();
  });

  registerVendorRoutes(app, storage, requireAuth, requireAdmin);
  registerMealRegisterRoutes(app, pool, requirePermission, requireAdmin, requireAuth);

  startWhatsAppBot(app).catch((err) => console.error("[whatsapp] failed to start:", err));

  // === PURCHASE INVOICE ROUTES ===
  app.get(api.purchaseInvoices.lastPrices.path, requireAuth, async (req, res) => {
    const prices = await storage.getLastPurchasePrices();
    res.json(prices);
  });

  app.get(api.purchaseInvoices.nextDjNo.path, requirePermission('purchase'), async (req, res) => {
    const djInvoiceNo = await storage.getNextDjInvoiceNo();
    res.json({ djInvoiceNo });
  });

  app.get(api.purchaseInvoices.list.path, requirePermission('purchase'), async (req, res) => {
    const invoices = await storage.getPurchaseInvoices();
    if (req.session.role !== 'admin') {
      const filtered = invoices.filter(inv => inv.createdBy === req.session.displayName || inv.createdBy === req.session.username);
      return res.json(filtered);
    }
    res.json(invoices);
  });

  app.get('/api/expense-items/stock-years', requirePermission('item_stock_report'), async (req, res) => {
    try { res.json(await storage.getExpenseItemStockYears()); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/purchase-invoices/item-stock-years', requireAuth, async (req, res) => {
    try { res.json(await storage.getPurchaseItemStockYears()); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/expense-items/stock-report', requirePermission('item_stock_report'), async (req, res) => {
    try {
      const year = Number(req.query.year) || new Date().getFullYear();
      const category = req.query.category ? String(req.query.category) : undefined;
      const rows = await storage.getExpenseItemStockReport(year, category);
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/purchase-invoices/item-stock-report', requireAuth, async (req, res) => {
    try {
      const year = Number(req.query.year) || new Date().getFullYear();
      const clientName = req.query.client ? String(req.query.client) : undefined;
      const rows = await storage.getItemStockReport(year, clientName);
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/purchase-invoices/item-stock-clients', requireAuth, async (req, res) => {
    try {
      const clients = await storage.getItemStockClients();
      res.json(clients);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/purchase-invoices/price-history', requireAuth, async (req, res) => {
    try {
      const item = String(req.query.item || '').trim();
      if (!item) return res.json([]);
      const from = req.query.from ? String(req.query.from) : undefined;
      const to   = req.query.to   ? String(req.query.to)   : undefined;
      const rows = await storage.getPriceHistory(item, from, to);
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get(api.purchaseInvoices.get.path, requirePermission('purchase'), async (req, res) => {
    const invoice = await storage.getPurchaseInvoice(Number(req.params.id));
    if (!invoice) return res.status(404).json({ message: "Invoice not found" });
    if (req.session.role !== 'admin' && invoice.createdBy !== req.session.displayName && invoice.createdBy !== req.session.username) {
      return res.status(403).json({ message: "Access denied" });
    }
    res.json(invoice);
  });

  app.post(api.purchaseInvoices.create.path, requirePermission('purchase'), async (req, res) => {
    try {
      const input = api.purchaseInvoices.create.input.parse(req.body);
      const createdByName = req.session.displayName || req.session.username || '';
      const invoice = await storage.createPurchaseInvoice({ ...input, createdBy: createdByName });
      res.status(201).json(invoice);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      if (err instanceof Error && err.message.includes('already exists')) {
        return res.status(409).json({ message: err.message });
      }
      throw err;
    }
  });

  app.put(api.purchaseInvoices.update.path, requirePermission('purchase'), async (req, res) => {
    try {
      const existing = await storage.getPurchaseInvoice(Number(req.params.id));
      if (!existing) return res.status(404).json({ message: "Purchase invoice not found" });
      if (req.session.role !== 'admin' && existing.createdBy !== req.session.displayName && existing.createdBy !== req.session.username) {
        return res.status(403).json({ message: "Access denied" });
      }
      const input = api.purchaseInvoices.update.input.parse(req.body);
      const invoice = await storage.updatePurchaseInvoice(Number(req.params.id), input);
      res.json(invoice);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      if (err instanceof Error && err.message === "Purchase invoice not found") {
        return res.status(404).json({ message: "Purchase invoice not found" });
      }
      if (err instanceof Error && err.message.includes('already exists')) {
        return res.status(409).json({ message: err.message });
      }
      throw err;
    }
  });

  app.delete(api.purchaseInvoices.delete.path, requireAdmin, async (req, res) => {
    await storage.deletePurchaseInvoice(Number(req.params.id));
    res.status(204).send();
  });

  app.post('/api/purchase-invoices/renumber-dj', requireAdmin, async (req, res) => {
    try {
      const result = await storage.renumberDjInvoiceNos();
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get('/api/payment-outs', requirePermission('purchase'), async (req: any, res) => {
    try {
      const vendor = req.query.vendor ? String(req.query.vendor) : undefined;
      let rows = await storage.getPaymentOuts(vendor);
      if (req.session.role !== 'admin') {
        const names = [req.session.displayName, req.session.username].filter(Boolean);
        rows = rows.filter((r: any) => names.includes(r.createdBy));
      }
      res.json(rows);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get('/api/payment-outs/unpaid-invoices', requirePermission('purchase'), async (req: any, res) => {
    try {
      const vendor = String(req.query.vendor || '');
      if (!vendor) return res.status(400).json({ message: "vendor is required" });
      const onlyCreatedBy = req.session.role === 'admin'
        ? undefined
        : [req.session.displayName, req.session.username].filter(Boolean);
      const client = req.query.client ? String(req.query.client) : undefined;
      res.json(await storage.getVendorUnpaidInvoices(vendor, onlyCreatedBy, client));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post('/api/payment-outs', requirePermission('purchase'), async (req: any, res) => {
    try {
      const schema = z.object({
        vendorName: z.string().trim().min(1).max(200),
        clientName: z.string().trim().max(200).optional().default(''),
        paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date"),
        amount: z.number().finite().min(0.01).max(99999999),
        utrNo: z.string().max(100).optional().default(''),
        allocations: z.array(z.object({
          invoiceId: z.number().int().positive(),
          amount: z.number().finite().min(0).max(99999999),
        })).max(200).default([]),
      });
      const data = schema.parse(req.body);
      const result = await storage.createPaymentOut({
        ...data,
        createdBy: req.session.displayName || req.session.username || '',
        allowedCreators: req.session.role === 'admin'
          ? undefined
          : [req.session.displayName, req.session.username].filter(Boolean),
      });
      res.status(201).json(result);
    } catch (e: any) {
      if (e instanceof z.ZodError) return res.status(400).json({ message: e.errors[0].message });
      res.status(400).json({ message: e.message });
    }
  });

  app.delete('/api/payment-outs/:id', requirePermission('purchase'), async (req: any, res) => {
    try {
      if (req.session.role !== 'admin') {
        return res.status(403).json({ message: "Only the admin can delete a payment out" });
      }
      await storage.deletePaymentOut(Number(req.params.id));
      res.status(204).end();
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post(api.purchaseInvoices.applyAdvance.path, requirePermission('purchase'), async (req, res) => {
    try {
      const invoice = await storage.getPurchaseInvoice(Number(req.params.id));
      if (!invoice) return res.status(404).json({ message: "Invoice not found" });
      if (req.session.role !== 'admin' && invoice.createdBy !== req.session.displayName && invoice.createdBy !== req.session.username) {
        return res.status(403).json({ message: "Access denied" });
      }
      await storage.applyVendorAdvanceToInvoice(invoice.id);
      await storage.applyExcessToLaterInvoices(invoice.id);
      res.json({ message: "Advance adjustment updated" });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get(api.purchaseInvoices.getPayments.path, requirePermission('purchase'), async (req, res) => {
    const invoice = await storage.getPurchaseInvoice(Number(req.params.id));
    if (!invoice) return res.status(404).json({ message: "Invoice not found" });
    if (req.session.role !== 'admin' && invoice.createdBy !== req.session.displayName && invoice.createdBy !== req.session.username) {
      return res.status(403).json({ message: "Access denied" });
    }
    const payments = await storage.getPurchaseInvoicePayments(Number(req.params.id));
    res.json(payments);
  });

  app.post(api.purchaseInvoices.addPayment.path, requirePermission('purchase'), async (req, res) => {
    try {
      const invoice = await storage.getPurchaseInvoice(Number(req.params.id));
      if (!invoice) return res.status(404).json({ message: "Invoice not found" });
      if (req.session.role !== 'admin' && invoice.createdBy !== req.session.displayName && invoice.createdBy !== req.session.username) {
        return res.status(403).json({ message: "Access denied" });
      }
      const input = api.purchaseInvoices.addPayment.input.parse(req.body);
      const payment = await storage.addPurchaseInvoicePayment({ ...input, invoiceId: Number(req.params.id) });
      res.status(201).json(payment);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message });
      }
      throw err;
    }
  });

  app.patch(api.purchaseInvoices.updatePayment.path, requirePermission('purchase'), async (req, res) => {
    try {
      const payment = await storage.getPurchaseInvoicePaymentById(Number(req.params.id));
      if (!payment) return res.status(404).json({ message: "Payment not found" });
      const invoice = await storage.getPurchaseInvoice(payment.invoiceId);
      if (!invoice) return res.status(404).json({ message: "Invoice not found" });
      if (req.session.role !== 'admin' && invoice.createdBy !== req.session.displayName && invoice.createdBy !== req.session.username) {
        return res.status(403).json({ message: "Access denied" });
      }
      const [poRows] = await pool.query(`SELECT payment_out_id FROM purchase_invoice_payments WHERE id = ?`, [Number(req.params.id)]) as any;
      if (Array.isArray(poRows) && poRows[0]?.payment_out_id) {
        return res.status(400).json({ message: "This entry came from a Payment Out. Edit or delete the Payment Out instead." });
      }
      const input = api.purchaseInvoices.updatePayment.input.parse(req.body);
      const updated = await storage.updatePurchaseInvoicePayment(Number(req.params.id), input);
      res.json(updated);
    } catch (e: any) {
      res.status(400).json({ message: e.message });
    }
  });

  app.delete(api.purchaseInvoices.deletePayment.path, requireAdmin, async (req, res) => {
    const [poRows] = await pool.query(`SELECT payment_out_id FROM purchase_invoice_payments WHERE id = ?`, [Number(req.params.id)]) as any;
    if (Array.isArray(poRows) && poRows[0]?.payment_out_id) {
      return res.status(400).json({ message: "This entry came from a Payment Out. Delete the Payment Out instead." });
    }
    await storage.deletePurchaseInvoicePayment(Number(req.params.id));
    res.status(204).send();
  });

  app.get(api.savedItems.list.path, requireAuth, async (req, res) => {
    const source = req.query.source as string | undefined;
    const items = await storage.getSavedItemNames(source);
    res.json(items);
  });

  app.get(api.clients.list.path, requireAuth, async (req, res) => {
    const items = await storage.getClientNames();
    res.json(items);
  });

  app.post(api.clients.create.path, requireAdmin, async (req, res) => {
    try {
      const input = api.clients.create.input.parse(req.body);
      const item = await storage.createClientName(input);
      res.status(201).json(item);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      if (err instanceof Error && 'code' in (err as any) && (err as any).code === '23505') {
        return res.status(400).json({ message: 'This client name already exists.' });
      }
      throw err;
    }
  });

  app.put(api.clients.update.path, requireAdmin, async (req, res) => {
    try {
      const input = api.clients.update.input.parse(req.body);
      const item = await storage.updateClientName(Number(req.params.id), input);
      res.json(item);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join('.') });
      }
      if (err instanceof Error && err.message === "Client not found") {
        return res.status(404).json({ message: "Client not found" });
      }
      throw err;
    }
  });

  app.delete(api.clients.delete.path, requireAdmin, async (req, res) => {
    await storage.deleteClientName(Number(req.params.id));
    res.status(204).send();
  });

  // ==========================================
  // NOMINATIONS FORMS API (Form II, III, VII) - SAFE VERSION
  // ==========================================

  // 1. GET: Saare saved nominations
  app.get("/api/nominations", requirePermission("labour_nomination_forms"), async (req, res) => {
    try {
      const { formType, employeeId } = req.query;
      const results = await db.select().from(employeeNominations);
      
      let filtered = results;
      if (formType) {
          filtered = filtered.filter(r => r.formType === formType);
      }
      if (employeeId) {
          filtered = filtered.filter(r => r.employeeId === Number(employeeId));
      }
      
      const mappedResults = filtered.map(nom => ({
          nomination: nom,
          employee: null 
      }));

      res.json(mappedResults);
    } catch (error) {
      console.error("GET /nominations Error:", error);
      res.status(500).json({ message: "Error fetching nominations" });
    }
  });

  // 2. GET (Single)
  app.get("/api/nominations/:id", requirePermission("labour_nomination_forms"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const results = await db.select().from(employeeNominations).where(eq(employeeNominations.id, id));
      
      if (!results || results.length === 0) {
          return res.status(404).json({ message: "Nomination nahi mila" });
      }
      
      const nomination = results[0];
      const nominees = await db.select().from(nominationNominees).where(eq(nominationNominees.nominationId, id));

      res.json({ nomination, employee: null, nominees });
    } catch (error) {
      console.error("GET /nominations/:id Error:", error);
      res.status(500).json({ message: "Error fetching nomination details" });
    }
  });

  // 3. POST
  app.post("/api/nominations", requirePermission("labour_nomination_forms"), async (req, res) => {
    try {
      const { nomination, nominees } = req.body;
      
      if (!nomination || !nomination.employeeId) {
          return res.status(400).json({ message: "Missing required nomination data" });
      }

      if (!Array.isArray(nominees)) {
        return res.status(400).json({ message: "Nominees must be a list" });
      }

      const nominationId = await db.transaction(async (tx) => {
        const [insertedNomination] = await tx.insert(employeeNominations).values(nomination);
        const id = insertedNomination.insertId;
        if (nominees.length > 0) {
          const nomineesData = nominees.map((n: any) => ({
            nominationId: id,
            nomineeCategory: n.nomineeCategory || "GENERAL",
            name: String(n.name || ""),
            address: String(n.address || ""),
            relationship: String(n.relationship || ""),
            dateOfBirth: n.dateOfBirth ? String(n.dateOfBirth) : null,
            age: n.age ? Number(n.age) : null,
            sharePercentage: String(n.sharePercentage ?? 0),
            shareIsAuto: n.shareIsAuto === true,
            guardianName: n.guardianName || null,
            guardianRelationship: n.guardianRelationship || null,
            guardianAddress: n.guardianAddress || null,
          }));
          await tx.insert(nominationNominees).values(nomineesData);
        }
        return id;
      });

      res.status(201).json({ id: nominationId, message: "Nomination successfully save ho gaya" });
    } catch (error) {
      console.error("POST /nominations Error:", error);
      res.status(500).json({ message: "Nomination create karne mein error aayi" });
    }
  });

  // 4. DELETE
  app.delete("/api/nominations/:id", requirePermission("labour_nomination_forms"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      await db.delete(nominationNominees).where(eq(nominationNominees.nominationId, id));
      await db.delete(employeeNominations).where(eq(employeeNominations.id, id));
      res.json({ message: "Successfully delete ho gaya" });
    } catch (error) {
      console.error("DELETE /nominations Error:", error);
      res.status(500).json({ message: "Nomination delete karne mein error aayi" });
    }
  });

  // === ITEM MASTER ROUTES ===
  app.get(api.itemMaster.list.path, requireAuth, async (req, res) => {
    try {
      const itemType = req.query.type as string | undefined;
      const items = await storage.getItemMasterItems(itemType);
      res.json(items);
    } catch (err: any) {
      console.error("GET /api/item-master Error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  const itemMasterDuplicate = (err: any) => {
    const msg = String(err?.message || "");
    return err?.code === "23505" || err?.code === "ER_DUP_ENTRY" || err?.errno === 1062 ||
      msg.includes("already exists") || msg.toLowerCase().includes("duplicate");
  };

  app.post(api.itemMaster.create.path, requireAdmin, async (req, res) => {
    try {
      const input = api.itemMaster.create.input.parse(req.body);
      const item = await storage.createItemMasterItem(input);
      res.status(201).json(item);
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join(".") });
      }
      if (itemMasterDuplicate(err)) {
        return res.status(400).json({ message: String(err.message || "").includes("already exists") ? err.message : "This item name already exists." });
      }
      res.status(500).json({ message: err.message });
    }
  });

  app.put(api.itemMaster.update.path, requireAdmin, async (req, res) => {
    try {
      const input = api.itemMaster.update.input.parse(req.body);
      const item = await storage.updateItemMasterItem(Number(req.params.id), input);
      res.json(item);
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message, field: err.errors[0].path.join(".") });
      }
      if (err?.message === "Item not found") return res.status(404).json({ message: "Item not found" });
      if (itemMasterDuplicate(err)) return res.status(400).json({ message: "This item name already exists." });
      res.status(500).json({ message: err.message });
    }
  });

  app.delete(api.itemMaster.delete.path, requireAdmin, async (req, res) => {
    try {
      await storage.deleteItemMasterItem(Number(req.params.id));
      res.status(204).send();
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post('/api/item-master/sync-rates', requireAdmin, async (req, res) => {
    try {
      const result = await storage.syncItemMasterRates();
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==========================================
  // EMPLOYEE MASTER API (GET ALL EMPLOYEES)
  // ==========================================
  app.get("/api/employees", requirePermission("labour_employee_master"), async (req, res) => {
    try {
      const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
      if (clientName === false) {
        return res.status(403).json({ message: "Client scope required" });
      }
      const employeesList = await storage.getEmployees(clientName as string | undefined);
      res.json(employeesList);
    } catch (error: any) {
      console.error("GET /employees Error:", error);
      res.status(500).json({ message: "Employee data fetch karne mein error aayi" });
    }
  });

  registerEmployeeImportRoutes(app, storage, requireAdmin);

  app.get("/api/employees/:id", requirePermission("labour_employee_master"), async (req, res) => {
    const emp = await storage.getEmployee(Number(req.params.id));
    if (!emp) return res.status(404).json({ message: "Employee not found" });
    if (!mayAccessEmployee(req, emp)) {
      return res.status(403).json({ message: "You do not have access to this employee" });
    }
    res.json(emp);
  });

  app.get("/api/employees/:id/photo", requirePermission("labour_employee_master"), async (req, res) => {
    const emp = await storage.getEmployee(Number(req.params.id));
    if (!emp) return res.status(404).json({ message: "Employee not found" });
    const clientName = effectiveClientName(req, undefined);
    if (clientName === false || (clientName && emp.clientName !== clientName)) {
      return res.status(403).json({ message: "You do not have access to this employee photo" });
    }
    res.json({ photoData: await storage.getEmployeePhoto(emp.id) || "" });
  });

  app.post("/api/employees", requirePermission("labour_employee_master"), async (req, res) => {
    try {
      const photoData = req.body?.photoData;
      if (photoData !== undefined && photoData !== null && photoData !== "" && (
        typeof photoData !== "string" ||
        photoData.length > 1_400_000 ||
        !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(photoData)
      )) {
        return res.status(400).json({ message: "Employee photo must be a JPEG, PNG, or WebP image under 1 MB." });
      }
      const emp = await storage.createEmployee(req.body);
      res.status(201).json(emp);
    } catch (err: any) {
      if (err.code === '23505') return res.status(400).json({ message: "Employee code already exists" });
      throw err;
    }
  });

  app.put("/api/employees/:id", requirePermission("labour_employee_master"), async (req, res) => {
    try {
      const photoData = req.body?.photoData;
      if (photoData !== undefined && photoData !== null && photoData !== "" && (
        typeof photoData !== "string" ||
        photoData.length > 1_400_000 ||
        !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(photoData)
      )) {
        return res.status(400).json({ message: "Employee photo must be a JPEG, PNG, or WebP image under 1 MB." });
      }
      const existing = await storage.getEmployee(Number(req.params.id));
      if (!existing) return res.status(404).json({ message: "Employee not found" });
      if (!mayAccessEmployee(req, existing)) {
        return res.status(403).json({ message: "You do not have access to this employee" });
      }
      if (req.session.role !== "admin" && req.body?.clientName && req.body.clientName !== existing.clientName) {
        return res.status(403).json({ message: "You cannot move an employee to another client" });
      }
      const emp = await storage.updateEmployee(Number(req.params.id), req.body);
      res.json(emp);
    } catch (err: any) {
      if (err.message === "Employee not found") return res.status(404).json({ message: err.message });
      if (err.code === '23505') return res.status(400).json({ message: "Employee code already exists" });
      throw err;
    }
  });

  app.delete("/api/employees/:id", requirePermission("labour_employee_master"), async (req, res) => {
    const emp = await storage.getEmployee(Number(req.params.id));
    if (!emp) return res.status(404).json({ message: "Employee not found" });
    if (!mayAccessEmployee(req, emp)) {
      return res.status(403).json({ message: "You do not have access to this employee" });
    }
    await storage.deleteEmployee(Number(req.params.id));
    res.status(204).send();
  });
// === REST OF THE ROUTES ===
  // Note: All remaining routes from your original code (like WebAuthn, Kiosk, 
  // Leaves, Wages, Shifts, Reports, etc.) were kept exactly the same to ensure 
  // no other feature breaks. They are safely enclosed within registerRoutes.

  app.get("/api/employees/face-descriptors", requirePermission("fingerprint_entry"), async (req, res) => {
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (clientName === false || !clientName) {
      return res.status(400).json({ message: "clientName required" });
    }
    const descriptors = await storage.getEmployeeFaceDescriptors(clientName as string);
    res.json(descriptors);
  });

  app.put("/api/employees/:id/face", requirePermission("labour_employee_master"), async (req, res) => {
    const { faceDescriptor } = req.body;
    if (!faceDescriptor) return res.status(400).json({ message: "faceDescriptor required" });
    const emp = await storage.getEmployee(Number(req.params.id));
    if (!emp) return res.status(404).json({ message: "Employee not found" });
    if (!mayAccessEmployee(req, emp)) {
      return res.status(403).json({ message: "You do not have access to this employee" });
    }
    await storage.updateEmployeeFace(Number(req.params.id), faceDescriptor);
    res.json({ ok: true });
  });

  app.get("/api/employees/:id/webauthn/credentials", requirePermission("labour_employee_master"), async (req, res) => {
    const emp = await storage.getEmployee(Number(req.params.id));
    if (!emp) return res.status(404).json({ message: "Employee not found" });
    if (!mayAccessEmployee(req, emp)) {
      return res.status(403).json({ message: "You do not have access to this employee" });
    }
    const creds = await storage.getEmployeeWebAuthnCredentials(Number(req.params.id));
    res.json({ count: creds.length, registered: creds.length > 0 });
  });

  const bufToStr = (v: any): string => Buffer.isBuffer(v) ? v.toString('utf8') : String(v);

  app.post("/api/webauthn/register/challenge", requireAuth, async (req, res) => {
    try {
      const { employeeId } = req.body;
      const employee = await storage.getEmployee(Number(employeeId));
      if (!employee) return res.status(404).json({ message: "Employee not found" });
      const rpID = req.hostname;
      const existingCreds = await storage.getEmployeeWebAuthnCredentials(Number(employeeId));
      const options = await generateRegistrationOptions({
        rpName: "DJ Hospitality Attendance",
        rpID,
        userID: isoUint8Array.fromUTF8String(String(employeeId)),
        userName: employee.name,
        timeout: 60000,
        attestationType: "none",
        excludeCredentials: existingCreds.map((c: any) => ({
          id: bufToStr(c.credential_id),
          type: "public-key" as const,
          transports: JSON.parse(bufToStr(c.transports || "[]")),
        })),
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          requireResidentKey: false,
          userVerification: "required",
        },
      });
      webauthnRegChallenges.set(Number(employeeId), options.challenge);
      res.json(options);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/webauthn/register/verify", requireAuth, async (req, res) => {
    try {
      const { employeeId, registrationResponse } = req.body;
      const challenge = webauthnRegChallenges.get(Number(employeeId));
      if (!challenge) return res.status(400).json({ message: "No challenge found. Start registration again." });
      const rpID = req.hostname;
      const origin = (req.headers.origin as string) || `https://${rpID}`;
      const verification = await verifyRegistrationResponse({
        response: registrationResponse,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!verification.verified || !verification.registrationInfo) {
        return res.status(400).json({ message: "Verification failed" });
      }
      const { credential } = verification.registrationInfo;
      await storage.saveEmployeeWebAuthnCredential({
        employeeId: Number(employeeId),
        credentialId: isoBase64URL.fromBuffer(credential.id as unknown as Uint8Array),
        publicKey: isoBase64URL.fromBuffer(credential.publicKey as unknown as Uint8Array),
        counter: credential.counter,
        deviceType: (verification.registrationInfo as any).credentialDeviceType || "singleDevice",
        transports: JSON.stringify(registrationResponse.response?.transports || []),
      });
      webauthnRegChallenges.delete(Number(employeeId));
      res.json({ verified: true });
    } catch (err: any) {
      res.status(400).json({ message: err.message || "Verification failed" });
    }
  });

  app.post("/api/webauthn/authenticate/challenge", requireAuth, async (req, res) => {
    try {
      const { employeeId } = req.body;
      const creds = await storage.getEmployeeWebAuthnCredentials(Number(employeeId));
      if (!creds.length) return res.status(400).json({ message: "No fingerprint registered for this employee" });
      const rpID = req.hostname;
      const options = await generateAuthenticationOptions({
        rpID,
        timeout: 60000,
        allowCredentials: creds.map((c: any) => ({
          id: bufToStr(c.credential_id),
          type: "public-key" as const,
          transports: JSON.parse(bufToStr(c.transports || "[]")),
        })),
        userVerification: "required",
      });
      webauthnAuthChallenges.set(Number(employeeId), options.challenge);
      res.json(options);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/webauthn/authenticate/verify", requireAuth, async (req, res) => {
    try {
      const { employeeId, authenticationResponse, clientName, attendanceDate, scannedLat, scannedLng } = req.body;
      const challenge = webauthnAuthChallenges.get(Number(employeeId));
      if (!challenge) return res.status(400).json({ message: "No challenge found. Start authentication again." });
      const rpID = req.hostname;
      const origin = (req.headers.origin as string) || `https://${rpID}`;
      const creds = await storage.getEmployeeWebAuthnCredentials(Number(employeeId));
      const cred = creds.find((c: any) => bufToStr(c.credential_id) === authenticationResponse.id);
      if (!cred) return res.status(400).json({ message: "Credential not found for this device" });
      const verification = await verifyAuthenticationResponse({
        response: authenticationResponse,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: bufToStr(cred.credential_id),
          publicKey: isoBase64URL.toBuffer(bufToStr(cred.public_key)),
          counter: Number(cred.counter),
          transports: JSON.parse(bufToStr(cred.transports || "[]")),
        },
      });
      if (!verification.verified) return res.status(400).json({ message: "Fingerprint verification failed" });
      await storage.updateWebAuthnCounter(bufToStr(cred.credential_id), verification.authenticationInfo.newCounter);
      webauthnAuthChallenges.delete(Number(employeeId));
      const log = await storage.saveDailyAttendanceLog({
        employeeId: Number(employeeId),
        clientName,
        attendanceDate,
        status: "P",
        scannedLat: scannedLat ?? null,
        scannedLng: scannedLng ?? null,
        scannedBy: ((req as any).user?.username || "unknown") + " (fingerprint)",
      });
      res.json({ verified: true, log });
    } catch (err: any) {
      if (err.message?.includes("already recorded")) return res.status(409).json({ message: err.message });
      res.status(400).json({ message: err.message || "Authentication failed" });
    }
  });

  const requireKioskToken = (req: any, res: any, next: any) => {
    const secret = process.env.KIOSK_SECRET;
    if (!secret) {
      return res.status(503).json({ message: "Kiosk is not configured on this server. Set KIOSK_SECRET environment variable." });
    }
    const provided = req.headers["x-kiosk-token"];
    if (!provided || provided !== secret) {
      return res.status(401).json({ message: "Unauthorized: invalid or missing kiosk token" });
    }
    next();
  };

  const kioskChallenges = new Map<number, string>();

  app.get("/api/kiosk/clients", requireKioskToken, async (req, res) => {
    try {
      const [rows] = await pool.execute(`SELECT id, name FROM clients ORDER BY name ASC`) as any;
      res.json(rows);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get("/api/kiosk/employees", requireKioskToken, async (req, res) => {
    try {
      const { clientName } = req.query;
      if (!clientName) return res.status(400).json({ message: "clientName required" });
      const [rows] = await pool.execute<any[]>(
        `SELECT id, name FROM employees WHERE client_name = ? AND is_active = 1 ORDER BY name ASC`,
        [clientName as string]
      );
      res.json(rows);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get("/api/kiosk/today-logs", requireKioskToken, async (req, res) => {
    try {
      const { clientName } = req.query;
      if (!clientName) return res.status(400).json({ message: "clientName required" });
      const todayDate = new Date().toISOString().slice(0, 10);
      const [rows] = await pool.execute<any[]>(
        `SELECT employee_id FROM daily_attendance_logs WHERE client_name = ? AND attendance_date = ?`,
        [clientName as string, todayDate]
      );
      res.json(rows);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.post("/api/kiosk/webauthn/challenge", requireKioskToken, async (req, res) => {
    try {
      const { employeeId } = req.body;
      const creds = await storage.getEmployeeWebAuthnCredentials(Number(employeeId));
      if (!creds.length) return res.status(400).json({ message: "No fingerprint registered for this employee. Please ask admin to register your fingerprint." });
      const rpID = req.hostname;
      const options = await generateAuthenticationOptions({
        rpID,
        timeout: 60000,
        allowCredentials: creds.map((c: any) => ({
          id: bufToStr(c.credential_id),
          type: "public-key" as const,
          transports: JSON.parse(bufToStr(c.transports || "[]")),
        })),
        userVerification: "required",
      });
      kioskChallenges.set(Number(employeeId), options.challenge);
      res.json(options);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.post("/api/kiosk/webauthn/verify", requireKioskToken, async (req, res) => {
    try {
      const { employeeId, authenticationResponse, clientName, attendanceDate } = req.body;
      const challenge = kioskChallenges.get(Number(employeeId));
      if (!challenge) return res.status(400).json({ message: "No challenge found. Please try again." });
      const rpID = req.hostname;
      const origin = (req.headers.origin as string) || `https://${rpID}`;
      const creds = await storage.getEmployeeWebAuthnCredentials(Number(employeeId));
      const cred = creds.find((c: any) => bufToStr(c.credential_id) === authenticationResponse.id);
      if (!cred) return res.status(400).json({ message: "Credential not found for this device" });
      const verification = await verifyAuthenticationResponse({
        response: authenticationResponse,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: bufToStr(cred.credential_id),
          publicKey: isoBase64URL.toBuffer(bufToStr(cred.public_key)),
          counter: Number(cred.counter),
          transports: JSON.parse(bufToStr(cred.transports || "[]")),
        },
      });
      if (!verification.verified) return res.status(400).json({ message: "Fingerprint verification failed" });
      await storage.updateWebAuthnCounter(bufToStr(cred.credential_id), verification.authenticationInfo.newCounter);
      kioskChallenges.delete(Number(employeeId));
      const todayDate = new Date().toISOString().slice(0, 10);
      const log = await storage.saveDailyAttendanceLog({
        employeeId: Number(employeeId),
        clientName,
        attendanceDate: todayDate,
        status: "P",
        scannedLat: null,
        scannedLng: null,
        scannedBy: "kiosk (fingerprint)",
      });
      res.json({ verified: true, log });
    } catch (err: any) {
      if (err.message?.includes("already recorded")) return res.status(409).json({ message: "Attendance already recorded today for this employee." });
      res.status(400).json({ message: err.message || "Authentication failed" });
    }
  });

  app.post("/api/kiosk/qr-attendance", requireKioskToken, async (req, res) => {
    try {
      const { employeeCode, clientName, attendanceDate } = req.body;
      if (!employeeCode || !clientName || !attendanceDate) {
        return res.status(400).json({ message: "employeeCode, clientName and attendanceDate are required" });
      }
      const todayDate = new Date().toISOString().slice(0, 10);
      if (attendanceDate !== todayDate) {
        return res.status(400).json({ message: "Attendance can only be recorded for today" });
      }
      const employees = await storage.getEmployees(clientName);
      const emp = employees.find((e: any) => {
        const code = Buffer.isBuffer(e.employeeCode) ? e.employeeCode.toString("utf8") : String(e.employeeCode || "");
        return code.toLowerCase().trim() === String(employeeCode).toLowerCase().trim();
      });
      if (!emp) return res.status(404).json({ message: `Employee code "${employeeCode}" not found for ${clientName}` });
      const log = await storage.saveDailyAttendanceLog({
        employeeId: emp.id,
        clientName,
        attendanceDate,
        status: "P",
        scannedLat: null,
        scannedLng: null,
        scannedBy: "kiosk (QR)",
      });
      res.json({ success: true, log, employeeName: emp.name, employeeCode: emp.employeeCode });
    } catch (err: any) {
      if (err.message?.includes("already recorded")) return res.status(409).json({ message: "Attendance already recorded today for this employee." });
      res.status(400).json({ message: err.message || "Failed to save attendance" });
    }
  });

  app.get("/api/daily-attendance/month", requirePermission('labour'), async (req, res) => {
    const { month, year } = req.query;
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (!clientName || !month || !year) return res.status(400).json({ message: "clientName, month, year required" });
    const logs = await storage.getDailyAttendanceMonth(clientName as string, Number(month), Number(year));
    res.json(logs);
  });

  app.get("/api/daily-attendance", requirePermission('labour'), async (req, res) => {
    const { date } = req.query;
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (!clientName || !date) return res.status(400).json({ message: "clientName and date required" });
    const logs = await storage.getDailyAttendanceLogs(clientName as string, date as string);
    res.json(logs);
  });

  app.post("/api/daily-attendance", requirePermission("attendance_report"), async (req, res) => {
    try {
      const log = await storage.saveDailyAttendanceLog({ ...req.body, scannedBy: (req as any).user?.username });
      res.status(201).json(log);
    } catch (e: any) {
      if (e.message?.includes("already recorded")) return res.status(409).json({ message: e.message });
      throw e;
    }
  });

  app.put("/api/daily-attendance/:id", requirePermission("attendance_report"), async (req, res) => {
    const { status } = req.body;
    if (!status) return res.status(400).json({ message: "status required" });
    const log = await storage.updateDailyAttendanceLog(Number(req.params.id), status);
    res.json(log);
  });

  app.delete("/api/daily-attendance/:id", requirePermission("attendance_report"), async (req, res) => {
    await storage.deleteDailyAttendanceLog(Number(req.params.id));
    res.status(204).send();
  });

  app.post("/api/daily-attendance/push-to-muster-roll", requirePermission("labour_muster_roll"), async (req, res) => {
    const { clientName, month, year } = req.body;
    if (!clientName || !month || !year) return res.status(400).json({ message: "clientName, month, year required" });
    const result = await storage.pushDailyAttendanceToMusterRoll(clientName, Number(month), Number(year));
    res.json(result);
  });

  app.get("/api/attendance", requirePermission('labour'), async (req, res) => {
    const { month, year } = req.query;
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (!clientName || !month || !year) return res.status(400).json({ message: "clientName, month, year required" });
    const records = await storage.getAttendance(clientName as string, Number(month), Number(year));
    res.json(records);
  });

  app.post("/api/attendance", requireAdmin, async (req, res) => {
    const record = await storage.saveAttendance(req.body);
    res.json(record);
  });

  app.get("/api/salary/annual", requirePermission('labour'), async (req, res) => {
    const { fyStart } = req.query;
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (!clientName || !fyStart) return res.status(400).json({ message: "clientName and fyStart required" });
    const startYear = Number(fyStart);
    const records = await storage.getAnnualSalary(clientName as string, startYear);
    res.json(records);
  });

  app.get("/api/salary", requirePermission('labour'), async (req, res) => {
    const { month, year, months: monthsParam } = req.query;
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (!clientName || !year) return res.status(400).json({ message: "clientName, year required" });
    const client = (await storage.getClientNames()).find(c => c.name === clientName);
    const includeHra = usesLegacyHra(clientName, client?.stateName);

    const mergeOt = async (records: any[], m: number, y: number) => {
      const allOt = await storage.getOvertimeRecords(clientName as string);
      return records.map(rec => {
        const empOt = allOt.filter((ot: any) => {
          if (ot.employeeId !== rec.employeeId) return false;
          const d = new Date(ot.date);
          return d.getMonth() + 1 === m && d.getFullYear() === y;
        });
        let otHrs = Number(rec.overtimeHours) || 0;
        let otAmt = Number(rec.overtimeAmount) || 0;
        if (empOt.length > 0) {
          otHrs = 0;
          otAmt = 0;
          for (const ot of empOt) {
            otHrs += Number(ot.overtimeHours) || 0;
            otAmt += Number(ot.overtimeAmount) || 0;
          }
          otHrs = Math.round(otHrs * 100) / 100;
          otAmt = Math.round(otAmt);
        }
        return recalculateSalaryRecord(rec, { hours: otHrs, amount: otAmt }, includeHra);
      });
    };

    if (monthsParam) {
      const monthsList = (monthsParam as string).split(',').map(Number);
      const allRecords = [];
      for (const m of monthsList) {
        const records = await storage.getSalaryRecords(clientName as string, m, Number(year));
        allRecords.push(...(await mergeOt(records, m, Number(year))));
      }
      return res.json(allRecords);
    }
    if (!month) return res.status(400).json({ message: "month required" });
    const records = await storage.getSalaryRecords(clientName as string, Number(month), Number(year));
    res.json(await mergeOt(records, Number(month), Number(year)));
  });

  app.get("/api/salary/:id", requirePermission("labour_salary_register"), async (req, res) => {
    const record = await storage.getSalaryRecord(Number(req.params.id));
    if (!record) return res.status(404).json({ message: "Salary record not found" });
    const client = (await storage.getClientNames()).find(c => c.name === record.clientName);
    res.json(recalculateSalaryRecord(record, undefined, usesLegacyHra(record.clientName, client?.stateName)));
  });

  app.post("/api/salary/generate", requirePermission("labour_salary_register"), async (req, res) => {
    const { clientName, month, year, paidOn } = req.body;
    if (!clientName || !month || !year) return res.status(400).json({ message: "clientName, month, year required" });
    if (!isValidPaymentTimestamp(paidOn)) return res.status(400).json({ message: "Invalid payment date or time" });
    const records = await storage.generateSalary(clientName, Number(month), Number(year), paidOn || undefined);
    res.json(records);
  });

  app.put("/api/salary/paid-date", requirePermission("labour_salary_register"), async (req, res) => {
    const { clientName, month, year, paidOn } = req.body;
    if (!clientName || !month || !year) return res.status(400).json({ message: "clientName, month, year required" });
    if (!isValidPaymentTimestamp(paidOn)) return res.status(400).json({ message: "Invalid payment date or time" });
    const updated = await storage.updateSalaryPaidDate(clientName, Number(month), Number(year), paidOn || null);
    res.json({ updated });
  });

  app.put("/api/salary/:id", requirePermission("labour_salary_register"), async (req, res) => {
    const record = await storage.saveSalaryRecord({ ...req.body, id: Number(req.params.id) });
    res.json(record);
  });

  app.delete("/api/salary/:id", requirePermission("labour_salary_register"), async (req, res) => {
    await storage.deleteSalaryRecord(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/fines", requirePermission('labour'), async (req, res) => {
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (clientName === false) return res.status(403).json({ message: "Client scope required" });
    const records = await storage.getFines(clientName);
    res.json(records);
  });

  app.post("/api/fines", requireAdmin, async (req, res) => {
    const record = await storage.createFine(req.body);
    res.status(201).json(record);
  });

  app.put("/api/fines/:id", requireAdmin, async (req, res) => {
    const record = await storage.updateFine(Number(req.params.id), req.body);
    res.json(record);
  });

  app.delete("/api/fines/:id", requireAdmin, async (req, res) => {
    await storage.deleteFine(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/advances", requirePermission('labour'), async (req, res) => {
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (clientName === false) return res.status(403).json({ message: "Client scope required" });
    const records = await storage.getAdvances(clientName);
    res.json(records);
  });

  app.post("/api/advances", requireAdmin, async (req, res) => {
    const record = await storage.createAdvance(req.body);
    res.status(201).json(record);
  });

  app.put("/api/advances/:id", requireAdmin, async (req, res) => {
    const record = await storage.updateAdvance(Number(req.params.id), req.body);
    res.json(record);
  });

  app.delete("/api/advances/:id", requireAdmin, async (req, res) => {
    await storage.deleteAdvance(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/overtime", requirePermission('labour'), async (req, res) => {
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (clientName === false) return res.status(403).json({ message: "Client scope required" });
    const records = await storage.getOvertimeRecords(clientName);
    res.json(records);
  });

  app.post("/api/overtime", requirePermission("labour_registers"), async (req, res) => {
    const record = await storage.createOvertimeRecord(req.body);
    res.status(201).json(record);
  });

  app.put("/api/overtime/:id", requirePermission("labour_registers"), async (req, res) => {
    const record = await storage.updateOvertimeRecordFull(Number(req.params.id), req.body);
    res.json(record);
  });

  app.delete("/api/overtime/:id", requirePermission("labour_registers"), async (req, res) => {
    await storage.deleteOvertimeRecord(Number(req.params.id));
    res.status(204).send();
  });

  app.post("/api/overtime/recalculate-rates", requirePermission("labour_registers"), async (req, res) => {
    const { clientName } = req.body;
    if (!clientName) return res.status(400).json({ error: "clientName required" });
    const allOt = await storage.getOvertimeRecords(clientName);
    const allEmployees = await storage.getEmployees(clientName);
    const stateName = (await storage.getClientNames()).find(c => c.name === clientName)?.stateName?.trim() || "";
    const empMap = new Map(allEmployees.map(e => [e.id, e]));
    let updated = 0;
    for (const ot of allOt) {
      const emp = empMap.get(ot.employeeId);
      if (!emp) continue;
      const d = new Date(ot.date);
      const month = d.getMonth() + 1;
      const year = d.getFullYear();
      let dailyRate = parseFloat(emp.dailyRate ?? "") || 0;
      if (emp.skills) {
        const skillRate = await storage.getSkillWageRate(emp.skills || "", month, year, stateName);
        if (skillRate && Number(skillRate.dailyRate) > 0) {
          dailyRate = Number(skillRate.dailyRate);
        }
      }
      const overtimeRate = Math.round((dailyRate * 1.05) / 4 * 100) / 100;
      const hours = Number(ot.overtimeHours) || 0;
      const overtimeAmount = Math.round(overtimeRate * hours);
      await storage.updateOvertimeRecord(ot.id, {
        overtimeRate: String(overtimeRate),
        overtimeAmount: String(overtimeAmount),
      });
      updated++;
    }
    res.json({ updated });
  });

  app.get("/api/damage-deductions", requirePermission('labour'), async (req, res) => {
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (clientName === false) return res.status(403).json({ message: "Client scope required" });
    const records = await storage.getDamageDeductions(clientName);
    res.json(records);
  });

  app.post("/api/damage-deductions", requireAdmin, async (req, res) => {
    const record = await storage.createDamageDeduction(req.body);
    res.status(201).json(record);
  });

  app.put("/api/damage-deductions/:id", requireAdmin, async (req, res) => {
    const record = await storage.updateDamageDeduction(Number(req.params.id), req.body);
    res.json(record);
  });

  app.delete("/api/damage-deductions/:id", requireAdmin, async (req, res) => {
    await storage.deleteDamageDeduction(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/leave-with-wages", requirePermission('labour'), async (req, res) => {
    const employeeId = req.query.employeeId ? Number(req.query.employeeId) : undefined;
    const clientName = effectiveClientName(req, req.query.clientName as string | undefined);
    if (clientName === false) return res.status(403).json({ message: "Client scope required" });
    if (employeeId) {
      if (req.session.role !== "admin") {
        const emp = await storage.getEmployee(employeeId);
        if (!emp || emp.clientName !== req.session.clientName) {
          return res.status(403).json({ message: "Access denied" });
        }
      }
      const records = await storage.getLeaveWithWages(employeeId);
      res.json(records);
    } else if (clientName) {
      const records = await storage.getLeaveWithWagesByClient(clientName);
      res.json(records);
    } else {
      res.json([]);
    }
  });

  app.get("/api/leave-with-wages/yearly-present", requirePermission('labour'), async (req, res) => {
    const employeeId = Number(req.query.employeeId);
    const year = Number(req.query.year);
    if (!employeeId || !year) return res.status(400).json({ error: "employeeId and year required" });
    if (req.session.role !== "admin") {
      const emp = await storage.getEmployee(employeeId);
      if (!emp || emp.clientName !== req.session.clientName) {
        return res.status(403).json({ message: "Access denied" });
      }
    }
    const { attendance } = await import("@shared/schema");
    const { eq, and } = await import("drizzle-orm");
    const { db } = await import("./db");
    const records = await db.select().from(attendance).where(
      and(eq(attendance.employeeId, employeeId), eq(attendance.year, year))
    );

    let totalDaysInYear = 0;
    let weeklyOffs = 0;
    let paidHolidays = 0;
    let leavesAvailed = 0;
    let absences = 0;
    let totalPresent = 0;
    let holidayWork = 0;
    
    for (const rec of records) {
      const daysInMonth = new Date(year, rec.month, 0).getDate();
      for (let d = 1; d <= daysInMonth; d++) {
        const val = (rec as any)[`day${d}`] as string | null;
        if (!val) continue;
        totalDaysInYear++;
        const upper = val.toUpperCase().trim();
        if (upper === "P") {
          totalPresent++;
        } else if (upper === "H" || upper.startsWith("P/") || (upper.includes("HL") && upper !== "PH")) {
          holidayWork++; 
        } else if (upper === "WO") {
          weeklyOffs++;
        } else if (upper === "PH") {
          paidHolidays++;
        } else if (upper === "CL" || upper === "SL" || upper === "EL") {
          leavesAvailed++;
        } else if (upper === "A") {
          absences++;
        }
      }
    }

    const actualDaysWorked = totalDaysInYear - (weeklyOffs + paidHolidays + leavesAvailed + absences + holidayWork);
    const leaveEarned = Math.floor(actualDaysWorked / 20);

    const { employees } = await import("@shared/schema");
    const empRows = await db.select().from(employees).where(eq(employees.id, employeeId));
    const empSkill = empRows.length > 0 ? (empRows[0].skills || "").trim() : "";
    let dailyRate = empRows.length > 0 ? Number(empRows[0].dailyRate || 0) : 0;
    const employeeClientName = empRows[0]?.clientName || "";
    const stateName = (await storage.getClientNames()).find(c => c.name === employeeClientName)?.stateName?.trim() || "";

    const monthsWithRates: number[] = [];
    let totalSkillRate = 0;
    for (let m = 1; m <= 12; m++) {
      const skillRate = await storage.getSkillWageRate(empSkill, m, year, stateName);
      if (skillRate) {
        totalSkillRate += Number(skillRate.dailyRate);
        monthsWithRates.push(m);
      }
    }
    if (monthsWithRates.length > 0) {
      dailyRate = Math.round((totalSkillRate / monthsWithRates.length) * 100) / 100;
    }
    const amountOfWages = 0;

    res.json({ totalDaysInYear, weeklyOffs, paidHolidays, leavesAvailed, absences, actualDaysWorked, totalPresent, leaveEarned, dailyRate, amountOfWages });
  });

  app.post("/api/leave-with-wages/generate", requirePermission("labour_leave_with_wages"), async (req, res) => {
    try {
      const employeeId = Number(req.body.employeeId);
      const clientName = req.body.clientName as string;
      if (!employeeId || !clientName) return res.status(400).json({ error: "employeeId and clientName required" });

      const { attendance, employees, leaveWithWages: lwwTable } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const { db } = await import("./db");

      const empRows = await db.select().from(employees).where(eq(employees.id, employeeId));
      if (empRows.length === 0) return res.status(404).json({ error: "Employee not found" });
      const emp = empRows[0];
      const empSkill = (emp.skills || "").trim();
      const stateName = (await storage.getClientNames()).find(c => c.name === clientName)?.stateName?.trim() || "";

      const allAttendance = await db.select().from(attendance).where(eq(attendance.employeeId, employeeId));
      if (allAttendance.length === 0) return res.json({ generated: 0, message: "No attendance records found" });

      const yearSet = new Set<number>();
      for (const rec of allAttendance) yearSet.add(rec.year);
      const years = Array.from(yearSet).sort();

      const existingRecords = await db.select().from(lwwTable).where(eq(lwwTable.employeeId, employeeId));
      const existingYears = new Set(existingRecords.map(r => r.calendarYear));

      let generated = 0;
      let prevLeaveBalance = 0;

      for (const year of years) {
        const yearAttendance = allAttendance.filter(r => r.year === year);
        let totalDaysInYear = 0;
        let weeklyOffs = 0;
        let paidHolidays = 0;
        let leavesAvailed = 0;
        let absences = 0;
        let holidayWork = 0;

        for (const rec of yearAttendance) {
          const daysInMonth = new Date(year, rec.month, 0).getDate();
          for (let d = 1; d <= daysInMonth; d++) {
            const val = (rec as any)[`day${d}`] as string | null;
            if (!val) continue;
            totalDaysInYear++;
            const upper = val.toUpperCase().trim();
            if (upper === "WO") weeklyOffs++;
            else if (upper === "PH") paidHolidays++;
            else if (upper === "CL" || upper === "SL" || upper === "EL") leavesAvailed++;
            else if (upper === "A") absences++;
            else if (upper === "H" || upper.startsWith("P/") || (upper.includes("HL") && upper !== "PH")) holidayWork++;
          }
        }

        const actualDaysWorked = totalDaysInYear - (weeklyOffs + paidHolidays + leavesAvailed + absences + holidayWork);
        const leaveEarned = Math.floor(actualDaysWorked / 20);

        let dailyRate = Number(emp.dailyRate || 0);
        const monthsWithRates: number[] = [];
        let totalSkillRate = 0;
        for (let m = 1; m <= 12; m++) {
          const skillRate = await storage.getSkillWageRate(empSkill, m, year, stateName);
          if (skillRate) {
            totalSkillRate += Number(skillRate.dailyRate);
            monthsWithRates.push(m);
          }
        }
        if (monthsWithRates.length > 0) {
          dailyRate = Math.round((totalSkillRate / monthsWithRates.length) * 100) / 100;
        }

        if (existingYears.has(year)) {
          const existing = existingRecords.find(r => r.calendarYear === year)!;
          const enjoyed = Number(existing.leaveEnjoyed || 0);
          const totalLeaveForAmt = leaveEarned + prevLeaveBalance;
          const amtRs = enjoyed > 0
            ? Math.round(dailyRate * enjoyed)
            : Math.round(dailyRate * totalLeaveForAmt);
          await storage.updateLeaveWithWages(existing.id, {
            daysLeaveEarned: String(leaveEarned),
            daysLeaveBroughtForward: String(prevLeaveBalance),
            leaveEarned: String(leaveEarned),
            otherAbsenceDays: String(absences),
            actualDaysWorked: String(actualDaysWorked),
            rateOfWagesRs: String(dailyRate),
            rateOfWagesP: "0",
            amountOfWagesRs: String(amtRs),
            amountOfWagesP: "0",
          });
          const totalLeave = leaveEarned + prevLeaveBalance;
          const wasPaid = existing.dateOfPayment && existing.dateOfPayment.trim() !== "" && existing.dateOfPayment.trim().toUpperCase() !== "NA";
          if (wasPaid) {
            prevLeaveBalance = 0;
          } else {
            prevLeaveBalance = Math.floor(Math.max(0, totalLeave - Number(existing.leaveEnjoyed || 0)));
          }
        } else {
          const newTotalLeave = Math.floor(leaveEarned + prevLeaveBalance);
          await storage.createLeaveWithWages({
            employeeId,
            clientName,
            calendarYear: year,
            daysLeaveEarned: String(leaveEarned),
            daysLeaveBroughtForward: String(prevLeaveBalance),
            layOffDays: "0",
            maternityLeaveDays: "0",
            leaveEarned: String(leaveEarned),
            leaveEnjoyed: "0",
            otherAbsenceDays: String(absences),
            actualDaysWorked: String(actualDaysWorked),
            leaveAllowedDate: "NA",
            leaveAllowedDays: "NA",
            rateOfWagesRs: String(dailyRate),
            rateOfWagesP: "0",
            amountOfWagesRs: String(Math.round(dailyRate * newTotalLeave)),
            amountOfWagesP: "0",
            dateOfPayment: "",
            remarks: "",
          });
          prevLeaveBalance = Math.floor(newTotalLeave);
        }
        generated++;
      }
      res.json({ generated, years, message: `Generated/updated ${generated} year(s) of leave records` });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/leave-with-wages", requirePermission("labour_leave_with_wages"), async (req, res) => {
    const { insertLeaveWithWagesSchema } = await import("@shared/schema");
    const parsed = insertLeaveWithWagesSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    const record = await storage.createLeaveWithWages(parsed.data);
    res.status(201).json(record);
  });

  app.put("/api/leave-with-wages/:id", requirePermission("labour_leave_with_wages"), async (req, res) => {
    const { insertLeaveWithWagesSchema } = await import("@shared/schema");
    const parsed = insertLeaveWithWagesSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.message });
    const record = await storage.updateLeaveWithWages(Number(req.params.id), parsed.data);
    res.json(record);
  });

  app.delete("/api/leave-with-wages/:id", requirePermission("labour_leave_with_wages"), async (req, res) => {
    await storage.deleteLeaveWithWages(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/employee-wage-rates", requireAdmin, async (req, res) => {
    const employeeId = Number(req.query.employeeId);
    if (!employeeId) return res.status(400).json({ error: "employeeId required" });
    const rates = await storage.getEmployeeWageRates(employeeId);
    res.json(rates);
  });

  app.get("/api/employee-wage-rates/by-year", requireAdmin, async (req, res) => {
    const employeeId = Number(req.query.employeeId);
    const year = Number(req.query.year);
    if (!employeeId || !year) return res.status(400).json({ error: "employeeId and year required" });
    const rate = await storage.getEmployeeWageRate(employeeId, year);
    res.json(rate || null);
  });

  app.post("/api/employee-wage-rates", requireAdmin, async (req, res) => {
    const { insertEmployeeWageRateSchema } = await import("@shared/schema");
    const parsed = insertEmployeeWageRateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    const existing = await storage.getEmployeeWageRate(parsed.data.employeeId, parsed.data.calendarYear);
    if (existing) {
      const updated = await storage.updateEmployeeWageRate(existing.id, parsed.data);
      return res.json(updated);
    }
    const rec = await storage.createEmployeeWageRate(parsed.data);
    res.status(201).json(rec);
  });

  app.put("/api/employee-wage-rates/:id", requireAdmin, async (req, res) => {
    const { insertEmployeeWageRateSchema } = await import("@shared/schema");
    const parsed = insertEmployeeWageRateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    const rec = await storage.updateEmployeeWageRate(Number(req.params.id), parsed.data);
    res.json(rec);
  });

  app.delete("/api/employee-wage-rates/:id", requireAdmin, async (req, res) => {
    await storage.deleteEmployeeWageRate(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/skill-wage-rates", requirePermission("labour_skill_wage_rates"), async (req, res) => {
    const year = req.query.year ? Number(req.query.year) : undefined;
    const stateName = typeof req.query.stateName === "string" ? req.query.stateName : undefined;
    const rates = await storage.getSkillWageRates(year, stateName);
    res.json(rates);
  });

  app.get("/api/skill-wage-rates/lookup", requirePermission("labour_skill_wage_rates"), async (req, res) => {
    const { skillCategory, month, year, stateName } = req.query;
    if (!skillCategory || !month || !year) return res.status(400).json({ error: "skillCategory, month, year required" });
    const rate = await storage.getSkillWageRate(String(skillCategory), Number(month), Number(year), typeof stateName === "string" ? stateName : "");
    res.json(rate || null);
  });

  app.post("/api/skill-wage-rates", requirePermission("labour_skill_wage_rates"), async (req, res) => {
    const { insertSkillWageRateSchema } = await import("@shared/schema");
    const parsed = insertSkillWageRateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    const rec = await storage.createOrUpdateSkillWageRate(parsed.data);
    res.json(rec);
  });

  app.post("/api/skill-wage-rates/bulk", requirePermission("labour_skill_wage_rates"), async (req, res) => {
    const { rates } = req.body;
    if (!Array.isArray(rates)) return res.status(400).json({ error: "rates array required" });
    const { insertSkillWageRateSchema } = await import("@shared/schema");
    const results = [];
    for (const r of rates) {
      const parsed = insertSkillWageRateSchema.safeParse(r);
      if (!parsed.success) continue;
      const rec = await storage.createOrUpdateSkillWageRate(parsed.data);
      results.push(rec);
    }
    res.json(results);
  });

  app.delete("/api/skill-wage-rates/:id", requirePermission("labour_skill_wage_rates"), async (req, res) => {
    await storage.deleteSkillWageRate(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/half-yearly-returns", requirePermission("labour_half_yearly_return"), async (req, res) => {
    const clientName = req.query.clientName as string | undefined;
    const records = await storage.getHalfYearlyReturns(clientName);
    res.json(records);
  });

  app.get("/api/half-yearly-returns/lookup", requirePermission("labour_half_yearly_return"), async (req, res) => {
    const { clientName, halfYear, year } = req.query;
    if (!clientName || !halfYear || !year) return res.status(400).json({ message: "clientName, halfYear, year required" });
    const record = await storage.getHalfYearlyReturn(clientName as string, halfYear as string, Number(year));
    res.json(record || null);
  });

  app.post("/api/half-yearly-returns", requirePermission("labour_half_yearly_return"), async (req, res) => {
    const record = await storage.saveHalfYearlyReturn(req.body);
    res.json(record);
  });

  app.delete("/api/half-yearly-returns/:id", requirePermission("labour_half_yearly_return"), async (req, res) => {
    await storage.deleteHalfYearlyReturn(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/bonus-returns/lookup", requirePermission("labour_bonus_return"), async (req, res) => {
    const { clientName, fyStartYear } = req.query;
    if (!clientName || !fyStartYear) return res.status(400).json({ message: "clientName and fyStartYear required" });
    const record = await storage.getBonusReturn(clientName as string, Number(fyStartYear));
    res.json(record || null);
  });

  app.post("/api/bonus-returns", requirePermission("labour_bonus_return"), async (req, res) => {
    const record = await storage.saveBonusReturn(req.body);
    res.json(record);
  });

  app.delete("/api/bonus-returns/:id", requirePermission("labour_bonus_return"), async (req, res) => {
    await storage.deleteBonusReturn(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/letters", requirePermission("labour_letterhead"), async (req, res) => {
    const allLetters = await storage.getLetters();
    res.json(allLetters);
  });

  app.get("/api/letters/next-serial", requirePermission("labour_letterhead"), async (req, res) => {
    const nextSerial = await storage.getNextLetterSerialNumber();
    res.json({ nextSerial });
  });

  app.get("/api/letters/:id", requirePermission("labour_letterhead"), async (req, res) => {
    const letter = await storage.getLetter(Number(req.params.id));
    if (!letter) return res.status(404).json({ message: "Letter not found" });
    res.json(letter);
  });

  app.post("/api/letters", requirePermission("labour_letterhead"), async (req, res) => {
    const { refNumber, letterDate, toName, toAddress, toGstin, subject, body, regards, clientName } = req.body;
    if (!refNumber || !letterDate) return res.status(400).json({ message: "refNumber and letterDate are required" });
    const letter = await storage.createLetter({ refNumber, letterDate, toName, toAddress, toGstin, subject, body, regards, clientName, createdBy: req.session.displayName || req.session.username || '' });
    res.status(201).json(letter);
  });

  app.put("/api/letters/:id", requirePermission("labour_letterhead"), async (req, res) => {
    const existing = await storage.getLetter(Number(req.params.id));
    if (!existing) return res.status(404).json({ message: "Letter not found" });
    const { refNumber, letterDate, toName, toAddress, toGstin, subject, body, regards, clientName } = req.body;
    const letter = await storage.updateLetter(Number(req.params.id), { refNumber, letterDate, toName, toAddress, toGstin, subject, body, regards, clientName });
    res.json(letter);
  });

  app.delete("/api/letters/:id", requirePermission("labour_letterhead"), async (req, res) => {
    await storage.deleteLetter(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/purchase-orders", requirePermission("sales_purchase_orders"), async (req, res) => {
    try {
      const pos = await storage.getPurchaseOrders();
      res.json(pos);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/purchase-orders/:id", requirePermission("sales_purchase_orders"), async (req, res) => {
    const po = await storage.getPurchaseOrder(Number(req.params.id));
    if (!po) return res.status(404).json({ message: "Purchase order not found" });
    res.json(po);
  });

  app.get("/api/purchase-orders/:id/balance", requirePermission("sales_purchase_orders"), async (req, res) => {
    try {
      const po = await storage.getPurchaseOrder(Number(req.params.id));
      if (!po) return res.status(404).json({ message: "Purchase order not found" });
      const allInvoices = await storage.getSalesInvoices();
      const allPurchaseOrders = await storage.getPurchaseOrders();
      const linkedInvoices = allInvoices.filter(inv => salesInvoicePoIds(inv).includes(po.id));
      const usedAmount = calculatePoAllocations(allInvoices, allPurchaseOrders).usedByPo.get(po.id) || 0;
      const balance = Math.round((Number(po.poAmount) - usedAmount) * 100) / 100;
      res.json({ poId: po.id, poAmount: Number(po.poAmount), usedAmount, balance, invoiceCount: linkedInvoices.length });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/purchase-orders", requirePermission("sales_purchase_orders"), async (req, res) => {
    try {
      const { poNumber, poDate, poAmount, clientName } = req.body;
      if (!poNumber || !poDate || !clientName) {
        return res.status(400).json({ message: "PO Number, PO Date, and Client Name are required" });
      }
      const allPOs = await storage.getPurchaseOrders();
      const duplicate = allPOs.find(p => p.poNumber.trim().toLowerCase() === poNumber.trim().toLowerCase());
      if (duplicate) {
        return res.status(400).json({ message: `PO Number "${poNumber.trim()}" already exists (Client: ${duplicate.clientName})` });
      }
      const po = await storage.createPurchaseOrder({
        poNumber, poDate, poAmount: String(poAmount || 0), clientName,
        createdBy: req.session.displayName || req.session.username || '',
      });
      res.status(201).json(po);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.put("/api/purchase-orders/:id", requirePermission("sales_purchase_orders"), async (req, res) => {
    try {
      const existing = await storage.getPurchaseOrder(Number(req.params.id));
      if (!existing) return res.status(404).json({ message: "Purchase order not found" });
      const { poNumber, poDate, poAmount, clientName } = req.body;
      if (poNumber !== undefined) {
        const allPOs = await storage.getPurchaseOrders();
        const duplicate = allPOs.find(p => p.poNumber.trim().toLowerCase() === poNumber.trim().toLowerCase() && p.id !== existing.id);
        if (duplicate) {
          return res.status(400).json({ message: `PO Number "${poNumber.trim()}" already exists (Client: ${duplicate.clientName})` });
        }
      }
      const po = await storage.updatePurchaseOrder(Number(req.params.id), {
        ...(poNumber !== undefined && { poNumber }),
        ...(poDate !== undefined && { poDate }),
        ...(poAmount !== undefined && { poAmount: String(poAmount) }),
        ...(clientName !== undefined && { clientName }),
      });
      res.json(po);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/purchase-orders/:id", requireAdmin, async (req, res) => {
    try {
      const allInvoices = await storage.getSalesInvoices();
      const linked = allInvoices.filter(inv => salesInvoicePoIds(inv).includes(Number(req.params.id)));
      if (linked.length > 0) {
        return res.status(400).json({ message: `Cannot delete PO — ${linked.length} invoice(s) are linked to it` });
      }
      await storage.deletePurchaseOrder(Number(req.params.id));
      res.status(204).send();
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/purchase-orders/:id/close", requirePermission("sales_purchase_orders"), async (req, res) => {
    try {
      const existing = await storage.getPurchaseOrder(Number(req.params.id));
      if (!existing) return res.status(404).json({ message: "Purchase order not found" });
      const remarks = String(req.body?.remarks || "").trim();
      if (!remarks) return res.status(400).json({ message: "Remarks are required to close a PO" });
      const po = await storage.updatePurchaseOrder(existing.id, {
        closed: true,
        closeRemarks: remarks,
        closedAt: new Date(),
        closedBy: req.session.displayName || req.session.username || '',
      });
      res.json(po);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/purchase-orders/:id/reopen", requirePermission("sales_purchase_orders"), async (req, res) => {
    try {
      const existing = await storage.getPurchaseOrder(Number(req.params.id));
      if (!existing) return res.status(404).json({ message: "Purchase order not found" });
      const po = await storage.updatePurchaseOrder(existing.id, {
        closed: false, closeRemarks: null, closedAt: null, closedBy: null,
      });
      res.json(po);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/sales-invoices/next-bill-number", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const { stateCode, year } = req.query;
      if (!stateCode || !year) return res.status(400).json({ message: "stateCode and year are required" });
      const yy = String(year).slice(-2);
      const prefix = `DJ-${stateCode}-${yy}-`;
      const allInvoices = await storage.getSalesInvoices();
      const matching = allInvoices.filter(inv => inv.billNumber && inv.billNumber.startsWith(prefix));
      let maxSerial = 0;
      matching.forEach(inv => {
        const parts = inv.billNumber.split('-');
        const serial = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(serial) && serial > maxSerial) maxSerial = serial;
      });
      const nextSerial = String(maxSerial + 1).padStart(3, '0');
      res.json({ billNumber: `${prefix}${nextSerial}`, nextSerial: maxSerial + 1 });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/sales-invoices", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const scope = salesClientScope(req);
      const invoices = await storage.getSalesInvoices();
      res.json(scope === null ? invoices : invoices.filter(inv => inv.clientName === scope));
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/sales-invoices/:id", requirePermission("salesinvoice"), async (req, res) => {
    const invoice = await storage.getSalesInvoice(Number(req.params.id));
    const scope = salesClientScope(req);
    if (!invoice || (scope !== null && invoice.clientName !== scope)) return res.status(404).json({ message: "Sales invoice not found" });
    res.json(invoice);
  });

  app.post("/api/sales-invoices", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const { clientName, billDate, billNumber, billAmount, gstPercent, gstAmount, totalBillAmount, tdsPercent, tdsAmount, paymentReceivedDate,       paymentReceivedAmount, utrNo, poId, poIds, bypassPO } = req.body;
      const createScope = salesClientScope(req);
      if (createScope !== null && clientName !== createScope) return res.status(403).json({ message: "You can only create invoices for your own client" });
      const branchSnapshot = z.object({ branchName: z.string().max(255).nullable().optional(), branchAddress: z.string().nullable().optional(), branchGstNo: z.string().max(500).nullable().optional() }).safeParse(req.body);
      if (!branchSnapshot.success) return res.status(400).json({ message: "Invalid branch details" });
      if (!clientName || !billDate || !billNumber) {
        return res.status(400).json({ message: "Client name, bill date, and bill number are required" });
      }
      const allInvoices = await storage.getSalesInvoices();
      const duplicateBill = allInvoices.find(inv => inv.billNumber === billNumber.trim());
      if (duplicateBill) {
        return res.status(400).json({ message: `Bill Number "${billNumber.trim()}" already exists (Sl# ${duplicateBill.slNo}, Client: ${duplicateBill.clientName})` });
      }
      const poIdList: number[] = (() => {
        const fromList = String(poIds || "").split(",").map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0);
        if (fromList.length > 0) return Array.from(new Set(fromList));
        return poId ? [Number(poId)] : [];
      })();
      if (poIdList.length > 0) {
        const pos = [];
        for (const id of poIdList) {
          const po = await storage.getPurchaseOrder(id);
          if (!po) return res.status(400).json({ message: "Selected PO not found" });
          if (po.clientName !== clientName) {
            return res.status(400).json({ message: "PO does not belong to the selected client" });
          }
          if (po.closed && !bypassPO) {
            return res.status(400).json({ message: `PO "${po.poNumber}" is closed` });
          }
          pos.push(po);
        }
        if (!bypassPO) {
          const allPurchaseOrders = await storage.getPurchaseOrders();
          const { usedByPo } = calculatePoAllocations(allInvoices, allPurchaseOrders);
          // Oldest-first allocation: consume the invoice amount from the oldest PO first,
          // then carry the remainder to the next (newer) PO; reject if any PO is overdrawn.
          const sortedPos = [...pos].sort((a, b) => new Date(a.poDate).getTime() - new Date(b.poDate).getTime());
          let remaining = Number(billAmount);
          const alloc: { po: typeof sortedPos[number]; amount: number }[] = [];
          for (const p of sortedPos) {
            const bal = Math.round(((Number(p.poAmount) || 0) - (usedByPo.get(p.id) || 0)) * 100) / 100;
            const a = Math.round(Math.min(Math.max(remaining, 0), Math.max(bal, 0)) * 100) / 100;
            alloc.push({ po: p, amount: a });
            remaining = Math.round((remaining - a) * 100) / 100;
          }
          if (remaining > 0.005) {
            const totalBal = sortedPos.reduce((s, p) => s + ((Number(p.poAmount) || 0) - (usedByPo.get(p.id) || 0)), 0);
            return res.status(400).json({ message: `Bill Amount (₹${Number(billAmount).toFixed(2)}) exceeds PO remaining balance (₹${(Math.round(totalBal * 100) / 100).toFixed(2)})` });
          }
        }
      }
      const invoice = await storage.createSalesInvoice({
        clientName, billDate, billNumber,
        ...branchSnapshot.data,
        billAmount: String(billAmount || 0),
        gstPercent: String(gstPercent || 0),
        gstAmount: String(gstAmount || 0),
        totalBillAmount: String(totalBillAmount || 0),
        tdsPercent: String(tdsPercent || 0),
        tdsAmount: String(tdsAmount || 0),
        paymentReceivedDate: paymentReceivedDate || null,
        paymentReceivedAmount: String(paymentReceivedAmount || 0),
        utrNo: utrNo?.trim() || null,
        poId: poIdList[0] ?? null,
        poIds: poIdList.length > 0 ? poIdList.join(",") : null,
        createdBy: req.session.displayName || req.session.username || '',
      });
      res.status(201).json(invoice);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.put("/api/sales-invoices/:id", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const existing = await storage.getSalesInvoice(Number(req.params.id));
      if (!existing) return res.status(404).json({ message: "Sales invoice not found" });
      const scope = salesClientScope(req);
      if (scope !== null && existing.clientName !== scope) return res.status(404).json({ message: "Sales invoice not found" });
      if (scope !== null && req.body?.clientName !== undefined && req.body.clientName !== scope) return res.status(403).json({ message: "You can only save invoices for your own client" });
      const branchSnapshot = z.object({ branchName: z.string().max(255).nullable().optional(), branchAddress: z.string().nullable().optional(), branchGstNo: z.string().max(500).nullable().optional() }).safeParse(req.body);
      if (!branchSnapshot.success) return res.status(400).json({ message: "Invalid branch details" });
      const { clientName, billDate, billNumber, billAmount, gstPercent, gstAmount, totalBillAmount, tdsPercent, tdsAmount, paymentReceivedDate,       paymentReceivedAmount, utrNo, poId, poIds, bypassPO } = req.body;
      if (billNumber !== undefined) {
        const allInvForDup = await storage.getSalesInvoices();
        const duplicateBill = allInvForDup.find(inv => inv.billNumber === billNumber.trim() && inv.id !== existing.id);
        if (duplicateBill) {
          return res.status(400).json({ message: `Bill Number "${billNumber.trim()}" already exists (Sl# ${duplicateBill.slNo}, Client: ${duplicateBill.clientName})` });
        }
      }
      const poTouched = poId !== undefined || poIds !== undefined;
      const targetPoIds: number[] = poTouched
        ? (() => {
            const fromList = String(poIds || "").split(",").map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0);
            if (fromList.length > 0) return Array.from(new Set(fromList));
            return poId ? [Number(poId)] : [];
          })()
        : salesInvoicePoIds(existing);
      const effectiveBillAmount = billAmount !== undefined ? Number(billAmount) : Number(existing.billAmount);
      const effectiveClientName = clientName !== undefined ? clientName : existing.clientName;
      if (targetPoIds.length > 0) {
        const pos = [];
        const alreadyLinked = salesInvoicePoIds(existing);
        for (const id of targetPoIds) {
          const po = await storage.getPurchaseOrder(id);
          if (!po) return res.status(400).json({ message: "Selected PO not found" });
          if (po.clientName !== effectiveClientName) {
            return res.status(400).json({ message: "PO does not belong to the selected client" });
          }
          if (po.closed && !bypassPO && !alreadyLinked.includes(id)) {
            return res.status(400).json({ message: `PO "${po.poNumber}" is closed` });
          }
          pos.push(po);
        }
        if (!bypassPO) {
          const allInvoices = await storage.getSalesInvoices();
          const priorInvoices = allInvoices.filter(inv => inv.id !== existing.id);
          const allPurchaseOrders = await storage.getPurchaseOrders();
          const { usedByPo } = calculatePoAllocations(priorInvoices, allPurchaseOrders);
          const sortedPos = [...pos].sort((a, b) => new Date(a.poDate).getTime() - new Date(b.poDate).getTime());
          let remaining = effectiveBillAmount;
          for (const p of sortedPos) {
            const bal = Math.round(((Number(p.poAmount) || 0) - (usedByPo.get(p.id) || 0)) * 100) / 100;
            const a = Math.round(Math.min(Math.max(remaining, 0), Math.max(bal, 0)) * 100) / 100;
            remaining = Math.round((remaining - a) * 100) / 100;
          }
          if (remaining > 0.005) {
            const totalBal = sortedPos.reduce((s, p) => s + ((Number(p.poAmount) || 0) - (usedByPo.get(p.id) || 0)), 0);
            return res.status(400).json({ message: `Bill Amount (₹${effectiveBillAmount.toFixed(2)}) exceeds PO remaining balance (₹${(Math.round(totalBal * 100) / 100).toFixed(2)})` });
          }
        }
      }
      const invoice = await storage.updateSalesInvoice(Number(req.params.id), {
        ...branchSnapshot.data,
        ...(clientName !== undefined && { clientName }),
        ...(billDate !== undefined && { billDate }),
        ...(billNumber !== undefined && { billNumber }),
        ...(billAmount !== undefined && { billAmount: String(billAmount) }),
        ...(gstPercent !== undefined && { gstPercent: String(gstPercent) }),
        ...(gstAmount !== undefined && { gstAmount: String(gstAmount) }),
        ...(totalBillAmount !== undefined && { totalBillAmount: String(totalBillAmount) }),
        ...(tdsPercent !== undefined && { tdsPercent: String(tdsPercent) }),
        ...(tdsAmount !== undefined && { tdsAmount: String(tdsAmount) }),
        ...(paymentReceivedDate !== undefined && { paymentReceivedDate: paymentReceivedDate || null }),
        ...(paymentReceivedAmount !== undefined && { paymentReceivedAmount: String(paymentReceivedAmount) }),
        ...(utrNo !== undefined && { utrNo: utrNo?.trim() || null }),
        ...(poTouched && { poId: targetPoIds[0] ?? null, poIds: targetPoIds.length > 0 ? targetPoIds.join(",") : null }),
      });
      res.json(invoice);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/sales-invoices/:id", requireAdmin, async (req, res) => {
    await storage.deleteSalesInvoice(Number(req.params.id));
    res.status(204).send();
  });

  const taxInvoiceInputSchema = insertTaxInvoiceSchema.omit({ createdBy: true }).extend({
    items: z.array(insertTaxInvoiceItemSchema),
  });

  app.get("/api/tax-invoices/next-invoice-number", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const { stateCode, year } = req.query;
      if (!stateCode || !year) return res.status(400).json({ message: "stateCode and year are required" });
      const yy = String(year).slice(-2);
      const prefix = `DJ-${stateCode}-${yy}-`;
      const allInvoices = await storage.getTaxInvoices();
      const matching = allInvoices.filter(inv => inv.invoiceNumber && inv.invoiceNumber.startsWith(prefix));
      let maxSerial = 0;
      matching.forEach(inv => {
        const parts = inv.invoiceNumber.split('-');
        const serial = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(serial) && serial > maxSerial) maxSerial = serial;
      });
      const nextSerial = String(maxSerial + 1).padStart(3, '0');
      res.json({ invoiceNumber: `${prefix}${nextSerial}`, nextSerial: maxSerial + 1 });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/tax-invoices", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const invoices = await storage.getTaxInvoices();
      res.json(invoices);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/tax-invoices", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const input = taxInvoiceInputSchema.parse(req.body);
      const invoiceNumber = input.invoiceNumber.trim();
      if (!invoiceNumber) return res.status(400).json({ message: "Invoice number is required" });
      const existingInvoices = await storage.getTaxInvoices();
      if (existingInvoices.some(inv => inv.invoiceNumber.trim().toLowerCase() === invoiceNumber.toLowerCase())) {
        return res.status(409).json({ message: `Invoice number ${invoiceNumber} is already in use` });
      }
      const invoice = await storage.createTaxInvoice({
        ...input,
        invoiceNumber,
        createdBy: req.session.displayName || req.session.username || '',
      });
      res.status(201).json(invoice);
    } catch (err: any) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0]?.message || "Invalid input" });
      res.status(500).json({ message: err.message });
    }
  });

  app.put("/api/tax-invoices/:id", requirePermission("salesinvoice"), async (req, res) => {
    try {
      const input = taxInvoiceInputSchema.partial().parse(req.body);
      const id = Number(req.params.id);
      const existingInvoices = await storage.getTaxInvoices();
      const currentInvoice = existingInvoices.find(inv => inv.id === id);
      if (!currentInvoice) return res.status(404).json({ message: "Tax invoice not found" });
      const invoiceNumber = (input.invoiceNumber ?? currentInvoice.invoiceNumber).trim();
      if (!invoiceNumber) return res.status(400).json({ message: "Invoice number is required" });
      if (existingInvoices.some(inv =>
        inv.id !== id && inv.invoiceNumber.trim().toLowerCase() === invoiceNumber.toLowerCase()
      )) {
        return res.status(409).json({ message: `Invoice number ${invoiceNumber} is already in use` });
      }
      const invoice = await storage.updateTaxInvoice(id, { ...input, invoiceNumber });
      res.json(invoice);
    } catch (err: any) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0]?.message || "Invalid input" });
      if (err.message === "Tax invoice not found") return res.status(404).json({ message: err.message });
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/tax-invoices/:id", requireAdmin, async (req, res) => {
    await storage.deleteTaxInvoice(Number(req.params.id));
    res.status(204).send();
  });

  app.get("/api/pankaj-reports", requirePermission("sales_pankaj_report"), async (req, res) => {
    const month = Number(req.query.month);
    const year = Number(req.query.year);
    if (!month || !year) return res.status(400).json({ error: "month and year required" });
    const reports = await storage.getPankajReports(month, year);
    res.json(reports);
  });

  app.post("/api/pankaj-reports", requirePermission("sales_pankaj_report"), async (req, res) => {
    try {
      const validated = insertPankajReportSchema.parse(req.body);
      const report = await storage.savePankajReport(validated);
      res.status(201).json(report);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.put("/api/pankaj-reports/:id", requirePermission("sales_pankaj_report"), async (req, res) => {
    try {
      const validated = insertPankajReportSchema.partial().parse(req.body);
      const report = await storage.updatePankajReport(Number(req.params.id), validated);
      res.json(report);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.delete("/api/pankaj-reports/:id", requireAdmin, async (req, res) => {
    await storage.deletePankajReport(Number(req.params.id));
    res.status(204).send();
  });

  app.get('/api/ubl-lunch-entries', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const entries = await storage.getUblLunchEntries(month, year);
    res.json(entries);
  });
  app.post('/api/ubl-lunch-entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const entry = await storage.createUblLunchEntry(req.body);
      res.status(201).json(entry);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/ubl-lunch-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const entry = await storage.updateUblLunchEntry(Number(req.params.id), req.body);
      res.json(entry);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/ubl-lunch-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteUblLunchEntry(Number(req.params.id));
    res.status(204).send();
  });

  app.get('/api/ubl-date-entries', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const entries = await storage.getUblDateEntries(month, year);
    res.json(entries);
  });
  app.post('/api/ubl-date-entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const entry = await storage.createUblDateEntry(req.body);
      res.status(201).json(entry);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/ubl-date-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const entry = await storage.updateUblDateEntry(Number(req.params.id), req.body);
      res.json(entry);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  // ── UBL Format 3 — Contractor meals (Bill Data Sheet) ──
  const UBL_F3_MEALS = ['breakfast', 'lunch', 'evening_snacks', 'dinner'];
  app.get('/api/ubl-f3/contractors', requirePermission('salesinvoice'), async (_req, res) => {
    try {
      const [rows]: any = await pool.execute(
        `SELECT id, name, sort_order AS sortOrder, is_active AS isActive FROM ubl_f3_contractors ORDER BY sort_order, id`);
      res.json(rows.map((r: any) => ({ ...r, isActive: !!r.isActive })));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/ubl-f3/contractors', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const name = String(req.body?.name ?? '').trim().slice(0, 100);
      if (!name) return res.status(400).json({ message: 'Contractor name is required' });
      const [mx]: any = await pool.execute(`SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM ubl_f3_contractors`);
      const [result]: any = await pool.execute(
        `INSERT INTO ubl_f3_contractors (name, sort_order, is_active) VALUES (?, ?, 1)`, [name, Number(mx[0].n)]);
      res.status(201).json({ id: result.insertId, name, sortOrder: Number(mx[0].n), isActive: true });
    } catch (err: any) {
      if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'Contractor already exists' });
      res.status(500).json({ message: err.message });
    }
  });
  app.put('/api/ubl-f3/contractors/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const sets: string[] = []; const vals: any[] = [];
      if (req.body?.name !== undefined) {
        const name = String(req.body.name).trim().slice(0, 100);
        if (!name) return res.status(400).json({ message: 'Contractor name is required' });
        sets.push('name = ?'); vals.push(name);
      }
      if (req.body?.isActive !== undefined) { sets.push('is_active = ?'); vals.push(req.body.isActive ? 1 : 0); }
      if (!sets.length) return res.status(400).json({ message: 'Nothing to update' });
      await pool.execute(`UPDATE ubl_f3_contractors SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'Contractor already exists' });
      res.status(500).json({ message: err.message });
    }
  });
  app.get('/api/ubl-f3/meal-types', requirePermission('salesinvoice'), async (_req, res) => {
    try {
      const [rows]: any = await pool.execute(`SELECT meal_type AS mealType, enabled FROM ubl_f3_meal_types`);
      res.json(rows.map((r: any) => ({ mealType: r.mealType, enabled: !!r.enabled })));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/ubl-f3/meal-types/:mealType', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const mealType = String(req.params.mealType);
      if (!UBL_F3_MEALS.includes(mealType) || mealType === 'breakfast') return res.status(400).json({ message: 'Invalid meal type' });
      await pool.execute(
        `INSERT INTO ubl_f3_meal_types (meal_type, enabled) VALUES (?, ?) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
        [mealType, req.body?.enabled ? 1 : 0]);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/ubl-f3/entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const month = Number(req.query.month) || new Date().getMonth() + 1;
      const year = Number(req.query.year) || new Date().getFullYear();
      const nm = month === 12 ? 1 : month + 1;
      const ny = month === 12 ? year + 1 : year;
      const start = `${year}-${String(month).padStart(2, '0')}-21`;
      const end = `${ny}-${String(nm).padStart(2, '0')}-20`;
      const [rows]: any = await pool.execute(
        `SELECT entry_date AS entryDate, contractor_id AS contractorId, meal_type AS mealType, qty
         FROM ubl_f3_meal_entries WHERE entry_date >= ? AND entry_date <= ?`, [start, end]);
      res.json(rows);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/ubl-f3/entries/bulk', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const entries: any[] = Array.isArray(req.body?.entries) ? req.body.entries : [];
      await saveUblContractorMeals(pool, entries);
      res.json({ ok: true, saved: entries.length });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/ubl-date-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteUblDateEntry(Number(req.params.id));
    res.status(204).send();
  });

  app.get('/api/cipla-date-entries', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const entries = await storage.getCiplaDateEntries(month, year);
    res.json(entries);
  });
  app.post('/api/cipla-date-entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const entry = await storage.createCiplaDateEntry(req.body);
      res.status(201).json(entry);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/cipla-date-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const entry = await storage.updateCiplaDateEntry(Number(req.params.id), req.body);
      res.json(entry);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/cipla-date-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteCiplaDateEntry(Number(req.params.id));
    res.status(204).send();
  });

  app.get('/api/cipla-machine-summary', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const data = await storage.getCiplaaMachineSummary(month, year);
    res.json(data || { bfMachine: 0, luMachine: 0, diMachine: 0 });
  });

  app.put('/api/cipla-machine-summary', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { month, year, bfMachine, luMachine, diMachine } = req.body;
      const data = await storage.upsertCiplaaMachineSummary(Number(month), Number(year), {
        bfMachine: Number(bfMachine) || 0,
        luMachine: Number(luMachine) || 0,
        diMachine: Number(diMachine) || 0,
      });
      res.json(data);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/grocery-expenses', requirePermission('expense'), async (_req, res) => {
    try {
      const [rows] = await pool.query(`SELECT id, DATE_FORMAT(entry_date, '%Y-%m-%d') AS entryDate, item_name AS itemName, quantity, cost, payer FROM grocery_expenses ORDER BY entry_date DESC, id DESC`);
      res.json(rows);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post('/api/grocery-expenses', requirePermission('expense'), async (req, res) => {
    try {
      const schema = z.object({
        items: z.array(z.object({
          entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date").refine(s => !isNaN(new Date(s + "T00:00:00Z").getTime()), "Invalid date"),
          itemName: z.string().trim().min(1).max(300),
          quantity: z.string().max(50).optional().default(''),
          cost: z.number().finite().min(0).max(9999999)
            .refine(n => Math.round(n * 100) === n * 100 || Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Cost can have at most 2 decimals"),
          payer: z.string().max(100).optional().default(''),
        })).min(1).max(200),
      });
      const { items } = schema.parse(req.body);
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        for (const it of items) {
          await conn.query(
            `INSERT INTO grocery_expenses (entry_date, item_name, quantity, cost, payer) VALUES (?, ?, ?, ?, ?)`,
            [it.entryDate, it.itemName, it.quantity || '', (Math.round(it.cost * 100) / 100).toFixed(2), it.payer || ''],
          );
        }
        await conn.commit();
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }
      res.status(201).json({ saved: items.length });
    } catch (e: any) {
      if (e instanceof z.ZodError) return res.status(400).json({ message: e.errors[0].message });
      res.status(500).json({ message: e.message });
    }
  });

  app.delete('/api/grocery-expenses/:id', requirePermission('expense'), async (req: any, res) => {
    try {
      if (req.session.role !== 'admin') {
        return res.status(403).json({ message: "Only the admin can delete grocery expenses." });
      }
      await pool.query(`DELETE FROM grocery_expenses WHERE id = ?`, [Number(req.params.id)]);
      res.status(204).end();
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post('/api/grocery-expenses/scan', requirePermission('expense'), async (req, res) => {
    try {
      const { image } = z.object({ image: z.string().min(100).max(14 * 1024 * 1024) }).parse(req.body); 
      const m = image.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return res.status(400).json({ message: "Please upload a JPG, PNG or WEBP photo." });
      const decodedBytes = Math.floor(m[2].length * 3 / 4);
      if (decodedBytes > 10 * 1024 * 1024) return res.status(400).json({ message: "Photo too big (max 10 MB)." });
      const keys = { gemini: process.env.GEMINI_API_KEY, openai: process.env.OPENAI_API_KEY };
      if (!keys.gemini && !keys.openai) {
        return res.status(503).json({ message: "AI key not set up. Configure GEMINI_API_KEY or OPENAI_API_KEY on the server." });
      }
      let parsed: any;
      try {
        parsed = await scanGroceryImage(image, `image/${m[1] === "jpg" ? "jpeg" : m[1]}`, m[2], keys);
        if (!parsed || !Array.isArray(parsed.items)) throw new Error("AI returned an invalid grocery item list");
      } catch (error) {
        console.error("Grocery scan failed:", error);
        return res.status(502).json({ message: "Grocery scan service failed. Please try again or contact an administrator." });
      }
      const items = Array.isArray(parsed.items) ? parsed.items
        .filter((it: any) => it && typeof it.itemName === "string" && it.itemName.trim())
        .map((it: any) => ({
          itemName: String(it.itemName).slice(0, 300),
          quantity: String(it.quantity ?? "").slice(0, 50),
          cost: Math.max(0, Number(it.cost) || 0),
        })) : [];
      res.json({ items });
    } catch (e: any) {
      if (e instanceof z.ZodError) return res.status(400).json({ message: "Please upload a valid image." });
      res.status(500).json({ message: e.message });
    }
  });

  app.get('/api/unichem-snack-entries', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const location = String(req.query.location || 'Main Plant');
    const entries = await storage.getUnichEmSnackEntries(month, year, location);
    res.json(entries);
  });
  app.post('/api/unichem-snack-entries', requirePermission('salesinvoice'), async (req, res) => {
    try { const entry = await storage.createUnichEmSnackEntry(req.body); res.status(201).json(entry); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/unichem-snack-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    try { const entry = await storage.updateUnichEmSnackEntry(Number(req.params.id), req.body); res.json(entry); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/unichem-snack-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteUnichEmSnackEntry(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/unichem-lunch-entries', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const location = String(req.query.location || 'Main Plant');
    const mealType = req.query.mealType ? String(req.query.mealType) : undefined;
    const entries = await storage.getUnichEmLunchEntries(month, year, location, mealType);
    res.json(entries);
  });
  app.post('/api/unichem-lunch-entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      if (req.body?.location === 'PEC Ventures') {
        const { month, year } = monthYearFromEntryDate(req.body?.entryDate);
        if (pecPastMonthBlocked(req, month, year)) {
          return res.status(403).json({ message: "Only admins can edit previous months for PEC Ventures." });
        }
      }
      const entry = await storage.createUnichEmLunchEntry(req.body); res.status(201).json(entry);
    }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/unichem-lunch-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const existing = await storage.getUnichEmLunchEntryById(Number(req.params.id));
      if (existing && existing.location === 'PEC Ventures' && pecPastMonthBlocked(req, existing.month, existing.year)) {
        return res.status(403).json({ message: "Only admins can edit previous months for PEC Ventures." });
      }
      const entry = await storage.updateUnichEmLunchEntry(Number(req.params.id), req.body); res.json(entry);
    }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/unichem-lunch-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    const existing = await storage.getUnichEmLunchEntryById(Number(req.params.id));
    if (existing && existing.location === 'PEC Ventures' && pecPastMonthBlocked(req, existing.month, existing.year)) {
      return res.status(403).json({ message: "Only admins can edit previous months for PEC Ventures." });
    }
    await storage.deleteUnichEmLunchEntry(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/ubl-date-entries/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getUblDateYearlySummary(year));
  });
  app.get('/api/ubl-manpower-amount', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month);
    const year = Number(req.query.year);
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1) {
      return res.status(400).json({ message: 'A valid billing month and year are required.' });
    }
    res.json({ month, year, amount: await storage.getUblManpowerAmount(month, year) });
  });
  app.put('/api/ubl-manpower-amount', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.body?.month);
    const year = Number(req.body?.year);
    const amount = Number(req.body?.amount);
    if (typeof req.body?.amount !== 'number' || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1 ||
        !Number.isFinite(amount) || amount < 0 || amount > 999999999999.99 ||
        Math.abs(amount - Math.round(amount * 100) / 100) > 1e-8) {
      return res.status(400).json({ message: 'Enter a valid billing month, year, and non-negative amount with up to 2 decimals.' });
    }
    res.json({ month, year, amount: await storage.saveUblManpowerAmount(month, year, amount) });
  });
  app.get('/api/ubl-lunch-entries/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getUblLunchYearlySummary(year));
  });
  app.get('/api/cipla-date-entries/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getCiplaYearlySummary(year));
  });
  app.get('/api/unichem-snack-entries/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getUnichEmSnackYearlySummary(year));
  });
  app.get('/api/unichem-lunch-entries/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getUnichEmLunchYearlySummary(year));
  });
  app.get('/api/unichem-lunch-entries/yearly-sunday-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getUnichEmSundayLunchYearlySummary(year));
  });
  app.get('/api/hul-date-entries/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    const location = String(req.query.location || 'KPF');
    res.json(await storage.getHulYearlySummary(year, location));
  });
  app.get('/api/hul-kpf-exec-snacks/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getHulExecYearlySummary(year));
  });
  app.get('/api/hul-date-entries', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const location = String(req.query.location || 'KPF');
    const entries = await storage.getHulDateEntries(month, year, location);
    res.json(entries);
  });
  app.post('/api/hul-date-entries', requirePermission('salesinvoice'), async (req, res) => {
    try { const entry = await storage.createHulDateEntry(req.body); res.status(201).json(entry); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/hul-date-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    try { const entry = await storage.updateHulDateEntry(Number(req.params.id), req.body); res.json(entry); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/hul-date-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteHulDateEntry(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/hul-kpf-exec-snacks', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getHulKpfExecSnacks(month, year));
  });
  app.post('/api/hul-kpf-exec-snacks', requirePermission('salesinvoice'), async (req, res) => {
    try { res.status(201).json(await storage.createHulKpfExecSnack(req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/hul-kpf-exec-snacks/:id', requirePermission('salesinvoice'), async (req, res) => {
    try { res.json(await storage.updateHulKpfExecSnack(Number(req.params.id), req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/hul-kpf-exec-snacks/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteHulKpfExecSnack(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/hul-special-orders', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    if (req.query.month === undefined || req.query.month === '') {
      const rows = await storage.getHulSpecialOrdersByYear(year);
      return res.json(rows);
    }
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    res.json(await storage.getHulSpecialOrders(month, year));
  });
  app.get('/api/hul-special-orders/yearly', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    try {
      const rows = await storage.getHulSpecialOrdersByYear(year);
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });
  app.post('/api/hul-special-orders', requirePermission('salesinvoice'), async (req, res) => {
    try { res.status(201).json(await storage.createHulSpecialOrder(req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/hul-special-orders/:id', requirePermission('salesinvoice'), async (req, res) => {
    try { res.json(await storage.updateHulSpecialOrder(Number(req.params.id), req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/hul-special-orders/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteHulSpecialOrder(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/tec-special-orders', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    if (req.query.month === undefined || req.query.month === '') {
      return res.json(await storage.getTecSpecialOrdersByYear(year));
    }
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    res.json(await storage.getTecSpecialOrders(month, year));
  });
  app.post('/api/tec-special-orders', requirePermission('salesinvoice'), async (req, res) => {
    try { res.status(201).json(await storage.createTecSpecialOrder(req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/tec-special-orders/:id', requirePermission('salesinvoice'), async (req, res) => {
    try { res.json(await storage.updateTecSpecialOrder(Number(req.params.id), req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/tec-special-orders/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteTecSpecialOrder(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/kpf-sugar-supply', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    if (req.query.month === undefined || req.query.month === '') {
      return res.json(await storage.getKpfSugarSupplysByYear(year));
    }
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    res.json(await storage.getKpfSugarSupplys(month, year));
  });
  app.post('/api/kpf-sugar-supply', requirePermission('salesinvoice'), async (req, res) => {
    try { res.status(201).json(await storage.createKpfSugarSupply(req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/kpf-sugar-supply/:id', requirePermission('salesinvoice'), async (req, res) => {
    try { res.json(await storage.updateKpfSugarSupply(Number(req.params.id), req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/kpf-sugar-supply/:id', requirePermission('salesinvoice'), async (req, res) => {
    await storage.deleteKpfSugarSupply(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/hul-snack-supply', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const month = Number(req.query.month) || new Date().getMonth() + 1;
      const year = Number(req.query.year) || new Date().getFullYear();
      res.json({
        rows: await storage.getHulSnackSupply(month, year),
        sugarRate: await storage.getHulSnackSugarRate(month, year),
      });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/hul-snack-supply/yearly', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const year = Number(req.query.year) || new Date().getFullYear();
      res.json(await storage.getHulSnackSupplyYearly(year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/hul-snack-supply', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const month = Number(req.body?.month);
      const year = Number(req.body?.year);
      if (!month || !year || !Array.isArray(req.body?.rows)) {
        return res.status(400).json({ message: "month, year and rows are required" });
      }
      await storage.saveHulSnackSupply(month, year, req.body.rows);
      await storage.saveHulSnackSugarRate(month, year, Number(req.body.sugarRate) || 0);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/pec-custom-items/yearly', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const year = Number(req.query.year);
      if (!year) return res.status(400).json({ message: "year is required" });
      res.json(await storage.getPecCustomItemsYearly(year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/pec-custom-items', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const month = Number(req.query.month), year = Number(req.query.year);
      if (!month || !year) return res.status(400).json({ message: "month and year are required" });
      res.json(await storage.getPecCustomItems(month, year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/pec-custom-items', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim().slice(0, 100);
      const unit = String(req.body?.unit || 'pcs').trim().slice(0, 20) || 'pcs';
      const rate = Number(req.body?.rate);
      if (!name || !Number.isFinite(rate) || rate < 0) return res.status(400).json({ message: "Valid item name and rate are required" });
      await storage.savePecCustomItem(name, unit, rate);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/pec-custom-items/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      await storage.deactivatePecCustomItem(Number(req.params.id));
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/pec-custom-items/qty', requirePermission('salesinvoice'), async (req, res) => {
    try {
      if (!Array.isArray(req.body?.entries)) return res.status(400).json({ message: "entries are required" });
      const entries = req.body.entries.map((e: any) => ({
        itemId: Number(e.itemId), entryDate: String(e.entryDate || '').slice(0, 10),
        qty: Number(e.qty) || 0, rate: Number(e.rate) || 0,
      })).filter((e: any) => e.itemId && /^\d{4}-\d{2}-\d{2}$/.test(e.entryDate));
      await storage.savePecCustomItemQty(entries);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  // Client form builder: user-defined columns (Breakfast, Lunch, Tea ...) + daily qty per client
  app.get('/api/client-forms/yearly', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const year = Number(req.query.year);
      const clientId = req.query.clientId === undefined ? undefined : Number(req.query.clientId);
      if (!year || (req.query.clientId !== undefined && !clientId)) {
        return res.status(400).json({ message: "A valid year and optional clientId are required" });
      }
      res.json(await storage.getClientFormsYearly(year, clientId));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/client-forms/:clientId/forms', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId);
      if (!clientId) return res.status(400).json({ message: "clientId is required" });
      res.json(await storage.getClientForms(clientId));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/client-forms/:clientId/forms', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId);
      const name = String(req.body?.name || '').trim().slice(0, 100);
      if (!clientId || !name) return res.status(400).json({ message: "Valid form name is required" });
      const id = await storage.createClientForm(clientId, name);
      res.json({ id, name });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/client-forms/:clientId/forms/:formId', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), formId = Number(req.params.formId);
      const name = String(req.body?.name || '').trim().slice(0, 100);
      if (!clientId || !formId || !name) return res.status(400).json({ message: "Valid form name is required" });
      await storage.renameClientForm(clientId, formId, name);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/client-forms/:clientId/forms/:formId', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), formId = Number(req.params.formId);
      if (!clientId || !formId) return res.status(400).json({ message: "clientId and formId are required" });
      const deleted = await storage.deleteClientForm(clientId, formId);
      if (!deleted) return res.status(404).json({ message: "Form not found for this client" });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/client-forms/:clientId/forms/:formId', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), formId = Number(req.params.formId);
      const month = Number(req.query.month), year = Number(req.query.year);
      if (!clientId || !formId || !month || !year) return res.status(400).json({ message: "clientId, formId, month and year are required" });
      res.json(await storage.getClientForm(clientId, formId, month, year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/client-forms/:clientId/coupon-entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId);
      const month = Number(req.query.month), year = Number(req.query.year);
      if (!Number.isInteger(clientId) || clientId <= 0 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 9999) {
        return res.status(400).json({ message: "Valid clientId, month and year are required" });
      }
      const prefix = `${year}-${String(month).padStart(2, '0')}-%`;
      const [rows]: any = await pool.query(
        `SELECT entry_date AS entryDate, coupon_type AS couponType, employee_count AS employeeCount, contractor_count AS contractorCount
         FROM client_coupon_entries WHERE client_id = ? AND entry_date LIKE ?`,
        [clientId, prefix],
      );
      res.json(rows.map((row: any) => ({
        entryDate: String(row.entryDate),
        couponType: String(row.couponType),
        employeeCount: Number(row.employeeCount) || 0,
        contractorCount: Number(row.contractorCount) || 0,
      })));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/client-forms/:clientId/coupon-entries', requirePermission('salesinvoice'), async (req, res) => {
    const clientId = Number(req.params.clientId);
    const month = Number(req.query.month), year = Number(req.query.year);
    const prefix = `${year}-${String(month).padStart(2, '0')}-`;
    if (!Number.isInteger(clientId) || clientId <= 0 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 9999 || !Array.isArray(req.body?.entries)) {
      return res.status(400).json({ message: "Valid clientId, month, year and entries are required" });
    }
    const allowedTypes = new Set<string>(CLIENT_COUPON_TYPES.map(type => type.value));
    const entries = req.body.entries;
    const daysInMonth = new Date(year, month, 0).getDate();
    if (entries.length !== daysInMonth * CLIENT_COUPON_TYPES.length) {
      return res.status(400).json({ message: "Coupon entries must include every date and coupon type for the selected month" });
    }
    const seenEntries = new Set<string>();
    for (const entry of entries) {
      const entryDate = String(entry?.entryDate || "");
      const couponType = String(entry?.couponType || "");
      const employeeCount = Number(entry?.employeeCount);
      const contractorCount = Number(entry?.contractorCount);
      const entryKey = `${entryDate}|${couponType}`;
      if (!validIsoDate(entryDate) || !entryDate.startsWith(prefix) || !allowedTypes.has(couponType) || seenEntries.has(entryKey) ||
        !Number.isInteger(employeeCount) || employeeCount < 0 || !Number.isInteger(contractorCount) || contractorCount < 0) {
        return res.status(400).json({ message: "Coupon entries must contain valid dates, coupon types and non-negative whole-number counts" });
      }
      seenEntries.add(entryKey);
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const entry of entries) {
        const entryDate = String(entry.entryDate);
        const couponType = String(entry.couponType);
        const employeeCount = Number(entry.employeeCount);
        const contractorCount = Number(entry.contractorCount);
        if (employeeCount === 0 && contractorCount === 0) {
          await connection.query(
            `DELETE FROM client_coupon_entries WHERE client_id = ? AND entry_date = ? AND coupon_type = ?`,
            [clientId, entryDate, couponType],
          );
        } else {
          await connection.query(
            `INSERT INTO client_coupon_entries (client_id, entry_date, coupon_type, employee_count, contractor_count)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE employee_count = VALUES(employee_count), contractor_count = VALUES(contractor_count)`,
            [clientId, entryDate, couponType, employeeCount, contractorCount],
          );
        }
      }
      await connection.commit();
      res.json({ ok: true });
    } catch (err: any) {
      await connection.rollback();
      res.status(500).json({ message: err.message });
    } finally {
      connection.release();
    }
  });
  app.get('/api/client-forms/:clientId/requisition-amounts', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId);
      const month = Number(req.query.month), year = Number(req.query.year);
      if (!Number.isInteger(clientId) || clientId <= 0 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 9999) {
        return res.status(400).json({ message: "Valid clientId, month and year are required" });
      }
      const [rows]: any = await pool.query(
        `SELECT id, month, year, sl_no AS slNo, date_of_supply AS dateOfSupply, particulars, qty, rate_per_plate AS ratePerPlate, total
         FROM client_requisition_amounts WHERE client_id = ? AND month = ? AND year = ? ORDER BY sl_no, id`,
        [clientId, month, year],
      );
      res.json(rows.map((row: any) => ({
        ...row,
        id: Number(row.id), month: Number(row.month), year: Number(row.year), slNo: Number(row.slNo),
        qty: Number(row.qty) || 0, ratePerPlate: Number(row.ratePerPlate) || 0, total: Number(row.total) || 0,
      })));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/client-forms/:clientId/requisition-amounts', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId);
      const month = Number(req.body?.month), year = Number(req.body?.year), slNo = Number(req.body?.slNo);
      const dateOfSupply = String(req.body?.dateOfSupply || "");
      const particulars = String(req.body?.particulars || "").trim();
      const qty = Number(req.body?.qty), ratePerPlate = Number(req.body?.ratePerPlate);
      if (!Number.isInteger(clientId) || clientId <= 0 || !Number.isInteger(month) || month < 1 || month > 12 ||
        !Number.isInteger(year) || year < 2000 || year > 9999 || !Number.isInteger(slNo) || slNo < 1 ||
        (dateOfSupply !== "" && !validIsoDate(dateOfSupply)) || particulars.length > 255 ||
        !Number.isFinite(qty) || qty < 0 || !Number.isFinite(ratePerPlate) || ratePerPlate < 0) {
        return res.status(400).json({ message: "Requisition row contains invalid values" });
      }
      const total = Number((qty * ratePerPlate).toFixed(2));
      const [result]: any = await pool.execute(
        `INSERT INTO client_requisition_amounts (client_id, month, year, sl_no, date_of_supply, particulars, qty, rate_per_plate, total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [clientId, month, year, slNo, dateOfSupply, particulars, qty, ratePerPlate, total],
      );
      res.json({ id: Number(result.insertId), total });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/client-forms/:clientId/requisition-amounts/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), id = Number(req.params.id);
      const month = Number(req.body?.month), year = Number(req.body?.year), slNo = Number(req.body?.slNo);
      const dateOfSupply = String(req.body?.dateOfSupply || "");
      const particulars = String(req.body?.particulars || "").trim();
      const qty = Number(req.body?.qty), ratePerPlate = Number(req.body?.ratePerPlate);
      if (!Number.isInteger(clientId) || clientId <= 0 || !Number.isInteger(id) || id <= 0 ||
        !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 9999 ||
        !Number.isInteger(slNo) || slNo < 1 || (dateOfSupply !== "" && !validIsoDate(dateOfSupply)) ||
        particulars.length > 255 || !Number.isFinite(qty) || qty < 0 || !Number.isFinite(ratePerPlate) || ratePerPlate < 0) {
        return res.status(400).json({ message: "Requisition row contains invalid values" });
      }
      const total = Number((qty * ratePerPlate).toFixed(2));
      const [result]: any = await pool.execute(
        `UPDATE client_requisition_amounts
         SET month = ?, year = ?, sl_no = ?, date_of_supply = ?, particulars = ?, qty = ?, rate_per_plate = ?, total = ?
         WHERE id = ? AND client_id = ?`,
        [month, year, slNo, dateOfSupply, particulars, qty, ratePerPlate, total, id, clientId],
      );
      if (result.affectedRows === 0) {
        const [rows]: any = await pool.query(`SELECT id FROM client_requisition_amounts WHERE id = ? AND client_id = ?`, [id, clientId]);
        if (rows.length === 0) return res.status(404).json({ message: "Requisition row not found" });
      }
      res.json({ ok: true, total });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/client-forms/:clientId/requisition-amounts/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), id = Number(req.params.id);
      if (!Number.isInteger(clientId) || clientId <= 0 || !Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ message: "Valid clientId and requisition row id are required" });
      }
      const [result]: any = await pool.execute(
        `DELETE FROM client_requisition_amounts WHERE id = ? AND client_id = ?`,
        [id, clientId],
      );
      if (result.affectedRows === 0) return res.status(404).json({ message: "Requisition row not found" });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/client-forms/:clientId/forms/:formId/fields', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), formId = Number(req.params.formId);
      const label = String(req.body?.label || '').trim().slice(0, 100);
      const rate = Number(req.body?.rate);
      if (!clientId || !formId || !label || !Number.isFinite(rate) || rate < 0) return res.status(400).json({ message: "Valid column name and rate are required" });
      await storage.saveClientFormField(clientId, formId, label, rate);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/client-forms/:clientId/forms/:formId/field-order', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), formId = Number(req.params.formId);
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((x: number) => Number.isInteger(x) && x > 0) : [];
      if (!clientId || !formId || ids.length === 0) return res.status(400).json({ message: "clientId, formId and ids are required" });
      await storage.reorderClientFormFields(clientId, formId, ids);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/client-forms/entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      if (!Array.isArray(req.body?.entries)) return res.status(400).json({ message: "entries are required" });
      const entries = req.body.entries.map((e: any) => ({
        fieldId: Number(e.fieldId), entryDate: String(e.entryDate || '').slice(0, 10),
        qty: Number(e.qty) || 0, rate: Number(e.rate) || 0,
      })).filter((e: any) => e.fieldId && /^\d{4}-\d{2}-\d{2}$/.test(e.entryDate));
      await storage.saveClientFormEntries(entries);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/client-forms/fields/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const rate = Number(req.body?.rate);
      if (!Number.isFinite(rate) || rate < 0) return res.status(400).json({ message: "Valid rate is required" });
      await storage.updateClientFormFieldRate(Number(req.params.id), rate);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/client-forms/:clientId/forms/:formId/entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId), formId = Number(req.params.formId);
      const month = Number(req.query.month), year = Number(req.query.year);
      if (!clientId || !formId || !month || !year) return res.status(400).json({ message: "clientId, formId, month and year are required" });
      await storage.deleteClientFormMonthEntries(clientId, formId, month, year);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/client-forms/fields/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      await storage.deactivateClientFormField(Number(req.params.id));
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  const quotationScope = (req: Request): { scope?: string; forbidden: boolean } => {
    if (req.session.role === 'admin') return { forbidden: false };
    const c = req.session.clientName;
    return c ? { scope: c, forbidden: false } : { forbidden: true };
  };
  app.get('/api/quotations', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { scope, forbidden } = quotationScope(req);
      if (forbidden) return res.status(403).json({ message: 'No client assigned to your account' });
      res.json(await storage.getQuotations(scope));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/quotations', requirePermission('salesinvoice'), async (req: any, res) => {
    try {
      const { scope, forbidden } = quotationScope(req);
      if (forbidden) return res.status(403).json({ message: 'No client assigned to your account' });
      const createdBy = req.session?.displayName || req.session?.username || '';
      const body = scope ? { ...req.body, clientName: scope } : req.body;
      const result = await storage.createQuotation({ ...body, createdBy });
      res.status(201).json(result);
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.put('/api/quotations/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { scope, forbidden } = quotationScope(req);
      if (forbidden) return res.status(403).json({ message: 'No client assigned to your account' });
      const body = scope ? { ...req.body, clientName: scope } : req.body;
      await storage.updateQuotation(Number(req.params.id), body, scope);
      res.json({ ok: true });
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.post('/api/quotations/:id/po', requirePermission('salesinvoice'), async (req: any, res) => {
    try {
      const { scope, forbidden } = quotationScope(req);
      if (forbidden) return res.status(403).json({ message: 'No client assigned to your account' });
      const createdBy = req.session?.displayName || req.session?.username || '';
      await storage.attachPoToQuotation(Number(req.params.id), { ...req.body, createdBy }, scope);
      res.json({ ok: true });
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.patch('/api/quotations/:id/status', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { scope, forbidden } = quotationScope(req);
      if (forbidden) return res.status(403).json({ message: 'No client assigned to your account' });
      const status = String(req.body?.status || '');
      if (!['open', 'converted', 'closed'].includes(status)) return res.status(400).json({ message: 'Invalid status' });
      await storage.updateQuotationStatus(Number(req.params.id), status, scope);
      res.json({ ok: true });
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.delete('/api/quotations/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { scope, forbidden } = quotationScope(req);
      if (forbidden) return res.status(403).json({ message: 'No client assigned to your account' });
      await storage.deleteQuotation(Number(req.params.id), scope);
      res.status(204).send();
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });

  app.get('/api/daily-pnl/entry', requirePermission('daily_pnl'), async (req, res) => {
    const date = String(req.query.date || '');
    const clientName = String(req.query.client || 'KPF');
    if (!date) return res.status(400).json({ error: 'date required' });
    const entry = await storage.getDailyPnlEntry(date, clientName);
    res.json(entry ?? null);
  });
  app.post('/api/daily-pnl/entry', requirePermission('daily_pnl'), async (req, res) => {
    const id = await storage.saveDailyPnlEntry(req.body);
    res.json({ id });
  });
  app.get('/api/daily-pnl/month-summary', requirePermission('daily_pnl'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getDailyPnlMonthSummary(month, year));
  });
  app.get('/api/daily-pnl/monthly-report', requirePermission('daily_pnl'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    const clientName = req.query.client ? String(req.query.client) : undefined;
    res.json(await storage.getDailyPnlMonthlySummary(year, clientName));
  });
  app.get('/api/daily-pnl/yearly-report', requirePermission('daily_pnl'), async (req, res) => {
    const clientName = req.query.client ? String(req.query.client) : undefined;
    res.json(await storage.getDailyPnlYearlySummary(clientName));
  });
  app.get('/api/daily-pnl/prev-balance', requirePermission('daily_pnl'), async (req, res) => {
    const date = String(req.query.date || '');
    const clientName = String(req.query.client || 'KPF');
    if (!date) return res.json({ balance: 0 });
    const balance = await storage.getPrevDailyPnlBalance(date, clientName);
    res.json({ balance });
  });
  app.get('/api/daily-pnl/cash-seal', requirePermission('daily_pnl'), async (req, res) => {
    const date = String(req.query.date || '');
    if (!date) return res.json(null);
    const cs = await storage.getCashSealForDate(date);
    res.json(cs ?? null);
  });
  app.get('/api/daily-pnl/last-price', requirePermission('daily_pnl'), async (req, res) => {
    const item = String(req.query.item || '');
    if (!item) return res.json({ price: 0 });
    const price = await storage.getLastPurchasePrice(item);
    res.json({ price });
  });

  app.get('/api/date-entry-rates', requirePermission('dateentry_ubl'), async (req, res) => {
    try {
      const client = String(req.query.client || '') as RateClient;
      const year = Number(req.query.year);
      if (!Object.prototype.hasOwnProperty.call(DATE_ENTRY_RATE_DEFAULTS, client) ||
          !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ message: 'Invalid client or year' });
      }
      const months = await Promise.all(Array.from({ length: 12 }, (_, i) => getCurrentRates(`${year}-${String(i + 1).padStart(2, '0')}`)));
      res.json(months.map((rows, i) => {
        const selected = rows.find(row => row.key === client);
        return {
          month: i + 1,
          rates: Object.fromEntries((selected?.items ?? []).map(item => [item.field, item.rate])),
        };
      }));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/date-entry-rates', requireAdmin, async (req, res) => {
    try {
      const { client, month, year, changes } = req.body ?? {};
      if (typeof client !== 'string' || !Object.prototype.hasOwnProperty.call(DATE_ENTRY_RATE_DEFAULTS, client) ||
          !Number.isInteger(month) || month < 1 || month > 12 ||
          !Number.isInteger(year) || year < 2000 || year > 2100 ||
          !changes || typeof changes !== 'object' || Array.isArray(changes)) {
        return res.status(400).json({ message: 'Invalid client, month, year or changes' });
      }
      const now = new Date();
      if (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
        return res.status(400).json({ message: 'Rates can only be changed for the current or a future month.' });
      }
      const entries = Object.entries(changes);
      const defaults = DATE_ENTRY_RATE_DEFAULTS[client as RateClient];
      if (!entries.length || entries.some(([item, rate]) =>
        !Object.prototype.hasOwnProperty.call(defaults, item) || typeof rate !== 'number' ||
        !Number.isFinite(rate) || rate < 0 || rate >= 10000000 ||
        Math.abs(rate * 1000 - Math.round(rate * 1000)) > 1e-7)) {
        return res.status(400).json({ message: 'Invalid item or rate' });
      }
      const current = (await getCurrentRates(`${year}-${String(month).padStart(2, '0')}`)).find(row => row.key === client);
      if (!current) throw new Error('Invalid client');
      const unifiedChanges = entries.map(([item, rate]) => {
        const catalogItem = current.items.find(entry => entry.field === item);
        if (!catalogItem) throw new Error('Invalid item');
        return { clientId: current.clientId, itemId: catalogItem.itemId, rate: Number(rate) };
      });
      await bulkUpdateRates(`${year}-${String(month).padStart(2, '0')}`, unifiedChanges);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/client-forms/:clientId/rates', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const clientId = Number(req.params.clientId);
      const year = Number(req.query.year);
      if (!Number.isInteger(clientId) || clientId <= 0 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ message: 'Invalid client or year' });
      }
      const client = `custom_${clientId}`;
      const months = await Promise.all(Array.from({ length: 12 }, (_, i) => getCurrentRates(`${year}-${String(i + 1).padStart(2, '0')}`)));
      res.json(months.map((rows, i) => ({
        month: i + 1,
        rates: Object.fromEntries(
          (rows.find(row => row.key === client)?.items ?? []).map(item => [item.field, item.rate]),
        ),
      })));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/client-forms/:clientId/rates', requireAdmin, async (req, res) => {
    try {
      const clientId = Number(req.params.clientId);
      const { month, year, changes } = req.body ?? {};
      if (!Number.isInteger(clientId) || clientId <= 0 ||
          !Number.isInteger(month) || month < 1 || month > 12 ||
          !Number.isInteger(year) || year < 2000 || year > 2100 ||
          !changes || typeof changes !== 'object' || Array.isArray(changes)) {
        return res.status(400).json({ message: 'Invalid client, month, year or changes' });
      }
      const now = new Date();
      if (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
        return res.status(400).json({ message: 'Rates can only be changed for the current or a future month.' });
      }
      const [fields]: any = await pool.query(
        'SELECT id FROM client_form_fields WHERE client_id = ? AND active = 1',
        [clientId],
      );
      const allowedItems = new Set((fields as any[]).map(field => `field_${field.id}`));
      const entries = Object.entries(changes);
      if (!entries.length || entries.some(([item, rate]) =>
        !allowedItems.has(item) || typeof rate !== 'number' ||
        !Number.isFinite(rate) || rate < 0 || rate >= 10000000 ||
        Math.abs(rate * 1000 - Math.round(rate * 1000)) > 1e-7)) {
        return res.status(400).json({ message: 'Invalid item or rate' });
      }
      const client = `custom_${clientId}`;
      const current = (await getCurrentRates(`${year}-${String(month).padStart(2, '0')}`)).find(row => row.key === client);
      if (!current) throw new Error('Invalid client');
      const unifiedChanges = entries.map(([item, rate]) => {
        const catalogItem = current.items.find(entry => entry.field === item);
        if (!catalogItem) throw new Error('Invalid item');
        return { clientId: current.clientId, itemId: catalogItem.itemId, rate: Number(rate) };
      });
      await bulkUpdateRates(`${year}-${String(month).padStart(2, '0')}`, unifiedChanges);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/pec-ventures-entries/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getPecVenturesYearlySummary(year));
  });
  app.get('/api/pec-ventures-entries/lunch-yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    res.json(await storage.getPecVenturesLunchYearlySummary(year));
  });
  app.get('/api/pec-ventures-entries', requirePermission('salesinvoice'), async (req, res) => {
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const year = Number(req.query.year) || new Date().getFullYear();
    const entries = await storage.getPecVenturesEntries(month, year);
    res.json(entries);
  });
  app.post('/api/pec-ventures-entries', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { month, year } = monthYearFromEntryDate(req.body?.entryDate);
      if (req.session.role !== "admin") {
        if (!Number.isFinite(month) || !Number.isFinite(year) || !isCurrentMonth(month, year)) {
          return res.status(403).json({ message: "Only admins can edit other months for PEC Ventures." });
        }
        const existing = await storage.getPecVenturesEntryByDate(String(req.body?.entryDate ?? ""));
        if (existing) {
          return res.status(403).json({ message: "This day is already saved. Only an admin can change saved entries." });
        }
      }
      const payload = (Number.isFinite(month) && Number.isFinite(year)) ? { ...req.body, month, year } : req.body;
      if (Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(year) && year >= 2000 && year <= 2100) {
        await ensurePecRates(month, year);
      }
      const entry = await storage.createPecVenturesEntry(payload); res.status(201).json(entry);
    }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/pec-ventures-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      if (req.session.role !== "admin") {
        return res.status(403).json({ message: "This entry is saved. Only an admin can change saved entries." });
      }
      const entry = await storage.updatePecVenturesEntry(Number(req.params.id), req.body); res.json(entry);
    }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/pec-ventures-entries/:id', requirePermission('salesinvoice'), async (req, res) => {
    if (req.session.role !== "admin") {
      return res.status(403).json({ message: "This entry is saved. Only an admin can change saved entries." });
    }
    await storage.deletePecVenturesEntry(Number(req.params.id)); res.status(204).send();
  });

  app.get('/api/pec-ventures-rates', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const year = Number(req.query.year);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ message: 'Invalid year' });
      if (req.query.month !== undefined) {
        const month = Number(req.query.month);
        if (!Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ message: 'Invalid month' });
        const rates = await getPecRates(month, year);
        res.json({ rate: rates.snapshot, default: rates.effective });
      } else {
        const monthly = await Promise.all(Array.from({ length: 12 }, async (_, i) => ({
          month: i + 1, ...(await getPecRates(i + 1, year)).effective,
        })));
        res.json({ monthly, default: null });
      }
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/pec-ventures-rates', requireAdmin, async (req, res) => {
    try {
      const month = Number(req.body.month);
      const year = Number(req.body.year);
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ message: 'Invalid month/year' });
      }
      const now = new Date();
      if (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
        return res.status(400).json({ message: 'Rates can only be changed for the current or a future month.' });
      }
      const changes: Partial<Record<PecRateKey, number>> = {};
      for (const k of PEC_RATE_KEYS) {
        if (req.body[k] === undefined) continue;
        const v = Number(req.body[k]);
        if (req.body[k] === null || req.body[k] === '' || !Number.isFinite(v) || v < 0 || v >= 10000000 || Math.abs(v * 1000 - Math.round(v * 1000)) > 1e-7) return res.status(400).json({ message: `Invalid rate value for ${k}` });
        changes[k] = v;
      }
      if (!Object.keys(changes).length) return res.status(400).json({ message: 'No rates provided' });
      if (!await setPecRates(month, year, changes)) return res.status(409).json({ message: 'This month already has saved rates; select an unsaved month.' });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/pec-ventures-rates/ensure', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const month = Number(req.body.month);
      const year = Number(req.body.year);
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ message: 'Invalid month/year' });
      }
      res.json(await ensurePecRates(month, year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  const isDuplicateErr = (err: any): boolean =>
    String(err?.message || '').includes('Duplicate') ||
    String(err?.cause?.message || '').includes('Duplicate') ||
    err?.errno === 1062 || err?.cause?.errno === 1062;

  app.get('/api/banana-rates', requireAuth, async (_req, res) => {
    try { res.json(await storage.getBananaRates()); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  const validateBananaRate = (body: any): { effectiveDate: string; rate: number } | { error: string } => {
    const effectiveDate = String(body.effectiveDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return { error: 'Invalid effective date (use YYYY-MM-DD)' };
    const rate = Number(body.rate);
    if (!Number.isFinite(rate) || rate < 0) return { error: 'Invalid rate' };
    return { effectiveDate, rate };
  };
  app.post('/api/banana-rates', requireAdmin, async (req, res) => {
    try {
      const v = validateBananaRate(req.body);
      if ('error' in v) return res.status(400).json({ message: v.error });
      res.json(await storage.createBananaRate(v));
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'A rate already exists for this date' });
      res.status(500).json({ message: err.message });
    }
  });
  app.put('/api/banana-rates/:id', requireAdmin, async (req, res) => {
    try {
      const v = validateBananaRate(req.body);
      if ('error' in v) return res.status(400).json({ message: v.error });
      const row = await storage.updateBananaRate(Number(req.params.id), v);
      if (!row) return res.status(404).json({ message: 'Rate not found' });
      res.json(row);
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'A rate already exists for this date' });
      res.status(500).json({ message: err.message });
    }
  });
  app.delete('/api/banana-rates/:id', requireAdmin, async (req, res) => {
    try { await storage.deleteBananaRate(Number(req.params.id)); res.json({ success: true }); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  const validateFixedAsset = (body: any, partial = false): any => {
    const out: any = {};
    const str = (v: any, max: number) => String(v ?? '').trim().slice(0, max);
    if (!partial || body.assetTag !== undefined) {
      out.assetTag = str(body.assetTag, 100);
      if (!out.assetTag) return { error: 'Asset Tag / ID is required' };
    }
    if (!partial || body.name !== undefined) {
      out.name = str(body.name, 255);
      if (!out.name) return { error: 'Asset name is required' };
    }
    if (!partial || body.purchaseDate !== undefined) {
      out.purchaseDate = str(body.purchaseDate, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(out.purchaseDate)) return { error: 'Invalid purchase date (use YYYY-MM-DD)' };
    }
    if (!partial || body.vendor !== undefined) out.vendor = str(body.vendor, 255);
    if (!partial || body.category !== undefined) out.category = str(body.category, 100);
    if (!partial || body.location !== undefined) out.location = str(body.location, 200);
    if (!partial || body.cost !== undefined) {
      const cost = Number(body.cost);
      if (!Number.isFinite(cost) || cost < 0) return { error: 'Invalid cost' };
      out.cost = String(cost);
    }
    if (!partial || body.depreciationPercent !== undefined) {
      const dep = Number(body.depreciationPercent ?? 0);
      if (!Number.isFinite(dep) || dep < 0 || dep > 100) return { error: 'Depreciation must be 0-100%' };
      out.depreciationPercent = String(dep);
    }
    if (!partial || body.status !== undefined) {
      out.status = str(body.status, 30) || 'Active';
      if (!['Active', 'Under Maintenance', 'Retired'].includes(out.status)) return { error: 'Invalid status' };
    }
    return out;
  };
  app.get('/api/fixed-assets', requirePermission('fixed_assets'), async (_req, res) => {
    try { res.json(await storage.getFixedAssets()); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/fixed-assets', requirePermission('fixed_assets'), async (req, res) => {
    try {
      const v = validateFixedAsset(req.body);
      if (v.error) return res.status(400).json({ message: v.error });
      res.json(await storage.createFixedAsset(v));
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'An asset with this Asset Tag / ID already exists' });
      res.status(500).json({ message: err.message });
    }
  });
  app.put('/api/fixed-assets/:id', requirePermission('fixed_assets'), async (req, res) => {
    try {
      const v = validateFixedAsset(req.body, true);
      if (v.error) return res.status(400).json({ message: v.error });
      const row = await storage.updateFixedAsset(Number(req.params.id), v);
      if (!row) return res.status(404).json({ message: 'Asset not found' });
      res.json(row);
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'An asset with this Asset Tag / ID already exists' });
      res.status(500).json({ message: err.message });
    }
  });
  app.delete('/api/fixed-assets/:id', requirePermission('fixed_assets'), async (req, res) => {
    try { await storage.deleteFixedAsset(Number(req.params.id)); res.json({ success: true }); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/fixed-asset-options', requirePermission('fixed_assets'), async (_req, res) => {
    try { res.json(await storage.getFixedAssetOptions()); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/fixed-asset-options', requirePermission('fixed_assets'), async (req, res) => {
    try {
      const optionType = String(req.body.optionType || '').trim();
      const name = String(req.body.name || '').trim().slice(0, 200);
      if (!['category', 'location'].includes(optionType)) return res.status(400).json({ message: 'Invalid option type' });
      if (!name) return res.status(400).json({ message: 'Name is required' });
      res.json(await storage.createFixedAssetOption(optionType, name));
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'This name already exists' });
      res.status(500).json({ message: err.message });
    }
  });
  app.put('/api/fixed-asset-options/:id', requirePermission('fixed_assets'), async (req, res) => {
    try {
      const name = String(req.body.name || '').trim().slice(0, 200);
      if (!name) return res.status(400).json({ message: 'Name is required' });
      const row = await storage.renameFixedAssetOption(Number(req.params.id), name);
      if (!row) return res.status(404).json({ message: 'Option not found' });
      res.json(row);
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'This name already exists' });
      res.status(500).json({ message: err.message });
    }
  });
  app.delete('/api/fixed-asset-options/:id', requirePermission('fixed_assets'), async (req, res) => {
    try { await storage.deleteFixedAssetOption(Number(req.params.id)); res.json({ success: true }); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/menu-category-items', requirePermission('menu'), async (_req, res) => {
    try { res.json(await storage.getMenuCategoryItems()); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/menu-category-items', requirePermission('menu'), async (req, res) => {
    try {
      const categoryName = String(req.body.categoryName || '').trim().slice(0, 100);
      const itemName = String(req.body.itemName || '').trim().slice(0, 200);
      if (!categoryName || !itemName) return res.status(400).json({ message: 'Category and item name are required' });
      res.json(await storage.createMenuCategoryItem({ categoryName, itemName }));
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'Item already exists in this category' });
      res.status(500).json({ message: err.message });
    }
  });
  app.put('/api/menu-category-items/:id', requirePermission('menu'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Invalid item id' });
      const itemName = String(req.body.itemName || '').trim().slice(0, 200);
      if (!itemName) return res.status(400).json({ message: 'Item name is required' });
      const row = await storage.updateMenuCategoryItem(id, { itemName });
      if (!row) return res.status(404).json({ message: 'Item not found' });
      res.json(row);
    } catch (err: any) {
      if (isDuplicateErr(err)) return res.status(409).json({ message: 'Item already exists in this category' });
      res.status(500).json({ message: err.message });
    }
  });
  app.delete('/api/menu-category-items/:id', requirePermission('menu'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Invalid item id' });
      await storage.deleteMenuCategoryItem(id);
      res.json({ success: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/shift-duties', requirePermission('labour_shift_duty'), async (req, res) => {
    try {
      const month = Number(req.query.month) || new Date().getMonth() + 1;
      const year = Number(req.query.year) || new Date().getFullYear();
      res.json(await storage.getShiftDuties(month, year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/shift-duties', requirePermission('labour_shift_duty'), async (req, res) => {
    try { res.json(await storage.upsertShiftDuty(req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/shift-duties/employee/:employeeId', requirePermission('labour_shift_duty'), async (req, res) => {
    try {
      const month = Number(req.query.month) || new Date().getMonth() + 1;
      const year = Number(req.query.year) || new Date().getFullYear();
      const row = await storage.getEmployeeShiftDuty(Number(req.params.employeeId), month, year);
      res.json(row || null);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  registerFlashMessageRoutes(app, requireAuth, requireAdmin, storage);

  const BOM_ALIASES: Record<string, string[]> = {
    "Hindustan Unilever Limited": ["Hindustan Unilever Limited", "HUL - KPF", "HUL - TEC"],
    "HUL - KPF":  ["HUL - KPF",  "Hindustan Unilever Limited"],
    "HUL - TEC":  ["HUL - TEC",  "Hindustan Unilever Limited"],
    "United Breweries Limited": ["United Breweries Limited", "UBL"],
    "UBL": ["UBL", "United Breweries Limited"],
  };

  app.get('/api/contractors', requirePermission('salesinvoice'), async (_req, res) => {
    try { res.json(await storage.getContractors()); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/contractors', requirePermission('salesinvoice'), async (req, res) => {
    try { res.status(201).json(await storage.createContractor(req.body)); }
    catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.put('/api/contractors/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Invalid contractor id' });
      res.json(await storage.updateContractor(id, req.body));
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.delete('/api/contractors/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Invalid contractor id' });
      await storage.deleteContractor(id);
      res.status(204).send();
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/contractor-meals', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const month = Number(req.query.month) || new Date().getMonth() + 1;
      const year = Number(req.query.year) || new Date().getFullYear();
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1900) {
        return res.status(400).json({ message: 'Valid month and year are required' });
      }
      res.json(await storage.getContractorMealEntries(month, year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/contractor-meals/bulk', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { entryDate, month, year, rows } = req.body;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entryDate || '')) ||
          !Number.isInteger(Number(month)) || Number(month) < 1 || Number(month) > 12 ||
          !Number.isInteger(Number(year)) || Number(year) < 1900 || !Array.isArray(rows)) {
        return res.status(400).json({ message: 'Valid entryDate, month, year, and rows are required' });
      }
      await storage.saveContractorMealEntries({ entryDate, month: Number(month), year: Number(year), rows });
      res.json({ success: true });
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.post('/api/contractor-meals/rates', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { contractorId, month, year, rates } = req.body;
      if (!Number.isInteger(Number(contractorId)) || Number(contractorId) <= 0 ||
          !Number.isInteger(Number(month)) || Number(month) < 1 || Number(month) > 12 ||
          !Number.isInteger(Number(year)) || Number(year) < 1900 || !rates || typeof rates !== 'object') {
        return res.status(400).json({ message: 'Valid contractor, month, year, and rates are required' });
      }
      await storage.setContractorMealRates(Number(contractorId), Number(month), Number(year), rates);
      res.json({ success: true });
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.get('/api/contractor-contract-bills', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const month = Number(req.query.month) || new Date().getMonth() + 1;
      const year = Number(req.query.year) || new Date().getFullYear();
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1900) {
        return res.status(400).json({ message: 'Valid month and year are required' });
      }
      res.json(await storage.getContractorContractBills(month, year));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/date-entry/contractor-bills/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const year = Number(req.query.year);
      const clientName = String(req.query.clientName || '').trim();
      if (!Number.isInteger(year) || year < 1900 || !clientName) {
        return res.status(400).json({ message: 'Valid year and clientName are required' });
      }
      res.json(await storage.getContractorContractBillYearlySummary(year, clientName));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/date-entry/contractor-invoices/yearly-summary', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const year = Number(req.query.year);
      const clientName = String(req.query.clientName || '').trim();
      if (!Number.isInteger(year) || year < 1900 || !clientName) {
        return res.status(400).json({ message: 'Valid year and clientName are required' });
      }
      res.json(await storage.getContractorInvoiceYearlySummary(year, clientName));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/contractor-contract-bills/bulk', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const { month, year, rows } = req.body;
      if (!Number.isInteger(Number(month)) || Number(month) < 1 || Number(month) > 12 ||
          !Number.isInteger(Number(year)) || Number(year) < 1900 || !Array.isArray(rows)) {
        return res.status(400).json({ message: 'Valid month, year, and rows are required' });
      }
      await storage.saveContractorContractBills({ month: Number(month), year: Number(year), rows });
      res.json({ success: true });
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.get('/api/contractor-payments', requirePermission('salesinvoice'), async (_req, res) => {
    try { res.json(await storage.getContractorPayments()); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/contractor-payments', requirePermission('salesinvoice'), async (req, res) => {
    try {
      await storage.createContractorPayment(req.body);
      res.status(201).json({ success: true });
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.delete('/api/contractor-payments/:id', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Invalid payment id' });
      await storage.deleteContractorPayment(id);
      res.status(204).send();
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/contractor-billing-summary', requirePermission('salesinvoice'), async (_req, res) => {
    try { res.json(await storage.getContractorBillingSummary()); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/contractor-dashboard', requirePermission('salesinvoice'), async (req, res) => {
    try {
      const year = Number(req.query.year) || new Date().getFullYear();
      const contractorId = Number(req.query.contractorId) || 0;
      const month = Number(req.query.month) || 0;
      if (!Number.isInteger(year) || year < 1900 ||
          !Number.isInteger(contractorId) || contractorId < 0 ||
          !Number.isInteger(month) || month < 0 || month > 12) {
        return res.status(400).json({ message: 'Invalid dashboard filters' });
      }
      res.json(await storage.getContractorDashboard(year, contractorId, month, String(req.query.client || '')));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/bom-items', requirePermission('bom'), async (req, res) => {
    try {
      const clientName = String(req.query.clientName || '');
      const mealType = String(req.query.mealType || '');
      if (!clientName || !mealType) return res.status(400).json({ message: 'clientName and mealType are required' });
      const clientNames = BOM_ALIASES[clientName] ?? [clientName];
      res.json(await storage.getBomItems(clientNames, mealType));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/bom-items/copy', requirePermission('bom'), async (req, res) => {
    try {
      const { fromClient, fromMealType, toClient, toMealType } = req.body;
      if (!fromClient || !fromMealType || !toClient || !toMealType)
        return res.status(400).json({ message: 'fromClient, fromMealType, toClient and toMealType are required' });
      const count = await storage.copyBomItems(fromClient, fromMealType, toClient, toMealType);
      res.json({ count });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/bom-items', requirePermission('bom'), async (req, res) => {
    try { res.status(201).json(await storage.createBomItem(req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/bom-items/:id', requirePermission('bom'), async (req, res) => {
    try { res.json(await storage.updateBomItem(Number(req.params.id), req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/bom-items/:id', requirePermission('bom'), async (req, res) => {
    try { await storage.deleteBomItem(Number(req.params.id)); res.status(204).send(); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/weekly-menu', requirePermission('weekly_bom'), async (req, res) => {
    try {
      await storage.ensureWeeklyMenuTable();
      const clientName = String(req.query.clientName || '');
      if (!clientName) return res.status(400).json({ message: 'clientName required' });
      res.json(await storage.getWeeklyMenu(clientName));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/weekly-menu', requirePermission('weekly_bom'), async (req, res) => {
    try {
      await storage.ensureWeeklyMenuTable();
      res.status(201).json(await storage.saveWeeklyMenuItem(req.body));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.put('/api/weekly-menu/:id', requirePermission('weekly_bom'), async (req, res) => {
    try { res.json(await storage.updateWeeklyMenuItem(Number(req.params.id), req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
 app.put('/api/weekly-menu/:id', requirePermission('weekly_bom'), async (req, res) => {
    try { res.json(await storage.updateWeeklyMenuItem(Number(req.params.id), req.body)); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.delete('/api/weekly-menu/:id', requirePermission('weekly_bom'), async (req, res) => {
    try { await storage.deleteWeeklyMenuItem(Number(req.params.id)); res.status(204).send(); }
    catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.get('/api/weekly-menu-rates', requirePermission('weekly_bom'), async (req, res) => {
    try {
      const clientName = String(req.query.clientName || '');
      if (!clientName) return res.status(400).json({ message: 'clientName required' });
      res.json(await storage.getWeeklyMenuRates(clientName));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });
  app.post('/api/weekly-menu-rates', requirePermission('weekly_bom'), async (req, res) => {
    try {
      const { clientName, ingredientName, unit, rate } = req.body;
      await storage.upsertWeeklyMenuRate(clientName, ingredientName, unit, parseFloat(rate) || 0);
      res.status(200).json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get('/api/monthly-pnl', requirePermission('monthly_pnl'), async (req, res) => {
    try {
      const month = parseInt(req.query.month as string);
      const year = parseInt(req.query.year as string);
      if (!month || !year || month < 1 || month > 12) {
        return res.status(400).json({ message: 'Invalid month or year' });
      }
      const clientsRaw = req.query.clients as string | undefined;
      const clients = clientsRaw ? clientsRaw.split(',').map(c => c.trim()).filter(Boolean) : [];
      const data = await storage.getMonthlyPnl(month, year, clients.length ? clients : undefined);
      res.json(data);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  return httpServer;
}

// Helper to seed some initial data
async function seedDatabase() {
  try {
    const { dbReady } = await import("./db");
    await dbReady;
    await storage.seedAdminUser();
    const migratedUsers = await storage.migrateLegacyPermissions();
    if (migratedUsers > 0) console.info(`[permissions] migrated tab permissions for ${migratedUsers} user(s)`);

    const vegetableNames = [
      "Potato", "Onion", "Tomato", "Green Chilli", "Ginger", "Garlic", 
      "Cabbage", "Cauliflower", "Spinach", "Carrot", "Beans", "Lady Finger",
      "Brinjal", "Capsicum", "Bottle Gourd", "Bitter Gourd"
    ];
    await storage.seedVegetableItems(vegetableNames);

    const defaultClients = [
      "Unichem Laboratories Ltd",
      "Hindustan Unilever Limited",
      "United Breweries Limited",
    ];
    await storage.seedClientNames(defaultClients);
  } catch (err: any) {
    console.error("seedDatabase failed (DB may be temporarily unavailable):", err.message);
  }
}

// Run seeder
setTimeout(seedDatabase, 1000);
