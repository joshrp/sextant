import type { IDB } from "./idb";

/**
 * Generate a valid factory ID from a factory name.
 * Used for both ZoneProvider and PlannerProvider to ensure consistent ID generation.
 */
export function factoryIdFromName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/**
 * An ID for a factory being imported or restored, which has no save under it yet.
 * A save can be left over from a factory that's no longer in the zone's list, and must not be replaced.
 */
export async function unusedFactoryId(idb: IDB, name: string, factories: { id: string }[], prefix = ""): Promise<string> {
  const db = await idb;
  const base = prefix + factoryIdFromName(name);
  let id = base;
  for (let n = 2; factories.some(f => f.id === id) || await db.getKey("factories", id) !== undefined; n++) id = `${base}-${n}`;
  return id;
}

/**
 * Generate a valid zone ID from a zone name.
 * Used for consistent zone ID generation across the app.
 * Strips all non-URL-safe characters.
 */
export function zoneIdFromName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
