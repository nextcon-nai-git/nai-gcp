import React, { act } from "react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  uid: "admin",
  loading: false,
  userError: null as null | Error,
  role: "SUPER_ADMIN",
  fetch: vi.fn(),
  token: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: m.uid ? { uid: m.uid } : null,
    role: m.role,
    isUserLoading: m.loading,
    userError: m.userError,
  }),
}));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));
import { UserAccessSettings } from "./user-access-settings";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.uid = "admin";
  m.loading = false;
  m.userError = null;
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
it.each([{ uid: "" }, { loading: true }, { userError: new Error("profile unavailable") }])(
  "oculta configurações durante uma sessão não verificada (%#)",
  async (state) => {
    Object.assign(m, state);
    await v.render(<UserAccessSettings kind="provider" id="p" name="Synthetic" />);
    expect(v.container.querySelector("button")).toBeNull();
    expect(m.token).not.toHaveBeenCalled();
  }
);
it.each(["operator", "subject", "permission"])(
  "fecha a janela e descarta credenciais ao mudar %s",
  async (change) => {
    const previous = <UserAccessSettings kind="employee" id="one" name="Synthetic" />;
    await v.render(previous);
    await v.click("Configurar acesso de Synthetic");
    expect(m.token).toHaveBeenCalledWith("admin");
    await v.input('input[aria-label="Senha inicial"]', "Synthetic123!");
    if (change === "operator") m.uid = "admin-b";
    if (change === "permission") m.role = "OPERATIONS";
    const next = (
      <UserAccessSettings
        kind="employee"
        id={change === "subject" ? "two" : "one"}
        name="Synthetic"
      />
    );
    await v.render(next);
    m.role = "SUPER_ADMIN";
    await v.render(<UserAccessSettings kind="employee" id="one" name="Synthetic" />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(m.fetch).toHaveBeenCalledTimes(1);
    await v.click("Configurar acesso de Synthetic");
    expect(
      document.querySelector<HTMLInputElement>('input[aria-label="Senha inicial"]')?.value
    ).toBe("");
  }
);
it("não deixa o formulário anterior disponível se a atualização for negada", async () => {
  await v.render(<UserAccessSettings kind="employee" id="one" name="Synthetic" />);
  await v.click("Configurar acesso de Synthetic");
  await v.input('input[aria-label="Senha inicial"]', "Synthetic123!");
  m.fetch.mockResolvedValueOnce({
    ok: false,
    status: 403,
    json: async () => ({ error: "Acesso negado" }),
  });
  await v.click("Atualizar consulta");
  expect(document.body.textContent).toContain("Acesso negado");
  expect(document.body.textContent).not.toContain("test@example.test");
  expect(document.querySelector('input[type="password"]')).toBeNull();
  await v.click("Atualizar consulta");
  expect(document.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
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
  const response = deferred<unknown>();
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
