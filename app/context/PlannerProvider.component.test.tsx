import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import usePlanner from './PlannerContext';
import { PlannerProvider } from './PlannerProvider';
import { getCachedFactoryStore, setCachedFactoryStore } from './factoryCache';
import { BACKUP_FAILED_MESSAGE, waitForFactoryLoad } from './factoryLoad';
import { getIdb, zoneObjectStore } from './idb';
import FactoryStore from './store';
import { getCachedZoneStore, setCachedZoneStore } from './zoneCache';
import { createZoneStore } from './ZoneStore';
import { DEFAULT_ZONE_MODIFIERS } from './zoneModifiers';
import { currentRecipeDataVersion } from '~/factory/recipeMigration';
import { oldSaveNodes } from '~/test/fixtures/oldSave';
import { minify, unminify } from '~/factory/importexport/importexport';
import { getFactoryBackup, listFactoryBackups } from './factoryBackup';

// Keep the first-visit factories out of the test zone
vi.mock('~/onboarding/templateFactory', () => ({ loadTemplateFactory: async () => { throw new Error('not in tests'); } }));

const zoneId = 'main';
const nodes = [{ id: 'a', type: 'annotation-node' as const, position: { x: 0, y: 0 }, data: { text: 'Note' } }];
const makeSave = (id: string, state = {}) => JSON.stringify({ state: { id, name: id, nodes, edges: [], goals: [], ...state }, version: 2 });

let planner: ReturnType<typeof usePlanner>;
function CapturePlanner() {
  planner = usePlanner();
  return null;
}

describe('PlannerProvider', () => {
  afterEach(cleanup);

  it('lists factories that cannot be exported as skipped, and leaves their saves alone', async () => {
    const db = await getIdb(zoneId)!;
    const names = ['Good', 'Newer', 'Corrupt', 'Missing'];
    await db.put(zoneObjectStore, JSON.stringify({
      state: { id: zoneId, name: 'Default', factories: names.map((name, order) => ({ id: name, name, order })), modifiers: DEFAULT_ZONE_MODIFIERS }, version: 4,
    }), 'current-state');
    await db.put('factories', makeSave('Good'), 'Good');
    const newer = makeSave('Newer', { recipeDataVersion: currentRecipeDataVersion() + 1 });
    await db.put('factories', newer, 'Newer');
    await db.put('factories', '{"state":', 'Corrupt');

    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    const zone = (await planner.getExportableData()).find(z => z.id === zoneId)!;

    expect(zone.factories.map(f => f.name)).toEqual(['Good']);
    expect(zone.skipped).toEqual([
      { id: 'Newer', name: 'Newer', reason: 'newer' },
      { id: 'Corrupt', name: 'Corrupt', reason: 'unreadable' },
      { id: 'Missing', name: 'Missing', reason: 'unreadable' },
    ]);
    expect(await db.get('factories', 'Newer')).toBe(newer);
  });

  it("still exports a factory that can't be opened because backing it up failed", async () => {
    const db = await getIdb(zoneId)!;
    const id = 'locked';
    const oldNode = oldSaveNodes[0];
    await db.put(zoneObjectStore, JSON.stringify({
      state: { id: zoneId, name: 'Default', factories: [{ id, name: 'Locked', order: 0 }], modifiers: DEFAULT_ZONE_MODIFIERS }, version: 5,
    }), 'current-state');
    const save = makeSave(id, { nodes: [oldNode.node] });
    await db.put('factories', save, id);
    const add = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => { throw new DOMException('', 'QuotaExceededError'); });
    try {
      const { Graph } = FactoryStore(getIdb(zoneId)!, { id, name: 'Locked' }, () => DEFAULT_ZONE_MODIFIERS);
      await waitFor(() => expect(Graph.getState().loadError).toBe(BACKUP_FAILED_MESSAGE));

      render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
      const zone = (await planner.getExportableData()).find(z => z.id === zoneId)!;
      expect(zone.skipped).toEqual([]);
      expect(zone.factories.map(f => f.data.nodes)).toMatchObject([[{ data: { recipeId: oldNode.expected } }]]);
      expect(await db.get('factories', id)).toBe(save);
    } finally {
      add.mockRestore();
    }
  });

  it("lists a zone whose record can't be read, whether or not it has been opened", async () => {
    const zones = ['Unopened', 'Opened', 'Fine'].map((name, order) => ({ id: name.toLowerCase(), name, order }));
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    await waitFor(() => expect(planner.store.persist.hasHydrated()).toBe(true));
    planner.store.setState({ zones });
    for (const id of ['unopened', 'opened']) await (await getIdb(id)!).put(zoneObjectStore, '{"state":', 'current-state');
    const opened = createZoneStore(getIdb('opened')!, { id: 'opened', name: 'Opened' });
    setCachedZoneStore('opened', opened, getIdb('opened')!);
    await new Promise(resolve => setTimeout(resolve, 20));

    const exported = await planner.getExportableData();
    expect(exported.map(z => [z.name, z.unreadable ?? false])).toEqual([['Unopened', true], ['Opened', true], ['Fine', false]]);
    planner.store.setState({ zones: [{ id: 'main', name: 'Default', order: 0 }] });
  });

  const importItem = (name: string, text = name) => ({
    data: { name, icon: '', zoneName: '', nodes: [{ ...nodes[0], data: { text } }], edges: [], goals: [] }, targetZoneId: zoneId,
  });
  const listed = () => getCachedZoneStore(zoneId)!.store.getState().factories;
  const savedText = async (name: string) => {
    const { id } = listed().find(f => f.name === name)!;
    const save = await (await getIdb(zoneId)!).get('factories', id);
    return JSON.parse(save).state.nodes[0].data.text;
  };

  it('imports every factory under a new ID when a save is left over from an unlisted one', async () => {
    const db = await getIdb(zoneId)!;
    const leftovers = { 'left-newer': makeSave('left-newer', { recipeDataVersion: currentRecipeDataVersion() + 1 }), 'left-corrupt': '{"state":', 'left-readable': makeSave('left-readable') };
    for (const [id, save] of Object.entries(leftovers)) await db.put('factories', save, id);

    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    const names = ['Left newer', 'Left corrupt', 'Left readable', 'No leftover'];
    await act(() => planner.bulkImport(names.map(name => importItem(name))));

    for (const name of names) expect(await savedText(name)).toBe(name);
    for (const [id, save] of Object.entries(leftovers)) expect(await db.get('factories', id)).toBe(save);
  });

  it('updates factories exported before a game data update, without backing them up', async () => {
    const exported = oldSaveNodes.map(n => n.node);
    const v5 = [5, ...minify({ name: 'Old export', nodes: exported, edges: [], goals: [] }, '').slice(1, 7)] as ReturnType<typeof minify>;
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    await act(() => planner.bulkImport([{ data: unminify(v5), targetZoneId: zoneId }]));

    const db = await getIdb(zoneId)!;
    const { id } = listed().find(f => f.name === 'Old export')!;
    const { state } = JSON.parse(await db.get('factories', id));
    expect(state.nodes.map((n: { data: { recipeId: string } }) => n.data.recipeId)).toEqual(oldSaveNodes.map(n => n.expected));
    expect(state.recipeDataVersion).toBe(currentRecipeDataVersion());
    expect((await listFactoryBackups(getIdb(zoneId)!)).filter(b => b.factoryId === id)).toEqual([]);
  });

  it('backs up an old save that turns up under the ID after it was picked, before saving over it', async () => {
    const db = await getIdb(zoneId)!;
    const id = 'sneaky';
    const save = makeSave(id, { nodes: [oldSaveNodes[0].node] });
    await db.put('factories', save, id);
    const getKey = IDBObjectStore.prototype.getKey;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'getKey').mockImplementation(function (this: IDBObjectStore, key) {
      return getKey.call(this, key === id ? 'not-there-yet' : key);
    });
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    await act(() => planner.bulkImport([importItem('Sneaky')]));
    spy.mockRestore();

    expect(await savedText('Sneaky')).toBe('Sneaky');
    expect((await getFactoryBackup(getIdb(zoneId)!, `${id}@v0`)).original).toBe(save);
  });

  it("carries on when one factory can't be imported, and says which", async () => {
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    const broken = importItem('Broken');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    broken.data.nodes = null as any;
    await act(() => expect(planner.bulkImport([importItem('Before'), broken, importItem('After')])).rejects.toThrow(/Broken/));

    expect(listed().map(f => f.name)).toEqual(expect.arrayContaining(['Before', 'After']));
    expect(listed().map(f => f.name)).not.toContain('Broken');
    expect(await savedText('After')).toBe('After');
  });

  it("doesn't list a factory whose store couldn't load, as the import wouldn't be saved", async () => {
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    const get = IDBObjectStore.prototype.get;
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
      if (key === 'unlucky') throw new Error('Database error');
      return get.call(this, key);
    });
    await act(() => expect(planner.bulkImport([importItem('Unlucky'), importItem('Lucky')])).rejects.toThrow("Couldn't import: Unlucky. Everything else was imported."));
    vi.restoreAllMocks();
    expect(listed().map(f => f.name)).not.toContain('Unlucky');
    expect(await savedText('Lucky')).toBe('Lucky');
  });

  it('keeps both when the player creates a factory with the same name during the import', async () => {
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    await act(() => planner.bulkImport([importItem('Opener')]));
    const get = IDBObjectStore.prototype.get;
    let created: string | undefined;
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
      if (key === 'racer') created ??= getCachedZoneStore(zoneId)!.store.getState().newFactory('Racer');
      return get.call(this, key);
    });
    await act(() => planner.bulkImport([importItem('Racer')]));
    vi.restoreAllMocks();

    const db = await getIdb(zoneId)!;
    const [mine, imported] = listed().filter(f => f.name === 'Racer').map(f => f.id);
    expect(mine).toBe(created);
    expect(await db.get('factories', mine)).toBeUndefined();
    expect(JSON.parse(await db.get('factories', imported)).state.nodes[0].data.text).toBe('Racer');
  });

  it('forgets the factories in a deleted zone, and stops saving them', async () => {
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    await waitFor(() => expect(planner.store.persist.hasHydrated()).toBe(true));
    const id = planner.store.getState().newZone('Doomed');
    const factory = FactoryStore(getIdb(id)!, { id: 'steel', name: 'Steel' }, () => DEFAULT_ZONE_MODIFIERS);
    setCachedFactoryStore(id, 'steel', factory);
    await waitForFactoryLoad(factory.Graph);

    await planner.store.getState().deleteZone(id);
    expect(getCachedFactoryStore(id, 'steel')).toBeUndefined();

    // A solve still running when the zone went
    factory.Graph.getState().setViewport({ x: 1, y: 1, zoom: 1 });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(await (await getIdb(id)!).get('factories', 'steel')).toBeUndefined();
  });
});
