import { useEffect, useState, type FormEvent } from "react";
import { formatCents } from "./money";

type Transaction = { id: number; date: string; description: string; amountCents: number };
type LineError = { line: number; message: string };

// The first screen: import a bank CSV and see its transactions.
export function App() {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [status, setStatus] = useState("");
  const [errors, setErrors] = useState<LineError[]>([]);

  async function loadTransactions() {
    try {
      const res = await fetch("/api/transactions");
      if (!res.ok) throw new Error(`server answered ${res.status}`);
      setRows(((await res.json()) as { transactions: Transaction[] }).transactions);
    } catch (e) {
      setStatus(`Could not load transactions: ${(e as Error).message}`);
    }
  }

  useEffect(() => {
    void loadTransactions();
  }, []);

  async function onImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setErrors([]);
    setStatus("Importing...");
    try {
      const res = await fetch("/api/imports", { method: "POST", body: form });
      const body = await res.json();
      if (res.ok) {
        setStatus(`${body.newCount} new, ${body.existingCount} already there`);
        await loadTransactions();
      } else {
        setStatus("Nothing was imported from this file.");
        setErrors(body.errors ?? []);
      }
    } catch (e) {
      setStatus(`Import failed: ${(e as Error).message}`);
    }
  }

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 800, margin: "2rem auto", padding: "0 1rem" }}>
      <h1>Ledger Lens</h1>
      <form onSubmit={onImport} style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
        <label htmlFor="csv-file">Bank CSV</label>
        <input id="csv-file" name="file" type="file" accept=".csv,text/csv" required />
        <button type="submit">Import</button>
      </form>
      <div role="status">
        {status && <p>{status}</p>}
        {errors.length > 0 && (
          <ul>
            {errors.map((e) => (
              <li key={`${e.line}-${e.message}`}>{e.line > 0 ? `Line ${e.line}: ${e.message}` : e.message}</li>
            ))}
          </ul>
        )}
      </div>
      {rows.length === 0 ? (
        <p>No transactions yet</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left" }}>Date</th>
                <th style={{ textAlign: "left" }}>Description</th>
                <th style={{ textAlign: "right" }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} style={{ borderTop: "1px solid #ddd" }}>
                  <td style={{ whiteSpace: "nowrap", paddingRight: "0.75rem" }}>{t.date}</td>
                  <td style={{ overflowWrap: "anywhere" }}>{t.description}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", paddingLeft: "0.75rem" }}>
                    {formatCents(t.amountCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
