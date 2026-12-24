import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useRef, useState } from 'react';
import { useFixtureInput, useFixtureSelect } from 'react-cosmos/client';
import { loadData, type ProductId, type RecipeId } from '../loadJsonData';
import type { RecipeNodeViewProps } from './RecipeNodeView';
import RecipeNodeView from './RecipeNodeView';
import type { HighlightNone, HighlightProduct } from '../../../context/store';
import { DEFAULT_ZONE_MODIFIERS } from '../../../context/zoneModifiers';

const { recipes } = loadData();

const createFixture = (
  recipeIdStart: string,
  width: number,
  propsOverrides?: Partial<RecipeNodeViewProps>,
  /** Simulate React Flow's mid-drag "connecting to this handle" state. */
  connectSim?: { index?: number; valid?: boolean },
) => {
  const [flipped, setFlipped] = useState(false);
  const [removed, setRemoved] = useState(false);
  const zoomLevel = useFixtureInput('Zoom Level', 0)[0] as 0 | 1 | 2 | 3;
  const [runCount] = useFixtureInput('Run Count', 1);
  const selectedRecipeId = useFixtureSelect('Recipe ID', {
    options:  recipes.keys().toArray(),
    defaultValue: recipeIdStart
  })[0];

  // Live tier switching: clicking the up/down buttons swaps the recipe in place.
  // Reset the override whenever a different recipe is picked from the dropdown.
  const [tierOverride, setTierOverride] = useState<RecipeId | null>(null);
  useEffect(() => { setTierOverride(null); }, [selectedRecipeId]);
  const recipeId = tierOverride ?? selectedRecipeId;

  const recipe = recipes.get(recipeId as RecipeId);
  if (!recipe) throw new Error(`Recipe ${recipeId} not found`);

  const upRecipe = recipe.tierUp ? recipes.get(recipe.tierUp) : undefined;
  const downRecipe = recipe.tierDown ? recipes.get(recipe.tierDown) : undefined;

  const highlightMode = useFixtureInput('Highlight', false)[0];
  let highlight: HighlightProduct | HighlightNone = {
    mode: "none"
  };
  const scaleVal = useFixtureInput('Zoom Scale', 1)[0];

  const highlightProduct: HighlightProduct = {
    mode: "product",
    productId: useFixtureSelect('Highlight Product ID', {
      options: [...recipe.inputs.map(i => i.product.id), ...recipe.outputs.map(o => o.product.id)],
    })[0],
    options: {
      connected: useFixtureInput('Highlight Connected', true)[0],
      unconnected: useFixtureInput('Highlight Unconnected', true)[0],
      inputs: useFixtureInput('Highlight Inputs', true)[0],
      outputs: useFixtureInput('Highlight Outputs', true)[0],
      edges: useFixtureInput('Highlight Edges', true)[0],
    }
  }

  if (highlightMode) {
    highlight = highlightProduct;
  }
  const connectedInputs = new Array(10).fill(false).map((_, i) => useFixtureInput(`Input ${i + 1} Connected`, false)[0]);
  const connectedOutputs = new Array(10).fill(false).map((_, i) => useFixtureInput(`Output ${i + 1} Connected`, false)[0]);

  const inputEdges = new Map<ProductId, boolean>();
  const outputEdges = new Map<ProductId, boolean>();
  for (const [i, {product}] of recipe.inputs.entries()) {
    inputEdges.set(product.id, connectedInputs[i]);
  }
  for (const [i, {product}] of recipe.outputs.entries()) {
    outputEdges.set(product.id, connectedOutputs[i]);
  }

  // Simulate React Flow's mid-drag connection state. React Flow toggles
  // `connectingto` on the handle a connection is snapped to and adds `valid`
  // when the connection would be accepted; both only exist during a real drag.
  // We apply them directly to a handle's DOM so the connecting-target highlight
  // (.handle.connectingto / .valid in nodes.css) can be reviewed in Cosmos.
  const containerRef = useRef<HTMLDivElement>(null);
  const simulateConnecting = useFixtureInput('Simulate Connection Hover', !!connectSim)[0];
  const connectIndex = useFixtureInput('Connection Handle Index', connectSim?.index ?? 0)[0];
  const connectValid = useFixtureInput('Connection Valid', connectSim?.valid ?? true)[0];
  useEffect(() => {
    const handles = containerRef.current?.querySelectorAll<HTMLElement>('.react-flow__handle');
    if (!handles) return;
    handles.forEach(h => h.classList.remove('connectingto', 'valid'));
    const target = handles[connectIndex];
    if (simulateConnecting && target) {
      target.classList.add('connectingto');
      if (connectValid) target.classList.add('valid');
    }
  });

  return <ReactFlowProvider>
    <div ref={containerRef} style={{ background: '#1a1a1a', padding: '20px', resize: 'both', overflow: 'auto'
      , width: `${width}px`,
      transform: `scale(${scaleVal})`,

    }}>
      {removed && <h2>Removed</h2>}      
      <RecipeNodeView {...{
          recipe,
          inputEdges,
          outputEdges,
          solution: { solved: propsOverrides?.solution?.solved ?? true, runCount },
          
          ltr: !flipped,
          zoomLevel,
          onFlip: () => setFlipped(!flipped),
          onRemove: () => setRemoved(true),
          highlight,
          modifiers: DEFAULT_ZONE_MODIFIERS,
          canUpgrade: !!upRecipe,
          canDowngrade: !!downRecipe,
          onUpgrade: () => upRecipe && setTierOverride(upRecipe.id),
          onDowngrade: () => downRecipe && setTierOverride(downRecipe.id),
          ...propsOverrides
        }} />
    </div>
  </ReactFlowProvider>
};


export default {
  'Basic - Power Generator': () => createFixture('PowerGeneratorT2@PowerGeneratorT2', 500),
  
  'Basic - Fast Breeder Reactor': () => createFixture('FastBreederReactorEnrichment2@FastBreederReactor', 500),

  'State - Unsolved Solution': () => createFixture('TurbineHighPressT2@TurbineHighPressT2',  500, {
    solution: { solved: false }
  }),

  'Complex - Turbine High Press': () => createFixture('TurbineHighPressT2@TurbineHighPressT2', 500, {
    solution: { solved: true, runCount: 3.5 }
  }),

  'Complex - Microchip line II': () => createFixture('Microchips@MicrochipLineT2', 500),

  // Tier switching. The first two are live — click the chevrons to swap tiers.
  // The last forces both buttons on to check the header layout (title stays
  // centered, node widens to fit).
  'Tiers - Live (top, downgrade only)': () => createFixture('TurbineHighPressT2@TurbineHighPressT2', 500),
  'Tiers - Live (bottom, upgrade only)': () => createFixture('TurbineHighPress@TurbineHighPress', 500),
  'Tiers - Both buttons (layout)': () => createFixture('TurbineHighPressT2@TurbineHighPressT2', 500, {
    canUpgrade: true,
    canDowngrade: true,
  }),

  'Balancer - Water': () => createFixture('Balancer_Product_Water', 400),

  // Simulates the connecting-target highlight (React Flow's mid-drag
  // `connectingto`/`valid` classes). Toggle "Connection Valid" and
  // "Connection Handle Index" in the controls panel to explore variants.
  'Hover - Connecting Target': () => createFixture('TurbineHighPressT2@TurbineHighPressT2', 500, undefined, { index: 0, valid: true }),
};
