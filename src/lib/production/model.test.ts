import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  applyCommand,
  emptyBook,
  CommandSchema,
  type ProductionBook,
  type ProductionCard,
  progress,
} from "./model";
import { agentSystem, instructions, stages } from "./instructions";
const terms = {
  scope: "Serviço de teste",
  units: "Unidade A",
  deliverables: "Relatório revisado",
  valueCents: 10000,
  startsOn: "2026-10-01",
  endsOn: "",
  paymentTerms: "Mensal por medição",
  recurring: true,
  obligations: [],
};
const document = {
  name: "contrato.pdf",
  kind: "contrato" as const,
  source: {
    sha256: "a".repeat(64),
    storagePath: "internos_nextcon/contract-sources/" + "a".repeat(64),
    generation: "1",
    sizeBytes: 100,
  },
};
function create() {
  return CommandSchema.parse({
    action: "create",
    requestId: randomUUID(),
    expectedVersion: 0,
    recordId: "r1",
    companyId: "c1",
    cnpj: "11222333000181",
    name: "Serviço",
    owner: "Gestora",
    terms,
    document,
    effectiveOn: "2026-10-01",
    evidence: "Revisão do original",
    reviewed: true,
  });
}
function apply(book: ProductionBook, input: object) {
  const c = CommandSchema.parse({
    requestId: randomUUID(),
    expectedVersion: book.version,
    recordId: "r1",
    ...input,
  });
  return applyCommand(book, c, "admin", "2026-10-14T10:00:00Z", JSON.stringify(c), "Cliente");
}
function initial() {
  const c = create();
  return applyCommand(
    emptyBook(),
    c,
    "admin",
    "2026-10-14T10:00:00Z",
    JSON.stringify(c),
    "Cliente"
  );
}
function finish(book: ProductionBook, id: ProductionCard["id"], cycleId = "") {
  const r = book.records[0];
  const c = (cycleId ? r.cycles.find((c) => c.id === cycleId)!.cards : r.commercial).find(
    (c) => c.id === id
  )!;
  return apply(book, {
    action: "card",
    cycleId,
    card: {
      ...c,
      owner: "Pessoa responsável",
      status: "done",
      checks: [true, true, true, true],
      evidence: "Evidência revisada",
    },
    reason: "Conferência concluída",
  });
}
function signed() {
  let b = initial();
  for (const id of ["budget", "proposal", "contract"] as const) b = finish(b, id);
  return b;
}
const bill = {
  measuredCents: 10000,
  invoicedCents: 0,
  receivedCents: 0,
  adjustmentCents: 0,
  measurementEvidence: "Medição aprovada",
  invoiceReference: "",
  invoiceEvidence: "",
  receiptEvidence: "",
  adjustmentEvidence: "",
  financeTitleId: "",
};
describe("production lifecycle", () => {
  it("blocks starting dependent execution and billing before their prerequisites", () => {
    const change = (b: ProductionBook, id: ProductionCard["id"]) =>
      apply(b, {
        action: "card",
        cycleId: "r1_initial",
        reason: "Iniciar etapa",
        card: {
          ...b.records[0].cycles[0].cards.find((c) => c.id === id)!,
          status: "doing",
          owner: "Responsável",
        },
      });
    expect(() => change(initial(), "mobilize")).toThrow("Formalize");
    expect(() => change(signed(), "produce")).toThrow("anterior");
    expect(() => change(signed(), "invoice")).toThrow("anterior");
    expect(change(signed(), "mobilize").records[0].cycles[0].cards[0].status).toBe("doing");
    const advance = signed();
    advance.records[0].cycles[0].advanceEvidence = "Sinal aprovado na cláusula 2";
    expect(change(advance, "measure").records[0].cycles[0].cards[3].status).toBe("doing");
  });
  it("does not reopen mobilization beneath production already in progress", () => {
    const b = finish(signed(), "mobilize", "r1_initial");
    b.records[0].cycles[0].cards[1].status = "doing";
    expect(() =>
      apply(b, {
        action: "card",
        cycleId: "r1_initial",
        reason: "Reabrir implantação",
        card: { ...b.records[0].cycles[0].cards[0], status: "todo" },
      })
    ).toThrow("dependentes");
  });
  it("does not accept whitespace-only invoice identity or duplicates hidden by case and spacing", () => {
    let b = initial();
    const data = {
      ...bill,
      invoicedCents: 10000,
      invoiceReference: "   ",
      invoiceEvidence: "Autorizada",
    };
    expect(() =>
      apply(b, { action: "billing", cycleId: "r1_initial", data, reason: "Registrar NF" })
    ).toThrow("referência");
    b = apply(b, {
      action: "billing",
      cycleId: "r1_initial",
      data: { ...data, invoiceReference: "Emissor / A / 123" },
      reason: "Registrar NF",
    });
    b = apply(b, {
      ...create(),
      requestId: randomUUID(),
      expectedVersion: b.version,
      recordId: "r2",
      document: null,
    });
    expect(() =>
      apply(b, {
        action: "billing",
        recordId: "r2",
        cycleId: "r2_initial",
        data: { ...data, invoiceReference: "  emissor / a / 123  " },
        reason: "Repetir NF",
      })
    ).toThrow("NF já");
  });
  it("blocks additional cycles before formalization without blocking initial corrections", () => {
    const b = initial();
    expect(() =>
      apply(b, {
        action: "cycle",
        cycleId: "c2",
        service: "Novo serviço",
        period: "2026-11",
        revision: 0,
        contractedCents: 10000,
        advanceEvidence: "",
      })
    ).toThrow("Formalize");
    expect(
      apply(b, {
        action: "revise",
        terms,
        effectiveOn: "2026-10-01",
        evidence: "Dados corrigidos",
        reviewed: true,
      }).version
    ).toBe(2);
  });
  it("rejects attaching the same source to another existing record", () => {
    let b = initial();
    b = apply(b, {
      ...create(),
      requestId: randomUUID(),
      expectedVersion: b.version,
      recordId: "r2",
      document: null,
    });
    expect(() =>
      apply(b, { action: "document", recordId: "r2", document, evidence: "Nova vinculação" })
    ).toThrow("já anexado");
  });
  it("rejects zero-price contracts and cycles instead of creating unclosable free billing", () => {
    const c = create();
    expect(CommandSchema.safeParse({ ...c, terms: { ...terms, valueCents: 0 } }).success).toBe(
      false
    );
    expect(
      CommandSchema.safeParse({
        action: "cycle",
        recordId: "r1",
        requestId: randomUUID(),
        expectedVersion: 1,
        cycleId: "c2",
        service: "Gratuito",
        period: "2026-11",
        revision: 0,
        contractedCents: 0,
        advanceEvidence: "",
      }).success
    ).toBe(false);
  });
  it("returns a deterministic capacity error without modifying the stored book", () => {
    const b = initial();
    b.audit = Array.from({ length: 20000 }, (_, n) => ({
      ...b.audit[0],
      requestId: randomUUID(),
      hash: String(n),
    }));
    try {
      apply(b, { action: "active", active: false, reason: "Cancelado pelo cliente" });
      throw new Error("Expected capacity rejection");
    } catch (e) {
      expect(e).toMatchObject({ status: 413 });
    }
    expect(b.records[0].active).toBe(true);
    expect(b.version).toBe(1);
  });

  it("closes a rejected proposal without inventing completed service cards", () => {
    const b = apply(initial(), {
      action: "active",
      active: false,
      reason: "Proposta recusada pelo cliente",
    });
    expect(b.records[0].active).toBe(false);
    expect(progress(b.records[0]).completed).toBe(0);
    expect(b.audit.at(-1)?.reason).toContain("recusada");
  });
  it("replans only untouched cycles and removes superseded advance approval", () => {
    let b = signed();
    b.records[0].revisions.push({
      ...b.records[0].revisions[0],
      terms: { ...terms, valueCents: 20000 },
      effectiveOn: "2026-11-01",
    });
    b.records[0].cycles[0].advanceEvidence = "Sinal anterior";
    const next = apply(b, {
      action: "replan",
      cycleId: "r1_initial",
      revision: 1,
      contractedCents: 20000,
      reason: "Novo escopo aprovado para ciclo futuro",
      reviewed: true,
    });
    expect(next.records[0].cycles[0]).toMatchObject({
      revision: 1,
      contractedCents: 20000,
      advanceEvidence: "",
    });
    expect(b.records[0].cycles[0].revision).toBe(0);
    b = finish(b, "mobilize", "r1_initial");
    expect(() =>
      apply(b, {
        action: "replan",
        cycleId: "r1_initial",
        revision: 1,
        contractedCents: 20000,
        reason: "Tentativa sobre execução",
        reviewed: true,
      })
    ).toThrow("não iniciados");
  });

  it("creates exactly nine cards and leaves human confirmations pending", () => {
    const b = initial();
    expect(progress(b.records[0])).toEqual({ completed: 0, total: 9 });
    expect(b.records[0].cycles[0].revision).toBe(0);
  });
  it("rejects missing human review and invalid CNPJ", () => {
    const c = create();
    expect(CommandSchema.safeParse({ ...c, reviewed: false }).success).toBe(false);
    expect(CommandSchema.safeParse({ ...c, cnpj: "123" }).success).toBe(false);
  });
  it("replays an identical request and rejects request reuse or stale versions", () => {
    const c = create();
    const b = applyCommand(emptyBook(), c, "admin", "now", "hash", "Cliente");
    expect(applyCommand(b, c, "admin", "later", "hash")).toBe(b);
    expect(() => applyCommand(b, c, "other", "later", "hash")).toThrow("Identificador");
    expect(() => applyCommand(b, c, "admin", "later", "other")).toThrow("Identificador");
    expect(() =>
      applyCommand(b, { ...c, requestId: randomUUID() }, "admin", "later", "new")
    ).toThrow("Outra sessão");
  });
  it("blocks duplicate sources even on another record", () => {
    expect(() => apply(initial(), { ...create(), expectedVersion: 1, recordId: "r2" })).toThrow(
      "Documento já"
    );
  });
  it("requires predecessor, checklist, owner and evidence", () => {
    const b = initial();
    expect(() => finish(b, "proposal")).toThrow("anterior");
    const card = b.records[0].commercial[0];
    for (const patch of [{ owner: "" }, { evidence: "" }, { checks: [true, true, false, true] }])
      expect(() =>
        apply(b, {
          action: "card",
          cycleId: "",
          card: {
            ...card,
            owner: "Pessoa",
            evidence: "Conferido",
            checks: [true, true, true, true],
            status: "done",
            ...patch,
          },
          reason: "Teste",
        })
      ).toThrow();
  });
  it("allows justified non-applicable earlier commercial cards but never skips delivery", () => {
    let b = initial();
    for (const id of ["budget", "proposal"] as const) {
      const card = b.records[0].commercial.find((c) => c.id === id)!;
      b = apply(b, {
        action: "card",
        cycleId: "",
        card: { ...card, status: "na", owner: "Pessoa", evidence: "Contrato existente assinado" },
        reason: "Migração",
      });
    }
    b = finish(b, "contract");
    const c = b.records[0].cycles[0];
    expect(() =>
      apply(b, {
        action: "card",
        cycleId: c.id,
        card: { ...c.cards[0], status: "na", owner: "Pessoa", evidence: "Sem implantação" },
        reason: "Teste",
      })
    ).toThrow("Somente etapas");
  });
  it("blocks contract release with missing original or payment data", () => {
    const b = initial();
    b.records[0].documents = [];
    const p = finish(finish(b, "budget"), "proposal");
    expect(() => finish(p, "contract")).toThrow("Anexe");
    p.records[0].documents = [document];
    p.records[0].revisions[0].terms.paymentTerms = "";
    expect(() => finish(p, "contract")).toThrow("Anexe");
  });
  it("blocks operation before commercial release", () => {
    const b = initial();
    expect(() => finish(b, "mobilize", "r1_initial")).toThrow("Formalize");
  });
  it("preserves existing cycles and prices when an amendment is approved", () => {
    const b = signed();
    const amended = apply(b, {
      action: "amend",
      terms: { ...terms, valueCents: 20000 },
      effectiveOn: "2026-11-01",
      document: {
        ...document,
        kind: "aditivo",
        source: {
          ...document.source,
          sha256: "b".repeat(64),
          storagePath: "internos_nextcon/contract-sources/" + "b".repeat(64),
        },
      },
      reviewed: true,
      evidence: "Aditivo aprovado",
    });
    expect(amended.records[0].cycles).toEqual(b.records[0].cycles);
    expect(amended.records[0].revisions).toHaveLength(2);
    expect(b.records[0].revisions).toHaveLength(1);
    const next = apply(amended, {
      action: "cycle",
      cycleId: "nov",
      service: "Serviço",
      period: "2026-11",
      revision: 1,
      contractedCents: 20000,
      advanceEvidence: "",
    });
    expect(next.records[0].cycles[1].revision).toBe(1);
  });
  it("rejects duplicate cycle periods and invalid revision", () => {
    const b = signed();
    const c = {
      action: "cycle",
      cycleId: "other",
      service: "Serviço",
      period: "2026-10-01",
      revision: 0,
      contractedCents: 100,
      advanceEvidence: "",
    };
    expect(() => apply(b, c)).toThrow("já possui");
    expect(() => apply(b, { ...c, period: "2026-11", revision: 10 })).toThrow("inexistente");
  });
  it("requires documented advance to measure before delivery", () => {
    let b = signed();
    b = apply(b, { action: "billing", cycleId: "r1_initial", data: bill, reason: "Medição" });
    expect(() => finish(b, "measure", "r1_initial")).toThrow("anterior");
    b.records[0].cycles[0].advanceEvidence = "Cláusula 4, sinal aprovado";
    b = finish(b, "measure", "r1_initial");
    expect(b.records[0].cycles[0].cards[3].status).toBe("done");
  });
  it("allows invoices after measurement, receipts after invoice, and closes only the cycle", () => {
    let b = signed();
    for (const id of ["mobilize", "produce", "deliver"] as const) b = finish(b, id, "r1_initial");
    b = apply(b, { action: "billing", cycleId: "r1_initial", data: bill, reason: "Medição" });
    b = finish(b, "measure", "r1_initial");
    const invoice = {
      ...bill,
      invoicedCents: 10000,
      invoiceReference: "EMISSOR/1/123",
      invoiceEvidence: "NF autorizada e cobrança registrada",
    };
    b = apply(b, {
      action: "billing",
      cycleId: "r1_initial",
      data: invoice,
      reason: "Nota fiscal",
    });
    b = finish(b, "invoice", "r1_initial");
    expect(() => finish(b, "receive", "r1_initial")).toThrow("saldo");
    b = apply(b, {
      action: "billing",
      cycleId: "r1_initial",
      data: {
        ...invoice,
        receivedCents: 9000,
        adjustmentCents: 1000,
        receiptEvidence: "Extrato conciliado",
        adjustmentEvidence: "Retenção aprovada",
      },
      reason: "Recebimento",
    });
    b = finish(b, "receive", "r1_initial");
    expect(progress(b.records[0])).toEqual({ completed: 9, total: 9 });
    expect(b.records[0].active).toBe(true);
  });
  it("does not silently change an approved measurement or reopen predecessors", () => {
    let b = signed();
    b.records[0].cycles[0].advanceEvidence = "Sinal aprovado";
    b = apply(b, { action: "billing", cycleId: "r1_initial", data: bill, reason: "Medição" });
    b = finish(b, "measure", "r1_initial");
    expect(() =>
      apply(b, {
        action: "billing",
        cycleId: "r1_initial",
        data: { ...bill, measuredCents: 20000 },
        reason: "Correção",
      })
    ).toThrow("Reabra");
    expect(() =>
      apply(b, {
        action: "card",
        cycleId: "",
        card: { ...b.records[0].commercial[2], status: "doing" },
        reason: "Reabrir",
      })
    ).toThrow("dependentes");
  });
  it("rejects unsupported financial amounts and duplicate NF across contracts", () => {
    let b = initial();
    expect(() =>
      apply(b, {
        action: "billing",
        cycleId: "r1_initial",
        data: { ...bill, invoicedCents: 10001 },
        reason: "Teste",
      })
    ).toThrow();
    b = apply(b, {
      action: "billing",
      cycleId: "r1_initial",
      data: {
        ...bill,
        invoicedCents: 10000,
        invoiceReference: "NF-1",
        invoiceEvidence: "Autorizada",
      },
      reason: "Nota fiscal",
    });
    const c = {
      ...create(),
      requestId: randomUUID(),
      expectedVersion: b.version,
      recordId: "r2",
      document: null,
    };
    b = apply(b, c);
    expect(() =>
      apply(b, {
        action: "billing",
        recordId: "r2",
        cycleId: "r2_initial",
        data: {
          ...bill,
          invoicedCents: 10000,
          invoiceReference: "NF-1",
          invoiceEvidence: "Autorizada",
        },
        reason: "Duplicada",
      })
    ).toThrow("NF já");
  });
  it("preserves initial revisions and requires reopening before correcting terms", () => {
    let b = initial();
    b = apply(b, {
      action: "revise",
      terms: { ...terms, valueCents: 15000 },
      effectiveOn: "2026-10-01",
      evidence: "Valor corrigido",
      reviewed: true,
    });
    expect(b.records[0].revisions[0].terms.valueCents).toBe(10000);
    expect(b.records[0].cycles[0].contractedCents).toBe(15000);
    b = finish(b, "budget");
    expect(() =>
      apply(b, {
        action: "revise",
        terms,
        effectiveOn: "2026-10-01",
        evidence: "Correção",
        reviewed: true,
      })
    ).toThrow("Revisão inicial");
  });
  it("cannot close contract with pending cycles", () =>
    expect(() =>
      apply(signed(), { action: "active", active: false, reason: "Fim da vigência" })
    ).toThrow("ciclos pendentes"));
  it("provides nine complete instructions and three bounded advisory agents", () => {
    expect(instructions).toHaveLength(9);
    for (const s of stages) {
      expect(instructions.filter((i) => i.stage === s)).toHaveLength(3);
      expect(agentSystem(s)).toContain("não tem ferramentas");
      expect(agentSystem(s)).toContain("RASCUNHO NÃO ENVIADO");
    }
  });
});

const obligations = [
  {
    id: "pgr",
    title: "Elaborar PGR",
    serviceType: "PGR",
    owner: "Engenharia",
    due: "2026-10-30",
    trigger: "",
    deadlineRule: "Entrega em 30/10/2026",
    sourceReference: "Contrato, cláusula 4",
    sourceExcerpt: "Elaborar PGR e realizar exames ASO.",
  },
  {
    id: "aso",
    title: "Realizar ASOs",
    serviceType: "ASO",
    owner: "",
    due: "",
    trigger: "",
    deadlineRule: "Após solicitação do cliente",
    sourceReference: "Contrato, cláusula 4",
    sourceExcerpt: "Elaborar PGR e realizar exames ASO.",
  },
];
function withTasks() {
  const command = create();
  if (command.action !== "create") throw new Error("fixture");
  return apply(emptyBook(), { ...command, terms: { ...terms, obligations } });
}
function mobilizedTasks() {
  let b = withTasks();
  for (const id of ["budget", "proposal", "contract"] as const) b = finish(b, id);
  return finish(b, "mobilize", "r1_initial");
}
function changeTask(b: ProductionBook, taskId = "pgr", patch: object = {}) {
  return apply(b, {
    action: "task",
    cycleId: "r1_initial",
    taskId,
    data: {
      owner: "Responsável técnico",
      due: "2026-10-30",
      status: "done",
      checks: [true, true, true, true],
      evidence: "Documento revisado e assinado, referência de teste",
      blocker: "",
      ...patch,
    },
    reason: "Conferência da obrigação",
  });
}
describe("contract obligations through delivery and collection", () => {
  it("creates separate PGR and ASO tasks without multiplying contract value or guessing dates", () => {
    const b = withTasks(),
      cycle = b.records[0].cycles[0];
    expect(cycle.tasks).toHaveLength(2);
    expect(cycle.tasks[0].obligation).toEqual(obligations[0]);
    expect(cycle.tasks[0].due).toBe("2026-10-30");
    expect(cycle.tasks[1].due).toBe("");
    expect(cycle.tasks[1].owner).toBe("");
    expect(cycle.contractedCents).toBe(10000);
    expect(progress(b.records[0])).toEqual({ total: 11, completed: 0 });
  });
  it("requires contract release and mobilization before task execution", () => {
    expect(() => changeTask(withTasks(), "pgr", { status: "doing" })).toThrow("Formalize");
    expect(() => changeTask(withTasks())).toThrow("Formalize");
    expect(changeTask(mobilizedTasks()).records[0].cycles[0].tasks[0].status).toBe("done");
  });
  it.each([{ owner: " " }, { due: "" }, { checks: [true, false, true, true] }, { evidence: " " }])(
    "requires real scheduling and execution evidence: %j",
    (patch) => {
      expect(() => changeTask(mobilizedTasks(), "pgr", patch)).toThrow("Conclusão exige");
    }
  );
  it("keeps execution and delivery blocked until every contractual service is complete", () => {
    const b = changeTask(mobilizedTasks());
    expect(() => finish(b, "produce", "r1_initial")).toThrow("obrigações contratuais");
    const finished = changeTask(b, "aso");
    const delivered = finish(finish(finished, "produce", "r1_initial"), "deliver", "r1_initial");
    expect(delivered.records[0].cycles[0].cards[2].status).toBe("done");
    expect(() => changeTask(delivered, "pgr", { status: "todo" })).toThrow("Reabra primeiro");
    expect(() => apply(delivered, { action: "active", active: false, reason: "Encerrar" })).toThrow(
      "pendentes"
    );
  });
  it("blocks closing an advance-invoiced cycle while obligations remain open", () => {
    let b = mobilizedTasks();
    b.records[0].cycles[0].advanceEvidence = "Sinal aprovado em cláusula expressa";
    b = apply(b, {
      action: "billing",
      cycleId: "r1_initial",
      data: bill,
      reason: "Medição aprovada",
    });
    b = finish(b, "measure", "r1_initial");
    b = apply(b, {
      action: "billing",
      cycleId: "r1_initial",
      data: {
        ...bill,
        invoicedCents: 10000,
        receivedCents: 10000,
        invoiceReference: "NF-teste-1",
        invoiceEvidence: "Autorização fiscal",
        receiptEvidence: "Extrato conciliado",
      },
      reason: "Antecipação conciliada",
    });
    b = finish(b, "invoice", "r1_initial");
    expect(() => finish(b, "receive", "r1_initial")).toThrow("obrigações contratuais");
  });
  it("rejects forged task sources, invalid dates and tasks from another cycle", () => {
    expect(() => changeTask(mobilizedTasks(), "pgr", { obligation: obligations[1] })).toThrow();
    expect(() => changeTask(mobilizedTasks(), "pgr", { due: "2026-02-30" })).toThrow(
      "Data inválida"
    );
    expect(() => changeTask(mobilizedTasks(), "unknown")).toThrow("não pertence");
    expect(() => changeTask(mobilizedTasks(), "pgr", { status: "blocked", blocker: "" })).toThrow(
      "bloqueio"
    );
  });
  it("preserves task history against initial revision or replan", () => {
    const planned = changeTask(withTasks(), "pgr", {
      status: "todo",
      evidence: "",
      checks: [false, false, false, false],
    });
    expect(() =>
      apply(planned, {
        action: "revise",
        terms: { ...terms, obligations: [] },
        effectiveOn: "2026-10-01",
        evidence: "Revisar",
        reviewed: true,
      })
    ).toThrow("Revisão inicial");
    let b = mobilizedTasks();
    b = apply(b, {
      action: "amend",
      terms: { ...terms, obligations },
      effectiveOn: "2026-11-01",
      document: {
        ...document,
        kind: "aditivo",
        source: {
          ...document.source,
          sha256: "b".repeat(64),
          storagePath: "internos_nextcon/contract-sources/" + "b".repeat(64),
        },
      },
      evidence: "Aditivo revisado",
      reviewed: true,
    });
    expect(b.records[0].cycles[0].tasks[0].obligation).toEqual(obligations[0]);
    const input = {
      action: "cycle",
      cycleId: "nov",
      service: "Ciclo novembro",
      period: "2026-11",
      revision: 1,
      contractedCents: 10000,
      advanceEvidence: "",
      obligationIds: ["aso"],
    };
    const next = apply(b, input);
    expect(next.records[0].cycles[1].tasks.map((t) => t.obligation.id)).toEqual(["aso"]);
    expect(next.records[0].cycles[1].tasks[0].due).toBe("");
    expect(apply(b, { ...input, obligationIds: [] }).records[0].cycles[1].tasks).toEqual([]);
    expect(() => apply(b, { ...input, obligationIds: ["missing"] })).toThrow("obrigações válidas");
    expect(() => apply(b, { ...input, obligationIds: ["aso", "aso"] })).toThrow("sem repetição");
  });
  it("prevents reopening mobilization underneath completed work", () => {
    const b = changeTask(mobilizedTasks());
    const card = b.records[0].cycles[0].cards[0];
    expect(() =>
      apply(b, {
        action: "card",
        cycleId: "r1_initial",
        card: { ...card, status: "todo" },
        reason: "Replanejar",
      })
    ).toThrow("Reabra primeiro");
  });
  it("allows a full measured, delivered and reconciled cycle without closing recurrence", () => {
    let b = changeTask(changeTask(mobilizedTasks()), "aso");
    b = finish(finish(b, "produce", "r1_initial"), "deliver", "r1_initial");
    b = apply(b, {
      action: "billing",
      cycleId: "r1_initial",
      data: {
        ...bill,
        invoicedCents: 10000,
        receivedCents: 10000,
        invoiceReference: "NF-teste-2",
        invoiceEvidence: "Autorização fiscal conferida",
        receiptEvidence: "Extrato conciliado",
      },
      reason: "Valores conferidos",
    });
    for (const id of ["measure", "invoice", "receive"] as const) b = finish(b, id, "r1_initial");
    expect(progress(b.records[0])).toEqual({ completed: 11, total: 11 });
    expect(b.records[0].active).toBe(true);
  });
});

it("resolves a conditional obligation only with its preserved trigger and explicit justification", () => {
  const b = mobilizedTasks();
  expect(() => changeTask(b, "pgr", { status: "na", evidence: "Não ocorreu" })).toThrow(
    "Dispensa exige"
  );
  b.records[0].cycles[0].tasks[1].obligation.trigger = "Quando solicitado pelo cliente";
  expect(() => changeTask(b, "aso", { status: "na", evidence: "" })).toThrow("Dispensa exige");
  expect(() => changeTask(b, "aso", { status: "na", owner: "" })).toThrow("Dispensa exige");
  let resolved = changeTask(b, "aso", {
    status: "na",
    evidence: "Nenhuma solicitação neste ciclo; fila conferida pelo gestor",
    due: "",
    checks: [false, false, false, false],
  });
  resolved = changeTask(resolved, "pgr");
  resolved = finish(resolved, "produce", "r1_initial");
  expect(resolved.records[0].cycles[0].cards[1].status).toBe("done");
  expect(resolved.records[0].cycles[0].tasks[1].status).toBe("na");
  expect(progress(resolved.records[0]).completed).toBe(7);
});

describe("approved contractual scheduling through production commands", () => {
  const cyclePlan = {
    revision: 0,
    service: "ASOs recorrentes de teste",
    anchorLabel: "Ordem de serviço conferida",
    firstOn: "2026-11-30",
    frequency: "monthly",
    occurrences: 2,
    contractedCents: 3500,
    rules: [{ obligationId: "aso", offsetDays: 5 }],
  };

  it("programs only selected deadlines, preserving facts, owners, evidence and status", () => {
    const original = withTasks();
    original.records[0].cycles[0].tasks[0].status = "blocked";
    original.records[0].cycles[0].tasks[0].blocker = "Aguardando dados do cliente";
    const before = structuredClone(original);
    const updated = apply(original, {
      action: "scheduleTasks",
      cycleId: "r1_initial",
      plan: {
        anchorLabel: "Recebimento de dados conferido",
        anchorOn: "2026-10-10",
        rules: [{ obligationId: "pgr", offsetDays: 15 }],
      },
      reason: "Marco e prazo conferidos na ordem de serviço",
      reviewed: true,
    });
    expect(updated.records[0].cycles[0].tasks[0]).toEqual({
      ...before.records[0].cycles[0].tasks[0],
      due: "2026-10-25",
      updatedAt: "2026-10-14T10:00:00Z",
    });
    expect(updated.records[0].cycles[0].tasks[1]).toEqual(before.records[0].cycles[0].tasks[1]);
    expect(updated.records[0].revisions).toEqual(before.records[0].revisions);
    expect(original).toEqual(before);
    expect(JSON.parse(updated.audit.at(-1)!.details)).toMatchObject({
      plan: { anchorOn: "2026-10-10", rules: [{ obligationId: "pgr", offsetDays: 15 }] },
      appliedSchedule: [{ taskId: "pgr", previousDue: "2026-10-30", due: "2026-10-25" }],
    });
  });

  it("creates only the approved finite series with per-cycle values and exact audit dates", () => {
    const original = mobilizedTasks();
    const before = structuredClone(original.records[0]);
    const seriesId = randomUUID();
    const updated = apply(original, {
      action: "scheduleCycles",
      seriesId,
      plan: cyclePlan,
      reason: "Recorrência e valor por competência conferidos",
      reviewed: true,
    });
    const record = updated.records[0];
    expect(record.cycles[0]).toEqual(before.cycles[0]);
    expect(record.revisions).toEqual(before.revisions);
    expect(
      record.cycles.slice(1).map((cycle) => ({
        id: cycle.id,
        period: cycle.period,
        value: cycle.contractedCents,
        due: cycle.tasks[0].due,
      }))
    ).toEqual([
      { id: `${seriesId}_1`, period: "2026-11", value: 3500, due: "2026-12-05" },
      { id: `${seriesId}_2`, period: "2026-12", value: 3500, due: "2027-01-04" },
    ]);
    for (const cycle of record.cycles.slice(1)) {
      expect(cycle.tasks.map((task) => task.obligation.id)).toEqual(["aso"]);
      expect(cycle.tasks[0].owner).toBe("");
      expect(cycle.cards.every((card) => card.status === "todo")).toBe(true);
      expect(cycle).toMatchObject({
        measuredCents: 0,
        invoicedCents: 0,
        receivedCents: 0,
        financeTitleId: "",
        advanceEvidence: "",
      });
    }
    expect(JSON.parse(updated.audit.at(-1)!.details).appliedSchedule).toEqual([
      {
        cycleId: `${seriesId}_1`,
        period: "2026-11",
        anchorOn: "2026-11-30",
        deadlines: [{ taskId: "aso", due: "2026-12-05" }],
      },
      {
        cycleId: `${seriesId}_2`,
        period: "2026-12",
        anchorOn: "2026-12-30",
        deadlines: [{ taskId: "aso", due: "2027-01-04" }],
      },
    ]);
    expect(() =>
      apply(updated, {
        action: "cycle",
        cycleId: randomUUID(),
        service: " ASOs  recorrentes de teste ",
        period: "2026-11-15",
        revision: 0,
        obligationIds: ["aso"],
        contractedCents: 3500,
        advanceEvidence: "",
      })
    ).toThrow(/já possui ciclo/);
  });

  it.each(["2026-12", "12/2026"])(
    "rejects an entire series that overlaps a later cycle in %s and requires explicit approval",
    (period) => {
      const original = apply(mobilizedTasks(), {
        action: "cycle",
        cycleId: "existing",
        service: cyclePlan.service,
        period,
        revision: 0,
        obligationIds: ["aso"],
        contractedCents: null,
        advanceEvidence: "",
      });
      const before = structuredClone(original);
      const input = {
        action: "scheduleCycles",
        seriesId: randomUUID(),
        plan: cyclePlan,
        reason: "Programação conferida",
        reviewed: true,
      };
      expect(() => apply(original, input)).toThrow(/2026-12/);
      expect(original).toEqual(before);
      expect(() => apply(original, { ...input, reviewed: false })).toThrow();
      expect(() =>
        apply(original, { ...input, plan: { ...cyclePlan, contractedCents: 0 } })
      ).toThrow();
      expect(() =>
        apply(original, { ...input, plan: { ...cyclePlan, contractedCents: 35.5 } })
      ).toThrow();
    }
  );
});

describe("correção do título na negociação", () => {
  const rename = {
    action: "rename",
    previousName: "Serviço",
    name: "Serviço · Unidade Sul",
    reason: "Conferido com a fonte original",
  };
  it("preserva todos os dados aprovados, só acompanha o nome automático do ciclo e registra a alteração", () => {
    const before = initial();
    const expected = structuredClone(before.records[0]);
    expected.name = rename.name;
    expected.cycles[0].service = rename.name;
    const after = apply(before, rename);
    expect(after.records[0]).toEqual(expected);
    expect(before.records[0].name).toBe("Serviço");
    expect(after.audit.at(-1)?.reason).toBe(rename.reason);
    expect(JSON.parse(after.audit.at(-1)!.details)).toMatchObject(rename);
    expect(after.version).toBe(before.version + 1);
  });
  it("preserva rótulo personalizado e rejeita atualizações sem mudança ou com base desatualizada", () => {
    const b = initial();
    b.records[0].cycles[0].service = "Prestação local";
    const result = apply(b, rename);
    expect(result.records[0].cycles[0].service).toBe("Prestação local");
    expect(() => apply(result, rename)).toThrow(/nome do registro mudou/);
    expect(() => apply(b, { ...rename, name: "Serviço" })).toThrow(/igual/);
    expect(() => apply(b, { ...rename, expectedVersion: 0 })).toThrow(/Outra sessão/);
  });
  it("bloqueia negociação encerrada, contrato formalizado e ciclos com valores ou vínculo financeiro", () => {
    expect(() => apply(signed(), rename)).toThrow(/negociação inicial/);
    const b = initial();
    const r = b.records[0];
    r.active = false;
    expect(() => apply(b, rename)).toThrow(/Reative/);
    r.active = true;
    r.financeContractId = "link";
    expect(() => apply(b, rename)).toThrow(/negociação inicial/);
    r.financeContractId = "";
    r.cycles[0].measuredCents = 100;
    expect(() => apply(b, rename)).toThrow(/negociação inicial/);
  });
});

describe("consistência dos documentos e dos valores do ciclo", () => {
  it("exige contrato formalizado e respeita a vigência do aditivo", () => {
    const sha256 = "b".repeat(64);
    const amendment = {
      ...document,
      kind: "aditivo",
      source: {
        ...document.source,
        sha256,
        storagePath: "internos_nextcon/contract-sources/" + sha256,
      },
    };
    const input = {
      action: "amend",
      document: amendment,
      terms,
      effectiveOn: "2026-09-01",
      evidence: "Aprovação do aditivo",
      reviewed: true,
    };
    expect(() => apply(initial(), input)).toThrow(/Formalize/);
    expect(() => apply(signed(), input)).toThrow(/Vigência anterior/);
  });
  it("valida a competência antes de registrar um título e solicita evidências por etapa", () => {
    const b = signed();
    const cycle = b.records[0].cycles[0];
    const check = (patch: object) =>
      apply(b, {
        action: "billing",
        cycleId: cycle.id,
        data: { ...bill, ...patch },
        reason: "Revisão dos valores",
      });
    const invoice = {
      invoicedCents: 10000,
      invoiceReference: "NF-2026",
      invoiceEvidence: "Nota conferida",
    };
    expect(() => check({ measurementEvidence: "" })).toThrow(/evidência da medição/);
    expect(() => check({ ...invoice, receivedCents: 200 })).toThrow(/conciliação/);
    expect(() => check({ ...invoice, adjustmentCents: 1 })).toThrow(/retenções/);
    expect(() => check({ ...invoice, invoicedCents: 10001 })).toThrow(/Valores excedem/);
    cycle.period = "2026-10";
    expect(() => check({ billingMonth: "2026-11" })).toThrow(/competência/);
    cycle.period = "Sob demanda";
    cycle.billingMonth = "";
    expect(() => check({ financeTitleId: "t1" })).toThrow(/competência/);
    cycle.billingMonth = "2026-11";
    cycle.financeTitleId = "t1";
    expect(() => check({ billingMonth: "2026-12" })).toThrow(/Reabra a medição/);
  });
  it("rejeita cláusula de antecipação incompleta e replanejamento na mesma versão", () => {
    const b = signed();
    const input = {
      action: "cycle",
      cycleId: "extra",
      service: "Serviço",
      period: "2026-11",
      revision: 0,
      contractedCents: 10000,
      advanceEvidence: "x",
    };
    expect(() => apply(b, input)).toThrow(/cláusula/);
    expect(() =>
      apply(b, {
        action: "replan",
        cycleId: "r1_initial",
        revision: 0,
        contractedCents: 10000,
        reason: "Correção revisada",
        reviewed: true,
      })
    ).toThrow(/posterior/);
  });
});

describe("conferência de contratos e faturamento", () => {
  it.each(["anexo", "aditivo"])("impede que um %s abra um contrato avulso", (kind) => {
    expect(() => apply(emptyBook(), { ...create(), document: { ...document, kind } })).toThrow(
      "Cadastre primeiro"
    );
  });
  it("impede o registro de aditivo sem a respectiva aprovação", () => {
    const b = apply(emptyBook(), { ...create(), document: null });
    expect(() =>
      apply(b, {
        action: "document",
        document: { ...document, kind: "aditivo" },
        evidence: "Documento recebido",
      })
    ).toThrow("aprovação de aditivo");
    expect(b.records[0].documents).toHaveLength(0);
  });
  it("recusa criação sem razão social e preserva a versão inicial", () => {
    const b = emptyBook();
    expect(() => applyCommand(b, create(), "admin", "2026-10-14T10:00:00Z", "hash")).toThrow(
      "Estado inválido"
    );
    expect(b).toEqual(emptyBook());
  });
  it("rejeita prazo de tarefa inexistente e não altera as outras datas", () => {
    const b = withTasks();
    const before = structuredClone(b);
    expect(() =>
      apply(b, {
        action: "scheduleTasks",
        cycleId: "r1_initial",
        plan: {
          anchorLabel: "Início da execução",
          anchorOn: "2026-10-10",
          rules: [
            { obligationId: "pgr", offsetDays: 5 },
            { obligationId: "fora", offsetDays: 10 },
          ],
        },
        reason: "Conferência de prazos",
        reviewed: true,
      })
    ).toThrow("obrigações pertencentes");
    expect(b).toEqual(before);
  });
  it("protege o planejamento de tarefas mesmo com os cartões ainda por iniciar", () => {
    let b = changeTask(withTasks(), "pgr", {
      status: "todo",
      checks: [false, false, false, false],
      evidence: "",
    });
    for (const id of ["budget", "proposal", "contract"] as const) b = finish(b, id);
    b.records[0].revisions.push({ ...b.records[0].revisions[0], effectiveOn: "2026-11-01" });
    expect(() =>
      apply(b, {
        action: "replan",
        cycleId: "r1_initial",
        revision: 1,
        contractedCents: 10000,
        reason: "Revisão posterior",
        reviewed: true,
      })
    ).toThrow("não iniciados");
  });
  it("exige medição positiva e nota válida em etapas distintas", () => {
    const cycleId = "r1_initial";
    let b = signed();
    for (const id of ["mobilize", "produce", "deliver"] as const) b = finish(b, id, cycleId);
    expect(() => finish(b, "measure", cycleId)).toThrow("medição positiva");
    b = apply(b, { action: "billing", cycleId, data: bill, reason: "Registrar medição" });
    b = finish(b, "measure", cycleId);
    expect(() => finish(b, "invoice", cycleId)).toThrow("NF válida");
    expect(b.records[0].cycles[0].invoicedCents).toBe(0);
  });
  it("bloqueia a reabertura comercial e o cancelamento com tarefa legada em andamento", () => {
    for (const formalized of [true, false]) {
      let b = withTasks();
      if (formalized)
        for (const id of ["budget", "proposal", "contract"] as const) b = finish(b, id);
      b.records[0].cycles[0].tasks[0].status = "doing";
      if (formalized) {
        const card = b.records[0].commercial[2];
        expect(() =>
          apply(b, {
            action: "card",
            card: { ...card, status: "todo" },
            cycleId: "",
            reason: "Corrigir contrato",
          })
        ).toThrow("dependentes");
      } else {
        expect(() =>
          apply(b, { action: "active", active: false, reason: "Cancelar negociação" })
        ).toThrow("execução ou registros financeiros");
      }
      expect(b.records[0].active).toBe(true);
    }
  });
});
