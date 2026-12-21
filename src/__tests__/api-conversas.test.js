// @vitest-environment node
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/integrations/rd-conversas/route";
import { POST as webhook } from "../app/api/integrations/rd-conversas/webhook/route";
import { createRdWebhookDiagnostics } from "../lib/integrations/rd-conversas-diagnostics";
import * as tallos from "../lib/integrations/tallos-api";
const { db, download } = vi.hoisted(() => {
  const db = { create: vi.fn(), set: vi.fn(), get: vi.fn(), runTransaction: (fn) => fn(db) };
  for (const name of ["collection", "doc", "limit", "orderBy", "startAfter"])
    db[name] = vi.fn().mockReturnThis();
  return { db, download: vi.fn() };
});
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../firebase/config", () => ({ firebaseConfig: { storageBucket: "demo" } }));
vi.mock("../lib/auth/require-auth", () => ({
  requireAuth: async () => ({ uid: "user", role: "ADMIN" }),
}));
vi.mock("firebase-admin/storage", () => ({
  getStorage: () => ({ bucket: () => ({ file: () => ({ download }) }) }),
}));
vi.mock("../lib/integrations/rd-saved-contacts", () => ({
  parseSavedContacts: async () => [{ name: "Teste" }],
}));
vi.mock("../lib/integrations/rd-aso-request", () => ({
  completedRdAsoText: vi.fn(),
  rdAsoRequestFromText: () => ({ id: "rq" }),
}));
const snap = (row, id = "doc") => ({ id, data: () => row, exists: !!row, ref: db });
const req = (resource = "status") => new NextRequest("https://nai.test/?resource=" + resource);
const secret = "s".repeat(32);
const phone = "5500000000000";
const post = (data) =>
  new NextRequest("https://nai.test/", {
    method: "POST",
    headers: { "content-type": "application/json", "x-nai-webhook-secret": secret },
    body: JSON.stringify(data),
  });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  vi.stubEnv("TALLOS_API_TOKEN", "fake");
  vi.stubEnv("TALLOS_HISTORY_PRIVATE_KEY", "fake");
  vi.stubEnv("RD_CONVERSAS_WEBHOOK_SECRET", secret);
  vi.stubEnv("RD_CONVERSAS_AVP_PHONES", phone);
  db.get.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("classifica falhas de comunicação sem revelar dados internos", async () => {
  fetch.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Response("invalid"));
  expect((await GET(req())).status).toBe(504);
  expect((await GET(req())).status).toBe(502);
  vi.stubEnv("TALLOS_API_TOKEN", "");
  expect((await GET(req())).status).toBe(503);
  expect((await GET(req("outro"))).status).toBe(400);
  db.get.mockRejectedValueOnce(new Error("interno"));
  const error = await GET(req("directory"));
  expect(error.status).toBe(500);
  expect(await error.text()).not.toContain("interno");
});
it("mostra estado de conexão, operadores e relatório da página atual", async () => {
  fetch
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([{ id: "a", name: "Operador" }]))
    .mockResolvedValueOnce(
      Response.json([
        { status: "opened", employee: { name: "A" } },
        { status: "closed", employee_name: "A" },
      ])
    );
  expect(await (await GET(req())).json()).toMatchObject({
    connected: true,
    webhookConfigured: true,
  });
  expect(await (await GET(req("operators"))).json()).toMatchObject({
    data: [{ id: "a", name: "Operador" }],
  });
  const resource = "reports&start=2026-12-01&end=2026-12-21&page=2";
  expect((await GET(req(resource + "&status=other"))).status).toBe(400);
  expect(await (await GET(req(resource))).json()).toMatchObject({
    page: 2,
    summary: { loaded: 2, opened: 1, closed: 1, operators: 1 },
  });
});
it("repassa somente os campos públicos do histórico", async () => {
  const invalid = Buffer.from(JSON.stringify({ alg: "unsupported" })).toString("base64url");
  expect(() => tallos.decryptHistory(invalid + ".a.b.c.d", "fake")).toThrow();
  vi.spyOn(tallos, "decryptHistory").mockReturnValueOnce([
    { id: "m", content: "texto", internal: "private" },
  ]);
  fetch.mockResolvedValueOnce(Response.json({}));
  const response = await GET(req("history&start=2026-12-01&end=2026-12-21&contactId=c"));
  const result = await response.json();
  expect(result.data[0]).toMatchObject({ id: "m", text: "texto" });
  expect(result.data[0]).not.toHaveProperty("internal");
});
it("lê relatório salvo só dentro do limite de 3 MB", async () => {
  download.mockResolvedValueOnce([Buffer.alloc(10)]).mockResolvedValueOnce([Buffer.alloc(3145729)]);
  expect(await (await GET(req("savedContacts"))).json()).toEqual({ data: [{ name: "Teste" }] });
  expect((await GET(req("savedContacts"))).status).toBe(413);
});
it("ordena o diretório de funcionários e protege o vínculo", async () => {
  const employee = snap({ name: "Colaborador" }, "e"),
    company = snap({ name: "Empresa" }, "c");
  db.get
    .mockResolvedValueOnce({ docs: [employee] })
    .mockResolvedValueOnce(snap(null))
    .mockResolvedValueOnce(company)
    .mockResolvedValueOnce(snap(null))
    .mockResolvedValueOnce(company)
    .mockResolvedValueOnce(employee);
  expect(await (await GET(req("directory&companyId=c&after=b"))).json()).toEqual({
    data: [{ id: "e", name: "Colaborador" }],
    next: null,
  });
  expect(db.startAfter).toHaveBeenCalledWith("b");
  const link = () =>
    POST(post({ action: "link", companyId: "c", contactId: "demo", employeeId: "e" }));
  expect((await link()).status).toBe(404);
  expect((await link()).status).toBe(404);
  expect(db.set).not.toHaveBeenCalled();
  expect(await (await link()).json()).toMatchObject({
    success: true,
    link: { companyName: "Empresa", employeeName: "Colaborador", updatedBy: "user" },
  });
});
it("mantém atendimento disponível mesmo sem diagnóstico", async () => {
  const page = { docs: [snap({ text: "Oi", employeeName: "Exemplo", fields: ["a", "b"] })] };
  db.get
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockRejectedValueOnce(new Error());
  expect(await (await GET(req("operation"))).json()).toMatchObject({
    messages: [{ text: "Oi" }],
    requests: [{ employeeName: "Exemplo" }],
    webhookDiagnostics: [{ fields: "a\nb" }],
  });
  expect(await (await GET(req("operation"))).json()).toMatchObject({
    messages: [{ text: "Oi" }],
    webhookDiagnostics: null,
  });
});
it("não envia rascunho expirado", async () => {
  db.get.mockResolvedValueOnce(
    snap({ createdBy: "user", status: "REVIEW_REQUIRED", expiresAt: 1 })
  );
  expect(
    (await POST(post({ action: "send", draftId: "d", confirmation: "AUTORIZAR ENVIO" }))).status
  ).toBe(409);
  expect(fetch).not.toHaveBeenCalled();
});
it("recebe o mesmo pedido duas vezes mantendo um registro e um ASO", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  db.get.mockResolvedValueOnce(snap(null)).mockResolvedValueOnce(snap({}));
  const input = { phone, direction: "inbound", message: "teste interno", message_id: "m1" };
  for (const duplicate of [false, true])
    expect(await (await webhook(post(input))).json()).toEqual({ accepted: true, duplicate });
  expect(db.create).toHaveBeenCalledTimes(2);
  expect(db.create).toHaveBeenCalledWith(
    db,
    expect.objectContaining({ status: "ASO_REQUEST_CREATED", asoRequestId: "rq" })
  );
  expect(JSON.stringify(info.mock.calls)).not.toContain(input.message);
});
it("limita diagnóstico por código e expira registro da estrutura", async () => {
  const write = vi.fn();
  let now = 0;
  const record = createRdWebhookDiagnostics({
    write,
    now: () => now,
    until: () => new Date(60000).toISOString(),
  });
  const input = { code: "stored", status: 200, fields: ["$.field:string"] };
  await record(input);
  await record(input);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ fields: input.fields }));
  now = 60000;
  await record(input);
  expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ fields: [] }));
});
it("devolve erro de formato quando o fluxo de entrada é interrompido", async () => {
  const headers = post({}).headers;
  const req = new Request("https://nai.test/", {
    method: "POST",
    headers,
    duplex: "half",
    body: new ReadableStream({
      start(c) {
        c.error(new Error());
      },
    }),
  });
  expect(await (await webhook(req)).json()).toEqual({ error: "Corpo inválido." });
});
