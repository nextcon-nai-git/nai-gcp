// @vitest-environment jsdom
import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";
import OperationsPage from "@/app/admin/operations/page";

const m = vi.hoisted(() => ({
  user: vi.fn(),
  token: vi.fn(),
  params: vi.fn(),
  fetch: vi.fn(),
  assign: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: m.user }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));
vi.mock("next/navigation", () => ({ useSearchParams: m.params }));
vi.mock("@/components/operations/operational-status-panel", () => ({
  OperationalStatusPanel: () => <div>Painel operacional</div>,
}));
vi.mock("@/components/ui/button", () => ({ Button: "button" }));

const admin = { user: { uid: "test-owner" }, role: "SUPER_ADMIN" };
const verify = "Verificar conexão";
const connect = "Autorizar no Google";
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const authorization = "https://accounts.google.com/o/oauth2/v2/auth?scope=" + scope;
const response = (data: unknown, ok = true) => ({ ok, json: async () => data });
let view: ReturnType<typeof ui>;

beforeEach(() => {
  vi.resetAllMocks();
  view = ui();
  m.user.mockReturnValue(admin);
  m.token.mockResolvedValue("test-token");
  m.params.mockReturnValue(new URLSearchParams());
  vi.stubEnv("NAI_OP_GMAIL_ORIGIN", "https://nai.example.org");
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await view.cleanup();
});

it("keeps the operations panel available when the consent feature is disabled", async () => {
  vi.stubEnv("NAI_OP_GMAIL_ORIGIN", "");
  await view.render(<OperationsPage />);
  expect(view.container.textContent).toBe("Painel operacional");
  expect(m.user).not.toHaveBeenCalled();
});
it.each([{ user: null }, { role: "ADMIN" }, { role: "OPERATIONS" }])(
  "hides the connection controls outside global administration: %j",
  async (change) => {
    m.user.mockReturnValue({ ...admin, ...change });
    await view.render(<OperationsPage />);
    expect(view.container.querySelector("button")).toBeNull();
    expect(m.fetch).not.toHaveBeenCalled();
  }
);
it.each([
  ["conectado", "Verifique a conexão"],
  ["cancelado", "Autorização cancelada"],
  ["falha", "Não foi possível validar"],
  ["unrecognized", ""],
])("presents the callback hint for %s without making requests", async (result, hint) => {
  m.params.mockReturnValue(new URLSearchParams({ gmailOperacional: result }));
  await view.render(<OperationsPage />);
  const status = view.container.querySelector('[role="status"]')?.textContent;
  if (hint) expect(status).toContain(hint);
  else expect(status).toBe("");
  expect(m.fetch).not.toHaveBeenCalled();
});
it("locks both buttons during verification and reports only confirmed success", async () => {
  const pending = deferred<ReturnType<typeof response>>();
  m.fetch.mockReturnValue(pending.promise);
  await view.render(<OperationsPage />);
  await view.click(verify);
  expect(m.token).toHaveBeenCalledWith("test-owner");
  expect(m.fetch).toHaveBeenCalledWith("/api/admin/gmail-operacional", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" },
    body: JSON.stringify({ action: "verify" }),
  });
  expect(view.button(connect).disabled).toBe(true);
  expect(view.button(verify).disabled).toBe(true);
  expect(view.container.textContent).toContain("Verificando");
  await act(async () => pending.resolve(response({ verified: true })));
  expect(view.container.textContent).toContain("verificados agora");
  expect(view.button(connect).disabled).toBe(false);
  expect(view.button(verify).disabled).toBe(false);
});
it.each([response({ verified: false }), response({ verified: true }, false)])(
  "never treats a failed or unverified response as confirmation",
  async (failure) => {
    m.fetch.mockResolvedValue(failure);
    await view.render(<OperationsPage />);
    await view.click(verify);
    expect(view.container.textContent).toContain("Conexão não verificada");
    expect(view.button(verify).disabled).toBe(false);
  }
);
it.each([
  [authorization, true],
  [authorization.replace("accounts.google.com", "test.example.org"), false],
  [authorization.replace("/auth?", "/other?"), false],
  [authorization + "%20gmail.send", false],
] as const)(
  "checks the consent destination and exact scope before navigation: %s",
  async (url, ok) => {
    m.fetch.mockResolvedValue(response({ url }));
    await view.render(<OperationsPage />);
    vi.stubGlobal("window", Object.create(window, { location: { value: { assign: m.assign } } }));
    await view.click(connect);
    expect(m.fetch).toHaveBeenCalledWith(
      "/api/admin/gmail-operacional",
      expect.objectContaining({ body: JSON.stringify({ action: "connect" }) })
    );
    if (ok) expect(m.assign).toHaveBeenCalledWith(authorization);
    else {
      expect(m.assign).not.toHaveBeenCalled();
      expect(view.container.textContent).toContain("Conexão não verificada");
    }
  }
);
