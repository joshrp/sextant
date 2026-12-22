import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { getZoneWrapper } from '~/test/helpers/renderHelpers';
import { oldSaveNodes, removedRecipeSave } from '~/test/fixtures/oldSave';
import { currentRecipeDataVersion } from '~/factory/recipeMigration';
import hydration from '~/hydration';
import { waitForFactoryLoad } from './factoryLoad';
import { factoryArchiveStore, factoryBackupStore, getIdb, zoneObjectStore } from './idb';
import Store, { type GraphStore } from './store';
import useFactory from './FactoryContext';
import { FactoryProvider } from './FactoryProvider';
import useProductionZone from './ZoneContext';
import { DEFAULT_ZONE_MODIFIERS } from './zoneModifiers';
import { createGraphModel, solve } from '~/factory/solver/solver';
import { compress, minify } from '~/factory/importexport/importexport';

// The real solver, unless a test replaces it
vi.mock('~/factory/solver/solver', async importOriginal => {
  const actual = await importOriginal<typeof import('~/factory/solver/solver')>();
  return { ...actual, solve: vi.fn(actual.solve), createGraphModel: vi.fn(actual.createGraphModel) };
});

const factoryId = 'nuclear';
const icon = '/assets/products/Uranium.png';
let zoneId: string;
let zone: ReturnType<typeof useProductionZone>;
function CaptureZone() {
  zone = useProductionZone();
  return null;
}

let graph: ReturnType<typeof useFactory>['store'];
function CaptureFactory() {
  graph = useFactory().store;
  return null;
}
/** Opens a factory as the app does, keeping its store for the rest of the session. */
async function openInApp(id: string) {
  const { unmount } = render(
    <FactoryProvider idb={zone.idb} zoneId={zoneId} id={id} name="Nuclear" weights={zone.store.getState().weights} getZoneModifiers={() => DEFAULT_ZONE_MODIFIERS}>
      <CaptureFactory />
    </FactoryProvider>
  );
  await waitForFactoryLoad(graph);
  unmount();
  return graph.getState();
}

// Everything export and import would lose, on top of nodes, edges and goals
const settings = {
  goals: [{ productId: 'Product_Electricity', qty: 10, type: 'eq', dir: 'output' }],
  manifoldOptions: [{ constraintId: 'gone', edges: { a: true }, free: true }],
  baseWeights: { base: 'late', infrastructure: new Map([['workers', 3]]), products: new Map([['Product_Iron', 2]]) },
  weights: { infrastructure: new Map([['electricity', 7]]), products: new Map() },
  scoringMethod: 'footprint',
  viewport: { x: 5, y: 6, zoom: 0.5 },
};
const save = JSON.stringify({
  state: {
    id: factoryId, name: 'Old name', nodes: removedRecipeSave.nodes, edges: removedRecipeSave.edges,
    graph: { graph: { stale: { recipeId: 'UraniumEnrichedAssemblyT1' } } }, ...settings,
  },
  version: 2,
}, hydration.replacer);

const open = (id: string) => Store(getIdb(zoneId)!, { id, name: 'Nuclear' }, () => DEFAULT_ZONE_MODIFIERS).Graph;
const read = async (id: string): Promise<string | undefined> => (await getIdb(zoneId)!).get('factories', id);

let zoneCount = 0;
describe('Restoring a backup', () => {
  beforeEach(async () => {
    zoneId = `restore-${zoneCount++}`;
    const db = await getIdb(zoneId)!;
    await db.put(zoneObjectStore, JSON.stringify({
      state: { id: zoneId, name: zoneId, factories: [{ id: factoryId, name: 'Nuclear', order: 0, icon }], modifiers: DEFAULT_ZONE_MODIFIERS }, version: 5,
    }), 'current-state');
    await db.put('factories', save, factoryId);

    // Opening the factory updates and backs it up
    const graph = open(factoryId);
    await waitForFactoryLoad(graph);
    await waitFor(async () => expect(JSON.parse((await read(factoryId))!).state.recipeDataVersion).toBe(currentRecipeDataVersion()));

    render(getZoneWrapper(<CaptureZone />, { zoneId, zoneName: zoneId }));
    await waitFor(() => expect(zone.store.getState().factories).toHaveLength(1));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('makes a second factory with everything the original had, and reloads the same', async () => {
    const [backup] = await zone.listBackups();
    await new Promise(resolve => setTimeout(resolve, 50));
    const current = await read(factoryId);

    const id = await zone.restoreBackup(backup.key);

    expect(id).not.toBe(factoryId);
    expect(zone.store.getState().factories).toMatchObject([
      { id: factoryId, name: 'Nuclear' }, { id, name: 'Nuclear (before update)', icon },
    ]);

    const graph = open(id);
    await waitForFactoryLoad(graph);
    const state = graph.getState();
    expect(state).toMatchObject({
      id, name: 'Nuclear (before update)', edges: [], removedRecipes: [removedRecipeSave.removedRecipe],
      recipeDataVersion: currentRecipeDataVersion(),
      goals: settings.goals, baseWeights: settings.baseWeights, weights: settings.weights,
      scoringMethod: settings.scoringMethod, viewport: settings.viewport,
    });
    expect(state.nodes).toMatchObject([{ id: removedRecipeSave.keptNodeId, data: { recipeId: removedRecipeSave.keptRecipe } }]);
    // The solver graph is rebuilt with the new recipe IDs
    expect(Object.values(state.graph!.graph).map(n => n.recipeId)).toEqual([removedRecipeSave.keptRecipe]);

    // The current factory and the backup are left alone, and the copy isn't backed up itself
    expect(await read(factoryId)).toBe(current);
    expect(await zone.listBackups()).toEqual([backup]);
    expect((await zone.getBackup(backup.key)).original).toBe(save);
  });

  it('keeps manifolds the player freed', async () => {
    // One turbine feeding two cooling towers, freed at the constraint the solver makes for that
    const db = await getIdb(zoneId)!;
    const [{ key }] = await zone.listBackups();
    const node = (id: string, recipeId: string) => ({ id, type: 'recipe-node', position: { x: 0, y: 0 }, data: { type: 'recipe', recipeId, ltr: true } });
    const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, sourceHandle: 'Product_SteamLP', targetHandle: 'Product_SteamLP', type: 'button-edge' });
    const nodes = [node('a', 'TurbineHighPress'), node('b', 'SteamLpCondensation'), node('c', 'SteamLpCondensation')];
    const edges = [edge('a', 'b'), edge('a', 'c')];
    await db.put(factoryBackupStore, {
      ...await db.get(factoryBackupStore, key), original: JSON.stringify({ state: { id: factoryId, name: 'x', nodes, edges, goals: [] }, version: 2 }),
    }, key);
    const plain = open(await zone.restoreBackup(key));
    await waitForFactoryLoad(plain);
    const [constraint] = Object.values(plain.getState().graph!.constraints).filter(c => Object.keys(c.edges).length > 0);
    expect(constraint).toBeDefined();

    const manifoldOptions = [{ constraintId: constraint.id, edges: constraint.edges, free: true }];
    await db.put(factoryBackupStore, {
      ...await db.get(factoryBackupStore, key), original: JSON.stringify({ state: { id: factoryId, name: 'x', nodes, edges, goals: [], manifoldOptions }, version: 2 }, hydration.replacer),
    }, key);
    const freed = open(await zone.restoreBackup(key));
    await waitForFactoryLoad(freed);
    expect(freed.getState().manifoldOptions).toEqual(manifoldOptions);
  });

  it('works more than once', async () => {
    const [{ key }] = await zone.listBackups();
    const ids = [await zone.restoreBackup(key), await zone.restoreBackup(key)];
    expect(new Set(ids).size).toBe(2);
    expect(zone.store.getState().factories.map(f => f.name)).toEqual(['Nuclear', 'Nuclear (before update)', 'Nuclear (before update 2)']);
    for (const id of ids) expect(JSON.parse((await read(id))!).state).toMatchObject({ id } satisfies Partial<GraphStore>);
  });

  it.each([
    ['never finishes', () => new Promise<never>(() => { })],
    ['fails', () => Promise.reject(new Error('Worker error'))],
  ])('still lists the factory if solving it %s', async (_name, broken) => {
    const [{ key }] = await zone.listBackups();
    const { solve: working } = await vi.importActual<typeof import('~/factory/solver/solver')>('~/factory/solver/solver');
    vi.mocked(solve).mockImplementation(broken);
    try {
      const id = await zone.restoreBackup(key);
      expect(zone.store.getState().factories.map(f => f.id)).toEqual([factoryId, id]);
      expect(await read(id)).toBeDefined();
    } finally {
      vi.mocked(solve).mockImplementation(working);
    }
  });

  it("neither stores nor lists a factory from a backup that can't be read", async () => {
    const db = await getIdb(zoneId)!;
    const [{ key }] = await zone.listBackups();
    const damaged = JSON.stringify({ state: { id: factoryId, name: 'x', nodes: [{ id: 'bad', type: 'recipe-node', data: null }], edges: [], goals: [] }, version: 2 });
    await db.put(factoryBackupStore, { ...await db.get(factoryBackupStore, key), original: damaged }, key);
    const before = await db.getAllKeys('factories');

    await expect(zone.restoreBackup(key)).rejects.toThrow();
    expect(await db.getAllKeys('factories')).toEqual(before);
    expect(zone.store.getState().factories).toHaveLength(1);
  });

  it("doesn't list the factory if it can't be stored", async () => {
    const [{ key }] = await zone.listBackups();
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    await expect(zone.restoreBackup(key)).rejects.toThrow('Full');
    expect(zone.store.getState().factories).toHaveLength(1);
  });

  it('keeps backups when the factory is archived and deleted, until the player deletes them', async () => {
    const [{ key }] = await zone.listBackups();
    const archive = await zone.archiveFactory(factoryId, { name: 'Nuclear', nodes: [], edges: [], goals: [] });
    await zone.deleteFactory(factoryId);
    expect(await (await getIdb(zoneId)!).get(factoryArchiveStore, archive.id)).toBeDefined();
    expect(await zone.listBackups()).toMatchObject([{ key }]);

    // The icon still comes back, though the factory is no longer in the zone
    const id = await zone.restoreBackup(key);
    expect(zone.store.getState().factories).toMatchObject([{ id, icon }]);

    await zone.deleteBackup(key);
    expect(await zone.listBackups()).toEqual([]);
    await expect(zone.restoreBackup(key)).rejects.toThrow(/no longer exists/);
  });

  it('works in the same session as deleting the factory, using its name again, and deleting the copy', async () => {
    const [{ key }] = await zone.listBackups();
    await openInApp(factoryId);
    await zone.deleteFactory(factoryId);
    expect((await zone.getBackup(key)).original).toBe(save);

    // The same name, and so the same ID, is a new empty factory
    expect(zone.store.getState().newFactory('Nuclear')).toBe(factoryId);
    expect((await openInApp(factoryId)).nodes).toEqual([]);

    const copy = await zone.restoreBackup(key);
    (await openInApp(copy)).clearAll();
    await waitFor(async () => expect(JSON.parse((await read(copy))!).state.nodes).toEqual([]));
    await zone.deleteFactory(copy);

    // Not the emptied copy, whether or not the ID is the same
    const again = await openInApp(await zone.restoreBackup(key));
    expect(again.nodes.map(n => n.id)).toEqual([removedRecipeSave.keptNodeId]);
    expect((await openInApp(factoryId)).nodes).toEqual([]);
    expect((await zone.getBackup(key)).original).toBe(save);
  });

  it('is not needed for an archive from before the update, which is updated when it is restored', async () => {
    const backups = await zone.listBackups();
    // As an earlier release archived it: under the factory's ID, in a format without a recipe data version
    const nodes = oldSaveNodes.map(n => n.node);
    const v5 = [5, ...minify({ name: 'Old archive', nodes, edges: [], goals: [] }, 'zone').slice(1, 7)] as ReturnType<typeof minify>;
    const archive = { id: 'old-archive', name: 'Old archive', archivedAt: 1, nodeCount: nodes.length, edgeCount: 0, goalCount: 0, compressedData: await compress(v5) };
    await (await getIdb(zoneId)!).put(factoryArchiveStore, JSON.stringify(archive), archive.id);

    const state = await openInApp(await zone.restoreFactory(archive.id));
    expect(state.nodes.map(n => 'recipeId' in n.data && n.data.recipeId)).toEqual(oldSaveNodes.map(n => n.expected));
    expect(state.recipeDataVersion).toBe(currentRecipeDataVersion());
    expect(await zone.listBackups()).toEqual(backups);
  });

  it('keeps both when the player creates a factory with the same name while it is being stored', async () => {
    const [{ key }] = await zone.listBackups();
    const add = IDBObjectStore.prototype.add;
    let created: string | undefined;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
      created ??= zone.store.getState().newFactory('Nuclear (before update)');
      return add.apply(this, args);
    });
    const restored = await zone.restoreBackup(key);

    expect(zone.store.getState().factories.map(f => f.id)).toEqual([factoryId, created, restored]);
    expect((await openInApp(created!)).nodes).toEqual([]);
    expect((await openInApp(restored)).nodes.map(n => n.id)).toEqual([removedRecipeSave.keptNodeId]);
    // Every save belongs to a listed factory
    const saves = (await (await getIdb(zoneId)!).getAllKeys('factories')).filter(id => !String(id).endsWith('_historical'));
    expect([factoryId, created, restored]).toEqual(expect.arrayContaining(saves));
  });

  it('fails rather than replace a save made under its ID after it was picked, e.g. by another tab', async () => {
    const [{ key }] = await zone.listBackups();
    const db = await getIdb(zoneId)!;
    const id = 'restored~nuclear-before-update-';
    await db.put('factories', 'another tab', id);
    const getKey = IDBObjectStore.prototype.getKey;
    vi.spyOn(IDBObjectStore.prototype, 'getKey').mockImplementation(function (this: IDBObjectStore, k) {
      return getKey.call(this, k === id ? 'not-there-yet' : k);
    });
    await expect(zone.restoreBackup(key)).rejects.toThrow();
    expect(await read(id)).toBe('another tab');
    expect(zone.store.getState().factories).toHaveLength(1);
  });

  it('solves a restored backup once, when it is opened', async () => {
    const [{ key }] = await zone.listBackups();
    vi.mocked(createGraphModel).mockClear();
    const id = await zone.restoreBackup(key);
    expect(createGraphModel).not.toHaveBeenCalled();
    await openInApp(id);
    await openInApp(id);
    expect(createGraphModel).toHaveBeenCalledTimes(1);
  });

  it('keeps changes made to a factory restored from the archive while it is still being solved', async () => {
    const archive = await zone.archiveFactory(factoryId, { name: 'Busy', nodes: [{ ...removedRecipeSave.nodes[1], data: { ...removedRecipeSave.nodes[1].data, recipeId: removedRecipeSave.keptRecipe } } as GraphStore['nodes'][number]], edges: [], goals: [] });
    const { solve: working } = await vi.importActual<typeof import('~/factory/solver/solver')>('~/factory/solver/solver');
    let release = () => { };
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(solve).mockImplementation(async (...args) => { await held; return working(...args); });
    vi.mocked(createGraphModel).mockClear();
    try {
      const restoring = zone.restoreFactory(archive.id);
      await waitFor(() => expect(zone.store.getState().factories).toHaveLength(2));
      const { id } = zone.store.getState().factories[1];
      const state = await openInApp(id);
      // Let writes from opening it finish first
      await new Promise(resolve => setTimeout(resolve, 50));
      const put = vi.spyOn(IDBObjectStore.prototype, 'put');
      state.addNode({ id: 'note', type: 'annotation-node', position: { x: 0, y: 0 }, data: { text: 'Mine' } });
      release();
      await restoring;

      expect(createGraphModel).toHaveBeenCalledTimes(1);
      await waitFor(async () => {
        const saved = JSON.parse((await read(id))!).state;
        expect(saved.nodes.map((n: { id: string }) => n.id)).toEqual([removedRecipeSave.keptNodeId, 'note']);
        expect(saved.solutionStatus).toBe('Solved');
      });
      // Not even briefly saved over by the solve
      for (const [value, savedId] of put.mock.calls) if (savedId === id) expect(value).toContain('Mine');
    } finally {
      release();
      vi.mocked(solve).mockImplementation(working);
    }
  });
});
