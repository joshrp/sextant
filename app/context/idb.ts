import { openDB, type IDBPDatabase } from "idb";

export type IDB = ReturnType<typeof openDB>;
const isClient = typeof window !== "undefined";
const isTests = typeof process !== "undefined" && process.env.NODE_ENV === "test";
const indexedDBVersion = 3;
export const zoneObjectStore = 'zone-settings';
export const factoryArchiveStore = 'factory-archive';
/** Factories as they were before a game data update. In every database since version 1, but unused until 0.8.8. */
export const factoryBackupStore = 'factory-history';

// Every connection this tab has opened to a zone since it was created, so deleting the zone can shut them all
type ZoneConnections = { deleted: boolean, open: IDBPDatabase[] };
const zoneConnections = new Map<string, ZoneConnections>();
const connectionsByIdb = new WeakMap<IDB, ZoneConnections>();

/**
 * Note, do not use outside this module
 * Exported for testing only
 * @param zoneId 
 * @returns 
 */
export const getIdb = (zoneId: string) => {
  if (!isClient && !isTests) return null;
  const idb = openZoneDb(zoneId);
  const connections = connectionsTo(zoneId);
  connectionsByIdb.set(idb, connections);
  // Runs before anything else waiting for it, so one that opens too late is never used
  idb.then(db => {
    if (connections.deleted) db.close();
    else connections.open.push(db);
  }, () => { });
  return idb;
}

const connectionsTo = (zoneId: string) => {
  let connections = zoneConnections.get(zoneId);
  if (!connections) zoneConnections.set(zoneId, connections = { deleted: false, open: [] });
  return connections;
}

const openZoneDb = (zoneId: string) => {
  return openDB("Zone_" + zoneId, indexedDBVersion, {
    async upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore(zoneObjectStore);
        db.createObjectStore("factories");
        db.createObjectStore(factoryBackupStore);
      }
      if (oldVersion < 3) {
        db.createObjectStore(factoryArchiveStore);
      }
    }
  });
}

/**
 * Whether the zone has been deleted since this connection was opened, even if there's a new one with the
 * same name. Check just before using the connection, as it's closed.
 */
export const isZoneDeleted = (idb: IDB) => connectionsByIdb.get(idb)?.deleted ?? false;

/**
 * Deletes everything saved in a zone, or nothing if it rejects. Connections already open can't be used
 * after, unless it rejects before shutting them, see isZoneDeleted.
 *
 * The empty database is kept. Deleting it waits for every tab to close it, can't be cancelled, and
 * stops a new zone with the same name from opening until then.
 */
export async function deleteIdb(zoneId: string): Promise<void> {
  if (!isClient && !isTests) return;
  // Another tab can hold this up, so the zone is left alone until it's open
  const db = await openZoneDb(zoneId);
  // Nothing is awaited until the transaction has started. Writes already started finish before it, and
  // no more can start.
  const connections = connectionsTo(zoneId);
  connections.deleted = true;
  try {
    for (const open of connections.open) open.close();
    const tx = db.transaction([...db.objectStoreNames], "readwrite");
    const clears = [...db.objectStoreNames].map(async name => tx.objectStore(name).clear());
    try {
      await Promise.all([...clears, tx.done]);
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // Already rolled back
      }
      throw e;
    }
  } finally {
    db.close();
    zoneConnections.delete(zoneId);
  }
}

/** Deletes the saved factory. Its backups are kept, only the player deletes those. */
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
