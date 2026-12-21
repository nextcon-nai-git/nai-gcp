import React from "react";
import { it, vi, expect, beforeEach } from "vitest";
import {
  draw,
  setupTestDom,
  all,
  click,
  tab,
  input,
  reply,
  upload,
  text,
  interceptDownloads,
} from "./ui-fixtures";
import Actions from "../app/financial/actions/page";
import Ledger from "../app/financial/livro-diario/page";
const m = vi.hoisted(() => ({
  user: { uid: "staff", getIdToken: async () => "test" },
  fetch: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => ({ user: m.user }) }));
vi.mock("recharts", () => {
  const wrap = ({ children }) => children;
  return {
    ResponsiveContainer: wrap,
    BarChart: wrap,
    Bar: () => null,
    XAxis: () => null,
    YAxis: ({ tickFormatter }) => <span>{tickFormatter(100000)}</span>,
    CartesianGrid: () => null,
    Tooltip: ({ formatter, labelFormatter }) => (
      <span>
        {labelFormatter("2026-01")}
        {formatter(4000)}
      </span>
    ),
    Legend: () => null,
  };
});
setupTestDom();
beforeEach(() => {
  vi.stubGlobal("fetch", m.fetch.mockReset());
  interceptDownloads();
});
const failure = (error) => ({ ...reply({ error }, false), status: 422 });
const id = "c".repeat(64);
const action = {
  key: "a",
  title: "Verificar valores",
  action: "Revisar",
  rationale: "Divergência",
  priority: "high",
  status: "proposed",
  suggestedOwner: "Financeiro",
  period: { start: "2026-01-01", end: "2026-01-31", label: "Jan" },
  checklist: [{ id: "c1", text: "Checar fonte" }],
  evidence: [{ label: "Fonte", detail: "Relatório", page: 2, document: { kind: "report", id } }],
  baseAmountCents: null,
  estimatedSavingsCents: null,
  caveat: "Preliminar",
};
const batch = {
  schemaVersion: 1,
  title: "Ações",
  idempotencyKey: "batch",
  actions: [action, { ...action, key: "b", title: "Outros" }],
};
const saved = {
  ...batch,
  id,
  version: 1,
  importHash: id,
  importedAt: "2026-02-12T12:00:00Z",
  importedBy: "staff",
  updatedAt: "2026-02-12T12:00:00Z",
  updatedBy: "staff",
  actions: batch.actions.map((a, i) => ({
    ...a,
    id: String(i).repeat(64),
    batchId: id,
    updatedAt: "2026-02-12T12:00:00Z",
    updatedBy: "staff",
    version: 1,
  })),
};
it("rejects oversized, malformed and schema-invalid imports, then preserves the preview after a write error", async () => {
  m.fetch
    .mockResolvedValueOnce(failure("Tente de novo"))
    .mockResolvedValueOnce(reply({ batches: [] }))
    .mockResolvedValueOnce(failure("Gravação recusada"));
  await draw(<Actions />);
  await click("Tentar novamente");
  await click("Importar ações");
  const choose = (data, size = 1200) =>
    upload("[type=file]", { name: "actions.json", size, text: async () => data });
  await choose("", 3000000);
  expect(text()).toContain("2 MB");
  await choose("{");
  expect(text()).toContain("JSON válido");
  await choose("{}");
  expect(text()).toContain("Arquivo de ações inválido");
  await choose(JSON.stringify(batch));
  await click("Importar ações", document.querySelector("[role=dialog]"));
  expect(text()).toContain("Gravação recusada");
  await click("Close");
  expect(all("[role=dialog]")).toHaveLength(0);
});
it("deduplicates pages and opens only the selected source, leaving unsuccessful edits visible", async () => {
  m.fetch
    .mockResolvedValueOnce(reply({ batches: [saved], nextCursor: "c" }))
    .mockResolvedValueOnce(reply({ batches: [saved] }))
    .mockResolvedValueOnce(failure("Sem arquivo"))
    .mockResolvedValueOnce(reply({}))
    .mockResolvedValueOnce(failure("Atualização recusada"));
  await draw(<Actions />);
  await click("Carregar mais ações");
  expect(all("article")).toHaveLength(2);
  await click("Concluída");
  expect(all("article")).toHaveLength(0);
  await input('[aria-label="Filtrar por status"]', "proposed");
  await input('[aria-label="Filtrar por prioridade"]', "high");
  await input('[aria-label="Buscar ações"]', "verificar");
  expect(all("article")).toHaveLength(1);
  await click("Abrir e acompanhar");
  await click("Abrir documento");
  expect(text()).toContain("Sem arquivo");
  await click("Abrir documento");
  expect(document.querySelector("iframe").src).toContain("#page=2");
  expect(m.fetch.mock.calls[3][0]).toContain("/reports/" + id + "?source=1");
  await click("Close", all("[role=dialog]").at(-1));
  await click("Salvar acompanhamento");
  expect(text()).toContain("Atualização recusada");
  await click("Close");
  expect(all("[role=dialog]")).toHaveLength(0);
});
const book = {
  id: "b",
  schemaVersion: 1,
  company: "Teste",
  cnpj: "11222333000181",
  periodStart: "2026-01-01",
  periodEnd: "2026-12-31",
  bookNumber: "1",
  sourceName: "teste.pdf",
  sourceSha256: id,
  pageCount: 1,
  importedAt: "2026-10-18T05:00:00Z",
  importedBy: "staff",
  rows: ["D", "C"].map((side, i) => ({
    id: String(i),
    date: "2026-01-05",
    account: i ? "2.1.03.1" : "1.1.01.1",
    accountName: i ? "Capital" : "Banco sintético",
    costCenter: "",
    history: "Movimento",
    entry: "7",
    amountCents: 10000,
    side,
    page: 1,
    endPage: 1,
  })),
};
it("allows the first ledger dialog to be closed without importing anything", async () => {
  m.fetch.mockResolvedValue(reply({ books: [] }));
  await draw(<Ledger />);
  await click("Importar primeiro livro");
  await click("Close");
  expect(m.fetch).toHaveBeenCalledTimes(1);
});
it("drills from the ledger overview to the matching account, entry and original page", async () => {
  m.fetch
    .mockResolvedValueOnce(reply({ books: [book] }))
    .mockResolvedValueOnce(reply(book))
    .mockResolvedValueOnce(reply({}));
  await draw(<Ledger />);
  expect(text()).toContain("1 mil");
  await click(document.querySelector('[aria-label="Explorar mês"] button'));
  await click("Banco sintético");
  expect(document.querySelector("[role=tab][aria-selected=true]").textContent).toContain("Razão");
  await tab("Visão geral");
  await click("Explorar todas as contas");
  await tab("Visão geral");
  await click("Partidas equilibradas");
  await tab("Visão geral");
  await click("Maior movimento");
  await tab("Visão geral");
  await click("Maior lançamento");
  expect(text()).toContain("Lançamento #7");
  await click("Ver página 1");
  expect(document.querySelector("iframe")).toBeTruthy();
  await click("Close", all("[role=dialog]").at(-1));
  await click("Close");
  expect(all("[role=dialog]")).toHaveLength(0);
});
it("opens the excluded entry from the cash movement review list", async () => {
  const unbalanced = { ...book, rows: [book.rows[0]] };
  m.fetch
    .mockResolvedValueOnce(reply({ books: [unbalanced] }))
    .mockResolvedValueOnce(reply(unbalanced));
  await draw(<Ledger />);
  await click("Lanç. 7");
  expect(text()).toContain("Lançamento #7");
});
