import "fake-indexeddb/auto";
import { expect, test, vi } from "vitest";
import { archiveFactory, deleteArchivedFactory, listArchivedFactories, restoreArchivedFactory } from "./factoryArchive";
import { factoryArchiveStore, getIdb } from "./idb";
import type { GraphCoreData } from "./store";

const factory = (text: string): GraphCoreData => ({
  name: "Welcome", edges: [], goals: [],
  nodes: [{ id: "a", type: "annotation-node", position: { x: 0, y: 0 }, data: { text } }],
});
const noteIn = async (idb: NonNullable<ReturnType<typeof getIdb>>, id: string) => (await restoreArchivedFactory(idb, id)).nodes[0].data;

test("archiving a second factory with the same ID keeps the first", async () => {
  const idb = getIdb("archive-twice")!;
  const first = await archiveFactory(idb, factory("first"), "Zone", { id: "welcome" });
  await new Promise(resolve => setTimeout(resolve, 2));
  const second = await archiveFactory(idb, factory("second"), "Zone", { id: "welcome" });

  expect((await listArchivedFactories(idb)).map(a => a.id)).toEqual([second.id, first.id]);
  expect(await noteIn(idb, first.id)).toMatchObject({ text: "first" });
  expect(await noteIn(idb, second.id)).toMatchObject({ text: "second" });

  await deleteArchivedFactory(idb, first.id);
  expect((await listArchivedFactories(idb)).map(a => a.id)).toEqual([second.id]);
});

test("two archives of the same factory in the same millisecond fail rather than replace each other", async () => {
  const idb = getIdb("archive-same-time")!;
  vi.spyOn(Date, "now").mockReturnValue(1000);
  const first = await archiveFactory(idb, factory("first"), "Zone", { id: "welcome" });
  await expect(archiveFactory(idb, factory("second"), "Zone", { id: "welcome" })).rejects.toThrow();
  vi.restoreAllMocks();
  expect(await noteIn(idb, first.id)).toMatchObject({ text: "first" });
});

test("archives made before keys were unique still list, restore and delete", async () => {
  const idb = getIdb("archive-old-key")!;
  const { id } = await archiveFactory(idb, factory("old"), "Zone", { id: "welcome" });
  // Earlier releases used the factory ID as the key
  const db = await idb;
  const saved = JSON.parse(await db.get(factoryArchiveStore, id));
  await db.delete(factoryArchiveStore, id);
  await db.put(factoryArchiveStore, JSON.stringify({ ...saved, id: "welcome" }), "welcome");

  const newer = await archiveFactory(idb, factory("new"), "Zone", { id: "welcome" });
  expect((await listArchivedFactories(idb)).map(a => a.id).sort()).toEqual(["welcome", newer.id].sort());
  expect(await noteIn(idb, "welcome")).toMatchObject({ text: "old" });
  await deleteArchivedFactory(idb, "welcome");
  expect((await listArchivedFactories(idb)).map(a => a.id)).toEqual([newer.id]);
});
