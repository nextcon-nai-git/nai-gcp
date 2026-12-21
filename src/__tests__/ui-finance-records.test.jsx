import React, { act } from "react";
import { beforeEach, it, vi, expect } from "vitest";
import {
  draw,
  all,
  setupTestDom,
  submit,
  input,
  click,
  interceptDownloads,
  reply,
  text,
  upload,
} from "./ui-fixtures";
import Balances from "../app/financial/balanco/page";
import Treasury from "../app/financial/page";
import Clinic from "../app/financial/clinic-payments/page";
import Reports from "../app/financial/relatorios/page";
import Fiscal from "../app/financial/notas-fiscais/page";
import Connectors from "../app/financial/omie/conectores/page";
import Omie from "../app/financial/omie/page";
import { OmieDreWorkspace } from "../components/financial/omie-dre-workspace";
import { summarizeOmieDre, suggestOmieDreActions } from "../lib/financial/omie-dre";

const m = vi.hoisted(() => ({
  user: { uid: "a", getIdToken: async () => "stub" },
  fetch: vi.fn(),
  session: {},
}));
vi.mock("../firebase", () => ({ useUser: () => m.session }));
setupTestDom();
beforeEach(() => {
  m.session = { user: m.user, role: "ADMIN" };
  vi.stubGlobal("fetch", m.fetch.mockReset());
});
it("validates the file limit, retries an import and switches statement years", async () => {
  const books = ["2024", "2025"].map((year) => ({
    company: "Empresa " + year,
    id: year,
    periodStart: year + "-01-01",
    periodEnd: year + "-12-31",
    rows: ["Ativo", "Passivo", "Patrimônio Líquido"].map((label) => ({
      label,
      openingCents: 10000,
      closingCents: 20000,
      page: 1,
    })),
  }));
  m.fetch.mockImplementation(async (url) =>
    url.endsWith("balances")
      ? reply({ balances: books })
      : reply(books.find((b) => url.endsWith(b.id)))
  );
  await draw(<Balances />);
  expect(text()).toContain("Empresa 2025");
  await input("select", "2024");
  expect(text()).toContain("Empresa 2024");
  await input('[placeholder^="Buscar"]', "Passivo");
  expect(all("tbody tr")).toHaveLength(1);
  m.fetch.mockResolvedValueOnce(reply({ error: "Arquivo ausente" }, false));
  await click("Ver PDF original");
  expect(text()).toContain("Arquivo ausente");
  await click("Atualizar");
  await click("Importar balanço");
  const pdf = new File(["test"], "book.pdf", { type: "application/pdf" });
  await upload("[type=file]", { size: 10 * 1024 * 1024 + 1 });
  expect(text()).toContain("10 MB");
  m.fetch
    .mockResolvedValueOnce(reply({ error: "Inconsistente" }, false))
    .mockResolvedValueOnce(reply({ balance: books[1] }));
  await upload("[type=file]", pdf);
  expect(text()).toContain("Inconsistente");
  await upload("[type=file]", pdf);
  expect(text()).toContain("Empresa 2025");
  expect(text()).toContain("PDF original salvos");
});
it("applies filters to the whole treasury dataset and exports only the selected portfolio", async () => {
  const files = interceptDownloads();
  const rows = Array.from({ length: 26 }, (_, i) => ({
    id: String(i),
    document: "NF-" + i,
    partyCode: "77",
    partyName: "Cliente " + i,
    dueDate: "01/10/2025",
    status: "EMABERTO",
    amount: 10,
    category: "serviço",
  }));
  m.fetch.mockResolvedValue(
    reply({ page: 1, pages: 1, total: 26, rows, queriedAt: "2026-12-20T00:00:00Z" })
  );
  await draw(<Treasury />);
  await click("Consultar Omie");
  await click("Próxima");
  expect(all("tbody tr")).toHaveLength(1);
  await click("Anterior");
  expect(all("tbody tr")).toHaveLength(25);
  const [kind, period] = all("select");
  await input(kind, "payable");
  await input(period, "overdue");
  await input("input[placeholder]", "NF-24");
  expect(all("tbody tr")).toHaveLength(1);
  vi.useFakeTimers();
  try {
    await click("Exportar seleção");
    expect(files[0]).toMatch(/^nextcon-payable-.+\.csv$/);
    await vi.advanceTimersByTimeAsync(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
  m.fetch.mockImplementation(
    async (_url, { signal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted")))
      )
  );
  await click("Consultar Omie");
  await click("Interromper");
  expect(text()).toContain("interrompida");
});
it("keeps financial routes offline without a session", async () => {
  m.session = { user: null };
  for (const Page of [Clinic, Reports, Fiscal]) {
    await draw(<Page />);
    expect(document.body.textContent.length).toBeGreaterThan(0);
  }
  expect(m.fetch).not.toHaveBeenCalled();
});
it("refreshes the clinic preview on due date changes and requests a draft with its original hash", async () => {
  const preview = {
    hash: "a".repeat(64),
    dueDate: "2026-11-10",
    sourceStatus: "CONNECTED",
    closedCompetences: [],
    totals: { clinics: 1, asos: 1, amountCents: 2000 },
    batches: [
      {
        key: "one",
        clinicName: "Clínica",
        competence: "2026-11",
        amountCents: 2000,
        items: [{ asoId: "1", collaborator: "Colaborador", amountCents: 2000 }],
        warnings: ["Atenção ao cadastro"],
      },
    ],
    blocked: [],
  };
  m.fetch.mockResolvedValue(reply(preview));
  await draw(<Clinic />);
  await input("[type=date]", "2026-11-12");
  m.fetch.mockResolvedValue(reply({ ...preview, dueDate: "2026-11-12" }));
  await click("Atualizar prévia");
  expect(text()).toContain("Atenção ao cadastro");
  m.fetch.mockResolvedValueOnce(reply({ created: ["draft"], totals: { asos: 1 } }));
  await click("Gerar rascunhos");
  expect(JSON.parse(m.fetch.mock.calls[2][1].body)).toEqual({
    hash: preview.hash,
    dueDate: "2026-11-12",
  });
  expect(text()).toContain("1 rascunho(s) criado(s)");
  await click("Copiar modelo em branco");
  const manual = document.querySelector('[aria-label="Texto para cópia manual"]');
  await act(async () => manual.focus());
  expect(manual.selectionEnd).toBe(manual.value.length);
});
it("paginates Omie catalogs and reconciles an unresolved export", async () => {
  const overview = {
    titles: [
      {
        id: "t1",
        kind: "payable",
        party: "Clínica",
        amountCents: 1000,
        description: "Exame",
        competence: "2026-11",
      },
    ],
    suppliers: [{ id: "s", name: "Teste" }],
    exports: [{ key: "key", sourceId: "pending", kind: "supplier" }],
  };
  m.fetch.mockImplementation(async (_url, { body }) => {
    if (!body) return reply(overview);
    const { action, data } = JSON.parse(body);
    return action === "catalog"
      ? reply({ ...data, pages: 2, total: 0, rows: [] })
      : reply({ message: "Operação revisada" });
  });
  await draw(<Connectors />);
  await click("Atualizar painel");
  await input("select", "accounts");
  await click("Consultar cadastro");
  await click("Próxima");
  expect(text()).toContain("Página 2 de 2");
  await click("Anterior");
  await input("[name=address]", "Rua A");
  await input("[name=characteristics]", "Cor=Azul");
  await click(document.querySelector("[name=requirementsReviewed]"));
  await input("form select:not([name])", "payable");
  await input("[name=sourceId]", "t1");
  await input("[name=issueDate]", "2026-11-08");
  await click("Consultar resultado");
  expect(text()).toContain("Operação revisada");
  expect(JSON.parse(m.fetch.mock.calls.at(-1)[1].body)).toMatchObject({
    action: "reconcile",
    data: { sourceId: "pending" },
  });
});
it("validates DRE dates, paginates the source and exports the report period", async () => {
  const files = interceptDownloads();
  const query = { start: "2026-01-01", end: "2026-01-31", dateBasis: "registration" };
  const rows = Array.from({ length: 26 }, (_, i) => ({
    id: "r" + i,
    date: "2026-01-05",
    type: "Receita",
    group: "Receitas de serviços",
    account: "Comercial",
    category: "Serviço",
    partyId: "p",
    partyName: "Fictício",
    partyCnpj: null,
    city: "Curitiba",
    state: "PR",
    amountCents: 15000,
    identityStatus: "name_only",
  }));
  const report = {
    schemaVersion: 1,
    company: "Teste",
    cnpj: "11222333000181",
    query,
    queriedAt: "2026-02-11T12:00:00Z",
    sourceSha256: "b".repeat(64),
    rows,
    summary: summarizeOmieDre(rows, query),
    warnings: [],
  };
  m.fetch.mockResolvedValue(reply({ ...report, suggestedActions: suggestOmieDreActions(report) }));
  await draw(<OmieDreWorkspace />);
  await input("[name=start]", "");
  await submit();
  expect(text()).toContain("12 meses");
  await input("[name=start]", query.start);
  await input("[name=end]", query.end);
  await submit();
  await click("Próxima");
  expect(text()).toContain("Página 2 de 2");
  await click("Anterior");
  vi.useFakeTimers();
  try {
    await click("Exportar lançamentos CSV");
    expect(files[0]).toContain("2026-01-01_2026-01-31");
    await vi.advanceTimersByTimeAsync(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
it("clears failed connection credentials and shows title query errors after pagination", async () => {
  const connected = { connected: true, company: "Empresa", verifiedAt: "2026-10-18T12:00:00Z" };
  const titles = { page: 1, pages: 2, total: 2, queriedAt: connected.verifiedAt, rows: [] };
  m.fetch
    .mockResolvedValueOnce(reply({ connected: false }))
    .mockResolvedValueOnce(reply({ error: "Não autorizado" }, false))
    .mockResolvedValueOnce(reply(connected))
    .mockResolvedValueOnce(reply(titles))
    .mockResolvedValueOnce(reply({ ...titles, page: 2 }))
    .mockResolvedValueOnce(reply(titles))
    .mockResolvedValueOnce(reply({ error: "Consulta indisponível" }, false));
  await draw(<Omie />);
  await click(document.querySelector("[type=checkbox]"));
  await submit();
  expect(text()).toContain("Não autorizado");
  await submit();
  await click("Próxima");
  await click("Anterior");
  await input(all("select")[1], "ATRASADO");
  expect(text()).toContain("Consulta indisponível");
});
