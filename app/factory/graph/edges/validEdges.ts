import { loadData, type RecipeId } from "../loadJsonData";

const { recipes } = loadData();

/**
 * Checks connections against the recipes at each end. One is broken if the source's recipe doesn't
 * make its product, or the target's doesn't use it. Switching a launch pad between rockets used to
 * save factories like that (issue #4), and they crashed when opened.
 *
 * An end whose recipe isn't known can't be checked, so it passes.
 */
export function edgeChecker(nodes: { id: string; data: object }[]) {
  const recipeOf = new Map(nodes.flatMap(node =>
    "recipeId" in node.data ? [[node.id, recipes.get(node.data.recipeId as RecipeId)] as const] : []));

  return (source: string, sourceProduct: unknown, target: string, targetProduct: unknown): boolean => {
    const from = recipeOf.get(source);
    const to = recipeOf.get(target);
    return (!from || from.outputs.some(o => o.product.id === sourceProduct))
      && (!to || to.inputs.some(i => i.product.id === targetProduct));
  };
}
