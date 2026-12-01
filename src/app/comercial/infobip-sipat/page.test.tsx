import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  db: {} as object | null,
  uid: "synthetic-admin",
  role: "CLIENT_ADMIN",
  tenant: "INFOBIP_CURITIBA",
  selected: "INFOBIP_CURITIBA",
  authorized: ["INFOBIP_CURITIBA"],
  add: vi.fn(),
  toast: vi.fn(),
  updated: vi.fn(),
  copy: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: m.uid ? { uid: m.uid } : null,
    role: m.role,
    tenantId: m.tenant,
    isUserLoading: false,
  }),
  useFirestore: () => m.db,
  useMemoFirebase: (factory: () => unknown) => factory(),
  useDoc: () => ({
    data: { name: "Infobip sintética", active: true },
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({
    activeClientId: m.selected,
    canBrowseAllCompanies: false,
    authorizedCompanies: m.authorized,
    isLoading: false,
  }),
}));
vi.mock("firebase/firestore", () => ({
  collection: (_: unknown, ...path: string[]) => path.join("/"),
  doc: (_: unknown, ...path: string[]) => path.join("/"),
  addDoc: m.add,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/lib/task-updates", () => ({ notifyTaskUpdated: m.updated }));
import Page from "./page";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.db = {};
  m.uid = "synthetic-admin";
  m.role = "CLIENT_ADMIN";
  m.tenant = "INFOBIP_CURITIBA";
  m.selected = "INFOBIP_CURITIBA";
  m.authorized = ["INFOBIP_CURITIBA"];
  for (const mock of [m.add, m.toast, m.updated, m.copy]) mock.mockReset();
  m.add.mockResolvedValue({ id: "proposal-synthetic" });
  m.copy.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: m.copy },
  });
  vi.spyOn(window, "print").mockImplementation(() => {});
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
});

it("creates only a scoped review card after persistence without declaring a reservation", async () => {
  const pending = deferred<{ id: string }>();
  m.add.mockReturnValueOnce(pending.promise);
  await v.render(<Page />);
  const button = v.button("Gerar Proposta");
  await act(async () => {
    button.click();
    button.click();
  });
  expect(m.add).toHaveBeenCalledOnce();
  expect(m.add).toHaveBeenCalledWith(
    "companies/INFOBIP_CURITIBA/tasks",
    expect.objectContaining({
      status: "to_review",
      type: "comercial",
      totalValue: 3878.91,
      companyId: "INFOBIP_CURITIBA",
      createdBy: "synthetic-admin",
    })
  );
  const payload = m.add.mock.calls[0][1];
  expect(payload).not.toHaveProperty("items");
  expect(payload).not.toHaveProperty("confirmedAt");
  expect(m.toast).not.toHaveBeenCalled();
  expect(m.updated).not.toHaveBeenCalled();
  await act(async () => pending.resolve({ id: "proposal-synthetic" }));
  expect(m.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Proposta criada para revisão" })
  );
  expect(m.updated).toHaveBeenCalledOnce();
  expect(v.container.textContent).not.toContain("Proposta Formalizada");
});
it.each(["database", "user", "role", "company", "authorization"])(
  "prevents proposal writes with unavailable %s",
  async (reason) => {
    if (reason === "database") m.db = null;
    if (reason === "user") m.uid = "";
    if (reason === "role") m.role = "DOCTOR";
    if (reason === "company") {
      m.selected = "company-b";
      m.tenant = "company-b";
      m.authorized = ["company-b"];
    }
    if (reason === "authorization") m.authorized = [];
    await v.render(<Page />);
    expect(v.button("Gerar Proposta").disabled).toBe(true);
    await v.click("Gerar Proposta");
    expect(m.add).not.toHaveBeenCalled();
    expect(m.toast).not.toHaveBeenCalled();
  }
);
it("reports persistence failure and permits retry", async () => {
  m.add.mockRejectedValueOnce(Error("unavailable"));
  await v.render(<Page />);
  await v.click("Gerar Proposta");
  expect(m.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ variant: "destructive", title: "Não foi possível salvar a proposta" })
  );
  expect(m.updated).not.toHaveBeenCalled();
  await v.click("Gerar Proposta");
  expect(m.updated).toHaveBeenCalledOnce();
});
it("discards the old proposal result after changing the selected company", async () => {
  const pending = deferred<{ id: string }>();
  m.add.mockReturnValueOnce(pending.promise);
  await v.render(<Page />);
  await v.click("Gerar Proposta");
  m.selected = "company-b";
  await v.render(<Page />);
  await act(async () => pending.resolve({ id: "old-proposal" }));
  expect(m.toast).not.toHaveBeenCalled();
  expect(m.updated).not.toHaveBeenCalled();
});
it("confirms copying only after the clipboard succeeds and handles rejection", async () => {
  const pending = deferred<void>();
  m.copy.mockReturnValueOnce(pending.promise);
  await v.render(<Page />);
  const button = v.button("Copiar Link");
  await act(async () => {
    button.click();
    button.click();
  });
  expect(m.copy).toHaveBeenCalledOnce();
  expect(m.toast).not.toHaveBeenCalled();
  await act(async () => pending.reject(Error("clipboard blocked")));
  expect(m.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ variant: "destructive", title: "Não foi possível copiar o link" })
  );
  expect(v.container.textContent).not.toContain("Copiado!");
  await v.click("Copiar Link");
  expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Link copiado" }));
  expect(v.container.textContent).toContain("Copiado!");
});
it("opens the displayed proposal for printing", async () => {
  await v.render(<Page />);
  await v.click("PDF");
  expect(window.print).toHaveBeenCalledOnce();
});
