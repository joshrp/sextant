import type { FactoryStore } from "./store";

// Open factories by zone, then factory ID, so they keep their state while the player moves around
const storeCache: Record<string, Record<string, FactoryStore>> = {};

export const getCachedFactoryStore = (zoneId: string, id: string): FactoryStore | undefined => storeCache[zoneId]?.[id];

export function setCachedFactoryStore(zoneId: string, id: string, store: FactoryStore) {
  (storeCache[zoneId] ??= {})[id] = store;
}

/** Stops a factory being saved, before its save is deleted. A solve still running could bring it back otherwise. */
export const closeCachedFactoryStore = (zoneId: string, id: string) => storeCache[zoneId]?.[id]?.close();

export function clearCachedFactoryStore(zoneId: string, id: string) {
  delete storeCache[zoneId]?.[id];
}

/** Closes and forgets every factory in a deleted zone. */
export function clearCachedZoneFactories(zoneId: string) {
  for (const store of Object.values(storeCache[zoneId] ?? {})) store.close();
  delete storeCache[zoneId];
}
