import { test, expect } from '@playwright/test';

/**
 * The zone's recycling recipe mix: set how mechanical parts are made, see it summarised, keep it
 * after a reload, and reach the help page from it.
 */
test('sets how a product is made, for recycling', async ({ page }) => {
  // Let a fresh browser settle on its first factory, then open the zone's modifiers there
  await page.goto('./zones/main/default-factory', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('factory-controls-graph-update-button')).toBeVisible();
  await page.goto(page.url().replace(/\/$/, '') + '/settings/modifiers');

  const parts = page.getByTestId('recycling-mix-Product_MechanicalParts');
  const summary = parts.getByTestId('recycling-mix-summary');
  await expect(summary).toHaveText('100% from Steel (default)');

  await parts.locator('summary').click();
  await parts.getByRole('spinbutton', { name: /Mechanical Parts made by Assembly I\b/ }).fill('50');
  await expect(summary).toHaveText('67% from Steel · 33% from Iron');
  // 2/3 at 1 iron and 1/3 at 1.25
  await expect(parts).toContainText('With this mix, one recycles into1.083Iron scrap');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('recycling-mix')).toBeVisible();
  await expect(page.getByTestId('recycling-mix-Product_MechanicalParts').getByTestId('recycling-mix-summary'))
    .toHaveText('67% from Steel · 33% from Iron');

  await page.getByTestId('recycling-mix').getByTitle('How recycling works').click();
  await expect(page).toHaveURL(/\/help\?topic=recycling/);
  await expect(page.getByRole('heading', { name: 'Products made more than one way' })).toBeVisible();
});
