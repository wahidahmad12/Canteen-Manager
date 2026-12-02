import { pool } from "./db";
import { DATE_ENTRY_RATE_FIELDS, type RateClient } from "../shared/date-entry-rates";

type CatalogItem = { id: number; itemId: number; field: string; name: string; rate: number };
type CatalogClient = { id: number; key: string; name: string; items: CatalogItem[] };

const CLIENT_CATALOG: { key: RateClient; name: string }[] = [
  { key: "ubl", name: "United Breweries Ltd (UBL)" },
  { key: "unichem", name: "Unichem Laboratories Ltd" },
  { key: "cipla", name: "Cipla Limited" },
  { key: "hul", name: "Hindustan Unilever Limited (HUL)" },
  { key: "pec", name: "PEC Ventures Private Limited" },
];

function monthStart(value: string): string {
  return /^\d{4}-\d{2}$/.test(value) ? `${value}-01` : value.slice(0, 10);
}

function currentMonthStart(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

async function ensureClient(name: string): Promise<number> {
  const alias = name.includes("United Breweries") ? "%united breweries%"
    : name.includes("Unichem") ? "%unichem%"
    : name.includes("Cipla") ? "%cipla%"
    : name.includes("Hindustan Unilever") ? "%hindustan unilever%"
    : "%pec ventures%";
  const [rows]: any = await pool.query(
    "SELECT id FROM client_names WHERE LOWER(name) = LOWER(?) OR LOWER(name) LIKE ? LIMIT 1",
    [name, alias],
  );
  if (rows[0]) return Number(rows[0].id);
  const [result]: any = await pool.execute("INSERT INTO client_names (name) VALUES (?)", [name]);
  return Number(result.insertId);
}

async function ensureItem(name: string, rate: number): Promise<number> {
  const [rows]: any = await pool.query("SELECT id FROM item_master WHERE item_name = ? LIMIT 1", [name]);
  if (rows[0]) return Number(rows[0].id);
  const [result]: any = await pool.execute(
    "INSERT INTO item_master (item_name, uom, rate, item_type, item_category) VALUES (?, 'Plate', ?, 'rate', 'Date Entry')",
    [name, rate],
  );
  return Number(result.insertId);
}

async function ensureCatalog(): Promise<CatalogClient[]> {
  const catalog: CatalogClient[] = [];
  for (const client of CLIENT_CATALOG) {
    const clientId = await ensureClient(client.name);
    const items: CatalogItem[] = [];
    for (const item of DATE_ENTRY_RATE_FIELDS[client.key]) {
      const itemId = await ensureItem(item.name, item.rate);
      items.push({ id: itemId, itemId, field: item.field, name: item.name, rate: item.rate });
    }
    catalog.push({ id: clientId, key: client.key, name: client.name, items });
  }
  const [customRows]: any = await pool.query(
    `SELECT c.id AS clientId, c.name AS clientName, f.id AS fieldId, f.label, f.rate
     FROM client_names c
     JOIN client_form_fields f ON f.client_id = c.id AND f.active = 1
     WHERE LOWER(c.name) NOT LIKE '%united breweries%'
       AND LOWER(c.name) NOT LIKE '%unichem%'
       AND LOWER(c.name) NOT LIKE '%cipla%'
       AND LOWER(c.name) NOT LIKE '%hindustan unilever%'
       AND LOWER(c.name) NOT LIKE '%pec ventures%'
     ORDER BY c.name, f.id`,
  );
  const customByClient = new Map<number, CatalogClient>();
  for (const row of customRows) {
    const client: CatalogClient = customByClient.get(Number(row.clientId)) ?? {
      id: Number(row.clientId),
      key: `custom_${row.clientId}`,
      name: row.clientName,
      items: [],
    };
    const itemName = `Custom Field ${row.fieldId}: ${row.label}`;
    const itemId = await ensureItem(itemName, Number(row.rate) || 0);
    client.items.push({ id: itemId, itemId, field: `field_${row.fieldId}`, name: row.label, rate: Number(row.rate) || 0 });
    customByClient.set(client.id, client);
  }
  catalog.push(...Array.from(customByClient.values()));
  return catalog;
}

async function insertIfMissing(clientId: number, itemId: number, rate: number, effectiveFrom: string): Promise<void> {
  await pool.execute(
    `INSERT INTO client_item_rate_history (client_id, item_id, rate, effective_from)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE id = id`,
    [clientId, itemId, rate, effectiveFrom],
  );
}

export async function seedRateHistory(): Promise<void> {
  const catalog = await ensureCatalog();
  for (const client of catalog) {
    for (const item of client.items) {
      await insertIfMissing(client.id, item.itemId, item.rate, "2000-01-01");
    }
  }

  const [legacyRows]: any = await pool.query(
    `SELECT client, item, rate, month, year
     FROM date_entry_rate_changes
     ORDER BY year, month, id`,
  );
  for (const row of legacyRows) {
    const client = catalog.find(entry => entry.key === row.client);
    const item = client?.items.find(entry => entry.field === row.item);
    if (client && item) {
      await insertIfMissing(client.id, item.itemId, Number(row.rate), `${row.year}-${String(row.month).padStart(2, "0")}-01`);
    }
  }
}

export async function getRateForDate(clientId: number, itemId: number, date: string): Promise<number> {
  const [rows]: any = await pool.query(
    `SELECT h.rate, i.rate AS base_rate
     FROM item_master i
     LEFT JOIN client_item_rate_history h
       ON h.item_id = i.id AND h.client_id = ? AND h.effective_from = (
         SELECT MAX(h2.effective_from)
         FROM client_item_rate_history h2
         WHERE h2.client_id = ? AND h2.item_id = i.id AND h2.effective_from <= ?
       )
     WHERE i.id = ?
     LIMIT 1`,
    [clientId, clientId, date.slice(0, 10), itemId],
  );
  return Number(rows[0]?.rate ?? rows[0]?.base_rate ?? 0);
}

export async function getCurrentRates(month: string) {
  const effectiveFrom = monthStart(month);
  const catalog = await ensureCatalog();
  const result = [];
  for (const client of catalog) {
    const items = [];
    for (const item of client.items) {
      const [rows]: any = await pool.query(
        `SELECT rate FROM client_item_rate_history
         WHERE client_id = ? AND item_id = ? AND effective_from <= ?
         ORDER BY effective_from DESC LIMIT 1`,
        [client.id, item.itemId, effectiveFrom],
      );
      items.push({
        itemId: item.itemId,
        field: item.field,
        name: item.name,
        rate: Number(rows[0]?.rate ?? item.rate),
      });
    }
    result.push({ clientId: client.id, key: client.key, name: client.name, items });
  }
  return result;
}

export async function getRateHistory(clientId: number) {
  const [rows]: any = await pool.query(
    `SELECT h.id, h.client_id AS clientId, h.item_id AS itemId, i.item_name AS itemName,
            h.rate, h.effective_from AS effectiveFrom, h.created_at AS createdAt
     FROM client_item_rate_history h
     JOIN item_master i ON i.id = h.item_id
     WHERE h.client_id = ?
     ORDER BY i.item_name, h.effective_from`,
    [clientId],
  );
  const previous = new Map<number, number>();
  return rows.map((row: any) => {
    const oldRate = previous.get(Number(row.itemId)) ?? null;
    previous.set(Number(row.itemId), Number(row.rate));
    return {
      ...row,
      oldRate,
      newRate: Number(row.rate),
      rate: Number(row.rate),
    };
  }).reverse();
}

export async function bulkUpdateRates(
  effectiveFromValue: string,
  changes: { clientId: number; itemId: number; rate: number }[],
): Promise<void> {
  const effectiveFrom = monthStart(effectiveFromValue);
  if (effectiveFrom < currentMonthStart()) {
    throw new Error("Rates cannot be updated for a previous month");
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const change of changes) {
      await connection.execute(
        `INSERT INTO client_item_rate_history (client_id, item_id, rate, effective_from)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE rate = VALUES(rate), created_at = CURRENT_TIMESTAMP`,
        [change.clientId, change.itemId, change.rate, effectiveFrom],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
