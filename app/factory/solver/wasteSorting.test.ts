import "fake-indexeddb/auto";
import { describe, expect, test } from "vitest";
import { getTestStoreRunner } from "../fixtures";

/** A T2 research lab, its optional Recyclables output optionally connected to a waste sorting plant. */
async function solveLab(withSorter: boolean) {
  const nodes = [["n", "lab", 0, 0, "ResearchLab21@ResearchLab2", true]];
  const edges = [];
  if (withSorter) {
    nodes.push(["n", "sort", 300, 0, "WasteSortingPlant@WasteSortingPlant", true]);
    edges.push(["b", "Product_Recyclables", "lab", "sort"]);
  }
  const factory = [1, "Waste sorting", nodes, edges, [["Product_Virtual_ResearchPoints", 10, "eq", true]]];
  const [store, solved] = await getTestStoreRunner(`waste-sorting-${withSorter}`, { factory, scoringMethod: "infra", manifoldOptions: [] });
  await solved;
  const { solution, solutionStatus } = store.Graph.getState();
  const count = (id: string) => solution?.nodeCounts?.find(n => n.nodeId === id)?.count;
  const output = (id: string) => solution?.products.outputs.find(p => p.productId === id)?.amount;
  return { solutionStatus, count, output };
}

describe("Waste sorting", () => {
  test("sorts all the Recyclables connected to it", async () => {
    const { solutionStatus, count, output } = await solveLab(true);
    expect(solutionStatus).toBe("Solved");
    // 10 research a minute takes 5/3 labs, making 3 Recyclables a minute; a sorter takes 144
    expect(count("lab")).toBeCloseTo(5 / 3, 4);
    expect(count("sort")).toBeCloseTo(3 / 144, 4);
    // The scrap stays on the lab: 2 per Recyclable
    expect(output("Product_IronScrap")).toBeCloseTo(4, 4);
    expect(output("Product_CopperScrap")).toBeCloseTo(2, 4);
  });

  test("gives the same scrap without a sorter", async () => {
    const { count, output } = await solveLab(false);
    expect(count("lab")).toBeCloseTo(5 / 3, 4);
    expect(output("Product_IronScrap")).toBeCloseTo(4, 4);
    expect(output("Product_CopperScrap")).toBeCloseTo(2, 4);
  });
});
