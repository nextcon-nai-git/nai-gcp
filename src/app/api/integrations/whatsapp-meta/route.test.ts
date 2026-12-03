// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  send: vi.fn(),
  feed: vi.fn(),
  keys: vi.fn(),
}));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: mocks.auth }));
vi.mock("@/lib/integrations/meta-pilot-store", () => ({
  readPilot: mocks.read,
  savePilot: mocks.save,
  sendPilot: mocks.send,
  pilotFeed: mocks.feed,
  credentials: mocks.keys,
}));
import { GET, POST } from "./route";
const rev = "de305d54-75b4-431b-adb2-eb6b9e546014";
const config = { phoneNumberId: "12345", recipient: "5511999990000", revision: rev };
const req = (data?: unknown) =>
  new NextRequest(
    "https://nai.local/api/integrations/whatsapp-meta",
    data
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(data),
        }
      : undefined
  );
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ uid: "staff", role: "ADMIN", tenantId: null });
  mocks.read.mockResolvedValue(config);
});
it("apresenta a espera pelo número sem buscar credenciais nem iniciar envios", async () => {
  mocks.read.mockResolvedValue(null);
  const res = await GET(req());
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ config: null, events: [] });
  expect(mocks.keys).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});
it("isola o cadastro e a conversa de empresas clientes", async () => {
  mocks.auth.mockResolvedValue({ uid: "staff", role: "ADMIN", tenantId: "empresa" });
  expect((await GET(req())).status).toBe(403);
  expect(mocks.read).not.toHaveBeenCalled();
});
it("permite configurar o piloto sem enviar mensagens", async () => {
  const res = await POST(req({ action: "configure", ...config }));
  expect(res.status).toBe(200);
  expect(mocks.save).toHaveBeenCalledWith(
    { phoneNumberId: config.phoneNumberId, recipient: config.recipient },
    rev,
    "staff"
  );
  expect(mocks.send).not.toHaveBeenCalled();
});
it("impede cadastro pelo operador e recusa destinatário avulso no envio", async () => {
  mocks.auth.mockResolvedValue({ uid: "staff", role: "OPERATIONS", tenantId: null });
  expect((await POST(req({ action: "configure", ...config }))).status).toBe(403);
  expect(
    (
      await POST(
        req({
          action: "send",
          revision: rev,
          requestId: rev,
          body: "Teste",
          recipient: "5511999990001",
        })
      )
    ).status
  ).toBe(400);
  expect(mocks.send).not.toHaveBeenCalled();
});
it("bloqueia envio após troca do número revisado", async () => {
  expect(
    (
      await POST(
        req({
          action: "send",
          revision: "11111111-1111-4111-8111-111111111111",
          requestId: rev,
          body: null,
        })
      )
    ).status
  ).toBe(409);
  expect(mocks.send).not.toHaveBeenCalled();
});
