import { describe, expect, test } from "vitest";
import { loadData, type RecipeId } from "./graph/loadJsonData";
import { initialNodes } from "./graph/nodes";
import { currentRecipeDataVersion, migrateFactoryRecipes, migrateRecipeId, UNVERSIONED_RECIPE_DATA, type RecipeMigrations } from "./recipeMigration";
import recipeMigrations from "../recipeMigrations";
import { oldSaveNodes, removedRecipeSave } from "../test/fixtures/oldSave";

const { recipes } = loadData();
const id = (s: string) => s as RecipeId;

describe("migrateRecipeId", () => {
  const migrations: RecipeMigrations = {
    groups: [
      { version: 1, gameVersion: "1", gameMigrationVersion: 1, map: { A: "B", X: "Y" }, removed: ["Gone"] },
      // Update 2 renames B, reintroduces A as a new recipe, and reuses the removed ID Gone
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

  test("returns null for a recipe removed from the game", () => {
    expect(migrateRecipeId(id("Gone"), 0, migrations)).toBeNull();
    // Gone in a version 1 save is the reused ID, not the removed recipe
    expect(migrateRecipeId(id("Gone"), 1, migrations)).toBe("Gone");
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
        expect(recipes.has(migrateRecipeId(id(old), group.version - 1)!), old).toBe(true);
      }
    }
  });

  test("every removed recipe is gone from the game data", () => {
    for (const group of recipeMigrations.groups) {
      for (const removed of group.removed) expect(recipes.has(id(removed)), removed).toBe(false);
    }
  });

  test.each(oldSaveNodes.map(({ node, expected }) => [node.data.recipeId, expected]))(
    "%s loads as %s",
    (old, expected) => {
      expect(migrateRecipeId(old, UNVERSIONED_RECIPE_DATA)).toBe(expected);
    },
  );
});

describe("migrateFactoryRecipes", () => {
  test("changes recipeId but not the node ID", () => {
    const { nodes, changed } = migrateFactoryRecipes([oldSaveNodes[0].node], [], UNVERSIONED_RECIPE_DATA);
    expect(nodes[0].id).toBe(oldSaveNodes[0].node.id);
    expect(nodes[0].data.recipeId).toBe(oldSaveNodes[0].expected);
    expect(changed).toBe(true);
  });

  test("returns unchanged nodes as the same object", () => {
    const annotation = { id: "a", type: "annotation-node", position: { x: 0, y: 0 }, data: { text: "hi" } };
    const current = { ...oldSaveNodes[0].node, data: { ...oldSaveNodes[0].node.data, recipeId: oldSaveNodes[0].expected } };
    const { nodes: [a, c], changed } = migrateFactoryRecipes([annotation, current], [], UNVERSIONED_RECIPE_DATA);
    expect(a).toBe(annotation);
    expect(c).toBe(current);
    expect(changed).toBe(false);
  });

  test("drops nodes whose recipe was removed from the game, with their edges", () => {
    const { nodes, edges, removedRecipes, changed } = migrateFactoryRecipes(removedRecipeSave.nodes, removedRecipeSave.edges, UNVERSIONED_RECIPE_DATA);
    expect(nodes.map(n => n.id)).toEqual([removedRecipeSave.keptNodeId]);
    expect(nodes[0].data.recipeId).toBe(removedRecipeSave.keptRecipe);
    expect(edges).toEqual([]);
    expect(removedRecipes).toEqual([removedRecipeSave.removedRecipe]);
    expect(changed).toBe(true);
  });
});

test("hard-coded default graph recipes exist", () => {
  for (const node of initialNodes) {
    expect(recipes.has(node.data.recipeId), node.data.recipeId).toBe(true);
  }
});
