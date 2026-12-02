import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { pool } from "./db";
import { PEC_RATE_KEYS, resolvePecRates, type PecRateKey } from "../shared/pec-rate-history";

const columns: Record<PecRateKey, string> = {
  redLabel: "red_label", tataTea: "tata_tea", coffee: "coffee", sugar: "sugar",
  ginger: "ginger", biscuit: "biscuit", teaCup: "tea_cup", greenElaychi: "green_elaychi",
  greenTea: "green_tea", blackSalt: "black_salt", milk: "milk",
};

async function readRates(conn: PoolConnection, month: number, year: number) {
  const [snapshots] = await conn.query<RowDataPacket[]>(
    "SELECT * FROM pec_ventures_rates WHERE (month = ? AND year = ?) OR (month = 0 AND year = 0)",
    [month, year],
  );
  const convert = (row: RowDataPacket | undefined) => row
    ? Object.fromEntries(PEC_RATE_KEYS.map(key => [key, row[columns[key]]])) as Record<PecRateKey, number>
    : null;
  const snapshot = convert(snapshots.find(row => row.month === month && row.year === year));
  const baseline = convert(snapshots.find(row => row.month === 0 && row.year === 0));
  const [changes] = await conn.query<RowDataPacket[]>(
    "SELECT item, rate, month, year FROM pec_ventures_rate_changes WHERE year < ? OR (year = ? AND month <= ?)",
    [year, year, month],
  );
  return { snapshot, effective: snapshot ?? resolvePecRates(baseline, changes as { item: string; rate: unknown; month: number; year: number }[], month, year) };
}

export async function getPecRates(month: number, year: number) {
  const conn = await pool.getConnection();
  try { return await readRates(conn, month, year); } finally { conn.release(); }
}

async function withRateLock<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("INSERT INTO pec_ventures_rate_lock (id) VALUES (1) ON DUPLICATE KEY UPDATE id = id");
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }
}

export async function setPecRates(month: number, year: number, changes: Partial<Record<PecRateKey, number>>) {
  return withRateLock(async conn => {
    const current = await readRates(conn, month, year);
    if (current.snapshot) return false;
    const [existingMonths] = await conn.query<RowDataPacket[]>(
      `SELECT DISTINCT e.month, e.year FROM pec_ventures_entries e
       LEFT JOIN pec_ventures_rates r ON r.month = e.month AND r.year = e.year
       WHERE r.id IS NULL AND (e.year > ? OR (e.year = ? AND e.month >= ?))`,
      [year, year, month],
    );
    if (existingMonths.some(row => row.month === month && row.year === year)) return false;
    for (const row of existingMonths) {
      await insertSnapshot(conn, row.month, row.year, (await readRates(conn, row.month, row.year)).effective);
    }
    for (const key of PEC_RATE_KEYS) {
      if (changes[key] === undefined) continue;
      await conn.query(
        "INSERT INTO pec_ventures_rate_changes (month, year, item, rate) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE rate = VALUES(rate)",
        [month, year, key, changes[key]],
      );
    }
    return true;
  });
}

async function insertSnapshot(conn: PoolConnection, month: number, year: number, rates: Record<PecRateKey, number>) {
  const names = PEC_RATE_KEYS.map(key => columns[key]).join(", ");
  const placeholders = PEC_RATE_KEYS.map(() => "?").join(", ");
  await conn.query(
    `INSERT INTO pec_ventures_rates (month, year, ${names}) VALUES (?, ?, ${placeholders})`,
    [month, year, ...PEC_RATE_KEYS.map(key => rates[key])],
  );
}

export async function ensurePecRates(month: number, year: number) {
  return withRateLock(async conn => {
    const current = await readRates(conn, month, year);
    if (!current.snapshot) {
      await insertSnapshot(conn, month, year, current.effective);
    }
    return current.effective;
  });
}
