import { ExclamationTriangleIcon } from '@heroicons/react/24/solid';
import type { BulkImportData } from '~/factory/importexport/importexport';

/** What the import will leave out: factories that couldn't be read, and recipes removed from the game. */
export function ImportDataWarnings({ importData }: { importData: BulkImportData }) {
  const withRemoved = importData.factories.filter(f => f.removedRecipes && f.removedRecipes.length > 0);
  const failed = importData.failed ?? [];
  if (withRemoved.length === 0 && failed.length === 0) return null;

  return (
    <div className="p-3 rounded bg-yellow-500/10 text-sm text-yellow-300 space-y-2">
      {failed.length > 0 && (
        <div>
          <ExclamationTriangleIcon className="w-4 h-4 inline mr-1" />
          {failed.length === 1 ? "1 factory couldn't be read" : `${failed.length} factories couldn't be read`} and won&apos;t be imported:
          <ul className="list-disc ml-6 mt-1">
            {failed.map(f => <li key={f.index}>{f.name ?? `Factory ${f.index + 1}`}: {f.error}</li>)}
          </ul>
        </div>
      )}
      {withRemoved.length > 0 && (
        <div>
          <ExclamationTriangleIcon className="w-4 h-4 inline mr-1" />
          Some recipes are no longer in the game and will be removed:
          <ul className="list-disc ml-6 mt-1">
            {withRemoved.map((f, i) => <li key={i}>{f.name}: {f.removedRecipes!.join(", ")}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
