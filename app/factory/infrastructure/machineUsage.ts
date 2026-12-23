import { loadData, type Machine, type MachineId } from '../graph/loadJsonData';
import type { CustomNodeType } from '../graph/nodes';
import { calculateInfrastructureNet, type InfrastructureType } from './calculations';

const { recipes } = loadData();

/** The building to list for a machine, and how many of it one machine is. */
export const realMachine = (machine: Machine) => machine.composedOf ?? { machine, count: 1 };

export interface MachineUsage {
  machineId: MachineId;
  machineName: string;
  consumed: number;
  generated: number;
  net: number;
  count: number;
  subText: string;
}

/**
 * Calculate infrastructure usage per machine from the factory graph
 * Returns both consumers and producers separately. A machine that stands for several real ones is
 * counted as those.
 */
export function calculateMachineUsage(
  nodes: CustomNodeType[],
  type: InfrastructureType
): { consumers: MachineUsage[], producers: MachineUsage[] } {
  const usageByMachine = new Map<MachineId, MachineUsage>();

  nodes.forEach((node: CustomNodeType) => {
    if (node.type !== 'recipe-node') return;

    const recipe = node.data.type !== 'settlement' && recipes.get(node.data?.recipeId);
    if (!recipe) return;

    const runCount = node.data.solution?.solved ? node.data.solution.runCount : 1;
    const options = node.data.type === 'space-station' ? node.data.options : undefined;
    const netInfra = calculateInfrastructureNet(recipe, runCount, type, options);

    if (netInfra.consumed === 0 && netInfra.generated === 0) return;

    const { machine, count } = realMachine(recipe.machine);
    const buildings = Math.ceil(runCount) * count;

    let subText = '';
    if (type === 'footprint' && machine.footprint) {
      subText = `(${machine.footprint[0]}x${machine.footprint[1]})`;
    }

    const existing = usageByMachine.get(machine.id);
    if (existing) {
      existing.consumed += netInfra.consumed;
      existing.generated += netInfra.generated;
      existing.net += netInfra.net;
      existing.count += buildings;
    } else {
      usageByMachine.set(machine.id, {
        machineId: machine.id,
        machineName: machine.name,
        consumed: netInfra.consumed,
        generated: netInfra.generated,
        net: netInfra.net,
        count: buildings,
        subText: subText,
      });
    }
  });

  const allUsages = Array.from(usageByMachine.values());

  // Split into consumers and producers
  const consumers = allUsages.filter(u => u.consumed > 0).sort((a, b) => b.consumed - a.consumed);
  const producers = allUsages.filter(u => u.generated > 0).sort((a, b) => b.generated - a.generated);

  return { consumers, producers };
}
