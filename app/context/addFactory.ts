import { setCachedFactoryStore } from "./factoryCache";
import { waitForFactoryLoad } from "./factoryLoad";
import { isZoneDeleted, type IDB } from "./idb";
import Store, { type FactoryStore, type GraphImportData } from "./store";
import { unusedFactoryId } from "./utils";
import type { ProductionZoneStore } from "./ZoneStore";
import { DEFAULT_ZONE_MODIFIERS } from "./zoneModifiers";

/** Adds an imported or restored factory to a zone, under an ID nothing else uses. The caller still has to solve it. */
export async function addFactory(idb: IDB, zoneId: string, zoneStore: ProductionZoneStore, data: GraphImportData, icon?: string) {
  const isListed = (id: string) => zoneStore.getState().factories.some(f => f.id === id);
  const getZoneModifiers = () => zoneStore.getState().modifiers ?? DEFAULT_ZONE_MODIFIERS;

  let id: string;
  let store: FactoryStore;
  do {
    id = await unusedFactoryId(idb, data.name, zoneStore.getState().factories);
    store = Store(idb, { id, name: data.name }, getZoneModifiers);
    await waitForFactoryLoad(store.Graph);
    // The player may have created a factory with this ID while it loaded
  } while (isListed(id));

  // Nothing here waits on the database, so the ID can't be taken before it's listed.
  // Listed last, so a factory that can't be imported isn't left in the list.
  await store.Graph.getState().importData(data, { skipSolver: true });
  // A new zone with the same name mustn't be given this store, as it isn't saved
  if (isZoneDeleted(idb)) throw new Error("The zone was deleted");
  // Opening it has to use this store, or the solve still to come would save over the player's changes
  setCachedFactoryStore(zoneId, id, store);
  zoneStore.getState().newFactory(data.name, id, icon);
  return { id, store };
}
