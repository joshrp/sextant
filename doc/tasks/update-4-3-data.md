# Update 4.3 (game 0.8.8) data changes

What changed in the extracted data between game 0.8.0.0 (current `data/raw/`) and 0.8.8.0, and what coi-calc needs to do about it. The raw files come from DataExtractor unmodified. All remapping and naming belongs here, not in the extractor.

## Summary

| File | Changes |
|---|---|
| machines_and_buildings | 315 recipe names now empty; recipe IDs merged across tiers (185 renamed); `UraniumEnrichedAssemblyT1` removed; real recipes for RocketAssemblyDepot (2) and WasteSortingPlant (2); 165 `icon_path` filled; 9 recyclables quantities now 0; ThermalStorage added |
| products | 29 icon files renamed; BrokenGlassPressed and MixedMinedMaterial added |
| storages | 13 `icon_path` filled; storable entries added for the two new products |
| transports | 12 `icon_path` filled |
| vehicles | Amphibious excavator (second variant): 220 Vehicle Parts II → 60 Vehicle Parts II + 40 Electronics |
| contracts, ship_upgrades, terrain_materials | none |
| **recipe_migrations.json** | **new file**, see below |

Nothing else changed: no machine's workers, power, computing, maintenance, build costs or footprint, and no recipe duration or quantity other than the recyclables. The schema is unchanged.

## 1. Recipe IDs merged across tiers

The game now shares one recipe across machine tiers, so per-tier IDs are gone, e.g. `CpAssemblyT1`…`CpAssemblyT5` → `CpAssembly` and `BrineMakingHeated` → `BrineMaking`. Each machine still has its own duration, and quantities can be scaled per machine, so the exported numbers per machine are unchanged.

The game's own old → new mapping is exported as `recipe_migrations.json`:

```json
{"game_version":"0.8.8.0","migrations":[{"version":316,"map":{"BrineMakingHeated":"BrineMaking","CpAssemblyT1":"CpAssembly", …}}]}
```

There's one group (save version 316) with 185 entries. Groups are ordered by version; apply them in order to resolve chains.

- [ ] Saved factories store `recipeId`; apply the migration map when loading them
- [ ] Update hard-coded recipe IDs in `app/gameData.ts` / `data/reformat.ts` that use the old per-tier IDs
- [ ] Generated recipe IDs: one raw recipe ID now appears on several machines, and the existing `_2`/`_3` de-duplication will kick in more often. Check that it's stable

## 2. Recipe names removed from the game

Confirmed: the game no longer has names for most machine recipes, and they aren't in the translation files either. Recipes from farms, generators, research labs, reactors, ThermalStorage, the data center and a few others still have names. The other 500 have `"name": ""`.

Proxy evaluation against the old 0.8.0 names (matched through the migration map), by word overlap:

| Approach | Overlap with old name | Duplicate names within one machine |
|---|---|---|
| Humanised recipe ID: `CopperSmeltingArcScrap` → "Copper smelting arc scrap"; `T1` → "(T1)"; keep acronyms CP/CP2/PCB/MOX/Pu/CO2 | **76%** (129 exact) | **0** |
| Outputs + machine: "Molten copper + Slag (Blast furnace)" | 46% | 127 |

The IDs are often more specific than the old names, which used "Burning" ×5, "Concrete mixing" ×4 and "Animal feed production" ×4 for different recipes.

- [ ] Generate the names from the humanised ID when `name` is empty
  - Split trailing digits: `MedicalSupplies3Assembly` → "supplies3", `SiliconSmeltingArc2` → "arc2". Consider Roman numerals ("III", "arc II") to match the game's style
- [ ] Optional: outputs + machine as a subtitle where the name alone is ambiguous

## 3. Recyclables are a mixed material now

Recipes that produce recyclables now export the Recyclables output with quantity **0**. This affects 9 recipes: Shredder (ShreddingRetiredWaste, ShreddingPolyCells), MaintenanceDepot T1–T3 recycling, and ResearchLab 2–5. In game, each consumed input adds its recyclable content scaled by the global recycling ratio, compressed 2:1. The yield depends on what the inputs were actually made from in the save, so there's no static number. coi-calc already models it this way.

- [ ] Make sure the 0 quantity doesn't zero out the existing recyclables modelling (e.g. MaintenanceDepot handling in `reformat.ts`)

## 4. Rockets: real recipes replace the placeholders

RocketAssemblyDepot's recipes were always empty in the raw data, so coi-calc made them up in `addRocketRecipes` from `SPACE_PLACEHOLDERS`. They're now exported:

| Raw recipe ID | Output name | Inputs | Duration |
|---|---|---|---|
| `RocketAssemblyDepot-TestingRocketT0Transporter` | `Rocket I` | Composite panel 300, Steel 80, Electronics II 24 | 240 s |
| `RocketAssemblyDepot-CargoRocketT2Transporter` | `Rocket II` | Composite panel 480, Titanium alloy 120, Steel 80, Electronics III 16 | 360 s |

The inputs match the placeholders; the placeholder duration was 60 s.

**This currently breaks `npm run formatData`:** `Product Rocket I not found in product data.` (`data/reformat.ts:668`). Rockets are vehicles in the game, not products, so `products.json` has nothing called "Rocket I". coi-calc's own `Product_RocketT1`/`T2` are synthetic.

- [ ] Before the recipe loop (next to the MaintenanceDepot block), rename RocketAssemblyDepot outputs `Rocket I` → `Product_RocketT1` and `Rocket II` → `Product_RocketT2`, and recipe IDs → `RocketAssemblyT1`/`T2`
- [ ] Remove the rocket inputs and duration from `SPACE_PLACEHOLDERS` / `addRocketRecipes` so the recipes aren't duplicated

## 5. WasteSortingPlant has recipes

These were always empty before:
- `WasteSortingPlant`: 48 Recyclables → sorted scrap (20 s)
- `WasteSortingPlant1`: 16 Recyclables pressed → sorted scrap (20 s)

In game, sorting now returns the matching scrap for whatever the recyclables were made from, not a factory-wide average.

- [ ] Check how these interact with any hand-made waste sorting handling

## 6. Smaller changes

- [ ] **UraniumEnrichedAssemblyT1** (AssemblyRoboticT1: Plutonium + Enriched uranium 4% → 20%) has been removed from the game. Remove references and check saved factories.
- [ ] **ThermalStorage**: a new building with 6 named recipes (see `doc/tasks/thermal-storage.md`).
- **BrokenGlassPressed**: exists but is disabled (`available: false`); nothing produces or uses it. It also appears as storable in unit storages and NuclearWasteStorage. Hide it.
- **MixedMinedMaterial**: a new mixed product for mine trucks, belts and storages. Probably not relevant to production planning.
- **NuclearWasteStorage** lists every countable product as storable (~120). This was already the case before; treat it as noise.
- **Icon paths**: 29 product `icon_path`s were renamed (e.g. `Microchip.svg` → `Microchips.svg`). coi-calc doesn't seem to read `icon_path`, but check the image pipeline. About 190 machines, storages and transports now have an `icon_path` for the first time (`Assets/Unity/Generated/Icons/...png`).
- **Amphibious excavator** cost change (see the summary).

## 7. Not in the export

The Trains DLC is not exported, and never has been: there are no locomotives, wagons, train depots or station modules. Only Rail Parts appears, because it's a base-game product. 4.3 added a shielded wagon and a shielded station module. The extractor may add this later.
