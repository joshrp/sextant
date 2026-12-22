import { factoryBackupStore, zoneObjectStore, type IDB } from "./idb";
import { FactoryBackupError } from "./factoryLoad";

/** A factory exactly as it was saved before its recipe IDs were brought up to date. */
export interface FactoryBackup {
  factoryId: string;
  name: string;
  icon?: string;
  backedUpAt: number;
  /** Recipe data versions the save was updated from and to */
  fromVersion: number;
  toVersion: number;
  /** The saved string, untouched */
  original: string;
}

export interface FactoryBackupMetadata extends Omit<FactoryBackup, "original"> {
  key: string;
}

/** The factory's icon is only in the zone's factory list. It's a nicety, so never fail over it. */
async function findIcon(idb: IDB, factoryId: string): Promise<string | undefined> {
  try {
    const zone = JSON.parse(await (await idb).get(zoneObjectStore, "current-state"));
    return zone.state.factories.find((f: { id: string }) => f.id === factoryId)?.icon;
  } catch {
    return undefined;
  }
}

/**
 * Keeps a copy of a save that's about to be updated. Throws if it can't, and then the save must not be changed.
 * Backups are never overwritten: a different save under the same factory ID (e.g. a deleted factory's ID
 * was used again) gets its own numbered key. The same save is only backed up once.
 */
export async function backupFactory(idb: IDB, backup: Omit<FactoryBackup, "backedUpAt" | "icon">): Promise<void> {
  try {
    const icon = await findIcon(idb, backup.factoryId);
    const baseKey = `${backup.factoryId}@v${backup.fromVersion}`;
    // "-" sorts before digits, so v1's range doesn't include v10
    const range = IDBKeyRange.bound(baseKey, baseKey + "-\uffff");

    // One transaction for the check and the write, so two tabs can't both add it
    const tx = (await idb).transaction(factoryBackupStore, "readwrite");
    const existing: FactoryBackup[] = await tx.store.getAll(range);
    if (!existing.some(b => b.original === backup.original)) {
      const keys = await tx.store.getAllKeys(range);
      let key = baseKey;
      for (let n = 2; keys.includes(key); n++) key = `${baseKey}-${n}`;
      // A full disk can fail either the write or the commit
      await Promise.all([tx.store.add({ ...backup, icon, backedUpAt: Date.now() }, key), tx.done]);
    }
  } catch (e) {
    throw new FactoryBackupError(e);
  }
}

/** All backups in the zone, newest first. */
export async function listFactoryBackups(idb: IDB): Promise<FactoryBackupMetadata[]> {
  const db = await idb;
  const backups: FactoryBackupMetadata[] = [];
  let cursor = await db.transaction(factoryBackupStore).store.openCursor();
  while (cursor) {
    const { factoryId, name, icon, backedUpAt, fromVersion, toVersion } = cursor.value as FactoryBackup;
    backups.push({ key: String(cursor.key), factoryId, name, icon, backedUpAt, fromVersion, toVersion });
    cursor = await cursor.continue();
  }
  return backups.sort((a, b) => b.backedUpAt - a.backedUpAt);
}

export async function getFactoryBackup(idb: IDB, key: string): Promise<FactoryBackup> {
  const backup = await (await idb).get(factoryBackupStore, key);
  if (!backup) throw new Error("This backup no longer exists.");
  return backup;
}

export async function deleteFactoryBackup(idb: IDB, key: string): Promise<void> {
  await (await idb).delete(factoryBackupStore, key);
}
