import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({ providers: [] as Record<string, unknown>[], write: vi.fn() }));
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: { uid: "synthetic-admin" },
    role: "ADMIN",
    companyId: "nextcon",
    tenantId: null,
    isUserLoading: false,
    userError: null,
  }),
  useFirestore: () => db,
  useStorage: () => null,
  useMemoFirebase: (factory: () => unknown) => factory(),
  useCollection: (target: { name: string } | null) => ({
    data: target?.name === "providers" ? m.providers : [],
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: "all" }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/actions/company-enrichment", () => ({ enriquecerDadosEmpresa: vi.fn() }));
vi.mock("@/ai/flows/provider-contract-analysis-flow", () => ({
  analyzeProviderContract: vi.fn(),
}));
vi.mock("@/components/access/user-access-settings", () => ({ UserAccessSettings: () => null }));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, name: string) => ({ name }),
  query: (target: unknown) => target,
  orderBy: vi.fn(),
  doc: vi.fn(),
  serverTimestamp: vi.fn(),
}));
vi.mock("@/lib/provider-integrity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/provider-integrity")>()),
  reserveAndWriteProvider: m.write,
  updateProviderIfCurrent: m.write,
}));

// Keep the four document/edit dialogs, real menus, portals and focus scopes.
import Page from "./page";

let v: ReturnType<typeof ui>;
const finishFocusLifecycle = () =>
  act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
beforeEach(() => {
  expect(document.body.style.pointerEvents, "a previous modal must release its lock").not.toBe(
    "none"
  );
  v = ui();
  m.write.mockReset();
  m.providers = [
    {
      id: "provider-a",
      name: "Prestador sintético A",
      cnpj: "11222333000181",
      active: true,
      taxIdStatus: "verified",
      servedCompanies: ["a"],
      pgrReportData: { companyName: "Empresa sintética do PGR", actionPlan: [], ghes: [] },
      nfseData: {
        numeroNfse: "synthetic-nfse",
        servico: { valorServicos: 10, valorLiquido: 10 },
        pagamento: { vencimento: "01/12/2026" },
      },
      boletoData: { valorDocumento: 10, beneficiario: "Beneficiário sintético" },
    },
    { id: "provider-b", name: "Prestador sintético B", active: false, servedCompanies: ["a"] },
  ];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(async () => {
  await v.cleanup();
  await finishFocusLifecycle();
  vi.unstubAllGlobals();
});
async function openMenu(name = "Prestador sintético A") {
  const trigger = v.button(`Ações de ${name}`);
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  await finishFocusLifecycle();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  return trigger;
}
async function select(text: string, keyboard = false) {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes(text)
  )!;
  expect(item).toBeDefined();
  await act(async () => {
    if (keyboard) {
      item.focus();
      item.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    } else item.click();
  });
  await finishFocusLifecycle();
  expect(document.querySelector('[role="menu"]')).toBeNull();
}

describe("provider menu to document and edit dialogs", () => {
  it.each([
    ["Editar Dados", "Editar Prestador"],
    ["Ver Laudo PGR", "Empresa sintética do PGR"],
    ["Ver NFS-e", "synthetic-nfse"],
    ["Ver Boleto", "Beneficiário sintético"],
  ])("opens %s and releases clicks with focus returned after Close", async (item, content) => {
    const initialPointerEvents = document.body.style.pointerEvents;
    await v.render(<Page />);
    const trigger = await openMenu();
    await select(item);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(content);
    await v.click("Close");
    await finishFocusLifecycle();
    expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
    expect(document.body.style.pointerEvents).toBe(initialPointerEvents);
    expect(document.activeElement).toBe(trigger);
    expect(m.write).not.toHaveBeenCalled();
  });

  it("reopens from another provider by keyboard and restores that row on Escape", async () => {
    await v.render(<Page />);
    await openMenu();
    await select("Editar Dados");
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
      "Prestador sintético A"
    );
    await v.click("Close");
    await finishFocusLifecycle();
    const trigger = await openMenu("Prestador sintético B");
    await select("Editar Dados", true);
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
      "Prestador sintético B"
    );
    await act(async () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    );
    await finishFocusLifecycle();
    expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(document.activeElement).toBe(trigger);
    expect(m.write).not.toHaveBeenCalled();
  });
});
