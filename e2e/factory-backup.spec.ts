import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { decodeExport, exportFactory, solve } from './helpers/importExport';

/**
 * A factory saved in the browser before the 0.8.8 data update is backed up when it's first opened,
 * and the player can download the original or restore it as a second factory.
 */

const node = (recipeId: string, x: number) => ({
  id: `${recipeId}_1`, type: 'recipe-node', position: { x, y: 0 }, data: { type: 'recipe', recipeId, ltr: true },
});
const save = JSON.stringify({
  version: 2,
  state: {
    id: 'nuclear', name: 'Nuclear', nodes: [node('SteamLpCondensation', 0), node('UraniumEnrichedAssemblyT1', 600)], edges: [],
    goals: [{ productId: 'Product_Water', qty: 12, type: 'eq', dir: 'output' }], scoringMethod: 'footprint',
  },
});

/** Puts the save in a browser that hasn't run the app yet. */
async function seed(page: Page) {
  // Any file on the site will do: the databases must exist before the app first runs
  await page.goto('./favicon.ico');
  await page.evaluate(async save => {
    const create = (name: string, stores: string[], items: [string, string, string][]) => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => stores.forEach(s => request.result.createObjectStore(s));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction(stores, 'readwrite');
        items.forEach(([store, key, value]) => tx.objectStore(store).put(value, key));
        tx.oncomplete = () => { request.result.close(); resolve(); };
      };
    });
    await create('COI_Planner', ['settings'], [['settings', 'Store', JSON.stringify({
      state: { zones: [{ id: 'main', name: 'Default', order: 0 }], hasCompletedFirstVisit: true }, version: 4,
    })]]);
    // As the first release made it, without the archive
    await create('Zone_main', ['zone-settings', 'factories', 'factory-history'], [
      ['zone-settings', 'current-state', JSON.stringify({ state: { id: 'main', name: 'Default', factories: [{ id: 'nuclear', name: 'Nuclear', order: 0 }] }, version: 2 })],
      ['factories', 'nuclear', save],
    ]);
  }, save);
}

test('an old save is backed up, and can be downloaded and restored', async ({ page }) => {
  await seed(page);

  const cooling = page.getByTestId('rf__node-SteamLpCondensation_1');
  const removedNotice = page.getByText(/no longer in the game and were removed: UraniumEnrichedAssemblyT1/);
  await page.goto('./zones/main/nuclear', { waitUntil: 'domcontentloaded' });
  await expect(cooling).toBeVisible();
  await expect(removedNotice).toBeVisible();
  const updated = await solve(page);
  expect(updated.status).toBe('solved');

  await page.getByTestId('zone-sidebar-expand-toggle').click();
  await page.getByTitle('Restore from Archive').click();
  const backups = page.getByTestId('factory-backup');
  await expect(backups).toHaveCount(1);

  const download = page.waitForEvent('download');
  await backups.getByRole('button', { name: 'Download original of Nuclear' }).click();
  expect(await readFile(await (await download).path(), 'utf8')).toBe(save);

  await backups.getByRole('button', { name: 'Restore Nuclear' }).click();
  await expect(page).toHaveURL(/\/zones\/main\/restored~nuclear-before-update-/);
  await expect(page.getByRole('link', { name: 'Nuclear (before update)' })).toBeVisible();
  // Reloading shows it was saved, not just open
  for (const reload of [false, true]) {
    if (reload) await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(cooling).toBeVisible();
    await expect(removedNotice).toBeVisible();
    expect(await solve(page)).toEqual(updated);
  }

  // The first factory is still there, and there's still just the one backup
  await page.getByTestId('zone-sidebar-expand-toggle').click();
  await page.getByTitle('Restore from Archive').click();
  await expect(backups).toHaveCount(1);
  await page.getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('link', { name: 'Nuclear', exact: true }).click();
  await expect(cooling).toBeVisible();
});

test("an old save that can't be backed up isn't opened, but can still be exported", async ({ page }) => {
  await seed(page);
  // Another factory's backup, from before the disk filled up
  await page.evaluate(original => new Promise<void>(resolve => {
    const request = indexedDB.open('Zone_main');
    request.onsuccess = () => {
      const tx = request.result.transaction('factory-history', 'readwrite');
      tx.objectStore('factory-history').put({ factoryId: 'glass', name: 'Glass', backedUpAt: 1, fromVersion: 0, toVersion: 1, original }, 'glass@v0');
      tx.oncomplete = () => { request.result.close(); resolve(); };
    };
  }), save);
  await page.addInitScript(() => {
    IDBObjectStore.prototype.add = () => { throw new DOMException('', 'QuotaExceededError'); };
  });

  await page.goto('./zones/main/nuclear', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(/a backup couldn't be made first/)).toBeVisible();

  // The archive and its backups are still there
  await page.getByTestId('zone-sidebar-expand-toggle').click();
  await page.getByTitle('Restore from Archive').click();
  await page.getByRole('button', { name: 'Restore Glass' }).click();
  await expect(page.getByRole('alert')).toHaveText('Failed to restore backup: Your disk may be full. Free up some space, then try again.');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download original of Glass' }).click();
  expect(await readFile(await (await download).path(), 'utf8')).toBe(save);
  await page.getByRole('button', { name: 'Close' }).last().click();

  // Through the menu, as the message says
  await page.locator('a[href$="/nuclear/settings"]').click();
  await page.getByTestId('settings-tab-export').click();
  await expect(page.getByRole('button', { name: 'Download File' })).toBeVisible();
  await page.goto('./zones/main/nuclear', { waitUntil: 'domcontentloaded' });
  const [factory] = decodeExport(await exportFactory(page, 'Default', 'Nuclear')).factories;
  expect(JSON.stringify(factory)).toContain('"SteamLpCondensation@CoolingTowerT1"');

  const saved = await page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('Zone_main');
    request.onsuccess = () => {
      const get = request.result.transaction('factories').objectStore('factories').get('nuclear');
      get.onsuccess = () => resolve(get.result);
    };
  }));
  expect(saved).toBe(save);
});
