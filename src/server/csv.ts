// Bank CSV parsing: text in, rows with integer cents and a transaction identity out.
// Pure functions, no I/O. The merchant key and identity rules live only here.

/** Text like "-1,234.56", "$12" or "0.10" to integer cents; null when it isn't an amount. Never goes through a float. */
export function parseAmountCents(text: string): number | null {
  const m = /^([+-])?\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const whole = Number(m[2]!.replaceAll(",", ""));
  const frac = Number((m[3] ?? "").padEnd(2, "0"));
  const cents = whole * 100 + frac;
  return m[1] === "-" ? -cents : cents;
}

/** "YYYY-MM-DD" or "M/D/YYYY" to "YYYY-MM-DD"; null when it isn't a calendar date. */
export function parseDate(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const [y, mo, d] = iso ? [iso[1], iso[2], iso[3]] : us ? [us[3], us[1], us[2]] : [];
  if (y === undefined || mo === undefined || d === undefined) return null;
  const year = Number(y), month = Number(mo), day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Groups a merchant's transactions: upper-cased, digits and punctuation other than `*` removed, whitespace collapsed. */
export function merchantKey(description: string): string {
  return description.toUpperCase().replace(/[^A-Z*\s]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * The description as it counts for identity: only case and whitespace are ignored, so rows that
 * differ by a reference number stay distinct (merchantKey would merge them).
 */
export function normalizeDescription(description: string): string {
  return description.trim().replace(/\s+/g, " ").toUpperCase();
}

export type CsvRecord = { line: number; fields: string[] };

/**
 * RFC 4180 records: quoted fields may hold commas, doubled quotes and newlines; `\r\n` or `\n`.
 * `line` is the 1-based physical line the record starts on. Fully blank lines are skipped.
 * Throws a CsvLineError on an unterminated quote.
 */
export function parseCsvRecords(text: string): CsvRecord[] {
  const s = text.startsWith("﻿") ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRecord = () => {
    fields.push(field);
    if (fields.length > 1 || fields[0] !== "") records.push({ line: start, fields });
    fields = [];
    field = "";
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else { if (ch === "\n") line++; field += ch; }
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { fields.push(field); field = ""; }
    else if (ch === "\n") { endRecord(); line++; start = line; }
    else if (ch === "\r" && s[i + 1] === "\n") continue;
    else field += ch;
  }
  if (quoted) throw new CsvLineError(start, "unterminated quote");
  endRecord();
  return records;
}

export class CsvLineError extends Error {
  constructor(readonly line: number, message: string) { super(message); }
}

export type ParsedRow = {
  line: number;
  date: string;
  description: string;
  amountCents: number;
  merchantKey: string;
  identity: string;
};

export type CsvError = { line: number; message: string };

/**
 * A bank CSV with headers Date, Description and Amount (any order and case, extra columns ignored).
 * Every bad row is reported by line; any error means no rows.
 */
export function parseBankCsv(text: string): { ok: true; rows: ParsedRow[] } | { ok: false; errors: CsvError[] } {
  let records: CsvRecord[];
  try {
    records = parseCsvRecords(text);
  } catch (e) {
    if (e instanceof CsvLineError) return { ok: false, errors: [{ line: e.line, message: e.message }] };
    throw e;
  }
  const [header, ...data] = records;
  if (!header) return { ok: false, errors: [{ line: 1, message: "file is empty" }] };
  const names = header.fields.map((f) => f.trim().toLowerCase());
  const required = ["date", "description", "amount"] as const;
  const missing = required.filter((n) => !names.includes(n));
  if (missing.length) return { ok: false, errors: [{ line: header.line, message: `missing column(s): ${missing.join(", ")}` }] };
  const [di, ci, ai] = required.map((n) => names.indexOf(n)) as [number, number, number];

  const rows: ParsedRow[] = [];
  const errors: CsvError[] = [];
  const seen = new Map<string, number>();
  for (const { line, fields } of data) {
    if (fields.length !== names.length) {
      errors.push({ line, message: `expected ${names.length} fields, found ${fields.length}` });
      continue;
    }
    const date = parseDate(fields[di]!);
    const amountCents = parseAmountCents(fields[ai]!);
    const description = fields[ci]!.trim();
    if (date === null) errors.push({ line, message: `invalid date "${fields[di]}"` });
    if (amountCents === null) errors.push({ line, message: `invalid amount "${fields[ai]}"` });
    if (description === "") errors.push({ line, message: "empty description" });
    if (date === null || amountCents === null || description === "") continue;
    const base = `${date}|${amountCents}|${normalizeDescription(description)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    rows.push({ line, date, description, amountCents, merchantKey: merchantKey(description), identity: `${base}|${n}` });
  }
  return errors.length ? { ok: false, errors } : { ok: true, rows };
}
