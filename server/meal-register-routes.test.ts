import { strict as assert } from "node:assert";
import { test } from "node:test";
import express, { type RequestHandler } from "express";
import type { Pool } from "mysql2/promise";
import { registerMealRegisterRoutes } from "./meal-register-routes";
import { canteenEmployeeHeaders, parseCanteenEmployeeRows } from "../shared/canteen-employee-spreadsheet";

test("register entries include the scoped old employee ID, including inactive and missing diners", async () => {
  const query = async (sql: string, values: unknown[] = []): Promise<any> => {
    if (sql.includes("SELECT id FROM client_names")) return [[{ id: 1 }]];
    if (sql.includes("FROM meal_register_entries e") && sql.includes("LEFT JOIN meal_diners")) {
      assert.match(sql, /d\.old_employee_id AS oldEmployeeId/);
      assert.match(sql, /d\.client_name = e\.client_name AND d\.diner_code = e\.diner_code/);
      assert.doesNotMatch(sql, /is_active/);
      assert.deepEqual(values, ["Client", "2026-12-24"]);
      const base = { date: "2026-12-24", dinerName: "Employee", mealType: "Both", morningCash: 25, lunchCash: 0, originalDue: 0, originalReturn: 0, dueSettled: 0, returnSettled: 0, paymentMethod: "cash", initialPaymentAmount: 25 };
      return [[{ ...base, id: 1, dinerCode: "123", oldEmployeeId: "0456" }, { ...base, id: 2, dinerCode: "999", oldEmployeeId: null }]];
    }
    if (sql.includes("FROM meal_register_tp_entries") || sql.includes("FROM meal_register_payment_transactions")) return [[]];
    throw new Error(`Unexpected SQL: ${sql}`);
  };
  const connection = { query, async beginTransaction() {}, async commit() {}, async rollback() {}, release() {} };
  const pool = { query, async getConnection() { return connection; } } as unknown as Pool;
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use((req, _res, next) => { req.session = { role: "admin", userId: 7 } as typeof req.session; next(); });
  registerMealRegisterRoutes(app, pool, () => allow, allow, allow);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server did not start");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/meal-register?clientName=Client&date=2026-12-24`);
    assert.equal(response.status, 200);
    const data = await response.json() as { entries: Array<{ dinerCode: string; oldEmployeeId: string | null }> };
    assert.deepEqual(data.entries.map(({ dinerCode, oldEmployeeId }) => [dinerCode, oldEmployeeId]), [["123", "0456"], ["999", null]]);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("no-ID permanent breakfast amounts are scoped, persisted, and removable", async () => {
  const rows: Array<{ id: number; clientName: string; date: string; amount: number; paymentMethod: string }> = [];
  const query = async (sql: string, values: any[] = []): Promise<any> => {
    if (sql.includes("SELECT id FROM client_names")) return [[{ id: 1 }]];
    if (sql.includes("INSERT INTO meal_register_anonymous_breakfast")) {
      const [clientName, date, amount, paymentMethod] = values;
      const id = rows.length + 1;
      rows.push({ id, clientName, date, amount, paymentMethod });
      return [{ insertId: id }];
    }
    if (sql.includes("FROM meal_register_anonymous_breakfast") && sql.includes("SELECT id")) {
      const [clientName, date] = values;
      return [rows.filter((row) => row.clientName === clientName && row.date === date).map((row) => ({
        id: row.id, date: row.date, amount: row.amount, paymentMethod: row.paymentMethod,
      }))];
    }
    if (sql.includes("DELETE FROM meal_register_anonymous_breakfast")) {
      const [id, clientName] = values;
      const index = rows.findIndex((row) => row.id === id && row.clientName === clientName);
      if (index < 0) return [{ affectedRows: 0 }];
      rows.splice(index, 1);
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  };
  const pool = { query } as unknown as Pool;
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { role: "admin", userId: 7 } as typeof req.session; next(); });
  registerMealRegisterRoutes(app, pool, () => allow, allow, allow);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server did not start");
  const base = `http://127.0.0.1:${address.port}/api/meal-register/anonymous-breakfast`;
  try {
    const invalid = await fetch(base, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientName: "Client", date: "2027-01-01", amount: 0, paymentMethod: "cash" }),
    });
    assert.equal(invalid.status, 400);
    const created = await fetch(base, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientName: "Client", date: "2027-01-01", amount: 32.5, paymentMethod: "online" }),
    });
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), { id: 1, date: "2027-01-01", amount: 32.5, paymentMethod: "online" });
    const listed = await fetch(`${base}?clientName=Client&date=2027-01-01`);
    assert.deepEqual(await listed.json(), [{ id: 1, date: "2027-01-01", amount: 32.5, paymentMethod: "online" }]);
    assert.equal((await fetch(`${base}/1?clientName=Other`, { method: "DELETE" })).status, 404);
    assert.equal((await fetch(`${base}/1?clientName=Client`, { method: "DELETE" })).status, 204);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("snacks are independent of meals, scoped, unique by type, and included in payment reports", async () => {
  const snacks: Array<{ id: number; clientName: string; date: string; dinerCode: string; dinerName: string; snackType: string; amount: number; paymentMethod: string }> = [];
  const query = async (sql: string, values: any[] = []): Promise<any> => {
    if (sql.includes("SELECT id FROM client_names")) return [[{ id: 1 }]];
    if (sql.includes("SELECT name FROM meal_diners")) return [[{ name: "Diner" }]];
    if (sql.includes("INSERT INTO meal_register_tp_entries")) {
      assert.deepEqual(values.slice(2, 6), ["TP_SNACK", 2, 20, 40]);
      return [{ insertId: 1 }];
    }
    if (sql.includes("INSERT INTO meal_register_snack_entries")) {
      const [clientName, date, dinerCode, dinerName, snackType, amount, paymentMethod] = values;
      if (snacks.some((entry) => entry.clientName === clientName && entry.date === date && entry.dinerCode === dinerCode && entry.snackType === snackType)) {
        throw Object.assign(new Error("duplicate"), { code: "ER_DUP_ENTRY" });
      }
      const id = snacks.length + 1;
      snacks.push({ id, clientName, date, dinerCode, dinerName, snackType, amount, paymentMethod });
      return [{ insertId: id }];
    }
    if (sql.includes("DELETE FROM meal_register_snack_entries")) {
      const index = snacks.findIndex((entry) => entry.id === values[0] && entry.clientName === values[1]);
      if (index < 0) return [{ affectedRows: 0 }];
      snacks.splice(index, 1);
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("FROM meal_register_snack_entries") && sql.includes("GROUP BY")) {
      const [, clientName, start, end] = values;
      return [snacks.filter((entry) => entry.clientName === clientName && entry.date >= start && entry.date < end).map((entry) => ({
        periodKey: entry.date, paymentMethod: entry.paymentMethod, amount: entry.amount,
      }))];
    }
    if (sql.includes("FROM meal_register_snack_entries")) return [snacks.filter((entry) => entry.clientName === values[0] && entry.date === values[1])];
    if (sql.includes("GROUP BY")) return [[]];
    throw new Error(`Unexpected SQL: ${sql}`);
  };
  const connection = { query, async beginTransaction() {}, async commit() {}, async rollback() {}, release() {} };
  const pool = { query, async getConnection() { return connection; } } as unknown as Pool;
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { role: "admin", userId: 7 } as typeof req.session; next(); });
  registerMealRegisterRoutes(app, pool, () => allow, allow, allow);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server did not start");
  const base = `http://127.0.0.1:${address.port}/api/meal-register`;
  const post = (snackType: string, paymentMethod = "cash") => fetch(`${base}/snacks`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientName: "Client", date: "2026-12-24", dinerCode: "1", snackType, paymentMethod }),
  });
  try {
    assert.equal((await post("evening")).status, 201);
    assert.equal((await post("night", "online")).status, 201);
    assert.equal((await post("evening")).status, 409);
    assert.equal((await post("other")).status, 400);
    const thirdParty = await fetch(`${base}/tp-entries`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientName: "Client", date: "2026-12-24", mealCode: "TP_SNACK", qty: 2, paymentMethod: "cash" }),
    });
    assert.equal(thirdParty.status, 201);
    assert.equal(((await thirdParty.json()) as { totalAmount: number }).totalAmount, 40);
    const listed = await (await fetch(`${base}/snacks?clientName=Client&date=2026-12-24`)).json() as typeof snacks;
    assert.deepEqual(listed.map((entry) => [entry.dinerCode, entry.snackType, entry.amount]), [["EMP-001", "evening", 10], ["EMP-001", "night", 10]]);
    const report = await (await fetch(`${base}/payment-report?clientName=Client&period=month&date=2026-12-24`)).json() as any;
    assert.deepEqual(report.totals.permanent, { cash: 10, online: 10, unknown: 0 });
    assert.equal((await fetch(`${base}/snacks/1?clientName=Other`, { method: "DELETE" })).status, 404);
    assert.equal((await fetch(`${base}/snacks/1?clientName=Client`, { method: "DELETE" })).status, 204);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("third-party lunch entries use the effective saved rate schedule", async () => {
  const savedRates = [{
    effectiveFrom: "2027-01-01",
    veg: 40, egg: 50, fish: 60, chicken: 70, outside: 80,
  }];
  let insertedEntry: unknown[] = [];
  const query = async (sql: string, values: any[] = []): Promise<any> => {
    if (sql.includes("SELECT effective_from AS effectiveFrom") && sql.includes("meal_register_tp_rate_history")) return [savedRates];
    if (sql.includes("SELECT id FROM client_names")) return [[{ id: 1 }]];
    if (sql.includes("INSERT INTO meal_register_tp_entries")) {
      insertedEntry = values;
      return [{ insertId: 1 }];
    }
    if (sql.includes("INSERT INTO meal_register_tp_rate_history")) return [{ affectedRows: 1 }];
    throw new Error(`Unexpected SQL: ${sql}`);
  };
  const pool = { query } as unknown as Pool;
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { role: "admin", userId: 7 } as typeof req.session; next(); });
  registerMealRegisterRoutes(app, pool, () => allow, allow, allow);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server did not start");
  const base = `http://127.0.0.1:${address.port}/api/meal-register`;
  try {
    const response = await fetch(`${base}/tp-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientName: "Client", date: "2027-01-01", mealCode: "TP_VEG", qty: 2, paymentMethod: "cash" }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(insertedEntry.slice(2, 6), ["TP_VEG", 2, 40, 80]);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("employee Excel import validates the client and IDs before committing scoped rows", async () => {
  const writes: unknown[][] = [];
  let committed = false;
  const connection = {
    async query(sql: string, values?: unknown[]) {
      if (sql === "SELECT name FROM client_names") return [[{ name: "Client" }, { name: "Company" }]];
      writes.push(values || []);
      return [{}];
    },
    async beginTransaction() {},
    async commit() { committed = true; },
    async rollback() {},
    release() {},
  };
  const pool = {
    async query() { return [[{ id: 1 }]]; },
    async getConnection() { return connection; },
  } as unknown as Pool;
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { role: "admin", userId: 7 } as typeof req.session;
    next();
  });
  registerMealRegisterRoutes(app, pool, () => allow, allow, allow);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server did not start");
  const request = (rows: object[]) => fetch(`http://127.0.0.1:${address.port}/api/meal-diners/excel`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientName: "Client", rows }),
  });
  const employee = { dinerCode: "12345", oldEmployeeId: "54321", name: "Employee", companyName: "Company", shift: "Day", foodPreference: "Veg", isActive: false };
  try {
    assert.equal((await request([employee, { ...employee, dinerCode: "EMP-12345" }])).status, 400);
    assert.equal((await request([{ ...employee, companyName: "Unknown" }])).status, 400);
    assert.equal(writes.length, 0);
    const response = await request([employee]);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { imported: 1 });
    assert.equal(committed, true);
    assert.deepEqual(writes[0], ["Client", "EMP-12345", "EMP-54321", "Employee", "Company", "", "Day", "", "Veg", 0, 7]);
    const blankActive = parseCanteenEmployeeRows([
      [...canteenEmployeeHeaders],
      ["1", "12346", "", "Another employee", "Company", "", "", "", "", ""],
    ]);
    assert.equal((await request(blankActive)).status, 200);
    assert.equal(writes[1][9], 1);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("payment methods, repeated actions, refunds, legacy residuals and scoped totals persist", async () => {
    type Row = Record<string, any>;
    let entries: Row[] = [];
    let tpEntries: Row[] = [];
    let transactions: Row[] = [];
    let snapshot = "";
    let failTransaction = false;
    const query = async (sql: string, values: any[] = []): Promise<any> => {
      if (sql.includes("SELECT id FROM client_names")) return [values[0] === "Client" ? [{ id: 1 }] : []];
      if (sql.includes("SELECT name FROM meal_diners")) return [[{ name: "Diner" }]];
      if (sql.includes("GROUP BY") && sql.includes("AS amount")) {
        if (sql.includes("FROM meal_register_anonymous_breakfast")) return [[]];
        const [format, clientName, start, end] = values;
        const inRange = (e: Row) => e.clientName === clientName && e.date >= start && e.date < end;
        const grouped = new Map<string, Row>();
        const add = (date: string, method: string | null, legacy: boolean, amount: number) => {
          const periodKey = date.slice(0, format === "%Y-%m-%d" ? 10 : 7);
          const key = `${periodKey}:${method}:${legacy}`;
          const row = grouped.get(key) ?? { periodKey, paymentMethod: method, legacy: Number(legacy), amount: 0 };
          row.amount += amount;
          grouped.set(key, row);
        };
        if (sql.includes("FROM meal_register_snack_entries")) {
          return [[]];
        } else if (sql.includes("FROM meal_register_payment_transactions t")) {
          for (const t of transactions) {
            const entry = entries.find((e) => e.id === t.entryId && e.clientName === t.clientName && inRange(e));
            if (entry) add(entry.date, t.paymentMethod, entry.initialPaymentAmount == null, t.amount);
          }
        } else if (sql.includes("FROM meal_register_tp_entries")) {
          for (const e of tpEntries.filter(inRange)) add(e.date, e.paymentMethod, false, e.totalAmount);
        } else {
          for (const e of entries.filter(inRange)) add(e.date, e.paymentMethod, e.initialPaymentAmount == null,
            e.initialPaymentAmount ?? e.morningCash + e.lunchCash - (e.returnSettled ? e.originalReturn : 0));
        }
        return [[...grouped.values()]];
      }
      if (sql.includes("FROM meal_register_payment_transactions t")) {
        return [transactions.filter((t) => t.clientName === values[0] && entries.some((e) => e.id === t.entryId && e.date === values[1] && e.clientName === values[0]))];
      }
      if (sql.includes("SELECT id, action, kind, amount")) {
        return [transactions.filter((t) => t.clientName === values[0] && t.entryId === values[1])];
      }
      if (sql.includes("INSERT INTO meal_register_payment_transactions")) {
        if (failTransaction) throw new Error("ledger failure");
        const [entryId, clientName, action, kind, amount, paymentMethod] = values;
        transactions.push({ id: transactions.length + 1, entryId, clientName, action, kind, amount, paymentMethod, createdAt: "2026-01-01T00:00:00.000Z" });
        return [{ insertId: transactions.length }];
      }
      if (sql.includes("INSERT INTO meal_register_entries")) {
        const [clientName, date, dinerCode, dinerName, mealType, morningCash, lunchCash, originalDue, originalReturn, paymentMethod, initialPaymentAmount] = values;
        const id = entries.length + 1;
        entries.push({ id, clientName, date, dinerCode, dinerName, mealType, morningCash, lunchCash, originalDue, originalReturn, paymentMethod, initialPaymentAmount, dueSettled: 0, returnSettled: 0 });
        return [{ insertId: id }];
      }
      if (sql.includes("INSERT INTO meal_register_tp_entries")) {
        const [clientName, date, mealCode, qty, unitPrice, totalAmount, paymentMethod] = values;
        const id = tpEntries.length + 1;
        tpEntries.push({ id, clientName, date, mealCode, qty, unitPrice, totalAmount, paymentMethod });
        return [{ insertId: id }];
      }
      if (sql.includes("FROM meal_register_tp_entries")) return [tpEntries.filter((e) => e.clientName === values[0] && e.date === values[1])];
      if (sql.includes("UPDATE meal_register_entries")) {
        const [mealType, morningCash, lunchCash, originalDue, originalReturn, dueSettled, returnSettled, id, clientName] = values;
        Object.assign(entries.find((e) => e.id === id && e.clientName === clientName)!, { mealType, morningCash, lunchCash, originalDue, originalReturn, dueSettled, returnSettled });
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("FROM meal_register_entries")) {
        if (sql.includes("WHERE id = ?")) return [entries.filter((e) => e.id === values[0] && e.clientName === values[1])];
        return [entries.filter((e) => e.clientName === values[0] && e.date === values[1] && (values.length < 3 || e.dinerCode === values[2]))];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    };
    const connection = {
      query,
      async beginTransaction() { snapshot = JSON.stringify({ entries, tpEntries, transactions }); },
      async commit() {},
      async rollback() { ({ entries, tpEntries, transactions } = JSON.parse(snapshot)); },
      release() {},
    };
    const pool = { query, async getConnection() { return connection; } } as unknown as Pool;
    const allow: RequestHandler = (_req, _res, next) => next();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = (req.headers["x-regular-user"]
        ? { role: "user", userId: 7, clientName: "Client" }
        : { role: "admin", userId: 7 }) as typeof req.session;
      next();
    });
    registerMealRegisterRoutes(app, pool, () => allow, allow, allow);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Server did not start");
    const base = `http://127.0.0.1:${address.port}/api/meal-register`;
    const request = (path: string, method: string, body: Row) => fetch(base + path, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientName: "Client", ...body }),
    });
    const action = (id: number, body: Row) => request(`/entries/${id}/action`, "PATCH", body);
    try {
      const date = "2026-01-01";
      assert.equal((await request("/entries", "POST", { date, dinerCode: "1", mealType: "BF", cash: 2, paymentMethod: "Cash" })).status, 400);
      assert.equal((await request("/tp-entries", "POST", { date, mealCode: "TP_BF", qty: 1, paymentMethod: "UPI" })).status, 400);
      assert.equal((await action(1, { action: "settle", paymentMethod: "Cash" })).status, 400);
      assert.equal((await request("/entries", "POST", { clientName: "Other", date, dinerCode: "1", mealType: "BF", cash: 2 })).status, 400);
      let response = await request("/entries", "POST", { date, dinerCode: "1", mealType: "BF", cash: 2, paymentMethod: "cash" });
      assert.equal(response.status, 201);
      let body = await response.json() as any;
      assert.deepEqual(body.payments, [{ paymentMethod: "cash", amount: 2 }]);
      response = await action(1, { action: "settle", paymentMethod: "online" });
      body = await response.json();
      assert.deepEqual(body.payments, [{ paymentMethod: "cash", amount: 2 }, { paymentMethod: "online", amount: 23 }]);
      assert.equal(body.transactions[0].action, "settle");
      assert.equal(body.transactions[0].kind, "payment");
      await action(1, { action: "add_lunch_20", paymentMethod: "cash" });
      body = await (await action(1, { action: "add_lunch_20", paymentMethod: "online" })).json();
      assert.deepEqual(body.payments.map((p: any) => p.amount), [2, 23, 20, 20]);
      failTransaction = true;
      assert.equal((await action(1, { action: "add_lunch_20", paymentMethod: "cash" })).status, 500);
      failTransaction = false;
      assert.equal(entries[0].lunchCash, 63);
      response = await request("/entries", "POST", { date, dinerCode: "2", mealType: "Lunch", cash: 25, paymentMethod: "online" });
      assert.equal(response.status, 201);
      body = await (await action(2, { action: "settle", paymentMethod: "cash" })).json();
      assert.deepEqual(body.payments, [{ paymentMethod: "online", amount: 25 }, { paymentMethod: "cash", amount: -5 }]);
      assert.equal(body.transactions[0].kind, "return");
      assert.equal((await action(2, { action: "settle", paymentMethod: "online" })).status, 200);
      assert.equal(transactions.length, 4);
      entries.push({ id: 3, clientName: "Client", date, dinerCode: "EMP-003", dinerName: "Legacy", mealType: "BF", morningCash: 2, lunchCash: 0, originalDue: 3, originalReturn: 0, dueSettled: 0, returnSettled: 0, paymentMethod: null, initialPaymentAmount: null });
      body = await (await action(3, { action: "settle", paymentMethod: "online" })).json();
      assert.deepEqual(body.payments, [{ paymentMethod: null, amount: 2 }, { paymentMethod: "online", amount: 23 }]);
      body = await (await request("/tp-entries", "POST", { date, mealCode: "TP_BF", qty: 2, paymentMethod: "online" })).json();
      assert.equal(body.paymentMethod, "online");
      body = await (await request("/tp-entries", "POST", { date, mealCode: "TP_BF", qty: 1 })).json();
      assert.equal(body.paymentMethod, null);
      response = await fetch(`${base}?date=${date}&clientName=Client`);
      body = await response.json();
      assert.deepEqual(body.paymentTotals, { cash: 17, online: 131, unknown: 22 });
      assert.deepEqual(body.entries[2].payments, [{ paymentMethod: null, amount: 2 }, { paymentMethod: "online", amount: 23 }]);
      assert.equal(body.tpEntries[0].paymentMethod, "online");
      assert.equal(body.tpEntries[1].paymentMethod, null);
      entries.push({ id: 4, clientName: "Client", date: "2026-02-01", dinerCode: "E4", dinerName: "Legacy refund", mealType: "Lunch", morningCash: 0, lunchCash: 25, originalDue: 0, originalReturn: 5, dueSettled: 0, returnSettled: 0, paymentMethod: null, initialPaymentAmount: null });
      body = await (await action(4, { action: "settle", paymentMethod: "cash" })).json();
      assert.deepEqual(body.payments, [{ paymentMethod: null, amount: 25 }, { paymentMethod: "cash", amount: -5 }]);
      tpEntries.push({ id: 3, clientName: "Client", date: "2025-12-31", mealCode: "TP_BF", qty: 1, unitPrice: 20, totalAmount: 20, paymentMethod: "cash" });
      tpEntries.push({ id: 4, clientName: "Client", date: "2026-02-01", mealCode: "TP_BF", qty: 1, unitPrice: 20, totalAmount: 20, paymentMethod: "cash" });
      tpEntries.push({ id: 5, clientName: "Client", date: "2026-01-31", mealCode: "TP_BF", qty: 1, unitPrice: 20, totalAmount: 20, paymentMethod: "cash" });
      entries.push({ id: 5, clientName: "Other", date, morningCash: 9999, lunchCash: 0, originalReturn: 0, returnSettled: 0, paymentMethod: "cash", initialPaymentAmount: 9999 });
      assert.equal((await action(5, { action: "add_lunch_20", paymentMethod: "cash" })).status, 404);
      const report = (query: string, headers?: Record<string, string>) => fetch(`${base}/payment-report?${query}`, { headers });
      assert.equal((await report("clientName=Client&period=day&date=2026-01-01")).status, 400);
      assert.equal((await report("clientName=Client&period=month&date=2026-02-30")).status, 400);
      assert.equal((await report("clientName=Other&period=month&date=2026-01-01")).status, 400);
      response = await report("clientName=Client&period=month&date=2026-01-15");
      const jan = {
        permanent: { cash: 17, online: 91, unknown: 2 },
        thirdParty: { cash: 0, online: 40, unknown: 20 },
      };
      const janTotals = { ...jan, thirdParty: { cash: 20, online: 40, unknown: 20 } };
      const day31 = { period: "2026-01-31", permanent: { cash: 0, online: 0, unknown: 0 }, thirdParty: { cash: 20, online: 0, unknown: 0 } };
      assert.deepEqual(await response.json(), { rows: [{ period: "2026-01-01", ...jan }, day31], totals: janTotals });
      response = await report("clientName=Client&period=year&date=2026-08-15");
      assert.deepEqual(await response.json(), {
        rows: [
          { period: "2026-01", ...janTotals },
          { period: "2026-02", permanent: { cash: -5, online: 0, unknown: 25 }, thirdParty: { cash: 20, online: 0, unknown: 0 } },
        ],
        totals: { permanent: { cash: 12, online: 91, unknown: 27 }, thirdParty: { cash: 40, online: 40, unknown: 20 } },
      });
      response = await report("clientName=Other&period=month&date=2026-01-15", { "x-regular-user": "1" });
      assert.deepEqual(await response.json(), { rows: [{ period: "2026-01-01", ...jan }, day31], totals: janTotals });
      response = await report("clientName=Client&period=month&date=2026-03-01");
      assert.deepEqual(await response.json(), { rows: [], totals: { permanent: { cash: 0, online: 0, unknown: 0 }, thirdParty: { cash: 0, online: 0, unknown: 0 } } });
      response = await request("/entries", "POST", { date: "2026-03-01", dinerCode: "6", mealType: "Lunch", cash: 0 });
      body = await response.json();
      assert.equal(body.paymentMethod, null);
      const id = body.id;
      body = await (await action(id, { action: "add_lunch_due" })).json();
      assert.deepEqual(body.transactions, []);
      body = await (await action(id, { action: "settle" })).json();
      assert.deepEqual(body.payments, [{ paymentMethod: null, amount: 40 }]);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
});
