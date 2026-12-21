// @vitest-environment node
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { createHmac } from "node:crypto";
import * as route from "../app/api/integrations/whatsapp-meta/route";
import * as webhook from "../app/api/integrations/whatsapp-meta/webhook/route";
import { pilotEvents } from "../lib/integrations/meta-pilot";
import {
  readPilot,
  savePilot,
  pilotFeed,
  saveEvents,
  sendPilot,
} from "../lib/integrations/meta-pilot-store";
const { db, access } = vi.hoisted(() => {
  const db = {
    set: vi.fn(),
    create: vi.fn(),
    commit: vi.fn(),
    update: vi.fn(),
    get: vi.fn(),
    runTransaction: (fn) => fn(db),
  };
  for (const name of ["collection", "doc", "limit", "orderBy", "batch"])
    db[name] = vi.fn().mockReturnThis();
  return { db, access: vi.fn() };
});
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../firebase/config", () => ({ firebaseConfig: { projectId: "demo" } }));
vi.mock("../lib/auth/require-auth", () => ({
  requireAuth: async () => ({ uid: "user", role: "ADMIN" }),
}));
vi.mock("googleapis/build/src/apis/secretmanager", () => ({
  auth: { GoogleAuth: class {} },
  secretmanager: () => ({ projects: { secrets: { versions: { access } } } }),
}));
const numbers = { phoneNumberId: "123456", recipient: "5500000000000" };
const revision = "45679956-0889-45db-b54d-2536853b54ac";
const config = { ...numbers, revision };
const snap = (value) => ({ data: () => value, get: (key) => value?.[key], exists: !!value });
const post = (data) =>
  new NextRequest("https://nai.test/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
const key = "mock";
const secret = Buffer.from(
  JSON.stringify({ accessToken: key, appSecret: key, verifyToken: key })
).toString("base64");
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01"));
  vi.stubGlobal("fetch", vi.fn());
  db.get.mockReset().mockResolvedValue(snap(config));
  access.mockResolvedValue({ data: { payload: { data: secret } } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("valida revisões, ignora repetições e preserva autoria", async () => {
  db.get.mockResolvedValueOnce(snap({}));
  expect(await readPilot()).toBeNull();
  await expect(savePilot(numbers, null, "user")).rejects.toMatchObject({ status: 409 });
  await savePilot(numbers, revision, "user");
  expect(db.set).not.toHaveBeenCalled();
  await savePilot({ ...numbers, recipient: "551234567890" }, revision, "user");
  expect(db.set).toHaveBeenCalledWith(
    db,
    expect.objectContaining({ updatedBy: "user", revision: expect.not.stringMatching(revision) })
  );
});
it("deduplica mensagens e mantém estados diferentes em lotes de até 350", async () => {
  const one = { kind: "status", id: "e", at: 1, text: "sent" };
  const incoming = Array.from({ length: 349 }, (_, i) => ({
    kind: "incoming",
    id: String(i),
    at: i,
    text: "exemplo",
  }));
  await saveEvents(config, [one, one, { ...one, text: "read" }, ...incoming]);
  expect(db.set).toHaveBeenCalledTimes(351);
  expect(db.commit).toHaveBeenCalledTimes(2);
});
it("ordena o feed sem confundir última entrada e última saída", async () => {
  for (const at of [1, 3, 2])
    db.get.mockResolvedValueOnce({ docs: [{ ...snap({ at }), id: "demo" }] });
  const feed = await pilotFeed(config);
  expect(feed.lastIncoming).toBe(1);
  expect(feed.events.map((e) => e.kind)).toEqual(["outgoing", "status", "incoming"]);
});
it("desconsidera eventos sem data e rejeita chamadas incompletas", async () => {
  const value = {
    messaging_product: "whatsapp",
    metadata: { phone_number_id: numbers.phoneNumberId },
    messages: [{ from: numbers.recipient, type: "text", text: { body: "oi" }, id: "x" }],
  };
  expect(
    pilotEvents(
      { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value }] }] },
      config
    )
  ).toEqual([]);
  expect((await webhook.GET(post({}))).status).toBe(400);
  const signature = "sha256=" + createHmac("sha256", key).update("{").digest("hex");
  const request = new NextRequest("https://nai.test/", {
    method: "POST",
    body: "{",
    headers: { "x-hub-signature-256": signature },
  });
  expect((await webhook.POST(request)).status).toBe(400);
});
it("distingue indisponibilidade de credenciais, rejeição e confirmação do telefone", async () => {
  vi.advanceTimersByTime(120000);
  const check = () => route.POST(post({ action: "check", revision }));
  access.mockRejectedValueOnce(new Error("offline"));
  expect((await check()).status).toBe(503);
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ id: "outro" }))
    .mockResolvedValueOnce(Response.json({ id: numbers.phoneNumberId }));
  expect((await check()).status).toBe(424);
  expect((await check()).status).toBe(424);
  expect((await check()).status).toBe(200);
});
it("interrompe envio com revisão vencida e registra recusas e confirmações", async () => {
  db.get.mockResolvedValueOnce(snap(null)).mockResolvedValueOnce(snap(null));
  await expect(sendPilot(config, "id", null, "user")).rejects.toMatchObject({ status: 409 });
  expect(fetch).not.toHaveBeenCalled();
  const send = () => {
    db.get
      .mockResolvedValueOnce(snap(config))
      .mockResolvedValueOnce(snap(config))
      .mockResolvedValueOnce(snap(null));
    return route.POST(post({ action: "send", requestId: revision, revision, body: null }));
  };
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ messages: [{ id: "item" }] }));
  expect((await send()).status).toBe(422);
  expect(db.update).toHaveBeenLastCalledWith({ state: "rejected" });
  expect((await send()).status).toBe(200);
  expect(db.update).toHaveBeenLastCalledWith({ state: "accepted", id: "item" });
});
