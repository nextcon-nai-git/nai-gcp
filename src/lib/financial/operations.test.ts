import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  applyFinanceCommand,
  emptyFinanceBook,
  FinanceBookSchema,
  FinanceCommandSchema,
  latestTitleEditors,
  closingIssues,
  financeSummary,
  outstanding,
  parseBrl,
  financeCsv,
  type FinanceBook,
} from "./operations";
const at = "2026-10-12T12:00:00Z";
const data = {
  kind: "receivable",
  party: "Cliente sintético",
  description: "Exame",
  amountCents: 10001,
  competence: "2026-09",
  dueDate: "2026-10-10",
  category: "Exames",
  center: "AVP",
  contractId: null,
  sourceKey: "NF-TEST-1",
  externalReference: "",
  evidence: "Documento sintético de teste",
};
function run(book: FinanceBook, payload: object, actor = "creator") {
  const c = FinanceCommandSchema.parse({
    requestId: randomUUID(),
    expectedVersion: book.version,
    ...payload,
  });
  return applyFinanceCommand(book, c, actor, at, JSON.stringify(c));
}
function base() {
  let b = run(emptyFinanceBook(), { action: "account", name: "Banco de teste" });
  b = run(b, { action: "title", data });
  const tid = b.titles[0].id;
  b = run(b, { action: "review", id: tid, status: "submitted", reason: "Conferido" });
  b = run(b, { action: "review", id: tid, status: "approved", reason: "Conferido" }, "approver");
  return b;
}
function settle(b: FinanceBook, principalCents = 4000) {
  return run(b, {
    action: "settle",
    data: {
      titleId: b.titles[0].id,
      accountId: b.accounts[0].id,
      date: "2026-10-10",
      principalCents,
      interestCents: 100,
      fineCents: 50,
      discountCents: 20,
      withholdingCents: 30,
      evidence: "Comprovante sintético",
    },
  });
}
describe("financial controls", () => {
  it("preserves the reviewed account scope when a new account is registered after closing", () => {
    let book = run(emptyFinanceBook(), { action: "account", name: "Conta histórica" });
    const oldAccount = book.accounts[0].id;
    book = run(book, {
      action: "statement",
      data: {
        accountId: oldAccount,
        month: "2026-10",
        openingCents: 0,
        closingCents: 0,
        evidence: "Extrato conferido",
      },
    });
    book = run(book, {
      action: "period",
      month: "2026-10",
      close: true,
      evidence: "Fechamento conferido",
    });
    expect(book.periods[0].accountIds).toEqual([oldAccount]);
    book = run(book, { action: "account", name: "Conta aberta depois do fechamento" });
    expect(closingIssues(book, "2026-10")).toEqual([]);
    expect(closingIssues(book, "2026-11").join(" ")).toContain("Conta aberta depois do fechamento");
    book = run(book, {
      action: "period",
      month: "2026-10",
      close: false,
      evidence: "Revisão explícita do escopo",
    });
    expect(closingIssues(book, "2026-10").join(" ")).toContain("Conta aberta depois do fechamento");
    expect(() =>
      run(book, {
        action: "period",
        month: "2026-10",
        close: true,
        evidence: "Conferência ainda pendente",
      })
    ).toThrow("Faltam saldos");
  });
  it("preserves exact cents and rejects ambiguous monetary input", () => {
    expect(parseBrl("1234,56")).toBe(123456);
    expect(parseBrl("-0,01")).toBe(-1);
    expect(() => parseBrl("1.234,56")).toThrow();
    expect(() => parseBrl("12,345")).toThrow();
  });
  it("requires independent approval and preserves failed transaction input", () => {
    let b = run(emptyFinanceBook(), { action: "title", data });
    const t = b.titles[0];
    expect(() =>
      run(b, { action: "review", id: t.id, status: "approved", reason: "Conferido" }, "approver")
    ).toThrow("Transição");
    b = run(b, { action: "review", id: t.id, status: "submitted", reason: "Conferido" });
    expect(() =>
      run(b, { action: "review", id: t.id, status: "approved", reason: "Conferido" })
    ).toThrow("outro administrador");
    expect(b.titles[0].status).toBe("submitted");
  });
  it.each(["draft", "rejected"] as const)(
    "allows a third party to correct a %s title but requires independent review of the correction",
    (status) => {
      let b = run(emptyFinanceBook(), { action: "title", data });
      const id = b.titles[0].id;
      if (status === "rejected") {
        b = run(b, { action: "review", id, status: "submitted", reason: "Conferido" });
        b = run(
          b,
          { action: "review", id, status: "rejected", reason: "Corrigir o valor" },
          "reviewer"
        );
      }
      const correction = {
        action: "editTitle",
        id,
        data: {
          description: data.description,
          amountCents: 12345,
          competence: data.competence,
          dueDate: data.dueDate,
          category: data.category,
          center: data.center,
          contractId: data.contractId,
          evidence: "Documento corrigido pelo responsável",
        },
        reason: "Correção do valor original",
      };
      b = run(b, correction, "reviewer");
      expect(b.titles[0]).toMatchObject({
        amountCents: 12345,
        createdBy: "creator",
        lastEditedBy: "reviewer",
      });
      b = run(b, { action: "review", id, status: "submitted", reason: "Valor conferido" });
      for (const review of ["approved", "rejected"]) {
        expect(() =>
          run(b, { action: "review", id, status: review, reason: "Conferência" }, "reviewer")
        ).toThrow("última correção");
        expect(() =>
          run(b, { action: "review", id, status: review, reason: "Conferência" })
        ).toThrow("criador");
      }
      expect(b.titles[0].status).toBe("submitted");
      b = run(
        b,
        { action: "review", id, status: "approved", reason: "Revisão independente" },
        "independent-reviewer"
      );
      expect(b.titles[0]).toMatchObject({ amountCents: 12345, approvedBy: "independent-reviewer" });
    }
  );
  it("locks clinic ASO batch titles and rejects a divergent amount at approval", () => {
    let b = run(emptyFinanceBook(), {
      action: "title",
      data: {
        ...data,
        kind: "payable",
        party: "CLINMETRA",
        amountCents: 3000,
        sourceKey: "clinic-asos:test-batch",
      },
    });
    const id = b.titles[0].id;
    b.clinicPaymentBatches.push({
      id: "batch_clinic_test",
      clinicName: "CLINMETRA",
      clinicDocument: "00000000E08G12",
      competence: data.competence,
      dueDate: data.dueDate,
      amountCents: 3000,
      titleId: id,
      items: [
        {
          asoId: "avp_" + "a".repeat(32),
          collaborator: "COLABORADOR TESTE",
          city: "ILHÉUS/BA",
          examDate: "2026-09-10",
          amountCents: 3000,
        },
      ],
      createdBy: "creator",
      createdAt: at,
    });
    expect(() =>
      run(b, {
        action: "editTitle",
        id,
        data: {
          description: data.description,
          amountCents: 3100,
          competence: data.competence,
          dueDate: data.dueDate,
          category: data.category,
          center: data.center,
          contractId: null,
          evidence: data.evidence,
        },
        reason: "Tentativa de alterar o total",
      })
    ).toThrow("lote de ASOs");

    b = run(b, { action: "review", id, status: "submitted", reason: "Conferido" });
    b.titles[0].amountCents = 3100;
    expect(() =>
      run(
        b,
        { action: "review", id, status: "approved", reason: "Conferido" },
        "independent-reviewer"
      )
    ).toThrow("divergente");
  });

  it("recovers the latest legacy editor from authenticated audit entries without mutating history", () => {
    let b = run(emptyFinanceBook(), { action: "title", data });
    const id = b.titles[0].id;
    const correction = {
      action: "editTitle",
      id,
      data: {
        description: data.description,
        amountCents: 12345,
        competence: data.competence,
        dueDate: data.dueDate,
        category: data.category,
        center: data.center,
        contractId: data.contractId,
        evidence: data.evidence,
      },
      reason: "Correção sintética",
    };
    b = run(b, correction, "first-editor");
    b = run(b, correction, "latest-editor");
    delete b.titles[0].lastEditedBy;
    b = FinanceBookSchema.parse(b);
    b.audit.reverse();
    const before = JSON.stringify(b);
    expect(latestTitleEditors(b).get(id)).toBe("latest-editor");
    expect(JSON.stringify(b)).toBe(before);
    b = run(b, { action: "review", id, status: "submitted", reason: "Conferido" });
    expect(() =>
      run(b, { action: "review", id, status: "approved", reason: "Conferido" }, "latest-editor")
    ).toThrow("última correção");
    b = run(b, { action: "review", id, status: "approved", reason: "Conferido" }, "independent");
    expect(b.titles[0].approvedBy).toBe("independent");
  });
  it("does not accept editor identity from input or invent it for an unedited legacy title", () => {
    const b = run(emptyFinanceBook(), {
      action: "title",
      data: { ...data, lastEditedBy: "forged-editor" },
    });
    expect(b.titles[0].lastEditedBy).toBeUndefined();
    expect(latestTitleEditors(b).size).toBe(0);
  });
  it("liquidates principal separately from cash and separates September competence / October cash", () => {
    const b = settle(base());
    expect(outstanding(b, b.titles[0])).toBe(6001);
    expect(financeSummary(b, "2026-09", "2026-10-12")).toMatchObject({
      revenue: 10001,
      cashNet: 0,
    });
    expect(financeSummary(b, "2026-10", "2026-10-12")).toMatchObject({ revenue: 0, cashNet: 4100 });
    expect(() => settle(b, 7000)).toThrow("saldo residual");
  });
  it("permits October payment of a closed September competence without changing September", () => {
    let b = base();
    b = run(b, {
      action: "statement",
      data: {
        accountId: b.accounts[0].id,
        month: "2026-09",
        openingCents: 0,
        closingCents: 0,
        evidence: "Extrato sem movimentos",
      },
    });
    b = run(b, {
      action: "period",
      month: "2026-09",
      close: true,
      evidence: "Competência conferida",
    });
    b = settle(b);
    expect(b.settlements).toHaveLength(1);
    expect(() =>
      run(b, { action: "review", id: b.titles[0].id, status: "cancelled", reason: "Conferido" })
    ).toThrow("fechado");
  });
  it("rejects unauthorized state fields and invalid real dates", () => {
    expect(
      FinanceCommandSchema.safeParse({
        action: "title",
        data: { ...data, dueDate: "2026-02-30" },
        requestId: randomUUID(),
        expectedVersion: 0,
        actor: "approver",
      }).success
    ).toBe(false);
  });
  it("deduplicates retries and rejects stale writes", () => {
    const b = emptyFinanceBook();
    const c = FinanceCommandSchema.parse({
      action: "account",
      name: "Banco",
      requestId: randomUUID(),
      expectedVersion: 0,
    });
    const saved = applyFinanceCommand(b, c, "creator", at, "same");
    expect(applyFinanceCommand(saved, c, "creator", at, "same")).toBe(saved);
    expect(() => applyFinanceCommand(saved, c, "creator", at, "different")).toThrow("Chave");
    expect(() =>
      applyFinanceCommand(saved, { ...c, requestId: randomUUID() }, "creator", at, "new")
    ).toThrow("outra sessão");
  });
  it("matches exact cash and prevents reuse or cancellation of settled titles", () => {
    let b = settle(base());
    b = run(b, {
      action: "bank",
      accountId: b.accounts[0].id,
      rows: [
        { bankId: "bank-1", date: "2026-10-10", amountCents: 4100, memo: "Recebimento teste" },
      ],
    });
    const bid = b.bank[0].id,
      sid = b.settlements[0].id;
    b = run(b, { action: "match", id: bid, settlementIds: [sid] });
    expect(() => run(b, { action: "match", id: bid, settlementIds: [sid] })).toThrow(
      "já conciliado"
    );
    expect(() => run(b, { action: "reverse", id: sid, reason: "Ajuste comprovado" })).toThrow(
      "Desfaça"
    );
    expect(() =>
      run(b, {
        action: "review",
        id: b.titles[0].id,
        status: "cancelled",
        reason: "Ajuste comprovado",
      })
    ).toThrow("Estorne");
    b = run(b, { action: "unmatch", id: bid, reason: "Ajuste comprovado" });
    b = run(b, { action: "reverse", id: sid, reason: "Ajuste comprovado" });
    expect(outstanding(b, b.titles[0])).toBe(10001);
  });
  it("rejects bank differences, duplicate matches and cross-account matches", () => {
    let b = settle(base());
    b = run(b, {
      action: "bank",
      accountId: b.accounts[0].id,
      rows: [{ bankId: "bank-1", date: "2026-10-10", amountCents: 4101, memo: "Recebimento" }],
    });
    expect(() =>
      run(b, { action: "match", id: b.bank[0].id, settlementIds: [b.settlements[0].id] })
    ).toThrow("difere");
    expect(() =>
      run(b, {
        action: "match",
        id: b.bank[0].id,
        settlementIds: [b.settlements[0].id, b.settlements[0].id],
      })
    ).toThrow("repetida");
    b = run(b, { action: "account", name: "Outro banco" });
    b = run(b, {
      action: "bank",
      accountId: b.accounts[1].id,
      rows: [{ bankId: "bank-2", date: "2026-10-10", amountCents: 4100, memo: "Recebimento" }],
    });
    expect(() =>
      run(b, { action: "match", id: b.bank[1].id, settlementIds: [b.settlements[0].id] })
    ).toThrow("incompatível");
  });
  it("imports the same bank transaction once and rejects conflicting stable IDs atomically", () => {
    let b = base();
    const cmd = {
      action: "bank",
      accountId: b.accounts[0].id,
      rows: [{ bankId: "bank-1", date: "2026-10-10", amountCents: 500, memo: "Teste" }],
    };
    b = run(b, cmd);
    b = run(b, cmd);
    expect(b.bank).toHaveLength(1);
    expect(() => run(b, { ...cmd, rows: [{ ...cmd.rows[0], amountCents: 501 }] })).toThrow(
      "conflitante"
    );
    expect(b.bank[0].amountCents).toBe(500);
  });
  it("requires balanced statements and complete reconciliation before closing and locks cash changes", () => {
    let b = settle(base());
    expect(closingIssues(b, "2026-10").join(" ")).toContain("sem conciliação");
    b = run(b, {
      action: "bank",
      accountId: b.accounts[0].id,
      rows: [{ bankId: "bank-1", date: "2026-10-10", amountCents: 4100, memo: "Teste" }],
    });
    b = run(b, { action: "match", id: b.bank[0].id, settlementIds: [b.settlements[0].id] });
    b = run(b, {
      action: "statement",
      data: {
        accountId: b.accounts[0].id,
        month: "2026-10",
        openingCents: 0,
        closingCents: 4101,
        evidence: "Extrato teste",
      },
    });
    expect(closingIssues(b, "2026-10").join(" ")).toContain("divergente");
    b = run(b, {
      action: "statement",
      data: { ...b.statements[0], id: undefined, closingCents: 4100 },
    });
    expect(closingIssues(b, "2026-10")).toEqual([]);
    b = run(b, {
      action: "period",
      month: "2026-10",
      close: true,
      evidence: "Conferido por responsável",
    });
    expect(() => run(b, { action: "unmatch", id: b.bank[0].id, reason: "Teste" })).toThrow(
      "fechado"
    );
    expect(() => settle(b)).toThrow("fechado");
    b = run(b, {
      action: "period",
      month: "2026-10",
      close: false,
      evidence: "Reabertura para correção",
    });
    expect(b.periods[0].closed).toBe(false);
  });
  it("handles internal transfers without recording fictitious income or expenses", () => {
    let b = run(emptyFinanceBook(), { action: "account", name: "Banco A" });
    b = run(b, { action: "account", name: "Banco B" });
    for (const [i, amount] of [-10000, 10000].entries())
      b = run(b, {
        action: "bank",
        accountId: b.accounts[i].id,
        rows: [
          { bankId: `bank-${i}`, date: "2026-10-10", amountCents: amount, memo: "Transferência" },
        ],
      });
    b = run(b, {
      action: "transfer",
      id: b.bank[0].id,
      peerId: b.bank[1].id,
      reason: "Transferência própria",
    });
    expect(financeSummary(b, "2026-10", "2026-10-12")).toMatchObject({
      revenue: 0,
      expense: 0,
      result: 0,
      cashNet: 0,
    });
    expect(b.bank.every((r) => r.transferPeer)).toBe(true);
  });
  it("splits installments without losing cents and clamps month-end dates", () => {
    const b = run(emptyFinanceBook(), {
      action: "installments",
      count: 3,
      data: { ...data, dueDate: "2026-01-31" },
    });
    expect(b.titles.map((t) => t.amountCents)).toEqual([3334, 3334, 3333]);
    expect(b.titles.map((t) => t.dueDate)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(b.titles.every((t) => t.competence === "2026-09")).toBe(true);
  });
  it("generates recurring titles once and only applies price revisions to future titles", () => {
    let b = run(emptyFinanceBook(), {
      action: "contract",
      data: {
        name: "Contrato teste",
        client: "Cliente",
        center: "AVP",
        monthlyCents: 50000,
        dueDay: 10,
        active: true,
      },
    });
    const id = b.contracts[0].id;
    b = run(b, { action: "recurring", contractId: id, month: "2026-09" });
    expect(() => run(b, { action: "recurring", contractId: id, month: "2026-09" })).toThrow(
      "já possui"
    );
    b = run(b, {
      action: "editContract",
      id,
      data: { ...b.contracts[0], monthlyCents: 55000 },
      reason: "Reajuste contratual",
    });
    b = run(b, { action: "recurring", contractId: id, month: "2026-10" });
    expect(b.titles.map((t) => t.amountCents)).toEqual([50000, 55000]);
    expect(b.audit.at(-2)?.details).toContain("55000");
  });
  it("does not double-charge services included in monthly contracts", () => {
    let b = run(emptyFinanceBook(), {
      action: "contract",
      data: {
        name: "Contrato",
        client: "Cliente",
        center: "AVP",
        monthlyCents: 50000,
        dueDay: 10,
        active: true,
      },
    });
    b = run(b, {
      action: "service",
      data: {
        contractId: b.contracts[0].id,
        date: "2026-10-10",
        description: "Exame",
        supplier: "Clínica teste",
        city: "Curitiba PR",
        quantity: 2,
        unitRevenueCents: 0,
        unitCostCents: 4000,
        billingMode: "included",
        evidence: "Medição teste",
      },
    });
    expect(financeSummary(b, "2026-10", "2026-10-12").unbilled).toEqual([]);
    expect(() =>
      run(b, { action: "billService", id: b.services[0].id, dueDate: "2026-10-20" })
    ).toThrow("incluído");
  });
  it("requires explicit posted costs rather than double-counting operational production cost", () => {
    let b = base();
    b = run(b, { action: "budget", data: { month: "2026-09", center: "AVP", amountCents: 5000 } });
    expect(financeSummary(b, "2026-09", "2026-10-12").budgets[0]).toMatchObject({
      actual: 0,
      remaining: 5000,
    });
  });
  it("neutralizes spreadsheet formulas in exports", () => {
    const b = run(emptyFinanceBook(), {
      action: "title",
      data: { ...data, party: "=HYPERLINK(test)" },
    });
    expect(financeCsv(b)).toContain("'=HYPERLINK(test)");
  });
  it.each(["\u0000 =1+1", "\u001f+1+1", "＝1+1", "＠SUM(1)"])(
    "exports formula-like title text as a literal even after controls: %j",
    (party) => {
      const b = run(emptyFinanceBook(), { action: "title", data: { ...data, party } });
      expect(financeCsv(b)).toContain(`"'${party}"`);
    }
  );
  it("requires a separate Omie reference for each installment", () => {
    const b = emptyFinanceBook();
    expect(() =>
      run(b, { action: "installments", count: 2, data: { ...data, externalReference: "123" } })
    ).toThrow(/Cada parcela/);
    expect(b.titles).toEqual([]);
  });
  it("keeps long descriptions valid without truncating installment identity", () => {
    const b = run(emptyFinanceBook(), {
      action: "installments",
      count: 36,
      data: { ...data, description: "A".repeat(180) },
    });
    expect(b.titles[35].description).toHaveLength(180);
    expect(b.titles[35].description).toMatch(/\(36\/36\)$/);
    expect(() =>
      run(emptyFinanceBook(), {
        action: "installments",
        count: 36,
        data: { ...data, sourceKey: "x".repeat(180) },
      })
    ).toThrow(/identificador/);
  });
  it("prevents moving generated receivables away from their recurring origin", () => {
    let b = run(emptyFinanceBook(), {
      action: "contract",
      data: {
        name: "Contrato",
        client: "Cliente",
        center: "SST",
        monthlyCents: 10000,
        dueDay: 10,
        active: true,
      },
    });
    b = run(b, { action: "recurring", contractId: b.contracts[0].id, month: "2026-10" });
    const t = b.titles[0];
    const edit = {
      description: t.description,
      amountCents: t.amountCents,
      competence: t.competence,
      dueDate: t.dueDate,
      category: t.category,
      center: t.center,
      contractId: t.contractId,
      evidence: t.evidence,
    };
    for (const change of [{ competence: "2026-11" }, { contractId: null }]) {
      expect(() =>
        run(b, {
          action: "editTitle",
          id: t.id,
          data: { ...edit, ...change },
          reason: "Correção sintética",
        })
      ).toThrow(/origem/);
    }
    expect(
      run(b, {
        action: "editTitle",
        id: t.id,
        data: { ...edit, dueDate: "2026-10-20" },
        reason: "Vencimento conferido",
      }).titles[0].sourceKey
    ).toBe(t.sourceKey);
  });
  it("keeps service annulment in the audit and removes its unbilled cost without deleting data", () => {
    let b = run(emptyFinanceBook(), {
      action: "contract",
      data: {
        name: "Contrato",
        client: "Cliente",
        center: "SST",
        monthlyCents: 0,
        dueDay: 10,
        active: true,
      },
    });
    b = run(b, {
      action: "service",
      data: {
        contractId: b.contracts[0].id,
        date: "2026-10-10",
        description: "Exame lançado incorretamente",
        supplier: "Clínica teste",
        city: "Curitiba",
        quantity: 2,
        unitRevenueCents: 0,
        unitCostCents: 5000,
        billingMode: "separate",
        evidence: "Medição sintética",
      },
    });
    const id = b.services[0].id;
    expect(closingIssues(b, "2026-10").join(" ")).toContain("serviços realizados");
    b = run(b, { action: "voidService", id, reason: "Duplicidade de medição comprovada" });
    expect(b.services).toHaveLength(1);
    expect(b.services[0].voided).toBe(true);
    expect(b.audit.at(-1)?.reason).toBe("Duplicidade de medição comprovada");
    expect(closingIssues(b, "2026-10").join(" ")).not.toContain("serviços realizados");
    expect(financeSummary(b, "2026-10", "2026-10-12").contracts[0].operationalCost).toBe(0);
    expect(() => run(b, { action: "billService", id, dueDate: "2026-10-20" })).toThrow(/anulado/);
    expect(() => run(b, { action: "voidService", id, reason: "Segunda tentativa" })).toThrow(
      /já anulado/
    );
  });
  it("requires cancelled billing before annulling production and prevents backdated service due dates", () => {
    let b = run(emptyFinanceBook(), {
      action: "contract",
      data: {
        name: "Contrato",
        client: "Cliente",
        center: "SST",
        monthlyCents: 0,
        dueDay: 10,
        active: true,
      },
    });
    b = run(b, {
      action: "service",
      data: {
        contractId: b.contracts[0].id,
        date: "2026-10-10",
        description: "Serviço",
        supplier: "Prestador",
        city: "Curitiba",
        quantity: 1,
        unitRevenueCents: 10000,
        unitCostCents: 5000,
        billingMode: "separate",
        evidence: "Medição sintética",
      },
    });
    const id = b.services[0].id;
    expect(() => run(b, { action: "billService", id, dueDate: "2026-10-09" })).toThrow(/anteceder/);
    b = run(b, { action: "billService", id, dueDate: "2026-10-20" });
    expect(() => run(b, { action: "voidService", id, reason: "Correção da medição" })).toThrow(
      /Cancele a cobrança/
    );
    b = run(b, {
      action: "review",
      id: b.titles[0].id,
      status: "cancelled",
      reason: "Medição incorreta",
    });
    b = run(b, { action: "voidService", id, reason: "Medição incorreta" });
    expect(b.titles[0].status).toBe("cancelled");
    expect(b.services[0].voided).toBe(true);
  });
  it("annuls a wrong bank row and permits corrected reimport with the same bank ID", () => {
    let b = base();
    const rows = [
      {
        bankId: "stable-bank-id",
        date: "2026-10-10",
        amountCents: 1000,
        memo: "Importação incorreta",
      },
    ];
    b = run(b, { action: "bank", accountId: b.accounts[0].id, rows });
    const oldId = b.bank[0].id;
    b = run(b, { action: "voidBank", id: oldId, reason: "Valor digitado diferente do extrato" });
    expect(closingIssues(b, "2026-10").join(" ")).not.toContain("movimentos de extrato");
    expect(() => run(b, { action: "match", id: oldId, settlementIds: ["synthetic"] })).toThrow(
      /anulado/
    );
    b = run(b, {
      action: "bank",
      accountId: b.accounts[0].id,
      rows: [{ ...rows[0], amountCents: 2000, memo: "Extrato corrigido" }],
    });
    expect(b.bank).toHaveLength(2);
    expect(b.bank[0]).toMatchObject({ voided: true, amountCents: 1000 });
    expect(b.bank[1]).toMatchObject({ voided: false, amountCents: 2000 });
    expect(b.audit.find((a) => a.action === "voidBank")?.reason).toContain("extrato");
  });
  it("cannot annul a reconciled bank row or alter a closed month", () => {
    let b = settle(base());
    b = run(b, {
      action: "bank",
      accountId: b.accounts[0].id,
      rows: [
        { bankId: "bank-void-test", date: "2026-10-10", amountCents: 4100, memo: "Recebimento" },
      ],
    });
    b = run(b, { action: "match", id: b.bank[0].id, settlementIds: [b.settlements[0].id] });
    expect(() =>
      run(b, { action: "voidBank", id: b.bank[0].id, reason: "Correção sintética" })
    ).toThrow(/Desfaça/);
    b = run(b, { action: "unmatch", id: b.bank[0].id, reason: "Correção sintética" });
    b.periods.push({
      month: "2026-10",
      closed: true,
      evidence: "Teste de período fechado",
      updatedBy: "approver",
      updatedAt: at,
    });
    expect(() =>
      run(b, { action: "voidBank", id: b.bank[0].id, reason: "Correção sintética" })
    ).toThrow(/fechado/);
  });
  it("requires balance continuity and preserves the next closed month on a correction", () => {
    let b = run(emptyFinanceBook(), { action: "account", name: "Banco sintético" });
    const accountId = b.accounts[0].id;
    b = run(b, {
      action: "statement",
      data: {
        accountId,
        month: "2026-09",
        openingCents: 10000,
        closingCents: 10000,
        evidence: "Extrato setembro",
      },
    });
    b = run(b, {
      action: "statement",
      data: {
        accountId,
        month: "2026-10",
        openingCents: 12000,
        closingCents: 12000,
        evidence: "Extrato outubro",
      },
    });
    expect(closingIssues(b, "2026-10").join(" ")).toContain("mês anterior");
    b = run(b, {
      action: "statement",
      data: {
        accountId,
        month: "2026-10",
        openingCents: 10000,
        closingCents: 10000,
        evidence: "Abertura corrigida",
      },
    });
    b = run(b, { action: "period", month: "2026-10", close: true, evidence: "Saldos conferidos" });
    expect(() =>
      run(b, {
        action: "statement",
        data: {
          accountId,
          month: "2026-09",
          openingCents: 9000,
          closingCents: 9000,
          evidence: "Correção anterior",
        },
      })
    ).toThrow(/mês seguinte/);
  });
});

it("returns cancelled service billing to the unbilled queue while preserving its cancelled title", () => {
  let b = run(emptyFinanceBook(), {
    action: "contract",
    data: {
      name: "Contrato",
      client: "Cliente",
      center: "AVP",
      monthlyCents: 0,
      dueDay: 10,
      active: true,
    },
  });
  b = run(b, {
    action: "service",
    data: {
      contractId: b.contracts[0].id,
      date: "2026-10-10",
      description: "Exame",
      supplier: "Clínica teste",
      city: "Curitiba PR",
      quantity: 1,
      unitRevenueCents: 6000,
      unitCostCents: 4000,
      billingMode: "separate",
      evidence: "Medição teste",
    },
  });
  b = run(b, { action: "billService", id: b.services[0].id, dueDate: "2026-10-20" });
  b = run(b, {
    action: "review",
    id: b.titles[0].id,
    status: "cancelled",
    reason: "Correção da cobrança",
  });
  expect(financeSummary(b, "2026-10", "2026-10-12").unbilled).toHaveLength(1);
  b = run(b, { action: "billService", id: b.services[0].id, dueDate: "2026-10-25" });
  expect(b.titles).toHaveLength(2);
  expect(b.titles[0].status).toBe("cancelled");
});

describe("limites de lançamento e conciliação", () => {
  it("evita valores fora do limite, parcelas vazias e edição de um título aprovado", () => {
    const b = base();
    expect(() => parseBrl("1000000000,01")).toThrow(/limite/);
    expect(() => run(b, { action: "account", name: "Banco de teste" })).toThrow(/cadastrada/);
    expect(() =>
      run(b, { action: "editTitle", id: b.titles[0].id, data, reason: "Valor revisado" })
    ).toThrow(/rascunhos/);
    expect(() =>
      run(emptyFinanceBook(), {
        action: "installments",
        count: 3,
        data: { ...data, amountCents: 2 },
      })
    ).toThrow(/insuficiente/);
    expect(() => settle(b, 40)).toThrow(/retenções/);
  });
  it("atualiza o orçamento do mesmo centro sem duplicar lançamentos", () => {
    const budget = (amountCents: number) => ({
      action: "budget",
      data: { month: "2026-11", center: "SST", amountCents },
    });
    const next = run(run(emptyFinanceBook(), budget(1000)), budget(2000));
    expect(next.budgets).toMatchObject([{ center: "SST", amountCents: 2000 }]);
  });
  it("desfaz os dois lados da transferência e impede reconciliação repetida", () => {
    let b = run(base(), { action: "account", name: "Banco B" });
    for (const [i, amountCents] of [-1500, 1500].entries())
      b = run(b, {
        action: "bank",
        accountId: b.accounts[i].id,
        rows: [{ bankId: "mov-" + i, date: "2026-10-10", amountCents, memo: "Transferência" }],
      });
    const transfer = {
      action: "transfer",
      id: b.bank[0].id,
      peerId: b.bank[1].id,
      reason: "Transferência interna",
    };
    b = run(b, transfer);
    expect(() => run(b, transfer)).toThrow(/movimentos livres/);
    const next = run(b, { action: "unmatch", id: transfer.id, reason: "Revisar movimentos" });
    expect(next.bank.map((row) => row.transferPeer)).toEqual([null, null]);
  });
});

it("descarta detalhes de auditoria ilegíveis sem atribuir editor fictício a título legado", () => {
  const b = run(emptyFinanceBook(), { action: "title", data });
  b.audit.push({
    ...b.audit[0],
    id: randomUUID(),
    action: "editTitle",
    details: "{",
    actor: "operador",
  });
  expect(latestTitleEditors(b).size).toBe(0);
});

it("bloqueia a edição manual do vencimento calculado a partir da emissão fiscal", () => {
  const b = run(emptyFinanceBook(), { action: "title", data });
  const title = b.titles[0];
  title.invoiceBasis = { issuedOn: "2026-09-30", paymentDays: 10, reference: "NF-TEST-1" };
  const { description, amountCents, competence, category, center, contractId, evidence } = data;
  expect(() =>
    run(b, {
      action: "editTitle",
      id: title.id,
      data: {
        description,
        amountCents,
        competence,
        category,
        center,
        contractId,
        evidence,
        dueDate: "2026-10-11",
      },
      reason: "Alteração manual",
    })
  ).toThrow("referência fiscal");
  expect(title.dueDate).toBe("2026-10-10");
});

it("reconfere o saldo do próximo mês fechado antes de encerrar o mês anterior", () => {
  let b = run(emptyFinanceBook(), { action: "account", name: "Banco de teste" });
  const accountId = b.accounts[0].id;
  for (const month of ["2026-09", "2026-10"])
    b = run(b, {
      action: "statement",
      data: {
        accountId,
        month,
        openingCents: 10000,
        closingCents: 10000,
        evidence: "Extrato conferido",
      },
    });
  b = run(b, {
    action: "period",
    month: "2026-10",
    close: true,
    evidence: "Conferência concluída",
  });
  expect(closingIssues(b, "2026-09")).toEqual([]);
  b.statements[0].openingCents = b.statements[0].closingCents = 9000;
  expect(closingIssues(b, "2026-09")).toEqual([expect.stringContaining("mês seguinte já fechado")]);
  expect(() =>
    run(b, { action: "period", month: "2026-09", close: true, evidence: "Encerrar mês anterior" })
  ).toThrow("mês seguinte já fechado");
});
