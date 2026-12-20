import { describe, expect, test } from "vitest";
import Big from "big.js";
import { loadData, type ProductId } from "./loadJsonData";
import { affectedBy, contentFor, recyclingChoices } from "./recyclingMix";
import { scrapFromInputs } from "./recyclables";

const { products } = loadData();
const product = (id: string) => products.get(id as ProductId)!;
const mechParts = product("Product_MechanicalParts");
const labEquipment = product("Product_LabEquipment");
const [steelOption, ironOption] = mechParts.recyclingOptions!;

describe("contentFor", () => {
  test("mechanical parts are a choice between steel and iron, in the game data", () => {
    expect(mechParts.recyclingOptions!.map(o => o.content)).toEqual([{ iron: 1 }, { iron: 1.25 }]);
  });

  test("without a mix it's the content stored on the product", () => {
    expect(contentFor(undefined)(labEquipment)).toBe(labEquipment.recyclableContent);
    expect(contentFor({ Product_MechanicalParts: { [ironOption.id]: 0 } })(labEquipment)).toBe(labEquipment.recyclableContent);
  });

  test("a mix changes the product and everything made from it", () => {
    const allIron = contentFor({ Product_MechanicalParts: { [ironOption.id]: 1 } });
    expect(allIron(mechParts)).toEqual({ iron: 1.25 });
    // Lab equipment is 8 mechanical parts and 4 electronics per 12
    expect(allIron(labEquipment)?.iron).toBeCloseTo(8 * 1.25 / 12, 9);
    expect(allIron(labEquipment)?.copper).toBe(labEquipment.recyclableContent?.copper);

    const quarterIron = contentFor({ Product_MechanicalParts: { [steelOption.id]: 75, [ironOption.id]: 25 } });
    expect(quarterIron(mechParts)).toEqual({ iron: 1.0625 });
  });

  test("feeds the scrap a recycling recipe makes", () => {
    const inputs = [{ product: labEquipment, rate: Big(12) }];
    const steel = scrapFromInputs(inputs, 0.6);
    const iron = scrapFromInputs(inputs, 0.6, contentFor({ Product_MechanicalParts: { [ironOption.id]: 1 } }));
    expect(steel.iron?.toNumber()).toBeCloseTo(12 * 8 / 12 * 0.6, 9);
    expect(iron.iron?.toNumber()).toBeCloseTo(12 * 8 * 1.25 / 12 * 0.6, 9);
  });
});

describe("affectedBy", () => {
  test("lists what recycles differently with the product's options", () => {
    const affected = affectedBy("Product_MechanicalParts" as ProductId);
    expect(affected).toContain("Product_MechanicalParts");
    expect(affected).toContain("Product_LabEquipment");
    expect(affected).not.toContain("Product_HouseholdGoods");
  });
});

describe("recyclingChoices", () => {
  test("makes one choice of the microchip stages made on the same machines", () => {
    const choices = recyclingChoices();
    const chips = choices.find(c => c.products.includes("Product_MicrochipsStage1C" as ProductId));
    expect(chips?.products).toEqual(["Product_MicrochipsStage1C", "Product_MicrochipsStage2C"]);
    // Each option is the same machine for both stages
    for (const ids of chips!.options) {
      const machines = ids.map(id => id.split("@")[1]);
      expect(new Set(machines).size).toBe(1);
    }
    expect(choices.find(c => c.products.includes("Product_MechanicalParts" as ProductId))?.products)
      .toEqual(["Product_MechanicalParts"]);
    expect(choices).toHaveLength(3);
  });
});
