import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { openDB } from 'idb';
import { addFactory } from './addFactory';
import { backupFactory, getFactoryBackup } from './factoryBackup';
import { getCachedFactoryStore } from './factoryCache';
import { waitForFactoryLoad } from './factoryLoad';
import { factoryBackupStore, getIdb, isZoneDeleted, zoneObjectStore } from './idb';
import usePlanner from './PlannerContext';
import { PlannerProvider } from './PlannerProvider';
import Store from './store';
import { getCachedZoneStore } from './zoneCache';
import useProductionZone from './ZoneContext';
import { DEFAULT_ZONE_MODIFIERS } from './zoneModifiers';
import { ProductionZoneProvider } from './ZoneProvider';
import { removedRecipeSave } from '~/test/fixtures/oldSave';

// Keep the first-visit factories out of the test zone
vi.mock('~/onboarding/templateFactory', () => ({ loadTemplateFactory: async () => { throw new Error('not in tests'); } }));

// The real ones, unless a test deletes the zone around them
vi.mock('./factoryBackup', async importOriginal => {
  const actual = await importOriginal<typeof import('./factoryBackup')>();
  return { ...actual, backupFactory: vi.fn(actual.backupFactory), getFactoryBackup: vi.fn(actual.getFactoryBackup) };
});
const actualBackup = await vi.importActual<typeof import('./factoryBackup')>('./factoryBackup');

const item = (name: string, targetZoneId: string) => ({
  data: { name, icon: '', zoneName: '', nodes: [{ id: 'a', type: 'annotation-node' as const, position: { x: 0, y: 0 }, data: { text: name } }], edges: [], goals: [] },
  targetZoneId,
});
const settle = () => new Promise(resolve => setTimeout(resolve, 60));

/** What's saved in a zone, read as a reloaded page would. */
async function readZone(zoneId: string) {
  const db = await openDB('Zone_' + zoneId);
  const zone = await db.get(zoneObjectStore, 'current-state');
  const saves = await db.getAllKeys('factories');
  const archives = await db.count('factory-archive');
  const backups = await db.count(factoryBackupStore);
  db.close();
  return { listed: zone ? JSON.parse(zone).state.factories.map((f: { name: string }) => f.name) : [], saves, archives, backups };
}
const empty = { listed: [], saves: [], archives: 0, backups: 0 };

let planner: ReturnType<typeof usePlanner>;
let zone: ReturnType<typeof useProductionZone>;
function CapturePlanner() {
  planner = usePlanner();
  return null;
}
function CaptureZone() {
  zone = useProductionZone();
  return null;
}
const newZone = (name: string) => planner.store.getState().newZone(name);
const deleteZone = (id: string) => act(() => planner.store.getState().deleteZone(id));
const isListed = (id: string) => planner.store.getState().zones.some(z => z.id === id);

describe('deleting a zone', () => {
  const unhandled = vi.fn();
  beforeEach(async () => {
    process.on('unhandledRejection', unhandled);
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    await waitFor(() => expect(planner.store.persist.hasHydrated()).toBe(true));
  });
  afterEach(async () => {
    await settle();
    process.off('unhandledRejection', unhandled);
    vi.restoreAllMocks();
    cleanup();
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('saves a new zone with the same name, which starts empty, and leaves other zones alone', async () => {
    const id = newZone('Again');
    const other = newZone('Other');
    await act(() => planner.bulkImport([item('Old', id), item('Kept', other)]));
    const before = await readZone(other);

    await deleteZone(id);
    expect(isListed(id)).toBe(false);
    expect(await readZone(id)).toEqual(empty);

    expect(newZone('Again')).toBe(id);
    render(<ProductionZoneProvider zoneId={id} zoneName="Again"><CaptureZone /></ProductionZoneProvider>);
    await waitFor(() => expect(zone.store.persist.hasHydrated()).toBe(true));
    expect(zone.store.getState().factories).toEqual([]);
    await act(() => planner.bulkImport([item('New', id)]));

    expect(await readZone(id)).toMatchObject({ listed: ['New'], saves: ['new'] });
    expect(await readZone(other)).toEqual(before);
    expect(before.listed).toEqual(['Kept']);
  });

  it('drops writes that are under way or arrive later', async () => {
    const id = newZone('Late');
    await act(() => planner.bulkImport([item('Steel', id)]));
    const { store: zoneStore, idb } = getCachedZoneStore(id)!;
    const { Graph, Historical } = getCachedFactoryStore(id, 'steel')!;
    const write = () => {
      zoneStore.getState().newFactory('Late');
      Graph.getState().setViewport({ x: 1, y: 1, zoom: 1 });
      Historical.setState({ lastUpdated: 1 });
    };

    write();
    const deleting = planner.store.getState().deleteZone(id);
    // Once it's too late for more to be saved, but before anything's been cleared
    const { clear } = IDBObjectStore.prototype;
    let importing: Promise<void> | undefined;
    vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementationOnce(function (this: IDBObjectStore) {
      write();
      importing = expect(addFactory(idb, id, zoneStore, item('Import', id).data)).rejects.toThrow();
      return clear.call(this);
    });
    await deleting;
    expect(importing).toBeDefined();
    await importing;
    write();
    await Graph.getState().graphUpdateAction();
    await settle();
    expect(await readZone(id)).toEqual(empty);

    newZone('Late');
    write();
    await settle();
    expect(await readZone(id)).toEqual(empty);
    expect(getCachedFactoryStore(id, 'import')).toBeUndefined();
  });

  it("isn't given the stores of an import that was still loading", async () => {
    const id = newZone('Importing');
    const importing = expect(planner.bulkImport([item('Steel', id)])).rejects.toThrow();
    await deleteZone(id);
    await importing;
    expect(getCachedZoneStore(id)).toBeUndefined();

    newZone('Importing');
    await act(() => planner.bulkImport([item('New', id)]));
    expect(await readZone(id)).toMatchObject({ listed: ['New'], saves: ['new'] });
  });

  it("doesn't wait for a tab that won't close its connection", async () => {
    const id = newZone('Held');
    await act(() => planner.bulkImport([item('Old', id)]));
    const otherTab = await openDB('Zone_' + id);
    await deleteZone(id);
    newZone('Held');
    await act(() => planner.bulkImport([item('New', id)]));
    otherTab.close();
    expect(await readZone(id)).toMatchObject({ listed: ['New'], saves: ['new'] });
  });

  it("leaves the zone usable until the database can be opened, then deletes it once", async () => {
    const id = newZone('Waiting');
    await act(() => planner.bulkImport([item('Old', id)]));
    const { store } = getCachedZoneStore(id)!;
    // As when another tab's deletion is waiting. Only the deletion's own connection is held up
    let release = () => { };
    const held = new Promise<void>(resolve => { release = resolve; });
    const { open } = indexedDB;
    vi.spyOn(indexedDB, 'open').mockImplementationOnce((...args) => {
      const request = open.apply(indexedDB, args);
      const listen = request.addEventListener.bind(request);
      request.addEventListener = (type: string, listener: EventListener) =>
        listen(type, type === 'success' ? e => held.then(() => listener(e)) : listener);
      return request;
    });
    const deleting = Promise.all([1, 2].map(() => planner.store.getState().deleteZone(id)));

    await act(() => planner.bulkImport([item('New', id)]));
    await waitFor(async () => expect(await readZone(id)).toMatchObject({ listed: ['Old', 'New'], saves: ['new', 'old'] }));
    expect(isListed(id)).toBe(true);
    expect(getCachedZoneStore(id)!.store).toBe(store);
    const openedWhileWaiting = await getIdb(id)!;

    release();
    await deleting;
    expect(isListed(id)).toBe(false);
    expect(await readZone(id)).toEqual(empty);
    await expect(openedWhileWaiting.put('factories', '{}', 'late')).rejects.toThrow();
  });

  it("carries on with the same stores if the database can't be opened", async () => {
    const id = newZone('Unopened');
    await act(() => planner.bulkImport([item('Old', id)]));
    const { store } = getCachedZoneStore(id)!;
    const factory = getCachedFactoryStore(id, 'old');
    vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => { throw new Error('Database error'); });
    await expect(planner.store.getState().deleteZone(id)).rejects.toThrow('Database error');

    expect(isListed(id)).toBe(true);
    expect(getCachedZoneStore(id)!.store).toBe(store);
    expect(getCachedFactoryStore(id, 'old')).toBe(factory);
    await act(() => planner.bulkImport([item('New', id)]));
    expect(await readZone(id)).toMatchObject({ listed: ['Old', 'New'], saves: ['new', 'old'] });
  });

  it.each(['factories', zoneObjectStore])('keeps the whole zone, still usable, if %s fails to clear', async storeName => {
    const id = newZone(`Fails ${storeName}`);
    await act(() => planner.bulkImport([item('Old', id)]));
    const { clear } = IDBObjectStore.prototype;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) {
      if (this.name === storeName) throw new Error('Database error');
      return clear.call(this);
    });
    await expect(planner.store.getState().deleteZone(id)).rejects.toThrow('Database error');
    spy.mockRestore();

    expect(isListed(id)).toBe(true);
    await act(() => planner.bulkImport([item('New', id)]));
    expect(await readZone(id)).toMatchObject({ listed: ['Old', 'New'], saves: ['new', 'old'] });
  });

  describe('with a factory from before a game data update', () => {
    /** A new zone, open, with an old save that isn't. */
    async function openZone(name: string) {
      const id = newZone(name);
      await (await getIdb(id)!).put('factories', JSON.stringify({
        state: { id: 'old', name: 'Old', nodes: removedRecipeSave.nodes, edges: removedRecipeSave.edges, goals: [] }, version: 2,
      }), 'old');
      render(<ProductionZoneProvider zoneId={id} zoneName={name}><CaptureZone /></ProductionZoneProvider>);
      await waitFor(() => expect(zone.store.persist.hasHydrated()).toBe(true));
      return id;
    }
    /** Opens the old save, which backs it up first. */
    async function openFactory() {
      const { Graph } = Store(zone.idb, { id: 'old', name: 'Old' }, () => DEFAULT_ZONE_MODIFIERS);
      await waitForFactoryLoad(Graph);
      return Graph.getState();
    }
    async function recreate(id: string, name: string) {
      await deleteZone(id);
      expect(newZone(name)).toBe(id);
    }

    it('deletes its backups', async () => {
      const id = await openZone('Backups');
      await openFactory();
      expect(await readZone(id)).toMatchObject({ backups: 1 });
      await deleteZone(id);
      expect(await readZone(id)).toEqual(empty);
    });

    it.each(['before', 'after'])("doesn't back up or load a factory if the zone is deleted just %s its backup is made", async when => {
      const name = `Backing up ${when}`;
      const id = await openZone(name);
      vi.mocked(backupFactory).mockImplementationOnce(async (...args) => {
        if (when === 'before') await recreate(id, name);
        await actualBackup.backupFactory(...args);
        if (when === 'after') await recreate(id, name);
      });
      // Rejects if it shows an error, such as that the backup couldn't be made
      expect((await openFactory()).nodes).toEqual([]);
      await settle();
      expect(await readZone(id)).toEqual(empty);
    });

    it.each(['before', 'while'])("doesn't restore a backup if the zone is deleted %s it's being stored", async when => {
      const name = `Restoring ${when}`;
      const id = await openZone(name);
      await openFactory();
      const [{ key }] = await zone.listBackups();
      const { idb, store } = zone;
      let recreating: Promise<void> | undefined;
      if (when === 'before') {
        vi.mocked(getFactoryBackup).mockImplementationOnce(async (...args) => {
          const backup = await actualBackup.getFactoryBackup(...args);
          await (recreating = recreate(id, name));
          return backup;
        });
      } else {
        const { add } = IDBObjectStore.prototype;
        vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(function (this: IDBObjectStore, ...args) {
          recreating = recreate(id, name);
          // Not finished until the deletion has started, which then waits for it
          const keepOpen = () => { if (!isZoneDeleted(idb)) this.count().onsuccess = keepOpen; };
          keepOpen();
          return add.apply(this, args);
        });
      }
      await expect(zone.restoreBackup(key)).rejects.toThrow('The zone was deleted');
      await recreating;
      await settle();
      expect(store.getState().factories).toEqual([]);
      expect(await readZone(id)).toEqual(empty);
    });
  });
});
