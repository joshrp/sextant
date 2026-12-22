import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import FactoryArchiveHandler from './FactoryArchiveHandler';
import { NEWER_SAVE_MESSAGE, UNREADABLE_SAVE_MESSAGE, waitForFactoryLoad } from '~/context/factoryLoad';
import { factoryArchiveStore, getIdb } from '~/context/idb';
import Store, { type FactoryStore } from '~/context/store';
import { useProductionZoneStore } from '~/context/ZoneContext';
import { DEFAULT_ZONE_MODIFIERS } from '~/context/zoneModifiers';
import { currentRecipeDataVersion } from '~/factory/recipeMigration';
import { getFactoryWrapper, getZoneWrapper } from '~/test/helpers/renderHelpers';

const factoryId = 'steel';
const makeSave = (state = {}) => JSON.stringify({
  state: {
    id: factoryId, name: 'Steel', edges: [], goals: [],
    nodes: [{ id: 'a', type: 'annotation-node', position: { x: 0, y: 0 }, data: { text: 'Note' } }],
    ...state,
  },
  version: 2,
});

const putSave = async (zoneId: string, save: string) => (await getIdb(zoneId)!).put('factories', save, factoryId);
const readSave = async (zoneId: string) => (await getIdb(zoneId)!).get('factories', factoryId);
const readArchive = async (zoneId: string) => (await (await getIdb(zoneId)!).getAll(factoryArchiveStore))[0];

/** Lists the zone's factories, so a test can wait for the zone to load. */
function FactoryNames() {
  return <ul>{useProductionZoneStore(state => state.factories).map(f => <li key={f.id}>{f.name}</li>)}</ul>;
}

async function setup(zoneId: string, save: string) {
  const db = await getIdb(zoneId)!;
  await db.put('zone-settings', JSON.stringify({
    state: { id: zoneId, name: zoneId, factories: [{ id: factoryId, name: 'Steel', order: 0 }], modifiers: DEFAULT_ZONE_MODIFIERS }, version: 4,
  }), 'current-state');
  await putSave(zoneId, save);
}

const openStore = (zoneId: string) => Store(getIdb(zoneId)!, { id: factoryId, name: 'Steel' }, () => DEFAULT_ZONE_MODIFIERS);

async function renderHandler(zoneId: string, store: FactoryStore) {
  render(<MemoryRouter>{getZoneWrapper(
    <>
      <FactoryNames />
      {getFactoryWrapper(<FactoryArchiveHandler factoryId={factoryId} onComplete={() => { }} />, { store, factoryId })}
    </>,
    { zoneId, zoneName: zoneId },
  )}</MemoryRouter>);
  await screen.findByText('Steel');
}

describe('FactoryArchiveHandler', () => {
  afterEach(cleanup);

  it('archives a loaded factory', async () => {
    const zoneId = 'archive-ok';
    await setup(zoneId, makeSave());
    const store = openStore(zoneId);
    await waitForFactoryLoad(store.Graph);
    await renderHandler(zoneId, store);

    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    await waitFor(async () => expect(await readSave(zoneId)).toBeUndefined());
    expect(JSON.parse(await readArchive(zoneId)).nodeCount).toBe(1);
  });

  it.each([
    ['newer', makeSave({ recipeDataVersion: currentRecipeDataVersion() + 1 }), NEWER_SAVE_MESSAGE],
    ['corrupt', '{"state":', UNREADABLE_SAVE_MESSAGE],
  ])('refuses a factory that failed to load: %s', async (name, save, message) => {
    const zoneId = 'archive-' + name;
    await setup(zoneId, save);
    const store = openStore(zoneId);
    await waitFor(() => expect(store.Graph.getState().loadError).toBe(message));
    await renderHandler(zoneId, store);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(await readSave(zoneId)).toBe(save);
    expect(await readArchive(zoneId)).toBeUndefined();
  });

  it('refuses a factory that is still loading, even once it has loaded', async () => {
    const zoneId = 'archive-loading';
    const save = makeSave();
    await setup(zoneId, save);
    const store = openStore(zoneId);
    vi.spyOn(store.Graph.persist, 'hasHydrated').mockReturnValueOnce(false);
    await renderHandler(zoneId, store);

    expect(screen.getByText(/still loading/)).toBeInTheDocument();
    await act(() => waitForFactoryLoad(store.Graph));
    // The dialog would archive the empty factory it captured, so it must not appear now
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(await readSave(zoneId)).toBe(save);
  });

  it('checks again when the player confirms', async () => {
    const zoneId = 'archive-confirm';
    await setup(zoneId, makeSave());
    const store = openStore(zoneId);
    await waitForFactoryLoad(store.Graph);
    await renderHandler(zoneId, store);
    const button = await screen.findByRole('button', { name: 'Archive' });

    const newer = makeSave({ recipeDataVersion: currentRecipeDataVersion() + 1 });
    await putSave(zoneId, newer);
    await act(async () => { await store.Graph.persist.rehydrate(); });
    await userEvent.click(button);

    expect(await screen.findByText(NEWER_SAVE_MESSAGE)).toBeInTheDocument();
    expect(await readSave(zoneId)).toBe(newer);
    expect(await readArchive(zoneId)).toBeUndefined();
  });

  it('refuses when another tab has since saved the factory with a newer version', async () => {
    const zoneId = 'archive-other-tab';
    await setup(zoneId, makeSave());
    const store = openStore(zoneId);
    await waitForFactoryLoad(store.Graph);
    await renderHandler(zoneId, store);
    const newer = makeSave({ recipeDataVersion: currentRecipeDataVersion() + 1 });
    await putSave(zoneId, newer);

    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(await screen.findByText(/newer version/)).toBeInTheDocument();
    expect(await readSave(zoneId)).toBe(newer);
    expect(await readArchive(zoneId)).toBeUndefined();
  });
});
