import "fake-indexeddb/auto";
import { describe, expect, test } from "vitest";
import hydration from "~/hydration";
import { getIdb } from "./idb";
import Store, { parseSavedFactory, type GraphStore } from "./store";
import { minifyBulk, unminifyBulk } from "../factory/importexport/importexport";
import { DEFAULT_ZONE_MODIFIERS } from "./zoneModifiers";
import { currentRecipeDataVersion } from "../factory/recipeMigration";
import { oldSaveNodes } from "../test/fixtures/oldSave";

/** Writes a saved factory straight into IndexedDB, then loads it the way the app does. */
async function loadSaved(id: string, state: Partial<GraphStore>) {
  const idb = getIdb(id)!;
  await (await idb).put("factories", JSON.stringify({ state: { id, name: "Saved", edges: [], goals: [], ...state }, version: 2 }, hydration.replacer), id);

  const store = Store(idb, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS);
  await store.Graph.persist.rehydrate();
  return store.Graph.getState();
}

describe("Loading a saved factory", () => {
  const nodes = oldSaveNodes.map(({ node }) => node);
  const expected = oldSaveNodes.map(({ expected }) => expected);

  test("from before recipe data versioning migrates recipe IDs and rebuilds the stale solver graph", async () => {
    // Pre-0.8.8 saves have no recipeDataVersion, and the solver graph was persisted with the old recipe IDs too
    const staleGraph = { graph: Object.fromEntries(nodes.map(n => [n.id, { recipeId: n.data.recipeId, inputs: {}, outputs: {} }])) };
    const state = await loadSaved("unversioned-save", { nodes, graph: staleGraph as unknown as GraphStore["graph"] });

    expect(state.nodes.map(n => n.id)).toEqual(nodes.map(n => n.id));
    expect(state.nodes.map(n => "recipeId" in n.data && n.data.recipeId)).toEqual(expected);
    expect(nodes.map(n => state.graph?.graph[n.id]?.recipeId)).toEqual(expected);
    expect(state.recipeDataVersion).toBe(currentRecipeDataVersion());
  });

  test("stamped with the current recipe data version is not migrated again", async () => {
    // An old ID in a current save would be a recipe a later update reintroduced, not the renamed one
    const state = await loadSaved("current-save", { nodes, recipeDataVersion: currentRecipeDataVersion() });

    expect(state.nodes.map(n => "recipeId" in n.data && n.data.recipeId)).toEqual(nodes.map(n => n.data.recipeId));
  });
});

describe("Exporting a saved factory that hasn't been opened since a data update", () => {
  // Export all reads factories straight from IndexedDB, not through the store
  test("exports the migrated recipe IDs, so the export imports again", () => {
    const nodes = oldSaveNodes.map(({ node }) => node);
    const saved = JSON.stringify({ state: { id: "unopened", name: "Unopened", nodes, edges: [], goals: [] }, version: 2 }, hydration.replacer);

    const { state } = parseSavedFactory(saved).data;
    const imported = unminifyBulk(minifyBulk([{ state, zoneName: "zone" }]));

    expect(imported.factories[0].nodes.map(n => "recipeId" in n.data && n.data.recipeId)).toEqual(oldSaveNodes.map(({ expected }) => expected));
  });
});
