import React, { act } from "react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({ role: "SUPER_ADMIN", fetch: vi.fn(), token: vi.fn() }));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: { uid: "admin" }, role: m.role }) }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));
import { UserAccessSettings } from "./user-access-settings";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.role = "SUPER_ADMIN";
  m.token.mockReset().mockResolvedValue("synthetic");
  m.fetch.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({
      name: "Synthetic",
      email: "test@example.test",
      revision: "r",
      active: true,
      warning: "",
      busy: false,
      account: null,
      companies: [{ id: "a", name: "Empresa autorizada", cnpj: "" }],
    }),
  });
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await v.cleanup();
  vi.unstubAllGlobals();
});
it("hides account administration from non-admins", async () => {
  m.role = "OPERATIONS";
  await v.render(<UserAccessSettings kind="provider" id="p" name="Synthetic" />);
  expect(v.container.querySelector("button")).toBeNull();
  expect(m.fetch).not.toHaveBeenCalled();
});
it("opens restricted provider controls from the name configuration icon", async () => {
  await v.render(<UserAccessSettings kind="provider" id="p" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  expect(m.fetch).toHaveBeenCalledWith(
    "/api/admin/user-access?kind=provider&id=p",
    expect.objectContaining({ cache: "no-store" })
  );
  expect(document.body.textContent).toContain("Sem contratos, faturamento, prontuários ou edição");
  expect(v.button("Criar login").disabled).toBe(true);
  expect(document.body.querySelector('select[aria-label="Perfil de acesso"]')).toBeNull();
});
it("requires an explicit employee profile and does not offer superadmin", async () => {
  await v.render(<UserAccessSettings kind="employee" id="e" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  const select = document.body.querySelector(
    'select[aria-label="Perfil de acesso"]'
  ) as HTMLSelectElement;
  expect(select.value).toBe("");
  expect(select.textContent).not.toContain("SUPER_ADMIN");
  await v.input('select[aria-label="Perfil de acesso"]', "OPERATIONS");
  expect(document.body.textContent).toContain("Não é um acesso restrito por empresa");
});
it("does not request access metadata after closing while authentication is pending", async () => {
  const token = deferred<string>();
  m.token.mockReturnValueOnce(token.promise);
  await v.render(<UserAccessSettings kind="provider" id="p" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  await v.click("Close");
  await act(async () => token.resolve("late-token"));
  expect(m.fetch).not.toHaveBeenCalled();
});
it("does not submit an access change after the account administration dialog closes", async () => {
  await v.render(<UserAccessSettings kind="employee" id="e" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  await v.input('select[aria-label="Perfil de acesso"]', "OPERATIONS");
  await v.input('input[aria-label="Senha inicial"]', "Synthetic123!");
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
  );
  const token = deferred<string>();
  m.token.mockReturnValueOnce(token.promise);
  await v.click("Criar login");
  await v.click("Close");
  await act(async () => token.resolve("late-token"));
  expect(m.fetch.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(0);
});
it("keeps the administration dialog open until a submitted access change finishes", async () => {
  await v.render(<UserAccessSettings kind="employee" id="e" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  await v.input('select[aria-label="Perfil de acesso"]', "OPERATIONS");
  await v.input('input[aria-label="Senha inicial"]', "Synthetic123!");
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
  );
  const response = deferred<any>();
  m.fetch.mockReturnValueOnce(response.promise);
  await v.click("Criar login");
  await v.click("Close");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(m.fetch.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  await act(async () =>
    response.resolve({ ok: true, json: async () => ({ message: "Atualização confirmada." }) })
  );
  expect(document.body.textContent).toContain("Atualização confirmada.");
  await v.click("Close");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("allows retrying a failed initial access query without reopening the dialog", async () => {
  m.fetch.mockRejectedValueOnce(Error("Falha temporária"));
  await v.render(<UserAccessSettings kind="employee" id="e" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  expect(document.body.textContent).toContain("Falha temporária");
  await v.click("Atualizar consulta");
  expect(document.body.textContent).toContain("Sem login cadastrado");
  expect(document.querySelector('[role="alert"]')).toBeNull();
});
it("blocks writes and duplicate refreshes while access metadata is being refreshed", async () => {
  await v.render(<UserAccessSettings kind="employee" id="e" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  await v.input('select[aria-label="Perfil de acesso"]', "OPERATIONS");
  await v.input('input[aria-label="Senha inicial"]', "Synthetic123!");
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
  );
  const token = deferred<string>();
  m.token.mockReturnValueOnce(token.promise);
  const refresh = v.button("Atualizar consulta");
  const create = v.button("Criar login");
  await act(async () => {
    refresh.click();
    refresh.click();
    create.click();
  });
  expect(m.token).toHaveBeenCalledTimes(2);
  expect(m.fetch.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(0);
  await act(async () => token.resolve("fresh-token"));
  expect(document.body.textContent).toContain("Sem login cadastrado");
});
