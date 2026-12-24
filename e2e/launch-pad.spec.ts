import { test, expect } from '@playwright/test';
import { BROKEN_LAUNCH_EXPORT } from '../app/test/fixtures/brokenLaunchExport';
import { importFactories } from './helpers/importExport';

/** Issue #4: upgrading a launch pad changed its rocket under a connected depot, and crashed the app. */
test('a factory broken by switching a launch pad opens, and launch pads can no longer be switched', async ({ page }) => {
  await page.goto('./zones/main/default-factory', { waitUntil: 'domcontentloaded' });
  await importFactories(page, BROKEN_LAUNCH_EXPORT);
  await page.getByRole('link', { name: 'Rocket T1' }).click();

  const switched = page.getByTestId('rf__node-Launch_CrewSupplies_T1_1786899027116');
  await expect(switched).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(17);
  await expect(page.locator('.react-flow__edge')).toHaveCount(18);

  // Other machines keep their tier buttons, so this isn't passing because none are shown
  const tierButtons = /^(Up|Down)grade to the next/;
  await expect(page.getByTestId(/^rf__node-StationPartsBasicAssemblyT1/).getByTitle(tierButtons).first()).toBeAttached();
  await expect(page.getByTestId(/^rf__node-Launch_/).getByTitle(tierButtons)).toHaveCount(0);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(switched).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(18);
});
