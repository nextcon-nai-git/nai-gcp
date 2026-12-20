import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../../tests/ui/harness";

const scope = vi.hoisted(() => ({ client: "CETESB_080680", global: true }));
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: { uid: "synthetic-operator", getIdToken: async () => "test-token" },
    role: "SUPER_ADMIN",
  }),
  useFirestore: () => ({}),
  useMemoFirebase: (factory: () => unknown) => factory(),
  useDoc: () => ({ data: null }),
}));
vi.mock("firebase/firestore", () => ({ doc: vi.fn() }));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: scope.client, isGlobalStaff: scope.global }),
}));
vi.mock("@/hooks/use-financial-contracts", () => ({
  useFinancialContracts: () => ({
    data: [
      {
        id: "synthetic-contract",
        companyName: "Empresa sintética",
        title: "Contrato sintético",
        value: 1,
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
vi.mock("@/lib/santander-statement-data", () => ({
  SANTANDER_STATEMENT_SUMMARY: { cnpj: "00000000000000" },
}));
vi.mock("@/components/financial/dre-statement-tab", () => ({
  DRE_PERIOD_2026: "Período sintético",
  DRE_TOTALS_2026: {
    receitaBruta: 7.25,
    impostos: 0,
    receitasFinanceiras: 0,
    custoServicos: 0,
    recuperacaoDespesas: 0,
    despesasPessoal: -4.25,
    despesasAdmin: 0,
    despesasFinanceiras: 0,
    despesasVendasMkt: 0,
    totalGeral: 3,
  },
  DreStatementTab: () => <p>Série sintética</p>,
  formatCurrency: (amount: number) => amount.toFixed(2).replace(".", ","),
}));
import Page from "./page";

let view: ReturnType<typeof ui>;
beforeEach(() => {
  scope.client = "CETESB_080680";
  scope.global = true;
  view = ui();
});
afterEach(async () => {
  await view.cleanup();
  vi.unstubAllGlobals();
});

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

it.each(["all", "CETESB_080680"])("fecha a medição e a equipe ao sair de %s", async (start) => {
  scope.client = start;
  await view.render(<Page />);
  await selectTab("Medição Técnica (Julho/26)");
  expect(view.container.textContent).toContain("Memória de Medição");
  const measurement = view.container.textContent?.match(/R\$\s*[\d.]+,\d{2}[^0-9]/)?.[0].trim();
  expect(measurement).toBeTruthy();
  for (const client of ["synthetic-b", "synthetic-c"]) {
    scope.client = client;
    await view.render(<Page />);
    expect(view.container.textContent).not.toMatch(
      /Medição Técnica|Memória de Medição|Gestão SESMT|Time SESMT|DRE histórica|Extrato Santander/
    );
    expect(view.container.textContent).not.toContain(measurement);
    expect(view.button("Contratos").getAttribute("aria-selected")).toBe("true");
  }
  scope.client = start;
  await view.render(<Page />);
  expect(view.container.textContent).not.toContain("Memória de Medição");
});

it("oculta dados históricos quando a autorização muda sem troca da empresa", async () => {
  await view.render(<Page />);
  await view.click("Gestão SESMT");
  expect(view.container.textContent).toContain("Prestador sintético");
  scope.global = false;
  await view.render(<Page />);
  expect(view.container.textContent).not.toMatch(/Prestador sintético|DRE histórica/);
  scope.client = "all";
  await view.render(<Page />);
  expect(view.container.querySelector('[role="alert"]')).toBeTruthy();
  expect(view.container.textContent).not.toContain("Contrato sintético");
});

const report = {
  schemaVersion: 1,
  cnpj: "00000000000000",
  query: { start: "2026-01-01", end: "2026-08-31", dateBasis: "registration" },
  queriedAt: "2026-09-15T12:00:00.000Z",
  rows: [{}],
  summary: {
    totalSignedCents: 179,
    accounts: [{ account: "01. Receita Bruta de Vendas", amountCents: 503 }],
  },
};
async function compare() {
  scope.client = "all";
  await view.render(<Page />);
  expect(view.container.querySelector('a[href="/financial/omie/dre"]')).toBeTruthy();
  expect(view.container.textContent).not.toContain("Série sintética");
  await selectTab("DRE histórica");
  await view.click("Comparar com o Omie");
}
it("compara a DRE por registro em centavos e conserva a série histórica", async () => {
  const mockFetch = vi.fn().mockResolvedValue(Response.json(report));
  vi.stubGlobal("fetch", mockFetch);
  await compare();
  expect(mockFetch).toHaveBeenCalledWith(
    "/api/financial/omie/dre?start=2026-01-01&end=2026-08-31&dateBasis=registration",
    expect.objectContaining({ cache: "no-store" })
  );
  for (const expected of ["Série sintética", "7,25", "5,03", "2,22", "1,21", "A conferir"]) {
    expect(view.container.textContent).toContain(expected);
  }
  scope.client = "synthetic-c";
  await view.render(<Page />);
  expect(view.container.textContent).not.toMatch(/2,22|Série sintética|DRE histórica/);
});
it.each([
  { rows: [] },
  { cnpj: "11111111111111" },
  { query: { ...report.query, dateBasis: "emission" } },
  { query: { ...report.query, end: "2026-08-30" } },
])("rejeita consulta vazia, de outra empresa ou período incompatível", async (fields) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...report, ...fields })));
  await compare();
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
    "Sem dados compatíveis"
  );
  expect(view.container.textContent).not.toContain("2,22");
});

it("cancela a consulta e descarta respostas atrasadas ao trocar de empresa", async () => {
  const pending = deferred<Response>();
  const fetcher = vi.fn().mockReturnValue(pending.promise);
  vi.stubGlobal("fetch", fetcher);
  await compare();
  scope.client = "synthetic-b";
  await view.render(<Page />);
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json(report)));
  expect(view.container.textContent).not.toMatch(/Série sintética|2,22/);
});
