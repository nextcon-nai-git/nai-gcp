// @vitest-environment node
import { it, expect, vi } from "vitest";
import { dateOnly } from "../lib/executive-dashboard";
import { parseMonthlyBillingPaste, resolveBillingCompany } from "../lib/monthly-billing";
import {
  SANTANDER_STATEMENT_SUMMARY as summary,
  SANTANDER_CONCILIATED_TRANSACTIONS as transactions,
} from "../lib/santander-statement-data";
import { FinancialActionPatchSchema, isFinancialEvidenceUrl } from "../lib/financial/actions";
import {
  buildClinicPaymentPreview,
  nextClinicPaymentDate,
} from "../lib/financial/aso-payment-batches";
import { parseBalancePages } from "../lib/financial/balance";
import { LedgerSchema } from "../lib/financial/ledger";
import { emptyFinanceBook } from "../lib/financial/operations";
import { applyErpCommand } from "../lib/financial/erp";
import { erpReports } from "../lib/financial/erp-reports";
import { summarizeOmieDre, OmieDreQuerySchema } from "../lib/financial/omie-dre";
import { matchesOmieExport } from "../lib/financial/omie-export";

const cnpj = "11222333000181";
const hash = "a".repeat(64);
it("interpreta instante no horário de Brasília e recusa mês inválido", () => {
  expect(dateOnly("2026-02-01T01:00:00Z")).toBe("2026-01-31");
  expect(dateOnly("2026-13-01T00:00:00Z")).toBeNull();
});
it("mantém extrato de exemplo sem transações ou identificação de conta", () => {
  expect(summary).toMatchObject({ agency: "", accountNumber: "", netResult: 0 });
  expect(transactions).toEqual([]);
});
it("não importa faturamento sem linhas ou com unidade inativa", () => {
  expect(() => parseMonthlyBillingPaste("CNPJ\tEMPRESA\tVALOR")).toThrow("1 a 100");
  expect(() =>
    resolveBillingCompany({ cnpj }, [{ cnpj, id: "a", active: false }], "group")
  ).toThrow("inativa");
});
it("recusa evidência inválida, alteração vazia e itens repetidos", () => {
  expect(isFinancialEvidenceUrl("https://[")).toBe(false);
  const input = { batchId: hash, actionId: hash, expectedVersion: 1 };
  const item = { id: "i", checked: true };
  expect(() => FinancialActionPatchSchema.parse(input)).toThrow("Informe uma alteração");
  expect(() => FinancialActionPatchSchema.parse({ ...input, checklist: [item, item] })).toThrow(
    "duplicado"
  );
});
it("agrupa pelo CNPJ, avisa divergência de nome e bloqueia clínica ausente", () => {
  const aso = (id, nomeClinica) => ({
    id,
    numero: id,
    nomeClinica,
    colaborador: "Teste " + id,
    cnpjClinica: cnpj,
    cidade: "Curitiba",
    uf: "PR",
    status: "EXAME FEITO",
    pixRealizado: "NÃO",
    valorAso: "30,00",
    tipoExame: "PERIÓDICO",
    dataAgendadaIso: "2026-02-10",
  });
  const result = buildClinicPaymentPreview(
    [aso("1", "Unidade A"), aso("2", "Unidade B"), aso("3", " ")],
    emptyFinanceBook(),
    { today: "2026-02-14" }
  );
  expect(result.blocked).toMatchObject([{ code: "MISSING_CLINIC" }]);
  expect(result.batches).toHaveLength(1);
  expect(result.batches[0].warnings[0]).toContain("nomes");
  expect(result.totals.amountCents).toBe(6000);
  expect(() => nextClinicPaymentDate("2026-02-30")).toThrow("inválida");
});
it("recusa balanço sem identificação ou sem colunas de saldos", () => {
  const page = [{ text: "BALANÇO PATRIMONIAL", x: 0, y: 0 }];
  expect(() => parseBalancePages([page])).toThrow("CNPJ");
  page.push(
    { text: "ENTIDADE:", x: 0, y: 1 },
    { text: "LTDA", x: 100, y: 1 },
    { text: "Exemplo", x: 70, y: 1 },
    { text: "11.222.333/0001-81 01/01/2026 a 31/01/2026", x: 1, y: 10 }
  );
  expect(() => parseBalancePages([page])).toThrow("Layout não reconhecido");
});
it("recusa período invertido no livro diário", () => {
  const row = {
    id: "a",
    date: "2026-02-01",
    account: "1.1",
    accountName: "Caixa",
    costCenter: "",
    history: "",
    entry: "1",
    amountCents: 100,
    side: "D",
    page: 1,
    endPage: 1,
  };
  const ledger = {
    schemaVersion: 1,
    company: "Exemplo",
    cnpj: "11.222.333/0001-81",
    periodStart: row.date,
    periodEnd: "2026-01-01",
    bookNumber: "1",
    sourceName: "demo.pdf",
    sourceSha256: hash,
    pageCount: 1,
    rows: [row],
  };
  expect(() => LedgerSchema.parse(ledger)).toThrow("Período invertido");
});

it("preserva dados de origem e exige cadastros compatíveis nas operações de ERP", () => {
  const book = emptyFinanceBook();
  const data = {
    kind: "sale",
    number: "1",
    partyId: "a",
    categoryId: "b",
    centerId: "c",
    competence: "2026-01",
  };
  book.erp.parties.push({ id: "a", role: "supplier", active: true });
  book.erp.categories.push({ id: "b", kind: "revenue", code: "1.1", active: true });
  book.erp.centers.push({ id: "c", code: "SST", active: true });
  const ctx = {
    fail: (message) => {
      throw new Error(message);
    },
    unlocked: vi.fn(),
    addTitle: vi.fn(),
  };
  const apply = (action, payload, id = null) =>
    applyErpCommand(book, { action, data: payload, id }, "author", ctx);
  expect(() => apply("erpCategory", { code: "1.1" })).toThrow("Código de conta");
  expect(() => apply("erpCenter", { code: "sst" })).toThrow("Código de centro");
  expect(() => apply("erpOrder", data)).toThrow("Perfil");
  book.erp.orders.push({ ...data, status: "approved", id: "d" });
  expect(() => apply("erpCategory", { code: "1.1", kind: "expense" }, "b")).toThrow(
    "Natureza já utilizada"
  );
  book.erp.centers[0].active = false;
  expect(() => apply("erpConvertOrder", {}, "d")).toThrow("Reative");
  book.titles.push({ id: "e", kind: "receivable", status: "draft" });
  expect(() => apply("erpFollowUp", { titleId: "e" })).toThrow("aprovado");
  expect(ctx.addTitle).not.toHaveBeenCalled();
});
it("ordena títulos, categorias e baixas por data sem confundir recebimento e competência", () => {
  const book = emptyFinanceBook();
  for (const [category, date] of [
    ["B", "2026-01-10"],
    ["A", "2026-01-05"],
  ]) {
    book.titles.push({
      id: category,
      category,
      kind: "receivable",
      status: "approved",
      dueDate: date,
      competence: "2026-01",
      amountCents: 500,
    });
    book.settlements.push({
      titleId: category,
      date,
      principalCents: 100,
      interestCents: 0,
      fineCents: 0,
      discountCents: 0,
      withholdingCents: 0,
    });
  }
  expect(() => erpReports(book, "2026-13", "2026-01-20")).toThrow("Período inválido");
  const report = erpReports(book, "2026-01", "2026-01-20");
  expect(report.receivables.map((t) => [t.id, t.residual])).toEqual([
    ["A", 400],
    ["B", 400],
  ]);
  expect(report.result.map((r) => r.category)).toEqual(["A", "B"]);
  expect(report.cash.map((c) => [c.date, c.in])).toEqual([
    ["2026-01-05", 100],
    ["2026-01-10", 100],
  ]);
  expect(report.revenue).toBe(1000);
});
it("ordena custos de exames por cidade e rejeita valores inseguros", () => {
  expect(() => OmieDreQuerySchema.parse({ start: "1999-12-31", end: "2000-01-01" })).toThrow(
    "intervalo"
  );
  const query = { start: "2026-01-01", end: "2026-01-31" };
  const item = {
    date: query.end,
    category: "Exames",
    type: "Despesas",
    group: "SST",
    account: "Consultas",
    state: "PR",
    partyName: "Teste",
    amountCents: -3000,
  };
  const rows = ["Londrina", "Curitiba"].map((city) => ({ ...item, city, partyId: city }));
  expect(summarizeOmieDre(rows, query).supplierCities.map((c) => c.city)).toEqual([
    "Curitiba",
    "Londrina",
  ]);
  expect(() => summarizeOmieDre([{ ...item, amountCents: 1.5 }], query)).toThrow("limite seguro");
});
it("não concilia exportações de fornecedor com divergência de endereço", () => {
  const payload = {
    razao_social: "Teste",
    cnpj_cpf: cnpj,
    email: "test@example.org",
    endereco: "Rua A",
    cep: "80000000",
    cidade: "Curitiba",
  };
  const record = { kind: "supplier", key: "test", payload };
  const returned = { ...payload, codigo_cliente_integracao: "test", codigo_cliente_omie: 1 };
  expect(matchesOmieExport(record, returned)).toBe(1);
  for (const field of ["endereco", "cep", "cidade"])
    expect(matchesOmieExport(record, { ...returned, [field]: "999" })).toBeNull();
});
it("exige o mesmo valor em centavos para conciliar um título no Omie", () => {
  const payload = {
    codigo_cliente_fornecedor: 1,
    data_vencimento: "01/01/2026",
    codigo_categoria: "1",
    id_conta_corrente: 2,
    valor_documento: 35,
  };
  const record = { kind: "payable", key: "k", payload };
  const returned = { ...payload, codigo_lancamento_integracao: "k", codigo_lancamento_omie: 3 };
  expect(matchesOmieExport(record, returned)).toBe(3);
  for (const value of [35.01, NaN])
    expect(matchesOmieExport(record, { ...returned, valor_documento: value })).toBeNull();
});
