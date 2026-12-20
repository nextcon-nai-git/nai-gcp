import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../../tests/ui/harness";

const scope = vi.hoisted(() => ({
  client: "CETESB_080680",
  global: true,
  role: "SUPER_ADMIN",
  tenant: null as string | null,
  read: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: { uid: "synthetic-operator", getIdToken: async () => "test-token" },
    role: scope.role,
    tenantId: scope.tenant,
  }),
  useFirestore: () => ({}),
  useMemoFirebase: (factory: () => unknown) => factory(),
  useDoc: () => {
    scope.read();
    return { data: null };
  },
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
        statusLabel: "Ativo",
      },
      { id: "no-amount", companyName: "Empresa Ágata", title: "", value: null, statusLabel: null },
      {
        id: "explicit",
        companyName: "Empresa Beta",
        title: "Teste",
        value: 0,
        statusLabel: "Inativo",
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
  DRE_DATA_2026: ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto"].map(
    (mes, i) => {
      const receitaBruta = i === 0 ? 1 : i === 7 ? 3.25 : 0.5;
      const despesasPessoal = i === 7 ? -4.25 : 0;
      return {
        mes,
        receitaBruta,
        despesasPessoal,
        totalGeral: receitaBruta + despesasPessoal,
        impostos: 0,
        receitasFinanceiras: 0,
        custoServicos: 0,
        recuperacaoDespesas: 0,
        despesasAdmin: 0,
        despesasFinanceiras: 0,
        despesasVendasMkt: 0,
      };
    }
  ),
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
  scope.role = "SUPER_ADMIN";
  scope.tenant = null;
  scope.read.mockClear();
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

it.each(["PROVIDER", "SCOPED_PROVIDER", "GUEST", ""])(
  "não monta consultas financeiras para %s",
  async (role) => {
    scope.client = "synthetic-a";
    scope.tenant = "synthetic-a";
    scope.role = role;
    await view.render(<Page />);
    expect(scope.read).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toContain("Contrato sintético");
    expect(view.container.querySelector('[role="alert"]')).toBeTruthy();
  }
);

it("limita contratos ao cliente autorizado e não oferece a administração mensal a esse perfil", async () => {
  scope.role = "CLIENT_ADMIN";
  scope.tenant = "synthetic-a";
  scope.client = "synthetic-a";
  await view.render(<Page />);
  expect(view.container.textContent).toContain("Contrato sintético");
  expect(view.container.textContent).not.toContain("Faturamento mensal por grupo");
  scope.tenant = "synthetic-b";
  await view.render(<Page />);
  expect(view.container.textContent).not.toContain("Contrato sintético");
  expect(view.container.querySelector('[role="alert"]')).toBeTruthy();
});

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

const gross = "01. Receita Bruta de Vendas";
const payroll = "01. Despesas com Pessoal";
const firstSeven = Array.from({ length: 7 }, (_, i) => ({
  month: "2026-0" + (i + 1),
  amountCents: i === 0 ? 100 : 50,
}));
const report = {
  schemaVersion: 1,
  cnpj: "00000000000000",
  query: { start: "2026-01-01", end: "2026-08-31", dateBasis: "registration" },
  queriedAt: "2026-09-15T12:00:00.000Z",
  rows: [
    {
      date: "2026-08-31",
      account: gross,
      amountDecimal: "0.5150",
      amountCents: 52,
      partyName: "Sigilo de teste",
    },
    ...firstSeven.map(({ month, amountCents }) => ({
      date: month + "-01",
      account: gross,
      amountCents,
    })),
    { date: "2026-08-05", account: gross, amountDecimal: "0.5150", amountCents: 52 },
    { date: "2026-08-21", account: payroll, amountDecimal: "-3.24", amountCents: -324 },
  ],
  summary: {
    totalSignedCents: 179,
    accounts: [
      { account: gross, amountCents: 503 },
      { account: payroll, amountCents: -324 },
    ],
    months: [...firstSeven, { month: "2026-08", amountCents: -221 }],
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

const monthlyTable = () =>
  view.container.querySelector<HTMLTableElement>('table[aria-label="Comparação mensal da DRE"]')!;
const monthlyValues = () =>
  [...monthlyTable().tBodies[0].rows].map((row) => [...row.cells].map((cell) => cell.textContent));
const chooseAccount = (value: string) => view.input("label select", value);

it("destaca a diferença no mês correto, agrega os rateios antes de arredondar e preserva os sinais", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(report));
  vi.stubGlobal("fetch", fetcher);
  await compare();
  expect(monthlyValues()).toHaveLength(8);
  expect(monthlyValues()[0]).toEqual(["Janeiro", "1,00", "1,00", "0,00"]);
  expect(monthlyValues()[7]).toEqual(["Agosto", "1,03", "3,25", "2,22"]);
  expect(
    [...view.container.querySelectorAll('[aria-live="polite"] dd')].map((cell) => cell.textContent)
  ).toEqual(["5,03", "7,25", "2,22"]);
  expect(view.container.textContent).toContain("Diferenças em agosto.");
  expect(view.container.textContent).not.toContain("Sigilo de teste");
  await chooseAccount("totalGeral");
  expect(monthlyValues()[7]).toEqual(["Agosto", "-2,21", "-1,00", "1,21"]);
  expect(
    [...view.container.querySelectorAll('[aria-live="polite"] dd')].map((cell) => cell.textContent)
  ).toEqual(["1,79", "3,00", "1,21"]);
  await chooseAccount("despesasPessoal");
  expect(monthlyValues()[7]).toEqual(["Agosto", "-3,24", "-4,25", "-1,01"]);
  expect(monthlyValues()[0]).toEqual(["Janeiro", "A conferir", "0,00", "—"]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("confirma os meses coincidentes e remove a apuração anterior se o acesso expirar", async () => {
  const matching = {
    ...report,
    rows: [
      ...report.rows.filter((r) => r.date < "2026-08-01"),
      { date: "2026-08-31", account: gross, amountCents: 325 },
      { date: "2026-08-01", account: payroll, amountCents: -425 },
    ],
    summary: {
      totalSignedCents: 300,
      accounts: [
        { account: gross, amountCents: 725 },
        { account: payroll, amountCents: -425 },
      ],
      months: [...firstSeven, { month: "2026-08", amountCents: -100 }],
    },
  };
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(matching))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
  );
  await compare();
  expect(view.container.textContent).toContain("Os oito meses e o acumulado conferem.");
  await view.click("Comparar com o Omie");
  expect(monthlyTable()).toBeNull();
  expect(view.container.textContent).not.toContain("Os oito meses e o acumulado conferem.");
  expect(view.container.querySelector('[role="alert"]')).toBeTruthy();
});

it("distingue ausência de lançamento de saldo apurado igual a zero", async () => {
  const partial = {
    ...report,
    rows: [{ date: "2026-02-03", account: gross, amountCents: 0 }],
    summary: {
      totalSignedCents: 0,
      months: [{ month: "2026-02", amountCents: 0 }],
      accounts: [{ account: gross, amountCents: 0 }],
    },
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(partial)));
  await compare();
  expect(monthlyValues()[0]).toEqual(["Janeiro", "A conferir", "1,00", "—"]);
  expect(monthlyValues()[1]).toEqual(["Fevereiro", "0,00", "0,50", "0,50"]);
});

it("mantém contas de mesmo nome em revisão sem ocultar a soma conferida", async () => {
  const repeated = {
    ...report,
    summary: {
      ...report.summary,
      accounts: [
        { account: gross, amountCents: 400 },
        { account: gross, amountCents: 103 },
        report.summary.accounts[1],
      ],
    },
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(repeated)));
  await compare();
  expect(monthlyValues()[7]).toEqual(["Agosto", "A conferir", "3,25", "—"]);
  await chooseAccount("totalGeral");
  expect(monthlyValues()[7]).toEqual(["Agosto", "-2,21", "-1,00", "1,21"]);
});

it.each([
  { rows: [] },
  { rows: [{ ...report.rows[0], date: "2026-09-01" }, ...report.rows.slice(1)] },
  { rows: [{ ...report.rows[0], date: "2026-02-30" }, ...report.rows.slice(1)] },
  { rows: [{ ...report.rows[0], amountCents: 51 }, ...report.rows.slice(1)] },
  { summary: { ...report.summary, totalSignedCents: 180 } },
  { summary: { ...report.summary, months: firstSeven } },
  { summary: { ...report.summary, months: [...firstSeven, firstSeven[0]] } },
  {
    summary: {
      ...report.summary,
      months: [...firstSeven, { month: "2026-08", amountCents: -220 }],
    },
  },
  { summary: { ...report.summary, accounts: [{ account: gross, amountCents: 502 }] } },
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

it("diferencia fichas incompletas de contratos com valor zero e permite localizar pendências", async () => {
  await view.render(<Page />);
  await selectTab("Contratos");
  const table = () => view.container.querySelector("tbody")?.textContent;
  expect(table()).toMatch(/Empresa ÁgataSem títuloA conferirA conferir/);
  expect(table()).toMatch(/Empresa BetaTesteR\$\s*0,00Inativo/);
  expect(view.container.textContent).toContain("3 registros · 1 a conferir");
  const box = view.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(async () => box.click());
  expect(table()).toContain("Empresa Ágata");
  expect(table()).not.toContain("Empresa Beta");
  await view.input('input[type="search"]', "agata");
  expect(table()).toContain("Empresa Ágata");
  await view.click("Limpar filtros");
  expect(table()).toContain("Empresa Beta");
});
