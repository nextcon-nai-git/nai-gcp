// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AuthError } from "@/lib/auth/errors";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  provider: vi.fn(),
  generate: vi.fn(),
  config: vi.fn(),
}));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: m.auth }));
vi.mock("@/services/pgr-ai-provider", () => ({
  getPgrAi: m.provider,
  getPgrAiConfiguration: m.config,
}));
import { POST } from "./route";

const configuration = {
  provider: "vertex",
  model: "synthetic-model",
  location: "global",
  authentication: "application_default",
  selection: "automatic",
};
const request = () =>
  new NextRequest("https://nai.test/api/admin/ai-diagnostic", { method: "POST" });
beforeEach(() => {
  vi.resetAllMocks();
  m.auth.mockResolvedValue({ uid: "synthetic-admin", role: "SUPER_ADMIN" });
  m.config.mockReturnValue(configuration);
  m.provider.mockReturnValue({ generate: m.generate });
  m.generate.mockResolvedValue({ text: "OK" });
});
afterEach(() => vi.useRealTimers());

it("reports the effective provider without returning its output or credentials", async () => {
  m.generate.mockResolvedValue({ text: "synthetic-private-model-output" });
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const body = await response.json();
  expect(body).toMatchObject({ ok: true, code: "RESPONDED", configuration });
  expect(JSON.stringify(body)).not.toContain("synthetic-private-model-output");
});

it.each(["", "   "])("does not call an empty response successful (%j)", async (text) => {
  m.generate.mockResolvedValue({ text });
  const body = await (await POST(request())).json();
  expect(body).toMatchObject({ ok: false, code: "EMPTY_RESPONSE", configuration });
});

it.each(["ADMIN", "DOCTOR", "SCOPED_PROVIDER"])(
  "keeps diagnosis restricted for %s",
  async (role) => {
    m.auth.mockResolvedValue({ uid: "synthetic", role });
    expect((await POST(request())).status).toBe(403);
    expect(m.provider).not.toHaveBeenCalled();
    expect(m.config).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
  }
);

it("keeps user authentication failures separate from provider authorization failures", async () => {
  m.auth.mockRejectedValue(new AuthError("Sessão expirada.", 401));
  const response = await POST(request());
  expect(response.status).toBe(401);
  expect(m.provider).not.toHaveBeenCalled();
  expect(m.generate).not.toHaveBeenCalled();
});

it("returns a sanitized provider authorization diagnosis for an authorized administrator", async () => {
  m.generate.mockRejectedValue({
    status: "PERMISSION_DENIED",
    message: "synthetic-secret-content",
  });
  const response = await POST(request());
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ ok: false, code: "AUTHORIZATION", configuration });
  expect(JSON.stringify(body)).not.toContain("synthetic-secret-content");
});

it.each(["disabled", "unconfigured"])(
  "does not invoke an unavailable provider (%s)",
  async (provider) => {
    const unavailable = {
      provider,
      model: null,
      location: null,
      authentication: "none",
      selection: provider === "disabled" ? "explicit" : "automatic",
    };
    m.config.mockReturnValue(unavailable);
    m.provider.mockReturnValue(null);
    const response = await POST(request());
    expect(await response.json()).toMatchObject({
      ok: false,
      code: "NOT_CONFIGURED",
      configuration: unavailable,
    });
    expect(m.generate).not.toHaveBeenCalled();
  }
);

it("bounds a provider that ignores cancellation and does not expose late failures", async () => {
  vi.useFakeTimers();
  let reject: (error: unknown) => void = () => {};
  m.generate.mockReturnValue(
    new Promise((_, no) => {
      reject = no;
    })
  );
  const pending = POST(request());
  await vi.advanceTimersByTimeAsync(30000);
  const body = await (await pending).json();
  expect(body).toMatchObject({ ok: false, code: "TIMEOUT", configuration });
  expect(m.generate.mock.calls[0][0].abortSignal.aborted).toBe(true);
  reject(new Error("synthetic-late-provider-detail"));
  await Promise.resolve();
  expect(JSON.stringify(body)).not.toContain("synthetic-late-provider-detail");
  expect(vi.getTimerCount()).toBe(0);
});

it("validates configuration metadata before invoking the provider or exposing it", async () => {
  m.config.mockReturnValue({
    ...configuration,
    model: "invalid model with synthetic-private-content",
  });
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("synthetic-private-content");
  expect(m.provider).not.toHaveBeenCalled();
  expect(m.generate).not.toHaveBeenCalled();
});

it("reports an allowlisted provider reason while discarding resource metadata and free text", async () => {
  m.generate.mockRejectedValue({
    status: "PERMISSION_DENIED",
    message: "synthetic-private-message",
    detail: {
      error: {
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "SERVICE_DISABLED",
            metadata: {
              resource: "projects/synthetic-private-project",
              key: "synthetic-private-key",
            },
          },
        ],
      },
    },
  });
  const body = await (await POST(request())).json();
  expect(body).toMatchObject({
    ok: false,
    code: "AUTHORIZATION",
    providerReason: "SERVICE_DISABLED",
  });
  expect(JSON.stringify(body)).not.toContain("synthetic-private");
});
