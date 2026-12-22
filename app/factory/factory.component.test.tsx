import { afterEach, beforeAll, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { FactoryContext } from '~/context/FactoryContext';
import { NEWER_SAVE_MESSAGE } from '~/context/factoryLoad';
import { getIdb } from '~/context/idb';
import { PlannerProvider } from '~/context/PlannerProvider';
import { createTestFactoryStore, getZoneWrapper } from '~/test/helpers/renderHelpers';
import { Factory } from './factory';
import { currentRecipeDataVersion } from '~/factory/recipeMigration';

beforeAll(() => {
  // React Flow needs this, and jsdom doesn't have it
  globalThis.ResizeObserver ??= class { observe() { } unobserve() { } disconnect() { } };
});
afterEach(cleanup);

async function renderFactory(id: string, state = {}) {
  await (await getIdb(id)!).put('factories', JSON.stringify({ state: { id, name: id, nodes: [], edges: [], goals: [], ...state }, version: 2 }), id);
  const { Graph, Historical } = createTestFactoryStore(id, id);
  render(
    <MemoryRouter>
      <PlannerProvider>
        {getZoneWrapper(<FactoryContext.Provider value={{ store: Graph, historical: Historical, id, name: id }}><Factory /></FactoryContext.Provider>)}
      </PlannerProvider>
    </MemoryRouter>
  );
  return Graph;
}

it('blocks adding to a factory that could not be loaded', async () => {
  const graph = await renderFactory('blocked', { recipeDataVersion: currentRecipeDataVersion() + 1 });
  expect(await screen.findByText(NEWER_SAVE_MESSAGE)).toBeInTheDocument();
  expect(screen.getByTestId('sidebar-goals-list').closest('[inert]')).not.toBeNull();

  screen.getByTestId('factory-controls-add-note-button').click();
  expect(graph.getState().nodes).toEqual([]);
});

it('shows a factory that could not be loaded as blocked, even if a solve was asked for', async () => {
  const graph = await renderFactory('blocked-status', { recipeDataVersion: currentRecipeDataVersion() + 1 });
  await screen.findByText(NEWER_SAVE_MESSAGE);
  const status = screen.getByTestId('factory-controls-solution-method-menu-button');
  expect(status).toHaveTextContent('Blocked');
  expect(status).toBeDisabled();

  await act(async () => graph.setState({ solutionStatus: 'Running' }));
  expect(status).toHaveTextContent('Blocked');
});

it('does not stay on "Solving..." when there is nothing to solve', async () => {
  const graph = await renderFactory('nothing-to-solve');
  await waitFor(() => expect(graph.persist.hasHydrated()).toBe(true));
  await act(async () => graph.getState().setScoreMethod('inputs'));
  await waitFor(() => expect(screen.getByTestId('factory-controls-solution-method-menu-button')).toHaveTextContent('No Solution'));
});

it('leaves a loaded factory usable', async () => {
  const graph = await renderFactory('usable');
  await waitFor(() => expect(graph.persist.hasHydrated()).toBe(true));
  expect(screen.getByTestId('sidebar-goals-list').closest('[inert]')).toBeNull();

  screen.getByTestId('factory-controls-add-note-button').click();
  expect(graph.getState().nodes).toHaveLength(1);
});
