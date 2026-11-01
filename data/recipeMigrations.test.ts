import { describe, expect, test } from "vitest";
import type { MachineId, ProductId, RecipeId } from "../app/factory/graph/loadJsonData";
import { buildRecipeMigration, migrationLogEntry, nextMigrationGroup, type GameRecipeMigrations } from "./recipeMigrations";

const recipe = (id: string, machine: string, inputs: string[] = ["In"], outputs: string[] = ["Out"]) => ({
  id: id as RecipeId,
  machine: machine as MachineId,
  inputs: inputs.map(p => ({ id: p as ProductId, quantity: 1 })),
  outputs: outputs.map(p => ({ id: p as ProductId, quantity: 1 })),
});
const byId = (...rs: ReturnType<typeof recipe>[]) => Object.fromEntries(rs.map(r => [r.id, r]));
const game = (map: Record<string, string>): GameRecipeMigrations => ({ game_version: "1", migrations: [{ version: 1, map }] });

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

  test("skips recipes that still exist", () => {
    const both = byId(recipe("Balancer_X", "Balancer"));
    expect(buildRecipeMigration(both, both, game({}))).toEqual({ map: {}, byProducts: [], unmapped: [] });
  });
});

describe("nextMigrationGroup", () => {
  test("numbers each group as the next version", () => {
    const one = nextMigrationGroup([], "0.8.8", { A: "B" })!;
    expect(one).toEqual({ version: 1, gameVersion: "0.8.8", map: { A: "B" } });
    expect(nextMigrationGroup([one], "0.9", { B: "C" })).toEqual({ version: 2, gameVersion: "0.9", map: { B: "C" } });
  });

  test("skips an update that moved nothing", () => {
    expect(nextMigrationGroup([], "1.0", {})).toBeNull();
  });
});

test("log entry names the version, its file, and what needs checking", () => {
  const entry = migrationLogEntry({ version: 2, gameVersion: "0.9", map: { A: "A@M", B: "B@M" } }, ["B"], ["Gone"], "2027-01-01");
  expect(entry).toContain("## v2: game 0.9 (2027-01-01)");
  expect(entry).toContain("TODO");
  expect(entry).toContain("`v2.json`, 2 recipes remapped");
  expect(entry).toContain("check by hand: `B`");
  expect(entry).toContain("won't load: `Gone`");
});
