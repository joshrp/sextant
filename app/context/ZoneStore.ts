import { createStore } from "zustand";
import { devtools, persist, subscribeWithSelector, type StorageValue } from "zustand/middleware";
import hydration from "~/hydration";
import type { ProductId } from "../factory/graph/loadJsonData";
import { isZoneDeleted, zoneObjectStore, type IDB } from "./idb";
import { factoryIdFromName } from "./utils";
import { clearLastFactory } from "./viewState";
import { DEFAULT_ZONE_MODIFIERS, type NumericModifierKey, type ZoneModifiers } from "./zoneModifiers";

export interface ProductionZoneStoreData {
  id: string,
  name: string,
  factories: {
    id: string,
    order: number,
    name: string,
    icon?: string,
    description?: string
  }[],
  weights: {
    base: "early" | "mid" | "late" | "end";
    products: Map<ProductId, number>;
    infrastructure: Map<string, number>;
  },
  productDisplayMode: "icons" | "names";
  modifiers: ZoneModifiers;
  setModifier(key: NumericModifierKey, value: number): void;
  /** Sets the shares of the ways a product is made, for recycling; undefined goes back to the default. */
  setRecyclingMix(productId: string, shares: Record<string, number> | undefined): void;
  resetModifiers(): void;
  setProductDisplayMode: (mode: "icons" | "names") => void;
  newFactory(name: string, id?: string, icon?: string, description?: string): string;
  renameFactory(id: string, newName: string): void;
  updateFactory(id: string, updates: { name?: string; icon?: string; description?: string }): void;
  reorderFactories(orderedIds: string[]): void;
  removeFactory(id: string): void;
}

export type ProductionZoneStore = ReturnType<typeof buildZoneStore>;

export function createZoneStore(idb: IDB, { id, name }: { id: string, name: string }): ProductionZoneStore {
  return buildZoneStore(idb, { id, name });
}

function buildZoneStore(idb: IDB, { id, name }: { id: string, name: string }) {
  return createStore<ProductionZoneStoreData>()(
    subscribeWithSelector(
      persist(
        devtools(
          (set, get) => ({
            id, name,
            factories: [],

            weights: {
              base: 1,
              products: new Map<ProductId, number>(),
              infrastructure: new Map<string, number>(),
            },
            productDisplayMode: "icons",
            modifiers: DEFAULT_ZONE_MODIFIERS,
            setModifier: (key, value) => set(s => ({ modifiers: { ...s.modifiers, [key]: value } })),
            setRecyclingMix: (productId, shares) => set(s => {
              const recyclingMix = { ...s.modifiers.recyclingMix };
              if (shares) recyclingMix[productId] = shares;
              else delete recyclingMix[productId];
              return { modifiers: { ...s.modifiers, recyclingMix } };
            }),
            resetModifiers: () => set({ modifiers: DEFAULT_ZONE_MODIFIERS }),
            setProductDisplayMode: (mode: "icons" | "names") => {
              set({ productDisplayMode: mode });
            },
            newFactory: (name: string, id?: string, icon?: string, description?: string) => {
              const settings = get();
              if (!id) id = factoryIdFromName(name);

              if (settings.factories.some(f => f.id === id)) {
                id = id + "-" + (new Date().getTime()).toString().slice(-4);
              }
              set({
                factories: [...settings.factories, {
                  id: id,
                  name: name.trim(),
                  order: settings.factories.length,
                  icon,
                  description
                }]
              });

              return id;
            },
            renameFactory: (id: string, newName: string) => {
              const settings = get();
              const factory = settings.factories.find(f => f.id === id);
              if (!factory) throw new Error("Factory not found");
              if (settings.factories.some(f => f.name === newName && f.id !== id)) {
                alert("Factory with this name already exists.");
                return;
              }
              factory.name = newName;
              set({
                factories: [...settings.factories]
              });
            },
            updateFactory: (id: string, updates: { name?: string; icon?: string; description?: string }) => {
              const settings = get();
              const factory = settings.factories.find(f => f.id === id);
              if (!factory) throw new Error("Factory not found");
              if (updates.name !== undefined && updates.name !== factory.name) {
                if (settings.factories.some(f => f.name === updates.name && f.id !== id)) {
                  alert("Factory with this name already exists.");
                  return;
                }
                factory.name = updates.name;
              }
              factory.icon = updates.icon;
              factory.description = updates.description;
              set({
                factories: [...settings.factories]
              });
            },
            reorderFactories: (orderedIds: string[]) => {
              const settings = get();
              const orderMap = new Map(orderedIds.map((id, i) => [id, i]));
              set({
                factories: settings.factories.map(f => ({
                  ...f,
                  order: orderMap.get(f.id) ?? f.order,
                })),
              });
            },
            removeFactory: (id: string) => {
              const settings = get();
              const filteredFactories = settings.factories.filter(f => f.id !== id);
              // lastFactory is per-tab view state; only this tab's copy can be cleared here
              clearLastFactory(settings.id, id);
              set({ factories: filteredFactories });
            }
          })
        ),
        {
          name: "current-state",
          storage: {
            getItem: async (name) => {
              if (!idb) return null;
              const db = await idb;
              if (isZoneDeleted(idb)) return null;
              const str = await db.get(zoneObjectStore, name);
              if (!str) return null;
              return JSON.parse(str, hydration.reviver);
            },
            setItem: async (name, newValue: StorageValue<ProductionZoneStoreData>) => {
              if (!idb) return;
              const str = JSON.stringify(newValue, hydration.replacer);
              const db = await idb;
              if (isZoneDeleted(idb)) return;
              return db.put(zoneObjectStore, str, name);
            },
            removeItem: async (name) => {
              if (!idb) return;
              return (await idb).delete(zoneObjectStore, name);
            }
          },
          version: 5,
          migrate: (persistedState: unknown, currentVersion: number) => {
            if (!persistedState || !('factories' in (persistedState as ProductionZoneStoreData))) {
              console.log("No persisted state found, or invalid, something is weird in migrate.");
              return persistedState as ProductionZoneStoreData;
            }
            const newState = persistedState as ProductionZoneStoreData;

            if (currentVersion === 1) {
              newState.weights = {
                infrastructure: new Map<string, number>(),
                products: new Map<ProductId, number>(),
                base: "early",
              };
              console.log("Migrated ProductionZone_settings from version 1 to include weights", newState);
            }

            if (currentVersion <= 2) {
              newState.modifiers = DEFAULT_ZONE_MODIFIERS;
              console.log("Migrated ProductionZone_settings to version 3: added modifiers", newState);
            }

            if (currentVersion <= 3) {
              newState.modifiers = { ...DEFAULT_ZONE_MODIFIERS, ...newState.modifiers };
              console.log("Migrated ProductionZone_settings to version 4: filled missing modifier defaults", newState);
            }

            // v4 -> v5: lastFactory moved to sessionStorage (see viewState.ts), so drop it
            // from the shared state rather than leaving it to be re-persisted forever.
            if (currentVersion <= 4) {
              delete (newState as unknown as Record<string, unknown>).lastFactory;
            }

            return newState;
          }
        })
    )
  );
}
