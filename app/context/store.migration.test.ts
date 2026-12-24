import "fake-indexeddb/auto";
import { afterEach, describe, expect, test, vi } from "vitest";
import hydration from "~/hydration";
import { BACKUP_FAILED_MESSAGE, NOT_SAVED_NEWER_MESSAGE, UNREADABLE_SAVE_MESSAGE, waitForFactoryLoad } from "./factoryLoad";
import { getFactoryBackup, listFactoryBackups } from "./factoryBackup";
import { deleteFactoryFromIdb, factoryBackupStore, getIdb } from "./idb";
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

  test("with recipes but no solver graph builds one, as a restored backup needs", async () => {
    const [{ node }] = oldSaveNodes;
    const current = { ...node, data: { ...node.data, recipeId: expected[0] } } as typeof node;
    const state = await loadSaved("no-graph", { nodes: [current], recipeDataVersion: currentRecipeDataVersion() });
    expect(state.graph?.graph[node.id]?.recipeId).toBe(expected[0]);
  });

  test("stamped with the current recipe data version is not migrated again", async () => {
    // An old ID in a current save would be a recipe a later update reintroduced, not the renamed one
    const state = await loadSaved("current-save", { nodes, recipeDataVersion: currentRecipeDataVersion() });

    expect(state.nodes.map(n => "recipeId" in n.data && n.data.recipeId)).toEqual(nodes.map(n => n.data.recipeId));
  });
});

describe("Loading a factory broken by switching a launch pad's rocket (issue #4)", () => {
  const node = (id: string, recipeId: string) => ({ id, type: "recipe-node", position: { x: 0, y: 0 }, data: { type: "recipe", recipeId, ltr: true } }) as GraphStore["nodes"][number];
  const edge = (id: string, source: string, product: string) => ({ id, type: "button-edge", source, target: "launch", sourceHandle: product, targetHandle: product }) as GraphStore["edges"][number];

  test.each([undefined, currentRecipeDataVersion()])("drops the old rocket's connection and keeps the rest (recipe data version %s)", async recipeDataVersion => {
    const nodes = [node("rocket", recipeDataVersion ? "RocketAssemblyDepot-TestingRocketT0Transporter@RocketAssemblyDepot" : "RocketAssemblyT1"), node("parts", recipeDataVersion ? "StationPartsBasicAssembly@AssemblyElectrifiedT2" : "StationPartsBasicAssemblyT1"), node("launch", "Launch_SpaceStationParts1_T2")];
    const edges = [edge("bad", "rocket", "Product_RocketT1"), edge("good", "parts", "Product_SpaceStationParts1")];
    const id = `launch-switch-${recipeDataVersion}`;
    const state = await loadSaved(id, { nodes, edges, recipeDataVersion });

    expect(state.loadError).toBeUndefined();
    expect(state.nodes.map(n => n.id)).toEqual(["rocket", "parts", "launch"]);
    expect(state.edges.map(e => e.id)).toEqual(["good"]);
    expect(state.graph?.graph.launch.inputs).toMatchObject({ Product_RocketT2: [], Product_SpaceStationParts1: [{ nodeId: "parts" }] });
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

describe("Backing up a factory before it's updated", () => {
  const viewport = { x: 1, y: 2, zoom: 1 };
  const nodes = oldSaveNodes.map(({ node }) => node);
  const annotation = { id: "note", type: "annotation-node", position: { x: 0, y: 0 }, data: { text: "Note" } };
  /** Spacing and order JSON.stringify wouldn't reproduce, to show the backup is the original and not a rewrite of it */
  const makeSave = (id: string, state: object = { nodes }) =>
    ` { "version": 2, "state": ${JSON.stringify({ goals: [], edges: [], name: "Saved", id, ...state }, hydration.replacer)} }`;

  const put = async (id: string, save: string) => (await getIdb(id)!).put("factories", save, id);
  const readRaw = async (id: string): Promise<string | undefined> => (await getIdb(id)!).get("factories", id);
  const open = (id: string) => Store(getIdb(id)!, { id, name: "Steel" }, () => DEFAULT_ZONE_MODIFIERS).Graph;
  const originals = async (id: string) => {
    const idb = getIdb(id)!;
    const backups = await listFactoryBackups(idb);
    return Object.fromEntries(await Promise.all(backups.map(async b => [b.key, (await getFactoryBackup(idb, b.key)).original])));
  };
  const settle = () => new Promise(resolve => setTimeout(resolve, 50));

  afterEach(() => { vi.restoreAllMocks(); });

  test("keeps the exact original, once", async () => {
    const id = "backup-exact";
    const save = makeSave(id);
    await put(id, save);
    await waitForFactoryLoad(open(id));
    await savedAtCurrentVersion(id);

    const [backup] = await listFactoryBackups(getIdb(id)!);
    expect(backup).toMatchObject({ key: `${id}@v0`, factoryId: id, name: "Steel", fromVersion: 0, toVersion: currentRecipeDataVersion() });
    expect(Math.abs(Date.now() - backup.backedUpAt)).toBeLessThan(10_000);
    expect(await originals(id)).toEqual({ [`${id}@v0`]: save });

    await waitForFactoryLoad(open(id));
    await settle();
    expect(await originals(id)).toEqual({ [`${id}@v0`]: save });
  });

  test("is done before the updated factory is written", async () => {
    const id = "backup-first";
    await put(id, makeSave(id));
    const writes: string[] = [];
    for (const method of ["add", "put"] as const) {
      const real = IDBObjectStore.prototype[method];
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args) {
        writes.push(this.name);
        return real.apply(this, args);
      });
    }
    const graph = open(id);
    graph.getState().setViewport(viewport);
    await waitForFactoryLoad(graph);
    await savedAtCurrentVersion(id);

    expect(writes[0]).toBe(factoryBackupStore);
    expect(writes).toContain("factories");
  });

  test.each([
    ["no recipe data version", { nodes: [annotation] }],
    ["recipe data version 0", { nodes: [annotation], recipeDataVersion: 0 }],
    ["only goals", { nodes: [], goals: [{ productId: "Product_Iron", qty: 1, type: "eq", dir: "output" }] }],
    ["only a recipe the game removed", { nodes: removedRecipeSave.nodes.slice(0, 1) }],
  ])("is made even if no recipe IDs change or nothing is left: %s", async (name, state) => {
    const id = "backup-stamp-" + name;
    const save = makeSave(id, state);
    await put(id, save);
    const graph = open(id);
    await waitForFactoryLoad(graph);
    graph.getState().setViewport(viewport);
    await savedAtCurrentVersion(id);
    expect(Object.values(await originals(id))).toEqual([save]);
  });

  test.each([
    ["at the current version", { nodes, recipeDataVersion: currentRecipeDataVersion() }],
    ["with nothing in it", { nodes: [] }],
  ])("isn't made for a factory %s", async (name, state) => {
    const id = "backup-none-" + name;
    await put(id, makeSave(id, state));
    const graph = open(id);
    await waitForFactoryLoad(graph);
    graph.getState().setViewport(viewport);
    await settle();
    expect(graph.getState().loadError).toBeUndefined();
    expect(await originals(id)).toEqual({});
  });

  test("two tabs opening the factory at once make one backup", async () => {
    const id = "backup-race";
    const save = makeSave(id);
    await put(id, save);
    await Promise.all([open(id), open(id), open(id)].map(waitForFactoryLoad));
    expect(await originals(id)).toEqual({ [`${id}@v0`]: save });
  });

  test("a deleted factory's backup is kept, and another factory using its ID gets its own", async () => {
    const id = "backup-reused";
    const first = makeSave(id);
    await put(id, first);
    await waitForFactoryLoad(open(id));
    await savedAtCurrentVersion(id);
    await deleteFactoryFromIdb(getIdb(id)!, id);
    expect(await originals(id)).toEqual({ [`${id}@v0`]: first });

    const second = makeSave(id, { nodes: [annotation] });
    await put(id, second);
    await waitForFactoryLoad(open(id));
    await waitForFactoryLoad(open(id));
    expect(await originals(id)).toEqual({ [`${id}@v0`]: first, [`${id}@v0-2`]: second });

    // The second's own backup is still recognised once the first is gone
    await (await getIdb(id)!).delete(factoryBackupStore, `${id}@v0`);
    await waitForFactoryLoad(open(id));
    expect(await originals(id)).toEqual({ [`${id}@v0-2`]: second });
  });

  test.each([
    ["the write is refused", () => { throw new DOMException("Full", "QuotaExceededError"); }],
    ["the commit is refused", (store: IDBObjectStore, add: () => IDBRequest<IDBValidKey>) => {
      const request = add();
      request.addEventListener("success", () => store.transaction.abort());
      return request;
    }],
  ])("if it can't be made, the factory isn't opened or changed: %s", async (name, fail) => {
    const id = "backup-fails-" + name;
    const save = makeSave(id);
    await put(id, save);
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: IDBObjectStore, ...args) {
      return fail(this, () => add.apply(this, args));
    });

    const graph = open(id);
    graph.getState().setViewport(viewport);
    await vi.waitFor(() => expect(graph.getState().loadError).toBe(BACKUP_FAILED_MESSAGE));
    graph.getState().setViewport({ ...viewport, zoom: 2 });
    await settle();
    expect(await readRaw(id)).toBe(save);
    expect(await originals(id)).toEqual({});

    // Works again once there's room
    vi.restoreAllMocks();
    await graph.persist.rehydrate();
    expect(graph.getState().loadError).toBeUndefined();
    expect(await originals(id)).toEqual({ [`${id}@v0`]: save });
  });

  test("a save with a damaged node shows an error and is left alone", async () => {
    const id = "damaged-node";
    const save = makeSave(id, { nodes: [...nodes, { id: "bad", type: "recipe-node", position: { x: 0, y: 0 }, data: null }] });
    await put(id, save);
    const graph = open(id);
    graph.getState().setViewport(viewport);
    await vi.waitFor(() => expect(graph.getState().loadError).toBe(UNREADABLE_SAVE_MESSAGE));
    graph.getState().setViewport({ ...viewport, zoom: 2 });
    await settle();
    expect(await readRaw(id)).toBe(save);
  });

  test.each(["abc", -1, 0.5, false])("a save with the invalid version %j is refused, not updated or backed up", async (recipeDataVersion) => {
    const id = "invalid-version-" + JSON.stringify(recipeDataVersion);
    const save = makeSave(id, { nodes, recipeDataVersion });
    await put(id, save);
    const graph = open(id);
    graph.getState().setViewport(viewport);
    await vi.waitFor(() => expect(graph.getState().loadError).toMatch(/newer version/));
    await settle();
    expect(await readRaw(id)).toBe(save);
    expect(await originals(id)).toEqual({});
  });

  test("the updated factory may replace the older save it came from, but not a newer one", async () => {
    const id = "backup-then-newer";
    const save = makeSave(id);
    await put(id, save);
    const graph = open(id);
    await waitForFactoryLoad(graph);
    await savedAtCurrentVersion(id);
    expect(graph.getState().loadError).toBeUndefined();

    const newer = makeSave(id, { nodes, recipeDataVersion: currentRecipeDataVersion() + 1 });
    await put(id, newer);
    graph.getState().setViewport(viewport);
    await vi.waitFor(() => expect(graph.getState().loadError).toBe(NOT_SAVED_NEWER_MESSAGE));
    await settle();
    expect(await readRaw(id)).toBe(newer);
    expect(await originals(id)).toEqual({ [`${id}@v0`]: save });
  });

  test("setting weights before loading finishes doesn't overwrite a newer save", async () => {
    const id = "newer-early-weights";
    const save = makeSave(id, { nodes, recipeDataVersion: currentRecipeDataVersion() + 1 });
    await put(id, save);
    const graph = open(id);
    graph.getState().setBaseWeights({ base: "late", infrastructure: new Map([["workers", 5]]), products: new Map() });
    await vi.waitFor(() => expect(graph.getState().loadError).toMatch(/newer version/));
    await settle();
    expect(await readRaw(id)).toBe(save);
    expect(await originals(id)).toEqual({});
  });
});
