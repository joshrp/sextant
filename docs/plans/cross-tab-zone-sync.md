# Cross-tab editing: zone and planner broadcast sync

## Problem

`ZoneStore` (factory list, weights, modifiers) and `PlannerStore` (zone list) have the
same blind-write problem as the factory graph store, but locking them is the wrong
answer: a lock would stop you creating a factory in tab B because tab A happens to be
open. Zone-level mutations are rare, user-initiated and one at a time, so they can stay
editable everywhere as long as tabs converge quickly.

## Goal

Zone and planner state remains editable in every tab. After any tab writes, the others
converge without a reload, and without losing the writing tab's changes.

## Design

### Notify, don't broadcast payloads

IndexedDB is already the source of truth and both stores write to it. Broadcasting the
serialised state would duplicate it and invite the two copies to disagree. Instead,
post a bare notification *after* the `put` resolves and let receivers re-read:

```ts
setItem: async (name, newValue) => {
  if (!idb) return;
  const str = JSON.stringify(newValue, hydration.replacer);
  await (await idb).put(zoneObjectStore, str, name);
  if (!applyingRemote) channel.postMessage({ type: "store-updated" });
}
```

Receivers call `store.persist.rehydrate()`. Ordering matters: post after the `put`
resolves, or a receiver can read the previous value and miss the update entirely.

Channels: `coi-zone:${zoneId}` per zone, `coi-planner` global.

### Re-entrancy guard

`persist.rehydrate()` calls `setState`, which triggers `setItem`, which would broadcast,
which would make the original tab rehydrate, and so on. A module-level `applyingRemote`
flag around the rehydrate suppresses both the write and the post. It must be reset in a
`finally` — an exception mid-rehydrate would otherwise wedge the store into a state
where it never persists again.

### Blocker: per-tab view state in shared storage

**This must be fixed before broadcast is switched on.**

`Zone.tsx:45` calls `setLastFactory(selectedFactoryId)` during render.
`home.tsx:35` calls `setLastZone` in an effect. Both are per-tab navigation state
stored in shared persisted state.

With broadcast sync and two tabs in the same zone viewing different factories:

```
A writes lastFactory=1 → broadcast → B rehydrates → B's render writes lastFactory=2
  → broadcast → A rehydrates → A's render writes lastFactory=1 → ...
```

An unbounded loop of IndexedDB writes across both tabs. Note it is not caught by the
re-entrancy guard: each write is a genuine local mutation triggered by that tab's own
render, not by the rehydrate.

**Fix:** move `lastFactory` and `lastZone` out of persisted shared state into
`sessionStorage`, which is already per-tab and is exactly the intended semantics —
"which factory was I last looking at *in this tab*". Both keys are pure UI convenience;
losing them degrades to the existing "first factory by order" fallback in `Zone.tsx:33`.

`sidebarWidth` (`PlannerProvider.tsx:324`) and `lastSettingsTab`
(`PlannerProvider.tsx:322`) move to `sessionStorage` in the same change. They are not
loop hazards — nothing writes them during render — but they are view-level state, not
global preferences: a wide sidebar in the tab you are laying out a factory in should not
resize the tab you have open on a summary, and the settings modal should reopen on the
tab *you* last used *here*. Moving them also cuts the main source of rehydrate churn,
since sidebar drags would otherwise broadcast on every commit.

Do this as a standalone change and verify it before adding any broadcast.

That leaves `productDisplayMode` (`ZoneStore.ts:25`) as the only genuine shared
preference, and it stays in the zone store. After the move, `PlannerStore`'s persisted
state is `zones`, `debugSolver` and `hasCompletedFirstVisit` — all of which are
legitimately global.

Storage keys: one `sessionStorage` entry each, read on first use with the existing
defaults as fallback (`sidebarWidth: 240`, `lastSettingsTab: "weights"`). `sessionStorage`
is unavailable during SSR, so the reads need the same window guard the stores already use.
Note that `sessionStorage` is copied into a duplicated tab, which is the desired
behaviour here — a cloned tab keeps your layout.

### Push zone changes into live factory stores

Zone `weights` and `modifiers` feed factory stores through
`setBaseWeights` (`FactoryProvider.tsx:24,27`) and the `getZoneModifiers` callback.
Those only run at provider mount, so after a remote-driven zone rehydrate the cached
factory stores hold stale weights and a stale solution.

`ZoneStore` already wraps with `subscribeWithSelector` (`ZoneStore.ts:46`), so subscribe
to `weights`/`modifiers` and call `setBaseWeights` on the active factory store;
`setBaseWeights` (`store.ts:376`) already re-solves when the value actually changed.

Remember `FactoryProvider`'s module-level `storeCache` (`FactoryProvider.tsx:17`) never
evicts, so several factory stores may be live at once. Updating only the visible one is
correct for v1 — the others re-read weights on their next mount anyway.

Interaction with factory locking is clean: the re-solve is local, and whether it gets
persisted is decided by the factory's own write guard.

## Conflict semantics

Whole-state last-write-wins on rehydrate. Because writes serialise through IndexedDB
and tabs rehydrate within a round trip, the loss window is small, and zone CRUD is rare
enough that concurrent mutation is unlikely.

The failure it does allow: tab A creates a factory, and tab B — which has not yet
rehydrated — renames a different factory from its stale snapshot. B's write drops A's
new factory. Accepted for v1.

Upgrade path if it bites: merge-on-receive for the `factories`/`zones` arrays, union by
`id` with remote winning field-level conflicts and local-only entries preserved. Note
that this cannot represent deletion — a remote delete is indistinguishable from a
local-only add — so it needs tombstones (`deletedAt` on the entry, swept after some
interval). Do not build this speculatively.

Also worth knowing: `renameFactory` (`ZoneStore.ts:93`) and `updateFactory`
(`ZoneStore.ts:107`) mutate the factory object in place before spreading the array. That
is invisible today but will produce confusing results under any merge strategy, so fix
it to a proper immutable update if merge-on-receive is ever implemented.

## Steps

1. **Done.** Extract `lastFactory`, `lastZone`, `sidebarWidth` and `lastSettingsTab` to
   `sessionStorage` (`app/context/viewState.ts`); planner store v3→v4 and zone store
   v4→v5 migrations drop the old keys. Covered by `e2e/view-state.spec.ts`.
2. `app/context/broadcast.ts` — thin `BroadcastChannel` wrapper with SSR guard,
   feature detection and the `applyingRemote` flag.
3. Post-write notify in `ZoneStore.ts:148` and `PlannerProvider.tsx:442`.
4. Subscribe-and-rehydrate on receive, in `ProductionZoneProvider` and the planner
   provider. Tear down channels on unmount.
5. Zone `weights`/`modifiers` subscription pushing into the active factory store.

## Risks and edge cases

- **No `BroadcastChannel`** (SSR, ancient browsers): feature-detect, no-op, fall back to
  today's behaviour.
- **Zone deleted in another tab while you are viewing it** — rehydrate leaves the
  current tab pointed at a zone that no longer exists. `Zone.tsx:33` already has a
  redirect path for a missing factory; the zone-level equivalent needs adding, or the
  tab renders an empty shell.
- **Rehydrate churn** — `productDisplayMode` causes a full store replace and a re-render
  of the sidebar. Harmless at this mutation rate now that the high-frequency writer
  (`sidebarWidth`, written on every drag commit) is out of persisted state.
- **Archive operations** (`factoryArchive.ts`) write to a different object store and do
  not route through the persist `setItem`, so they broadcast nothing. Archiving in one
  tab will not refresh another tab's archive list. Out of scope; note it so it is not
  mistaken for a sync bug.

## Relationship to factory locking

Complementary, and step 1 is a hard prerequisite for `cross-tab-factory-locking.md`.
Zones stay collaboratively editable via convergence; individual factory graphs — where
edits are dense, continuous and genuinely conflicting — get an exclusive lock instead.

## Estimate

Step 1 is small and should be done first. Steps 2–5 about a day.
