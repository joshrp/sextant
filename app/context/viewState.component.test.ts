import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_SIDEBAR_WIDTH,
  clearLastFactory,
  clearLastZone,
  getLastFactory,
  getLastSettingsTab,
  getLastZone,
  getSidebarWidth,
  setLastFactory,
  setLastSettingsTab,
  setLastZone,
  setSidebarWidth,
} from "./viewState";

describe("viewState", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("round-trips the last zone", () => {
    expect(getLastZone()).toBeUndefined();
    setLastZone("main");
    expect(getLastZone()).toBe("main");
  });

  it("clears the last zone only when it matches", () => {
    setLastZone("main");
    clearLastZone("other");
    expect(getLastZone()).toBe("main");
    clearLastZone("main");
    expect(getLastZone()).toBeUndefined();
  });

  it("keeps the last factory separate per zone", () => {
    setLastFactory("main", "steel");
    setLastFactory("second", "copper");

    expect(getLastFactory("main")).toBe("steel");
    expect(getLastFactory("second")).toBe("copper");
    expect(getLastFactory("unvisited")).toBeUndefined();

    clearLastFactory("main", "steel");
    expect(getLastFactory("main")).toBeUndefined();
    expect(getLastFactory("second")).toBe("copper");
  });

  it("falls back to the default sidebar width when unset or unusable", () => {
    expect(getSidebarWidth()).toBe(DEFAULT_SIDEBAR_WIDTH);

    setSidebarWidth(420);
    expect(getSidebarWidth()).toBe(420);

    sessionStorage.setItem("coi-view:sidebarWidth", "not-a-number");
    expect(getSidebarWidth()).toBe(DEFAULT_SIDEBAR_WIDTH);
  });

  it("round-trips the last settings tab", () => {
    expect(getLastSettingsTab()).toBeUndefined();
    setLastSettingsTab("import");
    expect(getLastSettingsTab()).toBe("import");
  });
});
