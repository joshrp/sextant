import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import usePlanner from './PlannerContext';
import { PlannerProvider } from './PlannerProvider';
import { getIdb, zoneObjectStore } from './idb';
import { setCachedZoneStore } from './zoneCache';
import { createZoneStore } from './ZoneStore';
import { DEFAULT_ZONE_MODIFIERS } from './zoneModifiers';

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
    const newer = makeSave('Newer', { recipeDataVersion: 1 });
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

  it('saves every factory in a bulk import', async () => {
    render(<PlannerProvider><CapturePlanner /></PlannerProvider>);
    const names = ['Import one', 'Import two'];
    await act(() => planner.bulkImport(names.map(name => ({
      data: { name, icon: '', zoneName: '', nodes, edges: [], goals: [] }, targetZoneId: zoneId,
    }))));

    const db = await getIdb(zoneId)!;
    await waitFor(async () => {
      const saves = (await db.getAll('factories')).filter(s => names.some(n => s.includes(`"name":"${n}"`)));
      expect(saves).toHaveLength(2);
      for (const save of saves) expect(JSON.parse(save).state.nodes).toHaveLength(1);
    });
  });
});
