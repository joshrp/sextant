import { expect, test } from '@playwright/test';

/**
 * View state (last zone, last factory, sidebar width, last settings tab) lives in
 * sessionStorage so each tab keeps its own — see app/context/viewState.ts. Two tabs
 * sharing it is what would make cross-tab sync of the zone store loop forever.
 */
test.describe('per-tab view state', () => {
  test('last factory and sidebar width are per tab', async ({ context }) => {
    const tabA = await context.newPage();
    await tabA.goto('./', { waitUntil: 'domcontentloaded' });
    await tabA.waitForURL(/\/zones\/[^/]+\/.+/, { timeout: 30000 });
    const firstUrl = tabA.url();

    // Switch to a different factory in tab A
    const sidebar = tabA.locator('aside');
    await expect(sidebar.locator('li')).toHaveCount(4, { timeout: 30000 });
    await sidebar.locator('li').nth(2).click();
    await tabA.waitForURL(u => u.toString() !== firstUrl, { timeout: 30000 });
    const switchedUrl = tabA.url();
    const switchedFactory = switchedUrl.split('/').pop()!;

    // It is remembered in sessionStorage, and going back to the root returns there
    await expect.poll(
      () => tabA.evaluate(() => ({ ...window.sessionStorage })),
      { timeout: 20000 }
    ).toMatchObject({
      'coi-view:lastZone': 'main',
      'coi-view:lastFactory:main': switchedFactory,
    });
    await tabA.goto('./', { waitUntil: 'domcontentloaded' });
    await tabA.waitForURL(switchedUrl, { timeout: 30000 });

    // A second tab does not inherit it — it lands on the default factory
    const tabB = await context.newPage();
    await tabB.goto('./', { waitUntil: 'domcontentloaded' });
    await tabB.waitForURL(/\/zones\/[^/]+\/.+/, { timeout: 30000 });
    expect(tabB.url()).toBe(firstUrl);

    // Sidebar width is likewise per tab
    await tabB.evaluate(() => window.sessionStorage.setItem('coi-view:sidebarWidth', '420'));
    await tabB.reload({ waitUntil: 'domcontentloaded' });
    await expect(tabB.locator('aside')).toBeVisible({ timeout: 30000 });
    const widthB = await tabB.locator('div[style*="min-width: 200px"]').evaluate(el => el.getBoundingClientRect().width);
    expect(Math.round(widthB)).toBe(420);

    await tabA.reload({ waitUntil: 'domcontentloaded' });
    await expect(tabA.locator('aside')).toBeVisible({ timeout: 30000 });
    const widthA = await tabA.locator('div[style*="min-width: 200px"]').evaluate(el => el.getBoundingClientRect().width);
    expect(Math.round(widthA)).toBe(240);
  });
});
