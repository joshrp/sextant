import { describe, expect, test } from 'vitest';
import { DEFAULT_ZONE_MODIFIERS } from '~/context/zoneModifiers';
import type { InfrastructureType } from '~/factory/infrastructure/calculations';
import { calculateConstructionCosts, type ConstructionCostEntry, type ConstructionCostSummary } from '~/factory/infrastructure/constructionCosts';
import { calculateMachineUsage } from '~/factory/infrastructure/machineUsage';
import type { CustomEdgeType } from '../graph/edges';
import { loadData, type ProductId, type RecipeId } from '../graph/loadJsonData';
import type { RecipeNodeType } from '../graph/nodeTypes';
import { createGraphModel, solve } from './solver';
import type { GraphScoringMethod, Solution } from './types';

const { recipes } = loadData();
const microchips = "Product_Microchips" as ProductId;
const infraTypes: InfrastructureType[] = ["electricity", "workers", "maintenance_1", "maintenance_2", "maintenance_3", "computing", "footprint"];

/** Solves the recipes joined end to end, and gives back everything the app shows about the result. */
async function solveChain(chain: RecipeId[], goalQty: number, method: GraphScoringMethod) {
  const nodes: RecipeNodeType[] = chain.map((recipeId, i) => ({
    id: `node${i}`, type: "recipe-node", position: { x: 0, y: 0 }, data: { type: "recipe", recipeId },
  }));
  const edges = chain.slice(1).map((recipeId, i) => {
    const productId = recipes.get(chain[i])!.outputs[0].product.id;
    return { id: `edge${i}`, type: "button-edge", source: `node${i}`, target: `node${i + 1}`, sourceHandle: productId, targetHandle: productId } as CustomEdgeType;
  });
  const result = await solve(
    createGraphModel(nodes, edges, DEFAULT_ZONE_MODIFIERS),
    [{ productId: microchips, qty: goalQty, type: "eq" }], [], method, false,
  );
  if (typeof result === "string") throw new Error(`Not solved: ${result}`);
  const { solution } = result;
  const counts = new Map(solution.nodeCounts.map(n => [n.nodeId, n.count]));
  const solvedNodes = nodes.map(n => ({
    ...n, data: { ...n.data, solution: { solved: true, runCount: counts.get(n.id)! } },
  })) as RecipeNodeType[];
  return {
    solution,
    runCounts: solvedNodes.map(n => counts.get(n.id)!),
    costs: costsById(calculateConstructionCosts(solvedNodes)),
    usage: infraTypes.map(type => calculateMachineUsage(solvedNodes, type)),
  };
}

const amounts = (products: Solution["products"]["inputs"]) =>
  Object.fromEntries(products.map(p => [p.productId, p.amount]));

// By id: products link to every recipe and machine, which is too much for a failed test to print
const costsById = ({ totals, machines }: ConstructionCostSummary) => {
  const byId = (costs: ConstructionCostEntry[]) => costs.map(c => [c.product.id, c.quantity]);
  return {
    totals: byId(totals),
    machines: machines.map(m => ({ machineId: m.machineId, machineName: m.machineName, buildingCount: m.buildingCount, costs: byId(m.costs) })),
  };
};

const expectClose = (actual: Record<string, number>, expected: Record<string, number>) => {
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) expect(actual[key], key).toBeCloseTo(value, 2);
};

describe.each([
  { lineId: "Microchips@MicrochipLine" as RecipeId, machine: "MicrochipMachine" },
  { lineId: "Microchips@MicrochipLineT2" as RecipeId, machine: "MicrochipMachineT2" },
])("$lineId is the same as its stages laid out", ({ lineId, machine }) => {
  const line = recipes.get(lineId)!;
  const runCount = 1.417;
  const goalQty = line.outputs[0].quantity * runCount;

  test.each<GraphScoringMethod>(["infra", "inputs", "footprint", "outputs"])("scored by %s", async method => {
    const stages = await solveChain(line.combines!, goalQty, method);
    const single = await solveChain([lineId], goalQty, method);

    expect(stages.runCounts).toHaveLength(12);
    for (const count of [...stages.runCounts, ...single.runCounts]) expect(count).toBeCloseTo(runCount, 4);

    expect(single.solution.ObjectiveValue).toBeCloseTo(stages.solution.ObjectiveValue, 2);
    expectClose(single.solution.infrastructure, stages.solution.infrastructure);
    expect(single.solution.infrastructure.workers).toBeGreaterThan(0);
    expect(single.solution.infrastructure.footprint).toBe(7 * 4 * 12 * 2);
    expectClose(amounts(single.solution.products.inputs), amounts(stages.solution.products.inputs));
    expectClose(amounts(single.solution.products.outputs), amounts(stages.solution.products.outputs));

    expect(single.costs).toEqual(stages.costs);
    expect(single.costs.machines).toMatchObject([{ machineId: machine, buildingCount: 24 }]);

    single.usage.forEach((usage, i) => {
      const expected = stages.usage[i];
      expect(usage.producers).toEqual([]);
      expect(usage.consumers.map(c => [c.machineId, c.count, c.subText])).toEqual(expected.consumers.map(c => [c.machineId, c.count, c.subText]));
      usage.consumers.forEach((c, j) => expect(c.consumed).toBeCloseTo(expected.consumers[j].consumed, 2));
    });
  });

  test("merges with the real machine in the breakdowns", async () => {
    const nodes = [lineId, line.combines![0]].map((recipeId, i): RecipeNodeType => ({
      id: `node${i}`, type: "recipe-node", position: { x: 0, y: 0 },
      data: { type: "recipe", recipeId, solution: { solved: true, runCount: 1 } },
    }));
    expect(costsById(calculateConstructionCosts(nodes)).machines).toMatchObject([{ machineId: machine, buildingCount: 13 }]);
    expect(calculateMachineUsage(nodes, "footprint").consumers).toMatchObject([
      { machineId: machine, count: 13, consumed: 13 * 28, subText: "(7x4)" },
    ]);
  });
});
