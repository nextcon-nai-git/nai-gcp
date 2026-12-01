import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ui } from "../../../../tests/ui/harness";

vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: "synthetic-operator" }, role: "SUPER_ADMIN" }),
  useFirestore: () => ({}),
  useMemoFirebase: (factory: () => unknown) => factory(),
  useDoc: () => ({ data: null }),
}));
vi.mock("firebase/firestore", () => ({ doc: vi.fn() }));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: "CETESB_080680", isGlobalStaff: true }),
}));
vi.mock("@/hooks/use-financial-contracts", () => ({
  useFinancialContracts: () => ({
    data: [
      {
        id: "synthetic-contract",
        companyName: "Empresa sintética",
        title: "Contrato sintético",
        value: 100,
      },
    ],
    isLoading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));
vi.mock("@/lib/real-data", () => ({
  CETESB_BILLING_MATRIX: [],
  CETESB_JULY_2026_BILLING: { period: "", totalValue: 0, services: [] },
  CETESB_SESMT_TEAM: [
    {
      id: "synthetic-provider",
      name: "Prestador sintético",
      role: "DOCTOR",
      specialty: "Medicina do trabalho",
      contractId: "synthetic-contract",
      dailyHours: 4,
    },
  ],
}));
vi.mock("@/components/financial/fiscal-intelligence-tab", () => ({
  FiscalIntelligenceTab: () => null,
}));
vi.mock("@/components/financial/bank-statement-conciliation", () => ({
  BankStatementConciliation: () => null,
}));
vi.mock("@/components/financial/dre-statement-tab", () => ({
  DRE_BEST_MONTH_2026: { month: "", value: 0 },
  DRE_MARGIN_2026: 0,
  DRE_PERIOD_2026: "Período sintético",
  DRE_SOURCE_NOTE_2026: "",
  DRE_TOTALS_2026: {},
  DreStatementTab: () => null,
  formatCurrency: () => "Não apurado",
}));
import Page from "./page";

let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
});
afterEach(async () => view.cleanup());

async function selectTab(label: string) {
  const tab = view.button(label);
  await act(async () => {
    tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, ctrlKey: false }));
  });
  expect(tab.getAttribute("aria-selected")).toBe("true");
}

it("explains why an unreconciled measurement cannot be exported", async () => {
  await view.render(<Page />);
  await selectTab("Medição Técnica (Julho/26)");
  const exportButton = view.button("Exportar p/ Fiscalização");
  expect(exportButton.disabled).toBe(true);
  const description = document.getElementById(exportButton.getAttribute("aria-describedby")!);
  expect(description?.textContent).toMatch(/Exportação indisponível[\s\S]*aguardam conciliação/);
});

it("opens the relevant archives from contract and provider actions", async () => {
  await view.render(<Page />);
  await selectTab("Contratos");
  expect(
    view.container
      .querySelector<HTMLAnchorElement>('[aria-label="Abrir acervo de contratos"]')
      ?.getAttribute("href")
  ).toBe("/contracts");
  await view.click("Gestão SESMT");
  expect(
    view.container
      .querySelector<HTMLAnchorElement>('[aria-label="Abrir cadastro de prestadores"]')
      ?.getAttribute("href")
  ).toBe("/providers");
});
