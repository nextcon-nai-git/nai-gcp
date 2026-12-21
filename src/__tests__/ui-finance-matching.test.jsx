import React from "react";
import { it, vi, expect, beforeEach } from "vitest";
import {
  draw,
  setupTestDom,
  all,
  find,
  click,
  input,
  submit,
  reply,
  text,
  interceptDownloads,
} from "./ui-fixtures";
import Operations from "../app/financial/operacoes/page";
import { FiscalIntelligenceTab } from "../components/financial/fiscal-intelligence-tab";
import {
  command,
  financeFixture,
  withOrder,
  withTitle,
  today,
  period,
} from "../../tests/ui/finance-fixture";
const m = vi.hoisted(() => ({
  fetch: vi.fn(),
  toast: vi.fn(),
  user: { uid: "author", getIdToken: async () => "stub" },
}));
vi.mock("../firebase", () => ({
  useUser: () => ({ user: m.user, role: "SUPER_ADMIN" }),
  useFirestore: () => ({}),
  useMemoFirebase: (fn) => fn(),
  useDoc: () => ({ data: null }),
  useCollection: () => ({
    data: [
      {
        id: "f1",
        companyId: "a",
        number: "NF sintética",
        issueDate: "2026-11-30",
        type: "NFSE",
        status: "pending",
        value: 120,
        taxes: { iss: 2 },
        accountingNote: "Pendente",
      },
    ],
  }),
}));
vi.mock("../lib/financial/treasury", async (original) => ({
  ...(await original()),
  brazilToday: () => "2026-10-18",
}));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: "a" }) }));
vi.mock("firebase/firestore", () => ({
  doc: vi.fn(),
  query: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  collection: vi.fn(),
}));
vi.mock("../components/financial/holiday-billing-widget", () => ({
  HolidayBillingWidget: () => null,
}));
setupTestDom();
beforeEach(() => {
  vi.stubGlobal("fetch", m.fetch.mockReset());
  m.toast.mockClear();
});
function operationsBook() {
  let b = withTitle(financeFixture(), "approved");
  b = command(b, { action: "account", name: "Outra conta" });
  b = command(b, {
    action: "settle",
    data: {
      titleId: b.titles[0].id,
      accountId: b.accounts[0].id,
      date: today,
      principalCents: 4000,
      interestCents: 0,
      fineCents: 0,
      discountCents: 0,
      withholdingCents: 0,
      evidence: "Documento teste",
    },
  });
  for (const [i, account] of b.accounts.entries())
    b = command(b, {
      action: "bank",
      accountId: account.id,
      rows: [
        { bankId: "bank" + i, date: today, amountCents: i ? -4000 : 4000, memo: "Movimento " + i },
      ],
    });
  b.titles[0].dueDate = "2026-10-25";
  return b;
}
async function open(book) {
  m.fetch.mockResolvedValue(reply(book));
  await draw(<Operations />);
  await click("Abrir controle");
  await input("[type=month]", "2026-09");
  await input("[type=month]", period);
}
const lastPost = () => JSON.parse(m.fetch.mock.calls.at(-1)[1].body);
it("exports registered titles, cash and a blank template without a posting", async () => {
  const files = interceptDownloads();
  await open(operationsBook());
  await click("Exportar títulos");
  await click("Exportar acervo");
  await click("Ver títulos");
  await input('[aria-label="Buscar títulos"]', "Teste ausente");
  expect(text()).not.toContain("Título sintético");
  await click("Visão geral");
  await click("Ver produção");
  expect(text()).toContain("Registrar serviço realizado");
  await click("Bancos e conciliação");
  await click("Modelo CSV");
  await click("Relatórios");
  await click("Exportar caixa");
  expect(files).toEqual([
    "financeiro-" + today + ".csv",
    "acervo-financeiro-" + today + ".json",
    "modelo-extrato.csv",
    "caixa-" + period + ".csv",
  ]);
  await click("Fechamento");
  expect(all("li").length).toBeGreaterThan(0);
  expect(m.fetch).toHaveBeenCalledTimes(1);
});
it("builds a match and a transfer from eligible bank rows and keeps cancellation local", async () => {
  const b = operationsBook();
  await open(b);
  await click("Bancos e conciliação");
  await click("Conciliar baixa");
  await input("[name=settlementIds]", b.settlements[0].id);
  await submit("[role=dialog] form");
  expect(lastPost()).toMatchObject({
    action: "match",
    id: b.bank[0].id,
    settlementIds: [b.settlements[0].id],
  });
  await click("Transferência interna");
  await input("[name=peerId]", b.bank[1].id);
  await input("[name=reason]", "Transferência conferida");
  await submit("[role=dialog] form");
  expect(lastPost()).toMatchObject({ action: "transfer", peerId: b.bank[1].id });
  await click("Anular movimento");
  await click("Close");
  expect(m.fetch).toHaveBeenCalledTimes(3);
});
it("displays completed settlement links and requests a reason for unmatching", async () => {
  const b = operationsBook();
  await open(
    command(b, { action: "match", id: b.bank[0].id, settlementIds: [b.settlements[0].id] })
  );
  await click("Ver títulos");
  expect(text()).toContain("Estornar");
  await click("Bancos e conciliação");
  await click("Desfazer conciliação");
  expect(document.querySelector("[name=reason]")).toBeTruthy();
});
it("keeps Omie and contract links visible as a traceable source and allows editing an order discount", async () => {
  let b = withOrder(financeFixture(), "approved");
  b = command(b, {
    action: "contractFromOrder",
    orderId: b.erp.orders[0].id,
    owner: "Operação",
    acceptedOn: "2026-10-01",
    implementationDue: "2026-10-10",
    dueDay: 20,
    billingRequiresReadiness: false,
    monthlyPriceConfirmed: true,
    acceptanceEvidence: "Confirmação",
  });
  const contract = b.contracts.at(-1);
  contract.commercialTerms.certificates = [
    {
      name: "Certidão",
      printedValidThrough: null,
      issuerStatus: "not_checked",
      issuerEvidence: "",
      id: "confirm-1",
    },
  ];
  b = command(b, { action: "recurring", contractId: contract.id, month: period });
  b = command(b, {
    action: "review",
    id: b.titles[0].id,
    status: "submitted",
    reason: "Conferência",
  });
  b = command(
    b,
    { action: "review", id: b.titles[0].id, status: "approved", reason: "Conferência" },
    "reviewer"
  );
  b = withTitle(b);
  b.omieExports = [
    {
      key: "k",
      scope: "a",
      company: "Teste",
      hash: "x",
      payload: {},
      status: "reserved",
      remoteId: null,
      actor: "author",
      at: today,
      confirmedAt: null,
      confirmedBy: null,
      kind: "receivable",
      sourceId: b.titles[0].id,
    },
  ];
  await open(b);
  await click("Ver títulos");
  expect(text()).toContain("Envio Omie registrado");
  expect(find("button", "Registrar baixa").disabled).toBe(true);
  await click("Contratos");
  await click("Contrato ao recebimento");
  const selector = all("select").find((s) =>
    Array.from(s.options).some((o) => o.value === contract.id)
  );
  await input(selector, b.contracts[0].id);
  await input(selector, contract.id);
  expect(text()).toContain("Certidão");
  expect(text()).toContain("Conferir no conector");
  await click("Compras e vendas");
  await click("Novo pedido");
  const discount = find("label", "Desconto total").querySelector("input");
  await input(discount, "10");
  expect(discount.value).toBe("10");
  await click("Close");
});
it("reports unconfigured tax integrations and failed fiscal exports without sending anything", async () => {
  await draw(<FiscalIntelligenceTab />);
  await click("Omie");
  expect(m.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Omie: configuração pendente" })
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
    throw new Error("blocked");
  });
  await click(document.querySelector("tbody button"));
  await click("Exportar");
  expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "destructive" }));
  await click("Fechar");
  await click(document.querySelector("tbody button"));
  await click("Close");
  expect(m.fetch).not.toHaveBeenCalled();
});
