/**
 * Unit tests for recipeNodeLogic pure functions
 */
import { describe, expect, it } from 'vitest';
import Big from 'big.js';
import { loadData, ProductId, RecipeId, type Recipe } from '../loadJsonData';
import { getQuantityDisplay, minLevelForOutput, RecipeNodeCalculator, SettlementCalculator, SpaceStationCalculator, ThermalStorageCalculator } from './recipeNodeLogic';
import {
  materialSplitForProduct,
  recyclablesForScrap,
  recyclablesProductId,
  scrapFromInputs,
} from '../recyclables';
import { DEFAULT_ZONE_MODIFIERS } from '~/context/zoneModifiers';

/** A recipe of the given products, taking their name and recycling content from the game data. */
function makeRecipe(params: {
  inputs: Array<{ id: string; quantity: number }>;
  outputs: Array<{ id: string; quantity: number; isScrap?: boolean; name?: string }>;
}): Recipe {
  const { products } = loadData();
  return {
    inputs: params.inputs.map(input => ({
      product: {
        id: ProductId(input.id),
        name: products.get(ProductId(input.id))?.name,
        recyclableContent: products.get(ProductId(input.id))?.recyclableContent,
      },
      quantity: input.quantity,
    })),
    outputs: params.outputs.map(output => ({
      product: { id: ProductId(output.id), isScrap: output.isScrap, name: output.name },
      quantity: output.quantity,
    })),
  } as Recipe;
}

describe('recipeNodeLogic', () => {
  describe('getQuantityDisplay', () => {
    it('calculates product quantity with run count', () => {
      const result = getQuantityDisplay(10, 2, 't/month');
      expect(result).toBe('20 t/month');
    });

    it('handles decimal run counts', () => {
      const result = getQuantityDisplay(10, 2.5, 't/month');
      expect(result).toBe('25 t/month');
    });

    it('handles zero quantity', () => {
      const result = getQuantityDisplay(0, 5, 'kW');
      expect(result).toBe('0 kW');
    });

    it('handles zero run count', () => {
      const result = getQuantityDisplay(10, 0, 't/month');
      expect(result).toBe('0 t/month');
    });
  });

  describe('SettlementCalculator', () => {
    it('scales food inputs by enabled categories and items per category', () => {
      const recipe = makeRecipe({
        inputs: [
          { id: 'Product_Potato', quantity: 6 },
          { id: 'Product_Bread', quantity: 3 },
          { id: 'Product_Meat', quantity: 4 },
        ],
        outputs: [],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {
          [ProductId('Product_Potato')]: true,
          [ProductId('Product_Bread')]: true,
          [ProductId('Product_Meat')]: true,
        },
        outputs: {},
      }, 2, DEFAULT_ZONE_MODIFIERS);

      expect(calculator.productInput(ProductId('Product_Potato'))).toBeCloseTo(3);
      expect(calculator.productInput(ProductId('Product_Bread'))).toBeCloseTo(1.5);
      expect(calculator.productInput(ProductId('Product_Meat'))).toBeCloseTo(4);
    });

    it('zeros water input when wastewater output is disabled', () => {
      const recipe = makeRecipe({
        inputs: [{ id: 'Product_Water', quantity: 10 }],
        outputs: [{ id: 'Product_WasteWater', quantity: 8 }],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {
          [ProductId('Product_Water')]: true,
        },
        outputs: {
          [ProductId('Product_WasteWater')]: false,
        },
      }, 1, DEFAULT_ZONE_MODIFIERS);

      expect(calculator.productInput(ProductId('Product_Water'))).toBe(0);
      expect(calculator.productOutput(ProductId('Product_WasteWater'))).toBe(0);
    });

    it('zeros wastewater output when water input is disabled', () => {
      const recipe = makeRecipe({
        inputs: [{ id: 'Product_Water', quantity: 10 }],
        outputs: [{ id: 'Product_WasteWater', quantity: 8 }],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {
          [ProductId('Product_Water')]: false,
        },
        outputs: {
          [ProductId('Product_WasteWater')]: true,
        },
      }, 1, DEFAULT_ZONE_MODIFIERS);

      expect(calculator.productInput(ProductId('Product_Water'))).toBe(0);
      expect(calculator.productOutput(ProductId('Product_WasteWater'))).toBe(0);
    });

    it('adds recyclables from enabled settlement commodity inputs', () => {
      const recipe = makeRecipe({
        inputs: [
          // Scrap at 60%: 30 × (1.0333 copper + 0.1 gold + 0.1 glass + 0.3 aluminium) = 46
          { id: 'Product_ConsumerElectronics', quantity: 30 },
          // 3 × (0.3 iron + 0.3 glass) = 1.8
          { id: 'Product_HouseholdGoods', quantity: 3 },
          // 4 × (0.4 iron + 0.85 copper + 0.05 glass) = 5.2
          { id: 'Product_HouseholdAppliances', quantity: 4 },
        ],
        outputs: [{ id: 'Product_Recyclables', quantity: 1 }],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {
          [ProductId('Product_ConsumerElectronics')]: true,
          [ProductId('Product_HouseholdGoods')]: true,
          [ProductId('Product_HouseholdAppliances')]: true,
        },
        outputs: {
          [ProductId('Product_Recyclables')]: true,
        },
      }, 1, DEFAULT_ZONE_MODIFIERS);

      // 53 scrap, two per recyclable
      expect(calculator.productOutput(ProductId('Product_Recyclables'))).toBeCloseTo(26.5, 4);
    });

    it('does not add disabled commodity inputs to recyclables', () => {
      const recipe = makeRecipe({
        inputs: [
          { id: 'Product_ConsumerElectronics', quantity: 30 },
          { id: 'Product_HouseholdGoods', quantity: 3 },
          { id: 'Product_HouseholdAppliances', quantity: 4 },
        ],
        outputs: [{ id: 'Product_Recyclables', quantity: 1 }],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {
          [ProductId('Product_ConsumerElectronics')]: true,
          [ProductId('Product_HouseholdGoods')]: false,
          [ProductId('Product_HouseholdAppliances')]: false,
        },
        outputs: {
          [ProductId('Product_Recyclables')]: true,
        },
      }, 1, DEFAULT_ZONE_MODIFIERS);

      // Consumer electronics only: 46 scrap
      expect(calculator.productOutput(ProductId('Product_Recyclables'))).toBeCloseTo(23, 4);
    });

    it('computes per-material scrap breakdown from enabled inputs', () => {
      const recipe = makeRecipe({
        inputs: [
          { id: 'Product_ConsumerElectronics', quantity: 30 },
          { id: 'Product_HouseholdGoods', quantity: 3 },
          { id: 'Product_HouseholdAppliances', quantity: 4 },
        ],
        outputs: [
          { id: 'Product_Recyclables', quantity: 0 },
          { id: 'Product_CopperScrap', quantity: 0, isScrap: true, name: 'Copper scrap' },
          { id: 'Product_GoldScrap', quantity: 0, isScrap: true, name: 'Gold scrap' },
          { id: 'Product_AluminumScrap', quantity: 0, isScrap: true, name: 'Aluminum scrap' },
          { id: 'Product_BrokenGlass', quantity: 0, isScrap: true, name: 'Broken glass' },
          { id: 'Product_IronScrap', quantity: 0, isScrap: true, name: 'Iron scrap' },
        ],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {
          [ProductId('Product_ConsumerElectronics')]: true,
          [ProductId('Product_HouseholdGoods')]: true,
          [ProductId('Product_HouseholdAppliances')]: true,
        },
        outputs: {
          [ProductId('Product_Recyclables')]: true,
          [ProductId('Product_CopperScrap')]: true,
          [ProductId('Product_GoldScrap')]: true,
          [ProductId('Product_AluminumScrap')]: true,
          [ProductId('Product_BrokenGlass')]: true,
          [ProductId('Product_IronScrap')]: true,
        },
      }, 1, DEFAULT_ZONE_MODIFIERS);

      // Copper: ConsumerElectronics(30 * ~1.033) + HouseholdAppliances(4 * 0.85) = ~34.4
      expect(calculator.productOutput(ProductId('Product_CopperScrap'))).toBeGreaterThan(0);
      // Iron: HouseholdGoods(3 * 0.15) + HouseholdAppliances(4 * 0.4) = 2.05
      expect(calculator.productOutput(ProductId('Product_IronScrap'))).toBeGreaterThan(0);
      // Glass: multiple sources
      expect(calculator.productOutput(ProductId('Product_BrokenGlass'))).toBeGreaterThan(0);
      // Gold: ConsumerElectronics only
      expect(calculator.productOutput(ProductId('Product_GoldScrap'))).toBeGreaterThan(0);
      // Aluminium: ConsumerElectronics only
      expect(calculator.productOutput(ProductId('Product_AluminumScrap'))).toBeGreaterThan(0);
    });

    it('zeros scrap breakdown when commodity input is disabled', () => {
      const recipe = makeRecipe({
        inputs: [
          { id: 'Product_ConsumerElectronics', quantity: 30 },
        ],
        outputs: [
          { id: 'Product_Recyclables', quantity: 0 },
          { id: 'Product_CopperScrap', quantity: 0, isScrap: true, name: 'Copper scrap' },
          { id: 'Product_GoldScrap', quantity: 0, isScrap: true, name: 'Gold scrap' },
          { id: 'Product_AluminumScrap', quantity: 0, isScrap: true, name: 'Aluminum scrap' },
          { id: 'Product_BrokenGlass', quantity: 0, isScrap: true, name: 'Broken glass' },
        ],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {
          [ProductId('Product_ConsumerElectronics')]: false,
        },
        outputs: {
          [ProductId('Product_Recyclables')]: true,
          [ProductId('Product_CopperScrap')]: true,
          [ProductId('Product_GoldScrap')]: true,
          [ProductId('Product_AluminumScrap')]: true,
          [ProductId('Product_BrokenGlass')]: true,
        },
      }, 1, DEFAULT_ZONE_MODIFIERS);

      expect(calculator.productOutput(ProductId('Product_CopperScrap'))).toBe(0);
      expect(calculator.productOutput(ProductId('Product_GoldScrap'))).toBe(0);
      expect(calculator.productOutput(ProductId('Product_AluminumScrap'))).toBe(0);
      expect(calculator.productOutput(ProductId('Product_BrokenGlass'))).toBe(0);
    });

    it('does not consume food when no food options are explicitly enabled', () => {
      const recipe = makeRecipe({
        inputs: [{ id: 'Product_Potato', quantity: 6 }],
        outputs: [],
      });

      const calculator = SettlementCalculator(recipe, {
        inputs: {},
        outputs: {},
      }, 1, DEFAULT_ZONE_MODIFIERS);

      expect(calculator.productInput(ProductId('Product_Potato'))).toBe(0);
    });
  });

  describe('recycling helpers', () => {
    const steel = { recyclableContent: { iron: 2 } };
    const pcb = { recyclableContent: { copper: 0.25, glass: 0.25 } };

    it('scales a product\'s content by rate and efficiency', () => {
      const split = materialSplitForProduct(steel.recyclableContent, Big(10), 0.6);
      expect(split.iron?.toNumber()).toBeCloseTo(12, 8);
    });

    it('gives nothing for products with no content', () => {
      expect(materialSplitForProduct(undefined, Big(100), 0.6)).toEqual({});
    });

    it('adds up scrap across inputs', () => {
      const split = scrapFromInputs([
        { product: steel, rate: Big(1) },
        { product: pcb, rate: Big(4) },
        { product: {}, rate: Big(50) },
      ], 0.5);
      expect(split.iron?.toNumber()).toBeCloseTo(1, 8);
      expect(split.copper?.toNumber()).toBeCloseTo(0.5, 8);
      expect(split.glass?.toNumber()).toBeCloseTo(0.5, 8);
    });

    it('needs one recyclable per two scrap', () => {
      expect(recyclablesForScrap({ iron: Big(3), glass: Big(1) }).toNumber()).toBe(2);
    });

    it('exports recyclables as a first-class product id constant', () => {
      expect(recyclablesProductId).toBe(ProductId('Product_Recyclables'));
    });
  });

  describe('ThermalStorageCalculator', () => {
    const thermalRecipe = makeRecipe({
      inputs: [
        { id: 'Product_SteamLP', quantity: 1800 },
        { id: 'Product_Water', quantity: 1800 },
      ],
      outputs: [
        { id: 'Product_SteamLP', quantity: 1800 },
        { id: 'Product_Water', quantity: 1800 },
      ],
    });

    it('at 0% loss: full steam out, water in = steam out, water out = steam in', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 0 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productInput(ProductId('Product_SteamLP'))).toBe(1800);
      expect(calc.productInput(ProductId('Product_Water'))).toBe(1800);
      expect(calc.productOutput(ProductId('Product_SteamLP'))).toBe(1800);
      expect(calc.productOutput(ProductId('Product_Water'))).toBe(1800);
    });

    it('at 10% loss: 90% steam out, water in matches steam out, water out matches steam in', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 10 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productInput(ProductId('Product_SteamLP'))).toBe(1800);
      expect(calc.productInput(ProductId('Product_Water'))).toBe(1620);  // matches steam output
      expect(calc.productOutput(ProductId('Product_SteamLP'))).toBe(1620);
      expect(calc.productOutput(ProductId('Product_Water'))).toBe(1800); // matches steam input
    });

    it('at 50% loss: half steam out, water in = half steam, water out = full steam in', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 50 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productInput(ProductId('Product_SteamLP'))).toBe(1800);
      expect(calc.productInput(ProductId('Product_Water'))).toBe(900);   // matches steam output
      expect(calc.productOutput(ProductId('Product_SteamLP'))).toBe(900);
      expect(calc.productOutput(ProductId('Product_Water'))).toBe(1800); // matches steam input
    });

    it('at 100% loss: no steam out, no water in, water out = steam in', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 100 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productInput(ProductId('Product_SteamLP'))).toBe(1800);
      expect(calc.productInput(ProductId('Product_Water'))).toBe(0);
      expect(calc.productOutput(ProductId('Product_SteamLP'))).toBe(0);
      expect(calc.productOutput(ProductId('Product_Water'))).toBe(1800);
    });

    it('scales with runCount', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 10 }, 3, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productInput(ProductId('Product_SteamLP'))).toBe(5400);
      expect(calc.productInput(ProductId('Product_Water'))).toBe(4860);
      expect(calc.productOutput(ProductId('Product_SteamLP'))).toBe(4860);
      expect(calc.productOutput(ProductId('Product_Water'))).toBe(5400);
    });

    it('zone modifiers do not affect thermal storage', () => {
      const modifiers = { ...DEFAULT_ZONE_MODIFIERS, maintenanceConsumption: 2, farmYield: 3 };
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 10 }, 1, modifiers);
      expect(calc.productInput(ProductId('Product_SteamLP'))).toBe(1800);
      expect(calc.productInput(ProductId('Product_Water'))).toBe(1620);
      expect(calc.productOutput(ProductId('Product_SteamLP'))).toBe(1620);
      expect(calc.productOutput(ProductId('Product_Water'))).toBe(1800);
    });

    it('defaults to 10% loss when loss is undefined', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: undefined as unknown as number }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productOutput(ProductId('Product_SteamLP'))).toBe(1620);
      expect(calc.productOutput(ProductId('Product_Water'))).toBe(1800);
    });

    it('returns 0 for unknown product input', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 10 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productInput(ProductId('Product_Unknown'))).toBe(0);
    });

    it('returns 0 for unknown product output', () => {
      const calc = ThermalStorageCalculator(thermalRecipe, { loss: 10 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.productOutput(ProductId('Product_Unknown'))).toBe(0);
    });
  });

  describe('minLevelForOutput', () => {
    const RP = ProductId('Product_Virtual_SpaceResearchPoints');

    // Mirrors the SpaceStation regime shape: L1-L2 produces 0 RP, L3+ produces 48 + 48 * (L-3).
    function makeStationRecipe(): Recipe {
      return {
        levelRegimes: [
          {
            minLevel: 1, maxLevel: 2,
            base: { inputs: [], outputs: [] },
            delta: { inputs: [], outputs: [] },
          },
          {
            minLevel: 3, maxLevel: 100,
            base: { inputs: [], outputs: [{ product: { id: RP }, quantity: 48 }] },
            delta: { inputs: [], outputs: [{ product: { id: RP }, quantity: 48 }] },
          },
        ],
      } as unknown as Recipe;
    }

    it('returns minimum level whose base already meets the target', () => {
      const recipe = makeStationRecipe();
      // L3 base = 48 ≥ 48 → L3 is enough.
      expect(minLevelForOutput(recipe, RP, 48)).toBe(3);
    });

    it('rounds up across deltas to the smallest sufficient level', () => {
      const recipe = makeStationRecipe();
      // L3 = 48, L4 = 96, L5 = 144. Goal 100 → ceil((100-48)/48) = 2 levels above min, so L5.
      expect(minLevelForOutput(recipe, RP, 100)).toBe(5);
    });

    it('returns exact level when the target lines up with a level boundary', () => {
      const recipe = makeStationRecipe();
      // L4 = 96 exactly.
      expect(minLevelForOutput(recipe, RP, 96)).toBe(4);
    });

    it('skips regimes that cannot produce the product at all', () => {
      const recipe = makeStationRecipe();
      // Basic regime (L1-L2) produces 0 RP. Target 1 → must skip into advanced regime, L3.
      expect(minLevelForOutput(recipe, RP, 1)).toBe(3);
    });

    it('returns undefined when no level in any regime can meet the target', () => {
      const recipe = makeStationRecipe();
      // Advanced regime maxLevel=100 → max RP = 48 + 97*48 = 4704. Anything higher is unreachable.
      expect(minLevelForOutput(recipe, RP, 5000)).toBeUndefined();
    });

    it('returns undefined for a recipe with no levelRegimes', () => {
      const recipe = makeRecipe({ inputs: [], outputs: [{ id: 'rp', quantity: 0 }] });
      expect(minLevelForOutput(recipe, ProductId('rp'), 1)).toBeUndefined();
    });
  });

  describe('SpaceStationCalculator workers', () => {
    // Mirrors the SpaceStation regime workers shape:
    //   basic    L1-L2: base=0,  delta=2  → L1=0, L2=2
    //   advanced L3+:    base=4, delta=2  → L3=4, L7=12
    function makeWorkersRecipe(): Recipe {
      return {
        levelRegimes: [
          {
            minLevel: 1, maxLevel: 2,
            base: { inputs: [], outputs: [], workers: 0 },
            delta: { inputs: [], outputs: [], workers: 2 },
          },
          {
            minLevel: 3, maxLevel: 100,
            base: { inputs: [], outputs: [], workers: 4 },
            delta: { inputs: [], outputs: [], workers: 2 },
          },
        ],
      } as unknown as Recipe;
    }

    it('returns 0 for L1 basic regime base', () => {
      const calc = SpaceStationCalculator(makeWorkersRecipe(), { level: 1 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.workers()).toBe(0);
    });

    it('adds 1× delta for L2', () => {
      const calc = SpaceStationCalculator(makeWorkersRecipe(), { level: 2 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.workers()).toBe(2);
    });

    it('jumps to advanced base at L3', () => {
      const calc = SpaceStationCalculator(makeWorkersRecipe(), { level: 3 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.workers()).toBe(4);
    });

    it('adds 4× delta for L7 (advanced)', () => {
      const calc = SpaceStationCalculator(makeWorkersRecipe(), { level: 7 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.workers()).toBe(12);
    });

    it('returns 0 when no regime matches the level', () => {
      const calc = SpaceStationCalculator(makeWorkersRecipe(), { level: 999 }, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.workers()).toBe(0);
    });

    it('returns 0 when the recipe has no levelRegimes', () => {
      const calc = SpaceStationCalculator({} as unknown as Recipe, undefined, 1, DEFAULT_ZONE_MODIFIERS);
      expect(calc.workers()).toBe(0);
    });
  });

  describe('RecipeNodeCalculator recycling', () => {
    // Measured in the game (0.8.8, Update 4.3) with its web API: a T2 maintenance depot fed only
    // factory-made inputs at 60% recycling efficiency, its recyclables sorted in a waste sorting plant.
    // Over 32 runs it made 4.66 recyclables a run, sorted at exactly 2 scrap each, into 3.40 iron,
    // 5.29 copper and 0.63 broken glass a run. The game gives 3 runs a minute.
    const recipe = loadData().recipes.get(RecipeId('MaintenanceT2Recycling@MaintenanceDepotT2'))!;
    const calculator = (recyclingEfficiency: number) =>
      RecipeNodeCalculator(recipe, undefined, 1, { ...DEFAULT_ZONE_MODIFIERS, recyclingEfficiency });

    it('uses the T2 depot recipe from the game data', () => {
      // Per minute; the game's run is 20 s of 6 mechanical parts + 4 Electronics II.
      expect(calculator(0.6).productInput(ProductId('Product_MechanicalParts'))).toBe(18);
      expect(calculator(0.6).productInput(ProductId('Product_Electronics2'))).toBe(12);
    });

    it('scrap per minute at 60% efficiency', () => {
      expect(calculator(0.6).productOutput(ProductId('Product_IronScrap'))).toBeCloseTo(10.8);
      expect(calculator(0.6).productOutput(ProductId('Product_CopperScrap'))).toBeCloseTo(16.2);
      expect(calculator(0.6).productOutput(ProductId('Product_BrokenGlass'))).toBeCloseTo(1.8);
    });

    it('recyclables per minute at 60% efficiency', () => {
      expect(calculator(0.6).productOutput(recyclablesProductId)).toBeCloseTo(14.4);
    });

    it('scales linearly with efficiency', () => {
      expect(calculator(0.2).productOutput(ProductId('Product_IronScrap'))).toBeCloseTo(3.6);
      expect(calculator(0.2).productOutput(recyclablesProductId)).toBeCloseTo(4.8);
    });

    it("follows the zone's mix of ways to make what it uses up", () => {
      const ironOption = loadData().products.get(ProductId('Product_MechanicalParts'))!.recyclingOptions!
        .find(o => o.recipes.some(r => r.startsWith('MechPartsIronAssembly')))!;
      const calc = RecipeNodeCalculator(recipe, undefined, 1, {
        ...DEFAULT_ZONE_MODIFIERS,
        recyclingMix: { Product_MechanicalParts: { [ironOption.id]: 1 } },
      });
      // 18 mechanical parts a minute from iron, 1.25 iron each, at 60%
      expect(calc.productOutput(ProductId('Product_IronScrap'))).toBeCloseTo(18 * 1.25 * 0.6);
      expect(calc.productOutput(ProductId('Product_CopperScrap'))).toBeCloseTo(16.2);
    });

    it('leaves scrap made as a byproduct alone', () => {
      const glassCasting = loadData().recipes.get(RecipeId('GlassCastingT1@GlassMakerT1'))!;
      const brokenGlass = glassCasting.outputs.find(o => o.product.id === ProductId('Product_BrokenGlass'))!;
      const calc = RecipeNodeCalculator(glassCasting, undefined, 1, { ...DEFAULT_ZONE_MODIFIERS, recyclingEfficiency: 0.2 });
      expect(brokenGlass.quantity).toBeGreaterThan(0);
      expect(calc.productOutput(ProductId('Product_BrokenGlass'))).toBe(brokenGlass.quantity);
    });

    it('matches the stored recipe at the default efficiency', () => {
      for (const output of recipe.outputs) {
        expect(calculator(DEFAULT_ZONE_MODIFIERS.recyclingEfficiency).productOutput(output.product.id), output.product.id)
          .toBeCloseTo(output.quantity * DEFAULT_ZONE_MODIFIERS.maintenanceOutput);
      }
    });
  });
});
