// @vitest-environment node
import { it, expect, vi } from "vitest";
import { NotificationService } from "../services/notification-service";
import { postWebhook } from "../services/webhooks/post-webhook";
vi.mock("../lib/webhook-security-guard", () => ({
  validateWebhookTargetUrl: async (url) => ({
    valid: true,
    normalizedUrl: url,
    resolvedIps: ["192.0.2.1"],
  }),
}));
vi.mock("../services/webhooks/post-webhook", () => ({ postWebhook: vi.fn() }));
vi.mock("../lib/logger", () => ({
  maskPhone: () => "***",
  logger: { error: vi.fn(), warn: vi.fn() },
}));
const alerts = () =>
  NotificationService.calculateExpirations(
    [7, 8, 16].map((day) => ({
      id: String(day),
      employeeId: "example",
      employeeName: "Teste",
      name: "Exame",
      riskDegree: 1,
      validUntil: "2026-12-" + String(day + 1).padStart(2, "0"),
    })),
    new Date("2026-12-01T00:00Z")
  );
it("distinguishes the 7 and 15 day warning boundaries for a standard alert", () => {
  expect(alerts().map((a) => [a.daysRemaining, a.severity])).toEqual([
    [7, "critical"],
    [8, "warning"],
    [16, "info"],
  ]);
});
it("keeps unsuccessful delivery attempts separate from successful messages and masks the destination", async () => {
  const send = () =>
    NotificationService.sendWhatsAppAlert(alerts()[0], "00000000000", "https://example.invalid");
  postWebhook
    .mockResolvedValueOnce({ ok: false, status: 503 })
    .mockRejectedValueOnce(new Error("offline"));
  await expect(send()).resolves.toMatchObject({
    success: false,
    status: "FAILED",
    maskedPhone: "***",
    error: "Webhook retornou status 503",
  });
  await expect(send()).resolves.toMatchObject({
    success: false,
    status: "FAILED",
    maskedPhone: "***",
    error: expect.stringMatching(/indisponível/),
  });
});
