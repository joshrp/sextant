import type { GraphImportData } from "~/context/store";
import type { BulkImportData } from "~/factory/importexport/importexport";
import { ImportDataWarnings } from "./ImportDataWarnings";

const factory = (name: string, removedRecipes?: string[]) =>
  ({ name, icon: "", zoneName: "Zone", nodes: [], edges: [], goals: [], removedRecipes }) satisfies GraphImportData;

const importData = (factories: GraphImportData[], failed?: BulkImportData["failed"]): BulkImportData => ({
  factories,
  zoneGroups: new Map([["Zone", factories.map((_, i) => i)]]),
  isSingleZone: true,
  failed,
});

// Same width and background as the import pane
const pane = (data: BulkImportData) => (
  <div className="w-[640px] p-4 bg-gray-800 text-white">
    <ImportDataWarnings importData={data} />
  </div>
);

export default {
  "Removed recipes": () => (
    pane(importData([factory("Uranium", ["UraniumEnrichedAssemblyT1"]), factory("Steel"), factory("Nuclear", ["UraniumEnrichedAssemblyT1", "AnotherGoneRecipe@ChemicalPlant"])]))
  ),
  "Factory couldn't be read": () => (
    pane(importData([factory("Steel")], [{ index: 1, name: "Broken", error: "Unknown recipeId in node: NotARecipe" }]))
  ),
  "Both": () => (
    pane(importData(
      [factory("Uranium", ["UraniumEnrichedAssemblyT1"]), factory("Steel")],
      [
        { index: 2, name: "Broken", error: "Unknown recipeId in node: NotARecipe" },
        { index: 3, error: "Invalid data: missing recipe data version" },
      ],
    ))
  ),
};
