import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { MachineSerialized, ProductSerialized, RecipeSerialized } from "../app/factory/graph/loadJsonData";
import type { RecipeMigration } from "../app/factory/recipeMigration";

type RecipeLike = Pick<RecipeSerialized, "id" | "machine" | "inputs" | "outputs">;

/** The game's own old → new recipe ID maps (`data/raw/recipe_migrations.json`), ordered by save version. */
export type GameRecipeMigrations = {
  game_version: string;
  migrations: { version: number; map: Record<string, string> }[];
};

/** The parts of a generated `app/gameData.ts` the migration compares. */
export type GameDataIds = {
  products: Record<string, Pick<ProductSerialized, "id">>;
  machines: Record<string, Pick<MachineSerialized, "id">>;
  recipes: Record<string, RecipeSerialized>;
};

/**
 * Our machine recipe IDs are `<game recipe ID>@<machine ID>`, so a game ID containing `@` would make them ambiguous.
 * The game hasn't used one so far. If it ever does, remap those IDs in `data/reformat.ts` rather than relaxing this.
 */
export function assertGameId(kind: string, id: string): void {
  if (id.includes("@"))
    throw new Error(`Game ${kind} ID "${id}" contains "@", which recipe IDs use to join the game recipe ID and machine. Remap it in data/reformat.ts.`);
}

/** The game recipe ID part of one of our recipe IDs. IDs from before game 0.8.8 and our own recipes have no `@`. */
export const gameRecipeId = (id: string) => id.split("@")[0];

/**
 * The game's migration maps newer than the ones an earlier version already used, in order.
 * The game's file may keep old entries; applying them again could rename an ID the game has since reused.
 */
export function newGameMigrations(game: GameRecipeMigrations, usedUpTo: number): Record<string, string>[] {
  const maps = game.migrations.filter(m => m.version > usedUpTo).map(m => m.map);
  for (const map of maps) for (const [from, to] of Object.entries(map)) {
    assertGameId("recipe", from);
    assertGameId("recipe", to);
  }
  return maps;
}

/**
 * Work out where each recipe in `oldRecipes` went in `newRecipes`, for recipes whose ID no longer exists.
 * A recipe must stay on its machine, so candidates are only accepted on the old recipe's machine:
 * 1. The game's migration maps applied to the old game recipe ID, then `<id>@<machine>`
 * 2. For IDs from before game 0.8.8 only: the old ID without our `_N` de-duplication suffix, the same way
 * 3. The only recipe on that machine with the same input and output products
 * Returns the map, which entries came from the product match (worth checking by hand),
 * and the old IDs that couldn't be placed (recipes removed from the game).
 */
export function buildRecipeMigration(
  oldRecipes: Record<string, RecipeLike>,
  newRecipes: Record<string, RecipeLike>,
  gameMaps: Record<string, string>[],
): { map: Record<string, string>; byProducts: string[]; unmapped: string[] } {
  const map: Record<string, string> = {};
  const byProducts: string[] = [];
  const unmapped: string[] = [];

  const applyGame = (id: string) => gameMaps.reduce((acc, m) => m[acc] ?? acc, id);
  const productKey = (r: RecipeLike) =>
    [r.inputs, r.outputs].map(ps => ps.map(p => p.id).sort().join(",")).join("->");

  for (const [oldId, oldRecipe] of Object.entries(oldRecipes)) {
    if (oldId in newRecipes) continue;
    const machine = oldRecipe.machine;
    const onMachine = (id: string) => newRecipes[`${id}@${machine}`]?.machine === machine ? `${id}@${machine}` : undefined;

    const gameId = gameRecipeId(oldId);
    // `_N` suffixes were how IDs were de-duplicated before the machine became part of them
    const preMachineIds = !oldId.includes("@");
    const byId = onMachine(applyGame(gameId)) ?? (preMachineIds ? onMachine(applyGame(gameId.replace(/_\d+$/, ""))) : undefined);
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

/** Product and machine IDs that disappeared. Nothing migrates these, so saves using them break. */
export function missingIds(oldData: GameDataIds, newData: GameDataIds): { products: string[]; machines: string[] } {
  return {
    products: Object.keys(oldData.products).filter(id => !(id in newData.products)),
    machines: Object.keys(oldData.machines).filter(id => !(id in newData.machines)),
  };
}

/** Reads a generated `app/gameData.ts`, or null if there isn't one yet. */
export function readGameData(path: string): GameDataIds | null {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, { encoding: "utf-8" });
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}

/** Reads every `v<N>.json` in the migrations folder, in version order. */
export function readMigrationGroups(dir: string): RecipeMigration[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(f => /^v\d+\.json$/.test(f))
    .map(f => JSON.parse(readFileSync(path.join(dir, f), { encoding: "utf-8" })) as RecipeMigration)
    .sort((a, b) => a.version - b.version);
}

/** The game migration version the latest recipe data version already used, so the next one skips them. */
export const usedGameMigrations = (existing: RecipeMigration[]) => existing.at(-1)?.gameMigrationVersion ?? 0;

/**
 * True if `map` and `removed` are already the latest version, which happens when formatData is run again
 * against an old `gameData.ts` (e.g. after a failed run or a revert). Writing it again would add a duplicate.
 */
export function isAlreadyLatest(existing: RecipeMigration[], map: Record<string, string>, removed: string[]): boolean {
  const latest = existing.at(-1);
  if (!latest) return false;
  return Object.entries(map).every(([from, to]) => latest.map[from] === to)
    && removed.every(id => latest.removed.includes(id));
}

/**
 * The next recipe data version, or null if nothing was removed or renamed.
 * Saves stamped with an earlier version get it applied after the earlier ones, so chains resolve.
 */
export function nextMigrationGroup(
  existing: RecipeMigration[],
  game: GameRecipeMigrations,
  map: Record<string, string>,
  removed: string[],
): RecipeMigration | null {
  if (Object.keys(map).length === 0 && removed.length === 0) return null;
  return {
    version: (existing.at(-1)?.version ?? 0) + 1,
    gameVersion: game.game_version,
    gameMigrationVersion: Math.max(usedGameMigrations(existing), ...game.migrations.map(m => m.version)),
    map,
    removed,
  };
}

/** Log entry for a generated version, appended to the migrations README for a person to finish. */
export function migrationLogEntry(group: RecipeMigration, byProducts: string[], date: string): string {
  const list = (ids: string[]) => ids.length === 0 ? "none" : ids.map(id => `\`${id}\``).join(", ");
  return `
## v${group.version}: game ${group.gameVersion} (${date})

TODO: describe what the game update changed and why recipes moved.

- File: \`v${group.version}.json\`, ${Object.keys(group.map).length} recipes remapped
- Matched by products, check by hand: ${list(byProducts)}
- Removed from the game, dropped from saved factories with a message: ${list(group.removed)}
- TODO: add an example of each kind of change to \`app/test/fixtures/oldSave.ts\`
`;
}
