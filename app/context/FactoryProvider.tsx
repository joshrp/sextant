import { useRef, type ReactNode } from "react";
import { FactoryContext } from "./FactoryContext";
import type { ProductionZoneStoreData } from "./ZoneStore";
import Store, { type FactoryStore, type GetZoneModifiers } from "./store";
import type { IDB } from "./idb";
import { getCachedFactoryStore, setCachedFactoryStore } from "./factoryCache";

interface FactoryProviderProps {
  idb: IDB;
  zoneId: string;
  children: ReactNode;
  id: string;
  name: string;
  weights: ProductionZoneStoreData["weights"];
  getZoneModifiers: GetZoneModifiers;
}

export const FactoryProvider = ({ children, idb, id = "default-factory", zoneId, name, weights, getZoneModifiers }: FactoryProviderProps) => {
  const storeRef = useRef<FactoryStore | null>(null);
  const cached = getCachedFactoryStore(zoneId, id);
  if (cached) {
    storeRef.current = cached;
    storeRef.current.Graph.getState().setBaseWeights(weights);
  } else {
    storeRef.current = Store(idb, { id, name }, getZoneModifiers);
    storeRef.current?.Graph.persist.onFinishHydration(state => state.setBaseWeights(weights));
    setCachedFactoryStore(zoneId, id, storeRef.current);
  }

  return (
    <FactoryContext.Provider value={{ 
      store: storeRef.current?.Graph, 
      historical: storeRef.current?.Historical,
      id, name
    }}>
      {children}
    </FactoryContext.Provider>
  );
};
