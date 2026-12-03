// @vitest-environment node
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, it, vi, beforeEach } from "vitest";
const mocks = vi.hoisted(() => ({ credentials: vi.fn(), read: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/integrations/meta-pilot-store", () => ({
  credentials: mocks.credentials,
  readPilot: mocks.read,
  saveEvents: mocks.save,
}));
import { GET, POST } from "./route";
const endpoint = "https://nai.local/api/integrations/whatsapp-meta/webhook";
const config = { revision: "test", phoneNumberId: "12345", recipient: "5511999990000" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.credentials.mockResolvedValue({ appSecret: "test-secret", verifyToken: "test-token" });
  mocks.read.mockResolvedValue(config);
});
it("responde ao desafio de assinatura somente com o token correto", async () => {
  const mk = (token: string) =>
    new NextRequest(endpoint + "?hub.mode=subscribe&hub.challenge=123&hub.verify_token=" + token);
  expect((await GET(mk("other"))).status).toBe(403);
  expect(await (await GET(mk("test-token"))).text()).toBe("123");
});
it("aceita o texto assinado e descarta dados antes de gravar eventos de outra origem", async () => {
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "12345" },
              messages: [
                {
                  id: "fake-id",
                  from: config.recipient,
                  timestamp: "1700000000",
                  type: "text",
                  text: { body: "teste" },
                },
                {
                  id: "another",
                  from: "5511999990001",
                  timestamp: "1700000000",
                  type: "text",
                  text: { body: "fora" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const mk = (sig: string) =>
    new NextRequest(endpoint, {
      method: "POST",
      headers: { "x-hub-signature-256": sig },
      body: raw,
    });
  expect((await POST(mk("bad"))).status).toBe(403);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(
    (await POST(mk("sha256=" + createHmac("sha256", "test-secret").update(raw).digest("hex"))))
      .status
  ).toBe(200);
  expect(mocks.save).toHaveBeenCalledWith(config, [
    { kind: "incoming", id: "fake-id", at: 1700000000000, text: "teste" },
  ]);
});
