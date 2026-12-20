import { describe, expect, test } from "vitest";
import { changedModifiers, DEFAULT_ZONE_MODIFIERS, isDefaultModifiers, sameRecyclingMix } from "./zoneModifiers";

describe("zone modifier comparison", () => {
  test("an empty or all-zero recycling mix is the same as none", () => {
    expect(sameRecyclingMix(undefined, {})).toBe(true);
    expect(sameRecyclingMix(undefined, { A: {} })).toBe(true);
    expect(sameRecyclingMix(undefined, { A: { x: 0 } })).toBe(true);
    expect(sameRecyclingMix(undefined, { A: { x: 1 } })).toBe(false);
  });

  test("recycling mixes compare by value, ignoring order and zero shares", () => {
    expect(sameRecyclingMix({ A: { x: 1, y: 3 }, B: { z: 1 } }, { B: { z: 1, w: 0 }, A: { y: 3, x: 1 } })).toBe(true);
    expect(sameRecyclingMix({ A: { x: 1, y: 3 } }, { A: { x: 1, y: 2 } })).toBe(false);
  });

  test("lists the changed modifiers, the mix included", () => {
    expect(changedModifiers(DEFAULT_ZONE_MODIFIERS, DEFAULT_ZONE_MODIFIERS)).toEqual([]);
    expect(changedModifiers({ ...DEFAULT_ZONE_MODIFIERS, farmYield: 2, recyclingMix: { A: { x: 1 } } }, DEFAULT_ZONE_MODIFIERS))
      .toEqual(["farmYield", "recyclingMix"]);
  });

  test("defaults, with missing keys filled in", () => {
    expect(isDefaultModifiers(DEFAULT_ZONE_MODIFIERS)).toBe(true);
    expect(isDefaultModifiers({ ...DEFAULT_ZONE_MODIFIERS, recyclingMix: {} })).toBe(true);
    expect(isDefaultModifiers({ ...DEFAULT_ZONE_MODIFIERS, recyclingMix: { A: { x: 1 } } })).toBe(false);
  });
});
