import untyped from "../../gameData";
import type { ProductId, ProductSerialized, RecipeSerialized } from "./loadJsonData";
import { recyclingSources, traceOptionsFor, traceRecyclableContent, type RecyclingMix, type RecyclingOption } from "./recyclableContent";
import type { ContentSource, RecyclableContent } from "./recyclables";

const gameData = untyped as unknown as { products: Record<string, ProductSerialized>, recipes: Record<string, RecipeSerialized> };

/** Finds what a product holds, for a zone's mix of the ways products are made. */
export type ContentOf = (product: ContentSource) => RecyclableContent | undefined;

const stored: ContentOf = product => product.recyclableContent;

/** The mix with only the shares that do something, or undefined if none do. */
const effectiveMix = (mix: RecyclingMix | undefined): RecyclingMix | undefined => {
  const entries = Object.entries(mix ?? {}).filter(([, shares]) => Object.values(shares ?? {}).some(v => v > 0));
  return entries.length ? Object.fromEntries(entries) : undefined;
};

const cache = new Map<string, ContentOf>();

/**
 * What each product holds, for a zone's recycling mix. Without one it's the content `formatData`
 * stored, which uses the option with the least content wherever there's a choice.
 */
export function contentFor(mix: RecyclingMix | undefined): ContentOf {
  const used = effectiveMix(mix);
  if (!used) return stored;
  const key = JSON.stringify(Object.entries(used).sort(([a], [b]) => a.localeCompare(b)));
  let result = cache.get(key);
  if (!result) {
    const recipes = Object.values(gameData.recipes);
    const { content } = traceRecyclableContent(recyclingSources(recipes), recipes, traceOptionsFor(Object.values(gameData.products), used));
    result = product => content.get(product.id as ProductId);
    if (cache.size > 20) cache.clear();
    cache.set(key, result);
  }
  return result;
}

const affectedCache = new Map<string, ProductId[]>();

/**
 * The products used up by recycling recipes whose scrap depends on how this product is made: the
 * ones that come out differently with one of its options than with another.
 */
export function affectedBy(productId: ProductId): ProductId[] {
  const cached = affectedCache.get(productId);
  if (cached) return cached;
  const options = gameData.products[productId]?.recyclingOptions ?? [];
  const recipes = Object.values(gameData.recipes);
  const sources = [...recyclingSources(recipes)];
  const contents = options.map(o => contentFor({ [productId]: { [o.id]: 1 } }));
  const same = (a: RecyclableContent | undefined, b: RecyclableContent | undefined) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
  const affected = sources.filter(id => {
    const source = { id, recyclableContent: gameData.products[id]?.recyclableContent };
    return contents.some(c => !same(c(source), contents[0](source)));
  });
  affectedCache.set(productId, affected);
  return affected;
}

/** One setting in the recycling mix: products whose options are made on the same machines. */
export type RecyclingChoice = {
  products: ProductId[];
  /** Each option's id, by product: index i is the same machines for every product. */
  options: string[][];
};

/**
 * The recycling mix settings: products made several ways, with those whose options run on the same
 * machines, like the T1 or T2 microchip machine for two microchip stages, as one choice.
 */
export function recyclingChoices(): RecyclingChoice[] {
  const machinesOf = (option: RecyclingOption) =>
    [...new Set(option.recipes.map(id => gameData.recipes[id]?.machine))].sort().join(",");
  const groups = new Map<string, RecyclingChoice>();
  for (const product of Object.values(gameData.products)) {
    const options = product.recyclingOptions ?? [];
    if (options.length < 2) continue;
    const signatures = options.map(machinesOf);
    // Options told apart by their inputs, not machines, can't be matched across products
    const key = new Set(signatures).size === signatures.length ? [...signatures].sort().join("|") : product.id;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { products: [product.id], options: options.map(o => [o.id]) });
      continue;
    }
    // Match this product's options to the group's by machines
    const first = gameData.products[group.products[0]].recyclingOptions!;
    group.products.push(product.id);
    first.forEach((o, i) => group.options[i].push(options[signatures.indexOf(machinesOf(o))].id));
  }
  return [...groups.values()];
}
