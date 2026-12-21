import { it, expect, vi } from "vitest";
import {
  createFirestoreProviderReservationStore,
  createFirestoreProviderConditionalWriteStore,
  reserveAndWriteProvider,
  updateProviderIfCurrent,
  previewProviderCsvRows,
} from "../lib/provider-integrity";
const f = vi.hoisted(() => ({ commit: vi.fn(), read: vi.fn() }));
vi.mock("firebase/firestore", () => ({ runTransaction: f.commit, getDocFromServer: f.read }));
const snapshot = (data) => ({ exists: () => !!data, data: () => data });
const args = {
  store: createFirestoreProviderReservationStore({}),
  reservationRef: "r",
  providerRef: "p",
  legacyProviderRefs: ["l"],
  attemptId: "first",
  identifier: "00",
  identityHash: "h",
  providerData: { id: "p", cnpj: "00", importAttemptId: "first" },
};
it("does not treat an unconfirmed update as saved even when the transaction completed", async () => {
  const tx = {
    get: async () => snapshot({ createdAt: { toMillis: () => 1000 } }),
    update: vi.fn(),
  };
  f.commit.mockImplementationOnce((_, run) => run(tx));
  f.read.mockResolvedValueOnce(snapshot({ active: true }));
  await expect(
    updateProviderIfCurrent({
      store: createFirestoreProviderConditionalWriteStore({}),
      reference: "p",
      expected: { createdAt: new Date(1000) },
      update: { active: false },
      verify: { active: false },
    })
  ).rejects.toThrow(/confirmada/);
  expect(tx.update).toHaveBeenCalledWith("p", { active: false });
});
it("prevents duplicate legacy writes and verifies each committed reservation against server state", async () => {
  const tx = { get: async (id) => snapshot(id === "l" ? { id } : null), set: vi.fn() };
  f.commit.mockImplementationOnce((_, run) => run(tx));
  expect(await reserveAndWriteProvider(args)).toEqual({ status: "duplicate" });
  expect(tx.set).not.toHaveBeenCalled();
  f.commit.mockImplementationOnce((_, run) => run({ ...tx, get: async () => snapshot(null) }));
  f.read.mockResolvedValueOnce(snapshot(null)).mockResolvedValueOnce(snapshot(null));
  expect(await reserveAndWriteProvider(args)).toEqual({ status: "committed_unconfirmed" });
  expect(tx.set).toHaveBeenCalledTimes(2);
  expect(tx.set).toHaveBeenCalledWith("p", expect.objectContaining({ id: "p", identityHash: "h" }));
});
it.each([
  ["first", "committed_unconfirmed"],
  ["second", "duplicate"],
])("checks the saved attempt after a connection interruption (%s)", async (attemptId, status) => {
  f.commit.mockRejectedValueOnce(new Error("connection closed"));
  f.read.mockResolvedValueOnce(snapshot({ attemptId, identityHash: "h", providerId: "p" }));
  expect(await reserveAndWriteProvider(args)).toEqual({ status });
});
it("reports malformed fields on the source row without creating a provider", () => {
  const { rows } = previewProviderCsvRows([{ NOME: "A", CNPJ: "00", EMAIL: "x" }], []);
  expect(rows[0].record).toBeUndefined();
  expect(rows[0].errors.join(" ")).toMatch(/Nome.*CPF.*E-mail/);
});
