import { parseData, ProductId, type GameData, type RecipeId } from "~/factory/graph/loadJsonData";
import { getDataFromRaw, writeRawData } from "./reformat";

import { beforeAll, describe, expect, test } from 'vitest';

describe("Check refomatted data", () => {
  let allData: Awaited<ReturnType<typeof getDataFromRaw>>;
  beforeAll(async () => {
    allData = await getDataFromRaw();
    writeRawData(allData, "./data_test.json");
  });

  test("Load product data", () => {
    const products = allData.products;
    expect(products).toBeDefined();
    expect(products.size).toBeGreaterThan(0);
    expect(products.get("Product_Virtual_MaintenanceT2" as ProductId)).toBeDefined();
    expect(products.get("Product_Virtual_MaintenanceT2" as ProductId)?.name).toBe("Maintenance II");
    expect(products.get("Product_Virtual_MaintenanceT2" as ProductId)?.icon).toBe("maintenance2.png");
  });

  test("Load machine & recipe data", () => {
    const { machines } = allData;
    const assembler2 = machines.get("AssemblyRoboticT1");
    expect(assembler2).toBeDefined();
    expect(assembler2?.name).toBe("Assembly IV");
    expect(assembler2?.workers).toBe(2);
    expect(assembler2?.maintenance_cost?.id).toBe("Product_Virtual_MaintenanceT2");
    expect(assembler2?.maintenance_cost?.quantity).toBe(4);
    
  });
  //   [ 134, 134, 134 ],
  // [ 58, 123, 58 ],

  test("All recipes with a link ID should have the same input and output products", () => {
    const { recipes } = allData;
    const linkIdMap = new Map<string, { inputs: Set<string>, outputs: Set<string> }>();

    // Strip rocket-tier suffix (T1/T2) when comparing tier-linked Launch recipes.
    // Launch_X_T1 takes Product_RocketT1, Launch_X_T2 takes Product_RocketT2; everything
    // else (cargo, fuel set, _AtStation output) matches. Treating RocketT* as equivalent
    // preserves the tier-link UX without faking input identity.
    const normalize = (id: string) => id.replace(/^Product_RocketT\d+$/, "Product_Rocket");

    for (const recipe of recipes.values()) {
      if (recipe.tiersLink) {
        if (!linkIdMap.has(recipe.tiersLink)) {
          linkIdMap.set(recipe.tiersLink, {
            inputs: new Set(recipe.inputs.map(i => normalize(i.id))),
            outputs: new Set(recipe.outputs.map(o => normalize(o.id))),
          });
        } else {
          const { inputs, outputs } = linkIdMap.get(recipe.tiersLink)!;
          expect(new Set(recipe.inputs.map(i => normalize(i.id))), `checking inputs for ${recipe.id}`).toEqual(inputs);
          expect(new Set(recipe.outputs.map(o => normalize(o.id))), `checking outputs for ${recipe.id}`).toEqual(outputs);
        }
      }
    }
    expect(linkIdMap.size).toBeLessThan(recipes.size / 2);
  })

  test("Tier ladders (tierUp/tierDown) are consistent and ordered low→high", () => {
    const { recipes } = allData;
    const outputMagnitude = (r: { outputs: { quantity: number }[] }) =>
      r.outputs.reduce((sum, o) => sum + o.quantity, 0);

    let linkedCount = 0;
    for (const recipe of recipes.values()) {
      // Neighbours only exist for tier-linked recipes.
      if (recipe.tierUp || recipe.tierDown) {
        linkedCount++;
        expect(recipe.tiersLink, `${recipe.id} has a tiersLink`).toBeDefined();
      }
      if (recipe.tierUp) {
        const up = recipes.get(recipe.tierUp);
        expect(up, `tierUp ${recipe.tierUp} of ${recipe.id} exists`).toBeDefined();
        // Reciprocal link, same group + type, and up is the faster (higher-throughput) tier.
        expect(up!.tierDown, `${recipe.tierUp}.tierDown points back to ${recipe.id}`).toBe(recipe.id);
        expect(up!.tiersLink).toBe(recipe.tiersLink);
        expect(up!.type).toBe(recipe.type);
        expect(outputMagnitude(up!)).toBeGreaterThanOrEqual(outputMagnitude(recipe));
        // Switching a node between tiers keeps its connections, so they must have the same products
        const productIds = (items: { id: string }[]) => items.map(i => i.id).sort();
        expect(productIds(up!.inputs), `${recipe.id} and ${recipe.tierUp} inputs`).toEqual(productIds(recipe.inputs));
        expect(productIds(up!.outputs), `${recipe.id} and ${recipe.tierUp} outputs`).toEqual(productIds(recipe.outputs));
      }
      if (recipe.tierDown) {
        const down = recipes.get(recipe.tierDown);
        expect(down, `tierDown ${recipe.tierDown} of ${recipe.id} exists`).toBeDefined();
        expect(down!.tierUp).toBe(recipe.id);
      }
    }
    expect(linkedCount).toBeGreaterThan(0);

    // Known two-rung ladder: TurbineHighPress (slow) → TurbineHighPressT2 (fast).
    const slow = recipes.get("TurbineHighPress@TurbineHighPress" as RecipeId);
    const fast = recipes.get("TurbineHighPressT2@TurbineHighPressT2" as RecipeId);
    expect(slow?.tierUp).toBe("TurbineHighPressT2@TurbineHighPressT2");
    expect(slow?.tierDown).toBeUndefined();
    expect(fast?.tierDown).toBe("TurbineHighPress@TurbineHighPress");
    expect(fast?.tierUp).toBeUndefined();
  });

  test("All products should have their relevant recipes in their array", async () => {
    const { recipes, products } = allData;
    for (const recipe of recipes.values()) {
      for (const input of recipe.inputs) {
        const product = products.get(input.id);
        expect(product, `Product ${input.id} not found for recipe ${recipe.id}`).toBeDefined();
        expect(product?.recipes.input.includes(recipe.id), `Recipe ${recipe.id} not found in input recipes for product ${input.id}`).toBe(true);
      }
      for (const output of recipe.outputs) {
        const product = products.get(output.id);
        expect(product, `Product ${output.id} not found for recipe ${recipe.id}`).toBeDefined();
        expect(product?.recipes.output.includes(recipe.id), `Recipe ${recipe.id} not found in output recipes for product ${output.id}`).toBe(true);
      }
    }
    for (const product of Object.values(products)) {
      for (const inputRecipeId of product.recipes.input) {
        const recipe = recipes.get(inputRecipeId);
        expect(recipe, `Recipe ${inputRecipeId} not found for product ${product.id}`).toBeDefined();
        expect(recipe?.inputs.some(i => i.id === product.id), `Product ${product.id} not found in inputs of recipe ${recipe?.id}`).toBe(true);
      }
      for (const outputRecipeId of product.recipes.output) {
        const recipe = recipes.get(outputRecipeId);
        expect(recipe, `Recipe ${outputRecipeId} not found for product ${product.id}`).toBeDefined();
        expect(recipe?.outputs.some(o => o.id === product.id), `Product ${product.id} not found in outputs of recipe ${recipe?.id}`).toBe(true);
      }
    }
  });

  test("All recipe inputs and outputs should have valid number quantities", async () => {
    const { recipes } = allData;
    for (const recipe of recipes.values()) {
      const isBreeder0x = recipe.id === "FastBreederReactorEnrichment1@FastBreederReactor" as RecipeId;
      const isHousing = recipe.id.startsWith("Housing");
      if (recipe.type === "space-station") continue; // Top-level inputs/outputs are stub handles; real values live in levelRegimes
      for (const input of recipe.inputs) {
        const isBlanketOrEnriched = ["Product_BlanketFuel", "Product_BlanketFuelEnriched"].includes(input.id);
        if (isBreeder0x && isBlanketOrEnriched) continue; // There's always an exception to the rule...
        if (isHousing) continue; // Housing recipes have zero inputs
          expect(input.quantity, `Input ${input.id} in recipe ${recipe.id} has invalid quantity`).toBeGreaterThan(0);
      }
      for (const output of recipe.outputs) {
        const isBlanketOrEnriched = ["Product_BlanketFuel", "Product_BlanketFuelEnriched"].includes(output.id);

        if (isBreeder0x && isBlanketOrEnriched) continue; // There's always an exception to the rule...
        if (isHousing) continue; // Housing recipes have zero outputs
        if (recipe.type === "thermal-storage") continue; // Thermal storage water quantities are dynamic; computed by ThermalStorageCalculator
        expect(output.quantity, `Output ${output.id} in recipe ${recipe.id} has invalid quantity`).toBeGreaterThan(0);
      }
    }
  });

  test("Unified SpaceStation recipe has two populated level regimes", async () => {
    const { recipes } = allData;
    const station = recipes.get("SpaceStation_Recipe" as RecipeId);
    expect(station).toBeDefined();
    expect(station!.type).toBe("space-station");
    expect(station!.levelRegimes).toHaveLength(2);
    const [basic, advanced] = station!.levelRegimes!;
    expect(basic.minLevel).toBe(1);
    expect(basic.maxLevel).toBe(2);
    expect(basic.base.inputs.length).toBeGreaterThan(0);
    expect(basic.delta.inputs.length).toBeGreaterThan(0);
    expect(basic.base.outputs).toHaveLength(0);
    expect(basic.base.workers).toBeDefined();
    expect(basic.delta.workers).toBeDefined();
    expect(advanced.minLevel).toBe(3);
    expect(advanced.maxLevel).toBeGreaterThan(3);
    expect(advanced.base.inputs.length).toBeGreaterThan(0);
    expect(advanced.base.outputs.length).toBeGreaterThan(0); // RP at L3 base
    expect(advanced.delta.outputs.length).toBeGreaterThan(0); // RP delta per level
    expect(advanced.base.workers).toBeDefined();
    expect(advanced.delta.workers).toBeDefined();
    expect(station!.defaultLevel).toBe(3);
  });

  test("Waste sorting plant recipes only take recyclables in", () => {
    const { recipes } = allData;
    const sorting = recipes.get("WasteSortingPlant@WasteSortingPlant" as RecipeId);
    const pressed = recipes.get("WasteSortingPlant1@WasteSortingPlant" as RecipeId);
    // Per minute: 48 and 16 every 20 s
    expect(sorting?.inputs).toEqual([{ id: "Product_Recyclables", quantity: 144 }]);
    expect(pressed?.inputs).toEqual([{ id: "Product_RecyclablesPressed", quantity: 48 }]);
    // The scrap is on the recipes that made the recyclables, not here
    expect(sorting?.outputs).toEqual([]);
    expect(pressed?.outputs).toEqual([]);
  });

  test("SpaceCrew ground product is not minted", async () => {
    const { products } = allData;
    expect(products.get("Product_Virtual_SpaceCrew" as ProductId)).toBeUndefined();
    // The _AtStation variant remains — crew launches produce it, station consumes it.
    expect(products.get("Product_Virtual_SpaceCrew_AtStation" as ProductId)).toBeDefined();
  });

  test("CrewQuarters machine is not synthesized", async () => {
    const { machines, recipes } = allData;
    expect(machines.get("CrewQuarters" as any)).toBeUndefined();
    expect(recipes.get("CrewQuarters_Recipe" as RecipeId)).toBeUndefined();
  });

  test("Crew launch recipes carry minRate = 1/24", async () => {
    const { recipes } = allData;
    const t1 = recipes.get("Launch_Crew_T1" as RecipeId);
    const t2 = recipes.get("Launch_Crew_T2" as RecipeId);
    expect(t1).toBeDefined();
    expect(t2).toBeDefined();
    expect(t1!.minRate).toBeCloseTo(1 / 24, 10);
    expect(t2!.minRate).toBeCloseTo(1 / 24, 10);
    // Tier-linked under "Launch_Crew" so the picker chevrons them together.
    expect(t1!.tiersLink).toBe("Launch_Crew");
    expect(t2!.tiersLink).toBe("Launch_Crew");
    // Outputs the AtStation crew product; no ground-side crew input.
    const crewOut = t1!.outputs.find(o => o.id === ("Product_Virtual_SpaceCrew_AtStation" as ProductId));
    expect(crewOut).toBeDefined();
    expect(t1!.inputs.find(i => (i.id as string).includes("SpaceCrew"))).toBeUndefined();
    // The crew output is optional so the LP can sink the over-delivery (whole rocket vs
    // partial station demand). The station's input is NOT optional (would allow a deficit).
    expect(crewOut!.optional).toBe(true);
  });

  test("Station crew input is not optional (over-delivery sunk on the launch output)", async () => {
    const { recipes } = allData;
    const station = recipes.get("SpaceStation_Recipe" as RecipeId);
    const crewAtStation = "Product_Virtual_SpaceCrew_AtStation" as ProductId;
    for (const regime of station!.levelRegimes!) {
      for (const side of [regime.base.inputs, regime.delta.inputs]) {
        const crew = side.find(p => p.id === crewAtStation);
        if (crew) expect(crew.optional).toBeFalsy();
      }
    }
    const topLevelCrew = station!.inputs.find(i => i.id === crewAtStation);
    expect(topLevelCrew?.optional).toBeFalsy();
  });

  test("3 synthetic thermal storage recipes are generated", async () => {
    const { recipes, machines, products } = allData;
    const thermalRecipeIds = [
      "ThermalStorage_Product_SteamLP",
      "ThermalStorage_Product_SteamHi",
      "ThermalStorage_Product_SteamSp",
    ];

    // All 3 exist
    for (const id of thermalRecipeIds) {
      const recipe = recipes.get(id as RecipeId);
      expect(recipe, `Recipe ${id} should exist`).toBeDefined();
      expect(recipe!.type).toBe("thermal-storage");
      expect(recipe!.duration).toBe(60);
      expect(recipe!.machine).toBe("ThermalStorage");
    }

    // Machine exists and has 3 recipes
    const machine = machines.get("ThermalStorage" as any);
    expect(machine).toBeDefined();
    expect(machine!.recipes).toHaveLength(3);
  });

  test("Each thermal storage recipe has correct inputs/outputs/duration", async () => {
    const { recipes } = allData;
    const steamIds = ["Product_SteamLP", "Product_SteamHi", "Product_SteamSp"];

    for (const steamId of steamIds) {
      const recipe = recipes.get(`ThermalStorage_${steamId}` as RecipeId)!;
      expect(recipe).toBeDefined();

      // Input: 1800 steam + 1800 water
      expect(recipe.inputs).toHaveLength(2);
      expect(recipe.inputs.find(i => i.id === steamId)?.quantity).toBe(1800);
      expect(recipe.inputs.find(i => i.id === ("Product_Water" as ProductId))?.quantity).toBe(1800);

      // Output: 1800 steam + 1800 water
      expect(recipe.outputs).toHaveLength(2);
      const steamOutput = recipe.outputs.find(o => o.id === steamId);
      const waterOutput = recipe.outputs.find(o => o.id === ("Product_Water" as ProductId));
      expect(steamOutput).toBeDefined();
      expect(steamOutput!.quantity).toBe(1800);
      expect(waterOutput).toBeDefined();
      expect(waterOutput!.quantity).toBe(1800);
    }
  });

  test("Thermal storage recipes are registered on correct products", async () => {
    const { recipes, products } = allData;
    const steamIds = ["Product_SteamLP", "Product_SteamHi", "Product_SteamSp"];

    for (const steamId of steamIds) {
      const recipeId = `ThermalStorage_${steamId}` as RecipeId;
      const steamProduct = products.get(steamId as ProductId);
      expect(steamProduct).toBeDefined();
      expect(steamProduct!.recipes.input).toContain(recipeId);
      expect(steamProduct!.recipes.output).toContain(recipeId);
    }

    // Water should be both input and output
    const water = products.get("Product_Water" as ProductId);
    expect(water).toBeDefined();
    const waterRecipes = ["ThermalStorage_Product_SteamLP", "ThermalStorage_Product_SteamHi", "ThermalStorage_Product_SteamSp"];
    for (const recipeId of waterRecipes) {
      expect(water!.recipes.input).toContain(recipeId);
      expect(water!.recipes.output).toContain(recipeId);
    }
  });

  test.each([
    {
      line: "MicrochipLine", real: "MicrochipMachine",
      inputs: { SiliconWafer: 6, Acid: 8, Water: 8, Copper: 8, Plastic: 8, Gold: 8 }, microchips: 12,
    },
    {
      line: "MicrochipLineT2", real: "MicrochipMachineT2",
      inputs: { SiliconWafer: 18, Acid: 24, Water: 24, Copper: 24, Plastic: 24, Gold: 18 }, microchips: 36,
    },
  ])("$line adds up its 12 stages", ({ line, real, inputs, microchips }) => {
    const recipe = allData.recipes.get(`Microchips@${line}` as RecipeId)!;
    expect(Object.fromEntries(recipe.inputs.map(i => [i.id.replace("Product_", ""), i.quantity]))).toEqual(inputs);
    expect(recipe.outputs).toEqual([{ id: "Product_Microchips", quantity: microchips }]);
    expect(recipe.combines).toHaveLength(12);
    expect(new Set(recipe.combines)).toEqual(new Set(allData.machines.get(real)!.recipes));
    // The tiers use different amounts of gold, so one can't be swapped for the other
    expect(recipe.tiersLink).toBeUndefined();

    const lineMachine = allData.machines.get(line)!;
    const realMachine = allData.machines.get(real)!;
    expect(lineMachine.composedOf).toEqual({ machine: real, count: 12 });
    expect(lineMachine.category_id).toBe(realMachine.category_id);
    for (const cost of ["workers", "electricity_consumed", "computing_consumed"] as const) {
      expect(realMachine[cost]).toBeGreaterThan(0);
      expect(lineMachine[cost], cost).toBe(realMachine[cost] * 12);
    }
    expect(lineMachine.maintenance_cost).toEqual({ ...realMachine.maintenance_cost, quantity: realMachine.maintenance_cost!.quantity * 12 });
    expect(lineMachine.buildCosts).toEqual(realMachine.buildCosts.map(c => ({ ...c, quantity: c.quantity * 12 })));
    const area = ([width, height]: [number, number]) => width * height;
    expect(area(lineMachine.footprint!)).toBe(area(realMachine.footprint!) * 12);
  });

  test("Microchip lines aren't another way of making microchips for recycling", () => {
    const microchips = allData.products.get("Product_Microchips" as ProductId)!;
    expect(microchips.recyclingOptions).toBeUndefined();
    const optionRecipes = [...allData.products.values()].flatMap(p => p.recyclingOptions ?? []).flatMap(o => o.recipes);
    expect(optionRecipes.filter(id => allData.recipes.get(id)!.combines)).toEqual([]);
  });

});

describe("Check parsed data", () => {
  let loadedData: ReturnType<typeof parseData>;
  beforeAll(async () => {
    const allData = await getDataFromRaw();
    loadedData = parseData({
      products: Object.fromEntries(allData.products),
      machines: Object.fromEntries(allData.machines),
      recipes: Object.fromEntries(allData.recipes),
    } as GameData);
  });

  test("All products should be linked to their recipes", () => {
    const recipes = loadedData.recipes;

    for (const [recipeId, recipe] of recipes) {
      for (const input of recipe.inputs) {
        expect(input.product).toBeDefined();
        expect(input.product.recipes.input.find(r => r.id === recipeId)).toBeDefined();
      }
      for (const output of recipe.outputs) {
        expect(output.product).toBeDefined();
        expect(output.product.recipes.output.find(r => r.id === recipeId)).toBeDefined();
      }
    }
  });


  test("Research and Maintenance recipes should be collapsed and have optional recyclable outputs", async () => {
    const { machines } = loadedData;
    for (const id of ["ResearchLab2", "ResearchLab3", "ResearchLab4", "ResearchLab5"]) {
      const machine = machines.get(id)!;
      expect(machine).toBeDefined();
      expect(machine.recipes.length).toBe(1);
      const item = machine.recipes[0].outputs.find(o => o.product.id === "Product_Recyclables" as ProductId);
      expect(item?.optional).toBe(true);

      const rpOutput = machine.recipes[0].outputs.find(
        o => o.product.id === ("Product_Virtual_ResearchPoints" as ProductId)
      );
      expect(rpOutput, `Recipe for ${id} should output Research Points`).toBeDefined();
      expect(rpOutput?.optional, `Research Points should not be optional for ${id}`).toBeFalsy();
    }

    // All maintenance machines should have exactly one maintenance recipe with optional recyclables
    for (const id of ["MaintenanceDepotT1", "MaintenanceDepotT2", "MaintenanceDepotT3"]) {
      const machine = machines.get(id)!;
      expect(machine).toBeDefined();
      expect(machine.recipes.length).toBe(1);
      expect(machine.recipes[0].outputs.find(o => o.product.id === "Product_Recyclables" as ProductId && o.optional)).toBeDefined();
    }
  });

  test("Research Points virtual product exists with correct properties", () => {
    const { products } = loadedData;
    const researchPoints = products.get(ProductId("Product_Virtual_ResearchPoints"));
    expect(researchPoints).toBeDefined();
    expect(researchPoints?.name).toBe("Research Points");
    expect(researchPoints?.icon).toBe("research.png");
    expect(researchPoints?.transport).toBe("Virtual");
    expect(researchPoints?.unit).toBe("pts");
  });

  test("All Research Labs produce Research Points at their research_speed rate", () => {
    const { machines } = loadedData;

    const expectedRates: Record<string, number> = {
      ResearchLab1: 3,
      ResearchLab2: 6,
      ResearchLab3: 12,
      ResearchLab4: 24,
      ResearchLab5: 48,
    };

    for (const [machineId, expectedRate] of Object.entries(expectedRates)) {
      const machine = machines.get(machineId)!;
      expect(machine, `Machine ${machineId} should exist`).toBeDefined();
      expect(machine.recipes.length, `Machine ${machineId} should have exactly 1 recipe`).toBe(1);

      const recipe = machine.recipes[0];
      const rpOutput = recipe.outputs.find(
        o => o.product.id === ("Product_Virtual_ResearchPoints" as ProductId)
      );
      expect(rpOutput, `Recipe ${recipe.id} should output Research Points`).toBeDefined();
      expect(rpOutput?.quantity, `Research Points rate for ${machineId}`).toBe(expectedRate);
      expect(rpOutput?.optional, `Research Points should NOT be optional for ${machineId}`).toBeFalsy();
    }
  });

  test("ResearchLab1 has a synthetic recipe with no inputs", () => {
    const { machines } = loadedData;
    const lab1 = machines.get("ResearchLab1")!;
    expect(lab1).toBeDefined();
    expect(lab1.recipes.length).toBe(1);
    expect(lab1.recipes[0].inputs.length).toBe(0);
  });

  test("Find Recyclables", () => {
    const { recipes } = loadedData;
    const recyclables = [];
    recipes.forEach((recipe) => {
      if (recipe.outputs.find(o => o.product.id === "Product_Recyclables" as ProductId && o.optional)) {
        console.log(`Recyclables found in recipe ${recipe.id}`);
        recyclables.push(recipe);
      }
    });
  });

  test("Recipes with non-zero Recyclables output should have material breakdown outputs", () => {
    const { recipes } = loadedData;
    const scrapProductIds = new Set([
      "Product_IronScrap", "Product_CopperScrap", "Product_GoldScrap",
      "Product_AluminumScrap", "Product_BrokenGlass",
    ]);

    recipes.forEach((recipe) => {
      const recyclablesOut = recipe.outputs.find(o => o.product.id === "Product_Recyclables" as ProductId);
      if (!recyclablesOut || recyclablesOut.quantity === 0) return;

      // Only expect breakdown outputs if at least one input has a known material split
      const inputsWithBreakdown = recipe.inputs.filter(i => i.product.recyclableContent);
      if (inputsWithBreakdown.length === 0) return;

      // Every such recipe must have at least one scrap output
      const breakdownOutputs = recipe.outputs.filter(o => o.product.isScrap && scrapProductIds.has(o.product.id));
      expect(
        breakdownOutputs.length,
        `Recipe ${recipe.id} has inputs with known breakdown but no material breakdown outputs`
      ).toBeGreaterThan(0);

      // All breakdown outputs should have isScrap on their product and be known scrap products with positive quantities
      for (const output of breakdownOutputs) {
        expect(output.product.isScrap, `Product ${output.product.id} should be marked isScrap`).toBe(true);
        expect(
          scrapProductIds.has(output.product.id),
          `Unexpected scrap product ${output.product.id} in ${recipe.id}`
        ).toBe(true);
        expect(output.quantity, `Breakdown output ${output.product.id} in ${recipe.id} should have positive quantity`).toBeGreaterThan(0);
      }
    });
  });

  test("Traced recycling content per product", () => {
    // Worked out from the recipes, per unit at 100% efficiency. A change here is a game rebalance or a
    // tracing change, so check it against the game before updating the snapshot.
    const content = Object.fromEntries([...loadedData.products.values()]
      .filter(p => p.recyclableContent)
      .map(p => [p.id, p.recyclableContent]));
    expect(content).toMatchSnapshot();
  });

  test("Settlement recipes should have material breakdown outputs for recyclables", () => {
    const { recipes } = loadedData;
    const scrapProductIds = new Set([
      "Product_IronScrap", "Product_CopperScrap", "Product_GoldScrap",
      "Product_AluminumScrap", "Product_BrokenGlass",
    ]);

    recipes.forEach((recipe) => {
      if (recipe.type !== "settlement") return;
      const recyclablesOut = recipe.outputs.find(o => o.product.id === "Product_Recyclables" as ProductId);
      if (!recyclablesOut) return;

      // Settlements should have scrap breakdown outputs if any input has a known material split
      const inputsWithBreakdown = recipe.inputs.filter(i => i.product.recyclableContent);
      if (inputsWithBreakdown.length === 0) return;

      const breakdownOutputs = recipe.outputs.filter(o => o.product.isScrap && scrapProductIds.has(o.product.id));
      expect(
        breakdownOutputs.length,
        `Settlement recipe ${recipe.id} should have material breakdown outputs`
      ).toBeGreaterThan(0);

      for (const output of breakdownOutputs) {
        expect(output.product.isScrap, `Product ${output.product.id} should be marked isScrap`).toBe(true);
        expect(output.quantity, `Breakdown output ${output.product.id} in ${recipe.id} should have positive quantity`).toBeGreaterThan(0);
      }
    });
  });

  test("All machines with a footprint should have valid footprint dimensions", () => {
    const { machines } = loadedData;
    for (const machine of machines.values()) {
      if (machine.footprint) {
        if (machine.id.startsWith("Balancer")) continue; // Balancers have no footprint
        expect(machine.footprint[0], `Machine ${machine.id} has invalid footprint width`).toBeGreaterThan(0);
        expect(machine.footprint[1], `Machine ${machine.id} has invalid footprint height`).toBeGreaterThan(0);
        expect(machine.footprint[0], `Machine ${machine.id} has invalid footprint width`).toBeLessThanOrEqual(80);
        expect(machine.footprint[1], `Machine ${machine.id} has invalid footprint height`).toBeLessThanOrEqual(80);
      }
    } 
  });

  test("Power generators have electricity_generated > 0", () => {
    const { machines } = loadedData;
    const powerGen = machines.get("PowerGeneratorT1");
    expect(powerGen).toBeDefined();
    expect(powerGen?.electricity_generated).toBe(2000);
    expect(powerGen?.electricity_consumed).toBe(0);
    
    // Check other power generators exist
    const powerGenT2 = machines.get("PowerGeneratorT2");
    expect(powerGenT2).toBeDefined();
    expect(powerGenT2?.electricity_generated).toBeGreaterThan(0);
  });

  test("Server rack has computing_generated > 0", () => {
    const { machines } = loadedData;
    const serverRack = machines.get("BasicServerRack");
    expect(serverRack).toBeDefined();
    expect(serverRack?.computing_generated).toBe(4);
    expect(serverRack?.computing_consumed).toBe(0);
    expect(serverRack?.electricity_consumed).toBe(85);
  });

  test("All machines have generation fields defined", () => {
    const { machines } = loadedData;
    for (const machine of machines.values()) {
      expect(machine.electricity_generated).toBeDefined();
      expect(machine.computing_generated).toBeDefined();
      expect(machine.electricity_consumed).toBeDefined();
      expect(machine.computing_consumed).toBeDefined();
      
      // Verify they are numbers (not undefined or null)
      expect(typeof machine.electricity_generated).toBe('number');
      expect(typeof machine.computing_generated).toBe('number');
      expect(typeof machine.electricity_consumed).toBe('number');
      expect(typeof machine.computing_consumed).toBe('number');
    }
  });
});
