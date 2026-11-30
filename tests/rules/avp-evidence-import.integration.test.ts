import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { NextRequest } from "next/server";
vi.mock("@/lib/auth/require-auth", () => ({
  requireAuth: async () => ({
    uid: "evidence-import-admin",
    role: "SUPER_ADMIN",
    tenantId: null,
    servedCompanies: [],
  }),
}));
import { POST } from "@/app/api/clients/grupo-avp/evidence/route";
import { adminDb } from "@/lib/firebase-admin";
import { AvpAsoEvidenceSchema } from "@/lib/avp-evidence";
let env: RulesTestEnvironment;
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const records = adminDb
  .collection("webhook_deliveries")
  .doc("grupo-avp-evidence")
  .collection("records");
function aso(id: string, fileHash: string) {
  return AvpAsoEvidenceSchema.parse({
    kind: "aso",
    id,
    source: "Recebimento sintético",
    sourceHash: fileHash,
    notes: "",
    employee: "Pessoa sintética",
    company: "Empresa sintética",
    companyCnpj: "11222333000181",
    examType: "Admissional",
    examDate: "2026-11-20",
    receivedDate: "2026-11-21",
    city: "",
    uf: "",
    fileName: "aso.pdf",
    fileHash,
    review: "Recebido",
  });
}
const send = (entries: unknown[]) =>
  POST(
    new NextRequest("https://nai.test/api/clients/grupo-avp/evidence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ records: entries }),
    })
  );
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-nai-security",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
  await env.clearFirestore();
});
afterAll(async () => {
  await env?.cleanup();
});
it("preserves a historical PDF index and its idempotent retry when a canonical import arrives", async () => {
  const fileHash = digest("historical evidence"),
    record = aso(digest("historical id"), fileHash);
  await records
    .doc(record.id)
    .set({ ...record, contentHash: digest(JSON.stringify(record)), uploaded: true });
  expect((await send([aso(fileHash, fileHash)])).status).toBe(409);
  expect((await send([record])).status).toBe(200);
  expect((await records.where("fileHash", "==", fileHash).get()).size).toBe(1);
});
it("serializes concurrent imports with distinct IDs for the same PDF", async () => {
  for (let attempt = 0; attempt < 10; attempt++) {
    const fileHash = digest(`concurrent PDF ${attempt}`);
    const result = await Promise.all([
      send([aso(digest(`legacy a ${attempt}`), fileHash)]),
      send([aso(digest(`legacy b ${attempt}`), fileHash)]),
    ]);
    expect(result.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await records.where("fileHash", "==", fileHash).get()).size).toBe(1);
  }
}, 60000);
