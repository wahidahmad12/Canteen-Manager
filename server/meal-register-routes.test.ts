import { strict as assert } from "node:assert";
import { test } from "node:test";
import express, { type RequestHandler } from "express";
import type { Pool } from "mysql2/promise";
import { registerMealRegisterRoutes } from "./meal-register-routes";
import { canteenEmployeeHeaders, parseCanteenEmployeeRows } from "../shared/canteen-employee-spreadsheet";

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
  registerMealRegisterRoutes(app, pool, () => allow, allow);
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
