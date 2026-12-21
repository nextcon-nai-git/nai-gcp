import React from "react";
import { it, vi, expect } from "vitest";
import { all, setupTestDom, draw, input, click, text, tab } from "./ui-fixtures";
import Payroll from "../app/financial/payroll/page";
import Accounting from "../app/financial/contabilidade/page";
import Redirect from "../app/financial/reports/page";
import { BankStatementConciliation } from "../components/financial/bank-statement-conciliation";
import { HolidayBillingWidget } from "../components/financial/holiday-billing-widget";
import { redirect } from "next/navigation";
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../lib/santander-statement-data", () => ({
  SANTANDER_STATEMENT_SUMMARY: {
    cnpj: "00.000.000/0001-00",
    totalAvailableWithLimit: 100,
    investmentContaMax: 50,
    creditLimit: 50,
    totalCredits: 100,
  },
  SANTANDER_CONCILIATED_TRANSACTIONS: [
    "CLÍNICA CREDENCIADA",
    "PRESTADOR SST",
    "EQUIPE NXC",
    "TRIBUTOS & IMPOSTOS",
    "SOFTWARE & SISTEMAS",
  ].map((category, i) => ({
    id: i,
    description: "Despesa " + i,
    beneficiary: "Favorecido " + i,
    amount: 10,
    documentNumber: "123" + i,
    reconciledWith: "item " + i,
    category,
    balanceAfter: 50,
  })),
}));
setupTestDom();
it("filters statement expenses by both document number and category", async () => {
  await draw(<BankStatementConciliation />);
  expect(all("tbody tr")).toHaveLength(5);
  await click("Tributos");
  expect(text()).toContain("Favorecido 3");
  await input("input", "1232");
  expect(text()).not.toContain("Favorecido 3");
  await click("Equipe NXC");
  expect(text()).toContain("Favorecido 2");
});
it("changes years in both directions while preserving daily rate and headcount", async () => {
  await draw(<HolidayBillingWidget />);
  const [previous, next] = all("button");
  const [rate, count] = all("input[type=number]");
  await input(rate, "90");
  await input(count, "7");
  await click(previous);
  await click(previous);
  expect(text()).toContain("/ 2025");
  await click(next);
  await click(next);
  expect(text()).toContain("/ 2026");
  expect([rate.value, count.value]).toEqual(["90", "7"]);
});
it("links accounting documents and discloses payroll availability", async () => {
  await draw(<Payroll />);
  expect(text()).toContain("Processamento indisponível");
  expect(all("a").map((e) => e.getAttribute("href"))).toEqual([
    "/nxc-team",
    "/financial/operacoes",
  ]);
  await draw(<Accounting />);
  expect(all("article a").map((e) => e.getAttribute("href"))).toEqual([
    "/financial/balanco",
    "/financial/relatorios",
    "/financial/balanco",
    "/financial/relatorios",
  ]);
  Redirect();
  expect(redirect).toHaveBeenCalledWith("/financial/relatorios");
});

import Billing from "../app/financial/faturamento/page";
import { DreStatementTab } from "../components/financial/dre-statement-tab";
vi.mock("../firebase", () => ({
  useUser: () => ({ user: { uid: "test" }, role: "SUPER_ADMIN" }),
  useFirestore: () => ({}),
  useMemoFirebase: (fn) => fn(),
  useDoc: () => ({ data: null }),
}));
vi.mock("firebase/firestore", () => ({ doc: vi.fn() }));
vi.mock("../contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: "CETESB_080680", isGlobalStaff: true }),
}));
vi.mock("../hooks/use-financial-contracts", () => ({
  useFinancialContracts: () => ({ data: [], isLoading: false, error: null, refresh: vi.fn() }),
}));
vi.mock("../components/financial/fiscal-intelligence-tab", () => ({
  FiscalIntelligenceTab: () => null,
}));
vi.mock("../lib/real-data", () => ({
  CETESB_SESMT_TEAM: [],
  CETESB_JULY_2026_BILLING: {
    totalValue: 125,
    services: [{ id: "test", name: "Serviço de teste", value: 125 }],
  },
}));
it("marks historical billing detail as unverified and prints a DRE only on request", async () => {
  vi.stubGlobal("print", vi.fn());
  await draw(<Billing />);
  await tab("Visão geral");
  await click("Ver Detalhamento");
  expect(text()).toContain("Serviço de teste");
  expect(text()).toContain("Vínculo eSocial não verificado");
  await draw(<DreStatementTab />);
  expect(window.print).not.toHaveBeenCalled();
  await click("Imprimir");
  expect(window.print).toHaveBeenCalledTimes(1);
});
