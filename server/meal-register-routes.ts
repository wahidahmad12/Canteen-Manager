import type { Express, RequestHandler } from "express";
import type { Pool, PoolConnection } from "mysql2/promise";
import { z } from "zod";
import {
  addLunch20,
  addLunchDue,
  canteenTime,
  createCalculatedEntry,
  evaluateEntry,
  MEAL_TYPES,
  normalizeDinerCode,
  PERMANENT_SNACK_PRICE,
  SNACK_TYPES,
  settleEntry,
  TP_MEAL_CATALOG,
  type MealEntry,
  type MealType,
  type TpMealCode,
} from "../shared/meal-register";
import {
  isTpLunchRateCode,
  resolveTpLunchRates,
  TP_LUNCH_RATE_CODES,
  type TpLunchRatePeriod,
} from "../shared/third-party-lunch-rates";

const legacyUidSchema = z.union([
  z.number().int().safe().nonnegative(),
  z.string().regex(/^\d{1,19}$/).refine((value) =>
    value.length < 19 || value <= "9223372036854775807"),
]).optional();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Invalid date");
const codeSchema = z.string().trim().transform(normalizeDinerCode).pipe(z.string().regex(/^[A-Z0-9_-]{1,30}$/));
const oldCodeSchema = z.union([z.literal(""), codeSchema]);
const mealTypeSchema = z.enum(MEAL_TYPES);
const cashSchema = z.number().finite().min(0).max(100000);
const paymentMethodSchema = z.enum(["cash", "online"]).nullable().optional();
const dinerFields = {
  dinerCode: codeSchema,
  oldEmployeeId: oldCodeSchema.default(""),
  name: z.string().max(255).default(""),
  companyName: z.string().max(255).default(""),
  department: z.string().max(255).default(""),
  shift: z.string().max(255).default(""),
  foodPreference: z.string().max(255).default(""),
  designation: z.string().max(255).default(""),
  mobile: z.string().max(20).default(""),
  dinerType: z.string().max(30).default("regular"),
  notes: z.string().max(500).default(""),
  isActive: z.boolean().default(true),
};
const dinerSchema = z.object(dinerFields);
const dinerPatchSchema = z.object({
  dinerCode: codeSchema.optional(),
  oldEmployeeId: oldCodeSchema.optional(),
  name: z.string().max(255).optional(),
  companyName: z.string().max(255).optional(),
  department: z.string().max(255).optional(),
  shift: z.string().max(255).optional(),
  foodPreference: z.string().max(255).optional(),
  designation: z.string().max(255).optional(),
  mobile: z.string().max(20).optional(),
  dinerType: z.string().max(30).optional(),
  notes: z.string().max(500).optional(),
  isActive: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0);
const entrySchema = z.object({
  date: dateSchema,
  dinerCode: codeSchema,
  mealType: mealTypeSchema,
  cash: cashSchema,
  paymentMethod: paymentMethodSchema,
});
const actionSchema = z.object({ action: z.enum(["settle", "add_lunch_20", "add_lunch_due"]), paymentMethod: paymentMethodSchema });
const tpEntrySchema = z.object({
  date: dateSchema,
  mealCode: z.enum(Object.keys(TP_MEAL_CATALOG) as [TpMealCode, ...TpMealCode[]]),
  qty: z.number().int().min(1).max(1000),
  paymentMethod: paymentMethodSchema,
});

type LegacyEntry = {
  uid?: string | number;
  empId: string;
  empName?: string;
  mealType: MealType;
  morningCash: number;
  lunchCash: number;
  dueSettled?: boolean;
  returnSettled?: boolean;
};
type LegacyTpEntry = { uid?: string | number; code: TpMealCode; qty: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function legacyEntrySchema(value: unknown): LegacyEntry | null {
  if (!isRecord(value)) return null;
  const parsed = z.object({
    uid: legacyUidSchema,
    empId: codeSchema,
    empName: z.string().max(255).optional().default(""),
    mealType: mealTypeSchema,
    morningCash: cashSchema,
    lunchCash: cashSchema,
    dueSettled: z.boolean().optional().default(false),
    returnSettled: z.boolean().optional().default(false),
  }).safeParse(value);
  return parsed.success ? parsed.data as LegacyEntry : null;
}

function legacyTpEntrySchema(value: unknown): LegacyTpEntry | null {
  if (!isRecord(value)) return null;
  const parsed = z.object({
    uid: legacyUidSchema,
    code: z.enum(Object.keys(TP_MEAL_CATALOG) as [TpMealCode, ...TpMealCode[]]),
    qty: z.number().int().min(1).max(1000),
  }).safeParse(value);
  return parsed.success ? parsed.data : null;
}

function mysqlDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
}

function asMealEntry(row: any): MealEntry {
  return {
    dinerCode: row.dinerCode,
    dinerName: row.dinerName,
    mealType: row.mealType as MealType,
    morningCash: Number(row.morningCash),
    lunchCash: Number(row.lunchCash),
    originalDue: Number(row.originalDue),
    originalReturn: Number(row.originalReturn),
    dueSettled: Number(row.dueSettled) === 1,
    returnSettled: Number(row.returnSettled) === 1,
  };
}

function serializeMealEntry(row: any) {
  return {
    ...row,
    morningCash: Number(row.morningCash),
    lunchCash: Number(row.lunchCash),
    originalDue: Number(row.originalDue),
    originalReturn: Number(row.originalReturn),
    dueSettled: Number(row.dueSettled) === 1,
    returnSettled: Number(row.returnSettled) === 1,
    paymentMethod: row.paymentMethod ?? null,
    initialPaymentAmount: row.initialPaymentAmount == null ? null : Number(row.initialPaymentAmount),
  };
}

function serializeTransaction(row: any) {
  return {
    id: row.id,
    action: row.action,
    kind: row.kind,
    amount: Number(row.amount),
    paymentMethod: row.paymentMethod ?? null,
    createdAt: row.createdAt,
  };
}

async function entryTransactions(connection: Pick<Pool, "query"> | PoolConnection, clientName: string, id: number) {
  const [rows]: any = await connection.query(
    `SELECT id, action, kind, amount, payment_method AS paymentMethod, created_at AS createdAt
     FROM meal_register_payment_transactions WHERE client_name = ? AND entry_id = ? ORDER BY id`,
    [clientName, id],
  );
  return rows.map(serializeTransaction);
}

function withPayments(entry: ReturnType<typeof serializeMealEntry>, transactions: ReturnType<typeof serializeTransaction>[]) {
  const knownCents = transactions.reduce((sum, transaction) => sum + Math.round(transaction.amount * 100), 0);
  const initialCents = entry.initialPaymentAmount == null
    ? Math.round((entry.morningCash + entry.lunchCash - (entry.returnSettled ? entry.originalReturn : 0)) * 100) - knownCents
    : Math.round(entry.initialPaymentAmount * 100);
  return {
    ...entry,
    transactions,
    payments: [
      ...(initialCents === 0 ? [] : [{ paymentMethod: entry.initialPaymentAmount == null ? null : entry.paymentMethod, amount: initialCents / 100 }]),
      ...transactions.map(({ paymentMethod, amount }) => ({ paymentMethod, amount })),
    ],
  };
}

export function registerMealRegisterRoutes(
  app: Express,
  pool: Pool,
  requirePermission: (permission: string) => RequestHandler,
  requireAdmin: RequestHandler,
  requireAuth: RequestHandler,
) {
  const permission = requirePermission("meal_register");
  const tpLunchRateSchema = z.object({
    effectiveFrom: dateSchema,
    rates: z.object({
      TP_VEG: z.number().finite().min(0).max(100000),
      TP_EGG: z.number().finite().min(0).max(100000),
      TP_FISH: z.number().finite().min(0).max(100000),
      TP_CHICKEN: z.number().finite().min(0).max(100000),
      TP_OUTSIDE: z.number().finite().min(0).max(100000),
    }),
  });
  const getTpLunchRateSchedule = async (): Promise<TpLunchRatePeriod[]> => {
    const [rows]: any = await pool.query(
      `SELECT effective_from AS effectiveFrom, veg_rate AS veg, egg_rate AS egg,
        fish_rate AS fish, chicken_rate AS chicken, outside_rate AS outside
       FROM meal_register_tp_rate_history ORDER BY effective_from`,
    );
    return rows.map((row: any) => ({
      effectiveFrom: mysqlDate(row.effectiveFrom),
      rates: {
        TP_VEG: Number(row.veg),
        TP_EGG: Number(row.egg),
        TP_FISH: Number(row.fish),
        TP_CHICKEN: Number(row.chicken),
        TP_OUTSIDE: Number(row.outside),
      },
    }));
  };

  app.get("/api/meal-register/tp-rates", requireAuth, async (_req, res) => {
    try {
      res.json(await getTpLunchRateSchedule());
    } catch (error) {
      console.error("GET /api/meal-register/tp-rates failed", error);
      res.status(500).json({ message: "Could not load third-party lunch rates" });
    }
  });

  app.put("/api/meal-register/tp-rates", requireAdmin, async (req, res) => {
    const parsed = tpLunchRateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid third-party lunch rates" });
    const { effectiveFrom, rates } = parsed.data;
    if (effectiveFrom < canteenTime(new Date()).date) {
      return res.status(400).json({ message: "Rates cannot be changed for a past date" });
    }
    try {
      await pool.query(
        `INSERT INTO meal_register_tp_rate_history
          (effective_from, veg_rate, egg_rate, fish_rate, chicken_rate, outside_rate)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE veg_rate = VALUES(veg_rate), egg_rate = VALUES(egg_rate),
          fish_rate = VALUES(fish_rate), chicken_rate = VALUES(chicken_rate), outside_rate = VALUES(outside_rate)`,
        [effectiveFrom, ...TP_LUNCH_RATE_CODES.map((code) => rates[code])],
      );
      res.json({ ok: true });
    } catch (error) {
      console.error("PUT /api/meal-register/tp-rates failed", error);
      res.status(500).json({ message: "Could not save third-party lunch rates" });
    }
  });
  const clientScope: RequestHandler = async (req, res, next) => {
    const requestedClient = req.session.role === "admin"
      ? req.query.clientName ?? req.body?.clientName
      : req.session.clientName;
    const clientName = typeof requestedClient === "string" ? requestedClient.trim() : "";
    if (!clientName) {
      return res.status(req.session.role === "admin" ? 400 : 403).json({
        message: req.session.role === "admin"
          ? "Select a client"
          : "Your account has no assigned client. Ask an administrator to assign one.",
      });
    }
    try {
      const [clients]: any = await pool.query(
        "SELECT id FROM client_names WHERE name = ? LIMIT 1",
        [clientName],
      );
      if (!clients.length) return res.status(400).json({ message: "Invalid client" });
      res.locals.mealRegisterClientName = clientName;
      next();
    } catch (error) {
      console.error("Canteen register client scope validation failed", error);
      res.status(500).json({ message: "Could not validate selected client" });
    }
  };

  app.get("/api/meal-diners", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const query = z.object({
      search: z.string().max(255).optional(),
      active: z.enum(["true", "false", "all"]).optional(),
    }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: "Invalid search or active filter" });
    try {
      const where = ["client_name = ?"];
      const params: unknown[] = [clientName];
      if (query.data.active !== "all") {
        where.push("is_active = ?");
        params.push(query.data.active === "false" ? 0 : 1);
      }
      if (query.data.search?.trim()) {
        where.push("(diner_code LIKE ? OR old_employee_id LIKE ? OR name LIKE ? OR company_name LIKE ? OR department LIKE ?)");
        const search = `%${query.data.search.trim()}%`;
        params.push(search, search, search, search, search);
      }
      const [rows]: any = await pool.query(
        `SELECT id, diner_code AS dinerCode, old_employee_id AS oldEmployeeId, name, company_name AS companyName, department,
          shift_name AS shift, food_preference AS foodPreference,
          designation, mobile, diner_type AS dinerType, notes, is_active AS isActive
         FROM meal_diners WHERE ${where.join(" AND ")} ORDER BY name, diner_code`,
        params,
      );
      res.json(rows);
    } catch (error) {
      console.error("GET /api/meal-diners failed", error);
      res.status(500).json({ message: "Could not load canteen diners" });
    }
  });

  app.post("/api/meal-diners", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const parsed = dinerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid diner details" });
    const diner = parsed.data;
    try {
      const [result]: any = await pool.query(
        `INSERT INTO meal_diners
          (client_name, diner_code, old_employee_id, name, company_name, department, shift_name, food_preference, designation, mobile, diner_type, notes, is_active, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [clientName, diner.dinerCode, diner.oldEmployeeId, diner.name.trim(), diner.companyName.trim(), diner.department.trim(), diner.shift.trim(), diner.foodPreference.trim(),
          diner.designation.trim(), diner.mobile.trim(), diner.dinerType.trim(), diner.notes.trim(),
          diner.isActive ? 1 : 0, req.session.userId ?? null],
      );
      res.status(201).json({ id: result.insertId });
    } catch (error: any) {
      if (error?.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Diner code already exists" });
      console.error("POST /api/meal-diners failed", error);
      res.status(500).json({ message: "Could not save diner" });
    }
  });

  app.patch("/api/meal-diners/:id", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid diner ID" });
    const parsed = dinerPatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid diner details" });
    const columns: Record<string, string> = {
      dinerCode: "diner_code", oldEmployeeId: "old_employee_id", name: "name", companyName: "company_name", department: "department",
      shift: "shift_name", foodPreference: "food_preference",
      designation: "designation", mobile: "mobile", dinerType: "diner_type", notes: "notes", isActive: "is_active",
    };
    const updates = Object.entries(parsed.data).map(([key, value]) => `${columns[key]} = ?`);
    const values = Object.entries(parsed.data).map(([key, value]) =>
      key === "isActive" ? (value ? 1 : 0) : typeof value === "string" ? value.trim() : value);
    try {
      const [result]: any = await pool.query(
        `UPDATE meal_diners SET ${updates.join(", ")} WHERE id = ? AND client_name = ?`,
        [...values, id, clientName],
      );
      if (!result.affectedRows) return res.status(404).json({ message: "Diner not found" });
      res.json({ ok: true });
    } catch (error: any) {
      if (error?.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Diner code already exists" });
      console.error("PATCH /api/meal-diners failed", error);
      res.status(500).json({ message: "Could not update diner" });
    }
  });

  app.delete("/api/meal-diners/:id", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid diner ID" });
    try {
      const [diners]: any = await pool.query(
        "SELECT diner_code AS dinerCode FROM meal_diners WHERE id = ? AND client_name = ?",
        [id, clientName],
      );
      if (!diners.length) return res.status(404).json({ message: "Diner not found" });
      const [entries]: any = await pool.query(
        "SELECT id FROM meal_register_entries WHERE client_name = ? AND diner_code = ? LIMIT 1",
        [clientName, diners[0].dinerCode],
      );
      if (entries.length) {
        await pool.query("UPDATE meal_diners SET is_active = 0 WHERE id = ? AND client_name = ?", [id, clientName]);
      } else {
        await pool.query("DELETE FROM meal_diners WHERE id = ? AND client_name = ?", [id, clientName]);
      }
      res.json({ ok: true, deactivated: entries.length > 0 });
    } catch (error) {
      console.error("DELETE /api/meal-diners failed", error);
      res.status(500).json({ message: "Could not delete diner" });
    }
  });

  app.post("/api/meal-diners/bulk", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const input = z.object({ lines: z.string().max(1_000_000) }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Invalid bulk diner list" });
    const counts = { created: 0, updated: 0, skipped: 0 };
    let connection: PoolConnection | undefined;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      for (const line of input.data.lines.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const [rawCode, name = "", companyName = "", department = "", mobile = ""] = line.split(",");
        const code = codeSchema.safeParse(rawCode);
        const fields = [name, companyName, department, mobile];
        if (!code.success || fields.some((value, index) => value.length > [255, 255, 255, 20][index])) {
          counts.skipped++;
          continue;
        }
        const [existing]: any = await connection.query(
          "SELECT id FROM meal_diners WHERE client_name = ? AND diner_code = ? LIMIT 1",
          [clientName, code.data],
        );
        if (existing.length) {
          await connection.query(
            `UPDATE meal_diners SET name = ?, company_name = ?, department = ?, mobile = ?
             WHERE id = ? AND client_name = ?`,
            [name.trim(), companyName.trim(), department.trim(), mobile.trim(), existing[0].id, clientName],
          );
          counts.updated++;
        } else {
          await connection.query(
            `INSERT INTO meal_diners (client_name, diner_code, name, company_name, department, mobile, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [clientName, code.data, name.trim(), companyName.trim(), department.trim(), mobile.trim(), req.session.userId ?? null],
          );
          counts.created++;
        }
      }
      await connection.commit();
      res.json(counts);
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("POST /api/meal-diners/bulk failed", error);
      res.status(500).json({ message: "Could not import diners" });
    } finally {
      connection?.release();
    }
  });

  app.post("/api/meal-diners/excel", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const parsed = z.object({ rows: z.array(dinerSchema).min(1).max(5000) }).safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({ message: `Invalid employee spreadsheet data (${issue.path.join(".")}): ${issue.message}` });
    }
    const codes = parsed.data.rows.map((row) => row.dinerCode);
    if (new Set(codes).size !== codes.length) return res.status(400).json({ message: "Duplicate employee IDs in spreadsheet" });
    let connection: PoolConnection | undefined;
    try {
      connection = await pool.getConnection();
      const [clients]: any = await connection.query("SELECT name FROM client_names");
      const clientNames = new Set<string>(clients.map((client: { name: string }) => client.name));
      const invalid = parsed.data.rows.find((row) => row.companyName.trim() && !clientNames.has(row.companyName.trim()));
      if (invalid) return res.status(400).json({ message: `Company not found in client names: ${invalid.companyName}` });
      await connection.beginTransaction();
      for (const row of parsed.data.rows) {
        await connection.query(
          `INSERT INTO meal_diners
            (client_name, diner_code, old_employee_id, name, company_name, department, shift_name, mobile, food_preference, is_active, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE old_employee_id = VALUES(old_employee_id), name = VALUES(name),
             company_name = VALUES(company_name), department = VALUES(department), shift_name = VALUES(shift_name),
             mobile = VALUES(mobile), food_preference = VALUES(food_preference), is_active = VALUES(is_active)`,
          [clientName, row.dinerCode, row.oldEmployeeId, row.name.trim(), row.companyName.trim(),
            row.department.trim(), row.shift.trim(), row.mobile.trim(), row.foodPreference.trim(), row.isActive ? 1 : 0,
            req.session.userId ?? null],
        );
      }
      await connection.commit();
      res.json({ imported: parsed.data.rows.length });
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("POST /api/meal-diners/excel failed", error);
      res.status(500).json({ message: "Could not import employee spreadsheet" });
    } finally {
      connection?.release();
    }
  });

  app.get("/api/meal-register", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const parsedDate = dateSchema.safeParse(req.query.date);
    if (!parsedDate.success) return res.status(400).json({ message: "A valid date is required" });
    let connection: PoolConnection | undefined;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [entries]: any = await connection.query(
        `SELECT e.id, DATE_FORMAT(e.entry_date, '%Y-%m-%d') AS date, e.diner_code AS dinerCode,
          d.old_employee_id AS oldEmployeeId, e.diner_name AS dinerName, e.meal_type AS mealType, e.morning_cash AS morningCash,
          e.lunch_cash AS lunchCash, e.original_due AS originalDue, e.original_return AS originalReturn,
          e.due_settled AS dueSettled, e.return_settled AS returnSettled,
          e.payment_method AS paymentMethod, e.initial_payment_amount AS initialPaymentAmount
         FROM meal_register_entries e
         LEFT JOIN meal_diners d ON d.client_name = e.client_name AND d.diner_code = e.diner_code
         WHERE e.client_name = ? AND e.entry_date = ? ORDER BY e.id DESC`,
        [clientName, parsedDate.data],
      );
      const [tpEntries]: any = await connection.query(
        `SELECT id, DATE_FORMAT(entry_date, '%Y-%m-%d') AS date, meal_code AS mealCode,
          qty, unit_price AS unitPrice, total_amount AS totalAmount, payment_method AS paymentMethod
         FROM meal_register_tp_entries WHERE client_name = ? AND entry_date = ? ORDER BY id DESC`,
        [clientName, parsedDate.data],
      );
      const [transactionRows]: any = await connection.query(
        `SELECT t.id, t.entry_id AS entryId, t.action, t.kind, t.amount,
          t.payment_method AS paymentMethod, t.created_at AS createdAt
         FROM meal_register_payment_transactions t
         JOIN meal_register_entries e ON e.id = t.entry_id AND e.client_name = t.client_name
         WHERE e.client_name = ? AND e.entry_date = ? ORDER BY t.id`,
        [clientName, parsedDate.data],
      );
      const byEntry = new Map<number, ReturnType<typeof serializeTransaction>[]>();
      for (const row of transactionRows) {
        const transactions = byEntry.get(row.entryId) ?? [];
        transactions.push(serializeTransaction(row));
        byEntry.set(row.entryId, transactions);
      }
      const resultEntries = entries.map((row: any) => withPayments(serializeMealEntry(row), byEntry.get(row.id) ?? []));
      const resultTpEntries = tpEntries.map((entry: any) => ({
          ...entry,
          qty: Number(entry.qty),
          unitPrice: Number(entry.unitPrice),
          totalAmount: Number(entry.totalAmount),
          paymentMethod: entry.paymentMethod ?? null,
        }));
      const cents = { cash: 0, online: 0, unknown: 0 };
      const add = (method: string | null, amount: number) => {
        const key = method === "cash" || method === "online" ? method : "unknown";
        cents[key] += Math.round(amount * 100);
      };
      for (const entry of resultEntries) {
        for (const payment of entry.payments) add(payment.paymentMethod, payment.amount);
      }
      for (const entry of resultTpEntries) add(entry.paymentMethod, entry.totalAmount);
      await connection.commit();
      res.json({
        entries: resultEntries,
        tpEntries: resultTpEntries,
        paymentTotals: { cash: cents.cash / 100, online: cents.online / 100, unknown: cents.unknown / 100 },
      });
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("GET /api/meal-register failed", error);
      res.status(500).json({ message: "Could not load meal register" });
    } finally {
      connection?.release();
    }
  });

  app.get("/api/meal-register/anonymous-breakfast", permission, clientScope, async (req, res) => {
    const date = dateSchema.safeParse(req.query.date);
    if (!date.success) return res.status(400).json({ message: "A valid date is required" });
    try {
      const [rows]: any = await pool.query(
        `SELECT id, DATE_FORMAT(entry_date, '%Y-%m-%d') AS date, amount, payment_method AS paymentMethod
         FROM meal_register_anonymous_breakfast WHERE client_name = ? AND entry_date = ? ORDER BY id DESC`,
        [res.locals.mealRegisterClientName, date.data],
      );
      res.json(rows.map((row: any) => ({ ...row, amount: Number(row.amount) })));
    } catch (error) {
      console.error("GET /api/meal-register/anonymous-breakfast failed", error);
      res.status(500).json({ message: "Could not load no-ID breakfast entries" });
    }
  });

  app.post("/api/meal-register/anonymous-breakfast", permission, clientScope, async (req, res) => {
    const parsed = z.object({
      date: dateSchema,
      amount: cashSchema.min(0.01),
      paymentMethod: z.enum(["cash", "online"]),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid no-ID breakfast amount" });
    try {
      const clientName = res.locals.mealRegisterClientName as string;
      const [result]: any = await pool.query(
        `INSERT INTO meal_register_anonymous_breakfast
          (client_name, entry_date, amount, payment_method, created_by)
         VALUES (?, ?, ?, ?, ?)`,
        [clientName, parsed.data.date, parsed.data.amount, parsed.data.paymentMethod, req.session.userId ?? null],
      );
      res.status(201).json({
        id: result.insertId,
        date: parsed.data.date,
        amount: parsed.data.amount,
        paymentMethod: parsed.data.paymentMethod,
      });
    } catch (error) {
      console.error("POST /api/meal-register/anonymous-breakfast failed", error);
      res.status(500).json({ message: "Could not save no-ID breakfast amount" });
    }
  });

  app.delete("/api/meal-register/anonymous-breakfast/:id", permission, clientScope, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid entry ID" });
    try {
      const [result]: any = await pool.query(
        "DELETE FROM meal_register_anonymous_breakfast WHERE id = ? AND client_name = ?",
        [id, res.locals.mealRegisterClientName],
      );
      if (!result.affectedRows) return res.status(404).json({ message: "No-ID breakfast entry not found" });
      res.status(204).send();
    } catch (error) {
      console.error("DELETE /api/meal-register/anonymous-breakfast/:id failed", error);
      res.status(500).json({ message: "Could not delete no-ID breakfast entry" });
    }
  });

  app.get("/api/meal-register/snacks", permission, clientScope, async (req, res) => {
    const date = dateSchema.safeParse(req.query.date);
    if (!date.success) return res.status(400).json({ message: "A valid date is required" });
    try {
      const [rows] = await pool.query(
        `SELECT id, DATE_FORMAT(entry_date, '%Y-%m-%d') AS date, diner_code AS dinerCode,
          diner_name AS dinerName, snack_type AS snackType, amount, payment_method AS paymentMethod
         FROM meal_register_snack_entries WHERE client_name = ? AND entry_date = ? ORDER BY id DESC`,
        [res.locals.mealRegisterClientName, date.data],
      );
      res.json((rows as any[]).map((row) => ({ ...row, amount: Number(row.amount) })));
    } catch (error) {
      console.error("GET /api/meal-register/snacks failed", error);
      res.status(500).json({ message: "Could not load snack entries" });
    }
  });

  app.post("/api/meal-register/snacks", permission, clientScope, async (req, res) => {
    const parsed = z.object({
      date: dateSchema, dinerCode: codeSchema, snackType: z.enum(SNACK_TYPES),
      paymentMethod: z.enum(["cash", "online"]),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid snack entry" });
    const clientName = res.locals.mealRegisterClientName as string;
    const input = parsed.data;
    try {
      const [diners]: any = await pool.query(
        "SELECT name FROM meal_diners WHERE client_name = ? AND diner_code = ? AND is_active = 1 LIMIT 1",
        [clientName, input.dinerCode],
      );
      if (!diners.length) return res.status(404).json({ message: "Active diner not found" });
      const [result]: any = await pool.query(
        `INSERT INTO meal_register_snack_entries
          (client_name, entry_date, diner_code, diner_name, snack_type, amount, payment_method, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [clientName, input.date, input.dinerCode, diners[0].name, input.snackType, PERMANENT_SNACK_PRICE, input.paymentMethod, req.session.userId ?? null],
      );
      res.status(201).json({ id: result.insertId, date: input.date, dinerCode: input.dinerCode,
        dinerName: diners[0].name, snackType: input.snackType, amount: PERMANENT_SNACK_PRICE, paymentMethod: input.paymentMethod });
    } catch (error: any) {
      if (error?.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "This snack has already been added for this employee and date" });
      console.error("POST /api/meal-register/snacks failed", error);
      res.status(500).json({ message: "Could not save snack entry" });
    }
  });

  app.delete("/api/meal-register/snacks/:id", permission, clientScope, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid entry ID" });
    try {
      const [result]: any = await pool.query("DELETE FROM meal_register_snack_entries WHERE id = ? AND client_name = ?", [id, res.locals.mealRegisterClientName]);
      if (!result.affectedRows) return res.status(404).json({ message: "Snack entry not found" });
      res.status(204).send();
    } catch (error) {
      console.error("DELETE /api/meal-register/snacks failed", error);
      res.status(500).json({ message: "Could not delete snack entry" });
    }
  });

  app.get("/api/meal-register/payment-report", permission, clientScope, async (req, res) => {
    const parsed = z.object({ period: z.enum(["month", "year"]), date: dateSchema }).safeParse(req.query);
    if (!parsed.success || Number(parsed.data.date.slice(0, 4)) < 1000) {
      return res.status(400).json({ message: "A valid period and date are required" });
    }
    const { period, date } = parsed.data;
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const start = period === "year" ? `${year}-01-01` : `${year}-${String(month).padStart(2, "0")}-01`;
    const nextYear = period === "year" || month === 12 ? year + 1 : year;
    const nextMonth = period === "year" || month === 12 ? 1 : month + 1;
    // DATE values at the maximum supported year still compare below this datetime.
    const end = nextYear > 9999 ? "9999-12-31 23:59:59" : `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`;
    const format = period === "month" ? "%Y-%m-%d" : "%Y-%m";
    const clientName = res.locals.mealRegisterClientName as string;
    let connection: PoolConnection | undefined;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [initialRows]: any = await connection.query(
        `SELECT DATE_FORMAT(entry_date, ?) AS periodKey, payment_method AS paymentMethod, initial_payment_amount IS NULL AS legacy,
          SUM(CASE WHEN initial_payment_amount IS NULL THEN morning_cash + lunch_cash -
            CASE WHEN return_settled = 1 THEN original_return ELSE 0 END
            ELSE initial_payment_amount END) AS amount
         FROM meal_register_entries WHERE client_name = ? AND entry_date >= ? AND entry_date < ?
         GROUP BY periodKey, payment_method, initial_payment_amount IS NULL`,
        [format, clientName, start, end],
      );
      const [transactionRows]: any = await connection.query(
        `SELECT DATE_FORMAT(e.entry_date, ?) AS periodKey, t.payment_method AS paymentMethod, e.initial_payment_amount IS NULL AS legacy, SUM(t.amount) AS amount
         FROM meal_register_payment_transactions t
         JOIN meal_register_entries e ON e.id = t.entry_id AND e.client_name = t.client_name
         WHERE e.client_name = ? AND e.entry_date >= ? AND e.entry_date < ?
         GROUP BY periodKey, t.payment_method, e.initial_payment_amount IS NULL`,
        [format, clientName, start, end],
      );
      const [tpRows]: any = await connection.query(
        `SELECT DATE_FORMAT(entry_date, ?) AS periodKey, payment_method AS paymentMethod, SUM(total_amount) AS amount
         FROM meal_register_tp_entries WHERE client_name = ? AND entry_date >= ? AND entry_date < ?
         GROUP BY periodKey, payment_method`,
        [format, clientName, start, end],
      );
      const [snackRows]: any = await connection.query(
        `SELECT DATE_FORMAT(entry_date, ?) AS periodKey, payment_method AS paymentMethod, SUM(amount) AS amount
         FROM meal_register_snack_entries WHERE client_name = ? AND entry_date >= ? AND entry_date < ?
         GROUP BY periodKey, payment_method`,
        [format, clientName, start, end],
      );
      const [anonymousBreakfastRows]: any = await connection.query(
        `SELECT DATE_FORMAT(entry_date, ?) AS periodKey, payment_method AS paymentMethod, SUM(amount) AS amount
         FROM meal_register_anonymous_breakfast WHERE client_name = ? AND entry_date >= ? AND entry_date < ?
         GROUP BY periodKey, payment_method`,
        [format, clientName, start, end],
      );
      const empty = () => ({ cash: 0, online: 0, unknown: 0 });
      const groups = new Map<string, { permanent: ReturnType<typeof empty>; thirdParty: ReturnType<typeof empty> }>();
      const group = (key: string) => {
        let value = groups.get(key);
        if (!value) {
          value = { permanent: empty(), thirdParty: empty() };
          groups.set(key, value);
        }
        return value;
      };
      const add = (totals: ReturnType<typeof empty>, method: unknown, amount: number) => {
        const key = method === "cash" || method === "online" ? method : "unknown";
        totals[key] += Math.round(amount * 100);
      };
      for (const row of initialRows) add(group(row.periodKey).permanent, Number(row.legacy) ? null : row.paymentMethod, Number(row.amount));
      for (const row of transactionRows) {
        const permanent = group(row.periodKey).permanent;
        add(permanent, row.paymentMethod, Number(row.amount));
        if (Number(row.legacy)) add(permanent, null, -Number(row.amount));
      }
      for (const row of tpRows) add(group(row.periodKey).thirdParty, row.paymentMethod, Number(row.amount));
      for (const row of snackRows) add(group(row.periodKey).permanent, row.paymentMethod, Number(row.amount));
      for (const row of anonymousBreakfastRows) add(group(row.periodKey).permanent, row.paymentMethod, Number(row.amount));
      await connection.commit();
      const toMoney = (totals: ReturnType<typeof empty>) => ({
        cash: totals.cash / 100, online: totals.online / 100, unknown: totals.unknown / 100,
      });
      const totals = { permanent: empty(), thirdParty: empty() };
      const rows = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => {
        for (const kind of ["permanent", "thirdParty"] as const) {
          for (const method of ["cash", "online", "unknown"] as const) totals[kind][method] += value[kind][method];
        }
        return { period: key, permanent: toMoney(value.permanent), thirdParty: toMoney(value.thirdParty) };
      });
      res.json({ rows, totals: { permanent: toMoney(totals.permanent), thirdParty: toMoney(totals.thirdParty) } });
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("GET /api/meal-register/payment-report failed", error);
      res.status(500).json({ message: "Could not load payment report" });
    } finally {
      connection?.release();
    }
  });

  app.post("/api/meal-register/entries", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const parsed = entrySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid meal entry" });
    const input = parsed.data;
    try {
      const [diners]: any = await pool.query(
        "SELECT name FROM meal_diners WHERE client_name = ? AND diner_code = ? AND is_active = 1 LIMIT 1",
        [clientName, input.dinerCode],
      );
      if (!diners.length) return res.status(404).json({ message: "Active diner not found" });
      const [existing]: any = await pool.query(
        `SELECT id, DATE_FORMAT(entry_date, '%Y-%m-%d') AS date, diner_code AS dinerCode,
          diner_name AS dinerName, meal_type AS mealType, morning_cash AS morningCash,
          lunch_cash AS lunchCash, original_due AS originalDue, original_return AS originalReturn,
          due_settled AS dueSettled, return_settled AS returnSettled,
          payment_method AS paymentMethod, initial_payment_amount AS initialPaymentAmount
         FROM meal_register_entries WHERE client_name = ? AND entry_date = ? AND diner_code = ? LIMIT 1`,
        [clientName, input.date, input.dinerCode],
      );
      if (existing.length) return res.status(409).json({ message: "Diner already added for this date", entry: withPayments(serializeMealEntry(existing[0]), await entryTransactions(pool, clientName, existing[0].id)) });
      const entry = createCalculatedEntry(input.dinerCode, diners[0].name, input.mealType, input.cash);
      const [result]: any = await pool.query(
        `INSERT INTO meal_register_entries
          (client_name, entry_date, diner_code, diner_name, meal_type, morning_cash, lunch_cash,
           original_due, original_return, payment_method, initial_payment_amount, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [clientName, input.date, entry.dinerCode, entry.dinerName, entry.mealType, entry.morningCash,
          entry.lunchCash, entry.originalDue, entry.originalReturn, input.paymentMethod ?? null,
          entry.morningCash + entry.lunchCash, req.session.userId ?? null],
      );
      res.status(201).json(withPayments(serializeMealEntry({ id: result.insertId, date: input.date, ...entry,
        paymentMethod: input.paymentMethod ?? null, initialPaymentAmount: entry.morningCash + entry.lunchCash }), []));
    } catch (error: any) {
      if (error?.code === "ER_DUP_ENTRY") {
        const [existing]: any = await pool.query(
          `SELECT id, DATE_FORMAT(entry_date, '%Y-%m-%d') AS date, diner_code AS dinerCode,
            diner_name AS dinerName, meal_type AS mealType, morning_cash AS morningCash,
            lunch_cash AS lunchCash, original_due AS originalDue, original_return AS originalReturn,
            due_settled AS dueSettled, return_settled AS returnSettled,
            payment_method AS paymentMethod, initial_payment_amount AS initialPaymentAmount
           FROM meal_register_entries WHERE client_name = ? AND entry_date = ? AND diner_code = ? LIMIT 1`,
          [clientName, input.date, input.dinerCode],
        );
        if (existing.length) return res.status(409).json({ message: "Diner already added for this date", entry: withPayments(serializeMealEntry(existing[0]), await entryTransactions(pool, clientName, existing[0].id)) });
      }
      console.error("POST /api/meal-register/entries failed", error);
      res.status(500).json({ message: "Could not save meal entry" });
    }
  });

  app.patch("/api/meal-register/entries/:id/action", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid entry ID" });
    const input = actionSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Invalid entry action" });
    let connection: PoolConnection | undefined;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [rows]: any = await connection.query(
        `SELECT id, diner_code AS dinerCode, diner_name AS dinerName, meal_type AS mealType,
          morning_cash AS morningCash, lunch_cash AS lunchCash, original_due AS originalDue,
          original_return AS originalReturn, due_settled AS dueSettled, return_settled AS returnSettled,
          payment_method AS paymentMethod, initial_payment_amount AS initialPaymentAmount
         FROM meal_register_entries WHERE id = ? AND client_name = ? LIMIT 1 FOR UPDATE`,
        [id, clientName],
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(404).json({ message: "Meal entry not found" });
      }
      const current = asMealEntry(rows[0]);
      const updated = input.data.action === "settle" ? settleEntry(current)
        : input.data.action === "add_lunch_20" ? addLunch20(current)
          : addLunchDue(current);
      await connection.query(
        `UPDATE meal_register_entries SET meal_type = ?, morning_cash = ?, lunch_cash = ?,
          original_due = ?, original_return = ?, due_settled = ?, return_settled = ?
         WHERE id = ? AND client_name = ?`,
        [updated.mealType, updated.morningCash, updated.lunchCash, updated.originalDue,
          updated.originalReturn, updated.dueSettled ? 1 : 0, updated.returnSettled ? 1 : 0, id, clientName],
      );
      const payment = Math.round((updated.morningCash + updated.lunchCash - current.morningCash - current.lunchCash) * 100) / 100;
      const returned = !current.returnSettled && updated.returnSettled ? current.originalReturn : 0;
      if (payment > 0 || returned > 0) {
        await connection.query(
          `INSERT INTO meal_register_payment_transactions
            (entry_id, client_name, action, kind, amount, payment_method)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, clientName, input.data.action, returned > 0 ? "return" : "payment",
            returned > 0 ? -returned : payment, input.data.paymentMethod ?? null],
        );
      }
      const transactions = await entryTransactions(connection, clientName, id);
      await connection.commit();
      res.json({ ...withPayments(serializeMealEntry({ ...rows[0], ...updated }), transactions), evaluation: evaluateEntry(updated) });
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("PATCH /api/meal-register/entries action failed", error);
      res.status(500).json({ message: "Could not update meal entry" });
    } finally {
      connection?.release();
    }
  });

  app.delete("/api/meal-register/entries/:id", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid entry ID" });
    let connection: PoolConnection | undefined;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [rows]: any = await connection.query(
        "SELECT id FROM meal_register_entries WHERE id = ? AND client_name = ? LIMIT 1 FOR UPDATE",
        [id, clientName],
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(404).json({ message: "Meal entry not found" });
      }
      await connection.query(
        "DELETE FROM meal_register_payment_transactions WHERE entry_id = ? AND client_name = ?",
        [id, clientName],
      );
      await connection.query(
        "DELETE FROM meal_register_entries WHERE id = ? AND client_name = ?",
        [id, clientName],
      );
      await connection.commit();
      res.status(204).send();
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("DELETE /api/meal-register/entries failed", error);
      res.status(500).json({ message: "Could not delete meal entry" });
    } finally {
      connection?.release();
    }
  });

  app.post("/api/meal-register/tp-entries", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const parsed = tpEntrySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid third-party meal entry" });
    const input = parsed.data;
    const meal = TP_MEAL_CATALOG[input.mealCode];
    const weekday = new Date(`${input.date}T00:00:00.000Z`).getUTCDay();
    if (!(meal.days as readonly number[]).includes(weekday)) return res.status(400).json({ message: "This meal is not available on the selected weekday" });
    try {
      const unitPrice = isTpLunchRateCode(input.mealCode)
        ? resolveTpLunchRates(input.date, await getTpLunchRateSchedule())[input.mealCode]
        : meal.price;
      const total = unitPrice * input.qty;
      const [result]: any = await pool.query(
        `INSERT INTO meal_register_tp_entries
          (client_name, entry_date, meal_code, qty, unit_price, total_amount, payment_method, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [clientName, input.date, meal.code, input.qty, unitPrice, total, input.paymentMethod ?? null, req.session.userId ?? null],
      );
      res.status(201).json({ id: result.insertId, date: input.date, mealCode: meal.code, qty: input.qty, unitPrice, totalAmount: total, paymentMethod: input.paymentMethod ?? null });
    } catch (error) {
      console.error("POST /api/meal-register/tp-entries failed", error);
      res.status(500).json({ message: "Could not save third-party meal" });
    }
  });

  app.delete("/api/meal-register/tp-entries", permission, requireAdmin, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const parsedDate = dateSchema.safeParse(req.query.date);
    if (!parsedDate.success) return res.status(400).json({ message: "A valid date is required" });
    try {
      await pool.query(
        "DELETE FROM meal_register_tp_entries WHERE client_name = ? AND entry_date = ?",
        [clientName, parsedDate.data],
      );
      res.status(204).send();
    } catch (error) {
      console.error("DELETE /api/meal-register/tp-entries failed", error);
      res.status(500).json({ message: "Could not clear third-party entries" });
    }
  });

  app.delete("/api/meal-register/tp-entries/:id", permission, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid entry ID" });
    try {
      const [result]: any = await pool.query(
        "DELETE FROM meal_register_tp_entries WHERE id = ? AND client_name = ?",
        [id, clientName],
      );
      if (!result.affectedRows) return res.status(404).json({ message: "Third-party entry not found" });
      res.status(204).send();
    } catch (error) {
      console.error("DELETE /api/meal-register/tp-entries/:id failed", error);
      res.status(500).json({ message: "Could not delete third-party entry" });
    }
  });

  app.post("/api/meal-register/import-legacy", permission, requireAdmin, clientScope, async (req, res) => {
    const clientName = res.locals.mealRegisterClientName as string;
    const payload = req.body;
    if (!isRecord(payload) || payload.app !== "CanteenSmartRegister" ||
      !isRecord(payload.employeeDb) || !isRecord(payload.permDailyMap) || !isRecord(payload.tpDailyMap)) {
      return res.status(400).json({ message: "Invalid old register backup" });
    }
    const diners: Array<{ code: string; name: string }> = [];
    for (const [rawCode, value] of Object.entries(payload.employeeDb)) {
      const code = codeSchema.safeParse(rawCode);
      const name = typeof value === "string" ? value : isRecord(value) ? value.name : "";
      if (!code.success || typeof name !== "string" || name.length > 255) {
        return res.status(400).json({ message: "Invalid old register backup" });
      }
      diners.push({ code: code.data, name });
    }
    const permDays: Array<{ date: string; entries: LegacyEntry[] }> = [];
    const tpDays: Array<{ date: string; entries: LegacyTpEntry[] }> = [];
    let totalRows = diners.length;
    for (const [date, items] of Object.entries(payload.permDailyMap)) {
      if (!dateSchema.safeParse(date).success || !Array.isArray(items)) return res.status(400).json({ message: "Invalid old register backup" });
      const entries = items.map(legacyEntrySchema);
      if (entries.some((entry) => entry === null)) return res.status(400).json({ message: "Invalid old register backup" });
      permDays.push({ date, entries: entries as LegacyEntry[] });
      totalRows += entries.length;
    }
    for (const [date, items] of Object.entries(payload.tpDailyMap)) {
      if (!dateSchema.safeParse(date).success || !Array.isArray(items)) return res.status(400).json({ message: "Invalid old register backup" });
      const entries = items.map(legacyTpEntrySchema);
      if (entries.some((entry) => entry === null)) return res.status(400).json({ message: "Invalid old register backup" });
      tpDays.push({ date, entries: entries as LegacyTpEntry[] });
      totalRows += entries.length;
    }
    if (totalRows > 20000) return res.status(400).json({ message: "Backup contains too many records" });

    const counts = {
      diners: { created: 0, updated: 0, skipped: 0 },
      entries: { imported: 0, skipped: 0 },
      tpEntries: { imported: 0, skipped: 0 },
    };
    let connection: PoolConnection | undefined;
    try {
      const rateSchedule = await getTpLunchRateSchedule();
      connection = await pool.getConnection();
      await connection.beginTransaction();
      for (const diner of diners) {
        const [existing]: any = await connection.query(
          "SELECT id FROM meal_diners WHERE client_name = ? AND diner_code = ? LIMIT 1",
          [clientName, diner.code],
        );
        if (existing.length) {
          if (diner.name.trim()) {
            await connection.query(
              "UPDATE meal_diners SET name = ? WHERE id = ? AND client_name = ?",
              [diner.name.trim(), existing[0].id, clientName],
            );
            counts.diners.updated++;
          } else counts.diners.skipped++;
        } else {
          await connection.query(
            "INSERT INTO meal_diners (client_name, diner_code, name, created_by) VALUES (?, ?, ?, ?)",
            [clientName, diner.code, diner.name.trim(), req.session.userId ?? null],
          );
          counts.diners.created++;
        }
      }
      for (const day of permDays) {
        for (const legacy of day.entries) {
          const [existing]: any = await connection.query(
            "SELECT id FROM meal_register_entries WHERE client_name = ? AND entry_date = ? AND diner_code = ? LIMIT 1",
            [clientName, day.date, legacy.empId],
          );
          if (existing.length) {
            counts.entries.skipped++;
            continue;
          }
          const entry = createCalculatedEntry(
            legacy.empId, legacy.empName || "", legacy.mealType,
            Number(legacy.morningCash) + Number(legacy.lunchCash),
          );
          await connection.query(
            `INSERT INTO meal_register_entries
              (client_name, entry_date, diner_code, diner_name, meal_type, morning_cash, lunch_cash,
               original_due, original_return, due_settled, return_settled, legacy_uid, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [clientName, day.date, entry.dinerCode, entry.dinerName, entry.mealType,
              legacy.morningCash, legacy.lunchCash, entry.originalDue, entry.originalReturn,
              legacy.dueSettled ? 1 : 0, legacy.returnSettled ? 1 : 0,
              legacy.uid === undefined ? null : String(legacy.uid), req.session.userId ?? null],
          );
          counts.entries.imported++;
        }
      }
      for (const day of tpDays) {
        const dayRates = resolveTpLunchRates(day.date, rateSchedule);
        for (const legacy of day.entries) {
          const meal = TP_MEAL_CATALOG[legacy.code];
          const unitPrice = isTpLunchRateCode(legacy.code) ? dayRates[legacy.code] : meal.price;
          const total = unitPrice * legacy.qty;
          if (legacy.uid !== undefined) {
            const [existing]: any = await connection.query(
              "SELECT id FROM meal_register_tp_entries WHERE client_name = ? AND entry_date = ? AND legacy_uid = ? LIMIT 1",
              [clientName, day.date, String(legacy.uid)],
            );
            if (existing.length) {
              counts.tpEntries.skipped++;
              continue;
            }
          }
          await connection.query(
            `INSERT INTO meal_register_tp_entries
              (client_name, entry_date, meal_code, qty, unit_price, total_amount, legacy_uid, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [clientName, day.date, legacy.code, legacy.qty, unitPrice, total,
              legacy.uid === undefined ? null : String(legacy.uid), req.session.userId ?? null],
          );
          counts.tpEntries.imported++;
        }
      }
      await connection.commit();
      res.json(counts);
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("POST /api/meal-register/import-legacy failed", error);
      res.status(500).json({ message: "Could not import old register backup" });
    } finally {
      connection?.release();
    }
  });
}
