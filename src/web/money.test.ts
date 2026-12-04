import { expect, test } from "bun:test";
import { formatCents } from "./money";

test("cents are shown with a $, two decimals and thousands separators", () => {
  expect(formatCents(10)).toBe("$0.10");
  expect(formatCents(0)).toBe("$0.00");
  expect(formatCents(-123456)).toBe("-$1,234.56");
  expect(formatCents(250000)).toBe("$2,500.00");
});
