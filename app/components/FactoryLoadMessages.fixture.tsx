import { useState, type ReactNode } from "react";
import { BACKUP_FAILED_MESSAGE, NEWER_SAVE_MESSAGE, UNREADABLE_SAVE_MESSAGE } from "~/context/factoryLoad";
import { LoadErrorOverlay, RemovedRecipesNotice, SkippedFactoriesNotice } from "./FactoryLoadMessages";

/** Stand-in for the factory canvas the messages sit on, with something behind them to cover. */
const canvas = (children: ReactNode) => (
  <div className="relative w-full h-[600px] bg-zinc-950 overflow-hidden"
    style={{ backgroundImage: "radial-gradient(#3f3f46 1px, transparent 1px)", backgroundSize: "20px 20px" }}>
    <div className="absolute top-24 left-24 w-56 h-32 rounded border border-gray-600 bg-gray-800 p-3 text-gray-300 text-sm">Recipe node</div>
    <div className="absolute top-60 left-96 w-56 h-32 rounded border border-gray-600 bg-gray-800 p-3 text-gray-300 text-sm">Recipe node</div>
    {children}
  </div>
);

// Called from a fixture, which Cosmos renders as a component, so the hook is fine
const removedRecipes = (recipes: string[]) => {
  const [shown, setShown] = useState(true);
  return canvas(shown && <RemovedRecipesNotice recipes={recipes} onDismiss={() => setShown(false)} />);
};

export default {
  "Saved by a newer version": () => canvas(<LoadErrorOverlay message={NEWER_SAVE_MESSAGE} onReload={() => alert("Reload")} />),
  "Couldn't be loaded": () => canvas(<LoadErrorOverlay message={UNREADABLE_SAVE_MESSAGE} onReload={() => alert("Reload")} />),
  "Couldn't be backed up": () => canvas(<LoadErrorOverlay message={BACKUP_FAILED_MESSAGE} onReload={() => alert("Reload")} />),
  "Skipped from export": () => (
    <SkippedFactoriesNotice factories={[
      { id: "steel", name: "Steel", reason: "newer", zoneName: "Default" },
      { id: "power", name: "Power", reason: "newer", zoneName: "North" },
      { id: "glass", name: "Glass", reason: "unreadable", zoneName: "Default" },
    ]} zones={["South"]} />
  ),
  "Removed recipe": () => removedRecipes(["UraniumEnrichedAssemblyT1"]),
  "Several removed recipes": () =>
    removedRecipes(["UraniumEnrichedAssemblyT1", "SomeLongRemovedRecipeName@AssemblyRoboticT2", "AnotherGoneRecipe@ChemicalPlant"]),
};
