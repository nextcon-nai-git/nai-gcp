import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  token: vi.fn(),
  fetch: vi.fn(),
  uid: "synthetic-a" as string | null,
  role: "SUPER_ADMIN",
  companyId: "synthetic-company-a",
  loading: false,
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: m.uid ? { uid: m.uid, getIdToken: m.token } : null,
    role: m.role,
    companyId: m.companyId,
    tenantId: null,
    isUserLoading: m.loading,
    userError: null,
  }),
}));
import Page from "./page";

const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
const diagnosis = {
  ok: false,
  code: "AUTHORIZATION",
  message: "Resultado sintético da conta anterior.",
  configuration: {
    provider: "vertex",
    model: "synthetic-model",
    location: "global",
    authentication: "application_default",
    selection: "automatic",
  },
};
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  m.uid = "synthetic-a";
  m.role = "SUPER_ADMIN";
  m.companyId = "synthetic-company-a";
  m.loading = false;
  m.token.mockReset().mockResolvedValue("synthetic-id-token");
  m.fetch.mockReset().mockResolvedValue(response(diagnosis));
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await view.cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("does not show an old diagnosis after the authenticated account changes", async () => {
  const pending = deferred<ReturnType<typeof response>>();
  m.fetch.mockReturnValue(pending.promise);
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  m.uid = "synthetic-b";
  await view.render(<Page />);
  await act(async () => pending.resolve(response(diagnosis)));
  expect(view.container.textContent).not.toContain(diagnosis.message);
  expect(view.button("Testar provedor de IA").disabled).toBe(false);
});

it("does not send a request when a token from the previous context finishes late", async () => {
  const token = deferred<string>();
  m.token.mockReturnValue(token.promise);
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  m.companyId = "synthetic-company-b";
  await view.render(<Page />);
  await act(async () => token.resolve("old-synthetic-token"));
  expect(m.fetch).not.toHaveBeenCalled();
  expect(view.container.textContent).not.toContain(diagnosis.message);
});

it("starts only one provider request for repeated clicks in the same frame", async () => {
  const token = deferred<string>();
  m.token.mockReturnValue(token.promise);
  await view.render(<Page />);
  const button = view.button("Testar provedor de IA");
  await act(async () => {
    button.click();
    button.click();
  });
  expect(m.token).toHaveBeenCalledOnce();
  await act(async () => token.resolve("synthetic-id-token"));
  expect(m.fetch).toHaveBeenCalledOnce();
});

it("rejects malformed diagnostic responses instead of printing undefined fields", async () => {
  m.fetch.mockResolvedValue(response({ message: { private: "synthetic-private" } }));
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  expect(view.container.textContent).toContain("Não foi possível concluir o diagnóstico");
  expect(view.container.textContent).not.toContain("undefined");
  expect(view.container.textContent).not.toContain("synthetic-private");
});

it("shows the effective documented provider without certifying all AI engines", async () => {
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  expect(m.fetch).toHaveBeenCalledWith(
    "/api/admin/ai-diagnostic",
    expect.objectContaining({
      method: "POST",
      cache: "no-store",
      headers: { Authorization: "Bearer synthetic-id-token" },
    })
  );
  expect(view.container.textContent).toContain("IA documental");
  expect(view.container.textContent).toContain("Vertex AI");
  expect(view.container.textContent).toContain("synthetic-model");
  expect(view.container.textContent).toContain("global");
  expect(view.container.textContent).toContain("Credenciais do ambiente (ADC)");
  expect(view.container.textContent).toContain("AUTHORIZATION");
});

it.each(["role", "logout", "loading", "company"])(
  "aborts a diagnostic and clears its result when %s changes",
  async (change) => {
    const pending = deferred<ReturnType<typeof response>>();
    m.fetch.mockReturnValue(pending.promise);
    await view.render(<Page />);
    await view.click("Testar provedor de IA");
    const signal = m.fetch.mock.calls[0][1].signal as AbortSignal;
    if (change === "role") m.role = "ADMIN";
    if (change === "logout") m.uid = null;
    if (change === "loading") m.loading = true;
    if (change === "company") m.companyId = "synthetic-company-b";
    await view.render(<Page />);
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve(response(diagnosis)));
    expect(view.container.textContent).not.toContain(diagnosis.message);
    if (change !== "company")
      expect(view.container.textContent).not.toContain("Testar provedor de IA");
  }
);

it("does not retain an executive overview from a previous context", async () => {
  const pending = deferred<ReturnType<typeof response>>();
  m.fetch.mockReturnValue(pending.promise);
  await view.render(<Page />);
  await view.click("Consultar disponibilidade");
  m.companyId = "synthetic-company-b";
  await view.render(<Page />);
  await act(async () => pending.resolve(response({ issues: [{ source: "synthetic" }] })));
  expect(view.container.textContent).not.toContain("1 pendência");
  expect(view.button("Consultar disponibilidade").disabled).toBe(false);
});

it.each([
  [401, "Sua sessão expirou"],
  [403, "Seu perfil não está autorizado"],
])("separates user access HTTP %s from provider authorization", async (status, message) => {
  m.fetch.mockResolvedValue(
    response({ code: "AUTHORIZATION", message: "synthetic-private" }, Number(status))
  );
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  expect(view.container.textContent).toContain(message);
  expect(view.container.textContent).not.toContain("Código: AUTHORIZATION");
  expect(view.container.textContent).not.toContain("synthetic-private");
});

it("reports a token failure safely and supports a subsequent retry", async () => {
  m.token.mockRejectedValueOnce(new Error("synthetic-private-token-detail"));
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  expect(view.container.textContent).toContain("Não foi possível validar sua sessão");
  expect(view.container.textContent).not.toContain("synthetic-private-token-detail");
  expect(m.fetch).not.toHaveBeenCalled();
  expect(view.button("Testar provedor de IA").disabled).toBe(false);
  await view.click("Testar provedor de IA");
  expect(m.fetch).toHaveBeenCalledOnce();
  expect(view.container.textContent).toContain("Vertex AI");
});

it.each(["token", "fetch", "json"])(
  "bounds a stuck %s phase, ignores late failures and permits retry",
  async (stage) => {
    vi.useFakeTimers();
    const pending = deferred<unknown>();
    if (stage === "token") m.token.mockReturnValueOnce(pending.promise);
    if (stage === "fetch") m.fetch.mockReturnValueOnce(pending.promise);
    if (stage === "json")
      m.fetch.mockResolvedValueOnce({ ...response(diagnosis), json: () => pending.promise });
    await view.render(<Page />);
    await view.click("Testar provedor de IA");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45000);
    });
    expect(view.container.textContent).toContain("tempo limite");
    expect(view.button("Testar provedor de IA").disabled).toBe(false);
    if (stage === "token") expect(m.fetch).not.toHaveBeenCalled();
    else expect(m.fetch.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => pending.reject(new Error("synthetic-late-private-detail")));
    expect(view.container.textContent).not.toContain("synthetic-late-private-detail");
    await view.click("Testar provedor de IA");
    expect(view.container.textContent).toContain("Vertex AI");
  }
);

it.each([
  { ...diagnosis, ok: true },
  { ...diagnosis, configuration: { ...diagnosis.configuration, model: "invalid model text" } },
])("rejects inconsistent or unsafe diagnostic metadata", async (invalid) => {
  m.fetch.mockResolvedValue(response(invalid));
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  expect(view.container.textContent).toContain("Não foi possível concluir o diagnóstico");
  expect(view.container.textContent).not.toContain(diagnosis.message);
  expect(view.container.querySelector("dl")).toBeNull();
});

it("disables requests without a ready user session", async () => {
  m.uid = null;
  await view.render(<Page />);
  expect(view.button("Consultar disponibilidade").disabled).toBe(true);
  expect(view.container.textContent).not.toContain("Testar provedor de IA");
  expect(m.token).not.toHaveBeenCalled();
  expect(m.fetch).not.toHaveBeenCalled();
});

it("shows a structured allowlisted provider reason without inventing it from the status", async () => {
  m.fetch.mockResolvedValue(response({ ...diagnosis, providerReason: "SERVICE_DISABLED" }));
  await view.render(<Page />);
  await view.click("Testar provedor de IA");
  expect(view.container.textContent).toContain("API solicitada está desativada");
  expect(view.container.textContent).toContain("SERVICE_DISABLED");
  m.fetch.mockResolvedValue(response({ ...diagnosis, providerReason: null }));
  await view.click("Testar provedor de IA");
  expect(view.container.textContent).not.toContain("SERVICE_DISABLED");
  expect(view.container.textContent).not.toContain("Motivo informado pelo provedor");
});
