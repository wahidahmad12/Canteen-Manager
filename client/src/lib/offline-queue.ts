export interface QueuedRequest {
  id: string;
  method: string;
  url: string;
  body?: unknown;
  createdAt: number;
  failed?: boolean;
}

export interface QueueStore {
  all(): Promise<QueuedRequest[]>;
  put(item: QueuedRequest): Promise<void>;
  remove(id: string): Promise<void>;
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);
const NEVER_QUEUE = /^\/api\/(auth|login|logout|session)/;

export function isQueueable(method: string, url: string): boolean {
  return WRITE_METHODS.has(method.toUpperCase()) && !NEVER_QUEUE.test(url);
}

export function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError;
}

export function createIndexedDbStore(): QueueStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("offline-queue", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("requests", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction("requests", mode).objectStore("requests"));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).finally(() => db.close());
  };
  return {
    all: async () =>
      (await run("readonly", (s) => s.getAll() as IDBRequest<QueuedRequest[]>)).sort(
        (a, b) => a.createdAt - b.createdAt,
      ),
    put: async (item) => void (await run("readwrite", (s) => s.put(item))),
    remove: async (id) => void (await run("readwrite", (s) => s.delete(id))),
  };
}

let defaultStore: QueueStore | undefined;
const getStore = () => (defaultStore ??= createIndexedDbStore());

export async function queueRequest(
  method: string,
  url: string,
  body: unknown,
  store: QueueStore = getStore(),
): Promise<void> {
  await store.put({
    id: crypto.randomUUID(),
    method: method.toUpperCase(),
    url,
    body,
    createdAt: Date.now(),
  });
  window.dispatchEvent(new Event("offline-queue-changed"));
}

export async function pendingCount(store: QueueStore = getStore()): Promise<number> {
  return (await store.all()).filter((i) => !i.failed).length;
}

export interface FlushResult {
  synced: number;
  failed: number;
  remaining: number;
}

// Replays queued requests in order. A request is removed from the browser only
// after the server accepts it. Network/5xx/401 errors stop the run so it can be
// retried later; other 4xx responses are kept but flagged so they are not retried forever.
export async function flushQueue(
  send: (item: QueuedRequest) => Promise<Response>,
  store: QueueStore = getStore(),
): Promise<FlushResult> {
  const result: FlushResult = { synced: 0, failed: 0, remaining: 0 };
  const items = (await store.all()).filter((i) => !i.failed);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let res: Response;
    try {
      res = await send(item);
    } catch {
      result.remaining = items.length - i;
      break;
    }
    if (res.ok) {
      await store.remove(item.id);
      result.synced++;
    } else if (res.status >= 500 || res.status === 401) {
      result.remaining = items.length - i;
      break;
    } else {
      await store.put({ ...item, failed: true });
      result.failed++;
    }
  }
  return result;
}

let flushing: Promise<FlushResult> | undefined;

export function syncOfflineQueue(): Promise<FlushResult> {
  flushing ??= flushQueue((item) =>
    fetch(item.url, {
      method: item.method,
      headers: item.body !== undefined ? { "Content-Type": "application/json" } : {},
      body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
      credentials: "include",
    }),
  ).finally(() => {
    flushing = undefined;
    window.dispatchEvent(new Event("offline-queue-changed"));
  });
  return flushing;
}

export function offlineQueuedResponse(): Response {
  return new Response(JSON.stringify({ offlineQueued: true }), {
    status: 202,
    headers: { "Content-Type": "application/json" },
  });
}
