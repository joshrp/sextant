import { expect, type Page } from '@playwright/test';

/**
 * Opens the empty "My Factory" in a fresh browser. The first visit adds it a moment after the Welcome
 * factory, and until then its address leads to Welcome. Goes there by its link, as loading the page
 * again would interrupt that setup.
 */
export async function openMyFactory(page: Page) {
  await page.goto('./zones/main/my-factory', { waitUntil: 'domcontentloaded' });
  await page.getByRole('link', { name: 'My Factory' }).click();
  await expect(page).toHaveURL(/\/zones\/main\/my-factory$/);
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
}
