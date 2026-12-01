import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  companyId: "company-a",
  user: { uid: "operator-a" } as { uid: string } | null,
  toast: vi.fn(),
  rows: [
    {
      id: "synthetic-document",
      companyId: "company-a",
      number: "NF sintética",
      issueDate: "2026-11-30",
      type: "NFSE",
      status: "pending",
      value: 123.45,
      taxes: { iss: 2.47 },
      accountingNote: "Conferência pendente",
    },
  ],
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: m.user, role: "SUPER_ADMIN" }),
  useFirestore: () => ({}),
  useMemoFirebase: (factory: () => unknown) => factory(),
  useDoc: () => ({ data: null }),
  useCollection: () => ({ data: m.rows, isLoading: false }),
}));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: m.companyId }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("firebase/firestore", () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  query: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("@/ai/flows/real-time-fiscal-flow", () => ({}));
vi.mock("./holiday-billing-widget", () => ({ HolidayBillingWidget: () => null }));
import { FiscalIntelligenceTab } from "./fiscal-intelligence-tab";

let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  m.companyId = "company-a";
  m.user = { uid: "operator-a" };
  m.toast.mockClear();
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
  await view.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function openRecord() {
  const action = view.container.querySelector<HTMLButtonElement>("tbody button")!;
  await act(async () => action.click());
  expect(document.body.textContent).toContain("Memória de Cálculo: NF sintética");
}

it("opens a fiscal record and exports its registered values", async () => {
  let exported = "";
  let filename = "";
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    exported = decodeURIComponent(this.href);
    filename = this.download;
  });
  await view.render(<FiscalIntelligenceTab />);
  await openRecord();
  await view.click("Exportar");
  expect(filename).toMatch(/\.csv$/);
  expect(exported).toContain("NF sintética");
  expect(exported).toContain("123.45");
  expect(exported).toContain("2.47");
  expect(exported).toContain("Conferência pendente");
  expect(exported).toContain("Registro cadastrado");
});

it.each(["company", "user"])("closes the prior fiscal record when %s changes", async (change) => {
  await view.render(<FiscalIntelligenceTab />);
  await openRecord();
  if (change === "company") m.companyId = "company-b";
  else m.user = { uid: "operator-b" };
  await view.render(<FiscalIntelligenceTab />);
  expect(document.body.textContent).not.toContain("Memória de Cálculo: NF sintética");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
