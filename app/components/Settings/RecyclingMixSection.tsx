import { ArrowPathIcon, ChevronRightIcon, QuestionMarkCircleIcon } from '@heroicons/react/24/outline';
import { Link } from 'react-router';
import { useProductionZoneStore } from '~/context/ZoneContext';
import { RECYCLING_MIX_LABEL } from '~/context/zoneModifiers';
import { loadData, type Product, type Recipe } from '~/factory/graph/loadJsonData';
import type { RecyclingOption } from '~/factory/graph/recyclableContent';
import { recyclablesMaterialToProductName, type RecyclableContent, type RecyclablesMaterial } from '~/factory/graph/recyclables';
import { affectedBy, recyclingChoices, type RecyclingChoice } from '~/factory/graph/recyclingMix';
import { formatNumber, machineIcon, productIcon } from '~/uiUtils';

const { products, recipes } = loadData();

/** The settings: products made by recipes that recycle differently, from the game data. */
const choices = recyclingChoices();

const scrapProducts = new Map(
  (Object.entries(recyclablesMaterialToProductName) as [RecyclablesMaterial, string][])
    .map(([material, name]) => [material, [...products.values()].find(p => p.name === name)]),
);

/** The slowest tier of an option's recipe: the smallest numbers, the easiest to read. */
const baseRecipe = (option: RecyclingOption): Recipe | undefined => {
  const tiers = option.recipes.map(id => recipes.get(id)).filter(r => r !== undefined);
  return tiers.find(r => !r.tierDown) ?? tiers[0];
};

/** Up to 3 decimals: content like 1.25 or 0.167 matters to the choice. */
const amount = (qty: number) => String(Math.round(qty * 1000) / 1000);

/**
 * Short names for a product's options, by what sets each apart: the inputs and other outputs the
 * others don't all have ("from Spent fuel + Salt → Blanket fuel"), or else the machine ("Microchip
 * machine II").
 */
function optionLabels(options: RecyclingOption[]): Map<string, string> {
  const withRecipe = options.map(o => ({ id: o.id, recipe: baseRecipe(o) }));
  const inAll = (side: 'inputs' | 'outputs', productId: string) =>
    withRecipe.every(o => o.recipe?.[side].some(i => i.product.id === productId));
  const distinct = (recipe: Recipe | undefined, side: 'inputs' | 'outputs') =>
    recipe?.[side].filter(i => !inAll(side, i.product.id)).map(i => i.product.name) ?? [];
  const labels = withRecipe.map(({ id, recipe }) => {
    const inputs = distinct(recipe, 'inputs');
    const outputs = distinct(recipe, 'outputs');
    if (!inputs.length) return { id, label: recipe?.machine.name ?? id };
    return { id, label: `from ${inputs.join(' + ')}${outputs.length ? ` → ${outputs.join(' + ')}` : ''}` };
  });
  return new Map(labels.map(({ id, label }) => [id, label]));
}

/** An icon in a fixed square, centred on the line of text it sits in. */
function Icon({ src, size = 'w-5 h-5' }: { src: string; size?: string }) {
  return <img src={src} alt="" className={`${size} object-contain shrink-0`} />;
}

/** Scrap icons and amounts, e.g. [iron scrap] 1.25. */
function ContentList({ content }: { content: RecyclableContent }) {
  const entries = Object.entries(content) as [RecyclablesMaterial, number][];
  if (entries.length === 0) return <span className="text-gray-500">nothing</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {entries.map(([material, qty]) => {
        const scrap = scrapProducts.get(material);
        return (
          <span key={material} className="inline-flex items-center gap-1">
            {scrap && <Icon src={productIcon(scrap.icon)} />}
            <span className="text-gray-200">{amount(qty)}</span>
            <span>{scrap?.name ?? material}</span>
          </span>
        );
      })}
    </span>
  );
}

/** A recipe written out: [machine] Machine: 5 [Iron] → 4 [Mechanical parts]. */
function RecipeLine({ recipe }: { recipe: Recipe }) {
  const items = (list: Recipe['inputs']) => list.map((item, i) => (
    <span key={item.product.id} className="inline-flex items-center gap-1">
      {i > 0 && <span className="text-gray-500 mr-1">+</span>}
      <span className="text-gray-200">{formatNumber(item.quantity, '')}</span>
      <Icon src={productIcon(item.product.icon)} />
      <span>{item.product.name}</span>
    </span>
  ));
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-gray-400">
      <span className="inline-flex items-center gap-1 text-gray-300">
        <Icon src={machineIcon(recipe.machine)} />
        {recipe.machine.name}:
      </span>
      {items(recipe.inputs)}
      <span className="text-gray-500">→</span>
      {items(recipe.outputs)}
    </div>
  );
}

/** One product made one way: what it's made from and what it recycles into. */
type OptionEntry = { product: Product; option: RecyclingOption };

/** One way of making the choice's products, with its share of the mix. */
function OptionCard({ entries, share, total, onChange }: {
  entries: OptionEntry[];
  share: number;
  total: number;
  onChange: (value: number) => void;
}) {
  const percent = total > 0 ? Math.round(share / total * 1000) / 10 : 0;
  const first = entries[0];
  const name = entries.map(e => e.product.name).join(' and ');
  const machine = baseRecipe(first.option)?.machine.name ?? first.option.id;
  return (
    <div className={`rounded border p-3 flex flex-col gap-2 ${share > 0 ? 'border-blue-700/70 bg-blue-950/20' : 'border-gray-700'}`}
      data-testid={`recycling-mix-option-${first.option.id}`}>
      {entries.map(({ product, option }) => {
        const recipe = baseRecipe(option);
        return (
          <div key={product.id} className="flex flex-col gap-1">
            {recipe ? <RecipeLine recipe={recipe} /> : <div className="text-xs text-gray-400">{option.id}</div>}
            <div className="text-xs leading-5 text-gray-400 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{entries.length > 1 ? `One ${product.name.toLowerCase()} made this way recycles into` : 'One made this way recycles into'}</span>
              <ContentList content={option.content} />
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.min(share, 100)}
          onChange={e => onChange(parseFloat(e.target.value))}
          aria-label={`Share of ${name} made by ${machine}`}
          className="flex-1 accent-blue-500"
        />
        <input
          type="number"
          min={0}
          step={5}
          value={share}
          onChange={e => {
            const value = parseFloat(e.target.value);
            if (!isNaN(value) && value >= 0) onChange(value);
          }}
          aria-label={`${name} made by ${machine} (%)`}
          className="w-16 text-right text-sm bg-gray-900 border border-gray-600 rounded px-2 py-0.5 text-white focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400/30"
        />
        <span className="text-xs text-gray-400 w-24 select-none">
          {total !== 100 && total > 0 ? `= ${percent}% of total` : '%'}
        </span>
      </div>
    </div>
  );
}

/**
 * One setting: how the zone makes one product, or several products made on the same machines. The
 * shares are stored for each product, the same for all of them.
 */
function ChoicePanel({ choice }: { choice: RecyclingChoice }) {
  const choiceProducts = choice.products.map(id => products.get(id)!);
  const first = choiceProducts[0];
  const optionsOf = (product: Product) => new Map(product.recyclingOptions!.map(o => [o.id, o]));
  // Option i, for each product
  const entries: OptionEntry[][] = choice.options.map(ids =>
    ids.map((id, p) => ({ product: choiceProducts[p], option: optionsOf(choiceProducts[p]).get(id)! })));
  const labels = optionLabels(first.recyclingOptions!);
  const mix = useProductionZoneStore(state => state.modifiers.recyclingMix);
  const setRecyclingMix = useProductionZoneStore(state => state.setRecyclingMix);
  // Shown from the first product's shares: the panel sets them for all
  const shares = mix?.[first.id];
  const firstIds = choice.options.map(ids => ids[0]);

  // Without shares the first option, the one with the least content, is used
  const isDefault = !shares || !firstIds.some(id => (shares[id] ?? 0) > 0);
  const shareAt = (i: number) => isDefault ? (i === 0 ? 100 : 0) : (shares[firstIds[i]] ?? 0);
  const total = firstIds.reduce((t, _, i) => t + shareAt(i), 0);
  // What one of the product holds with these shares, as the tracer mixes options
  const mixedContent = (p: number): RecyclableContent => {
    const result: RecyclableContent = {};
    entries.forEach((optionEntries, i) => {
      for (const [material, qty] of Object.entries(optionEntries[p].option.content) as [RecyclablesMaterial, number][])
        result[material] = (result[material] ?? 0) + qty * shareAt(i) / total;
    });
    return result;
  };
  const affected = [...new Set(choice.products.flatMap(id => affectedBy(id)))]
    .map(id => products.get(id)).filter(p => p !== undefined);
  const name = choiceProducts.map(p => p.name.toLowerCase()).join(' and ');

  const setShare = (index: number, value: number) => choice.products.forEach((id, p) =>
    setRecyclingMix(id, Object.fromEntries(choice.options.map((ids, i) => [ids[p], i === index ? value : shareAt(i)]))));
  const reset = () => choice.products.forEach(id => setRecyclingMix(id, undefined));

  return (
    <details className={`group rounded-lg border ${isDefault ? 'border-gray-700' : 'border-blue-800 bg-blue-950/10'}`}
      data-testid={`recycling-mix-${first.id}`}>
      <summary className="flex items-start gap-3 p-4 cursor-pointer list-none select-none">
        <ChevronRightIcon className="w-4 h-4 mt-2 shrink-0 text-gray-500 transition-transform group-open:rotate-90" />
        <span className="flex shrink-0">
          {choiceProducts.map((p, i) => (
            <span key={p.id} className={i > 0 ? '-ml-3' : ''}><Icon src={productIcon(p.icon)} size="w-8 h-8" /></span>
          ))}
        </span>
        <div className="flex-1">
          <h4 className={`min-h-8 flex items-center text-sm ${isDefault ? 'text-gray-200' : 'text-blue-200'} font-medium`}>
            How do you make your {name}?
          </h4>
          <p className="text-xs text-gray-300" data-testid="recycling-mix-summary">
            {firstIds.map((id, i) => ({ id, share: shareAt(i) })).filter(o => o.share > 0)
              .map(o => `${Math.round(o.share / total * 100)}% ${labels.get(o.id)}`).join(' · ')}
            {isDefault && <span className="text-gray-500"> (default)</span>}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-gray-400">
            <span>Changes the scrap you get back from:</span>
            {affected.map((p, i) => (
              <span key={p.id} className="inline-flex items-center gap-1">
                <Icon src={productIcon(p.icon)} size="w-4 h-4" />
                {p.name}{i < affected.length - 1 ? ',' : ''}
              </span>
            ))}
          </div>
        </div>
        <button
          onClick={e => { e.preventDefault(); reset(); }}
          title={isDefault ? 'Already at default' : `Reset ${name} to default`}
          aria-label={isDefault ? `${name} is already at default` : `Reset ${name} to default`}
          disabled={isDefault}
          className="mt-2 shrink-0 text-gray-600 hover:text-gray-300 disabled:opacity-0 disabled:pointer-events-none cursor-pointer transition-colors"
        >
          <ArrowPathIcon className="w-4 h-4" />
        </button>
      </summary>

      <div className="px-4 pb-4 flex flex-col gap-2">
        {entries.map((optionEntries, i) => (
          <OptionCard key={firstIds[i]} entries={optionEntries} share={shareAt(i)} total={total}
            onChange={value => setShare(i, value)} />
        ))}
      </div>

      <div className="px-4 pb-4 flex flex-col gap-1">
        {choiceProducts.map((product, p) => (
          <div key={product.id} className="text-xs leading-5 text-gray-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{choiceProducts.length > 1 ? `With this mix, one ${product.name.toLowerCase()} recycles into` : 'With this mix, one recycles into'}</span>
            <ContentList content={mixedContent(p)} />
            <span className="text-gray-500">(before recycling efficiency)</span>
          </div>
        ))}
        {isDefault && <div className="text-xs leading-5 text-gray-500">Default: the way that gives the least scrap.</div>}
      </div>
    </details>
  );
}

/**
 * For products made several ways that recycle into different scrap, how much of each way the zone
 * uses. The choices come from the game data (`ProductBase.recyclingOptions`).
 */
export default function RecyclingMixSection() {
  if (choices.length === 0) return null;
  return (
    <div className="mt-2 mb-4" data-testid="recycling-mix">
      <div className="flex items-center gap-2">
        <h3 className="text-sm text-gray-300">{RECYCLING_MIX_LABEL}</h3>
        <Link to="../help?topic=recycling" title="How recycling works" className="text-gray-400 hover:text-white">
          <QuestionMarkCircleIcon className="w-4 h-4" />
        </Link>
      </div>
      <p className="text-xs text-gray-500 mt-1 mb-3 leading-snug">
        A few products recycle into different scrap depending on how they were made. The game mixes
        everything your island makes, so tell it roughly how much you make each way. If you only use
        one way, put it at 100%.
      </p>
      <div className="flex flex-col gap-4">
        {choices.map(choice => <ChoicePanel key={choice.products[0]} choice={choice} />)}
      </div>
    </div>
  );
}
