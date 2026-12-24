import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { decodeExport, exportZones, importFactories, PROD_EXPORT_PATH, solveZones } from './helpers/importExport';

/**
 * 21 real factories exported before the 0.8.8 data update: import them all, solve each one, export
 * them, and import that into a fresh browser, where every factory must solve the same.
 */
test('real factories from before the data update solve the same after export and import', async ({ page, browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const prodExport = (await readFile(PROD_EXPORT_PATH, 'utf8')).trim();
  // Keep the export's Default zone apart from the browser's own
  const zones = { 'Prod Default': 'prod-default', 'All-in-one': 'all-in-one' };

  await page.goto('./zones/main/default-factory', { waitUntil: 'domcontentloaded' });
  await importFactories(page, prodExport, { Default: 'Prod Default' });
  await expect(page).toHaveURL(/\/zones\/(prod-default|all-in-one)/);

  const solved = await solveZones(page, Object.values(zones));
  expect(solved).toHaveLength(21);
  // Everything solves except "My Factory", which is empty
  expect(solved.filter(f => f.result.status === 'empty').map(f => f.name)).toEqual(['My Factory']);
  // Only Workers needs manifolds freed to solve: its water manifold and all of that one's children.
  // The import's solve freed them; re-solving keeps them freed, and still reports Partial.
  expect(solved.filter(f => f.result.freedManifolds?.length).map(f => [f.name, f.result.status, f.result.freedManifolds]))
    .toEqual([['Workers', 'partial', ['Product_Water all']]]);
  expect(solved.filter(f => f.result.status === 'partial').map(f => f.name)).toEqual(['Workers']);

  const exported = await exportZones(page, Object.keys(zones));
  const decoded = decodeExport(exported);
  expect(decoded.factories).toHaveLength(21);
  expect(decoded.factories.every(f => f[0] === 6)).toBe(true);
  expect(decoded.zones?.['Prod Default']?.modifiers?.recyclingEfficiency).toBe(0.2);

  // Import into a fresh browser, with nothing saved
  const fresh = await browser.newContext();
  const page2 = await fresh.newPage();
  await page2.goto('./zones/main/default-factory', { waitUntil: 'domcontentloaded' });
  await importFactories(page2, exported);
  await expect(page2).toHaveURL(/\/zones\/(prod-default|all-in-one)/);
  expect(await solveZones(page2, Object.values(zones))).toEqual(solved);

  // Locking Workers' water manifold again leaves it unsolvable, as prod shows it
  const workers = solved.find(f => f.name === 'Workers')!;
  await page2.getByRole('complementary').locator(`a[href^="/zones/${workers.zone}/"]`, { hasText: 'Workers' }).click();
  const freed = page2.locator('[data-testid="manifold"]:not([data-unlocked="none"])');
  await freed.and(page2.locator('[data-product="Product_Water"]')).locator('.lockAll').getByTitle('Disallow import/export').click();
  await expect(page2.getByTestId('factory-controls-solution-method-menu-button')).toContainText('Unsolvable');
  await expect(freed).toHaveCount(0);
  await fresh.close();
});
