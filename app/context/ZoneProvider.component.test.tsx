import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import useFactory from './FactoryContext';
import { FactoryProvider } from './FactoryProvider';
import { getCachedFactoryStore } from './factoryCache';
import { waitForFactoryLoad } from './factoryLoad';
import useProductionZone from './ZoneContext';
import { ProductionZoneProvider } from './ZoneProvider';
import { DEFAULT_ZONE_MODIFIERS } from './zoneModifiers';
import { solve } from '~/factory/solver/solver';
import type { GraphCoreData, GraphImportData } from './store';
import { currentRecipeDataVersion } from '~/factory/recipeMigration';

// The real solver, unless a test replaces it
vi.mock('~/factory/solver/solver', async importOriginal => {
  const actual = await importOriginal<typeof import('~/factory/solver/solver')>();
  return { ...actual, solve: vi.fn(actual.solve) };
});

const factoryData = (text: string): GraphImportData => ({
  name: 'Steel', icon: '', zoneName: '', edges: [], goals: [],
  nodes: [{ id: 'a', type: 'annotation-node', position: { x: 0, y: 0 }, data: { text } }],
});

let zone: ReturnType<typeof useProductionZone>;
let graph: ReturnType<typeof useFactory>['store'];
function CaptureZone() {
  zone = useProductionZone();
  return null;
}
function CaptureFactory() {
  graph = useFactory().store;
  return null;
}

/** Opens a zone, and a factory in it if given, as Zone.tsx does. */
async function open(zoneId: string, factoryId?: string) {
  cleanup();
  render(<MemoryRouter><ProductionZoneProvider zoneId={zoneId} zoneName={zoneId}><CaptureZone /></ProductionZoneProvider></MemoryRouter>);
  await waitFor(() => expect(zone.store.persist.hasHydrated()).toBe(true));
  if (!factoryId) return;
  render(
    <FactoryProvider idb={zone.idb} zoneId={zoneId} id={factoryId} name="Steel" weights={zone.store.getState().weights} getZoneModifiers={() => DEFAULT_ZONE_MODIFIERS}>
      <CaptureFactory />
    </FactoryProvider>
  );
  await waitForFactoryLoad(graph);
}
const settle = () => new Promise(resolve => setTimeout(resolve, 60));
const readSave = async (id: string) => (await zone.idb).get('factories', id);

/** Archives a factory called Steel that's no longer in the zone. */
async function archiveSteel() {
  zone.store.getState().newFactory('Steel', 'steel');
  const archive = await zone.archiveFactory('steel', factoryData('archived') as unknown as GraphCoreData);
  zone.store.getState().removeFactory('steel');
  return archive;
}

describe('restoring an archived factory', () => {
  afterEach(cleanup);

  it("leaves a save left over from an unlisted factory alone, and is saved before it's listed", async () => {
    const zoneId = 'zone-restore';
    await open(zoneId);
    const archive = await archiveSteel();
    const db = await zone.idb;
    const leftover = JSON.stringify({ state: { id: 'steel', recipeDataVersion: currentRecipeDataVersion() + 1 }, version: 2 });
    await db.put('factories', leftover, 'steel');

    let savedWhenListed: Promise<unknown> | undefined;
    zone.store.subscribe(state => { savedWhenListed ??= state.factories[0] && db.getKey('factories', state.factories[0].id); });
    const id = await zone.restoreFactory(archive.id);

    expect(await savedWhenListed).toBe(id);
    expect(JSON.parse(await readSave(id)).state.nodes[0].data.text).toBe('archived');
    expect(await readSave('steel')).toBe(leftover);
  });

  it('is done and saved even if the solver fails', async () => {
    const zoneId = 'zone-restore-solver-fails';
    await open(zoneId);
    const archive = await archiveSteel();
    const { solve: realSolve } = await vi.importActual<typeof import('~/factory/solver/solver')>('~/factory/solver/solver');
    vi.mocked(solve).mockClear().mockRejectedValue(new Error('Worker error'));
    try {
      const id = await zone.restoreFactory(archive.id);
      await settle();

      expect(solve).toHaveBeenCalled();
      expect(zone.store.getState().factories.map(f => f.id)).toEqual([id]);
      expect(JSON.parse(await readSave(id)).state.nodes[0].data.text).toBe('archived');
    } finally {
      vi.mocked(solve).mockImplementation(realSolve);
    }
  });

  it('is done only once the factory has been solved', async () => {
    const zoneId = 'zone-restore-solved';
    await open(zoneId);
    const archive = await archiveSteel();
    const { solve: realSolve } = await vi.importActual<typeof import('~/factory/solver/solver')>('~/factory/solver/solver');
    vi.mocked(solve).mockImplementation(async (...args) => {
      await settle();
      return realSolve(...args);
    });
    try {
      const id = await zone.restoreFactory(archive.id);
      expect(getCachedFactoryStore(zoneId, id)?.Graph.getState().solutionStatus).toBe('Solved');
    } finally {
      vi.mocked(solve).mockImplementation(realSolve);
    }
  });
});

describe('creating a factory with the same name while one is being restored', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps both, each under its own ID', async () => {
    const zoneId = 'zone-restore-race';
    await open(zoneId);
    const archive = await archiveSteel();

    // The player's factory appears once the restore has picked 'steel' and is loading it
    const get = IDBObjectStore.prototype.get;
    let created: string | undefined;
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
      if (key === 'steel') created ??= zone.store.getState().newFactory('Steel');
      return get.call(this, key);
    });
    const restored = await zone.restoreFactory(archive.id);
    await settle();

    expect(created).toBe('steel');
    expect(zone.store.getState().factories.map(f => f.id)).toEqual(['steel', restored]);
    expect(await readSave('steel')).toBeUndefined();
    expect(JSON.parse(await readSave(restored)).state.nodes[0].data.text).toBe('archived');
  });

  it('opens the restored factory as it is, even before it has been solved', async () => {
    const zoneId = 'zone-restore-open';
    await open(zoneId);
    const archive = await archiveSteel();
    let store: ReturnType<typeof getCachedFactoryStore>;
    zone.store.subscribe(state => { store ??= getCachedFactoryStore(zoneId, state.factories[0]?.id); });
    const id = await zone.restoreFactory(archive.id);

    expect(store?.Graph.getState().nodes[0].data).toMatchObject({ text: 'archived' });
    await open(zoneId, id);
    expect(graph).toBe(store?.Graph);
  });
});

describe('deleting a factory', () => {
  afterEach(cleanup);

  it.each(['steel', 'steel_historical'])('keeps it whole and still opens it if deleting %s fails', async (failing) => {
    const zoneId = 'zone-delete-fails-' + failing;
    await open(zoneId, 'steel');
    await graph.getState().importData(factoryData('kept'));
    await settle();

    const original = IDBObjectStore.prototype.delete;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      if (key === failing) throw new Error('disk error');
      return original.call(this, key);
    });
    await expect(zone.deleteFactory('steel')).rejects.toThrow('disk error');
    spy.mockRestore();

    await open(zoneId, 'steel');
    expect(graph.getState().nodes[0]?.data).toMatchObject({ text: 'kept' });
  });

  it('forgets it, so a new factory with the same ID is the one that opens', async () => {
    const zoneId = 'zone-delete-reuse';
    await open(zoneId, 'steel');
    await graph.getState().importData(factoryData('old'));
    await settle();
    await zone.deleteFactory('steel');

    await (await zone.idb).put('factories', JSON.stringify({ state: { id: 'steel', ...factoryData('new') }, version: 2 }), 'steel');
    await open(zoneId, 'steel');
    expect(graph.getState().nodes[0].data).toMatchObject({ text: 'new' });
    graph.getState().setViewport({ x: 1, y: 1, zoom: 1 });
    await settle();
    expect(JSON.parse(await readSave('steel')).state.nodes[0].data.text).toBe('new');
  });

  it("isn't undone by something still using it, like a running solve", async () => {
    const zoneId = 'zone-delete-late';
    await open(zoneId, 'steel');
    await graph.getState().importData(factoryData('old'));
    await settle();

    // One change just before, one straight after asking, one once it's gone
    graph.getState().setViewport({ x: 1, y: 1, zoom: 1 });
    const deleting = zone.deleteFactory('steel');
    graph.getState().setViewport({ x: 2, y: 2, zoom: 2 });
    await deleting;
    graph.getState().setViewport({ x: 3, y: 3, zoom: 3 });
    await graph.persist.rehydrate();
    graph.getState().setViewport({ x: 4, y: 4, zoom: 4 });
    await settle();
    expect(await readSave('steel')).toBeUndefined();
  });
});
