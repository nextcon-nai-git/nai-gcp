import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/auth-context";
import { emptyFinanceBook, FinanceBookSchema, type FinanceTitle } from "@/lib/financial/operations";
import { applyCommand, CommandSchema, emptyBook } from "@/lib/production/model";
import { financeEvidence } from "./agent-finance";

const io = vi.hoisted(() => ({ profile: vi.fn(), finance: vi.fn(), central: vi.fn() }));
vi.mock("@/lib/firebase-admin", () => ({
  adminDb: { collection: () => ({ doc: () => ({ get: io.profile }) }) },
}));
vi.mock("./financial-operations", () => ({ getFinanceBook: io.finance }));
vi.mock("./production-central", () => ({ getProductionBook: io.central }));

const user: AuthContext = {
  uid: "internal",
  email: "admin@example.test",
  tenantId: null,
  role: "ADMIN",
  servedCompanies: [],
  permissions: [],
};
const ids = ["auditor-financeiro", "controlador-margem", "gestor-contratos"];
const secret = "privado";
const now = "2027-02-01T02:00:00Z"; // January 31 in Brasília
function title(id: string, overrides: Partial<FinanceTitle> = {}): FinanceTitle {
  return {
    id,
    kind: "receivable",
    party: secret,
    description: secret,
    amountCents: 10000,
    competence: "2027-01",
    dueDate: "2027-01-30",
    category: secret,
    center: secret,
    contractId: "privadoERP",
    sourceKey: id,
    source: "service",
    externalReference: secret,
    evidence: secret,
    status: "approved",
    createdBy: secret,
    approvedBy: secret,
    ...overrides,
  };
}

function fixture() {
  const central = applyCommand(
    emptyBook(),
    CommandSchema.parse({
      action: "create",
      requestId: "cb2ff1ad-96c6-4e44-b4a7-cfd6675d9f05",
      expectedVersion: 0,
      recordId: secret,
      companyId: secret,
      cnpj: "11222333000181",
      name: secret,
      owner: secret,
      document: null,
      effectiveOn: "2027-01-01",
      evidence: secret,
      reviewed: true,
      terms: {
        scope: secret,
        units: secret,
        deliverables: secret,
        valueCents: 10000,
        startsOn: "",
        endsOn: "2027-01-31",
        paymentTerms: secret,
        recurring: false,
      },
    }),
    secret,
    now,
    secret,
    secret
  );
  const record = central.records[0];
  record.financeContractId = "privadoERP";
  record.formalizedAt = now;
  const cycle = record.cycles[0];
  cycle.period = "2027-01";
  for (const card of [...record.commercial, ...cycle.cards]) {
    card.owner = secret;
    card.evidence = secret;
    card.checks.fill(true);
    if (card.id !== "invoice" && card.id !== "receive") card.status = "done";
  }
  cycle.measuredCents = 10000;
  cycle.measurementEvidence = secret;
  const book = FinanceBookSchema.parse({
    ...emptyFinanceBook(),
    version: 5,
    contracts: [
      {
        id: record.financeContractId,
        name: secret,
        client: secret,
        center: secret,
        monthlyCents: 0,
        dueDay: 10,
        active: true,
      },
    ],
    contractFlows: [
      {
        contractId: record.financeContractId,
        orderId: null,
        customerDocument: record.cnpj,
        owner: secret,
        acceptedOn: "2027-01-01",
        acceptanceEvidence: secret,
        implementationDue: "2027-01-10",
        billingRequiresReadiness: true,
        checklist: { clientData: true, scope: true, network: true, schedule: true },
        createdBy: secret,
        serviceReviews: [],
      },
    ],
  });
  io.central.mockResolvedValue(central);
  io.finance.mockResolvedValue(book);
  return { book, central, record, cycle };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  io.profile.mockResolvedValue({ exists: true, data: () => ({ role: user.role }) });
  io.finance.mockResolvedValue(emptyFinanceBook());
  io.central.mockResolvedValue(emptyBook());
});
afterEach(() => {
  vi.useRealTimers();
});

describe("read-only financial evidence", () => {
  it.each(ids)("rechecks active global access before reading %s", async (id) => {
    await expect(financeEvidence(id, { ...user, tenantId: secret })).rejects.toMatchObject({
      status: 403,
    });
    expect(io.profile).not.toHaveBeenCalled();
    io.profile.mockResolvedValue({
      exists: true,
      data: () => ({ role: "ADMIN", accessEnabled: false }),
    });
    await expect(financeEvidence(id, user)).rejects.toMatchObject({ status: 403 });
    expect(io.finance).not.toHaveBeenCalled();
    expect(io.central).not.toHaveBeenCalled();
  });
  it("rejects unknown agents and propagates a failed source without inventing balances", async () => {
    await expect(financeEvidence("other", user)).rejects.toMatchObject({ status: 400 });
    expect(io.finance).not.toHaveBeenCalled();
    io.finance.mockRejectedValue(new Error("unavailable"));
    await expect(financeEvidence(ids[0], user)).rejects.toThrow("unavailable");
  });
  it.each(ids)("reports an empty source without generated facts for %s", async (id) => {
    const data = await financeEvidence(id, user);
    expect(data.facts).toEqual([]);
    expect(data.source).toContain("sem ");
  });
  it.each(ids)("limits output to aggregates without modifying source books for %s", async (id) => {
    const { book, central } = fixture();
    book.titles.push(title(secret));
    const before = structuredClone({ book, central });
    const data = await financeEvidence(id, user);
    expect(data.facts.length).toBeGreaterThan(0);
    expect(data.facts.length).toBeLessThanOrEqual(12);
    expect(data.facts.every((s) => s.length <= 350)).toBe(true);
    expect(JSON.stringify(data)).not.toMatch(/privado|11222333000181|admin@/);
    expect(data.source).toContain("v5");
    expect({ book, central }).toEqual(before);
  });
  it("excludes possible duplicate charges from the ready balance", async () => {
    const { book } = fixture();
    const run = async () => (await financeEvidence(ids[0], user)).facts.join(" ");
    expect(await run()).toContain("R$ 100,00");
    book.titles.push(title("t", { status: "draft" }));
    expect(await run()).toContain("possível título no mesmo contrato e competência (1)");
    expect(await run()).not.toContain("R$ 100,00");
  });
  it("checks principal, reversals, bank reconciliation and duplicate direct links separately", async () => {
    const { book, record, cycle } = fixture();
    cycle.financeTitleId = "t";
    cycle.invoicedCents = 10000;
    cycle.receivedCents = 5500;
    cycle.adjustmentCents = 500;
    book.titles.push(
      title("t"),
      title("pay", { kind: "payable" }),
      title("today", { dueDate: "2027-01-31" })
    );
    const payment = {
      id: "p",
      titleId: "t",
      accountId: "a",
      date: "2027-01-25",
      principalCents: 6000,
      discountCents: 100,
      withholdingCents: 400,
      interestCents: 50,
      fineCents: 0,
      evidence: secret,
      reversed: false,
    };
    book.settlements.push(payment, { ...payment, id: "reversal", reversed: true });
    const run = async () => (await financeEvidence(ids[0], user)).facts.join(" ");
    expect(await run()).toContain("saldo de R$ 40,00");
    expect(await run()).toContain("baixas sem conciliação bancária (1)");
    expect(await run()).toContain("com saldo ou conciliação pendente (1)");
    cycle.receivedCents++;
    expect(await run()).toContain("com divergência (1)");
    record.cycles.push({ ...cycle, id: "duplicate" });
    expect(await run()).toContain("com título reutilizado (2)");
  });
  it("uses approved titles, counts negative contributions and keeps estimated cost separate", async () => {
    const { book } = fixture();
    book.titles.push(
      title("r"),
      title("p", { kind: "payable", amountCents: 12500 }),
      title("future", { competence: "2027-02" }),
      title("cancelled", { status: "cancelled" })
    );
    book.services.push({
      id: "s",
      contractId: "privadoERP",
      date: "2027-01-20",
      description: secret,
      supplier: secret,
      city: secret,
      quantity: 2,
      unitCostCents: 999,
      unitRevenueCents: 0,
      billingMode: "included",
      evidence: secret,
      titleId: null,
    });
    const data = await financeEvidence(ids[1], user);
    expect(data.source).toContain("2027-01");
    expect(data.facts.join(" ")).toContain("-25%");
    expect(data.facts.join(" ")).toContain("Déficit conjunto de R$ 25,00");
    expect(data.facts.join(" ")).toContain("R$ 19,98");
    expect(io.central).not.toHaveBeenCalled();
  });
  it("withholds a percentage when one side is missing and skips future months", async () => {
    const { book } = fixture();
    book.titles.push(title("future", { competence: "2027-02" }));
    expect((await financeEvidence(ids[1], user)).facts).toEqual([]);
    book.titles.push(title("r", { competence: "2026-12" }));
    const data = await financeEvidence(ids[1], user);
    expect(data.source).toContain("2026-12");
    expect(data.facts.join(" ")).toContain("Margem não calculada");
  });
  it("checks current terms before a future amendment and flags blockers and monthly charge conflicts", async () => {
    const { book, record, cycle } = fixture();
    record.revisions[0].terms.paymentTerms = "IPCA " + secret;
    record.revisions.push({
      ...record.revisions[0],
      effectiveOn: "2027-02-01",
      terms: { ...record.revisions[0].terms, endsOn: "2028-01-01" },
    });
    Object.assign(cycle.cards.at(-1)!, { due: "2027-01-30", status: "blocked", blocker: secret });
    book.contracts[0].monthlyCents = 9000;
    book.contracts[0].commercialTerms.pendingDocuments.push(secret);
    book.contractFlows[0].customerDocument = "";
    book.titles.push(title("s"));
    const facts = (await financeEvidence(ids[2], user)).facts.join(" ");
    expect(facts).toContain("de hoje até 2027-03-02 (1)");
    expect(facts).toContain("cadastro fiscal no ERP (1)");
    expect(facts).toContain("atrasadas (1)");
    expect(facts).toContain("já têm outro título a receber (1)");
    expect(facts).toContain("Contratos com documentos pendentes no ERP (1)");
    expect(facts).toContain("pagamento (1 de 1)");
    expect(facts).not.toContain(secret);
  });
});
