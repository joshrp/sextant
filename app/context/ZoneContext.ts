import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { ProductionZoneStore, ProductionZoneStoreData } from "./ZoneStore";
import type { GraphCoreData, GraphImportData } from "~/context/store";
import type { IDB } from "./idb";
import type { ArchivedFactoryMetadata } from "./factoryArchive";
import type { FactoryBackup, FactoryBackupMetadata } from "./factoryBackup";

export type ProductionZoneContextType = {
  store: ProductionZoneStore;
  idb: IDB;
  id: string;
  name: string;
  importFactory(data: GraphImportData): void;
  archiveFactory(factoryId: string, factoryData: GraphCoreData): Promise<ArchivedFactoryMetadata>;
  restoreFactory(archiveId: string): Promise<string>;
  deleteFactory(factoryId: string): Promise<void>;
  listArchivedFactories(): Promise<ArchivedFactoryMetadata[]>;
  deleteArchivedFactory(archiveId: string): Promise<void>;
  listBackups(): Promise<FactoryBackupMetadata[]>;
  getBackup(key: string): Promise<FactoryBackup>;
  /** Restores a backup as a new factory, leaving the current one alone. Returns the new factory's ID. */
  restoreBackup(key: string): Promise<string>;
  deleteBackup(key: string): Promise<void>;
};

export const ProductionZoneContext = createContext<ProductionZoneContextType | undefined>(undefined);

export default function useProductionZone() {
  const context = useContext(ProductionZoneContext);
  if (!context) {
    throw new Error("useProductionZone must be used within a ProductionZoneProvider");
  }
  return context;
};

export function useProductionZoneStore<U>(selector: (state: ProductionZoneStoreData) => U): U {
  return useStore(useProductionZone().store, selector);
}
