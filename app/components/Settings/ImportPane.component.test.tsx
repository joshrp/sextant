import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { createStore } from 'zustand';
import ImportPane from './ImportPane';
import { PlannerContext } from '~/context/PlannerContext';
import type { PlannerStore } from '~/context/PlannerProvider';
import { compressBulk, minifyBulk } from '~/factory/importexport/importexport';

afterEach(cleanup);

it('counts the names of factories that could not be read as taken', async () => {
  const zones = [{ id: 'zone-1', name: 'Zone 1', order: 0 }];
  const exported = await compressBulk(minifyBulk([{ state: { name: 'Steel', nodes: [], edges: [], goals: [] }, zoneName: 'Zone 1' }]));

  render(
    <MemoryRouter>
      <PlannerContext.Provider value={{
        store: createStore(() => ({ zones })) as unknown as PlannerStore,
        bulkImport: async () => { },
        getExportableData: async () => [{ id: 'zone-1', name: 'Zone 1', factories: [], skipped: [{ id: 'steel', name: 'Steel', reason: 'newer' }] }],
        importWelcomeFactory: async () => { },
      }}>
        <ImportPane />
      </PlannerContext.Provider>
    </MemoryRouter>
  );
  fireEvent.change(screen.getByTestId('import-textarea'), { target: { value: exported } });

  expect(await screen.findByText(/Name exists in zone/)).toBeInTheDocument();
});
