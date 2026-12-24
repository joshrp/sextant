import Big from 'big.js';
import { ProductId } from './loadJsonData';

export const recyclablesProductId = ProductId('Product_Recyclables');

export type RecyclablesMaterial = 'copper' | 'gold' | 'aluminium' | 'glass' | 'iron';

/** Maps each RecyclablesMaterial to the actual scrap product name in game data */
export const recyclablesMaterialToProductName: Record<RecyclablesMaterial, string> = {
  iron: 'Iron scrap',
  copper: 'Copper scrap',
  gold: 'Gold scrap',
  aluminium: 'Aluminum scrap',
  glass: 'Broken glass',
};

/**
 * The base material in one unit of a product, at 100% recycling efficiency. Worked out from the
 * recipes by `formatData` (see `data/recyclableContent.ts`) and stored on the product.
 */
export type RecyclableContent = Partial<Record<RecyclablesMaterial, number>>;

export type RecyclablesMaterialSplit = Partial<Record<RecyclablesMaterial, Big>>;

/** Sorting one recyclable returns two scrap (measured in 0.8.8: 192 recyclables sorted into 384 scrap). */
export const SCRAP_PER_RECYCLABLE = 2;

/** A product, as far as recycling needs one. */
export type ContentSource = { id?: string, recyclableContent?: RecyclableContent };

/** Scrap from using up `rate` of a product, at the given recycling efficiency. */
export const materialSplitForProduct = (
  content: RecyclableContent | undefined,
  rate: Big,
  efficiency: number,
): RecyclablesMaterialSplit => {
  if (!content) return {};
  return Object.fromEntries(
    Object.entries(content).map(([mat, qty]) => [mat, Big(qty!).mul(rate).mul(efficiency)]),
  ) as RecyclablesMaterialSplit;
};

/**
 * Scrap from using up all of `inputs`, at the given recycling efficiency. `contentOf` says what each
 * product holds, by default its stored content (see `contentFor` for a zone's mix).
 */
export const scrapFromInputs = (
  inputs: Iterable<{ product: ContentSource, rate: Big }>,
  efficiency: number,
  contentOf: (product: ContentSource) => RecyclableContent | undefined = product => product.recyclableContent,
): RecyclablesMaterialSplit => {
  const total: RecyclablesMaterialSplit = {};
  for (const { product, rate } of inputs) {
    for (const [mat, qty] of Object.entries(materialSplitForProduct(contentOf(product), rate, efficiency)) as [RecyclablesMaterial, Big][]) {
      total[mat] = (total[mat] ?? Big(0)).plus(qty);
    }
  }
  return total;
};

/** How many recyclables hold this much scrap. */
export const recyclablesForScrap = (split: RecyclablesMaterialSplit): Big =>
  Object.values(split).reduce<Big>((total, v) => total.plus(v ?? 0), Big(0)).div(SCRAP_PER_RECYCLABLE);

/** Which material a scrap product is, if it is one. */
export const scrapMaterial = (productName: string): RecyclablesMaterial | undefined =>
  (Object.entries(recyclablesMaterialToProductName) as [RecyclablesMaterial, string][])
    .find(([, name]) => name === productName)?.[0];
