import { useEffect } from 'react';
import { getRouterWrapper, getZoneWrapper } from '~/test/helpers/renderHelpers';
import { useProductionZoneStore } from '~/context/ZoneContext';
import { PlannerProvider } from '~/context/PlannerProvider';
import ZoneModifiersPane from './ZoneModifiersPane';

// eslint-disable-next-line react-refresh/only-export-components
function SetModifiersHelper() {
  const setModifier = useProductionZoneStore(s => s.setModifier);
  const setRecyclingMix = useProductionZoneStore(s => s.setRecyclingMix);
  useEffect(() => {
    setRecyclingMix('Product_MechanicalParts', {
      'MechPartsSteelAssembly@AssemblyRoboticT2': 75,
      'MechPartsIronAssembly@AssemblyRoboticT2': 25,
    });
    // Set some non-default values so the "modified" state is visible
    setModifier('recyclingEfficiency', 0.75);
    setModifier('foodConsumption', 0.70);
    setModifier('maintenanceConsumption', 0.85);
    setModifier('contractProfitability', 1.20);
  }, [setModifier, setRecyclingMix]);
  return null;
}

// eslint-disable-next-line react-refresh/only-export-components
function ModifiedWrapper() {
  return (
    <>
      <SetModifiersHelper />
      <ZoneModifiersPane />
    </>
  );
}

// The pane's header reads the zone's icon from the planner
const paneContainer = (children: React.ReactElement) => (
  <PlannerProvider>
    <div style={{ background: '#111827', padding: '24px', maxWidth: '600px' }}>
      {children}
    </div>
  </PlannerProvider>
);

export default {
  'Default (all at defaults)': () =>
    getRouterWrapper(
      getZoneWrapper(
        paneContainer(<ZoneModifiersPane />),
        { zoneId: 'modifiers-fixture-default', zoneName: 'Iron Production' }
      )
    ),

  'Modified (some values changed)': () =>
    getRouterWrapper(
      getZoneWrapper(
        paneContainer(<ModifiedWrapper />),
        { zoneId: 'modifiers-fixture-modified', zoneName: 'Advanced Materials' }
      )
    ),
};
