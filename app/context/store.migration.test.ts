import "fake-indexeddb/auto";
import { describe, expect, test, vi } from "vitest";
import hydration from "~/hydration";
import { getIdb } from "./idb";
import Store, { parseSavedFactory, type GraphStore } from "./store";
import { minify, minifyBulk, unminify, unminifyBulk } from "../factory/importexport/importexport";
import { DEFAULT_ZONE_MODIFIERS } from "./zoneModifiers";
import { currentRecipeDataVersion } from "../factory/recipeMigration";
import { oldSaveNodes, removedRecipeSave } from "../test/fixtures/oldSave";

const stores: Record<string, ReturnType<typeof Store>["Graph"]> = {};
const store = (id: string) => stores[id];

/** Writes a saved factory straight into IndexedDB, then loads it the way the app does. */
async function loadSaved(id: string, state: Partial<GraphStore>) {
  const idb = getIdb(id)!;
  await (await idb).put("factories", JSON.stringify({ state: { id, name: "Saved", edges: [], goals: [], ...state }, version: 2 }, hydration.replacer), id);

  const store = Store(idb, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS);
  stores[id] = store.Graph;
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

/** The factory as it is in IndexedDB right now. */
async function readSaved(id: string): Promise<Partial<GraphStore> | undefined> {
  const str = await (await getIdb(id)!).get("factories", id);
  return str ? JSON.parse(str, hydration.reviver).state : undefined;
}

/** Waits until the store has written the factory at the current recipe data version. */
async function savedAtCurrentVersion(id: string) {
  return vi.waitFor(async () => {
    const saved = await readSaved(id);
    expect(saved?.recipeDataVersion).toBe(currentRecipeDataVersion());
    return saved!;
  });
}

/** Opens the factory in a fresh store, as the app does after a page reload. */
async function reload(id: string) {
  const store = Store(getIdb(id)!, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS);
  await store.Graph.persist.rehydrate();
  return store.Graph.getState();
}

const recipeIds = (nodes: GraphStore["nodes"] | undefined) => nodes?.map(n => "recipeId" in n.data && n.data.recipeId);

describe("Saving and reloading after a data update", () => {
  const nodes = oldSaveNodes.map(({ node }) => node);
  const expected = oldSaveNodes.map(({ expected }) => expected);

  test("an old save is written back with the migrated IDs and reloads without migrating again", async () => {
    const id = "migrated-then-reloaded";
    await loadSaved(id, { nodes });

    const saved = await savedAtCurrentVersion(id);
    expect(saved.nodes?.map(n => n.id)).toEqual(nodes.map(n => n.id));
    expect(recipeIds(saved.nodes)).toEqual(expected);

    const reloaded = await reload(id);
    expect(reloaded.nodes.map(n => n.id)).toEqual(nodes.map(n => n.id));
    expect(recipeIds(reloaded.nodes)).toEqual(expected);
    expect(reloaded.recipeDataVersion).toBe(currentRecipeDataVersion());
    expect(nodes.map(n => reloaded.graph?.graph[n.id]?.recipeId)).toEqual(expected);
  });

  test("an imported old export is saved and reloads the same", async () => {
    const id = "imported-then-reloaded";
    // A V5 export is a V6 one without the recipe data version on the end
    const v5 = [5, ...minify({ name: "Old export", nodes, edges: [], goals: [] }, "zone").slice(1, 7)];

    const store = Store(getIdb(id)!, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS);
    await store.Graph.persist.rehydrate();
    await store.Graph.getState().importData(unminify(v5));
    const imported = store.Graph.getState();
    expect(recipeIds(imported.nodes)).toEqual(expected);

    const saved = await savedAtCurrentVersion(id);
    expect(recipeIds(saved.nodes)).toEqual(expected);

    const reloaded = await reload(id);
    expect(reloaded.name).toBe("Old export");
    expect(reloaded.nodes).toEqual(imported.nodes);
    expect(reloaded.edges).toEqual(imported.edges);
    expect(reloaded.goals).toEqual(imported.goals);
    expect(reloaded.recipeDataVersion).toBe(currentRecipeDataVersion());
    expect(nodes.map(n => reloaded.graph?.graph[n.id]?.recipeId)).toEqual(expected);
  });
});

describe("Loading a saved factory using a recipe removed from the game", () => {
  test("drops the node and its edges, tells the player, and keeps the rest", async () => {
    const id = "removed-recipe-save";
    const state = await loadSaved(id, { nodes: removedRecipeSave.nodes, edges: removedRecipeSave.edges as GraphStore["edges"] });

    expect(state.nodes.map(n => n.id)).toEqual([removedRecipeSave.keptNodeId]);
    expect(state.edges).toEqual([]);
    expect(state.removedRecipes).toEqual([removedRecipeSave.removedRecipe]);
    // The solver graph is rebuilt without the removed node
    expect(Object.keys(state.graph?.graph ?? {})).toEqual([removedRecipeSave.keptNodeId]);

    state.dismissRemovedRecipes();
    expect(store(id).getState().removedRecipes).toBeUndefined();
  });
});

describe("Loading a factory saved by a newer calculator", () => {
  test("shows an error and never saves over it", async () => {
    const id = "newer-save";
    const nodes = [{ ...oldSaveNodes[0].node, data: { ...oldSaveNodes[0].node.data, recipeId: "FromTheFuture@Machine" } }];
    const recipeDataVersion = currentRecipeDataVersion() + 1;
    const state = await loadSaved(id, { nodes: nodes as GraphStore["nodes"], recipeDataVersion });

    expect(state.loadError).toMatch(/newer version/);
    expect(state.nodes).toEqual([]);

    // Any change would normally be saved straight away
    state.setViewport({ x: 1, y: 2, zoom: 1 });
    await new Promise(resolve => setTimeout(resolve, 10));
    const saved = JSON.parse((await (await getIdb(id)!).get("factories", id))!, hydration.reviver);
    expect(saved.state.recipeDataVersion).toBe(recipeDataVersion);
    expect(saved.state.nodes).toEqual(nodes);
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
