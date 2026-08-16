/**
 * Per-tab view state, stored in `sessionStorage`.
 *
 * These values describe what *this tab* is looking at — which zone and factory you last
 * opened, how wide you dragged the sidebar, which settings tab you were on. They are not
 * user preferences shared across tabs, so they deliberately do not live in the
 * IndexedDB-persisted planner and zone stores.
 *
 * Keeping them out of shared state is also a prerequisite for cross-tab broadcast sync:
 * `lastZone` and `lastFactory` are written as a side effect of navigation, so if a remote
 * update could change them two tabs viewing different factories would overwrite each
 * other's value forever. See `docs/plans/cross-tab-zone-sync.md`.
 *
 * `sessionStorage` is per-tab and cleared when the tab closes; a duplicated tab inherits a
 * copy, which is what you want — a cloned tab keeps your layout.
 */

const isClient = typeof window !== "undefined";

const KEY_PREFIX = "coi-view:";

/** Reads are guarded: sessionStorage is absent during SSR and throws when storage is disabled. */
const read = (key: string): string | null => {
  if (!isClient) return null;
  try {
    return window.sessionStorage.getItem(KEY_PREFIX + key);
  } catch {
    return null;
  }
};

const write = (key: string, value: string) => {
  if (!isClient) return;
  try {
    window.sessionStorage.setItem(KEY_PREFIX + key, value);
  } catch {
    // Storage disabled or full — view state is convenience only, so drop it.
  }
};

const remove = (key: string) => {
  if (!isClient) return;
  try {
    window.sessionStorage.removeItem(KEY_PREFIX + key);
  } catch {
    // As above.
  }
};

/** The zone this tab last had open. */
export const getLastZone = (): string | undefined => read("lastZone") ?? undefined;
export const setLastZone = (zoneId: string) => write("lastZone", zoneId);
export const clearLastZone = (zoneId: string) => {
  if (getLastZone() === zoneId) remove("lastZone");
};

/** The factory this tab last had open, per zone. */
const lastFactoryKey = (zoneId: string) => `lastFactory:${zoneId}`;
export const getLastFactory = (zoneId: string): string | undefined =>
  read(lastFactoryKey(zoneId)) ?? undefined;
export const setLastFactory = (zoneId: string, factoryId: string) =>
  write(lastFactoryKey(zoneId), factoryId);
export const clearLastFactory = (zoneId: string, factoryId: string) => {
  if (getLastFactory(zoneId) === factoryId) remove(lastFactoryKey(zoneId));
};

export const DEFAULT_SIDEBAR_WIDTH = 240;

export const getSidebarWidth = (): number => {
  const stored = Number(read("sidebarWidth"));
  return Number.isFinite(stored) && stored > 0 ? stored : DEFAULT_SIDEBAR_WIDTH;
};
export const setSidebarWidth = (width: number) => write("sidebarWidth", String(width));

/** The settings tab this tab last had open. Callers validate it against the current tab list. */
export const getLastSettingsTab = (): string | undefined => read("lastSettingsTab") ?? undefined;
export const setLastSettingsTab = (tabId: string) => write("lastSettingsTab", tabId);
