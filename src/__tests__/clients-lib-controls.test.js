import { describe, it, expect } from "vitest";
import { applySupplierCommand, qualificationIssues } from "../lib/suppliers/qualification";
import { addCalendarMonths, validateCyclePeriod } from "../lib/production/scheduling";
import { billingQueue, billingQueueSummary } from "../lib/production/billing-queue";
import { serviceOccurrenceFingerprint } from "../lib/production/service-allocation-validation";

describe("revisões do fornecedor", () => {
  const now = "2026-06-03T12:00:00Z";
  const admin = { role: "ADMIN", uid: "admin" };
  const provider = { role: "PROVIDER", uid: "supplier" };
  const req = { id: "0f0c8349-b980-4117-b2a6-2a9a3db79ae1", label: "Licença", required: true };
  const doc = {
    id: "1d05c4bf-1259-46bc-b635-f010e9aa3ba2",
    requirementId: req.id,
    name: "Licença",
    mime: "application/pdf",
    size: 30,
    sha256: "0".repeat(64),
    expires: "2026-05-31",
    uploadedBy: provider.uid,
    uploadedAt: now,
    review: "accepted",
    reviewer: "previous",
    reason: "Emitida",
  };
  const app = {
    id: "d5a70b6d-b47b-4c66-b91c-6830520ccd57",
    owner: provider.uid,
    profile: {
      name: "Fornecedor",
      document: "11222333000181",
      email: "a@example.com",
      phone: "",
      city: "Olinda",
      services: "Higiene",
    },
    requirements: [req],
    documents: [doc],
    status: "changes",
    validUntil: null,
    decision: "Ajustar",
    reviewedBy: "previous",
    version: 1,
    createdAt: now,
    updatedAt: now,
    lastEditedBy: "previous",
  };
  const send = (command, user = admin, overrides = {}) =>
    applySupplierCommand(
      { version: 1, applications: [{ ...app, ...overrides }], audit: [] },
      {
        id: app.id,
        expectedVersion: 1,
        requestId: "5963c657-2fd2-4669-9b3a-eb318ee0a1db",
        reason: "Análise",
        ...command,
      },
      user,
      now,
      "digest"
    );
  const update = { action: "requirements", requirements: [req] };
  it("preserva o histórico mas exige nova revisão ao trocar o checklist", () => {
    expect(qualificationIssues(app, "2026-06-03")).toEqual(["Licença: documento vencido."]);
    const after = send({ ...update, requirements: [{ ...req, label: "Licença atualizada" }] })
      .applications[0];
    expect(after.documents).toEqual([{ ...doc, review: "pending", reviewer: null, reason: "" }]);
    expect(after.requirements[0].label).toBe("Licença atualizada");
    expect(app.documents[0].review).toBe("accepted");
  });
  it("restringe alterações à equipe interna e a processos abertos", () => {
    expect(() => send(update, provider)).toThrow(/Somente a equipe interna/);
    expect(() => send(update, admin, { status: "submitted" })).toThrow(/Devolva o processo/);
    expect(() => send({ ...update, requirements: [req, req] })).toThrow(/Requisito repetido/);
    expect(() => send({ ...update, requirements: [{ ...req, id: doc.id }] })).toThrow(
      /devem ser preservados/
    );
  });
  it("barra o envio incompleto e a revisão de anexos desatualizados", () => {
    expect(() => send({ action: "submit" }, provider, { documents: [] })).toThrow(/Anexe/);
    expect(() =>
      send({ action: "reviewDocument", documentId: doc.id, review: "accepted" }, admin, {
        status: "submitted",
        documents: [doc, { ...doc, id: req.id, review: "pending" }],
      })
    ).toThrow(/mais recente/);
  });
});

describe("programação e conferência financeira", () => {
  it("aplica o início de vigência às datas avulsas e limita a recorrência", () => {
    const record = { revisions: [{ effectiveOn: "2026-02-01", terms: {} }] };
    expect(() => validateCyclePeriod(record, 0, "2026-01-31")).toThrow(/vigência/);
    expect(() => validateCyclePeriod(record, 0, "Após entrega")).not.toThrow();
    expect(() => addCalendarMonths("2026-02-01", 133)).toThrow(/recorrência/);
  });
  it("não arredonda um saldo além da precisão inteira", () => {
    const item = { status: "invoice", balanceCents: Number.MAX_SAFE_INTEGER };
    expect(() => billingQueueSummary([item, item])).toThrow(/safe integer/);
  });
  const cycle = {
    id: "cycle",
    period: "2026-06",
    revision: 0,
    advanceEvidence: "",
    measuredCents: 100,
    invoicedCents: 125,
    invoiceReference: "",
    invoiceEvidence: "",
    tasks: [],
    cards: [
      { id: "measure", status: "done", owner: "" },
      { id: "invoice", status: "done", owner: "" },
    ],
  };
  const record = {
    id: "record",
    active: true,
    revisions: [],
    financeContractId: "contract",
    cycles: [cycle],
  };
  const finance = {
    contracts: [],
    contractFlows: [],
    periods: [],
    titles: [],
    services: [],
    settlements: [],
  };
  it("expõe pendências de revisão, medição e faturamento mesmo com o cartão concluído", () => {
    const [item] = billingQueue(
      { records: [record, { ...record, id: "other", cycles: [] }] },
      finance
    );
    expect(item).toMatchObject({
      status: "review",
      balanceCents: null,
      measurementApproved: false,
    });
    expect(item.issues).toEqual(
      expect.arrayContaining(
        [
          /versão contratual/,
          /mais de um registro/,
          /medição marcada/,
          /excede a medição/,
          /referência e evidência/,
          /etapa de faturamento concluída/,
        ].map((message) => expect.stringMatching(message))
      )
    );
  });
  it("exige condições de pagamento e exibe o bloqueio de faturamento", () => {
    const blocked = {
      ...cycle,
      cards: [{ id: "invoice", status: "blocked", blocker: "  Aguardando aceite  " }],
    };
    const pending = { ...record, revisions: [{ terms: { paymentTerms: " " } }], cycles: [blocked] };
    const [item] = billingQueue({ records: [pending] }, finance);
    expect(item.status).toBe("review");
    expect(item.issues).toEqual(
      expect.arrayContaining([
        "Aguardando aceite",
        expect.stringContaining("condições de pagamento"),
      ])
    );
  });
  it("mantém o título entre os candidatos se a alocação diverge do vínculo do ciclo ou está corrompida", () => {
    const obligation = { id: "pgr" };
    const cnpj = "11222333000181";
    const current = {
      ...cycle,
      financeTitleId: "old",
      invoicedCents: 100,
      tasks: [{ obligation, owner: "Ana", status: "todo", evidence: "" }],
    };
    const central = {
      records: [
        {
          ...record,
          formalizedAt: "2026-05-01",
          commercial: [],
          cnpj,
          revisions: [{ terms: { obligations: [obligation], paymentTerms: "30 dias" } }],
          cycles: [current],
        },
      ],
    };
    const row = {
      id: "value",
      recordId: "record",
      cycleId: "cycle",
      taskId: "pgr",
      titleId: "new",
      amountCents: 100,
      evidence: "Aceite",
      voided: false,
    };
    row.sourceFingerprint = serviceOccurrenceFingerprint(central, row);
    const erp = {
      ...finance,
      contracts: [{ id: "contract", active: true }],
      contractFlows: [{ contractId: "contract", customerDocument: cnpj, acceptedOn: "2026-05-01" }],
      titles: ["new", "old"].map((id) => ({
        id,
        kind: "receivable",
        contractId: "contract",
        status: "approved",
        amountCents: 100,
        competence: "2026-06",
      })),
    };
    for (const amountCents of [100, 101]) {
      const [item] = billingQueue(central, {
        ...erp,
        serviceBillingAllocations: [{ ...row, amountCents }],
      });
      expect(item.candidates.map((t) => t.id)).toEqual(["new"]);
      expect(item.status).toBe("review");
    }
  });
});
