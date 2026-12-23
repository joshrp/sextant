import { expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { MinifiedStateV6 } from '../../app/factory/importexport/importexport';

/**
 * A V2 export from before the 0.8.8 data update, with the old recipe IDs (e.g. UraniumCrushingT2).
 * Two factories, both called "Nuclear Stage 2": one in the "Actual" zone, which the import opens, and
 * one in "Tests".
 */
export const OLD_EXPORT = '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';

/** A pre-0.8.8 (V5) export of 21 real factories in two zones, "Default" and "All-in-one", with zone modifiers. */
export const PROD_EXPORT_PATH = 'app/test/fixtures/prod-export-v5.txt';

/**
 * Opens the factory menu's import dialog, pastes the export and imports every factory in it.
 * For a multi-zone export, `renameZones` sends a zone to a differently named zone, e.g. to keep it
 * apart from the browser's own Default zone, and every zone's modifiers are imported.
 */
export async function importFactories(page: Page, exportString: string, renameZones: Record<string, string> = {}) {
  await page.getByTestId('zone-sidebar-expand-toggle').click();
  const importLink = page.getByTestId('import-factory-link');
  await importLink.waitFor();
  await importLink.click();

  await page.getByTestId('settings-tab-import').click();
  await page.getByTestId('import-textarea').fill(exportString);
  // The export is read in the background; the import options show once it's done
  await expect(page.getByTestId('import-factories-button')).toBeVisible();

  const zoneNames = page.getByPlaceholder('Zone name');
  for (const input of await zoneNames.all()) {
    const rename = renameZones[await input.inputValue()];
    if (rename) {
      await input.fill(rename);
      await input.blur();
      await expect(input).toHaveValue(rename);
    }
  }
  for (const checkbox of await page.getByRole('checkbox', { name: 'Import zone modifiers' }).all()) {
    await checkbox.check();
  }

  await page.getByTestId('import-factories-button').click();
}

/** The factory links in a zone's sidebar, in order. */
export async function zoneFactories(page: Page, zoneId: string) {
  await page.goto(`./zones/${zoneId}`, { waitUntil: 'domcontentloaded' });
  const links = page.getByRole('complementary').locator(`a[href^="/zones/${zoneId}/"]`);
  await expect(links.first()).toBeVisible();
  return Promise.all((await links.all()).map(async link => ({
    name: (await link.innerText()).trim(),
    href: (await link.getAttribute('href'))!,
  })));
}

/**
 * Solves the open factory and returns its solver status, score, byproducts and the manifolds the
 * solver freed (as `product unlocked`), to compare between browsers. An empty factory can't be solved.
 */
export async function solve(page: Page) {
  const update = page.getByTestId('factory-controls-graph-update-button');
  const status = page.getByTestId('factory-controls-solution-method-menu-button');
  if (await update.isDisabled()) return { status: 'empty' };

  await update.click();
  const result = status.locator('[data-solved], [data-partial]');
  await expect(result).toBeVisible();
  return {
    status: await result.getAttribute('data-solved') !== null ? 'solved' : 'partial',
    score: await status.innerText(),
    byproducts: await page.getByTestId('sidebar-byproducts-list').innerText(),
    freedManifolds: await page.getByTestId('manifold').evaluateAll(rows => rows
      .filter(r => r.getAttribute('data-unlocked') !== 'none')
      .map(r => `${r.getAttribute('data-product')} ${r.getAttribute('data-unlocked')}`)),
  };
}

/** Opens and solves every factory in the given zones. */
export async function solveZones(page: Page, zoneIds: string[]) {
  const results: { zone: string; name: string; result: Awaited<ReturnType<typeof solve>> }[] = [];
  for (const zone of zoneIds) {
    for (const { name, href } of await zoneFactories(page, zone)) {
      await page.goto('.' + href, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('factory-controls-graph-update-button')).toBeVisible();
      results.push({ zone, name, result: await solve(page) });
    }
  }
  return results;
}

/** Opens the settings dialog's Export tab for the open factory. */
async function openExport(page: Page) {
  await page.goto(page.url().replace(/\/$/, '') + '/settings/export');
  return page.locator('div.flex.flex-col.h-full.gap-4', { has: page.getByRole('button', { name: 'Download File' }) });
}

/** One zone's block in the Export tab. */
const exportZone = (page: Page, exportPane: Locator, zoneName: string) =>
  exportPane.locator('div.rounded.border:not(.overflow-y-auto)', { has: page.getByText(zoneName, { exact: true }) });

/** Clicks Download File and returns the export. */
async function download(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download File' }).click();
  return (await readFile(await (await download).path())).toString('utf8');
}

/**
 * Exports one factory from the settings dialog's Export tab, using Download File, and returns the export.
 * Expects to be on the factory's page.
 */
export async function exportFactory(page: Page, zoneName: string, factoryName: string): Promise<string> {
  const exportPane = await openExport(page);
  await exportZone(page, exportPane, zoneName).getByText(factoryName, { exact: true }).click();
  await expect(exportPane.getByText(/^1 of \d+ factories selected$/)).toBeVisible();
  return download(page);
}

/** Exports whole zones from the Export tab, using Download File, and returns the export. Expects a factory open. */
export async function exportZones(page: Page, zoneNames: string[]): Promise<string> {
  const exportPane = await openExport(page);
  for (const zoneName of zoneNames) {
    await exportZone(page, exportPane, zoneName).locator('span.font-medium', { hasText: zoneName }).click();
  }
  return download(page);
}

/** What the app's compressBulk wrote: base64 of gzipped JSON. */
export function decodeExport(exportString: string): { factories: unknown[][]; zones?: Record<string, { modifiers?: Record<string, number> }> } {
  return JSON.parse(gunzipSync(Buffer.from(exportString, 'base64')).toString('utf8'));
}

/**
 * The reverse of decodeExport, for writing out factories to import. The app's own minify can't be used
 * here: it loads the recipe migrations with Vite's import.meta.glob, which Playwright doesn't have.
 */
export function encodeExport(factories: MinifiedStateV6[]): string {
  return gzipSync(JSON.stringify({ factories })).toString('base64');
}
