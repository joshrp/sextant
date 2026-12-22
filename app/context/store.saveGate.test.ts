import "fake-indexeddb/auto";
import { describe, expect, test, vi } from "vitest";
import hydration from "~/hydration";
import { archiveBlockedReason, NEWER_SAVE_MESSAGE, NOT_SAVED_NEWER_MESSAGE, NOT_SAVED_UNREADABLE_MESSAGE, UNREADABLE_SAVE_MESSAGE, waitForFactoryLoad } from "./factoryLoad";
import { getIdb, type IDB } from "./idb";
import Store, { type GraphImportData, type GraphStore } from "./store";
import { DEFAULT_ZONE_MODIFIERS } from "./zoneModifiers";
import { currentRecipeDataVersion } from "~/factory/recipeMigration";

const nodes = [
  { id: "a", type: "annotation-node", position: { x: 10, y: 20 }, data: { text: "Steel goes here" } },
] as GraphStore["nodes"];
const viewport = { x: 1, y: 2, zoom: 1 };
const importData: GraphImportData = { name: "Imported", icon: "", zoneName: "", nodes: nodes as GraphImportData["nodes"], edges: [], goals: [] };

const openStore = (id: string) => Store(getIdb(id)!, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS).Graph;

const makeSave = (id: string, state: Record<string, unknown> = {}, version = 2) =>
  JSON.stringify({ state: { id, name: "Saved", nodes, edges: [], goals: [], ...state }, version }, hydration.replacer);

async function putSave(id: string, str: string) {
  await (await getIdb(id)!).put("factories", str, id);
  return str;
}

const readRaw = async (id: string): Promise<string | undefined> => (await getIdb(id)!).get("factories", id);
const readState = async (id: string): Promise<Partial<GraphStore> | undefined> => {
  const str = await readRaw(id);
  return str ? JSON.parse(str, hydration.reviver).state : undefined;
};

/** Stands in for the database where a test needs to control or watch reads and writes. */
const fakeIdb = (db: {
  get: (store: string, name: string) => Promise<string | undefined>;
  put: (store: string, value: string, name: string) => Promise<void>;
}) => Promise.resolve({
  get: db.get,
  transaction: (store: string) => ({
    store: { get: (name: string) => db.get(store, name), put: (value: string, name: string) => db.put(store, value, name) },
    done: Promise.resolve(),
  }),
}) as unknown as IDB;

/** Long enough for any load or write already started to finish. */
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

describe("A save that can't be loaded is never overwritten", () => {
  test.each([
    ["from a newer version", makeSave("x", { recipeDataVersion: currentRecipeDataVersion() + 1 }), NEWER_SAVE_MESSAGE],
    ["cut short", makeSave("x").slice(0, 60), UNREADABLE_SAVE_MESSAGE],
    ["with no factory in it", "null", UNREADABLE_SAVE_MESSAGE],
    ["with invalid nodes", makeSave("x", { nodes: "oops" }), UNREADABLE_SAVE_MESSAGE],
    ["with a node that has no data", makeSave("x", { nodes: [...nodes, { id: "b", type: "recipe-node", position: { x: 0, y: 0 }, data: null }] }), UNREADABLE_SAVE_MESSAGE],
    ["with an empty node", makeSave("x", { nodes: [null] }), UNREADABLE_SAVE_MESSAGE],
    ["with an empty edge", makeSave("x", { edges: [null] }), UNREADABLE_SAVE_MESSAGE],
    ["with a version that isn't a number", makeSave("x", { recipeDataVersion: "beta" }), NEWER_SAVE_MESSAGE],
    ["with a negative version", makeSave("x", { recipeDataVersion: -1 }), NEWER_SAVE_MESSAGE],
  ])("%s", async (name, save, message) => {
    const id = "blocked-" + name;
    await putSave(id, save);

    const store = openStore(id);
    // One change before the load finishes, the rest after
    store.getState().setViewport(viewport);
    await vi.waitFor(() => expect(store.getState().loadError).toBe(message));
    store.getState().setViewport({ ...viewport, zoom: 2 });
    await store.getState().importData(importData, { skipSolver: true });
    await settle();

    expect(await readRaw(id)).toBe(save);
    await expect(waitForFactoryLoad(store)).rejects.toThrow(message);
  });
});

test("nothing is written if reading from the database fails", async () => {
  const put = vi.fn(async () => { });
  const idb = fakeIdb({ get: async () => { throw new Error("Database gone"); }, put });

  const store = Store(idb, { id: "read-fails", name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS).Graph;
  store.getState().setViewport(viewport);
  await vi.waitFor(() => expect(store.getState().loadError).toBe(UNREADABLE_SAVE_MESSAGE));
  store.getState().setViewport(viewport);
  await settle();
  expect(put).not.toHaveBeenCalled();
});

describe("Loading a save this version can read", () => {
  test.each([
    ["with no recipe data version", {}],
    ["with recipe data version 0", { recipeDataVersion: 0 }],
    ["with a null recipe data version", { recipeDataVersion: null }],
  ])("%s opens and saves changes", async (name, state) => {
    const id = "readable-" + name;
    await putSave(id, makeSave(id, state));

    const store = openStore(id);
    await waitForFactoryLoad(store);
    expect(store.getState().loadError).toBeUndefined();
    expect(store.getState().nodes).toEqual(nodes);

    store.getState().setViewport(viewport);
    await vi.waitFor(async () => expect((await readState(id))?.viewport).toEqual(viewport));
    expect((await readState(id))?.nodes).toEqual(nodes);
  });

  test("a change before the load finishes never replaces the save with an empty factory", async () => {
    const id = "early-write";
    await putSave(id, makeSave(id, { recipeDataVersion: currentRecipeDataVersion() }));
    const db = await getIdb(id)!;
    const written: string[] = [];
    const idb = fakeIdb({
      get: (store, name) => db.get(store, name),
      put: async (_store, value) => { written.push(value); },
    });

    const store = Store(idb, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS).Graph;
    store.getState().setViewport(viewport);
    await waitForFactoryLoad(store);
    await settle();

    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0]).state).toMatchObject({ nodes, viewport });
  });

  test("a save in an older format is still upgraded and written back", async () => {
    const id = "old-format";
    await putSave(id, makeSave(id, {}, 1));
    await waitForFactoryLoad(openStore(id));
    await vi.waitFor(async () => expect(JSON.parse((await readRaw(id))!).version).toBe(2));
    expect((await readState(id))?.nodes).toEqual(nodes);
  });

  test("an error thrown by something else once it has loaded doesn't stop it saving", async () => {
    const id = "listener-throws";
    await putSave(id, makeSave(id));
    const store = openStore(id);
    // zustand reports this to the same callback as a failed load
    store.persist.onFinishHydration(() => { throw new Error("Not a load failure"); });
    await vi.waitFor(() => expect(store.persist.hasHydrated()).toBe(true));
    await settle();

    expect(store.getState().loadError).toBeUndefined();
    store.getState().setViewport(viewport);
    await vi.waitFor(async () => expect((await readState(id))?.viewport).toEqual(viewport));
  });

  test("opening alone writes nothing", async () => {
    const id = "untouched";
    const save = await putSave(id, makeSave(id));
    await waitForFactoryLoad(openStore(id));
    await settle();
    expect(await readRaw(id)).toBe(save);
  });
});

describe("When another tab saves the same factory", () => {
  test.each([
    ["a newer version", { recipeDataVersion: currentRecipeDataVersion() + 1 }, NOT_SAVED_NEWER_MESSAGE],
    ["something this version can't read", { nodes: "oops" }, NOT_SAVED_UNREADABLE_MESSAGE],
  ])("%s is kept, and the player is told", async (name, state, message) => {
    const id = "other-tab-" + name;
    await putSave(id, makeSave(id));
    const store = openStore(id);
    await waitForFactoryLoad(store);
    store.getState().setViewport(viewport);
    await vi.waitFor(async () => expect((await readState(id))?.viewport).toEqual(viewport));

    const other = await putSave(id, makeSave(id, state));
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    for (const zoom of [2, 3, 4]) store.getState().setViewport({ ...viewport, zoom });
    await vi.waitFor(() => expect(store.getState().loadError).toBe(message));
    store.getState().setViewport({ ...viewport, zoom: 5 });
    await settle();

    expect(await readRaw(id)).toBe(other);
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
    expect(archiveBlockedReason(store)).toBe(message);
    await expect(waitForFactoryLoad(store)).rejects.toThrow(message);
  });

  test("a newer save made while this one was loading is kept", async () => {
    const id = "other-tab-while-loading";
    const put = vi.fn(async () => { });
    let reads = 0;
    const idb = fakeIdb({
      get: async (_store, name) => name !== id ? undefined : reads++ === 0 ? makeSave(id, { recipeDataVersion: currentRecipeDataVersion() }) : makeSave(id, { recipeDataVersion: currentRecipeDataVersion() + 1 }),
      put,
    });
    const store = Store(idb, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS).Graph;
    // Held back until the load finishes, then saved
    store.getState().setViewport(viewport);
    await vi.waitFor(() => expect(store.getState().loadError).toBe(NOT_SAVED_NEWER_MESSAGE));
    await settle();
    expect(reads).toBe(2);
    expect(put).not.toHaveBeenCalled();
  });

  test("a save this version can read is replaced, as before", async () => {
    const id = "other-tab-same-version";
    await putSave(id, makeSave(id));
    const store = openStore(id);
    await waitForFactoryLoad(store);
    await putSave(id, makeSave(id, { name: "Other tab" }));
    store.getState().setViewport(viewport);
    await vi.waitFor(async () => expect((await readState(id))?.viewport).toEqual(viewport));
    expect(store.getState().loadError).toBeUndefined();
  });

  test("changes made in quick succession are saved in order", async () => {
    const id = "rapid";
    await putSave(id, makeSave(id));
    const store = openStore(id);
    await waitForFactoryLoad(store);
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    const zooms = Array.from({ length: 30 }, (_, i) => i + 1);
    for (const zoom of zooms) store.getState().setViewport({ ...viewport, zoom });
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(30));
    expect(put.mock.calls.map(([value]) => JSON.parse(value).state.viewport.zoom)).toEqual(zooms);
    put.mockRestore();
    await settle();
    expect((await readState(id))?.viewport?.zoom).toBe(30);
  });
});

test("importing into a new factory before its load finishes is saved", async () => {
  const id = "early-import";
  const store = openStore(id);
  store.getState().importData(importData, { skipSolver: true });

  await vi.waitFor(async () => expect((await readState(id))?.name).toBe("Imported"));
  expect((await readState(id))?.nodes).toEqual(store.getState().nodes);
});

describe("Loading again", () => {
  test("recovers once the save is readable, and doesn't keep the error", async () => {
    const id = "recovered";
    await putSave(id, makeSave(id, { recipeDataVersion: currentRecipeDataVersion() + 1 }));
    const store = openStore(id);
    await vi.waitFor(() => expect(store.getState().loadError).toBe(NEWER_SAVE_MESSAGE));

    await putSave(id, makeSave(id, { loadError: "left over" }));
    await store.persist.rehydrate();
    expect(store.getState().loadError).toBeUndefined();
    expect(store.getState().nodes).toEqual(nodes);

    store.getState().setViewport(viewport);
    await vi.waitFor(async () => expect((await readState(id))?.viewport).toEqual(viewport));
    expect(await readState(id)).not.toHaveProperty("loadError");
  });

  test("shuts the gate again if the save has become newer", async () => {
    const id = "became-newer";
    await putSave(id, makeSave(id));
    const store = openStore(id);
    await waitForFactoryLoad(store);

    const save = await putSave(id, makeSave(id, { recipeDataVersion: currentRecipeDataVersion() + 1 }));
    const reload = store.persist.rehydrate();
    store.getState().setViewport(viewport);
    await reload;
    store.getState().setViewport(viewport);
    await settle();
    expect(store.getState().loadError).toBe(NEWER_SAVE_MESSAGE);
    expect(await readRaw(id)).toBe(save);
  });

  test("while the first load is still running, only the latest load opens the gate", async () => {
    const id = "superseded";
    const save = makeSave(id, { recipeDataVersion: currentRecipeDataVersion() });
    // Each read waits until the test lets it finish
    const reads: ((value: string) => void)[] = [];
    const put = vi.fn(async () => { });
    const idb = fakeIdb({
      get: async (_store, name) => name === id && reads.length < 2 ? new Promise<string>(resolve => reads.push(resolve)) : undefined,
      put,
    });

    const store = Store(idb, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS).Graph;
    const second = store.persist.rehydrate();
    await vi.waitFor(() => expect(reads).toHaveLength(2));

    reads[0](save);
    await settle();
    store.getState().setViewport(viewport);
    await settle();
    expect(put).not.toHaveBeenCalled();
    expect(store.persist.hasHydrated()).toBe(false);

    reads[1](save);
    await second;
    await settle();
    expect(store.persist.hasHydrated()).toBe(true);
    expect(put).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({ nodes, viewport });
  });
});

test("a write already waiting on the database is dropped if the factory is deleted", async () => {
  const id = "deleted-while-waiting";
  let reads = 0;
  let release: (() => void) | undefined;
  const put = vi.fn(async () => { });
  // The first read is the load, the second is the check before writing
  const idb = fakeIdb({
    get: async (_store, name) => name === id && ++reads === 2 ? new Promise<undefined>(resolve => { release = () => resolve(undefined); }) : undefined,
    put,
  });
  const store = Store(idb, { id, name: "Saved" }, () => DEFAULT_ZONE_MODIFIERS);
  await waitForFactoryLoad(store.Graph);
  store.Graph.getState().setViewport(viewport);
  await vi.waitFor(() => expect(release).toBeDefined());
  store.close();
  release!();
  await settle();
  expect(put).not.toHaveBeenCalled();
});
