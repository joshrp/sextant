import { describe, expect, test } from "vitest";
import { loadData } from "./factory/graph/loadJsonData";
import { formatNumber, getAllIcons, machineIcon } from "./uiUtils";

const { products, machines } = loadData();

describe("machine icons", () => {
  test("a microchip line shows the real machine's icon", () => {
    expect(machineIcon(machines.get("MicrochipLineT2")!)).toMatch(/\/assets\/buildings\/MicrochipMachineT2\.png$/);
  });

  test("the icon chooser lists each machine icon once", () => {
    const paths = getAllIcons(products, machines).filter(i => i.category === "machine").map(i => i.path);
    expect(paths.filter(p => p.endsWith("/MicrochipMachineT2.png"))).toHaveLength(1);
  });
});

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
