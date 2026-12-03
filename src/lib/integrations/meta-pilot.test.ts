// @vitest-environment node
import { createHmac } from "node:crypto";
import { it, expect } from "vitest";
import { pilotEvents, replyWindowOpen, verifySignature, verifyChallenge } from "./meta-pilot";
const config = { phoneNumberId: "12345", recipient: "5511999990000" };
it("confere a assinatura sobre os bytes recebidos e o token de verificação", () => {
  const raw = Buffer.from('{"a": 1}');
  const secret = "synthetic";
  const sig = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  expect(verifySignature(raw, sig, secret)).toBe(true);
  expect(verifySignature(Buffer.from('{"a":1}'), sig, secret)).toBe(false);
  expect(verifySignature(raw, "", secret)).toBe(false);
  expect(verifyChallenge(secret, secret)).toBe(true);
  expect(verifyChallenge("", "")).toBe(false);
});
it("seleciona texto e confirmação do par cadastrado mesmo em lotes mistos", () => {
  const m = {
    id: "in",
    from: config.recipient,
    type: "text",
    timestamp: "1750000000",
    text: { body: "teste" },
  };
  const s = {
    id: "out",
    recipient_id: config.recipient,
    status: "delivered",
    timestamp: "1750000001",
  };
  const value = {
    messaging_product: "whatsapp",
    metadata: { phone_number_id: config.phoneNumberId },
    messages: [m, { ...m, from: "5511999990001" }],
    statuses: [s, { ...s, status: "invalid" }],
  };
  const changes = [
    { field: "messages", value },
    { field: "messages", value: { ...value, metadata: { phone_number_id: "67890" } } },
  ];
  expect(
    pilotEvents({ object: "whatsapp_business_account", entry: [{ changes }] }, config)
  ).toEqual([
    { kind: "incoming", id: "in", at: 1750000000000, text: "teste" },
    { kind: "status", id: "out", at: 1750000001000, text: "delivered" },
  ]);
});
it("confere a janela de resposta pelo horário da mensagem recebida", () => {
  const now = 1800000000000;
  expect(replyWindowOpen(now - 100, now)).toBe(true);
  for (const at of [undefined, now + 1000, now - 86400000])
    expect(replyWindowOpen(at, now)).toBe(false);
});
