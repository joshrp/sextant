import type { SkippedFactory } from "~/types/bulkOperations";
import EmptyStateCard from "./EmptyStateCard";

/**
 * Covers the factory canvas when the saved factory couldn't be loaded, e.g. it was saved by a newer
 * version of the calculator. Nothing can be edited, and nothing is saved while it's shown.
 */
export function LoadErrorOverlay({ message, onReload }: { message: string; onReload: () => void }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center z-20 bg-zinc-950/90">
      <div className="rounded bg-zinc-950">
        <EmptyStateCard variant="centered" text={message} action={{ label: "Reload", onClick: onReload }} />
      </div>
    </div>
  );
}

/** Tells the player which factories are missing from the export list, and why. `zones` are the names of zones that couldn't be read. */
export function SkippedFactoriesNotice({ factories, zones = [] }: { factories: (SkippedFactory & { zoneName: string })[]; zones?: string[] }) {
  if (factories.length === 0 && zones.length === 0) return null;
  const list = (reason: SkippedFactory["reason"]) =>
    factories.filter(f => f.reason === reason).map(f => `${f.name} (${f.zoneName})`).join(", ");
  const newer = list("newer");
  const unreadable = list("unreadable");

  return (
    <div role="status" className="p-3 rounded border border-yellow-500/40 bg-zinc-900/95 text-sm text-yellow-300 space-y-1">
      <p>Some factories can&apos;t be exported and are not in the list below.</p>
      {newer && <p>Saved by a newer version of the calculator: {newer}</p>}
      {unreadable && <p>Couldn&apos;t be read: {unreadable}</p>}
      {zones.length > 0 && <p>Whole zones that couldn&apos;t be read, with every factory in them: {zones.join(", ")}</p>}
    </div>
  );
}
