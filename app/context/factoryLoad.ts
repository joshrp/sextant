import type { FactoryStore } from "./store";

export const NEWER_SAVE_MESSAGE = "This factory was saved by a newer version of the calculator, so this version can't open it. Your saved factory is safe and hasn't been changed. Reload to check for an update, or try again later.";
export const UNREADABLE_SAVE_MESSAGE = "This factory couldn't be loaded. Your saved factory hasn't been changed. Try reloading the page.";
/** Shown when another tab has changed the save since this one opened the factory, so this tab stops saving. */
export const NOT_SAVED_NEWER_MESSAGE = "This factory was updated by a newer version of the calculator in another tab. That save is safe, but your latest change here wasn't saved. Reload the page to continue.";
export const NOT_SAVED_UNREADABLE_MESSAGE = "This factory's save was changed outside this tab and can't be read, so it has been left alone. Your latest change here wasn't saved. Try reloading the page.";
export const BACKUP_FAILED_MESSAGE = "This factory needs updating for the new game version, but a backup couldn't be made first, so it wasn't opened. Your saved factory hasn't been changed. Try reloading the page. If that doesn't help, your disk may be full. You can still export this factory from the settings menu.";

/** The save uses recipe IDs from a later release, so opening or saving it here would break it. */
export class NewerRecipeDataError extends Error {
  constructor() {
    super(NEWER_SAVE_MESSAGE);
    this.name = "NewerRecipeDataError";
  }
}

/** The save needs updating but couldn't be backed up first, so it was left alone. */
export class FactoryBackupError extends Error {
  constructor(cause: unknown) {
    super(BACKUP_FAILED_MESSAGE, { cause });
    this.name = "FactoryBackupError";
  }
}

/** What to tell the player when a factory fails to load. */
export const loadErrorMessage = (error: unknown) =>
  error instanceof NewerRecipeDataError || error instanceof FactoryBackupError ? error.message : UNREADABLE_SAVE_MESSAGE;

/**
 * Stops a factory store writing to IndexedDB until its save has loaded, so an empty store can't
 * overwrite a save that is still loading or that failed to load.
 */
export function createSaveGate() {
  let status: "loading" | "ready" | "failed" | "closed" = "loading";
  let writeBlocked = false;

  return {
    /** Call each time a load starts, including reloads. */
    startLoading: () => { if (status !== "closed") status = "loading"; },
    /** Whether a write may go ahead. A write refused while loading is remembered for `finishLoading`. */
    canWrite: () => {
      if (status === "loading") writeBlocked = true;
      return status === "ready";
    },
    /** Opens the gate. Returns true if a write was refused while loading, so the caller must save now. */
    finishLoading: () => {
      if (status === "closed") return false;
      const needsSave = writeBlocked;
      status = "ready";
      writeBlocked = false;
      return needsSave;
    },
    /** Keeps the gate shut. Ignored once loaded: zustand also reports errors thrown by its listeners here. */
    failLoading: () => {
      if (status !== "loading") return false;
      status = "failed";
      return true;
    },
    /** Stops saving a factory that had loaded. Returns false if it wasn't being saved anyway. */
    shut: () => {
      if (status !== "ready") return false;
      status = "failed";
      return true;
    },
    /** Shuts the gate for good, once the save is being deleted. */
    close: () => { status = "closed"; },
  };
}

/** Why the factory can't be archived right now, if it can't. Archiving deletes the save, so it must have loaded. */
export function archiveBlockedReason(graph: FactoryStore["Graph"]): string | undefined {
  const { loadError } = graph.getState();
  if (loadError) return loadError;
  if (!graph.persist.hasHydrated()) return "This factory is still loading. Try again in a moment.";
}

/** Resolves once the factory has loaded and changes to it will be saved. Rejects if it couldn't be loaded. */
export function waitForFactoryLoad(graph: FactoryStore["Graph"]): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const { loadError } = graph.getState();
      if (loadError) reject(new Error(loadError));
      else if (graph.persist.hasHydrated()) resolve();
      else return;
      stopState();
      stopHydration();
    };
    const stopState = graph.subscribe(check);
    const stopHydration = graph.persist.onFinishHydration(check);
    check();
  });
}
