import { describe, expect, test } from "vitest";
import type { ProductId, RecipeId, RecipeSerialized } from "~/factory/graph/loadJsonData";
import type { RecyclablesMaterial } from "~/factory/graph/recyclables";
import { traceRecyclableContent, type TraceOptions } from "./recyclableContent";

const id = (s: string) => s as ProductId;

/** A recipe from `[product, quantity]` pairs. */
const recipe = (
  name: string,
  inputs: [string, number][],
  outputs: [string, number][],
  type: RecipeSerialized["type"] = "recipe",
) => ({
  id: name as RecipeId,
  type,
  machine: "Machine",
  inputs: inputs.map(([p, quantity]) => ({ id: id(p), quantity })),
  outputs: outputs.map(([p, quantity]) => ({ id: id(p), quantity })),
}) as RecipeSerialized;

const options: TraceOptions = {
  scrap: new Map<ProductId, RecyclablesMaterial>([[id("IronScrap"), "iron"], [id("BrokenGlass"), "glass"]]),
  fixed: new Map([
    [id("Iron"), { id: id("IronScrap"), quantity: 1 }],
    [id("Steel"), { id: id("IronScrap"), quantity: 2 }],
    [id("Glass"), { id: id("BrokenGlass"), quantity: 1 }],
    [id("Wood"), { id: id("Wood"), quantity: 1 }],
  ]),
  untracked: new Set([id("Exhaust"), id("Acid"), id("BlanketFuel")]),
  skipInputs: new Set([id("IronScrap"), id("BrokenGlass"), id("Recyclables")]),
};

const trace = (products: string[], recipes: RecipeSerialized[], opts = options) =>
  traceRecyclableContent(products.map(id), recipes, opts);

describe("traceRecyclableContent", () => {
  test("follows a chain of recipes down to products with a fixed content", () => {
    const { content, warnings } = trace(["Goods"], [
      recipe("Parts", [["Steel", 24], ["Oil", 5]], [["Parts", 48]]),
      recipe("Goods", [["Parts", 2], ["Glass", 1]], [["Goods", 1]]),
    ]);
    expect(content.get(id("Goods"))).toEqual({ iron: 2, glass: 1 });
    expect(warnings).toEqual([]);
  });

  test("doesn't trace the recipes of a product with a fixed content", () => {
    const { content } = trace(["Steel"], [
      recipe("Smelt", [["IronOre", 2]], [["MoltenIron", 2]]),
      recipe("Steel", [["MoltenIron", 1], ["Glass", 5]], [["Steel", 1]]),
    ]);
    expect(content.get(id("Steel"))).toEqual({ iron: 2 });
  });

  test("a fixed content that isn't scrap isn't recyclable", () => {
    const { content } = trace(["Furniture"], [recipe("Furniture", [["Wood", 4], ["Iron", 1]], [["Furniture", 1]])]);
    expect(content.get(id("Furniture"))).toEqual({ iron: 1 });
  });

  test("leaves out products with no content", () => {
    const { content } = trace(["Plastic", "Ore"], [recipe("Plastic", [["Oil", 2]], [["Plastic", 1]])]);
    expect(content.size).toBe(0);
  });

  test("molten products made from ore hold nothing", () => {
    const { content } = trace(["FissionProduct"], [
      recipe("SmeltGlass", [["GlassMix", 2]], [["MoltenGlass", 2], ["Exhaust", 1]]),
      recipe("Reprocess", [["SpentFuel", 2], ["Acid", 2], ["MoltenGlass", 2]], [["BlanketFuel", 2], ["FissionProduct", 2]]),
    ], { ...options, fixed: new Map([...options.fixed, [id("SpentFuel"), { id: id("IronScrap"), quantity: 0.5 }]]) });
    expect(content.get(id("FissionProduct"))).toEqual({ iron: 0.5 });
  });

  test("shares the content between the tracked outputs by quantity", () => {
    const { content } = trace(["Parts", "Shavings"], [
      recipe("Parts", [["Steel", 3]], [["Parts", 2], ["Shavings", 1], ["Exhaust", 10]]),
    ]);
    expect(content.get(id("Parts"))).toEqual({ iron: 2 });
    expect(content.get(id("Shavings"))).toEqual({ iron: 2 });
  });

  test("uses the recipe with the least content, and warns", () => {
    const { content, warnings } = trace(["Parts"], [
      recipe("FromIron", [["Iron", 5]], [["Parts", 4]]),
      recipe("FromSteel", [["Steel", 1]], [["Parts", 2]]),
    ]);
    expect(content.get(id("Parts"))).toEqual({ iron: 1 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("FromSteel");
    expect(warnings[0]).toContain("FromIron (iron 1.25)");
  });

  test("ignores recipes that aren't production, or that use scrap or recyclables", () => {
    const { content, warnings } = trace(["Parts"], [
      recipe("Parts", [["Steel", 1]], [["Parts", 2]]),
      recipe("Contract", [["Money", 1]], [["Parts", 1]], "contract"),
      recipe("Balancer", [["Parts", 1]], [["Parts", 1]], "balancer"),
      recipe("FromScrap", [["IronScrap", 1]], [["Parts", 1]]),
    ]);
    expect(content.get(id("Parts"))).toEqual({ iron: 1 });
    expect(warnings).toEqual([]);
  });

  test("ignores a recipe that stands for a chain of others", () => {
    const chain = [
      recipe("Stage1", [["Steel", 1]], [["Half", 1]]),
      recipe("Stage2", [["Half", 1], ["Iron", 1]], [["Chip", 1]]),
    ];
    // Different totals, so it would show up as a choice if it were traced
    const line = { ...recipe("Line", [["Steel", 5]], [["Chip", 1]]), combines: chain.map(r => r.id) };
    const result = trace(["Chip"], [line, ...chain]);
    expect(result.content.get(id("Chip"))).toEqual({ iron: 3 });
    expect(result.choices.size).toBe(0);
  });

  test("skips a recipe that loops back to the product being traced", () => {
    const { content } = trace(["Catalyst"], [
      recipe("Make", [["Iron", 1]], [["Catalyst", 1]]),
      recipe("Regenerate", [["SpentCatalyst", 1]], [["Catalyst", 1]]),
      recipe("Spend", [["Catalyst", 1]], [["SpentCatalyst", 1]]),
    ]);
    expect(content.get(id("Catalyst"))).toEqual({ iron: 1 });
  });

  describe("products made several ways", () => {
    const parts = [
      recipe("FromIron", [["Iron", 5]], [["Parts", 4]]),
      { ...recipe("FromSteel", [["Steel", 1]], [["Parts", 2]]), tiersLink: "steel" },
      { ...recipe("FromSteelT2", [["Steel", 2]], [["Parts", 4]]), tiersLink: "steel" },
      recipe("Goods", [["Parts", 2]], [["Goods", 1]]),
    ];

    test("are a choice, with each recipe's tiers as one option, least content first", () => {
      const { choices } = trace(["Goods"], parts);
      expect([...choices.keys()]).toEqual([id("Parts")]);
      expect(choices.get(id("Parts"))).toEqual([
        { id: "FromSteel", recipes: ["FromSteel", "FromSteelT2"], content: { iron: 1 } },
        { id: "FromIron", recipes: ["FromIron"], content: { iron: 1.25 } },
      ]);
    });

    test("hold the mix of their options, and so does everything made from them", () => {
      const { content, warnings } = trace(["Parts", "Goods"], parts, { ...options, mix: { [id("Parts")]: { FromSteel: 3, FromIron: 1 } } });
      expect(content.get(id("Parts"))).toEqual({ iron: 1.0625 });
      expect(content.get(id("Goods"))).toEqual({ iron: 2.125 });
      expect(warnings).toEqual([]);
    });

    test("use the least content when the mix has no share for any option", () => {
      const { content, warnings } = trace(["Parts"], parts, { ...options, mix: { [id("Parts")]: { Gone: 1, FromIron: 0 } } });
      expect(content.get(id("Parts"))).toEqual({ iron: 1 });
      expect(warnings).toHaveLength(1);
    });

    test("aren't a choice when every recipe gives the same content", () => {
      const { choices } = trace(["Parts"], [
        recipe("A", [["Steel", 1]], [["Parts", 2]]),
        recipe("B", [["Iron", 2]], [["Parts", 2]]),
      ]);
      expect(choices.size).toBe(0);
    });
  });
});
