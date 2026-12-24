import { test } from "node:test";
import assert from "node:assert/strict";
import { flushQueue, isQueueable, type QueueStore, type QueuedRequest } from "./offline-queue";

function memoryStore(items: QueuedRequest[]): QueueStore & { items: Map<string, QueuedRequest> } {
  const map = new Map(items.map((i) => [i.id, i]));
  return {
    items: map,
    all: async () => [...map.values()].sort((a, b) => a.createdAt - b.createdAt),
    put: async (i) => void map.set(i.id, i),
    remove: async (id) => void map.delete(id),
  };
}
const req = (id: string, createdAt: number): QueuedRequest => ({ id, method: "POST", url: "/api/x", createdAt });

test("only writes are queued, never auth routes", () => {
  assert.equal(isQueueable("POST", "/api/fines"), true);
  assert.equal(isQueueable("GET", "/api/fines"), false);
  assert.equal(isQueueable("POST", "/api/auth/login"), false);
});

test("synced requests are removed from the browser", async () => {
  const store = memoryStore([req("a", 1), req("b", 2)]);
  const r = await flushQueue(async () => new Response("{}", { status: 200 }), store);
  assert.deepEqual(r, { synced: 2, failed: 0, remaining: 0 });
  assert.equal(store.items.size, 0);
});

test("network failure keeps the rest queued in order", async () => {
  const store = memoryStore([req("a", 1), req("b", 2)]);
  const r = await flushQueue(async () => { throw new TypeError("offline"); }, store);
  assert.equal(r.remaining, 2);
  assert.equal(store.items.size, 2);
});

test("rejected 4xx requests are flagged, not retried or lost", async () => {
  const store = memoryStore([req("a", 1), req("b", 2)]);
  let n = 0;
  const r = await flushQueue(async () => new Response("", { status: n++ === 0 ? 400 : 200 }), store);
  assert.deepEqual(r, { synced: 1, failed: 1, remaining: 0 });
  assert.equal(store.items.get("a")?.failed, true);
});
