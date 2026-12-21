// @vitest-environment node
import { beforeEach, it, expect, vi, describe } from "vitest";
import { NextRequest } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { GET as tasks } from "../app/api/operational/tasks/route";
import * as pgr from "../app/api/nai-importa/tasks/route";
import { POST as punch } from "../app/api/time-tracking/punch/route";
import { POST as logo } from "../app/api/admin/company-logo/route";
import { POST as save } from "../app/api/admin/company-master/route";
import { GET as audits } from "../app/api/audits/route";
import * as daily from "../app/api/nxc-team/daily-reports/route";
import { BRITANIA_ANCHOR } from "../lib/britania-group";

const { db, tx, actor, image, clinician } = vi.hoisted(() => {
  const tx = { get: vi.fn(), create: vi.fn(), update: vi.fn(), set: vi.fn() };
  const db = { runTransaction: (fn) => fn(tx), get: vi.fn() };
  for (const key of [
    "collection",
    "doc",
    "collectionGroup",
    "select",
    "orderBy",
    "where",
    "limit",
    "startAfter",
  ])
    db[key] = vi.fn().mockReturnThis();
  const image = {
    metadata: vi.fn(),
    rotate: vi.fn().mockReturnThis(),
    resize: vi.fn().mockReturnThis(),
    webp: vi.fn().mockReturnThis(),
    toBuffer: vi.fn(),
  };
  return { db, tx, actor: vi.fn(), image, clinician: vi.fn() };
});
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: actor }));
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../lib/auth/claims", () => ({ parseClaims: (p) => p }));
vi.mock("../lib/auth/dashboard-access", () => ({ dashboardScope: () => null }));
vi.mock("../lib/auth/require-pgr-app-check", () => ({
  requirePgrAppCheck: vi.fn(),
}));
vi.mock("../lib/auth/require-pgr-access", () => ({
  requirePgrCompany: vi.fn(),
  canAccessClinicalImport: clinician,
}));
vi.mock("sharp", () => ({ default: () => image }));
const req = (q = "", data) =>
  new NextRequest(
    "https://nai.test/?" + q,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
  );
const admin = { uid: "user1", role: "ADMIN" };
const snap = (row) => ({ data: () => row, exists: !!row });
const doc = (id, row = {}, company = "company", collection = "tasks") => ({
  ...snap(row),
  id,
  ref: {
    path: ["companies", company, collection, id].join("/"),
    parent: { parent: { id: company } },
  },
});
const page = (...docs) => ({ docs, size: docs.length });
beforeEach(() => {
  vi.clearAllMocks();
  db.get.mockReset();
  tx.get.mockReset();
  actor.mockReset().mockResolvedValue(admin);
  image.metadata.mockResolvedValue({ format: "png" });
  image.toBuffer.mockResolvedValue(Buffer.from("webp"));
  clinician.mockReturnValue(false);
});
describe("Carteiras operacionais", () => {
  it("exige uma carteira válida e autorizada", async () => {
    expect((await tasks(req())).status).toBe(400);
    for (const profile of [
      { role: "SCOPED_PROVIDER" },
      { role: "ADMIN", accessEnabled: false },
      { role: "PROVIDER", servedCompanies: ["a"] },
    ]) {
      db.get.mockResolvedValue(snap(profile));
      for (const company of ["all", "b"])
        expect((await tasks(req("company=" + company))).status).toBe(403);
    }
  });
  it("ordena por prazo entre empresas atendidas sem duplicar as filiais", async () => {
    const provider = {
      role: "PROVIDER",
      servedCompanies: ["a", "b", "a", "all", ".."],
    };
    db.get
      .mockResolvedValue(snap(provider))
      .mockResolvedValueOnce(snap(provider))
      .mockResolvedValueOnce(page(doc("late", { dueDate: "2026-12-12" }, "a")))
      .mockResolvedValueOnce(page(doc("early", { dueDate: "2026-10-12" }, "b")));
    const response = await tasks(req("company=assigned"));
    expect((await response.json()).tasks.map((t) => t.companyId)).toEqual(["b", "a"]);
    expect(db.orderBy).toHaveBeenCalledTimes(2);
  });
  it("consulta outra página depois de 50 cards restritos e normaliza a ordem", async () => {
    const profile = snap({ role: "OPERATIONS" });
    const hidden = doc("document_1", {}, BRITANIA_ANCHOR);
    db.get
      .mockResolvedValue(profile)
      .mockResolvedValueOnce(profile)
      .mockResolvedValueOnce(page(...Array(50).fill(hidden)))
      .mockResolvedValueOnce(
        page(
          doc("ts", { createdAt: Timestamp.fromMillis(1800) }),
          doc("num", { createdAt: 800 }),
          doc("str", { createdAt: "2026-01-01" })
        )
      );
    const response = await tasks(req("company=all&order=recent"));
    expect((await response.json()).tasks.map((t) => t.id)).toEqual(["str", "ts", "num"]);
    expect(db.startAfter).toHaveBeenCalledWith(hidden);
  });
  it("mantém prospecções à frente de outros negócios e descarta exclusões", async () => {
    db.get
      .mockResolvedValue(snap(admin))
      .mockResolvedValueOnce(snap(admin))
      .mockResolvedValueOnce(
        page(
          doc("old", { status: "prospecting", createdAt: 1 }),
          doc("new", { status: "done", createdAt: 2 }),
          doc("off", { isDeleted: true }),
          doc("other", { type: "interno" })
        )
      );
    const response = await tasks(req("company=a&board=commercial"));
    expect((await response.json()).tasks.map((t) => t.id)).toEqual(["old", "new"]);
  });
  it("não libera resultados se o perfil mudou durante a leitura", async () => {
    db.get
      .mockResolvedValueOnce(snap(admin))
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(snap({ role: "OPERATIONS" }));
    expect((await tasks(req("company=all"))).status).toBe(403);
  });
});
describe("Revisão de cards do PGR", () => {
  const check = { id: "i", text: "Validar", checked: false, mandatory: true };
  const card = { companyId: "demo", sourceType: "pgr", checklist: [check] };
  const change = (patch, taskId = "pgr_ab") =>
    pgr.PATCH(req("", { patch, taskId, companyId: "demo" }));
  it("preserva identificadores na resposta de consulta", async () => {
    db.get.mockResolvedValue(page(doc("pgr_ab", card)));
    expect(await (await pgr.GET(req("companyId=demo"))).json()).toEqual({
      limited: false,
      tasks: [{ ...card, id: "pgr_ab" }],
    });
  });
  it("recusa identificador ou prazo inválido e card de outra empresa", async () => {
    expect((await change({}, "outro")).status).toBe(400);
    expect((await change({ dueDate: "2026-02-30" })).status).toBe(400);
    tx.get.mockResolvedValue(snap({ ...card, companyId: "other" }));
    expect((await change({ status: "done" })).status).toBe(400);
    expect(tx.update).not.toHaveBeenCalled();
  });
  it("bloqueia edição de conteúdo restrito e exige autorização clínica", async () => {
    tx.get.mockResolvedValue(snap({ ...card, documentType: "ASO" }));
    expect((await change({ status: "done" })).status).toBe(403);
    expect((await change({ title: "Outro título" })).status).toBe(409);
    expect((await change({ checklist: [{ ...check, text: "Outro" }] })).status).toBe(409);
    expect(tx.update).not.toHaveBeenCalled();
  });
  it("não permite retirar item obrigatório nem concluir com item pendente", async () => {
    tx.get.mockResolvedValue(snap(card));
    expect((await change({ checklist: [] })).status).toBe(409);
    expect((await change({ status: "done" })).status).toBe(409);
    expect(tx.update).not.toHaveBeenCalled();
  });
  it("guarda progresso, responsável e obrigatoriedade após avaliação", async () => {
    tx.get.mockResolvedValue(snap({ ...card, restricted: true }));
    clinician.mockReturnValue(true);
    const response = await change({
      status: "done",
      checklist: [{ id: "i", text: check.text, checked: true }],
    });
    expect(await response.json()).toEqual({ saved: true });
    expect(tx.update).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        progress: 100,
        modifiedBy: admin.uid,
        checklist: [{ ...check, checked: true }],
      })
    );
  });
});
describe("Ponto", () => {
  const clock = (employeeId = "a") =>
    punch(req("", { companyId: "demo", employeeId, type: "entrada" }));
  const worker = { contractType: "CLT", name: "Exemplo" };
  it("não registra duas entradas no mesmo dia", async () => {
    for (const exists of [false, true]) {
      tx.get
        .mockResolvedValueOnce(snap(admin))
        .mockResolvedValueOnce(snap({ active: true }))
        .mockResolvedValueOnce(snap(worker))
        .mockResolvedValueOnce({ exists });
      expect((await clock()).status).toBe(exists ? 409 : 200);
    }
    expect(tx.create).toHaveBeenCalledTimes(1);
    expect(tx.create).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        employeeName: "Exemplo",
        type: "entrada",
        createdBy: admin.uid,
      })
    );
  });
  it("valida caminho, empresa ativa e contrato", async () => {
    expect((await clock("a/b")).status).toBe(400);
    tx.get.mockResolvedValueOnce(snap(admin)).mockResolvedValueOnce(snap({ active: false }));
    expect((await clock()).status).toBe(400);
    tx.get
      .mockResolvedValueOnce(snap(admin))
      .mockResolvedValueOnce(snap({}))
      .mockResolvedValueOnce(snap({ ...worker, contractType: "PJ" }));
    expect((await clock()).status).toBe(400);
    expect(tx.create).not.toHaveBeenCalled();
  });
});
describe("Cadastro de empresas", () => {
  it("atualiza o logotipo e cria uma única auditoria", async () => {
    const logoUrl = "data:image/webp;base64," + Buffer.from("webp").toString("base64");
    tx.get
      .mockResolvedValueOnce(snap({ active: true }))
      .mockResolvedValueOnce(snap({ active: true, logoUrl }));
    for (let i = 0; i < 2; i++) expect((await logo(req("company=demo", "img"))).status).toBe(200);
    expect(image.resize).toHaveBeenCalledWith(480, 240, {
      fit: "inside",
      withoutEnlargement: true,
    });
    expect(tx.create).toHaveBeenCalledTimes(1);
    expect(tx.update).toHaveBeenCalledWith(db, expect.objectContaining({ logoUrl }));
  });
  it("recusa cadastro inativo e formatos inadequados", async () => {
    tx.get.mockResolvedValue(snap({ active: false }));
    image.metadata.mockResolvedValueOnce({ format: "gif" });
    for (let i = 0; i < 2; i++) expect((await logo(req("company=demo", "img"))).status).toBe(400);
    expect(tx.update).not.toHaveBeenCalled();
  });
  it.each([
    ["create", {}, /já cadastrada/],
    ["update", null, /não encontrada/],
    ["update", { cnpj: "123" }, /outro CNPJ/],
    ["create", null, /já vinculado/],
  ])("valida conflitos no cadastro %s %j", async (operation, current, message) => {
    const data = {
      operation,
      id: "demo",
      name: "Empresa",
      cnpj: "11222333000181",
      segment: "Demo",
      risk_degree: 1,
      city: "Curitiba",
      state: "PR",
      active: true,
      esocial_enabled: false,
    };
    tx.get.mockResolvedValueOnce(snap(current)).mockResolvedValueOnce(page(doc("outra", data)));
    const result = await save(req("", data));
    expect((await result.json()).error).toMatch(message);
    expect(tx.create).not.toHaveBeenCalled();
  });
});
it("ordena as auditorias mantendo somente respostas booleanas", async () => {
  db.get.mockResolvedValueOnce(
    page(
      doc("a", { date: "2025", results: { ok: true, other: "err" } }, "a", "audits"),
      doc("b", { date: "2026" }, "b", "audits"),
      doc("c")
    )
  );
  expect((await (await audits(req())).json()).audits.map((x) => [x.id, x.results])).toEqual([
    ["b", {}],
    ["a", { ok: true }],
  ]);
  db.get.mockRejectedValueOnce(new Error());
  expect((await audits(req())).status).toBe(503);
});
it("restringe relatos diários ao conteúdo e data válidos", async () => {
  const date = "2026-12-21";
  db.get.mockResolvedValue(page(doc("a", { date, employeeName: "Demo", secret: true })));
  expect((await daily.GET(req())).status).toBe(400);
  expect(await (await daily.GET(req("date=" + date))).json()).toEqual({
    reports: [{ id: "a", date, employeeName: "Demo" }],
  });
  expect((await daily.POST(req("", {}))).status).toBe(400);
  actor.mockResolvedValue({ role: "GUEST" });
  expect((await daily.GET(req("date=" + date))).status).toBe(403);
});
it("consulta os riscos pelas rotas compartilhadas do NAI Importa", async () => {
  const { GET } = await import("../app/api/nai-importa/risks/route");
  db.get
    .mockResolvedValueOnce(page(doc("r1", { name: "calor" })))
    .mockRejectedValueOnce(new Error());
  expect(await (await GET(req("companyId=a"))).json()).toEqual({
    risks: [{ id: "r1", name: "calor" }],
    limited: false,
  });
  expect((await GET(req("companyId=a"))).status).toBe(503);
});
vi.mock("../lib/britania-dossier", () => ({
  fapDossierSchema: { safeParse: (data) => ({ success: true, data }) },
}));
it("impede migração de carteira incompleta ou sem revisão", async () => {
  const portfolio = await import("../app/api/admin/client-portfolio/route");
  expect((await portfolio.GET(req())).status).toBe(403);
  actor.mockResolvedValue({ uid: "demo", role: "SUPER_ADMIN" });
  expect((await portfolio.POST(req("", {}))).status).toBe(400);
  db.get.mockResolvedValueOnce(page()).mockResolvedValueOnce(snap(null));
  const { revision } = await (await portfolio.GET(req())).json();
  tx.get.mockResolvedValueOnce(snap(null)).mockResolvedValueOnce(page());
  expect((await portfolio.POST(req("", { revision }))).status).toBe(409);
  expect(tx.update).not.toHaveBeenCalled();
});
it("exige cadastro único na conciliação FAP", async () => {
  const fap = await import("../app/api/admin/britania-fap/route");
  const sourceCnpj = "11222333000181";
  for (const match of [
    { size: 1001 },
    page(doc("a", { cnpj: sourceCnpj }), doc("b", { cnpj: sourceCnpj })),
    page(doc(sourceCnpj, { cnpj: "outra" })),
  ]) {
    tx.get.mockResolvedValueOnce(snap(null)).mockResolvedValueOnce(match);
    expect((await fap.POST(req("", { cases: [{ sourceCnpj }] }))).status).toBe(409);
  }
  expect(tx.create).not.toHaveBeenCalled();
});
it("sinaliza a indisponibilidade dos funcionários e o limite da consulta de contratos", async () => {
  const employees = await import("../app/api/employees/route");
  const contracts = await import("../app/api/financial/contracts/route");
  db.get.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ size: 1001 });
  expect((await employees.GET(req())).status).toBe(503);
  expect((await contracts.GET(req())).status).toBe(422);
});
