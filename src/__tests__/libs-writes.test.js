// @vitest-environment node
import { afterEach, it, vi, expect } from "vitest";
import { addDoc, setDoc, updateDoc, deleteDoc, writeBatch } from "firebase/firestore";
import { uploadBytes } from "firebase/storage";
import * as changes from "../firebase/non-blocking-updates";
import { errorEmitter } from "../firebase/error-emitter";
import { batchWriteOptimized, createBatchWrites } from "../lib/batch-operations";
import { uploadCompanyLogo } from "../lib/storage-utils";
import { STORAGE_PATHS as path } from "../lib/storage-paths";
vi.mock("firebase/firestore", () => ({
  addDoc: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  writeBatch: vi.fn(),
  doc: (_, c, id) => c + "/" + id,
}));
vi.mock("firebase/storage", () => ({
  ref: (_, p) => p,
  uploadBytes: vi.fn(async (ref) => ({ ref })),
  getDownloadURL: async (ref) => "https://example.invalid/" + ref,
}));
const listener = vi.fn(),
  ref = { path: "companies/a" },
  data = { note: "internal example" };
afterEach(() => {
  errorEmitter.off("permission-error", listener);
  vi.clearAllMocks();
});
it.each([
  ["write", changes.setDocumentNonBlocking, setDoc],
  ["create", changes.addDocumentNonBlocking, addDoc],
  ["update", changes.updateDocumentNonBlocking, updateDoc],
  ["delete", changes.deleteDocumentNonBlocking, deleteDoc],
])(
  "reports denied %s operations without putting submitted fields in diagnostics",
  async (method, write, api) => {
    const failure = new Error("denied");
    errorEmitter.on("permission-error", listener);
    api.mockRejectedValueOnce(failure);
    await expect(write(ref, data, { merge: true })).rejects.toBe(failure);
    expect(listener).toHaveBeenCalledOnce();
    const error = listener.mock.calls[0][0];
    expect(error.request).toEqual({ method, path: "/databases/(default)/documents/companies/a" });
    expect(JSON.stringify(error)).not.toContain(data.note);
    errorEmitter.off("permission-error", listener);
    errorEmitter.emit("permission-error", error);
    expect(listener).toHaveBeenCalledOnce();
  }
);
function batch() {
  return {
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
  };
}
it.each([
  [450, batchWriteOptimized],
  [500, changes.batchWriteOptimized],
])("splits at %i and preserves merge, update and deletion semantics", async (size, write) => {
  const a = batch(),
    b = batch();
  writeBatch.mockReturnValueOnce(a).mockReturnValueOnce(b);
  const writes = createBatchWrites([
    { type: "set", ref, data, options: { merge: true } },
    { type: "update", ref, data },
    ...Array.from({ length: size - 2 }, () => ({ type: "set", ref, data })),
    { type: "delete", ref },
  ]);
  await write({}, writes);
  expect(a.set).toHaveBeenCalledTimes(size - 1);
  expect(a.set).toHaveBeenNthCalledWith(1, ref, data, { merge: true });
  expect(a.update).toHaveBeenCalledWith(ref, data);
  expect(b.delete).toHaveBeenCalledWith(ref);
  expect(a.commit).toHaveBeenCalledOnce();
  expect(b.commit).toHaveBeenCalledOnce();
});
it("aborts the following batch and propagates a denied commit", async () => {
  const b = batch();
  b.commit.mockRejectedValueOnce(new Error("denied"));
  writeBatch.mockReturnValueOnce(b);
  errorEmitter.on("permission-error", listener);
  await expect(
    changes.batchWriteOptimized({}, Array(501).fill({ type: "delete", ref }))
  ).rejects.toThrow("denied");
  expect(writeBatch).toHaveBeenCalledOnce();
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({ code: "permission-denied" }));
});
it("validates type and size before uploading and persists the content-addressed logo for one company", async () => {
  const save = (data, type) =>
    uploadCompanyLogo({}, {}, new File([data], "logo.png", { type }), "u", "a");
  for (const [data, type] of [
    ["abc", "text/html"],
    ["", "image/png"],
    [new Uint8Array(2097153), "image/png"],
  ])
    await expect(save(data, type)).rejects.toThrow(RangeError);
  expect(uploadBytes).not.toHaveBeenCalled();
  const name =
    "clientes/a/branding/logo-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.png";
  const url = await save("abc", "image/png");
  expect(url).toBe("https://example.invalid/" + name);
  expect(uploadBytes).toHaveBeenCalledWith(name, expect.any(File), {
    contentType: "image/png",
    customMetadata: { uploadedBy: "u" },
  });
  expect(updateDoc).toHaveBeenCalledWith("companies/a", expect.objectContaining({ logoUrl: url }));
});
it("keeps internal, public and company document prefixes separate", () => {
  expect([
    path.PUBLIC_ASSET("a"),
    path.PUBLIC_TEMPLATE("b"),
    path.INTERNAL_PROJECT("c", "d"),
    path.INTERNAL_PROVIDER("e", "f"),
  ]).toEqual([
    "public/assets/a",
    "public/modelos_documentos/b",
    "internos_nextcon/projetos_internos/c/d",
    "internos_nextcon/fornecedores/e/f",
  ]);
  expect([
    path.CLIENT_PPE("a", "b", "c"),
    path.CLIENT_LEGAL("a", "d"),
    path.CLIENT_SST_NR("a", "nr07_pcmso", "e"),
    path.CLIENT_HEALTH_MNG("a", "fap", "f"),
    path.CLIENT_CERT("a", "ISO", "g"),
    path.CLIENT_EMPLOYEE("a", "b", "h"),
  ]).toEqual(
    [
      "epi_recibos/b/c",
      "docs_legais/d",
      "sst_nrs/nr07_pcmso/e",
      "saude_gestao/fap/f",
      "certificacoes/ISO/g",
      "colaboradores/b/h",
    ].map((p) => "clientes/a/" + p)
  );
});
