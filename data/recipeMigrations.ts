import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RecipeId, RecipeSerialized } from "../app/factory/graph/loadJsonData";
import type { RecipeMigration } from "../app/factory/recipeMigration";

type RecipeLike = Pick<RecipeSerialized, "id" | "machine" | "inputs" | "outputs">;

/** The game's own old → new recipe ID maps (`data/raw/recipe_migrations.json`), ordered by save version. */
export type GameRecipeMigrations = {
  game_version: string;
  migrations: { version: number; map: Record<string, string> }[];
};

/**
 * Work out where each recipe in `oldRecipes` went in `newRecipes`, for recipes whose ID no longer exists.
 * A recipe must stay on its machine, so candidates are only accepted on the old recipe's machine:
 * 1. The game's migration map applied to the old ID, then `<id>@<machine>`
 * 2. The old ID (or the old ID without a `_N` de-duplication suffix) as `<id>@<machine>`
 * 3. The only recipe on that machine with the same input and output products
 * Returns the map, which entries came from the product match (worth checking by hand),
 * and the old IDs that couldn't be placed (recipes removed from the game).
 */
export function buildRecipeMigration(
  oldRecipes: Record<string, RecipeLike>,
  newRecipes: Record<string, RecipeLike>,
  game: GameRecipeMigrations,
): { map: Record<string, string>; byProducts: string[]; unmapped: string[] } {
  const map: Record<string, string> = {};
  const byProducts: string[] = [];
  const unmapped: string[] = [];

  const applyGame = (id: string) => game.migrations.reduce((acc, { map }) => map[acc] ?? acc, id);
  const productKey = (r: RecipeLike) =>
    [r.inputs, r.outputs].map(ps => ps.map(p => p.id).sort().join(",")).join("->");

  for (const [oldId, oldRecipe] of Object.entries(oldRecipes)) {
    if (oldId in newRecipes) continue;
    const machine = oldRecipe.machine;
    const onMachine = (id: string) => newRecipes[`${id}@${machine}`]?.machine === machine ? `${id}@${machine}` : undefined;

    const unsuffixed = oldId.replace(/_\d+$/, "");
    const byId = onMachine(applyGame(oldId)) ?? onMachine(applyGame(unsuffixed));
    if (byId) {
      map[oldId] = byId;
      continue;
    }

    const key = productKey(oldRecipe);
    const sameProducts = Object.values(newRecipes).filter(r => r.machine === machine && productKey(r) === key);
    if (sameProducts.length === 1) {
      map[oldId] = sameProducts[0].id;
      byProducts.push(oldId);
      continue;
    }

    unmapped.push(oldId);
  }

  return { map, byProducts, unmapped };
}

/** Reads the recipes out of a generated `app/gameData.ts`, or null if there isn't one yet. */
export function readGameDataRecipes(path: string): Record<RecipeId, RecipeSerialized> | null {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, { encoding: "utf-8" });
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).recipes;
}

/** Reads every `v<N>.json` in the migrations folder, in version order. */
export function readMigrationGroups(dir: string): RecipeMigration[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(f => /^v\d+\.json$/.test(f))
    .map(f => JSON.parse(readFileSync(path.join(dir, f), { encoding: "utf-8" })) as RecipeMigration)
    .sort((a, b) => a.version - b.version);
}

/**
 * The next recipe data version for this map, or null if nothing was removed or renamed.
 * Saves stamped with an earlier version get it applied after the earlier ones, so chains resolve.
 */
export function nextMigrationGroup(existing: RecipeMigration[], gameVersion: string, map: Record<string, string>): RecipeMigration | null {
  if (Object.keys(map).length === 0) return null;
  return { version: (existing.at(-1)?.version ?? 0) + 1, gameVersion, map };
}

/** Log entry for a generated version, appended to the migrations README for a person to finish. */
export function migrationLogEntry(group: RecipeMigration, byProducts: string[], unmapped: string[], date: string): string {
  const list = (ids: string[]) => ids.length === 0 ? "none" : ids.map(id => `\`${id}\``).join(", ");
  return `
## v${group.version}: game ${group.gameVersion} (${date})

TODO: describe what the game update changed and why recipes moved.

- File: \`v${group.version}.json\`, ${Object.keys(group.map).length} recipes remapped
- Matched by products, check by hand: ${list(byProducts)}
- Removed with no replacement, saves using them won't load: ${list(unmapped)}
`;
}
