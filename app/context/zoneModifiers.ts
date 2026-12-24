/**
 * Zone modifier types, defaults, and metadata.
 * This is the single source of truth for all per-zone edict/research modifiers.
 * No imports from the rest of the app — safe to import anywhere.
 */

export interface ZoneModifiers {
  recyclingEfficiency: number;    // absolute rate, default 0.60 (stored as 0.0–0.75)
  maintenanceConsumption: number; // multiplier, default 1.0
  maintenanceOutput: number;      // multiplier, default 1.0
  farmYield: number;              // multiplier, default 1.0
  farmWater: number;              // multiplier, default 1.0
  foodConsumption: number;        // multiplier, default 1.0
  settlementWater: number;        // multiplier, default 1.0
  householdGoods: number;         // multiplier, default 1.0
  householdAppliances: number;    // multiplier, default 1.0
  consumerElectronics: number;    // multiplier, default 1.0
  solarOutput: number;            // multiplier, default 1.0
  rainwaterOutput: number;        // multiplier, default 1.0
  contractProfitability: number;  // multiplier, default 1.0, scales contract output quantities
  /**
   * For products made several ways with different recycling content, the share of each way, by
   * product id then option id (`ProductBase.recyclingOptions`). Absent or empty means the default:
   * the way with the least content.
   */
  recyclingMix?: RecyclingMix;
}

/** Shares by product id, then by option id (see `traceRecyclableContent`). */
export type RecyclingMix = Partial<Record<string, Record<string, number>>>;

/** The modifiers that are a single number, with an entry in `MODIFIER_META`. */
export type NumericModifierKey = Exclude<keyof ZoneModifiers, 'recyclingMix'>;

const mixEntries = (mix: RecyclingMix | undefined) =>
  Object.entries(mix ?? {}).filter(([, shares]) => Object.values(shares ?? {}).some(v => v > 0));

/** Whether two recycling mixes give the same result: an empty mix is the same as none. */
export function sameRecyclingMix(a: RecyclingMix | undefined, b: RecyclingMix | undefined): boolean {
  const normalise = (mix: RecyclingMix | undefined) => JSON.stringify(mixEntries(mix)
    .map(([product, shares]) => [product, Object.entries(shares!).filter(([, v]) => v > 0).sort(([x], [y]) => x.localeCompare(y))])
    .sort(([x], [y]) => String(x).localeCompare(String(y))));
  return normalise(a) === normalise(b);
}

/** The modifier keys whose values differ between two sets of modifiers. */
export function changedModifiers(a: ZoneModifiers, b: ZoneModifiers): (keyof ZoneModifiers)[] {
  const changed: (keyof ZoneModifiers)[] = (Object.keys(MODIFIER_META) as NumericModifierKey[]).filter(k => a[k] !== b[k]);
  if (!sameRecyclingMix(a.recyclingMix, b.recyclingMix)) changed.push('recyclingMix');
  return changed;
}

export const RECYCLING_MIX_LABEL = 'Recycling Recipe Mix';

/** Whether these modifiers are all at their defaults. */
export const isDefaultModifiers = (modifiers: ZoneModifiers) =>
  changedModifiers({ ...DEFAULT_ZONE_MODIFIERS, ...modifiers }, DEFAULT_ZONE_MODIFIERS).length === 0;

export const DEFAULT_ZONE_MODIFIERS: ZoneModifiers = {
  recyclingEfficiency: 0.60,
  maintenanceConsumption: 1.0,
  maintenanceOutput: 1.0,
  farmYield: 1.0,
  farmWater: 1.0,
  foodConsumption: 1.0,
  settlementWater: 1.0,
  householdGoods: 1.0,
  householdAppliances: 1.0,
  consumerElectronics: 1.0,
  solarOutput: 1.0,
  rainwaterOutput: 1.0,
  contractProfitability: 1.0,
};

export type ModifierGroup =
  | 'recycling'
  | 'maintenance'
  | 'farming'
  | 'settlements'
  | 'infrastructure'
  | 'contracts';

export interface ModifierMeta {
  label: string;
  description: string; // short explanation shown beneath the label in the modifiers panel
  isMultiplier?: boolean; // if true it's used a multiplier on recipes
  isAbsolute?: boolean; // if true it's used as an absolute value (e.g. rainwater harvester output in m³/s)
  unbounded?: boolean; // true only for contractProfitability; omits min/max
  min?: number;        // decimal (e.g. 0.5 = 50%); absent when unbounded
  max?: number;        // decimal (e.g. 4.0 = 400%); absent when unbounded
  step: number;        // decimal (e.g. 0.01 = 1%)
  default: number;     // decimal
  group: ModifierGroup;
}

export const MODIFIER_META: Record<NumericModifierKey, ModifierMeta> = {
  recyclingEfficiency: {
    label: 'Recycling Efficiency',
    description: 'Base 60%. Recycling Edicts + Research (hard cap 75%).',
    min: 0.01,
    max: 1,
    step: 0.05,
    default: 0.60,
    group: 'recycling',
    isMultiplier: false,

  },
  maintenanceConsumption: {
    label: 'Maintenance Consumption',
    description: 'Scales the maintenance parts buildings consume.',
    isMultiplier: true,
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    group: 'maintenance',
  },
  maintenanceOutput: {
    label: 'Maintenance Yield',
    description: 'Scales the maintenance parts your depots produce.',
    isMultiplier: true,
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    group: 'maintenance',
  },
  farmYield: {
    label: 'Crop Yield',
    description: 'Scales the crops harvested by farms.',
    min: 0.01,
    isMultiplier: true,
    max: 10,
    step: 0.05,
    default: 1.0,
    group: 'farming',
  },
  farmWater: {
    label: 'Crop Water Use',
    description: 'Scales the water farms consume.',
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'farming',
  },
  foodConsumption: {
    label: 'Food Consumption',
    description: 'Scales the food settlements eat — difficulty + edicts + research',
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'settlements',
  },
  settlementWater: {
    label: 'Settlement Water',
    description: 'Scales the water settlements consume.',
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'settlements',
  },
  householdGoods: {
    label: 'Household Goods',
    description: 'Scales the household goods settlements consume.',
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'settlements',
  },
  householdAppliances: {
    label: 'Household Appliances',
    description: 'Scales the household appliances settlements consume.',
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'settlements',
  },
  consumerElectronics: {
    label: 'Consumer Electronics',
    description: 'Scales the consumer electronics settlements consume.',
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'settlements',
  },
  solarOutput: {
    label: 'Solar Output',
    description: 'Scales the power solar panels generate.',
    min: 0.01,
    max: 10,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'infrastructure',
  },
  rainwaterOutput: {
    label: 'Rainwater Harvester Output',
    description: 'Water each rainwater harvester collects, in m³/s.',
    min: 0.1,
    max: 1000,
    step: 0.1,
    default: 4.1,
    group: 'infrastructure',
    isMultiplier: false,
    isAbsolute: true
  },
  contractProfitability: {
    label: 'Contract Profitability',
    description: 'Scales contract output quantities to model higher trade profitability.',
    unbounded: true,
    step: 0.05,
    default: 1.0,
    isMultiplier: true,
    group: 'contracts',
  },
};

/** Ordered list of groups for UI rendering */
export const MODIFIER_GROUP_ORDER: ModifierGroup[] = [
  'recycling',
  'maintenance',
  'farming',
  'settlements',
  'infrastructure',
  'contracts',
];

export const MODIFIER_GROUP_LABELS: Record<ModifierGroup, string> = {
  recycling: 'Recycling',
  maintenance: 'Maintenance',
  farming: 'Farming',
  settlements: 'Settlements',
  infrastructure: 'Infrastructure',
  contracts: 'Contracts',
};
