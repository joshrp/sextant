import { openDB } from "idb";

export type IDB = ReturnType<typeof openDB>;
const isClient = typeof window !== "undefined";
const isTests = typeof process !== "undefined" && process.env.NODE_ENV === "test";
const indexedDBVersion = 3;
export const zoneObjectStore = 'zone-settings';
export const factoryArchiveStore = 'factory-archive';

/**
 * Note, do not use outside this module
 * Exported for testing only
 * @param zoneId 
 * @returns 
 */
export const getIdb = (zoneId: string) => {
  return isClient || isTests ? openDB("Zone_" + zoneId, indexedDBVersion, {
    async upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore(zoneObjectStore);
        db.createObjectStore("factories");
        db.createObjectStore("factory-history");
      }
      if (oldVersion < 3) {
        db.createObjectStore(factoryArchiveStore);
      }
    }
  }) : null;
}

export const deleteIdb = (zoneId: string) => {
  if (isClient || isTests) {
    return indexedDB.deleteDatabase("Zone_" + zoneId);
  }
}

export async function deleteFactoryFromIdb(idb: IDB, factoryId: string): Promise<void> {
  // One transaction, so if either can't be deleted the factory is left whole
  const tx = (await idb).transaction("factories", "readwrite");
  const deletes = [factoryId, factoryId + "_historical"].map(async key => tx.store.delete(key));
  try {
    await Promise.all([...deletes, tx.done]);
  } catch (e) {
    try {
      tx.abort();
    } catch {
      // Already rolled back
    }
    throw e;
  }
}
