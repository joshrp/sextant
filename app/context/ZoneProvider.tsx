import { useRef, type ReactNode } from "react";
import { ProductionZoneContext } from "./ZoneContext";
import type { GraphCoreData, GraphImportData } from "~/context/store";
import FactoryStore, { parseSavedFactory } from "./store";
import { addFactory } from "./addFactory";
import { clearCachedFactoryStore, closeCachedFactoryStore } from "./factoryCache";
import { getIdb, deleteFactoryFromIdb, isZoneDeleted, type IDB } from "./idb";
import {
  archiveFactory as archiveFactoryToIdb,
  listArchivedFactories as listArchivedFactoriesFromIdb,
  restoreArchivedFactory as restoreArchivedFactoryFromIdb,
  deleteArchivedFactory as deleteArchivedFactoryFromIdb,
} from "./factoryArchive";
import { deleteFactoryBackup, getFactoryBackup, listFactoryBackups } from "./factoryBackup";
import { getCachedZoneStore, setCachedZoneStore } from "./zoneCache";
import { factoryIdFromName, unusedFactoryId } from "./utils";
import hydration from "~/hydration";
import { createZoneStore } from "./ZoneStore";
import type { ProductionZoneStore } from "./ZoneStore";
import { DEFAULT_ZONE_MODIFIERS } from "./zoneModifiers";
export type { ProductionZoneStore, ProductionZoneStoreData } from "./ZoneStore";

export const ProductionZoneProvider = ({ zoneId, zoneName, children }: { zoneId: string, zoneName: string, children: ReactNode }) => {
  const storeRef = useRef<ProductionZoneStore | null>(null);
  const idbRef = useRef<IDB | null>(null);

  const cached = getCachedZoneStore(zoneId);
  if (cached) {
    console.log("Reusing cached store for zone", zoneId);
    storeRef.current = cached.store;
    idbRef.current = cached.idb;
  } else {
    console.log("Production Zone Store initialized for", zoneId);
    idbRef.current = getIdb(zoneId);
    storeRef.current = createZoneStore(idbRef.current!, { id: zoneId, name: zoneName });
    setCachedZoneStore(zoneId, storeRef.current, idbRef.current!);
  }

  return (
    <ProductionZoneContext.Provider value={{
      idb: idbRef.current!,
      store: storeRef.current,
      id: zoneId,
      name: zoneName,
      // Import a factory by creating a new Zuhstand store for it, and running the import there.
      // If that works, add it to the list of factories in this zone.
      importFactory: (data: GraphImportData) => {
        if (!storeRef.current) return;
        if (!idbRef.current) return;

        const id = factoryIdFromName(data.name);
        if (storeRef.current?.getState().factories.find(f => f.id === id))
          throw new Error("Factory with this ID already exists: " + id);

        const getZoneModifiers = () => storeRef.current?.getState().modifiers ?? DEFAULT_ZONE_MODIFIERS;

        const newStore = FactoryStore(idbRef.current!, { id, name: data.name }, getZoneModifiers)
        newStore.Graph.getState().importData(data);

        storeRef.current.getState().newFactory(data.name, id);
      },

      // Archive a factory: minify, compress, and store in archive DB
      archiveFactory: async (factoryId: string, factoryData: GraphCoreData) => {
        if (!storeRef.current) throw new Error("Store not initialized");
        if (!idbRef.current) throw new Error("IDB not initialized");

        const factory = storeRef.current.getState().factories.find(f => f.id === factoryId);
        if (!factory) throw new Error("Factory not found: " + factoryId);

        // Archiving is followed by deleting the save, so refuse if it isn't one we can read,
        // e.g. another tab running a newer version has saved it since
        const saved = await (await idbRef.current).get("factories", factoryId);
        if (saved) parseSavedFactory(saved);

        return archiveFactoryToIdb(idbRef.current, factoryData, zoneName, {
          id: factory.id,
          icon: factory.icon,
          description: factory.description,
        });
      },

      // Restore a factory from archive
      restoreFactory: async (archiveId: string) => {
        if (!storeRef.current) throw new Error("Store not initialized");
        if (!idbRef.current) throw new Error("IDB not initialized");

        const data = await restoreArchivedFactoryFromIdb(idbRef.current, archiveId);

        const { id, store } = await addFactory(idbRef.current, zoneId, storeRef.current, data);
        // Waited for, as opening the factory starts another solve, which may not free manifolds and would
        // show "Infeasible" if it finished last. The factory is already listed, so a failure is only logged.
        try {
          await store.Graph.getState().graphUpdateAction();
        } catch (e) {
          console.error("Failed to solve restored factory", id, e);
        }

        return id;
      },

      // Remove factory from active list (does not archive)
      deleteFactory: async (factoryId: string) => {
        if (!storeRef.current) return;
        if (!idbRef.current) return;
        closeCachedFactoryStore(zoneId, factoryId);
        try {
          await deleteFactoryFromIdb(idbRef.current, factoryId);
          storeRef.current.getState().removeFactory(factoryId);
        } finally {
          // Forgotten last, or a render before it's off the list would open it again
          clearCachedFactoryStore(zoneId, factoryId);
        }
      },

      // List all archived factories
      listArchivedFactories: async () => {
        if (!idbRef.current) return [];
        return listArchivedFactoriesFromIdb(idbRef.current);
      },

      // Permanently delete from archive
      deleteArchivedFactory: async (archiveId: string) => {
        if (!idbRef.current) return;
        return deleteArchivedFactoryFromIdb(idbRef.current, archiveId);
      },

      listBackups: async () => {
        if (!idbRef.current) return [];
        return listFactoryBackups(idbRef.current);
      },

      getBackup: async (key: string) => {
        if (!idbRef.current) throw new Error("IDB not initialized");
        return getFactoryBackup(idbRef.current, key);
      },

      restoreBackup: async (key: string) => {
        if (!storeRef.current) throw new Error("Store not initialized");
        if (!idbRef.current) throw new Error("IDB not initialized");
        const idb = idbRef.current;
        const zoneStore = storeRef.current;

        try {
          const backup = await getFactoryBackup(idb, key);
          // Not importData, which would lose manifolds, weights, scoring and viewport
          const { data } = parseSavedFactory(backup.original);

          const factories = zoneStore.getState().factories;
          let name = `${backup.name} (before update)`;
          for (let n = 2; factories.some(f => f.name === name); n++) name = `${backup.name} (before update ${n})`;
          // Other IDs are made from names, which can't give a "~", so nothing created meanwhile can take this one
          const id = await unusedFactoryId(idb, name, factories, "restored~");

          data.state.id = id;
          data.state.name = name;
          // It has the old recipe IDs. Opening the factory builds a new one and solves it
          delete data.state.graph;
          // add fails rather than overwrite a factory
          const db = await idb;
          const tx = db.transaction("factories", "readwrite");
          await Promise.all([tx.store.add(JSON.stringify(data, hydration.replacer), id), tx.done]);

          // The save went with the zone, and a new one with the same name mustn't seem to have it
          if (isZoneDeleted(idb)) throw new Error("The zone was deleted");
          return zoneStore.getState().newFactory(name, id, backup.icon);
        } catch (e) {
          // Its connection is closed, which gives an error that would mean nothing to the player
          if (isZoneDeleted(idb)) throw new Error("The zone was deleted", { cause: e });
          throw e;
        }
      },

      deleteBackup: async (key: string) => {
        if (!idbRef.current) return;
        return deleteFactoryBackup(idbRef.current, key);
      },
    }}>
      {children}
    </ProductionZoneContext.Provider>
  );
};



