import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { parseBankCsv } from "./csv";
import { countEvents, importTransactions, listTransactions, recordEvent } from "./db";

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
export function createApp(db: Database): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.text("ok"));
  app.get("/api/events/count", (c) => c.json(countEvents(db)));
  app.get("/api/transactions", (c) => c.json({ transactions: listTransactions(db) }));

  // One bank CSV, as the multipart field `file`. A file with any bad row saves nothing.
  app.post("/api/imports", async (c) => {
    const file = (await c.req.parseBody())["file"];
    if (!(file instanceof File)) return c.json({ errors: [{ line: 0, message: "no file uploaded" }] }, 400);
    const parsed = parseBankCsv(await file.text());
    if (!parsed.ok) return c.json({ errors: parsed.errors }, 400);
    const result = importTransactions(db, file.name, parsed.rows);
    try {
      recordEvent(db, "import_completed");
    } catch (e) {
      // The rows are saved; reporting failure would invite a retry. Log it instead.
      console.error("recording import_completed failed", e);
    }
    return c.json({ ...result, fileName: file.name });
  });
  return app;
}
