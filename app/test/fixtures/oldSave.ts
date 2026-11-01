import type { RecipeId } from "../../factory/graph/loadJsonData";
import type { RecipeNodeType } from "../../factory/graph/nodeTypes";

/**
 * Nodes as saved before game update 0.8.8 merged recipe IDs across machine tiers,
 * one per kind of recipe ID change. `expected` is the recipe each should load as.
 */
export const oldSaveNodes: { node: RecipeNodeType; expected: RecipeId }[] = [
  // Tier merge onto a machine that isn't first in the data: must not land on AssemblyRoboticT2
  oldNode("CpAssemblyT2", "CpAssembly@AssemblyElectrified"),
  // Game ID unchanged, only gains the machine
  oldNode("SteamLpCondensation", "SteamLpCondensation@CoolingTowerT1"),
  // Our old `_N` de-duplication suffix, which depended on file order
  oldNode("Crop_Potato_Product_Fertilizer_1", "Crop_Potato_Product_Fertilizer@FarmT2"),
  // Rename without a tier suffix
  oldNode("BrineMakingHeated", "BrineMaking@EvaporationPondHeated"),
  // Recipe that was synthetic and is now real game data
  oldNode("RocketAssemblyT1", "RocketAssemblyDepot-TestingRocketT0Transporter@RocketAssemblyDepot"),
  // Synthetic recipe on a game machine, only gains the machine suffix
  oldNode("Housing_Workers", "Housing_Workers@Housing", "settlement"),
  // Synthetic recipe on our own machine, unchanged
  oldNode("Launch_SpaceStationParts1_T1", "Launch_SpaceStationParts1_T1", "launch"),
];

function oldNode(recipeId: string, expected: string, type: "recipe" | "settlement" | "launch" = "recipe") {
  return {
    node: {
      id: `${recipeId}_1700000000000`,
      type: "recipe-node",
      position: { x: 0, y: 0 },
      data: {
        type,
        recipeId: recipeId as RecipeId,
        ltr: true,
        ...(type === "settlement" ? { options: { inputs: {}, outputs: {} } } : {}),
      },
    } as RecipeNodeType,
    expected: expected as RecipeId,
  };
}
