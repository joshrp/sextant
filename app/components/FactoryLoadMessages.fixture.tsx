import type { ReactNode } from "react";
import { NEWER_SAVE_MESSAGE, UNREADABLE_SAVE_MESSAGE } from "~/context/factoryLoad";
import { LoadErrorOverlay, SkippedFactoriesNotice } from "./FactoryLoadMessages";

/** Stand-in for the factory canvas the messages sit on, with something behind them to cover. */
const canvas = (children: ReactNode) => (
  <div className="relative w-full h-[600px] bg-zinc-950 overflow-hidden">
    <div className="absolute top-24 left-24 w-56 h-32 rounded border border-gray-600 bg-gray-800 p-3 text-gray-300 text-sm">Recipe node</div>
    {children}
  </div>
);

export default {
  "Saved by a newer version": () => canvas(<LoadErrorOverlay message={NEWER_SAVE_MESSAGE} onReload={() => alert("Reload")} />),
  "Couldn't be loaded": () => canvas(<LoadErrorOverlay message={UNREADABLE_SAVE_MESSAGE} onReload={() => alert("Reload")} />),
  "Skipped from export": () => (
    <SkippedFactoriesNotice factories={[
      { id: "steel", name: "Steel", reason: "newer", zoneName: "Default" },
      { id: "power", name: "Power", reason: "newer", zoneName: "North" },
      { id: "glass", name: "Glass", reason: "unreadable", zoneName: "Default" },
    ]} zones={["South"]} />
  ),
};
