// @vitest-environment node
import { it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { forbidden } from "../lib/auth/errors";
const { actor, auth } = vi.hoisted(() => {
  const actor = { uid: "demo", role: "ADMIN" };
  return { actor, auth: vi.fn(async () => actor) };
});
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: auth }));
const req = (query = "", init) => new NextRequest("https://nai.test/?" + query, init);
const post = (data) =>
  req("", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
const multipart = (fields) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return req("", { method: "POST", body: form });
};
const source = new File(["%PDF"], "demo.pdf", { type: "application/pdf" });

import * as reports from "../app/api/financial/reports/route";
import * as ledger from "../app/api/financial/ledger/route";
import * as balances from "../app/api/financial/balances/route";
import { GET as report } from "../app/api/financial/reports/[id]/route";
import { GET as book } from "../app/api/financial/ledger/[id]/route";
import { GET as balance } from "../app/api/financial/balances/[id]/route";
import * as payments from "../app/api/financial/clinic-payments/route";
import * as omie from "../app/api/financial/omie/route";
import { POST as cassi } from "../app/api/financial/cassi-xml/route";
import { POST as production } from "../app/api/production/source/route";
import { z } from "zod/v3";

const { pdf, read, save, preview, draft, list } = vi.hoisted(() => ({
  pdf: vi.fn(async () => Buffer.from("%PDF")),
  read: vi.fn(async (_, id) => ({ id })),
  save: vi.fn(async () => ({ saved: true })),
  preview: vi.fn(async (_, data) => data),
  draft: vi.fn(async (_, data) => ({ draft: data })),
  list: vi.fn(async (_, query) => query),
}));
vi.mock("../lib/auth/financial-access", () => ({ requireFinancialAccess: vi.fn() }));
vi.mock("../services/financial-reports", () => ({
  readReport: read,
  readReportPdf: pdf,
  saveReport: save,
  listReports: async () => [{ id: "r1" }],
}));
vi.mock("../services/financial-ledger", () => ({
  readLedger: read,
  readLedgerPdf: pdf,
  saveLedger: save,
}));
vi.mock("../services/financial-balance", () => ({
  readBalance: read,
  readBalancePdf: pdf,
  saveBalance: save,
}));
vi.mock("../services/clinic-payment-batches", () => ({
  previewClinicPaymentBatches: preview,
  createClinicPaymentDrafts: draft,
}));
vi.mock("../services/omie-financial", () => ({
  listOmie: list,
  omieStatus: async () => ({ connected: true }),
  disconnectOmie: async () => ({ connected: false }),
}));
vi.mock("../services/cassi-xml", () => ({ generateCassiXml: async () => Buffer.from("<tiss/>") }));
vi.mock("../services/production-central", () => ({
  readProductionSource: pdf,
  getProductionBook: async () => ({
    version: 1,
    records: [
      {
        id: "demo",
        cycles: [{ id: "cycle" }],
        documents: [
          {
            name: "demo.pdf",
            kind: "doc",
            source: { sha256: "a".repeat(64), storagePath: "privado" },
          },
        ],
      },
    ],
  }),
}));

it.each([
  [report, "relatorio-financeiro"],
  [book, "livro-diario"],
  [balance, "balanco-patrimonial"],
])("separa metadados e PDF privado de %s %s", async (get, name) => {
  const context = { params: Promise.resolve({ id: "doc" }) };
  expect(await (await get(req(), context)).json()).toEqual({ id: "doc" });
  const response = await get(req("source=1"), context);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-disposition")).toContain(name + ".pdf");
  expect(await response.text()).toBe("%PDF");
  auth.mockRejectedValueOnce(forbidden());
  expect((await get(req(), context)).status).toBe(403);
});
it("lista relatórios sem vazar erros internos", async () => {
  expect(await (await reports.GET(req())).json()).toEqual({ reports: [{ id: "r1" }] });
  auth.mockRejectedValueOnce(new Error("privado"));
  const failure = await reports.GET(req());
  expect(failure.status).toBe(503);
  expect(await failure.text()).not.toContain("privado");
});
it.each([[ledger], [balances], [reports]])(
  "exige anexos ao salvar registros financeiros",
  async (route) => {
    expect((await route.POST(multipart({}))).status).toBe(400);
    const data = new File(['{"rows":[1]}'], "ledger.json");
    expect(
      await (await route.POST(multipart({ source, data, title: "Relatório" }))).json()
    ).toEqual({ saved: true });
    expect(save).toHaveBeenLastCalledWith(
      actor,
      route === ledger
        ? { rows: [1] }
        : route === reports
          ? expect.objectContaining({ title: "Relatório" })
          : "demo.pdf",
      ...(route === reports ? ["demo.pdf"] : []),
      Buffer.from("%PDF")
    );
  }
);
it("recusa livro com JSON truncado", async () => {
  const data = new File(["{"], "ledger.json");
  expect((await ledger.POST(multipart({ source, data }))).status).toBe(400);
});
it("mantém a prévia de pagamentos separada dos rascunhos", async () => {
  const dueDate = "2026-12-31";
  expect(await (await payments.GET(req("dueDate=" + dueDate))).json()).toEqual({ dueDate });
  expect(draft).not.toHaveBeenCalled();
  expect(await (await payments.POST(post({ dueDate }))).json()).toEqual({ draft: { dueDate } });
  for (const [service, route, request] of [
    [preview, payments.GET, req()],
    [draft, payments.POST, post({})],
  ]) {
    service.mockRejectedValueOnce(new z.ZodError([]));
    expect((await route(request)).status).toBe(400);
  }
});
it("separa status, consulta de títulos e desconexão do Omie", async () => {
  expect(await (await omie.GET(req())).json()).toEqual({ connected: true });
  expect(await (await omie.GET(req("view=titles&page=2"))).json()).toEqual({
    view: "titles",
    page: "2",
  });
  expect(await (await omie.DELETE(req())).json()).toEqual({ connected: false });
});
it("respeita formatos do original de produção e XML CASSI", async () => {
  const xml = await cassi(post({ guide: "consulta" }));
  expect(xml.headers.get("content-type")).toContain("iso-8859-1");
  expect(await xml.text()).toBe("<tiss/>");
  const result = await production(post({ id: "doc" }));
  expect(await result.text()).toBe("%PDF");
  expect(result.headers.get("content-disposition")).toContain("attachment");
});
it.each([omie.GET, omie.DELETE, cassi, production, payments.GET, payments.POST])(
  "respeita bloqueio financeiro no handler %s",
  async (route) => {
    auth.mockRejectedValueOnce(forbidden());
    expect((await route(req())).status).toBe(403);
  }
);
vi.mock("../services/financial-actions", () => ({ importFinancialActions: vi.fn() }));
vi.mock("../services/financial-operations", () => ({
  saveFinanceCommand: vi.fn(),
  getFinanceBook: async () => {
    const { emptyFinanceBook } = await import("../lib/financial/operations");
    return emptyFinanceBook();
  },
}));
vi.mock("../services/monthly-billing", () => ({
  listMonthlyBilling: async (_, group) => ({ group }),
}));
vi.mock("../services/omie-connectors", () => ({
  connectorCatalog: async () => {
    throw new z.ZodError([]);
  },
  previewConnectorExport: vi.fn(),
  executeConnectorExport: vi.fn(),
  reconcileConnectorExport: vi.fn(),
}));
it("não encaminha ações excessivas ou sem JSON ao financeiro", async () => {
  const operations = await import("../app/api/financial/operations/route");
  const actions = await import("../app/api/financial/actions/route");
  const connectors = await import("../app/api/financial/omie/connectors/route");
  expect((await operations.POST(req())).status).toBe(400);
  expect((await actions.POST(req())).status).toBe(400);
  const large = post({});
  large.headers.set("content-length", "999999999");
  expect((await actions.POST(large)).status).toBe(400);
  expect((await connectors.POST(post({ action: "catalog", data: {} }))).status).toBe(400);
});
it("filtra faturamento por grupo e trata JSON truncado", async () => {
  const monthly = await import("../app/api/financial/monthly-billing/route");
  const admin = { uid: "demo", role: "SUPER_ADMIN" };
  for (let i = 0; i < 3; i++) auth.mockResolvedValueOnce(admin);
  expect(await (await monthly.GET(req("group=A"))).json()).toEqual({ group: "A" });
  expect((await monthly.POST(req("", { method: "POST", body: "{" }))).status).toBe(400);
});

const generation = vi.hoisted(() => vi.fn());
vi.mock("../ai/genkit", () => ({ ai: { generate: generation } }));
it("exige o registro e distingue ciclo ainda sem vínculo financeiro", async () => {
  const { GET } = await import("../app/api/production/finance/route");
  expect((await GET(req())).status).toBe(400);
  expect(await (await GET(req("recordId=demo"))).json()).toMatchObject({
    cycles: [{ cycleId: "cycle", status: "unlinked" }],
  });
});
it("trata extração sem saída e consulta a IA sem expor o caminho de armazenamento", async () => {
  const { POST } = await import("../app/api/production/assistant/route");
  generation.mockResolvedValueOnce({ output: null }).mockResolvedValueOnce({ text: "ok" });
  const sha256 = "a".repeat(64);
  expect(
    (
      await POST(
        post({
          action: "extract",
          source: {
            sha256,
            storagePath: "internos_nextcon/contract-sources/" + sha256,
            generation: "1",
            sizeBytes: 10,
          },
        })
      )
    ).status
  ).toBe(422);
  expect(
    await (
      await POST(
        post({ action: "consult", stage: "comercial", recordId: "demo", question: "etapas?" })
      )
    ).json()
  ).toMatchObject({ advisory: true, answer: "ok" });
  expect(generation.mock.calls[1][0].prompt).not.toContain("privado");
});
