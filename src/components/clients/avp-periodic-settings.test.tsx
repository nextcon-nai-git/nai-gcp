import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  user: { uid: "synthetic-admin", getIdToken: vi.fn() },
  role: "ADMIN",
  tenantId: null as string | null,
  fetch: vi.fn(),
  saved: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => m }));
import { AvpPeriodicSettings } from "./avp-periodic-settings";

let view: ReturnType<typeof ui>;
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const current = {
  campaignUrl: "https://example.com/synthetic-campaign",
  accreditationUrl: "https://example.com/synthetic-accreditation",
  revision: "revision-1",
  schedulerSeenAt: null,
  readerEmail: "reader@example.com",
};
const saved = { revision: "revision-2", sourceRows: 2, municipalities: 1, clinics: 1 };
const writes = () => m.fetch.mock.calls.filter(([, init]) => init?.method === "POST");

beforeEach(() => {
  view = ui();
  m.role = "ADMIN";
  m.tenantId = null;
  m.user = { uid: "synthetic-admin", getIdToken: vi.fn().mockResolvedValue("synthetic-token") };
  m.saved.mockReset();
  m.fetch
    .mockReset()
    .mockImplementation(async (_url: string, init?: RequestInit) =>
      response(init?.method === "POST" ? saved : current)
    );
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await view.cleanup();
  vi.unstubAllGlobals();
});
async function open() {
  await view.render(<AvpPeriodicSettings onSaved={m.saved} />);
  await view.click("Fontes e atualização");
  expect(view.button("Validar e conectar fontes").disabled).toBe(false);
}

it("can close a pending source lookup without sending the abandoned GET", async () => {
  const token = deferred<string>();
  m.user.getIdToken.mockReturnValue(token.promise);
  await view.render(<AvpPeriodicSettings onSaved={m.saved} />);
  await view.click("Fontes e atualização");
  expect(view.button("Fontes e atualização").disabled).toBe(false);
  await view.click("Fontes e atualização");
  expect(document.querySelector('input[aria-label="Planilha da campanha"]')).toBeNull();
  await act(async () => token.resolve("abandoned-token"));
  expect(m.fetch).not.toHaveBeenCalled();
  expect(m.saved).not.toHaveBeenCalled();
});

it.each(["unmount", "account", "role", "tenant"])(
  "does not dispatch a pending configuration after %s changes during token lookup",
  async (change) => {
    await open();
    const token = deferred<string>();
    m.user.getIdToken.mockReturnValue(token.promise);
    await view.click("Validar e conectar fontes");
    if (change === "account")
      m.user = { uid: "another-admin", getIdToken: vi.fn().mockResolvedValue("another-token") };
    if (change === "role") m.role = "OPERATIONS";
    if (change === "tenant") m.tenantId = "synthetic-client";
    await view.render(change === "unmount" ? null : <AvpPeriodicSettings onSaved={m.saved} />);
    await act(async () => token.resolve("stale-token"));
    expect(writes()).toHaveLength(0);
    expect(m.saved).not.toHaveBeenCalled();
  }
);

it("does not report a stale configuration success after unmount", async () => {
  await open();
  const pending = deferred<Response>();
  m.fetch.mockReturnValueOnce(pending.promise);
  await view.click("Validar e conectar fontes");
  expect(writes()).toHaveLength(1);
  await view.render(null);
  await act(async () => pending.resolve(response(saved)));
  expect(m.saved).not.toHaveBeenCalled();
});

it("starts only one configuration and locks the sources while it is pending", async () => {
  await open();
  const pending = deferred<Response>();
  m.fetch.mockReturnValue(pending.promise);
  const save = view.button("Validar e conectar fontes");
  await act(async () => {
    save.click();
    save.click();
  });
  expect(writes()).toHaveLength(1);
  expect(view.button("Fontes e atualização").disabled).toBe(true);
  expect(
    document.querySelector('input[aria-label="Planilha da campanha"]')?.matches(":disabled")
  ).toBe(true);
  expect(m.saved).not.toHaveBeenCalled();
  await act(async () => pending.resolve(response(saved)));
  expect(m.saved).toHaveBeenCalledOnce();
  expect(view.container.textContent).toContain("Fontes validadas: 2 linhas");
});

it("keeps entered sources after a failed save and retries with the confirmed revision", async () => {
  await open();
  await view.input(
    'input[aria-label="Planilha da campanha"]',
    "https://example.com/reviewed-campaign"
  );
  m.fetch.mockResolvedValueOnce(response({ error: "Confira os links informados." }, 422));
  await view.click("Validar e conectar fontes");
  expect(m.saved).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain("Confira os links informados.");
  await view.click("Validar e conectar fontes");
  expect(writes()).toHaveLength(2);
  expect(JSON.parse(writes()[1][1].body)).toEqual({
    campaignUrl: "https://example.com/reviewed-campaign",
    accreditationUrl: current.accreditationUrl,
    revision: "revision-1",
  });
  expect(m.saved).toHaveBeenCalledOnce();
});
