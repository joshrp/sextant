# Cross-tab editing: per-factory write lock

## Problem

The persist middleware in `app/context/store.ts` has no `partialize`, so every `set()`
serialises the entire `GraphStore` and `put`s it to `factories/<id>`. Each tab hydrates
once at mount and then writes blind. Two tabs on the same factory clobber each other,
and an idle tab overwrites the other tab's work on its next trivial mutation.

## Goal

One tab at a time may write a given factory. Other tabs render it read-only and can
take over on demand. Different factories remain independently editable across tabs —
tab A editing `smelting` must not block tab B editing `agriculture`.

Zone- and planner-level state is explicitly **out of scope** here; see
`cross-tab-zone-sync.md`. That plan must land its `lastFactory` fix first (see
Dependencies).

## Design

### Lock primitive

`navigator.locks`, one exclusive lock per factory:

```
key = `factory-edit:${zoneId}:${factoryId}`
```

Held by keeping the lock callback's promise unresolved:

```ts
navigator.locks.request(key, { mode: "exclusive" }, () =>
  new Promise<void>((resolve, reject) => { releaseRef.current = resolve; abortRef.current = reject; })
);
```

Why Web Locks over a localStorage heartbeat: locks release automatically when the tab
crashes or closes, so there is no stale-lock recovery path to write and no TTL to tune.

### Takeover

Use the spec's `steal` option rather than a hand-rolled BroadcastChannel handshake:

```ts
navigator.locks.request(key, { mode: "exclusive", steal: true }, holdForever);
```

`steal: true` forcibly releases the current holder; the ex-holder's callback promise
rejects with `AbortError`. That rejection is the signal to drop to read-only. No
message passing, no negotiation, no race between multiple would-be takers.

The ex-holder must catch `AbortError` specifically and transition to reader state —
an unhandled rejection here would leave it believing it still holds the lock.

### Lock lifetime — tied to the view, not the store

`FactoryProvider.tsx:17` keeps a module-level `storeCache` keyed by `zoneId + id` that
is never evicted. Factory stores therefore outlive navigation. Acquiring the lock in
`Store()` or on store creation would leave a tab holding locks on every factory it has
ever opened, permanently blocking other tabs.

Acquire on mount of the factory *route*, release on unmount/navigate-away. A single
`useFactoryLock(zoneId, factoryId)` hook in the factory route owns this; it must
release in its cleanup, including when `factoryId` changes.

### Write guard — the chokepoint

Every write in the app funnels through three `setItem` implementations. For factories
that is `store.ts:567` (Graph) and `store.ts:147` (Historical). Guard both:

```ts
setItem: async (name, newValue) => {
  if (!isWriter(lockScope)) return;      // no-op when we don't hold the lock
  const str = JSON.stringify(newValue, hydration.replacer);
  return (await idb).put("factories", str, name);
}
```

New module `app/context/writeLock.ts` holds a module-level registry
(`Map<string, boolean>`) with `isWriter(scope)` / `setWriter(scope, bool)`, so the
persist closure created inside `Store()` can consult live lock state without
re-threading props.

This is what makes the plan cheap. Correctness does not depend on auditing the ~100
interactive handlers, because it does not depend on the UI at all. In particular it
covers the writes that are not buttons and would be easy to miss:

- `onNodesChange` (`store.ts:214`) runs `applyNodeChanges` over *every* change type,
  including `select` and `dimensions` — clicking a node, or React Flow measuring nodes
  on mount, currently writes the whole store.
- `onMove` → `setViewport` (`graph.tsx:294`) — panning writes.
- `graphUpdateAction` / `solutionUpdateAction` write `graph`, `solution`,
  `solutionStatus`, `goalErrors` back into the store, and fire on hydration and from
  `setBaseWeights` (`store.ts:376`). A tab that never receives a click still writes.
- `HelpContext.tsx` and `fixtures/index.ts` call `importData` — the first-visit
  template load fires into whatever tab mounts.

### Rehydrate on acquire

Non-negotiable. A tab that has been reading holds a stale in-memory snapshot; if it
gains the lock and starts writing from that, the bug is rebuilt exactly.

```ts
await store.Graph.persist.rehydrate();
await store.Historical.persist.rehydrate();
```

`FactoryProvider.tsx:27` currently pushes zone weights in via
`persist.onFinishHydration`. Verify that handler re-fires on an explicit `rehydrate()`;
if it does not, call `setBaseWeights(weights)` explicitly after rehydrating.

### UI

Correctness is already handled by the write guard, so the UI work is purely about not
showing the user edits that will silently vanish. It can land incrementally.

1. **Banner** on the factory view: "Editing in another tab — [Take over]".
2. **Canvas**, one prop cluster on `ReactFlow` (`graph.tsx:285`) kills most of the
   surface without touching any handler:
   `nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null}`
   Also disable the `clearAll` control button (`graph.tsx:306`).
3. **Node controls** — `RecipeNode.tsx` and the `*NodeView.tsx` components, ~19
   handlers. Highest-traffic surface after the canvas.
4. **Sidebar** (`sidebar.tsx`, ~20 handlers), `FactoryControls.tsx` (6),
   `Manifold.tsx` / `ButtonEdge.tsx` (9).
5. **Settings panes** — `ImportPane.tsx` (21), `FactorySettings.tsx` (9),
   `ZoneModifiersPane.tsx` (5). Lowest priority; import is the one that most warrants
   an explicit blocked state rather than a silently ignored click.

Thread lock state through a `useIsFactoryWriter()` hook off `FactoryContext` rather
than prop-drilling.

### Solver behaviour in a reader tab

A reader still solves locally. It is wasted CPU (2s HiGHS budget) but harmless, and
keeping it means the read-only view stays visually correct. Leave as-is for v1; if it
proves costly, gate `solutionUpdateAction`'s auto-solve on writer state.

## Steps

1. `app/context/writeLock.ts` — registry, `isWriter`/`setWriter`, `acquire(key)`,
   `steal(key)`, feature detection.
2. `useFactoryLock(zoneId, factoryId)` hook — acquire on mount, release on
   unmount/param change, expose `{ isWriter, takeOver }`.
3. Guard both `setItem`s in `store.ts`.
4. Rehydrate on acquire; verify the `onFinishHydration` weights path.
5. Banner + React Flow read-only props.
6. Incrementally disable controls, in the order above.

## Risks and edge cases

- **No `navigator.locks`** (insecure context, old browser): feature-detect and fall
  back to always-writer, i.e. today's behaviour. Never fail closed — that would make
  the app read-only for those users.
- **SSR** — React Router v7 renders on the server. Guard every `navigator` access;
  `store.ts` already has an `isClient` pattern in `idb.ts` to follow.
- **Reader's local state diverges** — a reader accumulates un-persisted local mutations
  (selection, viewport, solves). On acquiring the lock, rehydrate discards them. That
  is correct but can look like lost work if the reader was clicking around. The banner
  should make the read-only state unmistakable, which is the real argument for doing
  UI step 3 early rather than deferring it.
- **`viewport` and `highlight` are in the shared blob** — rehydrating on takeover yanks
  the camera to wherever the previous writer left it. Tolerable for v1. The real fix is
  a `partialize` splitting per-tab view state out of document state, shared with the
  zone plan.
- **Two tabs, same factory, both idle** — neither writes, no lock contention. Fine.

## Dependencies

Land the `lastFactory` → `sessionStorage` extraction from `cross-tab-zone-sync.md`
first. Without it, two tabs in one zone fight over zone state regardless of factory
locks, and the symptom will look like a factory-locking bug.

## Estimate

Steps 1–5: about a day. Step 6 is incremental and can trail.
