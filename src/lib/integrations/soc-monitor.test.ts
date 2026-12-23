// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ set: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/firebase-admin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({ collection: () => ({ doc: () => ({ set: mocks.set }) }), set: mocks.set }),
    }),
  },
}));
vi.mock("./soc", async (original) => ({
  ...(await original<typeof import("./soc")>()),
  socRead: mocks.read,
  socCompanyIds: () => ["101"],
}));
import { monitoredSocRead, recordSocBatchFailure } from "./soc-monitor";
import { SocError } from "./soc";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.set.mockResolvedValue(undefined);
});
it("persists only counts and diagnostics, not personal data from a successful response", async () => {
  mocks.read.mockResolvedValue([
    { name: "Private Person", registration: "private-registration", review: "Conferir" },
  ]);
  await monitoredSocRead("employees", { companyId: "101" }, "manual");
  const recorded = mocks.set.mock.calls[0][0];
  expect(recorded).toMatchObject({ records: 1, needsReview: 1, code: "OK", companyId: "101" });
  expect(JSON.stringify(recorded)).not.toContain("Private");
  expect(JSON.stringify(recorded)).not.toContain("private-registration");
});
it.each([
  { rows: [], status: "partial" },
  { rows: [{ id: "101", active: "?" }], status: "partial" },
  { rows: [{ id: "101" }], status: "partial" },
  { rows: [{ id: "101", active: "0" }], status: "success" },
  { rows: [{ id: "101", active: "1" }], status: "success" },
])("registra a cobertura agendada das empresas para $rows", async ({ rows, status }) => {
  mocks.read.mockResolvedValue(rows);
  const result = await monitoredSocRead("companies", {}, "schedule");
  expect(result.data).toEqual(rows);
  expect(result.recorded).toBe(true);
  expect(mocks.set.mock.calls[0][0]).toMatchObject({
    status,
    code: status === "partial" ? "COMPANY_COVERAGE_GAP" : "OK",
    records: rows.length,
  });
});
it("mantém a consulta manual separada da cobertura agendada", async () => {
  mocks.read.mockResolvedValue([]);
  const result = await monitoredSocRead("companies", {}, "manual");
  expect(result.summary).toMatchObject({ status: "success", code: "OK" });
});
it("não confunde falha do provedor com resposta incompleta de empresas", async () => {
  const failure = new SocError(504, "TRANSPORT_FAILURE", "mensagem privada");
  mocks.read.mockRejectedValue(failure);
  await expect(monitoredSocRead("companies", {}, "schedule")).rejects.toBe(failure);
  expect(mocks.set.mock.calls[0][0]).toMatchObject({ status: "error", code: "TRANSPORT_FAILURE" });
});
it("omite detalhes internos de um erro inesperado no agendador", async () => {
  const failure = new Error("mensagem interna de teste");
  mocks.read.mockRejectedValue(failure);
  await expect(monitoredSocRead("companies", {}, "schedule")).rejects.toBe(failure);
  const summary = mocks.set.mock.calls[0][0];
  expect(summary).toMatchObject({ status: "error", code: "INTERNAL_ERROR", records: null });
  expect(JSON.stringify(summary)).not.toContain(failure.message);
});
it("records the requested ASO period and safe reason when a provider query fails", async () => {
  mocks.read.mockRejectedValue(new SocError(504, "TRANSPORT_FAILURE", "private-provider-message"));
  await expect(
    monitoredSocRead(
      "asos",
      { companyId: "101", start: "2026-10-01", end: "2026-10-26", employeeIds: "12" },
      "schedule"
    )
  ).rejects.toThrow();
  const recorded = mocks.set.mock.calls[0][0];
  expect(recorded).toMatchObject({
    resource: "asos",
    companyId: "101",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-26",
    status: "error",
    code: "TRANSPORT_FAILURE",
  });
  expect(JSON.stringify(recorded)).not.toContain("private");
});
it("does not retain malformed ASO period input in history", async () => {
  mocks.read.mockRejectedValue(new SocError(400, "INVALID_QUERY", "Invalid date."));
  await expect(
    monitoredSocRead(
      "asos",
      {
        companyId: "101",
        start: "private-secret-token",
        end: "2026-10-26",
        employeeIds: "12",
      },
      "manual"
    )
  ).rejects.toThrow();
  const recorded = mocks.set.mock.calls[0][0];
  expect(recorded).toMatchObject({
    companyId: "101",
    periodStart: null,
    periodEnd: "2026-10-26",
    code: "INVALID_QUERY",
  });
  expect(JSON.stringify(recorded)).not.toContain("private-secret-token");
});
it("records an interrupted company batch as partial coverage without clinical or secret data", async () => {
  expect(
    await recordSocBatchFailure({
      companyId: "101",
      start: "2026-10-01",
      end: "2026-10-26",
      offset: 150,
      code: "ROSTER_CHANGED",
    })
  ).toBe(true);
  const recorded = mocks.set.mock.calls[0][0];
  expect(recorded).toMatchObject({
    resource: "asos",
    source: "schedule",
    companyId: "101",
    periodStart: "2026-10-01",
    periodEnd: "2026-10-26",
    batchOffset: 150,
    status: "partial",
    coverage: "partial",
    code: "ROSTER_CHANGED",
    records: null,
  });
  expect(JSON.stringify(recorded)).not.toMatch(/name|cpf|clinical|result|key|token/i);
});
it("refuses to persist malformed company, dates, cursor or diagnostic", async () => {
  expect(
    await recordSocBatchFailure({
      companyId: "private-input",
      start: "2026-10-01",
      end: "2026-10-26",
      offset: 0,
      code: "ROSTER_CHANGED",
    })
  ).toBe(false);
  expect(mocks.set).not.toHaveBeenCalled();
});
it("reports unavailable audit storage without claiming the query was recorded", async () => {
  mocks.read.mockResolvedValue([]);
  mocks.set.mockRejectedValue(new Error("database unavailable"));
  expect(await monitoredSocRead("employees", { companyId: "101" }, "manual")).toMatchObject({
    recorded: false,
    data: [],
  });
});
it("reports an unavailable batch history write", async () => {
  mocks.set.mockRejectedValue(new Error("database unavailable"));
  expect(
    await recordSocBatchFailure({
      companyId: "101",
      start: "2026-10-01",
      end: "2026-10-26",
      offset: 0,
      code: "INTERNAL_ERROR",
    })
  ).toBe(false);
});
