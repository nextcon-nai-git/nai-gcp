import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred } from "../../../../tests/ui/harness";
const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { uid: "admin", getIdToken: vi.fn() },
  profile: {
    role: "ADMIN",
    companyId: "nextcon" as string | null,
    tenantId: null as string | null,
    isUserLoading: false,
    userError: null as Error | null,
  },
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: mocks.user, ...mocks.profile }) }));
import { SocDashboard } from "./soc-dashboard";
const snapshot = {
  schemaVersion: 1,
  source: "SOC · consulta manual",
  observedAt: "2026-01-15T12:00:00Z",
  dueSoonEnd: "2026-02-14",
  inactiveExcluded: 0,
  activeCompanies: [
    { id: "101", name: "Empresa A" },
    { id: "102", name: "Empresa B" },
  ],
  reports: [],
  administrativeTasks: [],
  limitation: "Aguardando leitura.",
};
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.user = { uid: "admin", getIdToken: vi.fn().mockResolvedValue("token") };
  mocks.profile = {
    role: "ADMIN",
    companyId: "nextcon",
    tenantId: null,
    isUserLoading: false,
    userError: null,
  };
  mocks.fetch.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({ snapshot, canPublish: true, version: null }),
  });
  vi.stubGlobal("fetch", mocks.fetch);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function importDraft(contents: Promise<string> = Promise.resolve(JSON.stringify(snapshot))) {
  const file = new File([], "levantamento-sintetico.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: () => contents });
  const input = host.querySelector('input[type="file"][accept="application/json,.json"]')!;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}
const publishButton = () =>
  [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Publicar levantamento"
  )!;

it("does not publish after leaving the dashboard while the identity token is pending", async () => {
  await act(async () => root.render(<SocDashboard />));
  await importDraft();
  const token = deferred<string>();
  mocks.user.getIdToken.mockReturnValueOnce(token.promise);
  await act(async () => publishButton().click());
  await act(async () => root.render(null));
  await act(async () => token.resolve("old-token"));
  expect(mocks.fetch.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(0);
});

it.each(["company", "role", "tenant", "loading", "error"])(
  "clears dashboard records and local publication drafts on profile change: %s",
  async (change) => {
    await act(async () => root.render(<SocDashboard />));
    await importDraft();
    expect(host.textContent).toContain("Prévia:");
    mocks.fetch.mockReturnValueOnce(deferred<unknown>().promise);
    if (change === "company") mocks.profile.companyId = "new-company";
    if (change === "role") mocks.profile.role = "OPERATIONS";
    if (change === "tenant") mocks.profile.tenantId = "company-tenant";
    if (change === "loading") mocks.profile.isUserLoading = true;
    if (change === "error") mocks.profile.userError = Error("profile-unavailable");
    await act(async () => root.render(<SocDashboard />));
    expect(host.textContent).not.toContain("Empresa A");
    expect(host.textContent).not.toContain("Prévia:");
    expect(publishButton()).toBeUndefined();
  }
);

it.each(["token", "fetch", "body"])("recovers from a stalled dashboard %s stage", async (stage) => {
  vi.useFakeTimers();
  const pending = deferred<unknown>();
  if (stage === "token") mocks.user.getIdToken.mockReturnValueOnce(pending.promise);
  if (stage === "fetch") mocks.fetch.mockReturnValueOnce(pending.promise);
  if (stage === "body")
    mocks.fetch.mockResolvedValueOnce({ ok: true, json: () => pending.promise });
  await act(async () => root.render(<SocDashboard />));
  await act(async () => vi.advanceTimersByTimeAsync(45000));
  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/tempo limite/i);
  const reload = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Recarregar painel")
  )!;
  expect(reload.disabled).toBe(false);
  await act(async () => reload.click());
  expect(host.textContent).toContain("Empresa A");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await act(async () =>
    pending.resolve(
      stage === "token"
        ? "late-token"
        : stage === "fetch"
          ? { ok: true, json: async () => ({ snapshot: null }) }
          : { snapshot: null }
    )
  );
  expect(host.textContent).toContain("Empresa A");
});

it.each(["fetch", "body"])(
  "keeps an uncertain publication draft after a late %s response",
  async (stage) => {
    vi.useFakeTimers();
    await act(async () => root.render(<SocDashboard />));
    await importDraft();
    const pending = deferred<unknown>();
    if (stage === "fetch") mocks.fetch.mockReturnValueOnce(pending.promise);
    else mocks.fetch.mockResolvedValueOnce({ ok: true, json: () => pending.promise });
    await act(async () => publishButton().click());
    const request = mocks.fetch.mock.calls.find(([, options]) => options?.method === "PUT")!;
    await act(async () => vi.advanceTimersByTimeAsync(45000));
    expect(request[1].signal.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "publicação não confirmada"
    );
    expect(host.textContent).toContain("Prévia:");
    expect(publishButton().disabled).toBe(false);
    const late = { snapshot, version: "confirmed-late", canPublish: true };
    await act(async () =>
      pending.resolve(stage === "fetch" ? { ok: true, json: async () => late } : late)
    );
    expect(host.textContent).not.toContain("Levantamento publicado no painel interno.");
    expect(host.textContent).toContain("Prévia:");
    expect(mocks.fetch.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(
      1
    );
  }
);

it("does not send a prepared publication after the same account loses its SOC role", async () => {
  await act(async () => root.render(<SocDashboard />));
  await importDraft();
  const token = deferred<string>();
  mocks.user.getIdToken.mockReturnValueOnce(token.promise);
  await act(async () => publishButton().click());
  mocks.profile.role = "DOCTOR";
  await act(async () => root.render(<SocDashboard />));
  await act(async () => token.resolve("previous-role-token"));
  expect(mocks.fetch.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(0);
  expect(host.textContent).not.toContain("Prévia:");
  expect(host.textContent).not.toContain("Empresa A");
});

it("clears protected records and publication controls when the server revokes access", async () => {
  await act(async () => root.render(<SocDashboard />));
  await importDraft();
  mocks.fetch.mockResolvedValueOnce({
    ok: false,
    status: 403,
    json: async () => ({ error: "Acesso revogado." }),
  });
  await act(async () => publishButton().click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("equipe interna autorizada");
  expect(host.textContent).not.toContain("Empresa A");
  expect(host.textContent).not.toContain("Prévia:");
  expect(publishButton()).toBeUndefined();
});

it("removes protected data on a 403 even when its body is not JSON", async () => {
  await act(async () => root.render(<SocDashboard />));
  await importDraft();
  const json = vi.fn().mockRejectedValue(new SyntaxError("HTML response"));
  mocks.fetch.mockResolvedValueOnce({ ok: false, status: 403, json });
  await act(async () => publishButton().click());
  expect(json).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("equipe interna autorizada");
  expect(host.textContent).not.toContain("Empresa A");
  expect(host.textContent).not.toContain("Prévia:");
  expect(publishButton()).toBeUndefined();
});

it("preserves the draft and expected version after a rejected publication", async () => {
  await act(async () => root.render(<SocDashboard />));
  await importDraft();
  mocks.fetch.mockResolvedValueOnce({
    ok: false,
    status: 409,
    json: async () => ({ error: "Versão alterada. Recarregue o painel." }),
  });
  await act(async () => publishButton().click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Versão alterada");
  expect(host.textContent).toContain("Prévia:");
  expect(publishButton().disabled).toBe(false);
  const sent = mocks.fetch.mock.calls.find(([, options]) => options?.method === "PUT")!;
  expect(JSON.parse(sent[1].body)).toMatchObject({
    expectedVersion: null,
    snapshot: { source: snapshot.source },
  });
});

it("keeps a draft available when publication times out before any request was sent", async () => {
  vi.useFakeTimers();
  await act(async () => root.render(<SocDashboard />));
  await importDraft();
  const token = deferred<string>();
  mocks.user.getIdToken.mockReturnValueOnce(token.promise);
  await act(async () => publishButton().click());
  await act(async () => vi.advanceTimersByTimeAsync(45000));
  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/tempo limite/i);
  expect(publishButton().disabled).toBe(false);
  await act(async () => token.resolve("late-token"));
  expect(mocks.fetch.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(0);
});

it("does not publish twice when clicks share the same render", async () => {
  await act(async () => root.render(<SocDashboard />));
  await importDraft();
  mocks.fetch.mockReturnValueOnce(deferred<unknown>().promise);
  const button = publishButton();
  await act(async () => {
    button.click();
    button.click();
  });
  expect(mocks.fetch.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
});

it("does not retain a file preview that finishes reading after the same account changes scope", async () => {
  await act(async () => root.render(<SocDashboard />));
  const file = deferred<string>();
  await importDraft(file.promise);
  mocks.profile.companyId = "new-company";
  await act(async () => root.render(<SocDashboard />));
  await act(async () => file.resolve(JSON.stringify(snapshot)));
  expect(host.textContent).not.toContain("Prévia:");
  expect(publishButton()).toBeUndefined();
});
it("retains two companies prepared consecutively before the shared publication", async () => {
  await act(async () => root.render(<SocDashboard />));
  for (const [id, name] of [
    ["101", "Empresa A"],
    ["102", "Empresa B"],
  ]) {
    const select = Array.from(host.querySelectorAll("select")).find((s) =>
      Array.from(s.options).some((o) => o.value === id)
    )!;
    await act(async () => {
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const file = new File([], "convocacao.csv");
    Object.defineProperty(file, "arrayBuffer", {
      value: async () =>
        new TextEncoder().encode(
          `CNPJ DA UNIDADE,Apelido da Empresa,UNIDADE,Exame,Refazer em,Código Funcionario,Situação\n11.222.333/0001-81,${name},Matriz,Clínico,01/01/2026,1,Ativo`
        ).buffer,
    });
    const input = host.querySelector('input[type="file"][accept=".csv,text/csv"]')!;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const check = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => check.click());
    const prepare = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Preparar publicação deste resumo"
    )!;
    expect(prepare.disabled).toBe(false);
    await act(async () => prepare.click());
  }
  expect(host.textContent).toContain("Convocação: 2 empresas com resumo de exames");
  expect(host.textContent).toContain("Prévia não publicada");
  expect(mocks.fetch.mock.calls.filter(([, o]) => o?.method === "PUT")).toHaveLength(0);
});
