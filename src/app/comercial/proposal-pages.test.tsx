import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  db: {},
  uid: "user-a",
  role: "CLIENT_ADMIN",
  tenant: "company-a",
  selected: "company-a",
  authorized: ["company-a"],
  global: false,
  loading: false,
  company: { id: "company-a", name: "Empresa sintética A", active: true },
  companyError: null as Error | null,
  add: vi.fn(),
  toast: vi.fn(),
  updated: vi.fn(),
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
  useDoc: () => ({ data: m.company, isLoading: m.loading, error: m.companyError }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({
    activeClientId: m.selected,
    canBrowseAllCompanies: m.global,
    authorizedCompanies: m.authorized,
    isLoading: false,
  }),
}));
vi.mock("firebase/firestore", () => ({
  collection: (_: unknown, ...path: string[]) => path.join("/"),
  doc: (_: unknown, ...path: string[]) => path.join("/"),
  addDoc: m.add,
}));
vi.mock("@/firebase/non-blocking-updates", () => ({ addDocumentNonBlocking: m.add }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/lib/task-updates", () => ({ notifyTaskUpdated: m.updated }));

import ConstructionProposal from "./construction-proposal/page";
import MultidisciplinaryProposal from "./multidisciplinary-proposal/page";

let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.uid = "user-a";
  m.role = "CLIENT_ADMIN";
  m.tenant = "company-a";
  m.selected = "company-a";
  m.authorized = ["company-a"];
  m.global = false;
  m.loading = false;
  m.company = { id: "company-a", name: "Empresa sintética A", active: true };
  m.companyError = null;
  m.add.mockReset().mockResolvedValue({ id: "proposal-1" });
  m.toast.mockReset();
  m.updated.mockReset();
  vi.spyOn(window, "print").mockImplementation(() => {});
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
});

describe.each([
  ["construction", ConstructionProposal],
  ["multidisciplinary", MultidisciplinaryProposal],
] as const)("%s proposal template", (_, Page) => {
  it("saves a review card under the selected authorized company", async () => {
    await v.render(<Page />);
    await v.click("Gerar Proposta");
    expect(m.add).toHaveBeenCalledWith(
      "companies/company-a/tasks",
      expect.objectContaining({
        companyId: "company-a",
        companyName: "Empresa sintética A",
        status: "to_review",
        createdBy: "user-a",
      })
    );
    expect(m.updated).toHaveBeenCalledOnce();
  });
  it("opens printing for saving the displayed proposal as PDF", async () => {
    await v.render(<Page />);
    await v.click("PDF");
    expect(window.print).toHaveBeenCalledOnce();
  });
  it("waits for persistence and prevents duplicate submissions", async () => {
    const pending = deferred<{ id: string }>();
    m.add.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    const button = v.button("Gerar Proposta");
    await act(async () => {
      button.click();
      button.click();
    });
    expect(m.add).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);
    expect(m.toast).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ id: "proposal-1" }));
    expect(m.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Proposta criada para revisão" })
    );
  });
  it("reports a failed write and allows retry without claiming success", async () => {
    m.add.mockRejectedValueOnce(Error("permission-denied"));
    await v.render(<Page />);
    await v.click("Gerar Proposta");
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        variant: "destructive",
        title: "Não foi possível salvar a proposta",
      })
    );
    expect(m.updated).not.toHaveBeenCalled();
    expect(v.button("Gerar Proposta").disabled).toBe(false);
    await v.click("Gerar Proposta");
    expect(m.updated).toHaveBeenCalledOnce();
  });
  it.each(["all", "unauthorized", "another-company"])(
    "blocks a write in the unavailable scope %s",
    async (scope) => {
      m.selected = scope;
      await v.render(<Page />);
      expect(v.button("Gerar Proposta").disabled).toBe(true);
      expect(document.getElementById("proposal-save-status")?.textContent).toBeTruthy();
      await v.click("Gerar Proposta");
      expect(m.add).not.toHaveBeenCalled();
    }
  );
  it.each(["loading", "error", "inactive"])(
    "requires an available company when its directory state is %s",
    async (state) => {
      m.loading = state === "loading";
      m.companyError = state === "error" ? Error("failed") : null;
      m.company.active = state !== "inactive";
      await v.render(<Page />);
      expect(v.button("Gerar Proposta").disabled).toBe(true);
      await v.click("Gerar Proposta");
      expect(m.add).not.toHaveBeenCalled();
    }
  );
  it("does not offer proposal writes to a reader role", async () => {
    m.role = "DOCTOR";
    await v.render(<Page />);
    expect(v.button("Gerar Proposta").disabled).toBe(true);
  });
  it("does not announce an old submission after changing identity and scope", async () => {
    const pending = deferred<{ id: string }>();
    m.add.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    await v.click("Gerar Proposta");
    m.uid = "user-b";
    m.tenant = "company-b";
    m.selected = "company-b";
    m.authorized = ["company-b"];
    m.company = { id: "company-b", name: "Empresa sintética B", active: true };
    await v.render(<Page />);
    await act(async () => pending.resolve({ id: "old-proposal" }));
    expect(m.toast).not.toHaveBeenCalled();
    expect(m.updated).not.toHaveBeenCalled();
    await v.click("Gerar Proposta");
    expect(m.add).toHaveBeenLastCalledWith(
      "companies/company-b/tasks",
      expect.objectContaining({ companyId: "company-b", createdBy: "user-b" })
    );
  });
});

it("keeps the Elite projection at the FAP lower bound and saves the corresponding values", async () => {
  await v.render(<ConstructionProposal />);
  await act(async () =>
    v
      .button("Elite (2+2 + Esp.)")
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
  );
  await v.click("Gerar Proposta");
  expect(m.add).toHaveBeenLastCalledWith(
    "companies/company-a/tasks",
    expect.objectContaining({
      totalValue: 63300,
      metadata: { scenario: "elite", roi_saving: 105000 },
    })
  );
  expect(v.container.textContent).toContain("FAP Estimado: 0.50");
  expect(v.container.textContent).not.toContain("FAP Estimado: 0.40");
  expect(v.container.textContent).toContain(
    (105000).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
  );
});
