# Recycling: trace scrap content from recipes

Part of the 4.3 update (`update-4-3-data.md` §3 and §5).

## Status

Changes 1–4 are done, and the tracer now follows the game's own rules. What differs from the plan below:
- **The game's rules** (read from the decompiled 0.8.9 code, `ProductStats` and `RecyclablesAccumulator` in Mafi.Core, by the data extractor session). The extractor exports them on each product in `products.json`:
  - `recycles_into`: a fixed content per unit, whatever made the product. Iron, copper, aluminium and gold are 1 of their own scrap, glass is 1 broken glass, steel is 2 iron scrap, spent fuel is 0.5 iron scrap and spent MOX is 1. Wood and crops go to bio-waste, not recyclables. The tracer stops at these, so molten products and ores no longer count as base materials.
  - `tracks_source_products`: false for fluids, virtual products, coal, compost, biomass, sugar, woodchips, plutonium and reprocessed uranium. These hold nothing and take no share.
  - A recipe's content is shared between its tracked outputs by quantity, scrap included.
  - Efficiency is applied once, when a product is used up into recyclables, settlements included. One recyclable is 2 scrap.
- **Recipe choice.** The game pools content per product across the island (`ProductStats` per product type, not per item), so a product made several ways holds the production-weighted mix. `formatData` finds the products whose recipes give different content and stores the options on the product (`recyclingOptions`, a recipe's tiers being one option, least content first). Each zone sets its mix in the Edicts & Research pane, under Recycling Recipe Mix (`ZoneModifiers.recyclingMix`, relative shares by option id); the app traces content again for that mix (`recyclingMix.ts`). Without a mix, the option with the least content is used, as `formatData` warns. The choices come from the data, so a data update adds or removes them: today they're mechanical parts (steel 1 iron, iron 1.25), microchip stages 1C and 2C (T2 or T1 machine; one setting, as products whose options run on the same machines are grouped) and fission product (0.5 to 2 iron).
- **Only direct inputs are stored.** `product.recyclableContent` is only set on products a recyclables recipe uses, so steel, PCB and microchips don't carry it.
- **Where the scaling lives.** Content is stored at 100%. The recipe quantities in `gameData.ts` stay at the default 60%, so they read right without a zone. Both calculators work the scrap out from content × the zone's efficiency.
- **Retired waste.** The radioactive waste storage has a recipe since the 0.8.9 export (`NuclearWasteStorage_FissionProduct`: 1 fission product → 1 retired waste), so retired waste is traced through fission product. It comes out at 0.5 iron, from fission product's lowest-content recipe (`SpentFuelToBlanket`).
- **Checked in game.** A settlement loop at 60% gets 1.5 of its 2.5 steel back, which is steel at 2 iron with the efficiency applied once. The old hand table had household goods at 0.25 iron (should be 0.5) and medical equipment at 1.2 (should be 2).
- **The sorting plant** has no outputs: `formatData` drops its zero scrap outputs, as the scrap is on the recipe that made the recyclables.

## Why

Since 4.3 the game tracks what each recyclable was made from, and sorting returns the matching scrap (the changelog: "Sorting recyclables returns the matching scrap instead of a factory-wide average"). Our per-node model already works this way. Its breakdown table (`recyclablesSourceMaterialSplit` in `app/factory/graph/recyclables.ts`) was typed in by hand for 0.7.5 and has drifted. PCB glass is double the current recipe, because the PCB recipe was rebalanced from 6 glass to 3 glass per 12 PCB.

## Measured in the game (0.8.8, 2026-11-03)

These numbers came from the game's web API, with a T2 maintenance depot (`MaintenanceT2Recycling`) feeding a waste sorting plant. Every input was made in the factory after the buildings were rebuilt, at 60% recycling efficiency. The depot ran 32 times.

| Per depot run (6 mechanical parts + 4 Electronics II) | Game | Traced from recipes | Current table |
|---|---|---|---|
| Iron scrap | 3.40 | 3.6 | 3.6 |
| Copper scrap | 5.29 | 5.4 | 5.4 |
| Broken glass | 0.63 | 0.6 | 1.2 |
| Recyclables | 4.66 | 4.8 | 10.2 |
| Scrap per recyclable | 2.000 (192 sorted into 384) | | 1 |

Two further results, from the earlier runs:
- Recyclables per run aren't rounded to a whole number. The 60% run averaged 4.66.
- Items from cheat storages have no content, so they recycle into nothing. Any later test needs a chain built from raw materials.

## What's still right

These parts of the model match the game and don't need to change:
- Each node works out its scrap from its own inputs.
- Efficiency scales linearly (`efficiency / 0.6`). The clean run was at 60%; one clean run at 20% would confirm it.
- Settlements use the same table, so they get the fix automatically.

## Changes

### 1. Trace the content table in `formatData`

In `data/reformat.ts`, after the recipes are built, work out each product's raw material content per unit at **100%** efficiency.

- **Base materials** are where scrap re-enters production:
  - MoltenIron gives iron, MoltenCopper gives copper, MoltenAluminum gives aluminum, MoltenGlass gives glass.
  - Gold has no molten form, so the Gold product itself gives gold.
  - The cast products (Iron, Copper, Aluminum, Glass) are reached through their casting recipes, so they get their content from the molten product.
- **The formula:** `content(p) = Σ over inputs (input qty × content(input)) / output qty of p`, using one chosen recipe per product. Steel checks out: 24 molten iron → 12 molten steel → 12 steel gives 2 iron per steel, which agrees with the game.
- **Which recipe to use for a product with several.** Prefer the standard one: not a scrap recipe, not a contract, not a balancer, and the lowest machine tier. Log a warning when a product's recipes give different content. Those are cases where the game, which tracks the actual chain, will vary.
- **Recipes with several outputs** (e.g. molten steel + exhaust): give all the content to the main product. Waste, exhaust, slag and virtual outputs get none. Assert this rather than guessing silently.
- **Loops:** keep a recursion stack and skip any recipe that consumes scrap, recyclables or pressed recyclables. Throw if a cycle remains.
- **Products with no producing recipe** (e.g. RetiredWaste, which only has a balancer) get no content, plus a warning. Keep a short hand-written override list for these if the game shows them giving scrap.
- **Output:** store the result in the generated data, e.g. `product.recyclableContent: Partial<Record<RecyclablesMaterial, number>>`, only for products that have any. `recyclables.ts` then reads it instead of the hand table. Delete the hand table once the comparison below has been reviewed.
- **Check:** have `formatData` print a diff of the traced values against the current table, run once and read by a person. Expect PCB, and everything made from PCB, to change: Electronics II and III, LabEquipment2–4, office supplies, consumer electronics and household appliances.

### 2. Recyclables are half the scrap total

In `app/factory/graph/nodes/recipeNodeLogic.ts`, the Recyclables output is currently the scrap total, both in `RecipeNodeCalculator` and in the settlement path. Halve it. The scrap outputs stay as they are.

With the table at 100%, the efficiency scaling becomes `× efficiency` instead of `× efficiency / 0.6`. The places to change are lines ~208, ~216 and ~301.

### 3. Scrap outputs added in `reformat.ts`

The block that adds scrap outputs to every recipe with a Recyclables output (~line 717) uses the table. Switch it to the traced content, at 60% so the stored recipe quantities keep their current meaning, or change the stored base and the runtime scaling together.

This also fixes the Shredder (`ShreddingPolyCells`, `ShreddingRetiredWaste`). Solar cells get content from tracing, retired waste needs the override.

### 4. Tests

- **The 20% test in `recipeNodeLogic.test.ts`** pins the calculator's current output. Change it to the measured values at 60%. Per minute that's 10.8 iron, 16.2 copper, 1.8 glass and 14.4 recyclables. It fails until 1–3 are done.
- **Unit tests for the tracing function** on small made-up recipe sets: one chain, a recipe with several outputs, a loop, a product with no recipe, and two recipes that disagree.
- **A snapshot of the traced content per product**, so a future game rebalance shows up as a reviewed diff.
- **Run `npm run test:all`.** The known failing `reformat.test.ts` quantity test (recyclables at 0) should pass or be updated, since the Recyclables quantity is now worked out from the inputs.

## Open questions

- **`maintenanceOutput` and scrap.** `RecipeNodeCalculator` multiplies every depot output, scrap included, by `maintenanceOutput`. In the game, recyclables follow the inputs used, so this probably shouldn't touch scrap. To check, compare a depot at another maintenance setting.
- **When efficiency applies.** Is an item's content fixed when it's made or when it's sorted? This only matters inside the game when the setting changes. The calculator assumes a steady state, so it can wait.
- **The sorting plant.** In the game, scrap appears at the sorting plant; we put it on the node that made the recyclables. The totals agree. The sorting plant is in the graph for sizing only: its recipes take recyclables in and have no outputs.
- **Exporting `IsRecyclable`.** The game's product data has an `IsRecyclable` flag (visible in `dump.txt`). Adding it to the extractor might tell us which products carry content, as a cross-check on tracing.
