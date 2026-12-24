import ArchiveBrowser from "./ArchiveBrowser";
import type { ArchivedFactoryMetadata } from "~/context/factoryArchive";
import type { FactoryBackupMetadata } from "~/context/factoryBackup";
import { ProductionZoneContext, type ProductionZoneContextType } from "~/context/ZoneContext";

const archives: ArchivedFactoryMetadata[] = [
  { id: "glass", name: "Glass", archivedAt: Date.UTC(2026, 9, 3, 18, 30), nodeCount: 12, edgeCount: 15, goalCount: 2, description: "Replaced by the big one" },
];
const backups: FactoryBackupMetadata[] = [
  { key: "steel@v0", factoryId: "steel", name: "Steel", icon: "/assets/products/steel.png", backedUpAt: Date.UTC(2026, 10, 15, 12), fromVersion: 0, toVersion: 1 },
  { key: "power@v0", factoryId: "power", name: "A nuclear power plant with a name too long to fit on one line of the list", backedUpAt: Date.UTC(2026, 10, 14, 9), fromVersion: 0, toVersion: 1 },
];

/** The browser on a made-up zone, so nothing is read from or written to IndexedDB. */
const browser = (zone: Partial<ProductionZoneContextType>) => (
  <ProductionZoneContext.Provider value={{
    listArchivedFactories: async () => archives,
    listBackups: async () => backups,
    getBackup: async (key: string) => ({ ...backups.find(b => b.key === key)!, original: "{}" }),
    restoreBackup: async () => { throw new Error("Not in Cosmos"); },
    deleteBackup: async () => { },
    ...zone,
  } as ProductionZoneContextType}>
    <ArchiveBrowser isOpen onClose={() => { }} />
  </ProductionZoneContext.Provider>
);

export default {
  "Archived factories and backups": () => browser({}),
  "Backups only": () => browser({ listArchivedFactories: async () => [] }),
  "Backups can't be read": () => browser({ listBackups: async () => { throw new Error("Database error"); } }),
  "Empty": () => browser({ listArchivedFactories: async () => [], listBackups: async () => [] }),
};
