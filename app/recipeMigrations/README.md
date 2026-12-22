# Recipe data versions

Saved factories store recipe IDs. When a game update removes or renames recipes, old saves still have the old IDs, so each such update gets a recipe data version: a `v<N>.json` file in this folder mapping old IDs to new ones.

- Saves record the version they were made with: `recipeDataVersion` on factories saved in the browser, and the last element of a V6+ export string. Saves without one are version 0.
- On load, every version newer than the save is applied in order (`app/factory/recipeMigration.ts`). A save several updates old is walked through all of them, and an ID that a later update brings back isn't mistaken for the old recipe.
- Only node `recipeId`s change. Node IDs stay the same, React Flow and edges depend on them.
- Recipes in a version's `removed` list are dropped from saved factories, with their edges. The player sees which ones in the import screen, and on the canvas until they dismiss it.

## Backups

- Before a factory saved at an older version is updated, the original string is copied to the zone's `factory-history` store (`app/context/factoryBackup.ts`). This happens even if none of its recipe IDs change, as a mistake in a mapping may only be found later. Empty factories are skipped.
- Keys are `<factoryId>@v<fromVersion>`, with `-2`, `-3`… added if a different save under the same factory ID was already backed up. Backups are never overwritten.
- If the copy can't be made, the factory doesn't load and the save is left as it is.
- Players restore, download or delete backups in the archive browser, under "Before game update". Restoring makes a new factory. We never delete backups: they stay when their factory is archived or deleted, and only go with the whole zone.
- Archived factories and exports aren't backed up. They stay in their old form and are updated each time they're brought in.
- Keep IndexedDB at version 3. Releases we may roll back to can't open a higher one.

## Rolling back a release

- A release refuses to open or save factories from a newer recipe data version (`app/context/factoryLoad.ts`). After a rollback, players see "saved by a newer version" on factories they've opened since the update, until we roll forward.
- Never roll back past the first release with that check. Older ones open updated factories, can't solve them, and save them again in a broken state.

## Known gap: recycling mixes

The recycling mix in a zone's modifiers (`recyclingMix`) also stores recipe IDs, and nothing migrates those. They must be migrated before the next update that renames recipes.

## Adding a version

`npm run formatData` compares the existing `app/gameData.ts` with the new data before overwriting it. If any recipe moved or was removed, it writes the next `v<N>.json` and adds an entry below. Then:

1. Replace the entry's TODO with what the game update changed.
2. Check anything listed as matched by products. That match is a fallback for recipes the game gave no mapping for.
3. Check the removed list really is gone from the game, not renamed onto another machine. Removed recipes are dropped from saved factories, and the player is told which ones.
4. Add an example of each kind of change to `app/test/fixtures/oldSave.ts`. The tests load those through every save path.
5. Commit the version file, this log and `gameData.ts` together. Regenerating from data that's already partly updated gives an incomplete version.

Running formatData again before committing is safe: if the changes are already the latest version, it doesn't add another.

How the map is worked out:

- Each recipe can only map to a recipe on the same machine, so a factory never quietly changes machines.
- Our recipe IDs are `<game recipe ID>@<machine>`. The game's own renames (`data/raw/recipe_migrations.json`) apply to the game recipe ID. Each version records the latest of the game's migrations it used (`gameMigrationVersion`), and the next one only applies newer ones.
- formatData stops if a game recipe or machine ID contains `@`. If the game ever does that, remap those IDs in `data/reformat.ts`.
- Nothing migrates product or machine IDs. formatData warns if any disappear. Saves using them will break, so that needs handling before the update ships.

## v1: game 0.8.8.0 (2026-11-01)

Game update 4.3 shares one recipe ID across machine tiers (`CpAssemblyT1`…`T5` became `CpAssembly`, `BrineMakingHeated` became `BrineMaking`), with each machine keeping its own duration and quantities. Recipe IDs from the machines data are now `<game recipe ID>@<machine>`, e.g. `CpAssembly@AssemblyManual`. This replaces the old `_1`/`_2` de-duplication suffixes, which depended on file order.

The game's own old → new map is in `data/raw/recipe_migrations.json`; the machine comes from the 0.8.0 `gameData.ts`.

- File: `v1.json`, 599 recipes remapped, including every machine recipe since all IDs gained the machine. Recipes we add ourselves (balancers, contracts, launches, thermal storage, space station) are unchanged.
- Matched by products, check by hand: `RocketAssemblyT1`, `RocketAssemblyT2`. These were made-up recipes and are now the game's real rocket recipes on the same depot (`RocketAssemblyDepot-TestingRocketT0Transporter@RocketAssemblyDepot`, `RocketAssemblyDepot-CargoRocketT2Transporter@RocketAssemblyDepot`). The game's build times are 240 s and 360 s, so factories need more depots than before.
- Removed from the game with no replacement: `UraniumEnrichedAssemblyT1`. It's dropped from saved factories, with its edges, and the player is told.
- Saves from before this version have no recipe data version. Export format V6 was added to carry it.
