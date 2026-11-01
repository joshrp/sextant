import { describe, expect, test } from "vitest";
import { loadData, type RecipeId } from "./graph/loadJsonData";
import { initialNodes } from "./graph/nodes";
import { currentRecipeDataVersion, migrateNodeRecipeIds, migrateRecipeId, UNVERSIONED_RECIPE_DATA, type RecipeMigrations } from "./recipeMigration";
import recipeMigrations from "../recipeMigrations";
import { oldSaveNodes } from "../test/fixtures/oldSave";

const { recipes } = loadData();
const id = (s: string) => s as RecipeId;

describe("migrateRecipeId", () => {
  const migrations: RecipeMigrations = {
    groups: [
      { version: 1, gameVersion: "1", gameMigrationVersion: 1, map: { A: "B", X: "Y" }, removed: [] },
      // Update 2 renames B, and reintroduces A as a new recipe
      { version: 2, gameVersion: "2", gameMigrationVersion: 2, map: { B: "C" }, removed: [] },
    ],
  };

  test("maps an old ID", () => {
    expect(migrateRecipeId(id("X"), 0, migrations)).toBe("Y");
  });

  test("walks a save from before every update through all of them", () => {
    expect(migrateRecipeId(id("A"), 0, migrations)).toBe("C");
  });

  test("only applies updates newer than the save", () => {
    expect(migrateRecipeId(id("B"), 1, migrations)).toBe("C");
    // A in a version 1 save is the reintroduced recipe, not the one update 1 renamed
    expect(migrateRecipeId(id("A"), 1, migrations)).toBe("A");
    expect(migrateRecipeId(id("B"), 2, migrations)).toBe("B");
  });

  test("leaves unknown IDs alone", () => {
    expect(migrateRecipeId(id("Z"), 0, migrations)).toBe("Z");
  });

  test("refuses a save from a newer calculator", () => {
    expect(() => migrateRecipeId(id("A"), 3, migrations)).toThrow(/newer/);
  });

  test("loads every version file, counting up from 1", () => {
    expect(recipeMigrations.groups.length).toBeGreaterThan(0);
    expect(recipeMigrations.groups.map(g => g.version)).toEqual(recipeMigrations.groups.map((_, i) => i + 1));
    expect(currentRecipeDataVersion()).toBe(recipeMigrations.groups.length);
  });

  test("every migration target exists in the game data", () => {
    for (const group of recipeMigrations.groups) {
      for (const old of Object.keys(group.map)) {
        expect(recipes.has(migrateRecipeId(id(old), group.version - 1)), old).toBe(true);
      }
    }
  });

  test.each(oldSaveNodes.map(({ node, expected }) => [node.data.recipeId, expected]))(
    "%s loads as %s",
    (old, expected) => {
      expect(migrateRecipeId(old, UNVERSIONED_RECIPE_DATA)).toBe(expected);
    },
  );
});

describe("migrateNodeRecipeIds", () => {
  test("changes recipeId but not the node ID", () => {
    const [migrated] = migrateNodeRecipeIds([oldSaveNodes[0].node], UNVERSIONED_RECIPE_DATA);
    expect(migrated.id).toBe(oldSaveNodes[0].node.id);
    expect(migrated.data.recipeId).toBe(oldSaveNodes[0].expected);
  });

  test("returns unchanged nodes as the same object", () => {
    const annotation = { id: "a", type: "annotation-node", position: { x: 0, y: 0 }, data: { text: "hi" } };
    const current = { ...oldSaveNodes[0].node, data: { ...oldSaveNodes[0].node.data, recipeId: oldSaveNodes[0].expected } };
    const [a, c] = migrateNodeRecipeIds([annotation, current], UNVERSIONED_RECIPE_DATA);
    expect(a).toBe(annotation);
    expect(c).toBe(current);
  });
});

test("hard-coded default graph recipes exist", () => {
  for (const node of initialNodes) {
    expect(recipes.has(node.data.recipeId), node.data.recipeId).toBe(true);
  }
});
