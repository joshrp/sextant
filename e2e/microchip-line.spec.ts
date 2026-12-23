import { test, expect, type Locator, type Page } from '@playwright/test';
import type { MinifiedStateV6 } from '../app/factory/importexport/importexport';
import { encodeExport, importFactories } from './helpers/importExport';

/**
 * A microchip line stands for all 12 stages of making microchips, one machine each. For each machine
 * tier, a factory with the stages laid out and joined up must show the player the same figures as a
 * factory with just the line.
 */

/** The stages in order, by the game's name for them, and the unfinished microchips each one passes on. */
const STAGES = [
  ['Stage1A', 'Product_MicrochipsStage1A'],
  ['Stage2A', 'Product_MicrochipsStage1B'],
  ['Stage3A', 'Product_MicrochipsStage1C'],
  ['Stage1B', 'Product_MicrochipsStage2A'],
  ['Stage2B', 'Product_MicrochipsStage2B'],
  ['Stage3B', 'Product_MicrochipsStage2C'],
  ['Stage1C', 'Product_MicrochipsStage3A'],
  ['Stage2C', 'Product_MicrochipsStage3B'],
  ['Stage3C', 'Product_MicrochipsStage3C'],
  ['Stage1D', 'Product_MicrochipsStage4A'],
  ['Stage2D', 'Product_MicrochipsStage4B'],
  ['FinalStage', 'Product_Microchips'],
];

type Goals = MinifiedStateV6[6];

/** A factory of recipes in a row, each joined to the next by the product it passes on, as the app exports it. */
function factory(name: string, chain: { recipe: string; passesOn: string }[], goals: Goals): MinifiedStateV6 {
  // Named after the recipe like the app's own, which are never shared by different recipes
  const ids = chain.map(({ recipe }, i) => `${recipe}_${i}`);
  return [
    6, name, 'Default', '',
    chain.map(({ recipe }, i) => ['n', ids[i], i * 500, 0, recipe, true, 'r']),
    chain.slice(1).map((_, i) => ['b', chain[i].passesOn, ids[i], ids[i + 1]]),
    goals,
    1, // recipe data version
  ];
}

const stagesFactory = (machine: string, goals: Goals) => factory('Stages laid out', STAGES.map(([stage, passesOn]) => (
  { recipe: `${machine}_MicrochipProd${stage}@${machine}`, passesOn }
)), goals);
const lineFactory = (recipe: string, goals: Goals) =>
  factory('Just the line', [{ recipe, passesOn: 'Product_Microchips' }], goals);

const controls = (page: Page) => page.locator('.factoryControls');
const scoreButton = (page: Page) => page.getByTestId('factory-controls-solution-method-menu-button');

/** Waits for a solution, and gives back the score shown. */
async function solvedScore(page: Page) {
  await expect(scoreButton(page).locator('[data-solved]')).toBeVisible();
  await expect(scoreButton(page)).toContainText(/Score: \S*[1-9]/);
  return scoreButton(page).innerText();
}

/** Opens one of the imported factories, by its link in the zone's sidebar. */
async function openFactory(page: Page, name: string, nodes: number) {
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(nodes);
  await expect(page.locator('.react-flow__edge')).toHaveCount(nodes - 1);
  await solvedScore(page);
}

/** Picks a scoring method from the menu and waits for the factory to be solved with it. */
async function scoreBy(page: Page, method: string) {
  await scoreButton(page).click();
  // Picking a method marks the factory as solving straight away, so a solution seen after this is the new one
  await page.getByRole('menuitem').filter({ hasText: method }).click();
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  return solvedScore(page);
}

/** The products and amounts in one of the sidebar's lists. The rows show icons rather than names. */
async function products(list: Locator) {
  const rows = await list.locator('.input-goal, .output-goal').evaluateAll(els => els.map(el =>
    [el.querySelector('img')!.src.split('/').pop()!, (el as HTMLElement).innerText.trim()]));
  return Object.fromEntries(rows) as Record<string, string>;
}

const INFRASTRUCTURE = [
  'Electricity (kW)', 'Workers', 'Maintenance 1', 'Maintenance 2', 'Maintenance 3', 'Computing (TFlops)', 'Machine Footprint (tiles)',
];

/** The lines of text in a popover from the top bar, which it closes again. */
async function popover(page: Page, title: string, expand?: string) {
  const button = controls(page).getByTitle(title, { exact: true });
  await button.click();
  const panelId = await button.getAttribute('aria-controls');
  const panel = page.locator(`[id="${panelId}"]`);
  await expect(panel).toBeVisible();
  if (expand) {
    const section = panel.getByRole('button', { name: expand });
    await section.click();
    await expect(section).toHaveAttribute('aria-expanded', 'true');
  }
  const lines = (await panel.innerText()).split('\n').map(l => l.trim()).filter(Boolean);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  return lines;
}

/** Everything the open, solved factory shows about its solution. */
async function figures(page: Page) {
  const infrastructure: Record<string, string> = {};
  for (const title of INFRASTRUCTURE) {
    infrastructure[title] = (await controls(page).getByTitle(title, { exact: true }).innerText()).trim();
  }
  const goals = await page.getByTestId('sidebar-goals-list').locator('.output-goal').allInnerTexts();
  return {
    // Each goal's bottom row, e.g. "Produces 20"
    goals: goals.map(text => text.trim().split(/\s*\n\s*/).slice(-2).join(' ')),
    byproducts: await products(page.getByTestId('sidebar-byproducts-list')),
    inputs: await products(page.getByTestId('sidebar-inputs-list')),
    infrastructure,
    electricityMachines: await popover(page, 'Electricity (kW)'),
    footprintMachines: await popover(page, 'Machine Footprint (tiles)'),
    buildCosts: await popover(page, 'Construction Costs', 'Per Machine Breakdown'),
  };
}

const SCORING_METHODS = [
  'Lowest use of Inputs', 'Lowest use of Infrastructure', 'Lowest Machine Footprint', 'Highest amount of Outputs',
];

/** The open factory's score and figures under each scoring method. */
async function figuresByMethod(page: Page) {
  const results: Record<string, { score: string } & Awaited<ReturnType<typeof figures>>> = {};
  for (const method of SCORING_METHODS) {
    results[method] = { score: await scoreBy(page, method), ...await figures(page) };
  }
  // Each method scores this factory differently, so the same score twice would mean one wasn't applied
  expect(new Set(Object.values(results).map(r => r.score)).size).toBe(SCORING_METHODS.length);
  return results;
}

for (const { machine, machineName, line, microchips, shown } of [
  {
    // 20 microchips at 12 a run: 1.67 runs, so 2 of each stage's machine
    machine: 'MicrochipMachine', machineName: 'Microchip machine',
    line: 'Microchips@MicrochipLine', microchips: 20,
    shown: {
      workers: '96', maintenance: { 'Maintenance 1': '0', 'Maintenance 2': '120', 'Maintenance 3': '0' },
      inputs: { 'siliconwafer.png': '10', 'acid.png': '13.3', 'water.png': '13.3', 'copper.png': '13.3', 'plastic.png': '13.3', 'gold.png': '13.3' },
    },
  },
  {
    // 50 microchips at 36 a run: 1.39 runs, so 2 of each stage's machine
    machine: 'MicrochipMachineT2', machineName: 'Microchip machine II',
    line: 'Microchips@MicrochipLineT2', microchips: 50,
    shown: {
      workers: '144', maintenance: { 'Maintenance 1': '0', 'Maintenance 2': '0', 'Maintenance 3': '133.3' },
      inputs: { 'siliconwafer.png': '25', 'acid.png': '33.3', 'water.png': '33.3', 'copper.png': '33.3', 'plastic.png': '33.3', 'gold.png': '25' },
    },
  },
]) {
  test(`a line of ${machineName}s shows the same figures as its 12 stages laid out`, async ({ page }) => {
    const goals: Goals = [
      ['Product_Microchips', microchips, 'eq'],
      // Use at least 5 wafers. Always met: it's here because scoring by outputs needs a goal for an input
      ['Product_SiliconWafer', -5, 'lt'],
    ];
    await page.goto('./zones/main/default-factory', { waitUntil: 'domcontentloaded' });
    await importFactories(page, encodeExport([stagesFactory(machine, goals), lineFactory(line, goals)]));

    await openFactory(page, 'Stages laid out', 12);
    const stages = await figuresByMethod(page);
    await openFactory(page, 'Just the line', 1);
    const single = await figuresByMethod(page);

    expect(single).toEqual(stages);

    // Known values, so the two can't agree by both being empty or wrong
    for (const result of Object.values(single)) {
      expect(result.goals).toEqual([`Produces ${microchips}`, `Consumes ${shown.inputs['siliconwafer.png']}`]);
      expect(result.byproducts).toEqual({});
      expect(result.inputs).toEqual(shown.inputs);
      expect(result.infrastructure).toMatchObject({
        'Electricity (kW)': expect.stringMatching(/[1-9]/),
        Workers: shown.workers,
        ...shown.maintenance,
        'Computing (TFlops)': expect.stringMatching(/[1-9]/),
        'Machine Footprint (tiles)': '672 tiles',
      });
      // Listed as the real machines the player builds, not as lines
      expect(result.electricityMachines).toEqual(expect.arrayContaining([machineName, '24 buildings']));
      expect(result.footprintMachines).toEqual(expect.arrayContaining([machineName, '24 buildings (7x4)', '-672']));
      expect(result.buildCosts).toEqual(expect.arrayContaining(['Construction Parts IV', `${machineName}x24`]));
    }
  });
}
