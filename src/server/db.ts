import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ParsedRow } from "./csv";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so both import this list instead of typing the strings.
export const EVENT_TYPES = ["import_completed"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// One SQLite file holds the app's data. Tables are created here, and schema changes
// are additive: add a table or a column, never drop or rename one.
export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    new_count INTEGER NOT NULL,
    existing_count INTEGER NOT NULL
  );`);
  // identity is UNIQUE: it is the duplicate check every import goes through.
  db.exec(`CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    import_id INTEGER NOT NULL REFERENCES imports(id),
    date TEXT NOT NULL,
    description TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    merchant_key TEXT NOT NULL,
    identity TEXT NOT NULL UNIQUE
  );`);
  return db;
}

export function recordEvent(db: Database, type: EventType, at = new Date()): void {
  db.query("INSERT INTO events (type, at) VALUES (?, ?)").run(type, at.toISOString());
}

/** How many events of each type were recorded. Types with none still appear, with 0. */
export function countEvents(db: Database): Record<EventType, number> {
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const rows = db.query("SELECT type, COUNT(*) AS n FROM events GROUP BY type").all() as { type: string; n: number }[];
  for (const row of rows) {
    if ((EVENT_TYPES as readonly string[]).includes(row.type)) counts[row.type as EventType] = row.n;
  }
  return counts;
}

export type ImportResult = { importId: number; newCount: number; existingCount: number };

/** Saves one file's rows in one database transaction; rows whose identity is already stored are skipped. */
export function importTransactions(db: Database, fileName: string, rows: ParsedRow[], at = new Date()): ImportResult {
  return db.transaction(() => {
    const importId = Number(
      db.query("INSERT INTO imports (file_name, imported_at, new_count, existing_count) VALUES (?, ?, 0, 0)").run(fileName, at.toISOString())
        .lastInsertRowid,
    );
    const insert = db.query(
      "INSERT OR IGNORE INTO transactions (import_id, date, description, amount_cents, merchant_key, identity) VALUES (?, ?, ?, ?, ?, ?)",
    );
    let newCount = 0;
    for (const r of rows) newCount += insert.run(importId, r.date, r.description, r.amountCents, r.merchantKey, r.identity).changes;
    const existingCount = rows.length - newCount;
    db.query("UPDATE imports SET new_count = ?, existing_count = ? WHERE id = ?").run(newCount, existingCount, importId);
    return { importId, newCount, existingCount };
  })();
}

export type TransactionView = { id: number; date: string; description: string; amountCents: number };

export function listTransactions(db: Database): TransactionView[] {
  return db
    .query("SELECT id, date, description, amount_cents AS amountCents FROM transactions ORDER BY date DESC, id ASC")
    .all() as TransactionView[];
}
