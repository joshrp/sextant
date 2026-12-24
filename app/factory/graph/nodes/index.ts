import type { NodeTypes } from "@xyflow/react";
import RecipeNode from "./RecipeNode";
import AnnotationNode from "./AnnotationNodeView";
import type { RecipeId } from "../loadJsonData";
import type { RecipeNodeType } from "../nodeTypes";

export type { CustomNodeType, RecipeNodeType, AnnotationNodeType } from "../nodeTypes";
export { isRecipeNode, isAnnotationNode } from "../nodeTypes";

export const initialNodes = [
  { 
    id: "SteamLpCondensation", 
    type: "recipe-node", 
    position: { x: -250, y: -300 }, 
    data: { type: "recipe", recipeId: "SteamLpCondensation@CoolingTowerT1" as RecipeId } 
  },
  {
    id: "AcidMixMixingT2", 
    type: "recipe-node",
    position: { x: 50, y: 0 },
    data: { type: "recipe", recipeId: "AcidMixMixing@IndustrialMixerT2" as RecipeId },
  },
  { 
    id: "ExhaustFiltering",  
    type: "recipe-node", 
    position: { x: -300, y: 0 }, 
    data: { type: "recipe", recipeId: "ExhaustFiltering@ExhaustScrubber" as RecipeId } 
  },
  {
    id: "TurbineHighPressT2", 
    type: "recipe-node",
    position: { x: -550, y: -350 },
    data: { type: "recipe", recipeId: "TurbineHighPressT2@TurbineHighPressT2" as RecipeId },
  },
] satisfies RecipeNodeType[];

export const nodeTypes = {
  "recipe-node": RecipeNode,
  "annotation-node": AnnotationNode,
} satisfies NodeTypes;
