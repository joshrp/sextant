import type { RecipeMigration, RecipeMigrations } from "../factory/recipeMigration";

/**
 * Every recipe data version, from `v<N>.json` in this folder. See README.md for what each one changed.
 * `npm run formatData` writes the next file when a game update removes or renames recipes.
 */
const files = import.meta.glob<RecipeMigration>("./v*.json", { eager: true, import: "default" });

const groups = Object.entries(files)
  .map(([path, group]) => {
    const fromName = Number(path.match(/^\.\/v(\d+)\.json$/)?.[1]);
    if (group.version !== fromName) throw new Error(`Recipe migration ${path} has version ${group.version}`);
    return group;
  })
  .sort((a, b) => a.version - b.version);

groups.forEach((group, i) => {
  if (group.version !== i + 1) throw new Error(`Recipe migration versions must count up from 1, missing v${i + 1}`);
});

const recipeMigrations: RecipeMigrations = { groups };
export default recipeMigrations;
