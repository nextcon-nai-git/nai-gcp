// @vitest-environment node
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { forbidden } from "../lib/auth/errors";
import * as results from "../app/api/integrations/soc/results/route";
import * as dashboard from "../app/api/integrations/soc/dashboard/route";
import { POST as convocation } from "../app/api/integrations/soc/convocations/route";
import { POST as monitor } from "../app/api/integrations/soc/monitor/route";
import { GET as soc } from "../app/api/integrations/soc/route";
import { socRead, parseSocResponse } from "../lib/integrations/soc";
import { socDashboardSchema, socExamSummarySchema } from "../lib/integrations/soc-dashboard";
import { parseSocExamResults } from "../lib/integrations/soc-exam-results";
import {
  importSocConvocation,
  SOC_CONVOCATION_MAX_BYTES,
} from "../lib/integrations/soc-convocation-import";
import { parseConvocations, convocationFields } from "../lib/integrations/soc-convocations";
import {
  monitorSocBatch,
  planSocMonitoring,
  validateBatch,
} from "../lib/integrations/soc-scheduled-batch";
const { auth, db, read } = vi.hoisted(() => {
  const db = { set: vi.fn(), get: vi.fn(), runTransaction: (fn) => fn(db) };
  for (const name of ["collection", "doc", "limit", "orderBy", "where", "select"])
    db[name] = vi.fn().mockReturnThis();
  return { auth: vi.fn(async () => ({ role: "ADMIN" })), db, read: vi.fn() };
});
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: auth }));
vi.mock("../lib/integrations/soc-monitor", () => ({ monitoredSocRead: read, socRuns: () => db }));
const key = "s".repeat(32);
const request = (body) =>
  new NextRequest("https://nai.test/?resource=runs", {
    method: "POST",
    body,
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
  });
const post = (data) => request(JSON.stringify(data));
const empty = () => new NextRequest("https://nai.test/");
const snap = (data) => ({ exists: !!data, data: () => data });
const row = { EMPRESA: "1", NOMEEMPRESA: "Demo" };
const summary = {
  companyId: "1",
  importedAt: "2026-01-01T00:00:00Z",
  referenceDate: "2026-01-01",
  dueSoonEnd: "2026-02-01",
  source: "SOC · Convocação de Exames CSV",
  total: 1,
  overdue: 1,
  dueSoon: 0,
  later: 0,
  unknown: 0,
  excludedInactive: 0,
  duplicates: 0,
};
const snapshot = {
  schemaVersion: 1,
  source: "SOC · consulta manual",
  observedAt: summary.importedAt,
  dueSoonEnd: summary.dueSoonEnd,
  inactiveExcluded: 0,
  activeCompanies: [{ id: "1", name: "Demo" }],
  reports: [],
  administrativeTasks: [],
  limitation: "Consulta manual",
  examSummaries: [summary],
};
beforeEach(() => {
  vi.clearAllMocks();
  db.get.mockReset();
  db.set.mockReset();
  read.mockReset();
  vi.stubEnv("SOC_MONITOR_SECRET", key);
  vi.stubEnv("SOC_ALLOWED_COMPANY_IDS", "1");
  vi.stubEnv("SOC_PRINCIPAL_COMPANY_ID", "1");
  for (const prefix of ["COMPANIES", "EMPLOYEES", "ASOS"]) {
    vi.stubEnv("SOC_" + prefix + "_CODE", "1");
    vi.stubEnv("SOC_" + prefix + "_KEY", "demo");
  }
});
afterEach(() => vi.unstubAllEnvs());
it("recusa lotes inválidos e identifica a linha problemática", () => {
  for (const bad of [
    null,
    { ...row, EMPRESA: {} },
    { ...row, NOMEEMPRESA: "" },
    { ...row, CODEXAME: "X".repeat(81) },
    { ...row, EXAMEALTERADO: 2 },
  ]) {
    expect(() => parseSocExamResults([row, bad])).toThrow("Registro 2");
  }
  expect(() => parseSocExamResults(Array(5001).fill(row))).toThrow("5000");
});
it("distingue empresa sem base e resumo existente sem expor dados brutos", async () => {
  db.get
    .mockResolvedValueOnce(snap(null))
    .mockResolvedValueOnce(snap({ summary: { uniqueRows: 1 }, raw: [row] }))
    .mockRejectedValueOnce(new Error());
  expect(await (await results.GET(empty())).json()).toEqual({ snapshot: null });
  expect(await (await results.GET(empty())).json()).toEqual({
    snapshot: { summary: { uniqueRows: 1 } },
  });
  expect((await results.GET(empty())).status).toBe(500);
  auth.mockRejectedValueOnce(forbidden());
  expect((await results.GET(empty())).status).toBe(403);
});
it("verifica permissões, conteúdo e tamanho antes de iniciar a importação", async () => {
  auth.mockResolvedValueOnce({ role: "OPERATIONS" });
  expect((await results.POST(post([row]))).status).toBe(403);
  expect((await results.POST(empty())).status).toBe(415);
  expect((await results.POST(request("x".repeat(2000001)))).status).toBe(413);
  for (const data of [request("{"), post({})]) expect((await results.POST(data)).status).toBe(400);
  expect(db.get).not.toHaveBeenCalled();
  db.get.mockRejectedValueOnce(new Error());
  expect((await results.POST(post([row]))).status).toBe(500);
});
it("diferencia duplicata ativa, lote histórico e histórico incompleto", async () => {
  const legacy = { id: "v1", ref: db, get: (key) => (key === "summary.uniqueRows" ? 1 : "hash") };
  const rows = parseSocExamResults([row]).rows;
  const attempt = (importId, stored) => {
    db.get
      .mockResolvedValueOnce(snap({ importId }))
      .mockResolvedValueOnce({ docs: [legacy] })
      .mockResolvedValueOnce({ docs: [{ get: () => stored }] });
    return results.POST(post([row]));
  };
  expect(await (await attempt("v1", rows)).json()).toMatchObject({
    duplicate: true,
    imported: false,
  });
  for (const stored of [rows, []]) expect((await attempt("outro", stored)).status).toBe(409);
  expect(db.set).not.toHaveBeenCalled();
});
it("não publica resumos com prazos regressivos ou referência futura", async () => {
  expect(socExamSummarySchema.safeParse({ ...summary, dueSoonEnd: "2025-01-01" }).success).toBe(
    false
  );
  expect(socDashboardSchema.safeParse({ ...snapshot, dueSoonEnd: "2025-01-01" }).success).toBe(
    false
  );
  db.get.mockResolvedValueOnce(snap({ snapshot })).mockResolvedValueOnce(snap(null));
  expect(await (await dashboard.GET(empty())).json()).toMatchObject({ snapshot, canPublish: true });
  expect((await dashboard.PUT(empty())).status).toBe(415);
  expect((await convocation(post({}))).status).toBe(415);
  const future = { ...summary, importedAt: "2199-01-01T00:00:00Z" };
  const response = await dashboard.PUT(
    post({ snapshot: { ...snapshot, examSummaries: [future] }, expectedVersion: null })
  );
  expect((await response.json()).error).toContain("futuro");
});
it("bloqueia CSV volumoso, vazio ou com dados ausentes", () => {
  const load = (csv) =>
    importSocConvocation(
      csv,
      snapshot.activeCompanies[0],
      summary.referenceDate,
      summary.dueSoonEnd,
      summary.importedAt,
      snapshot.activeCompanies
    );
  expect(() => load("x".repeat(SOC_CONVOCATION_MAX_BYTES + 1))).toThrow("16 MB");
  expect(() =>
    load(
      "CNPJ DA UNIDADE,Apelido da Empresa,UNIDADE,Exame,Refazer em,Código Funcionario,Situação\n,Demo,A,Exame,02/01/2026,,Ativo"
    )
  ).toThrow("código de funcionário");
  expect(() => parseConvocations(convocationFields.join(","))).toThrow("15.000");
});
it("relata interrupção da leitura e cabeçalhos fora do layout", async () => {
  expect(() => parseSocResponse("companies", "a,b\n1,2")).toThrow("layout");
  const body = new ReadableStream({
    start(c) {
      c.error(new Error("interrompido"));
    },
  });
  await expect(socRead("companies", {}, async () => new Response(body))).rejects.toMatchObject({
    code: "TRANSPORT_FAILURE",
  });
});
const batch = {
  action: "batch",
  companyId: "1",
  start: "2026-01-01",
  end: "2026-01-21",
  offset: 0,
};
const result = (data) => ({ recorded: true, data });
const companies = result([{ id: "1", active: "1" }]);
it("interrompe consulta fora de escopo ou com posição incompatível", async () => {
  read.mockResolvedValueOnce(result([{ id: "2", active: "1" }]));
  await expect(planSocMonitoring()).rejects.toMatchObject({ code: "SCOPE_MISMATCH" });
  expect(() => validateBatch({ ...batch, rosterHash: "x" })).toThrow("Referência");
  read.mockResolvedValueOnce(companies).mockResolvedValueOnce(result([{ id: "1" }, { id: "1" }]));
  await expect(monitorSocBatch(batch)).rejects.toMatchObject({ code: "ROSTER_CONTRACT" });
  read.mockResolvedValueOnce(companies).mockResolvedValueOnce(result([]));
  const { rosterHash } = await monitorSocBatch(batch);
  read.mockResolvedValueOnce(companies).mockResolvedValueOnce(result([]));
  await expect(monitorSocBatch({ ...batch, offset: 150, rosterHash })).rejects.toMatchObject({
    code: "INVALID_CURSOR",
  });
});
it("consulta o histórico e recusa operação inválida", async () => {
  db.get.mockResolvedValueOnce({ docs: [snap({ id: "run" })] });
  expect(await (await soc(post({}))).json()).toEqual({ data: [{ id: "run" }] });
  for (const body of ["{", "[]", "{}"]) expect((await monitor(request(body))).status).toBe(400);
});
it("reserva e libera somente a trava do próprio lote", async () => {
  let lock = { owner: "outro", lockedUntil: Date.now() + 60000 };
  db.get.mockImplementation(async () => snap(lock));
  db.set.mockImplementation((_, data) => {
    lock = { ...lock, ...data };
  });
  expect((await monitor(post(batch))).status).toBe(429);
  expect(db.set).not.toHaveBeenCalled();
  lock = null;
  read.mockResolvedValueOnce(companies).mockResolvedValueOnce(result([]));
  expect((await monitor(post(batch))).status).toBe(200);
  expect(db.set).toHaveBeenCalledTimes(2);
  expect(lock.lockedUntil).toBe(0);
});
