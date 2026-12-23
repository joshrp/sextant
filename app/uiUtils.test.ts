import { describe, expect, test } from "vitest";
import { formatNumber } from "./uiUtils";

describe("formatNumber", () => {
  test("rounds both ends of an edge the same way despite solver and float noise", () => {
    // 10 maintenance III makes 0.225 iron scrap: the depot's end, then the arc furnace's
    expect(formatNumber(5.4 * 0.0416667)).toBe("0.23 ");
    expect(formatNumber(48 * 0.0046875)).toBe("0.23 ");
  });

  test("keeps every digit of large numbers", () => {
    expect(formatNumber(1234567)).toBe((1234567).toLocaleString("en-GB") + " ");
  });
});
