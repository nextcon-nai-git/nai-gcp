// @vitest-environment node
import { it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { forbidden } from "../lib/auth/errors";
const { actor, auth } = vi.hoisted(() => {
  const actor = { uid: "demo", role: "ADMIN" };
  return { actor, auth: vi.fn(async () => actor) };
});
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: auth }));
const req = (query = "", init) => new NextRequest("https://nai.test/?" + query, init);
const post = (data) =>
  req("", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
const multipart = (fields) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return req("", { method: "POST", body: form });
};
const source = new File(["%PDF"], "demo.pdf", { type: "application/pdf" });

import * as flow from "../app/api/aso-flow/route";
import * as mail from "../app/api/aso-flow/email/route";
import * as docs from "../app/api/aso-flow/documents/route";
import * as supplier from "../app/api/suppliers/documents/route";
import { GET as original } from "../app/api/clinical/aso/original/route";
import { GET as companies } from "../app/api/aso-flow/companies/route";
const { upload, send, receive, clinical, download, query } = vi.hoisted(() => {
  const bytes = Buffer.from("%PDF");
  const query = {
    collection: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    get: vi.fn().mockResolvedValue({ size: 5001 }),
  };
  return {
    upload: vi.fn(async () => ({ saved: true })),
    send: vi.fn(async () => ({ sent: true })),
    receive: vi.fn(async () => ({ received: true })),
    clinical: vi.fn(async () => ({ bytes, mime: "application/pdf" })),
    download: vi.fn(async () => ({
      bytes,
      fileName: "Exame A.pdf",
      document: { id: "doc", mime: "application/pdf" },
      candidate: { fileName: "Exame A.pdf" },
    })),
    query,
  };
});
vi.mock("../lib/firebase-admin", () => ({ adminDb: query }));
vi.mock("../lib/auth/require-pgr-access", () => ({ isPgrGlobalAdmin: () => true }));
vi.mock("../lib/auth/require-pgr-app-check", () => ({ requirePgrAppCheck: vi.fn() }));
vi.mock("../services/clinical-aso-completion", () => ({ readClinicalAsoOriginal: clinical }));
vi.mock("../lib/suppliers/qualification", () => ({ requireSupplierAccess: vi.fn() }));
vi.mock("../services/supplier-qualification", () => ({
  downloadSupplierDocument: download,
  uploadSupplierDocument: upload,
}));
vi.mock("../services/aso-flow", () => ({
  requireAsoFlowAccess: vi.fn(),
  readAsoFlowDocument: download,
  uploadAsoFlowDocument: upload,
  previewAsoFlowImport: async (_, input) => input.rows.length,
  importAsoFlowRows: async (_, input) => ({ inserted: input.rows.length }),
  listAsoFlowCards: async (_, query) => query,
  listAsoFlowClinics: async (_, id) => [id],
}));
vi.mock("../lib/integrations/aso-gmail", () => ({
  asoGmailConfiguration: () => ({ enabled: false }),
}));
vi.mock("../firebase/config", () => ({ firebaseConfig: {} }));
vi.mock("../services/aso-flow-mail", async (importOriginal) => ({
  ...(await importOriginal()),
  readAsoMailCandidate: download,
  sendAsoFlowMail: send,
  acceptAsoMailCandidate: receive,
  syncAsoFlowMail: async () => ({ count: 1 }),
  reconcileAsoFlowMail: async () => ({ matched: 2 }),
  asoFlowMailbox: async (_, id, cursor) => ({ id, cursor }),
}));
const id = "a".repeat(64),
  candidateId = "b".repeat(64);
it("recusa diretórios com mais de cinco mil empresas antes de retornar nomes", async () => {
  auth.mockResolvedValueOnce({
    ...actor,
    servedCompanies: Array.from({ length: 5001 }, (_, i) => String(i)),
  });
  expect((await companies(req())).status).toBe(503);
  expect(query.get).not.toHaveBeenCalled();
  const response = await companies(req());
  expect(response.status).toBe(503);
  expect((await response.json()).error).toContain("carteira");
});
it("separa clínicas, cards, prévia e importação", async () => {
  expect(await (await flow.GET(req("directory=clinics&companyId=X"))).json()).toEqual({
    clinics: ["X"],
  });
  expect(await (await flow.GET(req("companyId=X&cursor=C"))).json()).toEqual({
    companyId: "X",
    cursor: "C",
  });
  expect((await flow.POST(post({}))).status).toBe(400);
  expect(await (await flow.POST(post({ action: "preview", rows: [{}] }))).json()).toEqual({
    preview: 1,
  });
  expect(await (await flow.POST(post({ action: "import", rows: [{}, {}] }))).json()).toEqual({
    inserted: 2,
  });
});
it("sem card lista só o estado, com card encaminha cursor", async () => {
  expect(await (await mail.GET(req())).json()).toEqual({
    status: { enabled: false },
    candidates: [],
  });
  expect(await (await mail.GET(req("id=" + id + "&cursor=T"))).json()).toEqual({ id, cursor: "T" });
  for (const q of ["id=*", "id=" + id + "&download=invalid"])
    expect((await mail.GET(req(q))).status).toBe(400);
});
it("exige confirmação para enviar e identifica o anexo antes do recebimento", async () => {
  const input = { action: "send", version: 1, id, recipient: "user@example.org", kind: "kit" };
  expect((await mail.POST(post(input))).status).toBe(400);
  expect(send).not.toHaveBeenCalled();
  expect(await (await mail.POST(post({ ...input, confirmed: true }))).json()).toEqual({
    card: { sent: true },
  });
  const accept = {
    action: "receive",
    id,
    version: 1,
    candidateId,
    examDate: "2026-12-21",
    identityConfirmed: true,
    documentChecked: true,
  };
  expect(await (await mail.POST(post(accept))).json()).toEqual({ card: { received: true } });
  expect(receive).toHaveBeenCalledWith(actor, accept);
  expect(await (await mail.POST(post({ id, action: "sync" }))).json()).toEqual({
    result: { count: 1 },
  });
  expect(await (await mail.POST(post({ id, action: "reconcile" }))).json()).toEqual({ matched: 2 });
});
it.each([
  [docs.GET, "id=" + id + "&kind=aso", "Exame%20A.pdf"],
  [mail.GET, "id=" + id + "&download=" + candidateId, "Exame%20A.pdf"],
  [supplier.GET, "applicationId=a&documentId=doc", "documento-doc.pdf"],
  [original, "companyId=a&cardId=" + id, "aso-original"],
])("entrega o anexo sem cache público, %s %s", async (route, q, name) => {
  const result = await route(req(q));
  expect(result.headers.get("content-disposition")).toContain(name);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.text()).toBe("%PDF");
});
it("recusa origem ou tipo ausente e falha fechada ao carregar", async () => {
  expect((await docs.GET(req())).status).toBe(400);
  expect((await original(req())).status).toBe(400);
  clinical.mockRejectedValueOnce(new Error());
  expect((await original(req("companyId=x&cardId=" + id))).status).toBe(503);
  auth.mockRejectedValueOnce(forbidden());
  expect((await supplier.GET(req())).status).toBe(403);
});
it("exige PDF e metadados legíveis", async () => {
  for (const fields of [{ metadata: "{}" }, { file: source, metadata: "{" }]) {
    expect((await docs.POST(multipart(fields))).status).toBe(400);
  }
  const response = await docs.POST(multipart({ file: source, metadata: JSON.stringify({ id }) }));
  expect(await response.json()).toEqual({ card: { saved: true } });
  expect(upload).toHaveBeenCalledWith(actor, { id }, Buffer.from("%PDF"), "demo.pdf");
});
it("decodifica metadados dos fornecedores com limite de tamanho", async () => {
  const sendFile = (info) =>
    supplier.POST(req("", { method: "POST", body: source, headers: { "x-document-info": info } }));
  for (const info of ["%", "x".repeat(4097)]) expect((await sendFile(info)).status).toBe(400);
  expect(await (await sendFile(encodeURIComponent(JSON.stringify({ id })))).json()).toEqual({
    saved: true,
  });
  expect(upload).toHaveBeenCalledWith(actor, { id }, Buffer.from("%PDF"));
});
it("exige dados clínicos completos", async () => {
  const route = await import("../app/api/clinical/aso/route");
  expect((await route.POST(post({ action: "review" }))).status).toBe(400);
});
