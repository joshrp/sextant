
import Big from "big.js";
import * as ColorThief from "colorthief";
import assert from "node:assert";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Machine, MachineId, MachineSerialized, Product, ProductId, ProductSerialized, Recipe, RecipeId, RecipeSerialized, RecipeProductSerialized } from "../app/factory/graph/loadJsonData";
import { assertGameId, buildRecipeMigration, isAlreadyLatest, migrationLogEntry, missingIds, newGameMigrations, nextMigrationGroup, readGameData, readMigrationGroups, usedGameMigrations, type GameRecipeMigrations } from "./recipeMigrations";
import { recyclablesForScrap, recyclablesMaterialToProductName, recyclablesProductId, scrapFromInputs, type RecyclableContent, type RecyclablesMaterial } from "../app/factory/graph/recyclables";
import { DEFAULT_ZONE_MODIFIERS } from "../app/context/zoneModifiers";
import { isRecyclingRecipe, recyclingSources, traceOptionsFor, traceRecyclableContent } from "../app/factory/graph/recyclableContent";

// ---------------------------------------------------------------------------
// Recipe classification constants (mirrors recipeClassifier.ts logic)
// ---------------------------------------------------------------------------
const MAINTENANCE_PRODUCT_IDS = new Set<string>([
  'Product_Virtual_MaintenanceT1',
  'Product_Virtual_MaintenanceT2',
  'Product_Virtual_MaintenanceT3',
]);

/**
 * Products left out of the data. Nothing can make or use them, so without this they'd only show up
 * in the product picker with a balancer recipe. If a recipe ever uses one, formatData fails on it.
 */
const hiddenProducts = new Set([
  // Space crew is modeled as station infrastructure (workers), not a ground product.
  "Product_Virtual_SpaceCrew",
  // Disabled in the game since 0.8.8 (`available: false`).
  "Product_BrokenGlassPressed",
  // Only moved and stored by mine trucks and ore sorting plants, which aren't in the export.
  "Product_MixedMinedMaterial",
]);

const SOLAR_PANEL_MACHINE_IDS = new Set<string>([
  'SolarPanel',
  'SolarPanelMono',
]);

// Launchable cargo carried by rockets to the space station.
// Each entry produces a paired `Product_Virtual_<Pname>_AtStation` virtual,
// used as the launch-recipe output and the space-station-recipe input.
const LAUNCHABLE_PRODUCT_IDS = [
  "Product_SpaceStationParts1",
  "Product_SpaceStationParts2",
  "Product_CrewSupplies",
  "Product_Electronics4",
  "Product_AsteroidBoosterParts",
  "Product_SpaceProbeParts",
] as const;

function atStationProductId(launchableId: string): string {
  // Strip the "Product_" prefix so the result reads `Product_Virtual_<Name>_AtStation`
  const stem = launchableId.replace(/^Product_(Virtual_)?/, "");
  return `Product_Virtual_${stem}_AtStation`;
}

type RawProduct = {
  id: string;
  name: string;
  icon: string;
  type: string;
  icon_path: string;
  color: string; // (0, 0, 0, 0) rgba format
  unit: string; // "{0} kW" | "{0} TFlops" | ""
  /** Whether it's made from what went into it, for recycling. False for fluids, virtual products, coal... */
  tracks_source_products: boolean;
  /** What one unit always recycles into, whatever made it, e.g. steel is 2 iron scrap. */
  recycles_into: { product: string, product_id: string, quantity: number } | null;
};

type RawRecipe = {
  id: string;
  name: string;
  duration: number;
  power_multiplier: number;
  isSettlement: boolean;
  inputs: {
    name: string;
    quantity: number;
    optional?: boolean;
  }[];
  outputs: {
    name: string;
    quantity: number;
    optional?: boolean;
  }[];
};

type RawMachine = {
  id: string;
  name: string;
  category: string;
  next_tier: string;
  workers: number;
  workers_generated?: number;  // Optional for now, defaults to 0
  maintenance_cost_units: string;
  maintenance_cost_quantity: number;
  maintenance_generated_units?: string;  // Optional for now
  maintenance_generated_quantity?: number;  // Optional for now
  electricity_consumed: number;
  electricity_generated: number;
  computing_consumed: number;
  computing_generated: number;
  storage_capacity: number;
  unity_cost: number;
  research_speed: number;
  icon_path: string;
  recipes: RawRecipe[];
  isSettlement: boolean;
  build_costs: {
    /* Product Name */
    product: string;
    quantity: number;
  }[],
  coolant?: {
    productIn: string;
    productOut: string;
    quantityIn: number;
    quantityOut: number;
    optional: boolean; // Whether the coolant is optional
  },
  footprint?: [number, number]; // [width, height] in game tiles
};

type RawContract = {
  id: string;
  product_to_buy_name: string;
  product_to_buy_quantity: number;
  product_to_pay_with_name: string;
  product_to_pay_with_quantity: number;
  unity_per_month: number;
  unity_per_100_bought: number;
  unity_to_establish: number;
  min_reputation_required: number;
};

type SerializedData = {
  products: Map<ProductId, ProductSerialized>;
  machines: Map<MachineId, MachineSerialized>;
  recipes: Map<RecipeId, RecipeSerialized>;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  reformatRawData().catch(err => {
    console.error("Error reformatting raw data:", err);
    process.exit(1);
  });
}
export async function reformatRawData(): Promise<void> {
  const allData = await getDataFromRaw();
  writeRecipeMigrations(allData, "./app/gameData.ts", "./app/recipeMigrations");
  writeRawData(allData, "./app/gameData.ts");
  console.log("Reformatted raw data written to ./app/gameData.ts");
}

export async function getDataFromRaw(rawPath = "./data/raw"): Promise<SerializedData> {
  const machinesAndBuildings = readFileSync(path.join(rawPath, "machines_and_buildings.json"), { encoding: "utf-8" });
  const products = readFileSync(path.join(rawPath, "products.json"), { encoding: "utf-8" });
  const contractsFile = readFileSync(path.join(rawPath, "contracts.json"), { encoding: "utf-8" });
  const rawProducts = JSON.parse(products).products as RawProduct[];
  const productData = await formatProductData(rawProducts);
  const machineData = await initialMachineAndRecipeData(JSON.parse(machinesAndBuildings).machines_and_buildings, productData);
  const contracts = JSON.parse(contractsFile).contracts as RawContract[];
  addContractRecipes(contracts, machineData.products, machineData.machines, machineData.recipes);
  addThermalStorageRecipes(machineData.products, machineData.machines, machineData.recipes);
  addLaunchRecipes(machineData.products, machineData.machines, machineData.recipes);
  addCrewLaunchRecipes(machineData.products, machineData.machines, machineData.recipes);
  addSpaceStationRecipe(machineData.products, machineData.machines, machineData.recipes);
  addMicrochipLineRecipes(machineData.products, machineData.machines, machineData.recipes);
  addRecyclingOutputs(machineData.products, machineData.recipes, rawProducts);

  // Precompute tier ladders (tierUp / tierDown) once all recipes exist, so the
  // app can switch a node between faster/slower machines without scanning at runtime.
  linkRecipeTiers(machineData.recipes);

  return {
    products: machineData.products,
    machines: machineData.machines,
    recipes: machineData.recipes,
  };
}

/**
 * Works out what each product used by a recyclables recipe holds (see `recyclableContent.ts`), stores
 * it on the product, and sets the recipe's Recyclables and scrap outputs from it. The stored recipe
 * quantities are at the default recycling efficiency; the calculators rescale them for the zone.
 */
function addRecyclingOutputs(products: Map<ProductId, ProductSerialized>, recipes: Map<RecipeId, RecipeSerialized>, rawProducts: RawProduct[]): void {
  // The game's rules for what a product holds. Products made up here, not in the game data, are all
  // virtual, so track nothing.
  const raw = new Map(rawProducts.map(p => [p.id as ProductId, p]));
  for (const product of products.values()) {
    const rawProduct = raw.get(product.id);
    if (!rawProduct?.tracks_source_products) product.tracksSources = false;
    if (rawProduct?.recycles_into) {
      product.recyclesInto = { id: rawProduct.recycles_into.product_id as ProductId, quantity: rawProduct.recycles_into.quantity };
    }
  }

  const recyclingRecipes = [...recipes.values()].filter(isRecyclingRecipe);
  const scrapByMaterial = new Map<RecyclablesMaterial, ProductSerialized>();
  for (const [material, name] of Object.entries(recyclablesMaterialToProductName) as [RecyclablesMaterial, string][]) {
    const scrap = [...products.values()].find(p => p.name === name);
    assert(scrap, `Scrap product "${name}" not found.`);
    scrapByMaterial.set(material, scrap);
  }

  const { content, choices, warnings } = traceRecyclableContent(recyclingSources(recipes.values()), recipes.values(), traceOptionsFor(products.values()));
  for (const warning of warnings) console.warn(`Recycling content varies by recipe: ${warning}`);
  for (const [productId, productContent] of content) products.get(productId)!.recyclableContent = productContent;
  for (const [productId, options] of choices) products.get(productId)!.recyclingOptions = options;

  for (const recipe of recyclingRecipes) {
    const scrap = scrapFromInputs(
      recipe.inputs.map(i => ({ product: products.get(i.id)!, rate: Big(i.quantity) })),
      DEFAULT_ZONE_MODIFIERS.recyclingEfficiency,
    );
    recipe.outputs.find(o => o.id === recyclablesProductId)!.quantity = recyclablesForScrap(scrap).toNumber();
    for (const [material, qty] of Object.entries(scrap) as [RecyclablesMaterial, Big][]) {
      if (qty.eq(0)) continue;
      const scrapProduct = scrapByMaterial.get(material)!;
      assert(!recipe.outputs.some(o => o.id === scrapProduct.id), `${recipe.id} already outputs ${scrapProduct.id}.`);
      scrapProduct.recipes.output.push(recipe.id);
      recipe.outputs.push({ id: scrapProduct.id, quantity: qty.toNumber() });
    }
  }
}

/** Total output throughput of a recipe, used to order a tier group low→high. */
function tierOutputMagnitude(recipe: RecipeSerialized): number {
  return recipe.outputs.reduce((sum, o) => sum + o.quantity, 0);
}

/**
 * Links each recipe to its adjacent tiers via `tierUp` / `tierDown`.
 *
 * Recipes sharing a `tiersLink` have identical product ids and input:output ratios
 * (the link is the dedup hash — see `makeRecipeDeduplicationKey`), differing only by
 * a single throughput scale factor. Ordering a group by total output quantity is
 * therefore an exact low→high tier ordering. Groups are partitioned by `type` so a
 * settlement and a recipe that happen to dedup together are never linked as tiers.
 *
 * Launches set their own `tiersLink` to share a row in the recipe picker, but each uses a
 * different rocket. They're partitioned by product too, as switching a node between them would
 * leave its rocket connected to an input it no longer has.
 */
function linkRecipeTiers(recipes: Map<RecipeId, RecipeSerialized>): void {
  const groups = new Map<string, RecipeSerialized[]>();
  const productIds = (items: RecipeProductSerialized[]) => items.map(i => i.id).sort().join(",");
  for (const recipe of recipes.values()) {
    if (!recipe.tiersLink) continue;
    const key = [recipe.tiersLink, recipe.type, productIds(recipe.inputs), productIds(recipe.outputs)].join("|");
    const group = groups.get(key);
    if (group) group.push(recipe);
    else groups.set(key, [recipe]);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => {
      const diff = tierOutputMagnitude(a) - tierOutputMagnitude(b);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
    group.forEach((recipe, i) => {
      recipe.tierDown = i > 0 ? group[i - 1].id : undefined;
      recipe.tierUp = i < group.length - 1 ? group[i + 1].id : undefined;
    });
  }
}

/**
 * Before `gameData.ts` is overwritten, map every recipe it has that the new data doesn't,
 * so saved factories can be migrated on load. If anything moved, this writes the next
 * recipe data version as `v<N>.json` and adds an entry to the folder's README.md to fill in.
 */
function writeRecipeMigrations(allData: SerializedData, gameDataPath: string, migrationsDir: string): void {
  const oldData = readGameData(gameDataPath);
  if (!oldData) return;
  const newData = {
    products: Object.fromEntries(allData.products),
    machines: Object.fromEntries(allData.machines),
    recipes: Object.fromEntries(allData.recipes),
  };

  const missing = missingIds(oldData, newData);
  if (missing.products.length > 0 || missing.machines.length > 0)
    console.warn(`Product or machine IDs were removed or renamed, and nothing migrates them, so saved factories using them may break.
  Products: ${missing.products.join(", ") || "none"}
  Machines: ${missing.machines.join(", ") || "none"}`);

  const game = JSON.parse(readFileSync("./data/raw/recipe_migrations.json", { encoding: "utf-8" })) as GameRecipeMigrations;
  const existing = readMigrationGroups(migrationsDir);
  const { map, byProducts, unmapped } = buildRecipeMigration(oldData.recipes, newData.recipes, newGameMigrations(game, usedGameMigrations(existing)));
  if (unmapped.length > 0)
    console.warn(`Recipes removed with no replacement, they'll be dropped from saved factories: ${unmapped.join(", ")}`);

  if (isAlreadyLatest(existing, map, unmapped)) {
    console.log(`Recipe changes are already recipe data version ${existing.at(-1)!.version}, not adding another.`);
    return;
  }
  const group = nextMigrationGroup(existing, game, map, unmapped);
  if (!group) return;

  writeFileSync(path.join(migrationsDir, `v${group.version}.json`), JSON.stringify(group, null, 2) + "\n", { encoding: "utf-8" });
  appendFileSync(path.join(migrationsDir, "README.md"), migrationLogEntry(group, byProducts, new Date().toISOString().slice(0, 10)));
  console.log(`Recipe data version ${group.version}: ${Object.keys(map).length} recipes remapped, ${unmapped.length} removed. Describe it in ${migrationsDir}/README.md.`);
}

export function writeRawData(allData: SerializedData, path = "./data/data.ts"): void {
  writeFileSync(path, `
    export default ${JSON.stringify({
    products: Object.fromEntries(allData.products),
    machines: Object.fromEntries(allData.machines),
    recipes: Object.fromEntries(allData.recipes),
  }, null, 2)
    }`, { encoding: "utf-8" });
}


async function getImageColors(iconPath: string, name: string): Promise<number[][]> {
  let rgbs = [[255, 255, 255]] as number[][];

  try {
    const buf = readFileSync(`public/assets/products/${iconPath}`);
    if (!buf || buf.length === 0) {
      throw new Error(`Icon file for product ${name} (${iconPath}) is empty. Please check the icon path.`);
    }
    // Grab 4 colors using sample size of 1px, it's a small icon and perf isn't a concern here
    const thief = (await ColorThief.getPalette(buf, 4, 1));
    if (!thief || thief.length === 0) {
      throw new Error(`Could not extract color from icon file for product ${name} (${iconPath}).`);
    }
    rgbs = thief;
  } catch (error) {
    console.warn(`Error extracting color from icon file for product ${name} (${iconPath}):`, error);
  }

  return rgbs;
}


function sanitizeFileName(fileName: string): string {
  // Remove any characters that are not alphanumeric, underscore, or hyphen
  return fileName.replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
}

const transportTypes = [{
  type: "Flat",
  storage: "StorageUnitT4",
}, {
  type: "Loose",
  storage: "StorageLooseT4",
}, {
  type: "Pipe",
  storage: "StorageFluidT4",
}, {
  type: "Molten",
  storage: "None",
}, {
  type: "Virtual",
  storage: "None",
}] as const;

export async function formatProductData(rawProducts: RawProduct[]) {
  const productData = new Map<string, ProductSerialized>();

  for (const rawProduct of rawProducts) {
    if (hiddenProducts.has(rawProduct.id)) continue;
    assert(productData.has(rawProduct.name) === false, `Product ${rawProduct.name} already exists in product data.`);
    const iconPath = sanitizeFileName(rawProduct.icon) + ".png";
    // const imageExists = statSync(`public/assets/products/${iconPath}`, { throwIfNoEntry: false })?.isFile();
    // if (!imageExists) {
    // throw new Error(`Icon file for product ${rawProduct.name} (${iconPath}) does not exist. Please check the icon path.`);
    // console.warn(`Icon file for product ${rawProduct.name} (${iconPath}) does not exist. Skipping`);
    // continue;
    // }

    let color = '';
    if (rawProduct.color)
      color = formatColor(rawProduct.color);
    else {
      const rgbs = await getImageColors(iconPath, rawProduct.name);

      // Some products like crushed ore, powder, yellowcake, etc. 
      //  have a prominent color that is not helpful, so we use the second color.
      if (rawProduct.name.match(/(crushed)|(powder)|(yellowcake)|(concentrate)|(sulfur)|(station)|(waste)|(lens)/i))
        color = rgbToHex(rgbs[1][0], rgbs[1][1], rgbs[1][2]);
      else
        color = rgbToHex(rgbs[0][0], rgbs[0][1], rgbs[0][2]);
    }

    let transport: ProductSerialized["transport"] = "Virtual";
    switch (rawProduct.type) {
      case "CountableProductProto":
        transport = "Flat";
        break;
      case "LooseProductProto":
        transport = "Loose";
        break;
      case "FluidProductProto":
        transport = "Pipe";
        break;
      case "MoltenProductProto":
        transport = "Molten";
        break;
      case "VirtualProductProto":
        transport = "Virtual";
        break;
      default:
        console.warn(`Unknown product type ${rawProduct.type} for product ${rawProduct.name}, defaulting to Flat transport.`);
    }

    productData.set(rawProduct.name, {
      id: rawProduct.id as Product["id"],
      name: rawProduct.name,
      icon: sanitizeFileName(rawProduct.icon) + ".png",
      color: color,
      transport,
      unit: rawProduct.unit.replace("{0}", "").trim(), // Remove the {0} from the unit
      recipes: { input: [], output: [] },
      machines: { input: [], output: [] },
    });
  }

  // Used for footprint calculations
  productData.set("Product_Virtual_Footprint", {
    id: "Product_Virtual_Footprint" as Product["id"],
    name: "Footprint",
    icon: "footprint.png",
    color: "#808080",
    transport: "Virtual",
    unit: "tiles",
    recipes: { input: [], output: [] },
    machines: { input: [], output: [] },
  });

  // Wildcard product for buffer passthroughs
  productData.set("Product_Virtual_Wildcard", {
    id: "Product_Virtual_Wildcard" as Product["id"],
    name: "Wildcard",
    icon: "wildcard.png",
    color: "#808080",
    transport: "Virtual",
    unit: "",
    recipes: { input: [], output: [] },
    machines: { input: [], output: [] },
  });

  productData.set("Product_Virtual_Workers", {
    id: "Product_Virtual_Workers" as Product["id"],
    name: "Workers",
    icon: "workers.png",
    color: "#808080",
    transport: "Virtual",
    unit: "",
    recipes: { input: [], output: [] },
    machines: { input: [], output: ['Housing', 'HousingT2', 'HousingT3', 'HousingT4'] },
  });

  productData.set("Product_Virtual_ResearchPoints", {
    id: "Product_Virtual_ResearchPoints" as Product["id"],
    name: "Research Points",
    icon: "research.png",
    color: "#808080",
    transport: "Virtual",
    unit: "pts",
    recipes: { input: [], output: [] },
    machines: { input: [], output: [] },
  });

  // Rocket products carried by the launch pipeline.
  // Real machine `RocketAssemblyDepot` produces these; its raw outputs are renamed in initialMachineAndRecipeData.
  productData.set("Product_RocketT1", {
    id: "Product_RocketT1" as Product["id"],
    name: "Rocket T1",
    icon: "rocket.png",
    color: "#808080",
    transport: "Flat",
    unit: "",
    recipes: { input: [], output: [] },
    machines: { input: [], output: [] },
  });

  productData.set("Product_RocketT2", {
    id: "Product_RocketT2" as Product["id"],
    name: "Rocket T2",
    icon: "rocketT2.png",
    color: "#808080",
    transport: "Flat",
    unit: "",
    recipes: { input: [], output: [] },
    machines: { input: [], output: [] },
  });

  // Per-launchable `_AtStation` virtuals. Required to keep the Launch recipe from
  // optimizing itself away (distinct in/out products on each side of the recipe).
  // Each virtual reuses its source product's icon with a SpaceStation badge overlaid
  // bottom-left (generated by `convert <src> badge.png -gravity southwest -composite`).
  for (const launchableId of LAUNCHABLE_PRODUCT_IDS) {
    const atStationId = atStationProductId(launchableId);
    // Find the source product by id (productData is keyed by raw product name, not id).
    // Cast both sides to string: launchableId is the literal-union from LAUNCHABLE_PRODUCT_IDS
    // and p.id is the branded ProductId — TS sees no overlap until widened.
    let sourceIcon = "spacesupplies128.png";
    let sourceName: string = launchableId;
    for (const p of productData.values()) {
      if ((p.id as string) === (launchableId as string)) {
        sourceIcon = p.icon.replace(/\.png$/, "_atstation.png");
        sourceName = p.name;
        break;
      }
    }
    productData.set(atStationId, {
      id: atStationId as Product["id"],
      name: `${sourceName} (at station)`,
      icon: sourceIcon,
      color: "#808080",
      transport: "Virtual",
      unit: "",
      recipes: { input: [], output: [] },
      machines: { input: [], output: [] },
    });
  }

  // SpaceCrew has no ground-side product (crew is workforce, sourced from settlements
  // via station infrastructure), but the station still consumes a `_AtStation` variant
  // that crew launches produce. Mint it manually since it's not in LAUNCHABLE_PRODUCT_IDS.
  productData.set("Product_Virtual_SpaceCrew_AtStation", {
    id: "Product_Virtual_SpaceCrew_AtStation" as Product["id"],
    name: "Space crew (at station)",
    icon: "spacecrew_atstation.png",
    color: "#808080",
    transport: "Virtual",
    unit: "",
    recipes: { input: [], output: [] },
    machines: { input: [], output: [] },
  });

  // Mark scrap products (and their pressed variants) with isScrap flag
  const scrapProductNames = new Set(Object.values(recyclablesMaterialToProductName));
  for (const product of productData.values()) {
    if (scrapProductNames.has(product.name) ||
      [...scrapProductNames].some(name => product.name === `${name} pressed`)) {
      product.isScrap = true;
    }
  }

  return productData;
}

function getRecipeQty60(io: RawRecipe["inputs" | "outputs"][0], duration: number): number {
  // Mech power and electricity doesn't scale with duration
  if (io.name === "Mechanical power") return io.quantity
  if (io.name === "Electricity") return io.quantity
  return (io.quantity * 60) / duration;
}

function modifyMachineData(rawMachine: RawMachine): RawMachine {
  // Fix any known issues with raw machine data here
  switch (rawMachine.id) {
    case "Housing": {
      rawMachine.isSettlement = true;
      rawMachine.recipes = [makeHousingRecipe(rawMachine, {})];
      break;
    }
    case "HousingT2": {
      rawMachine.isSettlement = true;
      const adjust: Record<string, Big> = {
        Electricity: Big(1.1),
        Water: Big(1.05),
        "Waste water": Big(1.05),
      };

      rawMachine.recipes = [makeHousingRecipe(rawMachine, adjust)];
      break;
    }
    case "HousingT3": {
      rawMachine.isSettlement = true;
      const adjust: Record<string, Big> = {
        Electricity: Big(1.2),
        Water: Big(1.1),
        "Waste water": Big(1.1),
        "Household goods": Big(1.05),
      };

      rawMachine.recipes = [makeHousingRecipe(rawMachine, adjust)];
      break;
    }
    case "HousingT4": {
      rawMachine.isSettlement = true;
      const adjust: Record<string, Big> = {
        Electricity: Big(1.4),
        Water: Big(1.2),
        "Waste Water": Big(1.2),
        "Household goods": Big(1.1),
        "Luxury goods": Big(1.1),
        "Household appliances": Big(1.1),
      }

      rawMachine.recipes = [makeHousingRecipe(rawMachine, adjust)];
      break;
    }
    case 'DataCenter': {
      const computeOutput = rawMachine.recipes[0].outputs.find(o => o.name === "Computing");
      const maintenanceInput = rawMachine.recipes[0].inputs.find(i => i.name.startsWith("Maintenance"));
      const elecInput = rawMachine.recipes[0].inputs.find(i => i.name === "Electricity");
      if (!computeOutput || !maintenanceInput || !elecInput) {
        throw new Error("DataCenter recipe is missing expected Computing output, Maintenance input, or Electricity input.");
      }
      const maintenanceInputQty = maintenanceInput ? getRecipeQty60(maintenanceInput, rawMachine.recipes[0].duration) : 0;

      rawMachine.computing_generated = computeOutput ? getRecipeQty60(computeOutput, rawMachine.recipes[0].duration) : 0;
      rawMachine.maintenance_cost_quantity = maintenanceInputQty;
      rawMachine.maintenance_cost_units = maintenanceInput.name;
      rawMachine.electricity_consumed = elecInput.quantity;
      // Remove all 3 from the recipe itself
      rawMachine.recipes[0].inputs = rawMachine.recipes[0].inputs.filter(i => i.name !== "Electricity" && !i.name.startsWith("Maintenance"));
      rawMachine.recipes[0].outputs = rawMachine.recipes[0].outputs.filter(o => o.name !== "Computing");
      break;
    }

  }
  return rawMachine;
}


export async function initialMachineAndRecipeData(rawMachinesAndBuildings: RawMachine[], products: Awaited<ReturnType<typeof formatProductData>>) {
  const machineData = new Map<MachineId, MachineSerialized>();
  const recipeData = new Map<RecipeId, RecipeSerialized>();

  const dupedRecipes = new Map<string, RecipeId[]>();

  for (const rawMachineData of rawMachinesAndBuildings) {

    const rawMachine = modifyMachineData(rawMachineData);

    const machine: Partial<MachineSerialized> = {
      id: rawMachine.id as Machine["id"],
      name: rawMachine.name,
      category_id: rawMachine.category as Machine["category_id"],
      workers: rawMachine.workers,
      recipes: [],
      buildCosts: rawMachine.build_costs.map(cost => {
        assert(products.has(cost.product), `Product ${cost.product} not found in product data.`);
        return {
          id: products.get(cost.product)!.id,
          quantity: cost.quantity,
        }
      }),
      isFarm: false, // TODO: Maybe don't need this?
      isBalancer: false,
      electricity_consumed: rawMachine.electricity_consumed,
      electricity_generated: rawMachine.electricity_generated,
      computing_consumed: rawMachine.computing_consumed,
      computing_generated: rawMachine.computing_generated,
      workers_generated: rawMachine.workers_generated || 0,
      storage_capacity: rawMachine.storage_capacity,
      unity_cost: rawMachine.unity_cost,
      research_speed: rawMachine.research_speed,
      footprint: rawMachine.footprint,
      // icon_path: rawMachine.icon_path,
    }

    if (rawMachine.maintenance_cost_units && rawMachine.maintenance_cost_quantity > 0) {
      assert(products.has(rawMachine.maintenance_cost_units), `Product ${rawMachine.maintenance_cost_units} not found in product data.`);
      machine.maintenance_cost = {
        id: products.get(rawMachine.maintenance_cost_units)?.id as Product["id"],
        quantity: rawMachine.maintenance_cost_quantity,
      };
    }

    if (rawMachine.maintenance_generated_units && rawMachine.maintenance_generated_quantity && rawMachine.maintenance_generated_quantity > 0) {
      assert(products.has(rawMachine.maintenance_generated_units), `Product ${rawMachine.maintenance_generated_units} not found in product data.`);
      machine.maintenance_generated = {
        id: products.get(rawMachine.maintenance_generated_units)?.id as Product["id"],
        quantity: rawMachine.maintenance_generated_quantity,
      };
    }

    // if (rawMachine.coolant) {
    //   assert(products.has(rawMachine.coolant.productIn), `Product ${rawMachine.coolant.productIn} not found in product data.`);
    //   assert(products.has(rawMachine.coolant.productOut), `Product ${rawMachine.coolant.productOut} not found in product data.`);
    //   machine.cooling = {
    //     input: [{
    //       id: products.get(rawMachine.coolant.productIn)!.id,
    //       quantity: rawMachine.coolant.quantityIn,
    //       ...(rawMachine.coolant.optional ? { optional: true } : {}),
    //     }],
    //     output: [{
    //       id: products.get(rawMachine.coolant.productOut)!.id,
    //       quantity: rawMachine.coolant.quantityOut,
    //       ...(rawMachine.coolant.optional ? { optional: true } : {}),
    //     }],
    //   }
    // }

    // ResearchLab1 has no recipes in raw data but still produces research.
    // Synthesize a recipe with no inputs and Research Points output.
    if (rawMachine.id === "ResearchLab1") {
      rawMachine.recipes.push({
        id: "ResearchLab1_Research",
        name: rawMachine.name,
        duration: 60,
        isSettlement: false,
        power_multiplier: 1,
        inputs: [],
        outputs: [{
          name: "Product_Virtual_ResearchPoints",
          quantity: rawMachine.research_speed,
        }],
      });
    }

    // Research Labs and Maintenance Depots have optional recycling in game, but this is modeled as multiple recipes
    // We want to collapse these into a single recipe with optional outputs to avoid clutter in the UI 
    // and to allow fractional outputs of recycled items
    if (rawMachine.id.startsWith("ResearchLab") && !rawMachine.id.endsWith("T1")) {
      if (rawMachine.recipes.length > 1) {
        console.warn(`Collapsing recipes for ${rawMachine.id} to only recipes with outputs and making them optional.`);
        rawMachine.recipes = rawMachine.recipes.filter(r => r.outputs.length > 0);
        rawMachine.recipes.forEach(r => r.outputs.forEach(o => o.optional = true));
      }
    }

    // Add Research Points output to all ResearchLab recipes
    if (rawMachine.id.startsWith("ResearchLab")) {
      for (const recipe of rawMachine.recipes) {
        // research_speed is a per-minute rate; convert to per-cycle quantity
        // so that getRecipeQty60 (qty * 60 / duration) recovers research_speed.
        const perCycleQty = (rawMachine.research_speed * recipe.duration) / 60;
        recipe.outputs.push({
          name: "Product_Virtual_ResearchPoints",
          quantity: perCycleQty,
        });
      }
    }
    if (rawMachine.id === "RocketAssemblyDepot") {
      // Rockets are vehicles in the game, not products, so map them onto our synthetic rocket products.
      const rocketProducts: Record<string, string> = { "Rocket I": "Product_RocketT1", "Rocket II": "Product_RocketT2" };
      rawMachine.recipes.forEach(r => r.outputs.forEach(o => o.name = rocketProducts[o.name] ?? o.name));
    }
    if (rawMachine.id === "WasteSortingPlant") {
      // The game exports the sorted scrap as 0: it depends on what the recyclables were made from. The
      // calculator puts that scrap on the recipe that made the recyclables, so the sorter only takes
      // recyclables in, for sizing sorters, their workers and power.
      rawMachine.recipes.forEach(r => r.outputs = r.outputs.filter(o => o.quantity > 0));
    }
    if (rawMachine.id.startsWith("MaintenanceDepot") && !rawMachine.id.endsWith("T0")) {
      if (rawMachine.recipes.length > 1) {
        console.warn(`Collapsing recipes for ${rawMachine.id} to only recipes with Recycling outputs and making them optional.`);
        rawMachine.recipes = rawMachine.recipes.filter(r => r.outputs.find(o => o.name === "Recyclables"));
        rawMachine.recipes.forEach(r => r.outputs.forEach(o => o.name == "Recyclables" ? o.optional = true : null));
      }
    }



    /** Machine Recipes */
    for (const rawRecipe of rawMachine.recipes) {
      // The game shares one recipe ID across machine tiers, each machine carrying its
      // own duration and quantities, so the machine is part of the ID.
      assertGameId("recipe", rawRecipe.id);
      assertGameId("machine", rawMachine.id);
      const newRecipeId = `${rawRecipe.id}@${rawMachine.id}` as Recipe["id"];
      const duration = rawRecipe.duration || 60; // Default to 60 seconds if no duration is specified
      assert(!recipeData.has(newRecipeId), `Duplicate recipe ${newRecipeId}.`);

      const inputs: RecipeProductSerialized[] = rawRecipe.inputs.map(input => {
        const existingProduct = products.get(input.name);
        assert(existingProduct, `Product ${input.name} not found in product data.`);
        existingProduct!.recipes.input.push(newRecipeId);
        return {
          id: existingProduct!.id,
          quantity: getRecipeQty60(input, duration),
        }
      });

      const outputs: RecipeProductSerialized[] = rawRecipe.outputs.map(output => {
        const existingProduct = products.get(output.name);
        assert(existingProduct, `Product ${output.name} not found in product data.`);
        existingProduct!.recipes.output.push(newRecipeId);
        return {
          id: existingProduct!.id,
          quantity: getRecipeQty60(output, duration),
          ...(output.optional ? { optional: true } : {}),
        }
      });

      let tierId = undefined as string | undefined;
      const dedupKey = makeRecipeDeduplicationKey(inputs, outputs);

      if (dupedRecipes.has(dedupKey)) {
        tierId = dedupKey;
        dupedRecipes.get(dedupKey)!.push(newRecipeId);
        const first = dupedRecipes.get(dedupKey)![0];
        recipeData.get(first)!.tiersLink = tierId as Recipe["id"];

      } else
        dupedRecipes.set(dedupKey, [newRecipeId]);

      let recipeType: "recipe" | "settlement" = 'recipe';
      if (rawRecipe.isSettlement)
        recipeType = 'settlement';
      const recipe: RecipeSerialized = {
        id: newRecipeId as Recipe["id"],
        tiersLink: tierId,
        machine: rawMachine.id as Machine["id"],
        origDuration: duration,
        type: recipeType,
        duration: 60, // This is the default with no exceptions... yet
        inputs,
        outputs,
        isMaintenance: inputs.some(i => MAINTENANCE_PRODUCT_IDS.has(i.id)),
        isMaintenanceProducer: outputs.some(o => MAINTENANCE_PRODUCT_IDS.has(o.id)),
        isFarm: rawMachine.id.includes('Farm'),
        usesSolarPower: SOLAR_PANEL_MACHINE_IDS.has(rawMachine.id),
        isRainWaterHarvester: rawMachine.id === "RainwaterHarvester",
        powerMult: rawRecipe.power_multiplier || 1,
      };

      recipeData.set(newRecipeId, recipe);

      // Add the recipe to the products
      (machine.recipes ||= []).push(newRecipeId as Recipe["id"]);
    }

    machineData.set(rawMachine.id, machine as MachineSerialized);
  }

  for (const transport of transportTypes) {
    const machine: MachineSerialized = {
      id: `Balancer${transport.type}` as MachineId,
      name: `Balancer`,
      category_id: "Balancer" as Machine["category_id"],
      workers: 0,
      workers_generated: 0,
      recipes: [],
      buildCosts: [],
      isBalancer: true,
      isFarm: false,
      electricity_consumed: 0,
      electricity_generated: 0,
      computing_consumed: 0,
      computing_generated: 0,
      storage_capacity: 0,
      unity_cost: 0,
      research_speed: 0,
      footprint: [0, 0],
    };
    machineData.set(machine.id, machine);
  }

  const productsById: Map<ProductId, ProductSerialized> = new Map();
  for (const product of products.values()) {
    productsById.set(product.id, product);

    // Make a Balancer recipe for all products, add them to the Balancer machine matching their transport type
    const transport = transportTypes.find(t => t.type === product.transport)!;
    assert(transport, `Transport type ${product.transport} not found for product ${product.name}.`);
    const BalancerMachineId = `Balancer${transport.type}` as MachineId;
    const machine = machineData.get(BalancerMachineId)!;
    assert(machine, `Balancer machine ${BalancerMachineId} not found for product ${product.name}.`);
    const BalancerRecipeId = `Balancer_${product.id}` as RecipeId;

    // Add a Balancer machine and recipe that can pass any item through unchanged
    const BalancerRecipe: RecipeSerialized = {
      id: BalancerRecipeId,
      duration: 60,
      origDuration: 60,
      type: "balancer",
      machine: BalancerMachineId,
      inputs: [{ id: product.id, quantity: 1 }],
      outputs: [{ id: product.id, quantity: 1 }],
      isMaintenance: false,
      isMaintenanceProducer: false,
      isFarm: false,
      usesSolarPower: false,
      isRainWaterHarvester: false,
      powerMult: 1,
    };
    recipeData.set(BalancerRecipe.id, BalancerRecipe);
    machine.recipes.push(BalancerRecipe.id);
    product.recipes.input.push(BalancerRecipe.id);
    product.recipes.output.push(BalancerRecipe.id);
    product.machines.input.push(BalancerMachineId);
    product.machines.output.push(BalancerMachineId);
  }

  return {
    machines: machineData,
    recipes: recipeData,
    products: productsById,
  };
}

/**
 * Add contract recipes to the game data.
 * Contracts are simple buy/sell trades: you pay with one product and receive another.
 * Scaled to 1 input item per 60s, with output quantity = buy_qty / pay_qty.
 */
function addContractRecipes(
  contracts: RawContract[],
  productsById: Map<ProductId, ProductSerialized>,
  machineData: Map<MachineId, MachineSerialized>,
  recipeData: Map<RecipeId, RecipeSerialized>,
) {
  // Create a name→product lookup from productsById (which is keyed by ID)
  const productsByName = new Map<string, ProductSerialized>();
  for (const product of productsById.values()) {
    productsByName.set(product.name, product);
  }

  // Create a single "Contract" machine to hold all contract recipes
  const contractMachineId = "Contract" as MachineId;
  const contractMachine: MachineSerialized = {
    id: contractMachineId,
    name: "Contract",
    category_id: "Contract" as Machine["category_id"],
    workers: 0,
    workers_generated: 0,
    recipes: [],
    buildCosts: [],
    isBalancer: false,
    isFarm: false,
    electricity_consumed: 0,
    electricity_generated: 0,
    computing_consumed: 0,
    computing_generated: 0,
    storage_capacity: 0,
    unity_cost: 0,
    research_speed: 0,
  };
  machineData.set(contractMachineId, contractMachine);

  for (const contract of contracts) {
    const payProduct = productsByName.get(contract.product_to_pay_with_name);
    const buyProduct = productsByName.get(contract.product_to_buy_name);

    if (!payProduct) {
      console.warn(`Contract ${contract.id}: pay product "${contract.product_to_pay_with_name}" not found, skipping.`);
      continue;
    }
    if (!buyProduct) {
      console.warn(`Contract ${contract.id}: buy product "${contract.product_to_buy_name}" not found, skipping.`);
      continue;
    }

    const recipeId = contract.id as RecipeId;

    // Scale to 1 input per 60s: output = buy_qty / pay_qty
    const outputQuantity = contract.product_to_buy_quantity / contract.product_to_pay_with_quantity;

    const recipe: RecipeSerialized = {
      id: recipeId,
      duration: 60,
      origDuration: 60,
      type: "contract",
      machine: contractMachineId,
      inputs: [{ id: payProduct.id, quantity: 1 }],
      outputs: [{ id: buyProduct.id, quantity: outputQuantity }],
      isMaintenance: false,
      isMaintenanceProducer: false,
      isFarm: false,
      usesSolarPower: false,
      isRainWaterHarvester: false,
      powerMult: 1,
    };

    recipeData.set(recipeId, recipe);
    contractMachine.recipes.push(recipeId);

    // Link products to this recipe and machine
    payProduct.recipes.input.push(recipeId);
    buyProduct.recipes.output.push(recipeId);
    if (!payProduct.machines.input.includes(contractMachineId)) {
      payProduct.machines.input.push(contractMachineId);
    }
    if (!buyProduct.machines.output.includes(contractMachineId)) {
      buyProduct.machines.output.push(contractMachineId);
    }
  }

  console.log(`Added ${contractMachine.recipes.length} contract recipes.`);
}

/**
 * Thermal storage steam types to generate synthetic recipes for.
 * Each entry is a steam product that gets a thermal storage recipe.
 */
const thermalStorageSteamTypes = [
  { steamId: "Product_SteamLP" as ProductId },
  { steamId: "Product_SteamHi" as ProductId },
  { steamId: "Product_SteamSp" as ProductId },
];

/**
 * Add synthetic thermal storage recipes to the game data.
 * Models the Thermal Storage building as a steam-to-steam passthrough with configurable loss.
 * Heat is hidden as an intermediate product; the recipes show steam in → steam + water out.
 * The ThermalStorageCalculator (in recipeNodeLogic.ts) modifies output quantities based on loss.
 */
function addThermalStorageRecipes(
  productsById: Map<ProductId, ProductSerialized>,
  machineData: Map<MachineId, MachineSerialized>,
  recipeData: Map<RecipeId, RecipeSerialized>,
) {
  const thermalStorageMachineId = "ThermalStorage" as MachineId;
  const thermalStorageMachine: MachineSerialized = {
    id: thermalStorageMachineId,
    name: "Thermal Storage",
    category_id: "ThermalStorage" as Machine["category_id"],
    workers: 4,
    workers_generated: 0,
    recipes: [],
    buildCosts: [],
    isBalancer: false,
    isFarm: false,
    electricity_consumed: 200,
    electricity_generated: 0,
    computing_consumed: 0,
    computing_generated: 0,
    storage_capacity: 0,
    unity_cost: 0,
    research_speed: 0,
    footprint: [7, 18],
    maintenance_cost: { id: "Product_Virtual_MaintenanceT1" as ProductId, quantity: 3.8 },
  };
  machineData.set(thermalStorageMachineId, thermalStorageMachine);

  const waterProductId = "Product_Water" as ProductId;

  for (const { steamId } of thermalStorageSteamTypes) {
    const steamProduct = productsById.get(steamId);
    const waterProduct = productsById.get(waterProductId);
    if (!steamProduct) {
      console.warn(`Thermal storage: steam product "${steamId}" not found, skipping.`);
      continue;
    }
    if (!waterProduct) {
      console.warn(`Thermal storage: water product not found, skipping.`);
      continue;
    }

    const recipeId = `ThermalStorage_${steamId}` as RecipeId;

    const recipe: RecipeSerialized = {
      id: recipeId,
      duration: 60,
      origDuration: 60,
      type: "thermal-storage",
      machine: thermalStorageMachineId,
      inputs: [
        { id: steamId, quantity: 1800 },
        { id: waterProductId, quantity: 1800 }, // base no-loss throughput; ThermalStorageCalculator sets to steamOutput (steamInput × (1-loss))
      ],
      outputs: [
        { id: steamId, quantity: 1800 },        // base no-loss throughput; ThermalStorageCalculator reduces by loss%
        { id: waterProductId, quantity: 1800 },  // base = steamInput quantity; ThermalStorageCalculator keeps at steamInput
      ],
      isMaintenance: false,
      isMaintenanceProducer: false,
      isFarm: false,
      usesSolarPower: false,
      isRainWaterHarvester: false,
      powerMult: 1,
    };

    recipeData.set(recipeId, recipe);
    thermalStorageMachine.recipes.push(recipeId);

    // Register on steam product (both input and output)
    steamProduct.recipes.input.push(recipeId);
    steamProduct.recipes.output.push(recipeId);
    if (!steamProduct.machines.input.includes(thermalStorageMachineId)) {
      steamProduct.machines.input.push(thermalStorageMachineId);
    }
    if (!steamProduct.machines.output.includes(thermalStorageMachineId)) {
      steamProduct.machines.output.push(thermalStorageMachineId);
    }

    // Register on water product (both input and output)
    waterProduct.recipes.input.push(recipeId);
    waterProduct.recipes.output.push(recipeId);
    if (!waterProduct.machines.input.includes(thermalStorageMachineId)) {
      waterProduct.machines.input.push(thermalStorageMachineId);
    }
    if (!waterProduct.machines.output.includes(thermalStorageMachineId)) {
      waterProduct.machines.output.push(thermalStorageMachineId);
    }
  }

  console.log(`Added ${thermalStorageMachine.recipes.length} thermal storage recipes.`);
}

const microchipLines = [
  { id: "MicrochipLine", name: "Microchip line", stageMachine: "MicrochipMachine" },
  { id: "MicrochipLineT2", name: "Microchip line II", stageMachine: "MicrochipMachineT2" },
];
const MICROCHIP_STAGES = 12;

/**
 * Add a recipe per microchip machine tier that takes silicon wafers all the way to microchips, so it
 * doesn't need a node per stage. Each runs on a made up machine that costs the same as one real machine
 * per stage.
 *
 * That only adds up because every stage of a tier handles the same number of wafers a minute, so they
 * all run at the same count. This fails if the game changes that.
 */
function addMicrochipLineRecipes(
  productsById: Map<ProductId, ProductSerialized>,
  machineData: Map<MachineId, MachineSerialized>,
  recipeData: Map<RecipeId, RecipeSerialized>,
) {
  const waferId = "Product_SiliconWafer" as ProductId;
  const microchipsId = "Product_Microchips" as ProductId;
  const lines: RecipeSerialized[] = [];

  for (const { id, name, stageMachine } of microchipLines) {
    const real = machineData.get(stageMachine);
    assert(real, `Machine ${stageMachine} not found for ${name}.`);
    const machineRecipes = real.recipes.map(r => recipeData.get(r)!);

    // Follow the wafer from stage to stage, adding up everything else that goes in
    const stages: RecipeSerialized[] = [];
    const inputs = new Map<ProductId, Big>();
    let current: RecipeProductSerialized | undefined;
    while (current?.id !== microchipsId) {
      const wafer: ProductId = current?.id ?? waferId;
      const next: RecipeSerialized[] = machineRecipes.filter(r => r.inputs.some(i => i.id === wafer));
      assert(next.length === 1, `${name}: expected one ${stageMachine} recipe using ${wafer}, found ${next.length}.`);
      const stage = next[0];
      assert(!stages.includes(stage), `${name}: ${stage.id} loops back on itself.`);
      assert(stage.outputs.length === 1, `${name}: ${stage.id} should only make one product.`);
      // Quantities are all per 60s, whatever the stage's own duration in the game
      assert(stage.duration === 60, `${name}: ${stage.id} isn't per 60s.`);
      for (const input of stage.inputs) {
        if (input.id === current?.id) {
          assert(input.quantity === current.quantity, `${name}: ${stage.id} uses ${input.quantity} ${input.id} but ${current.quantity} are made.`);
          continue;
        }
        inputs.set(input.id, (inputs.get(input.id) ?? Big(0)).plus(input.quantity));
      }
      stages.push(stage);
      current = stage.outputs[0];
    }
    assert(stages.length === MICROCHIP_STAGES, `${name}: expected ${MICROCHIP_STAGES} stages, found ${stages.length}.`);
    const { origDuration, powerMult } = stages[0];
    assert(stages.every(s => s.origDuration === origDuration && s.powerMult === powerMult), `${name}: stages have different durations or power use.`);

    const count = stages.length;
    const times = (quantity: number) => Big(quantity).times(count).toNumber();
    const timesQuantity = <T extends { quantity: number }>(cost: T): T => ({ ...cost, quantity: times(cost.quantity) });
    assert(real.footprint, `${stageMachine} has no footprint.`);

    const recipeId = `Microchips@${id}` as RecipeId;
    machineData.set(id, {
      ...real,
      id,
      name,
      composedOf: { machine: real.id, count },
      recipes: [recipeId],
      workers: times(real.workers),
      workers_generated: times(real.workers_generated),
      electricity_consumed: times(real.electricity_consumed),
      electricity_generated: times(real.electricity_generated),
      computing_consumed: times(real.computing_consumed),
      computing_generated: times(real.computing_generated),
      storage_capacity: times(real.storage_capacity),
      unity_cost: times(real.unity_cost),
      research_speed: times(real.research_speed),
      buildCosts: real.buildCosts.map(timesQuantity),
      footprint: [real.footprint[0], times(real.footprint[1])],
      ...(real.maintenance_cost ? { maintenance_cost: timesQuantity(real.maintenance_cost) } : {}),
      ...(real.maintenance_generated ? { maintenance_generated: timesQuantity(real.maintenance_generated) } : {}),
    });

    // No tiersLink: the tiers use different amounts of gold
    lines.push({
      id: recipeId,
      machine: id,
      combines: stages.map(s => s.id),
      origDuration,
      type: "recipe",
      duration: 60,
      inputs: [...inputs].map(([productId, quantity]) => ({ id: productId, quantity: quantity.toNumber() })),
      outputs: [{ ...current }],
      isMaintenance: false,
      isMaintenanceProducer: false,
      isFarm: false,
      usesSolarPower: false,
      isRainWaterHarvester: false,
      powerMult,
    });
  }

  for (const line of lines) {
    for (const [side, items] of [["input", line.inputs], ["output", line.outputs]] as const) {
      for (const item of items) {
        const product = productsById.get(item.id)!;
        product.recipes[side].push(line.id);
        product.machines[side].push(line.machine);
      }
    }
  }

  // The recipe picker lists recipes in this order, so put the lines ahead of the single stages
  const stageIds = new Set(lines.flatMap(l => l.combines!));
  const entries = [...recipeData];
  const firstStage = entries.findIndex(([id]) => stageIds.has(id));
  recipeData.clear();
  for (const [id, recipe] of [...entries.slice(0, firstStage), ...lines.map(l => [l.id, l] as const), ...entries.slice(firstStage)])
    recipeData.set(id, recipe);

  console.log(`Added ${lines.length} microchip line recipes.`);
}

// ---------------------------------------------------------------------------
// Space research synthesis
// ---------------------------------------------------------------------------

// PLACEHOLDER VALUES — replace with in-game measurements before merge.
// Capture stage 6 of doc/tasks/space-research-impl.md.
const SPACE_PLACEHOLDERS = {
  // Cargo capacity per launch, by rocket tier
  cap_T1: 40,
  cap_T2: 120,
  // Crew capacity per launch, by rocket tier
  crew_T1: 4,
  crew_T2: 12,
  // Per-launch static fuel quantities (rocket fuel = hydrogen + oxygen + water,
  // each consumed in fixed amounts per launch)
  hydrogen_T1: 140, hydrogen_T2: 320,
  oxygen_T1: 40, oxygen_T2: 90,
  water_T1: 160, water_T2: 160,
  // Space station regimes — single SpaceStation recipe with per-level base + delta.
  // L1 uses Parts1 (basic), L3+ uses Parts2 (advanced). Each regime has its own base
  // (consumption at minLevel) and delta (per +1 level above minLevel).
  station_basic_base_inputs: [
    { id: "Product_Virtual_SpaceStationParts1_AtStation", quantity: 0.25 },
    { id: "Product_Virtual_CrewSupplies_AtStation", quantity: 0 },
    { id: "Product_Virtual_SpaceCrew_AtStation", quantity: 0 },
  ],
  station_basic_delta_inputs: [
    { id: "Product_Virtual_SpaceStationParts1_AtStation", quantity: 0.25 },
    { id: "Product_Virtual_CrewSupplies_AtStation", quantity: 0.4 },
    { id: "Product_Virtual_SpaceCrew_AtStation", quantity: new Big(2).div(24).toNumber() },
  ],
  station_advanced_base_inputs: [
    { id: "Product_Virtual_SpaceStationParts2_AtStation", quantity: 0.75 },
    { id: "Product_Virtual_CrewSupplies_AtStation", quantity: 0.8 },
    { id: "Product_Virtual_SpaceCrew_AtStation", quantity: new Big(4).div(24).toNumber() },
    { id: "Product_Virtual_Electronics4_AtStation", quantity: 2 },
  ],
  station_advanced_delta_inputs: [
    { id: "Product_Virtual_SpaceStationParts2_AtStation", quantity: 0.25 },
    { id: "Product_Virtual_CrewSupplies_AtStation", quantity: 0.4 },
    { id: "Product_Virtual_SpaceCrew_AtStation", quantity: new Big(2).div(24).toNumber() },
    { id: "Product_Virtual_Electronics4_AtStation", quantity: 2 },
  ],
  station_advanced_base_RP: 48,
  station_advanced_delta_RP: 48,
  // Station workforce, per regime. base = headcount at minLevel; delta = +per level.
  // L1 basic regime: 0 + 2(L-1), so L1=0, L2=2.
  // L3+ advanced regime: 4 + 2(L-3), so L3=4, L7=12, L20=38.
  station_basic_base_workers: 0,
  station_basic_delta_workers: 2,
  station_advanced_base_workers: 4,
  station_advanced_delta_workers: 2,
} as const;

/**
 * Synthesize launch recipes on the existing real `RocketLaunchPad` machine.
 * One recipe per (launchable, tier). All inputs and outputs scale continuously like
 * any other recipe — the per-minute throughput model handles fractional rocket counts
 * (e.g. `0.1 launches/min × 40 cargo/launch = 4 cargo/min`). Building count (workers,
 * footprint) is still integer-rounded via the existing `_int` infrastructure constraint
 * applied to every machine — that's separate from recipe rate.
 */
function addLaunchRecipes(
  productsById: Map<ProductId, ProductSerialized>,
  machineData: Map<MachineId, MachineSerialized>,
  recipeData: Map<RecipeId, RecipeSerialized>,
) {
  const launchPadId = "RocketLaunchPad" as MachineId;
  const machine = machineData.get(launchPadId);
  if (!machine) {
    console.warn(`addLaunchRecipes: machine ${launchPadId} not found, skipping.`);
    return;
  }

  type LaunchTier = {
    tier: "T1" | "T2";
    rocketId: string;
    cargoSpace: number;
    crewSpace: number;
    hydrogen: number;
    oxygen: number;
    water: number;
  };

  const tiers: LaunchTier[] = [
    { tier: "T1", rocketId: "Product_RocketT1", cargoSpace: SPACE_PLACEHOLDERS.cap_T1, crewSpace: SPACE_PLACEHOLDERS.crew_T1, hydrogen: SPACE_PLACEHOLDERS.hydrogen_T1, oxygen: SPACE_PLACEHOLDERS.oxygen_T1, water: SPACE_PLACEHOLDERS.water_T1 },
    { tier: "T2", rocketId: "Product_RocketT2", cargoSpace: SPACE_PLACEHOLDERS.cap_T2, crewSpace: SPACE_PLACEHOLDERS.crew_T2, hydrogen: SPACE_PLACEHOLDERS.hydrogen_T2, oxygen: SPACE_PLACEHOLDERS.oxygen_T2, water: SPACE_PLACEHOLDERS.water_T2 },
  ];

  let count = 0;
  for (const launchableId of LAUNCHABLE_PRODUCT_IDS) {
    const launchable = productsById.get(launchableId as ProductId);
    if (!launchable) {
      console.warn(`addLaunchRecipes: launchable product ${launchableId} not found, skipping.`);
      continue;
    }
    const atStationId = atStationProductId(launchableId);
    const atStationProduct = productsById.get(atStationId as ProductId);
    assert(atStationProduct, `addLaunchRecipes: _AtStation product ${atStationId} not found (formatProductData missed it?)`);

    for (const tier of tiers) {
      const rocketProduct = productsById.get(tier.rocketId as ProductId);
      assert(rocketProduct, `addLaunchRecipes: rocket product ${tier.rocketId} not found`);
      const hydrogen = productsById.get("Product_Hydrogen" as ProductId);
      const oxygen = productsById.get("Product_Oxygen" as ProductId);
      const water = productsById.get("Product_Water" as ProductId);
      assert(hydrogen && oxygen && water, "addLaunchRecipes: hydrogen/oxygen/water products missing");

      const stem = launchableId.replace(/^Product_(Virtual_)?/, "");
      const recipeId = `Launch_${stem}_${tier.tier}` as RecipeId;

      const cargoSpace = tier.cargoSpace;
      const inputs: RecipeProductSerialized[] = [
        { id: rocketProduct!.id, quantity: 1 },
        { id: hydrogen!.id, quantity: tier.hydrogen },
        { id: oxygen!.id, quantity: tier.oxygen },
        { id: water!.id, quantity: tier.water },
        { id: launchable.id, quantity: cargoSpace },
      ];
      const outputs: RecipeProductSerialized[] = [
        { id: atStationProduct!.id, quantity: cargoSpace },
      ];

      const recipe: RecipeSerialized = {
        id: recipeId,
        tiersLink: `Launch_${stem}`,
        duration: 60,
        origDuration: 60,
        type: "launch",
        machine: launchPadId,
        inputs,
        outputs,
        isMaintenance: false,
        isMaintenanceProducer: false,
        isFarm: false,
        usesSolarPower: false,
        powerMult: 1,
        isRainWaterHarvester: false,
      };

      recipeData.set(recipeId, recipe);
      machine.recipes.push(recipeId);

      // Register on products
      for (const input of inputs) {
        const p = productsById.get(input.id)!;
        p.recipes.input.push(recipeId);
        if (!p.machines.input.includes(launchPadId)) p.machines.input.push(launchPadId);
      }
      for (const output of outputs) {
        const p = productsById.get(output.id)!;
        p.recipes.output.push(recipeId);
        if (!p.machines.output.includes(launchPadId)) p.machines.output.push(launchPadId);
      }
      count++;
    }
  }

  console.log(`Added ${count} launch recipes to ${launchPadId}.`);
}

/**
 * Synthesize a single SpaceStation machine + recipe with two level regimes:
 *
 * - **Basic regime (L1-L2)**: consumes Parts1 + crew supplies, produces no RP.
 * - **Advanced regime (L3+)**: consumes Parts2 + crew supplies + Electronics4, produces RP.
 *
 * Each regime is `base + (level - regime.minLevel) × delta`. The active level is set
 * by the user on the node (no LP-chosen multiplier). The LP pins `n_X = 1` for
 * space-station nodes so the recipe represents exactly one station instance.
 *
 * Inputs and outputs at the recipe top level are the union of all regimes — needed
 * for stable React Flow handles regardless of which level the user picks.
 */
function addSpaceStationRecipe(
  productsById: Map<ProductId, ProductSerialized>,
  machineData: Map<MachineId, MachineSerialized>,
  recipeData: Map<RecipeId, RecipeSerialized>,
) {
  const machineId = "SpaceStation" as MachineId;
  const recipeId = "SpaceStation_Recipe" as RecipeId;
  const partsBuildCost = productsById.get("Product_SpaceStationParts2" as ProductId);
  assert(partsBuildCost, "addSpaceStationRecipe: build cost product not found");

  const machine: MachineSerialized = {
    id: machineId,
    name: "Space Station",
    category_id: "SpaceStation" as Machine["category_id"],
    workers: 0,
    workers_generated: 0,
    recipes: [],
    buildCosts: [{ id: partsBuildCost!.id, quantity: 1 }],
    isBalancer: false,
    isFarm: false,
    electricity_consumed: 0,
    electricity_generated: 0,
    computing_consumed: 0,
    computing_generated: 0,
    storage_capacity: 0,
    unity_cost: 0,
    research_speed: 0,
  };
  machineData.set(machineId, machine);

  const rpProduct = productsById.get("Product_Virtual_SpaceResearchPoints" as ProductId);
  assert(rpProduct, "addSpaceStationRecipe: Product_Virtual_SpaceResearchPoints not found");

  // Note: the over-delivery of crew (a whole rocket's worth vs the station's partial
  // demand) is sunk by marking the crew-launch *output* optional (see addCrewLaunchRecipes),
  // not the station's input. Optional-output lets the LP's loose constraint run
  // production >= consumption; optional-input would instead allow a deficit, which is wrong.
  const mapInputs = (entries: readonly { id: string; quantity: number }[]): RecipeProductSerialized[] =>
    entries.map(e => {
      const p = productsById.get(e.id as ProductId);
      assert(p, `addSpaceStationRecipe: input product ${e.id} not found`);
      return { id: p!.id, quantity: e.quantity };
    });

  const basic = {
    minLevel: 1,
    maxLevel: 2,
    base: {
      inputs: mapInputs(SPACE_PLACEHOLDERS.station_basic_base_inputs),
      outputs: [] as RecipeProductSerialized[],
      workers: SPACE_PLACEHOLDERS.station_basic_base_workers,
    },
    delta: {
      inputs: mapInputs(SPACE_PLACEHOLDERS.station_basic_delta_inputs),
      outputs: [] as RecipeProductSerialized[],
      workers: SPACE_PLACEHOLDERS.station_basic_delta_workers,
    },
  };

  const advanced = {
    minLevel: 3,
    maxLevel: 100,
    base: {
      inputs: mapInputs(SPACE_PLACEHOLDERS.station_advanced_base_inputs),
      outputs: [{ id: rpProduct!.id, quantity: SPACE_PLACEHOLDERS.station_advanced_base_RP }] as RecipeProductSerialized[],
      workers: SPACE_PLACEHOLDERS.station_advanced_base_workers,
    },
    delta: {
      inputs: mapInputs(SPACE_PLACEHOLDERS.station_advanced_delta_inputs),
      outputs: [{ id: rpProduct!.id, quantity: SPACE_PLACEHOLDERS.station_advanced_delta_RP }] as RecipeProductSerialized[],
      workers: SPACE_PLACEHOLDERS.station_advanced_delta_workers,
    },
  };

  // Union of inputs across regimes for handle stability.
  const inputUnion = new Map<ProductId, RecipeProductSerialized>();
  for (const r of [basic, advanced]) {
    for (const src of [r.base.inputs, r.delta.inputs]) {
      for (const p of src) {
        if (!inputUnion.has(p.id)) {
          inputUnion.set(p.id, { id: p.id, quantity: 0 });
        }
      }
    }
  }
  const inputs = Array.from(inputUnion.values());
  const outputs: RecipeProductSerialized[] = [{ id: rpProduct!.id, quantity: 0 }];

  const recipe: RecipeSerialized = {
    id: recipeId,
    duration: 60,
    origDuration: 60,
    type: "space-station",
    machine: machineId,
    inputs,
    outputs,
    levelRegimes: [basic, advanced],
    defaultLevel: 3,
    isMaintenance: false,
    isMaintenanceProducer: false,
    isFarm: false,
    usesSolarPower: false,
    powerMult: 1,
    isRainWaterHarvester: false,
  };

  recipeData.set(recipeId, recipe);
  machine.recipes.push(recipeId);

  for (const input of inputs) {
    const p = productsById.get(input.id)!;
    p.recipes.input.push(recipeId);
    if (!p.machines.input.includes(machineId)) p.machines.input.push(machineId);
  }
  for (const output of outputs) {
    const p = productsById.get(output.id)!;
    p.recipes.output.push(recipeId);
    if (!p.machines.output.includes(machineId)) p.machines.output.push(machineId);
  }

  console.log(`Added unified SpaceStation recipe with ${recipe.levelRegimes!.length} level regimes.`);
}

/**
 * Synthesize crew-launch recipes (T1/T2) on the real `RocketLaunchPad` machine.
 *
 * Crew launches mirror cargo launches in shape (1 rocket + fixed fuel → `_AtStation`
 * crew virtual) but have no ground-side crew input: in the game, crew is workforce
 * the station consumes per-level, not something produced on the ground. The minimum
 * cadence (one launch every 24 in-game months for refresh/rotation) is encoded via
 * `minRate = 1/24` so the LP can't drive the launch rate to zero even when station
 * crew demand is below that floor.
 */
function addCrewLaunchRecipes(
  productsById: Map<ProductId, ProductSerialized>,
  machineData: Map<MachineId, MachineSerialized>,
  recipeData: Map<RecipeId, RecipeSerialized>,
) {
  const launchPadId = "RocketLaunchPad" as MachineId;
  const machine = machineData.get(launchPadId);
  if (!machine) {
    console.warn(`addCrewLaunchRecipes: machine ${launchPadId} not found, skipping.`);
    return;
  }
  const atStationProduct = productsById.get("Product_Virtual_SpaceCrew_AtStation" as ProductId);
  assert(atStationProduct, "addCrewLaunchRecipes: SpaceCrew_AtStation product not found");
  const hydrogen = productsById.get("Product_Hydrogen" as ProductId);
  const oxygen = productsById.get("Product_Oxygen" as ProductId);
  const water = productsById.get("Product_Water" as ProductId);
  assert(hydrogen && oxygen && water, "addCrewLaunchRecipes: hydrogen/oxygen/water products missing");

  const minRate = new Big(1).div(24).toNumber();

  type CrewTier = {
    tier: "T1" | "T2";
    rocketId: string;
    crewSpace: number;
    hydrogen: number;
    oxygen: number;
    water: number;
  };
  const tiers: CrewTier[] = [
    { tier: "T1", rocketId: "Product_RocketT1", crewSpace: SPACE_PLACEHOLDERS.crew_T1, hydrogen: SPACE_PLACEHOLDERS.hydrogen_T1, oxygen: SPACE_PLACEHOLDERS.oxygen_T1, water: SPACE_PLACEHOLDERS.water_T1 },
    { tier: "T2", rocketId: "Product_RocketT2", crewSpace: SPACE_PLACEHOLDERS.crew_T2, hydrogen: SPACE_PLACEHOLDERS.hydrogen_T2, oxygen: SPACE_PLACEHOLDERS.oxygen_T2, water: SPACE_PLACEHOLDERS.water_T2 },
  ];

  for (const tier of tiers) {
    const rocketProduct = productsById.get(tier.rocketId as ProductId);
    assert(rocketProduct, `addCrewLaunchRecipes: rocket product ${tier.rocketId} not found`);

    const recipeId = `Launch_Crew_${tier.tier}` as RecipeId;
    const inputs: RecipeProductSerialized[] = [
      { id: rocketProduct!.id, quantity: 1 },
      { id: hydrogen!.id, quantity: tier.hydrogen },
      { id: oxygen!.id, quantity: tier.oxygen },
      { id: water!.id, quantity: tier.water },
    ];
    const outputs: RecipeProductSerialized[] = [
      // Optional: a whole rocket over-delivers crew vs the station's partial demand
      // (e.g. 2 T1 launches carry 8 crew for a station of 6). Optional-output lets the
      // LP run production >= consumption and sink the surplus. Marking the station's
      // input optional instead would allow a deficit (under-crewed station) — wrong.
      { id: atStationProduct!.id, quantity: tier.crewSpace, optional: true },
    ];

    const recipe: RecipeSerialized = {
      id: recipeId,
      tiersLink: "Launch_Crew",
      duration: 60,
      origDuration: 60,
      type: "launch",
      machine: launchPadId,
      inputs,
      outputs,
      minRate,
      isMaintenance: false,
      isMaintenanceProducer: false,
      isFarm: false,
      usesSolarPower: false,
      powerMult: 1,
      isRainWaterHarvester: false,
    };

    recipeData.set(recipeId, recipe);
    machine.recipes.push(recipeId);

    for (const input of inputs) {
      const p = productsById.get(input.id)!;
      p.recipes.input.push(recipeId);
      if (!p.machines.input.includes(launchPadId)) p.machines.input.push(launchPadId);
    }
    for (const output of outputs) {
      const p = productsById.get(output.id)!;
      p.recipes.output.push(recipeId);
      if (!p.machines.output.includes(launchPadId)) p.machines.output.push(launchPadId);
    }
  }

  console.log(`Added ${tiers.length} crew launch recipes to ${launchPadId}.`);
}

/**
 * Generate a deduplication key for recipes based on their inputs and outputs.
 * This key is used to identify recipes that are functionally the same, even if they have different IDs.
 * 
 * Outputs are listed with their inputs at ratio, with a placeholder for no outputs / inputs.
 */
const makeRecipeDeduplicationKey = (inputs: RecipeSerialized["inputs"], outputs: RecipeSerialized["outputs"]) => {
  const emptyProduct = [{ id: "None", quantity: 1 }];
  const key = (outputs.length > 0 ? outputs : emptyProduct).sort().map(output => {
    return `${output.id}:${(inputs.length > 0 ? inputs : emptyProduct).sort().map(i => `${i.id}:${i.quantity / output.quantity}`).join('+')}`;
  }).join(',');
  return createHash("shake256", { outputLength: 32 }).update(key).digest("hex");
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
}

function formatColor(rawColor: RawProduct["color"]): string {
  // Convert the raw color from (r, g, b, a) format to hex format
  const rgba = rawColor.replace(/[()]/g, "").split(",").map(Number);
  const [r, g, b] = rgba;
  return rgbToHex(r, g, b);
}

function makeHousingRecipe(rawMachine: RawMachine, adjustments: Record<string, Big>): RawRecipe {
  rawMachine.isSettlement = true;
  // Storage capacity is the number of workers it makes
  const baseRatios = housingBaseRatios(rawMachine.storage_capacity);

  return {
    id: rawMachine.id + "_Workers",
    name: rawMachine.name,
    duration: 60,
    isSettlement: true,
    power_multiplier: 1,
    inputs: baseRatios.inputs.map(i => {
      return {
        name: i.name,
        quantity: i.quantity.mul(adjustments[i.name] ?? Big(1)).toNumber(),
      }
    }),
    outputs: baseRatios.outputs.map(o => {
      return {
        name: o.name,
        quantity: o.quantity.mul(adjustments[o.name] ?? Big(1)).toNumber(),
      }
    }),
  }
}

/**
 * Return the amount of each input required for 1 full settlement
 * Base amounts used here are per 1000 workers. 
 * https://wiki.coigame.com/Settlement
 */
function housingBaseRatios(workersPer: number): {
  inputs: {
    name: string;
    quantity: Big;
  }[],
  outputs: {
    name: string;
    quantity: Big;
  }[]
} {
  const inputRatio = Big(workersPer).div(1000);

  return {
    inputs: [{
      name: "Water",
      quantity: inputRatio.mul(48),
    }, {
      name: "Household goods",
      quantity: inputRatio.mul(10),
    }, {
      name: "Household appliances",
      quantity: inputRatio.mul(7),
    }, {
      name: "Electricity",
      quantity: inputRatio.mul(1100), // 1.1 MW per 80 workers
    }, {
      name: "Computing",
      quantity: inputRatio.mul(57.6), // 57.6 TFlops per 80 workers
    }, {
      name: "Luxury goods",
      quantity: inputRatio.mul(3.6),
    }, {
      name: "Consumer electronics",
      quantity: inputRatio.mul(3.6),
    }, {
      name: "Medical Supplies",
      quantity: inputRatio.mul(5),
    }, {
      name: "Medical Supplies II",
      quantity: inputRatio.mul(5),
    }, {
      name: "Medical Supplies III",
      quantity: inputRatio.mul(5),
    }, {
      name: "Potato",
      quantity: inputRatio.mul(42),
    }, {
      name: "Corn",
      quantity: inputRatio.mul(30),
    }, {
      name: "Bread",
      quantity: inputRatio.mul(20),
    }, {
      name: "Meat",
      quantity: inputRatio.mul(27),
    }, {
      name: "Eggs",
      quantity: inputRatio.mul(30),
    }, {
      name: "Tofu",
      quantity: inputRatio.mul(18),
    }, {
      name: "Sausage",
      quantity: inputRatio.mul(33.5),
    }, {
      name: "Vegetables",
      quantity: inputRatio.mul(42),
    }, {
      name: "Fruit",
      quantity: inputRatio.mul(31.5),
    }, {
      name: "Snack",
      quantity: inputRatio.mul(26),
    }, {
      name: "Cake",
      quantity: inputRatio.mul(25),
    }],
    outputs: [
      {
        name: "Product_Virtual_Workers",
        quantity: Big(workersPer),
      }, {
        name: "Waste water",
        quantity: inputRatio.mul(40),
      }, {
        name: "Waste",
        quantity: inputRatio.mul(29.3),
      }, {
        name: "Biomass",
        quantity: Big(0),
      }, {
        name: "Recyclables",
        quantity: Big(0),
      }
    ]
  };
}
