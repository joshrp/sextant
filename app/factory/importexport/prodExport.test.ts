import "fake-indexeddb/auto";
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import hydration from "~/hydration";
import Store, { type GraphImportData, type GraphStore } from "~/context/store";
import { getIdb } from "~/context/idb";
import { DEFAULT_ZONE_MODIFIERS, type ZoneModifiers } from "~/context/zoneModifiers";
import { loadData } from "~/factory/graph/loadJsonData";
import { recyclablesProductId } from "~/factory/graph/recyclables";
import { minify, unminify, unminifyBulk } from "./importexport";

const { products } = loadData();

/**
 * Real factories exported from the calculator before the 0.8.8 data update (export format V5,
 * old recipe IDs, no recipe data version), across two zones with their own zone modifiers.
 */
const prodExport = unminifyBulk(JSON.parse(
  gunzipSync(Buffer.from(readFileSync(new URL("../../test/fixtures/prod-export-v5.txt", import.meta.url), "utf8").trim(), "base64")).toString("utf8"),
  hydration.reviver,
));

const factories = [...prodExport.zoneGroups].flatMap(([zone, indexes]) => indexes.map(i => ({
  zone,
  factory: prodExport.factories[i],
  modifiers: { ...DEFAULT_ZONE_MODIFIERS, ...prodExport.zoneModifiers?.get(zone) },
})));

let storeCount = 0;
/** Imports a factory the way the app does and solves it. */
async function importAndSolve(factory: GraphImportData, modifiers: ZoneModifiers) {
  const id = `prod-export-${storeCount++}`;
  const store = Store(getIdb(id)!, { id, name: factory.name }, () => modifiers);
  await store.Graph.persist.rehydrate();
  await store.Graph.getState().importData(factory);
  return store.Graph;
}

/** The manifolds the solver freed to find a solution, by product. Most factories need none. */
const freedManifolds = (state: GraphStore) => state.manifoldOptions
  .filter(m => m.free)
  .map(m => `${state.graph?.constraints[m.constraintId]?.productId} (${m.constraintId})`)
  .sort();

/** Solves again with every manifold locked and without letting the solver free any. */
async function solveLocked(store: Awaited<ReturnType<typeof importAndSolve>>) {
  store.setState({ manifoldOptions: [] });
  await store.getState().solutionUpdateAction(false);
  return store.getState().solutionStatus;
}

/** What the factory sends to or takes from recycling: recyclables and scrap, net, by product. */
const recycling = (state: GraphStore) => Object.fromEntries([...state.solution?.products.outputs ?? [], ...state.solution?.products.inputs ?? []]
  .filter(p => p.productId === recyclablesProductId || products.get(p.productId)?.isScrap)
  .map(p => [p.productId, Number(p.amount.toFixed(4))]));

const recipeIds = (state: GraphStore) => state.nodes.map(n => "recipeId" in n.data ? n.data.recipeId : n.type);

describe("Factories exported before the 0.8.8 data update", () => {
  test("all import, with nothing dropped", () => {
    expect(prodExport.failed).toBeUndefined();
    expect(factories).toHaveLength(21);
    expect(factories.filter(f => f.factory.removedRecipes?.length).map(f => f.factory.name)).toEqual([]);
  });

  test.each(factories.map(f => [`${f.zone} / ${f.factory.name}`, f] as const))("%s solves, and survives export and import", async (_, { factory, modifiers }) => {
    const store = await importAndSolve(factory, modifiers);
    const imported = store.getState();
    const freed = freedManifolds(imported);
    // Partial means the solver freed manifolds to find a solution
    expect(imported.solutionStatus).toBe(freed.length ? "Partial" : "Solved");
    expect({ status: imported.solutionStatus, score: Number(imported.solution?.ObjectiveValue.toFixed(4)), freedManifolds: freed, recycling: recycling(imported) }).toMatchSnapshot();

    // Export it as the app does now, and import that
    const reimportedStore = await importAndSolve(unminify(minify({ ...imported, name: factory.name }, "zone")), modifiers);
    const reimported = reimportedStore.getState();
    expect(reimported.nodes.map(n => n.id)).toEqual(imported.nodes.map(n => n.id));
    expect(recipeIds(reimported)).toEqual(recipeIds(imported));
    expect(reimported.edges.map(e => e.id)).toEqual(imported.edges.map(e => e.id));
    expect(reimported.goals).toEqual(imported.goals);
    expect(reimported.solutionStatus).toBe(imported.solutionStatus);
    expect(reimported.solution?.ObjectiveValue).toBeCloseTo(imported.solution!.ObjectiveValue, 6);
    expect(freedManifolds(reimported)).toEqual(freed);
    expect(recycling(reimported)).toEqual(recycling(imported));

    // Solving again keeps the freed manifolds, and the status with them
    await store.getState().graphUpdateAction();
    expect(store.getState().solutionStatus).toBe(imported.solutionStatus);
    expect(freedManifolds(store.getState())).toEqual(freed);

    // With every manifold locked, as prod shows a factory after an edit, only a factory that
    // needed manifolds freed is unsolvable
    expect(await solveLocked(store)).toBe(freed.length ? "Infeasible" : "Solved");
  });
});
