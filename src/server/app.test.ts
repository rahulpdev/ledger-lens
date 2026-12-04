import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp } from "./app";
import type { ParsedRow } from "./csv";
import { importTransactions, openDb, recordEvent } from "./db";

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-test-"));
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

test("health answers ok", async () => {
  const res = await createApp(db).request("/health");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});

test("events are counted by type, with zeros for types not seen", async () => {
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ import_completed: 0 });
  recordEvent(db, "import_completed");
  recordEvent(db, "import_completed");
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ import_completed: 2 });
});

test("stats prints the same format with no database at all", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: empty }, stdout: "pipe" });
    expect(p.stdout.toString().trim()).toBe("import_completed 0");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

function upload(name: string) {
  const form = new FormData();
  form.append("file", new File([readFileSync(join("fixtures", name), "utf8")], name, { type: "text/csv" }));
  return createApp(db).request("/api/imports", { method: "POST", body: form });
}

async function transactions(): Promise<{ date: string; description: string; amountCents: number }[]> {
  return ((await (await createApp(db).request("/api/transactions")).json()) as { transactions: [] }).transactions;
}

test("importing a CSV saves every row in cents, records the event, and survives a restart", async () => {
  const res = await upload("sample.csv");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ fileName: "sample.csv", newCount: 12, existingCount: 0 });
  const rows = await transactions();
  expect(rows).toHaveLength(12);
  expect(rows.find((r) => r.description === "Bank Interest")?.amountCents).toBe(10);
  expect(rows.find((r) => r.description === "Cashback Reward")?.amountCents).toBe(20);
  expect(rows.filter((r) => r.date === "2026-03-01" && r.description === "Corner Coffee #12")).toHaveLength(2);
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ import_completed: 1 });

  db.close();
  db = openDb(join(dir, "app.db"));
  expect(await transactions()).toEqual(rows);
});

test("importing the same file twice adds nothing and says so", async () => {
  await upload("sample.csv");
  const res = await upload("sample.csv");
  expect(await res.json()).toMatchObject({ newCount: 0, existingCount: 12 });
  expect(await transactions()).toHaveLength(12);
});

test("a malformed file is reported by line and saves nothing", async () => {
  const res = await upload("malformed.csv");
  expect(res.status).toBe(400);
  const { errors } = (await res.json()) as { errors: { line: number }[] };
  expect(errors.map((e) => e.line)).toEqual([4, 6]);
  expect(await transactions()).toEqual([]);
  expect(db.query("SELECT COUNT(*) AS n FROM imports").get()).toEqual({ n: 0 });
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ import_completed: 0 });
});

test("a request without a file is rejected", async () => {
  const res = await createApp(db).request("/api/imports", { method: "POST", body: new FormData() });
  expect(res.status).toBe(400);
});

test("a database failure part-way through an import saves nothing from that file", () => {
  const row = (description: unknown, identity: string) =>
    ({ line: 2, date: "2026-03-01", description, amountCents: 100, merchantKey: "X", identity }) as ParsedRow;
  // A Symbol can't be bound as a SQLite value, so the second insert throws after the first succeeded.
  expect(() => importTransactions(db, "f.csv", [row("ok", "a"), row(Symbol("bad"), "b")])).toThrow();
  expect(db.query("SELECT COUNT(*) AS n FROM transactions").get()).toEqual({ n: 0 });
  expect(db.query("SELECT COUNT(*) AS n FROM imports").get()).toEqual({ n: 0 });
});
