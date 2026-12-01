import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const state = vi.hoisted(() => ({
  company: "empresa-a",
  role: "ADMIN",
  user: { uid: "synthetic-admin" } as { uid: string } | null,
  rows: [] as Record<string, unknown>[],
  error: null as Error | null,
  save: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: state.user, role: state.role, companyId: "", tenantId: "" }),
  useFirestore: () => ({}),
  useMemoFirebase: (fn: () => unknown) => fn(),
  useCollection: () => ({ data: state.rows, isLoading: false, error: state.error }),
  useDoc: () => ({ data: { role: state.role } }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: state.company, canBrowseAllCompanies: state.role === "ADMIN" }),
}));
vi.mock("@/hooks/use-brasilia-date", () => ({ useBrasiliaDate: () => "2026-12-01" }));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...parts: string[]) => parts.join("/"),
  doc: (_db: unknown, ...parts: string[]) => parts.join("/"),
  query: (path: unknown) => path,
  orderBy: vi.fn(),
  where: vi.fn(),
  collectionGroup: vi.fn(),
  setDoc: state.save,
}));
import Page from "./page";
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  state.company = "empresa-a";
  state.role = "ADMIN";
  state.user = { uid: "synthetic-admin" };
  state.rows = [];
  state.error = null;
  state.save.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  await view.cleanup();
  vi.restoreAllMocks();
});
async function completeForm() {
  await view.click("Abrir RNC Digital");
  const values = {
    description: "Desvio sintético na proteção da máquina",
    what: "Revisar proteção",
    why: "Prevenir contato acidental",
    where: "Setor sintético",
    who: "Responsável sintético",
    when: "2099-12-02",
    how: "Conferir a proteção e registrar evidência",
    howMuch: "A confirmar",
  };
  for (const [field, value] of Object.entries(values)) await view.input(`[name="${field}"]`, value);
}
describe("non-conformity register", () => {
  it("opens and persists a manual RNC with a pending action and efficacy review", async () => {
    await view.render(<Page />);
    await completeForm();
    await view.submit();
    expect(state.save).toHaveBeenCalledOnce();
    expect(state.save.mock.lastCall?.[0]).toMatch(/^companies\/empresa-a\/non_conformities\//);
    expect(state.save.mock.lastCall?.[1]).toMatchObject({
      companyId: "empresa-a",
      createdBy: "synthetic-admin",
      efficacy: { status: "pending" },
      plan5W2H: [
        expect.objectContaining({
          what: "Revisar proteção",
          who: "Responsável sintético",
          status: "pending",
        }),
      ],
    });
    expect(view.container.textContent).toContain("RNC registrada");
  });
  it("opens the action details when a listed RNC is selected", async () => {
    state.rows = [
      {
        id: "synthetic-rnc",
        companyId: "empresa-a",
        description: "Desvio sintético",
        plan5W2H: [
          {
            what: "Instalar proteção",
            who: "Responsável sintético",
            when: "2099-12-02",
            status: "pending",
          },
        ],
        efficacy: { status: "pending" },
      },
    ];
    await view.render(<Page />);
    await act(async () => view.container.querySelector<HTMLTableRowElement>("tbody tr")!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Instalar proteção");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Responsável sintético"
    );
  });
  it("shows a query error instead of asserting an empty, compliant register", async () => {
    state.error = Error("denied");
    await view.render(<Page />);
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Não foi possível consultar"
    );
    expect(view.container.textContent).not.toContain("Nenhuma não-conformidade registrada");
  });
  it("validates all plan fields before writing", async () => {
    await view.render(<Page />);
    await view.click("Abrir RNC Digital");
    await view.submit();
    expect(state.save).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Preencha");
  });
  it("preserves the form and document identity when a failed save is retried", async () => {
    state.save.mockRejectedValueOnce(Error("unavailable"));
    await view.render(<Page />);
    await completeForm();
    await view.submit();
    expect(view.container.textContent).not.toContain("RNC registrada");
    expect(document.querySelector<HTMLInputElement>('[name="what"]')?.value).toBe(
      "Revisar proteção"
    );
    const firstPath = state.save.mock.lastCall?.[0];
    await view.submit();
    expect(state.save.mock.lastCall?.[0]).toBe(firstPath);
    expect(view.container.textContent).toContain("RNC registrada");
  });
  it("waits for the write and blocks repeated submit while it is pending", async () => {
    const pending = deferred<void>();
    state.save.mockReturnValueOnce(pending.promise);
    await view.render(<Page />);
    await completeForm();
    await view.submit();
    await view.submit();
    expect(state.save).toHaveBeenCalledOnce();
    expect(view.container.textContent).not.toContain("RNC registrada");
    await act(async () => pending.resolve());
    expect(view.container.textContent).toContain("RNC registrada");
  });
  it("clears the dialog and ignores a previous company's save notification", async () => {
    const pending = deferred<void>();
    state.save.mockReturnValueOnce(pending.promise);
    await view.render(<Page />);
    await completeForm();
    await view.submit();
    state.company = "empresa-b";
    await view.render(<Page />);
    await act(async () => pending.resolve());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(view.container.textContent).not.toContain("RNC registrada");
    expect(state.save.mock.lastCall?.[0]).toMatch(/^companies\/empresa-a\//);
  });
  it.each(["all", "unauthorized"])("does not allow a new RNC for scope %s", async (company) => {
    state.company = company;
    await view.render(<Page />);
    const create = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.includes("Abrir RNC Digital")
    );
    expect(!create || create.disabled).toBe(true);
    expect(state.save).not.toHaveBeenCalled();
  });
  it("does not offer writes to a professional without existing administrative access", async () => {
    state.role = "DOCTOR";
    await view.render(<Page />);
    expect(view.button("Abrir RNC Digital").disabled).toBe(true);
    expect(state.save).not.toHaveBeenCalled();
  });
  it("counts overdue actions individually and keeps today's deadline open in Brasília", async () => {
    state.rows = [
      {
        id: "rnc",
        plan5W2H: [
          { when: "2026-11-29", status: "pending" },
          { when: "2026-11-30", status: "pending" },
          { when: "2026-12-01", status: "pending" },
          { when: "2026-11-29", status: "completed" },
        ],
      },
    ];
    await view.render(<Page />);
    const label = [...view.container.querySelectorAll("p")].find(
      (element) => element.textContent === "Ações em Atraso"
    );
    expect(label?.parentElement?.querySelector("h4")?.textContent).toBe("2");
  });
});
