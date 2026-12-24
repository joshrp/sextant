import Big from "big.js";
import type { ProductBase, ProductId, RecipeId, RecipeSerialized } from "./loadJsonData";
import type { RecyclingMix } from "../../context/zoneModifiers";
import { recyclablesMaterialToProductName, recyclablesProductId, type RecyclableContent, type RecyclablesMaterial } from "./recyclables";

/**
 * Works out what each product recycles into, by tracing its recipe back to the base materials.
 *
 * Since 0.8.8 (Update 4.3) the game remembers what each product was made from, and recycling returns
 * that material as scrap. This follows the game's rules (`ProductStats` in Mafi.Core, as exported by
 * the data extractor):
 * - Some products always hold a fixed amount, whatever made them ("recycles into"): steel is 2 iron
 *   scrap, glass is 1 broken glass. Their recipes aren't traced.
 * - Products that don't track their sources (fluids, virtual products, coal, compost...) hold nothing,
 *   and take no share of a recipe's content.
 * - A recipe's input content is shared between its tracked outputs by quantity.
 */

export type TraceOptions = {
  /** Scrap products and the material each one is. */
  scrap: ReadonlyMap<ProductId, RecyclablesMaterial>;
  /** Products that always hold this much of another product per unit, whatever made them. */
  fixed: ReadonlyMap<ProductId, { id: ProductId, quantity: number }>;
  /** Products that don't track what they were made from: they hold nothing. */
  untracked: ReadonlySet<ProductId>;
  /** A recipe consuming any of these is skipped, so recycling doesn't loop back on itself. */
  skipInputs: ReadonlySet<ProductId>;
  /** For products made several ways, the share of each way (see `RecyclingMix`). */
  mix?: RecyclingMix;
};

/**
 * For a product made by recipes that give different content, how much of it each one makes, by
 * product id then option id (see `TraceResult.choices`). The game pools content per product across
 * the island, so a product made both ways holds the weighted mix. Shares needn't add up to 1. Without
 * one, the option with the least content is used. Stored per zone in `ZoneModifiers.recyclingMix`.
 */
export type { RecyclingMix };

/** One way of making a product: the tiers of one recipe. Its id is the first recipe's id. */
export type RecyclingOption = { id: string, recipes: RecipeId[], content: RecyclableContent };

export type TraceResult = {
  content: Map<ProductId, RecyclableContent>;
  /** Products made by recipes that give different content, with their options, least content first. */
  choices: Map<ProductId, RecyclingOption[]>;
  warnings: string[];
};

/** The recipe fields the trace needs, so it runs on the app's game data and on `formatData`'s. */
type TraceRecipe = Pick<RecipeSerialized, "id" | "type" | "tiersLink" | "combines" | "inputs" | "outputs">;

type Content = Partial<Record<RecyclablesMaterial, Big>>;

const totalContent = (c: Content) => Object.values(c).reduce<Big>((t, v) => t.plus(v!), Big(0));

const isEmpty = (c: Content) => Object.keys(c).length === 0;

const sameContent = (a: Content, b: Content) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as RecyclablesMaterial[]);
  return [...keys].every(k => (a[k] ?? Big(0)).minus(b[k] ?? Big(0)).abs().lt(1e-9));
};

const formatContent = (c: Content) =>
  Object.entries(c).map(([k, v]) => `${k} ${Number(v!.toFixed(6))}`).join(", ") || "nothing";

/**
 * Only standard production recipes count: not contracts, balancers, settlements or the like, which
 * don't make the product out of anything. Recipes that stand for a chain of others (`combines`) don't
 * count either: the recipes in the chain already do.
 */
const isProductionRecipe = (recipe: TraceRecipe, skipInputs: ReadonlySet<ProductId>) =>
  recipe.type === "recipe" && !recipe.combines && !recipe.inputs.some(i => skipInputs.has(i.id));

/**
 * Traces the content of each product in `products`, and of everything they're made from.
 *
 * - When a product has recipes that give different content, it's a choice (`TraceResult.choices`): the
 *   mix of them in `options.mix` is used, or else the one with the least content, with a warning. In the
 *   game it's whatever mix actually ran.
 * - A recipe's input content is shared between its tracked outputs by quantity: slag takes a share,
 *   exhaust (a fluid) doesn't.
 * - A recipe whose inputs loop back to the product being traced is skipped.
 */
export function traceRecyclableContent(
  products: Iterable<ProductId>,
  recipes: Iterable<TraceRecipe>,
  options: TraceOptions,
): TraceResult {
  const producers = new Map<ProductId, TraceRecipe[]>();
  for (const recipe of recipes) {
    if (!isProductionRecipe(recipe, options.skipInputs)) continue;
    for (const output of recipe.outputs) {
      if (output.quantity <= 0) continue;
      const list = producers.get(output.id);
      if (list) list.push(recipe);
      else producers.set(output.id, [recipe]);
    }
  }

  const traced = new Map<ProductId, Content>();
  const inProgress = new Set<ProductId>();
  const warnings: string[] = [];
  const choices = new Map<ProductId, RecyclingOption[]>();

  /** Undefined means the product can only be made from something already being traced further up. */
  const trace = (productId: ProductId): Content | undefined => {
    const done = traced.get(productId);
    if (done) return done;
    if (inProgress.has(productId)) return undefined;

    if (options.untracked.has(productId)) {
      traced.set(productId, {});
      return {};
    }
    const fixed = options.fixed.get(productId);
    if (fixed) {
      // A fixed source that isn't scrap (wood, biomass) goes to bio-waste or landfill, not recyclables
      const material = options.scrap.get(fixed.id);
      const content: Content = material ? { [material]: Big(fixed.quantity) } : {};
      traced.set(productId, content);
      return content;
    }

    inProgress.add(productId);
    const recipes = producers.get(productId) ?? [];
    const candidates: { recipe: TraceRecipe, content: Content }[] = [];
    for (const recipe of recipes) {
      const content = contentFromRecipe(recipe);
      if (content) candidates.push({ recipe, content });
    }
    inProgress.delete(productId);
    // Every recipe for it loops back up the chain, so it can only be made from what's being traced.
    // Don't remember it: traced from elsewhere, it may not loop.
    if (recipes.length > 0 && candidates.length === 0) return undefined;

    // The tiers of a recipe always give the same content, so they're one option
    const ways = new Map<string, { recipes: RecipeId[], content: Content }>();
    for (const { recipe, content } of candidates) {
      const key = recipe.tiersLink ?? recipe.id;
      const option = ways.get(key);
      if (option) option.recipes.push(recipe.id);
      else ways.set(key, { recipes: [recipe.id], content });
    }
    const sorted = [...ways.values()].sort((a, b) => totalContent(a.content).cmp(totalContent(b.content)));
    let chosen = sorted[0]?.content ?? {};
    if (sorted.some(o => !sameContent(o.content, chosen))) {
      choices.set(productId, sorted.map(o => ({ id: o.recipes[0], recipes: o.recipes, content: toNumbers(o.content) })));
      const shares = sorted.map(o => Big(Math.max(0, options.mix?.[productId]?.[o.recipes[0]] ?? 0)));
      const totalShare = shares.reduce((t, v) => t.plus(v), Big(0));
      if (totalShare.gt(0)) {
        chosen = {};
        sorted.forEach((o, i) => {
          for (const [material, qty] of Object.entries(o.content) as [RecyclablesMaterial, Big][]) {
            chosen[material] = (chosen[material] ?? Big(0)).plus(qty.mul(shares[i]).div(totalShare));
          }
        });
      } else {
        const others = new Map<string, string[]>();
        for (const o of sorted.slice(1).filter(o => !sameContent(o.content, chosen))) {
          const key = formatContent(o.content);
          others.set(key, [...others.get(key) ?? [], ...o.recipes]);
        }
        warnings.push(`${productId}: using ${sorted[0].recipes[0]} (${formatContent(chosen)}), not ${[...others].map(([content, ids]) => `${ids.join(", ")} (${content})`).join("; ")}`);
      }
    }
    traced.set(productId, chosen);
    return chosen;
  };

  const contentFromRecipe = (recipe: TraceRecipe): Content | undefined => {
    const total: Content = {};
    for (const input of recipe.inputs) {
      const inputContent = trace(input.id);
      if (!inputContent) return undefined;
      for (const [material, perUnit] of Object.entries(inputContent) as [RecyclablesMaterial, Big][]) {
        total[material] = (total[material] ?? Big(0)).plus(perUnit.mul(input.quantity));
      }
    }
    // Shared between the tracked outputs by quantity, so per unit it's the total over all of them
    const trackedQuantity = recipe.outputs
      .filter(o => o.quantity > 0 && !options.untracked.has(o.id))
      .reduce((sum, o) => sum.plus(o.quantity), Big(0));
    for (const material of Object.keys(total) as RecyclablesMaterial[]) {
      total[material] = total[material]!.div(trackedQuantity);
      if (total[material]!.eq(0)) delete total[material];
    }
    return total;
  };

  const content = new Map<ProductId, RecyclableContent>();
  for (const productId of products) {
    const result = trace(productId) ?? {};
    if (isEmpty(result)) continue;
    content.set(productId, toNumbers(result));
  }
  return { content, choices, warnings };
}

const toNumbers = (c: Content): RecyclableContent =>
  Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Number(v!.toFixed(10))])) as RecyclableContent;

/** The recipes that turn what they use up into recyclables: settlements, maintenance depots, labs... */
export const isRecyclingRecipe = (recipe: TraceRecipe) =>
  (recipe.type === "recipe" || recipe.type === "settlement") && recipe.outputs.some(o => o.id === recyclablesProductId);

/** What a recycling recipe uses up: the products whose content matters. */
export const recyclingSources = (recipes: Iterable<TraceRecipe>) =>
  new Set([...recipes].filter(isRecyclingRecipe).flatMap(r => r.inputs.map(i => i.id)));

/** The trace's options from the game's rules stored on each product. */
export function traceOptionsFor(products: Iterable<ProductBase>, mix?: RecyclingMix): TraceOptions {
  const list = [...products];
  const materialByName = new Map(Object.entries(recyclablesMaterialToProductName).map(([m, name]) => [name, m as RecyclablesMaterial]));
  return {
    scrap: new Map(list.flatMap(p => {
      const material = materialByName.get(p.name);
      return material ? [[p.id, material] as const] : [];
    })),
    fixed: new Map(list.flatMap(p => p.recyclesInto ? [[p.id, p.recyclesInto] as const] : [])),
    untracked: new Set(list.filter(p => p.tracksSources === false).map(p => p.id)),
    skipInputs: new Set(list.filter(p => p.isScrap || p.id === recyclablesProductId || p.id === ("Product_RecyclablesPressed" as ProductId)).map(p => p.id)),
    mix,
  };
}
