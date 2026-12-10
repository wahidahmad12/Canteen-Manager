import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import type { FlashMessage } from "@shared/schema";
import { flashMessages } from "@shared/schema";
import { filterAndSortFlashMessages } from "@shared/flash-messages";
import { registerFlashMessageRoutes } from "./flash-message-routes";

test("admin can post announcements and employees receive only active, unexpired messages", async () => {
  const app = express();
  app.use(express.json());
  const messages: FlashMessage[] = [];
  app.use((req, _res, next) => {
    req.session = { displayName: "Admin" } as typeof req.session;
    next();
  });
  registerFlashMessageRoutes(
    app,
    (req, res, next) => req.header("role") ? next() : res.sendStatus(401),
    (req, res, next) => req.header("role") === "admin" ? next() : res.sendStatus(403),
    {
      getFlashMessages: async activeOnly => filterAndSortFlashMessages(
        messages.filter(message => !activeOnly || message.isActive), activeOnly, "2026-12-10",
      ),
      createFlashMessage: async data => {
        const message = { ...data, id: messages.length + 1, createdAt: new Date("2026-12-10T00:00:00Z") };
        messages.push(message);
        return message;
      },
      updateFlashMessage: async (id, data) => {
        const message = messages.find(item => item.id === id);
        if (message) Object.assign(message, data);
        return message;
      },
      deleteFlashMessage: async id => { const index = messages.findIndex(item => item.id === id); if (index >= 0) messages.splice(index, 1); },
    },
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/flash-messages`;
  const post = (body: object, role = "admin") => fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", role },
    body: JSON.stringify(body),
  });
  try {
    assert.equal((await post({ title: "Test", message: "Body" }, "employee")).status, 403);
    assert.equal((await post({ title: "Test", message: "Body", expiresAt: "2026-02-30" })).status, 400);
    const response = await post({ title: " Holiday ", message: " Notice ", expiresAt: "2026-12-10" });
    assert.equal(response.status, 201);
    const created = await response.json() as FlashMessage;
    assert.equal(created.id, 1);
    assert.equal(created.title, "Holiday");
    assert.equal(created.expiresAt, "2026-12-10");

    await post({ title: "Expired", message: "Old", expiresAt: "2026-12-09" });
    await post({ title: "Inactive", message: "Hidden", isActive: false });
    const employee = await fetch(`${base}?active=true`, { headers: { role: "employee" } });
    assert.deepEqual((await employee.json() as FlashMessage[]).map(message => message.title), ["Holiday"]);
    const admin = await fetch(base, { headers: { role: "admin" } });
    assert.equal((await admin.json() as FlashMessage[]).length, 3);
    assert.equal((await fetch(base)).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test("expiry dates use the MySQL string date codec", () => {
  assert.equal(flashMessages.expiresAt.mapToDriverValue("2026-12-10"), "2026-12-10");
  assert.equal(flashMessages.expiresAt.mapFromDriverValue("2026-12-10"), "2026-12-10");
});
