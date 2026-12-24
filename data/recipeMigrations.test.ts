import { describe, expect, test } from "vitest";
import type { MachineId, ProductId, RecipeId } from "../app/factory/graph/loadJsonData";
import type { RecipeMigration } from "../app/factory/recipeMigration";
import { assertGameId, buildRecipeMigration, isAlreadyLatest, migrationLogEntry, missingIds, newGameMigrations, nextMigrationGroup, type GameRecipeMigrations } from "./recipeMigrations";

const recipe = (id: string, machine: string, inputs: string[] = ["In"], outputs: string[] = ["Out"]) => ({
  id: id as RecipeId,
  machine: machine as MachineId,
  inputs: inputs.map(p => ({ id: p as ProductId, quantity: 1 })),
  outputs: outputs.map(p => ({ id: p as ProductId, quantity: 1 })),
});
const byId = (...rs: ReturnType<typeof recipe>[]) => Object.fromEntries(rs.map(r => [r.id, r]));
const game = (map: Record<string, string>) => [map];
const group = (version: number, map: Record<string, string>, removed: string[] = []): RecipeMigration =>
  ({ version, gameVersion: String(version), gameMigrationVersion: version * 100, map, removed });

describe("buildRecipeMigration", () => {
  test("keeps each tier on its own machine when the game merges IDs", () => {
    const old = byId(recipe("MakeT1", "Slow"), recipe("MakeT2", "Fast"));
    const now = byId(recipe("Make@Fast", "Fast"), recipe("Make@Slow", "Slow"));
    const { map } = buildRecipeMigration(old, now, game({ MakeT1: "Make", MakeT2: "Make" }));
    expect(map).toEqual({ MakeT1: "Make@Slow", MakeT2: "Make@Fast" });
  });

  test("maps an unchanged game ID and a `_N` de-duplicated ID onto their machines", () => {
    const old = byId(recipe("Crop", "FarmT1"), recipe("Crop_1", "FarmT2"));
    const now = byId(recipe("Crop@FarmT1", "FarmT1"), recipe("Crop@FarmT2", "FarmT2"));
    expect(buildRecipeMigration(old, now, game({})).map).toEqual({ Crop: "Crop@FarmT1", Crop_1: "Crop@FarmT2" });
  });

  test("falls back to the only recipe on the machine with the same products", () => {
    const old = byId(recipe("Synthetic", "Depot", ["Steel"], ["Rocket"]));
    const now = byId(recipe("Real@Depot", "Depot", ["Steel"], ["Rocket"]), recipe("Other@Depot", "Depot", ["Steel"], ["Car"]));
    expect(buildRecipeMigration(old, now, game({}))).toEqual({ map: { Synthetic: "Real@Depot" }, byProducts: ["Synthetic"], unmapped: [] });
  });

  test("reports recipes it can't place, including ambiguous product matches", () => {
    const old = byId(recipe("Gone", "M", ["A"], ["B"]), recipe("Ambiguous", "M"));
    const now = byId(recipe("One@M", "M"), recipe("Two@M", "M"));
    expect(buildRecipeMigration(old, now, game({}))).toEqual({ map: {}, byProducts: [], unmapped: ["Gone", "Ambiguous"] });
  });

  describe("from IDs that already have the machine (game 0.8.8 onwards)", () => {
    test("applies the game's rename to the game recipe ID and keeps the machine", () => {
      const old = byId(recipe("Make@Slow", "Slow"));
      const now = byId(recipe("Build@Slow", "Slow"));
      expect(buildRecipeMigration(old, now, game({ Make: "Build" })).map).toEqual({ "Make@Slow": "Build@Slow" });
    });

    test("prefers the game's rename over a product match on the same machine", () => {
      // The renamed recipe changed products, and another recipe now has the old products
      const old = byId(recipe("Make@M", "M", ["In"], ["Out"]));
      const now = byId(recipe("Build@M", "M", ["In"], ["Better"]), recipe("Other@M", "M", ["In"], ["Out"]));
      expect(buildRecipeMigration(old, now, game({ Make: "Build" }))).toEqual({ map: { "Make@M": "Build@M" }, byProducts: [], unmapped: [] });
    });

    test("doesn't strip a `_N` that's part of the game's ID", () => {
      const old = byId(recipe("Thing_1@M", "M", ["A"], ["B"]));
      const now = byId(recipe("Thing@M", "M", ["C"], ["D"]));
      expect(buildRecipeMigration(old, now, game({})).unmapped).toEqual(["Thing_1@M"]);
    });
  });

  test("skips recipes that still exist", () => {
    const both = byId(recipe("Balancer_X", "Balancer"));
    expect(buildRecipeMigration(both, both, game({}))).toEqual({ map: {}, byProducts: [], unmapped: [] });
  });
});

describe("newGameMigrations", () => {
  const gameFile: GameRecipeMigrations = { game_version: "2", migrations: [{ version: 316, map: { A: "B" } }, { version: 400, map: { B: "C" } }] };

  test("only returns the game's migrations newer than the ones already used", () => {
    expect(newGameMigrations(gameFile, 0)).toEqual([{ A: "B" }, { B: "C" }]);
    expect(newGameMigrations(gameFile, 316)).toEqual([{ B: "C" }]);
    expect(newGameMigrations(gameFile, 400)).toEqual([]);
  });

  test("refuses game recipe IDs containing @", () => {
    expect(() => newGameMigrations({ game_version: "2", migrations: [{ version: 1, map: { A: "B@Fast" } }] }, 0)).toThrow(/contains "@"/);
  });
});

test("assertGameId refuses IDs containing @, which recipe IDs use to join the machine", () => {
  expect(() => assertGameId("recipe", "CpAssembly")).not.toThrow();
  expect(() => assertGameId("machine", "Assembly@2")).toThrow(/Remap it in data\/reformat.ts/);
});

describe("nextMigrationGroup", () => {
  const gameFile = (version: string, ...migrationVersions: number[]): GameRecipeMigrations =>
    ({ game_version: version, migrations: migrationVersions.map(v => ({ version: v, map: {} })) });

  test("numbers each group as the next version and records the game migrations it used", () => {
    const one = nextMigrationGroup([], gameFile("0.8.8", 316), { A: "B" }, [])!;
    expect(one).toEqual({ version: 1, gameVersion: "0.8.8", gameMigrationVersion: 316, map: { A: "B" }, removed: [] });
    expect(nextMigrationGroup([one], gameFile("0.9", 316, 400), { B: "C" }, ["Gone"]))
      .toEqual({ version: 2, gameVersion: "0.9", gameMigrationVersion: 400, map: { B: "C" }, removed: ["Gone"] });
  });

  test("keeps the game migration version when the game adds none", () => {
    expect(nextMigrationGroup([group(1, { A: "B" })], gameFile("0.9"), { B: "C" }, [])!.gameMigrationVersion).toBe(100);
  });

  test("adds a version for an update that only removed recipes", () => {
    expect(nextMigrationGroup([], gameFile("1.0"), {}, ["Gone"])?.removed).toEqual(["Gone"]);
  });

  test("skips an update that moved nothing", () => {
    expect(nextMigrationGroup([], gameFile("1.0"), {}, [])).toBeNull();
  });
});

test("isAlreadyLatest spots a re-run against the old gameData.ts", () => {
  const existing = [group(1, { A: "A@M" }), group(2, { B: "C@M", D: "D@M" }, ["Gone"])];
  expect(isAlreadyLatest(existing, { B: "C@M", D: "D@M" }, ["Gone"])).toBe(true);
  expect(isAlreadyLatest(existing, { B: "C@M", E: "E@M" }, [])).toBe(false);
  expect(isAlreadyLatest(existing, {}, ["Other"])).toBe(false);
  expect(isAlreadyLatest([], { A: "B" }, [])).toBe(false);
});

test("missingIds lists products and machines that disappeared", () => {
  const ids = (...xs: string[]) => Object.fromEntries(xs.map(id => [id, { id }]));
  const old = { products: ids("Iron", "Copper"), machines: ids("Smelter"), recipes: {} };
  const now = { products: ids("Iron"), machines: ids("SmelterT2"), recipes: {} };
  expect(missingIds(old as never, now as never)).toEqual({ products: ["Copper"], machines: ["Smelter"] });
});

test("log entry names the version, its file, and what needs checking", () => {
  const entry = migrationLogEntry(group(2, { A: "A@M", B: "B@M" }, ["Gone"]), ["B"], "2027-01-01");
  expect(entry).toContain("## v2: game 2 (2027-01-01)");
  expect(entry).toContain("TODO: describe");
  expect(entry).toContain("`v2.json`, 2 recipes remapped");
  expect(entry).toContain("check by hand: `B`");
  expect(entry).toContain("dropped from saved factories with a message: `Gone`");
  expect(entry).toContain("oldSave.ts");
});
