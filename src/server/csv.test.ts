import { expect, test } from "bun:test";
import { merchantKey, parseAmountCents, parseBankCsv, parseCsvRecords, parseDate } from "./csv";

test("amounts parse straight to integer cents: negative, decimal and thousands-separated", () => {
  expect(parseAmountCents("0.10")).toBe(10);
  expect(parseAmountCents("0.20")).toBe(20);
  expect(parseAmountCents("-1,234.56")).toBe(-123456);
  expect(parseAmountCents("1,234,567.8")).toBe(123456780);
  expect(parseAmountCents("$12")).toBe(1200);
  expect(parseAmountCents("+3.5")).toBe(350);
  expect(parseAmountCents("-0.01")).toBe(-1);
  expect(parseAmountCents(" 42.00 ")).toBe(4200);
});

test("text that isn't an amount is rejected", () => {
  for (const bad of ["", "abc", "12.345", ".5", "1,23", "12,34.00", "1.2.3", "(12.34)", "--1"]) {
    expect(parseAmountCents(bad)).toBeNull();
  }
});

test("dates are read as YYYY-MM-DD or MM/DD/YYYY, and must be on the calendar", () => {
  expect(parseDate("2026-03-05")).toBe("2026-03-05");
  expect(parseDate("03/05/2026")).toBe("2026-03-05");
  expect(parseDate("3/5/2026")).toBe("2026-03-05");
  expect(parseDate("02/29/2024")).toBe("2024-02-29");
  for (const bad of ["02/29/2026", "02/30/2026", "2026-13-01", "2026-04-31", "02/29/1900", "05-03-2026", "2026/03/05", ""]) {
    expect(parseDate(bad)).toBeNull();
  }
});

test("merchant key drops digits and punctuation except *, and collapses whitespace", () => {
  expect(merchantKey("Amazon.com*AB12CD  Seattle WA 98109")).toBe("AMAZONCOM*ABCD SEATTLE WA");
  expect(merchantKey("  sq *coffee   bar #123 ")).toBe("SQ *COFFEE BAR");
});

test("records handle quoted commas, doubled quotes, CRLF and a BOM", () => {
  const text = '﻿a,b\r\n"x, y","say ""hi"""\r\n';
  expect(parseCsvRecords(text)).toEqual([
    { line: 1, fields: ["a", "b"] },
    { line: 2, fields: ["x, y", 'say "hi"'] },
  ]);
});

test("identity numbers identical rows on a date in file order", () => {
  const r = parseBankCsv("Date,Description,Amount\n2026-03-01,Coffee,-3.50\n03/01/2026,coffee ,-3.50\n2026-03-02,Coffee,-3.50\n");
  if (!r.ok) throw new Error("expected ok");
  expect(r.rows.map((x) => x.identity)).toEqual([
    "2026-03-01|-350|COFFEE|1",
    "2026-03-01|-350|COFFEE|2",
    "2026-03-02|-350|COFFEE|1",
  ]);
});

test("headers are found in any order and case, extra columns ignored", () => {
  const r = parseBankCsv("amount, DATE ,Memo,Description\n-1.00,2026-03-01,x,Shop\n");
  expect(r).toEqual({
    ok: true,
    rows: [{ line: 2, date: "2026-03-01", description: "Shop", amountCents: -100, merchantKey: "SHOP", identity: "2026-03-01|-100|SHOP|1" }],
  });
});

test("every bad row is reported by its physical line, and none are returned", () => {
  const text = [
    "Date,Description,Amount",
    "2026-03-01,Fine,1.00",
    "",
    "2026-03-02,Bad amount,abc",
    '2026-03-03,"two',
    'lines",1.00',
    "13/01/2026,Bad date,1.00",
    "2026-03-04,Too,many,fields",
    "2026-03-05, ,1.00",
  ].join("\n");
  expect(parseBankCsv(text)).toEqual({
    ok: false,
    errors: [
      { line: 4, message: 'invalid amount "abc"' },
      { line: 7, message: 'invalid date "13/01/2026"' },
      { line: 8, message: "expected 3 fields, found 4" },
      { line: 9, message: "empty description" },
    ],
  });
});

test("missing columns, empty files and unterminated quotes are errors", () => {
  expect(parseBankCsv("Date,Amount\n")).toEqual({ ok: false, errors: [{ line: 1, message: "missing column(s): description" }] });
  expect(parseBankCsv("")).toEqual({ ok: false, errors: [{ line: 1, message: "file is empty" }] });
  expect(parseBankCsv('Date,Description,Amount\n2026-03-01,"open,1.00\n')).toEqual({ ok: false, errors: [{ line: 2, message: "unterminated quote" }] });
  expect(parseBankCsv("Date,Description,Amount\n")).toEqual({ ok: true, rows: [] });
});
