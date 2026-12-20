import { test, expect, type Page } from '@playwright/test';
import { waitForGoalCount } from './helpers/goals';
import { decodeExport, exportFactory, importFactories, OLD_EXPORT } from './helpers/importExport';

/**
 * The whole life of a factory from an old calculator: import an export made before the 0.8.8 data
 * update, solve it, change it, reload, export it, and import that export into a fresh browser.
 */

const reactorNode = 'rf__node-NuclearReactorT22_1768051043853';
const reprocessingNode = 'rf__node-SpentFuelReprocessing_1768051192440';

const goals = (page: Page) => page.getByTestId('sidebar-goals-list').locator('.output-goal');
const electricityGoal = (page: Page) => goals(page).filter({ hasText: 'Electricity' }).getByRole('textbox');

/** Solves the factory and returns its score and byproducts, to compare between browsers. */
async function solve(page: Page) {
  const status = page.getByTestId('factory-controls-solution-method-menu-button');
  await page.getByTestId('factory-controls-graph-update-button').click();
  await expect(status.locator('[data-solved]')).toBeVisible();
  const byproducts = page.getByTestId('sidebar-byproducts-list');
  await expect(byproducts).not.toBeEmpty();
  return { score: await status.innerText(), byproducts: await byproducts.innerText() };
}

test('an old export survives import, a change, a reload, export and import again', async ({ page, browser }) => {
  await page.goto('./zones/main/default-factory', { waitUntil: 'domcontentloaded' });

  // Import and run
  await importFactories(page, OLD_EXPORT);
  await expect(page.getByTestId(reactorNode)).toBeVisible();
  await expect(page.getByTestId(reprocessingNode)).toBeVisible();
  const original = await solve(page);
  const goalCount = await goals(page).count();

  // Change it: half the electricity, which still solves
  await expect(electricityGoal(page)).toHaveValue('120000');
  await electricityGoal(page).fill('60000');
  await electricityGoal(page).press('Enter');
  const solved = await solve(page);
  expect(solved).not.toEqual(original);

  // Reload: the factory and the change come back from IndexedDB
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId(reactorNode)).toBeVisible();
  await waitForGoalCount(page, goalCount);
  await expect(electricityGoal(page)).toHaveValue('60000');
  expect(await solve(page)).toEqual(solved);

  // Export it: it's written in the current format with the migrated recipe IDs
  const exported = await exportFactory(page, 'Actual', 'Nuclear Stage 2');
  const [factory] = decodeExport(exported).factories;
  expect(factory[0]).toBe(6);
  expect(JSON.stringify(factory)).not.toContain('"UraniumCrushingT2"');
  expect(JSON.stringify(factory)).toContain('60000');

  // Import it into a fresh browser, with nothing saved
  const fresh = await browser.newContext();
  const page2 = await fresh.newPage();
  await page2.goto('./zones/main/default-factory', { waitUntil: 'domcontentloaded' });
  await importFactories(page2, exported);
  // A one-zone export goes into the open zone, which stays on its first factory
  await page2.getByRole('link', { name: 'Nuclear Stage 2' }).click();
  await expect(page2.getByTestId(reactorNode)).toBeVisible();
  await expect(page2.getByTestId(reprocessingNode)).toBeVisible();
  await waitForGoalCount(page2, goalCount);
  await expect(electricityGoal(page2)).toHaveValue('60000');
  expect(await solve(page2)).toEqual(solved);
  await fresh.close();
});
