/**
 * Farm node view — visually identical to RecipeNodeView for now.
 * Exists as a separate component to allow farm-specific UI changes
 * (e.g. slot count display, crop type indicators) without touching RecipeNodeView.
 */
import RecipeNodeView, { type RecipeNodeViewProps } from './RecipeNodeView';

export type FarmNodeViewProps = RecipeNodeViewProps;

export default function FarmNodeView(props: FarmNodeViewProps) {
  return <RecipeNodeView {...props} />;
}
