// @vitest-environment node
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { validateWebhookTargetUrl as validate } from "../lib/webhook-security-guard";
import {
  generateApiKey,
  authenticateApiKeyRequest as authenticate,
  requireScope,
  requireClient,
} from "../lib/developer-api-guard";
import * as hooks from "../app/api/v1/developer/webhooks/route";
import * as deliveries from "../app/api/v1/developer/webhooks/deliveries/route";
import { POST as issue } from "../app/api/v1/developer/keys/route";
import { POST as incident } from "../app/api/v1/incidents/route";
import { POST as generate } from "../app/api/v1/esocial/generate/route";
const { lookup, db } = vi.hoisted(() => {
  const db = {
    get: vi.fn(),
    update: vi.fn().mockResolvedValue({}),
    add: vi.fn().mockResolvedValue({}),
  };
  for (const key of ["collection", "where", "select", "limit", "orderBy", "doc"])
    db[key] = vi.fn().mockReturnThis();
  return { lookup: vi.fn(), db };
});
vi.mock("dns", () => ({ promises: { lookup } }));
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../lib/auth/require-auth", () => ({
  requireAuth: async () => ({ uid: "demo", role: "ADMIN" }),
}));
vi.mock("../services/webhooks/webhook-dispatcher", () => ({ replayWebhookDelivery: vi.fn() }));
vi.mock("../services/ai/incident-investigation-engine", () => ({
  analyzeIncidentWithNormativeGrounding: vi.fn(),
}));
vi.mock("../services/access-control/materialize-access", () => ({
  isAccessDocumentId: (id) => id === "demo",
}));
vi.mock("../services/esocial/xml-generator", () => ({ EsocialXmlService: class {} }));

const principal = {
  docs: [
    {
      id: "user",
      data: () => ({
        clientId: "demo",
        scopes: ["webhooks:manage", "incidents:write", "esocial:write"],
      }),
    },
  ],
};
const { rawKey, keyHash } = generateApiKey();
const req = (q = "", body, headers = {}) =>
  new NextRequest("https://nai.test/?" + q, {
    method: body ? "POST" : "GET",
    body,
    headers: { authorization: "Bearer " + rawKey, "content-type": "application/json", ...headers },
  });
beforeEach(() => {
  vi.clearAllMocks();
  db.get.mockReset().mockResolvedValue(principal);
});
afterEach(() => vi.useRealTimers());
it("aplica políticas de destino antes da resolução de nomes", async () => {
  for (const url of [
    "",
    "%%%",
    "http://example.test",
    "https://example.test:8000",
    "https://localhost",
    "https://10.0.0.1",
  ]) {
    expect((await validate(url)).valid).toBe(false);
  }
  expect((await validate("https://other.test", ["allowed.test"])).valid).toBe(false);
  expect((await validate("https://8.8.8.8")).valid).toBe(true);
  expect(lookup).not.toHaveBeenCalled();
});
it("valida todas as respostas DNS e sinaliza falhas transitórias", async () => {
  const url = "https://hooks.example.test";
  const address = { address: "8.8.8.8" };
  lookup
    .mockResolvedValueOnce([address])
    .mockResolvedValueOnce([address, { address: "127.0.0.1" }])
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error("indisponível"));
  expect(await validate(url, ["example.test"])).toMatchObject({
    valid: true,
    resolvedIps: [address.address],
  });
  expect((await validate(url)).valid).toBe(false);
  for (let i = 0; i < 2; i++)
    expect(await validate(url)).toMatchObject({ valid: false, retryable: true });
});
it("aplica escopo e cliente e reinicia a janela após um minuto", async () => {
  vi.useFakeTimers();
  expect(() => requireScope(null, "incidents:read")).toThrow();
  expect(() => requireClient(null, "demo")).toThrow();
  expect(await authenticate(req(), "incidents:read")).toMatchObject({
    success: false,
    status: 403,
  });
  expect(db.where).toHaveBeenCalledWith("keyHash", "==", keyHash);
  vi.advanceTimersByTime(61000);
  const auth = await authenticate(req(), "incidents:write");
  expect(auth.keyRecord).toMatchObject({ id: "user", clientId: "demo" });
  expect(auth.keyRecord).not.toHaveProperty("keyHash");
  db.get.mockRejectedValueOnce(new Error("internal"));
  expect(await authenticate(req())).toEqual({
    success: false,
    status: 500,
    error: "Falha de autenticação.",
  });
});
it("oculta o segredo na listagem e trata registros incompletos", async () => {
  const run = (result, get = hooks.GET) => {
    db.get.mockResolvedValueOnce(principal).mockResolvedValueOnce(result);
    return get(req("id=hook"));
  };
  const response = await run({
    size: 1,
    docs: [{ id: "x", data: () => ({ secret: "0123456789private", active: true }) }],
  });
  const { webhooks } = await response.json();
  expect(webhooks[0]).toEqual({ id: "x", secretPrefix: "0123456789...", active: true });
  expect((await run({ size: 501 })).status).toBe(422);
  expect((await run({ exists: true, data: () => ({}) }, hooks.DELETE)).status).toBe(409);
});
it("filtra entregas por empresa, status e webhook", async () => {
  db.get
    .mockResolvedValueOnce(principal)
    .mockResolvedValueOnce({ docs: [{ id: "id", data: () => ({ status: "FAILED" }) }] });
  const response = await deliveries.GET(req("status=FAILED&webhookId=wh"));
  expect(await response.json()).toEqual({ deliveries: [{ id: "id", status: "FAILED" }] });
  for (const [field, value] of [
    ["status", "FAILED"],
    ["webhookId", "wh"],
    ["clientId", "demo"],
  ])
    expect(db.where).toHaveBeenCalledWith(field, "==", value);
  for (const q of ["status=other", "webhookId=a/b"])
    expect((await deliveries.GET(req(q))).status).toBe(400);
});
it("interrompe pedidos incompletos antes de materializar um registro", async () => {
  db.get.mockResolvedValueOnce({ exists: false });
  expect((await issue(req("", JSON.stringify({ name: "teste", clientId: "demo" })))).status).toBe(
    404
  );
  expect((await incident(req("", "{"))).status).toBe(400);
  expect((await incident(req("", "x".repeat(65537)))).status).toBe(413);
  const body = JSON.stringify({ type: "queda", description: "exemplo" });
  expect((await incident(req("", body, { "idempotency-key": "abc" }))).status).toBe(400);
  expect((await generate(req("", JSON.stringify({ type: "S2220" })))).status).toBe(400);
});
