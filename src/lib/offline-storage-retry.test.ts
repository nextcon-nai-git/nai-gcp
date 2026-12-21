import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { openDB } from "idb";
import { offlineStorage } from "./offline-storage";
vi.mock("idb", async (original) => {
  const idb = await original<typeof import("idb")>();
  return { ...idb, openDB: vi.fn(idb.openDB) };
});
it("permite reabrir a fila após falha temporária de armazenamento", async () => {
  const scope = { userId: "account", companyId: "tenant" };
  vi.mocked(openDB).mockRejectedValueOnce(new Error("unavailable"));
  await expect(offlineStorage.getQueue(scope)).rejects.toThrow("unavailable");
  await expect(offlineStorage.getQueue(scope)).resolves.toEqual([]);
  expect(openDB).toHaveBeenCalledTimes(2);
});
