import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { z } from "zod/v3";
import { aftNr28SimulatorFlow } from "../lib/genkit/flows/aft-nr28-simulator";
import { fapNtepAuditFlow } from "../lib/genkit/flows/fap-ntep-audit";
import { scoreErgonomics } from "../lib/genkit/flows/ergonomic-assessment";
import { legacyEtlMigrationFlow } from "../lib/genkit/flows/legacy-etl-migration";
import { auditS2220EventFlow } from "../lib/genkit/flows/audit-s2220";
import { applyAsoDraft } from "../lib/genkit/aso-draft";
import { parseSstFields } from "../lib/genkit/sst-modules";
import { generateWithFallback } from "../lib/genkit/resilient-runner";
import { registerAuditVertex, vertexContentUrl } from "../lib/genkit/vertex-content";
import { logResilienceEvent } from "../lib/logging/gcp-logger";
import { esocialTableOptions } from "../lib/esocial-codes";

const m = vi.hoisted(() => ({
  assist: vi.fn(),
  generate: vi.fn(),
  write: vi.fn(),
  config: vi.fn(),
}));
vi.mock("../lib/genkit/private-vertex", () => ({
  privateVertexFlow: () => m.assist,
  readMedia: vi.fn(),
}));
vi.mock("../lib/genkit/router", () => ({
  ai: { defineFlow: (_, execute) => execute, generate: m.generate },
  MODEL_MAP: { gemini: "local-model" },
  configured: (p) => p === "gemini",
}));
vi.mock("firebase-admin/app", () => ({
  applicationDefault: () => ({ getAccessToken: async () => ({ access_token: "local" }) }),
}));
vi.mock("@google-cloud/logging", () => ({
  Logging: class {
    constructor(opts) {
      m.config(opts);
    }
    log() {
      return { entry: (metadata, entry) => ({ metadata, entry }), write: m.write };
    }
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("keeps the NR-28 training warning with or without an AI plan", async () => {
  const data = {
    numeroColaboradores: 7,
    grauRiscoEmpresa: 1,
    regime: "Geral",
    asosVencidos: 0,
    treinamentosPendentes: 3,
    itens: [],
  };
  m.assist
    .mockResolvedValueOnce({ verificacoesPrioritarias: ["Conferência"] })
    .mockRejectedValueOnce(Error("offline"));
  const plan = await aftNr28SimulatorFlow(data);
  expect(plan.planoAcao[0]).toContain("capacitações pendentes");
  expect(plan.verificacoesPrioritarias).toEqual(["Conferência"]);
  const offline = await aftNr28SimulatorFlow(data);
  expect(offline.planoAcao).toEqual(plan.planoAcao);
  expect(offline.assistenciaIa).toContain("indisponível");
});
it("preserves the local FAP scenario when drafting fails", async () => {
  const data = {
    cnpjEmpresa: "11222333000181",
    cnaePrincipal: "8610",
    cid10: "M54",
    especie: "B31",
    numeroBeneficio: "synthetic",
    dataInicio: "2025-01-01",
    cat: "Desconhecido",
    exposicao: "Exemplo",
    folhaAnual: 10000,
    rat: 2,
    fapAtual: 1,
    fapSimulado: 0.5,
  };
  m.assist.mockResolvedValueOnce({ quesitos: ["Exemplo"] }).mockRejectedValueOnce(Error("offline"));
  const response = await fapNtepAuditFlow(data);
  expect(response.assistenciaIa).toContain("gerados");
  const fallback = await fapNtepAuditFlow(data);
  expect(fallback.assistenciaIa).toContain("indisponível");
  expect(fallback.nexoTecnicoEpidemiologico).toEqual(response.nexoTecnicoEpidemiologico);
});
it("accepts exact migration codes offline, asks for review on unknown entries and rejects malformed columns", async () => {
  const form = new FormData();
  form.set("sistemaOrigem", "SOC");
  form.set("dataReferencia", "2025-06-15");
  const code = esocialTableOptions("24", "2025-06-15")[0].value;
  form.set("registros", "a\t" + code);
  const exact = await legacyEtlMigrationFlow(parseSstFields("migracao", form));
  expect(exact.registrosMapeados[0].codigoEsocialTabela24).toBe(code);
  expect(m.assist).not.toHaveBeenCalled();
  form.set("registros", "b\tRegistro sintético");
  m.assist.mockRejectedValueOnce(Error("offline"));
  const unknown = await legacyEtlMigrationFlow(parseSstFields("migracao", form));
  expect(unknown.assistenciaIa).toContain("IA indisponível");
  expect(unknown.registrosMapeados[0].codigoEsocialTabela24).toBeNull();
  form.set("registros", "sem colunas");
  expect(() => parseSstFields("migracao", form)).toThrow("colunas");
});
it("handles localized multipliers and rejects implausible scores or lifting data", () => {
  const form = new FormData();
  for (const [k, v] of Object.entries({
    postoTrabalho: "Exemplo",
    atividadeExecutada: "Teste",
    metodo: "NIOSH",
    multiplicadores: "0,1 0,1 0,1 0,1 0,1 0,1",
    cargaKg: "1,5",
    aplicabilidadeConfirmada: "on",
  }))
    form.set(k, v);
  expect(() => scoreErgonomics(parseSstFields("ergonomia", form))).toThrow("RNLE");
  expect(() => scoreErgonomics({ metodo: "REBA", grupoA: 13, grupoB: 1, atividade: 0 })).toThrow(
    "REBA"
  );
  const inspection = new FormData();
  for (const [k, v] of Object.entries({
    numeroColaboradores: "20",
    grauRiscoEmpresa: "2",
    regime: "Geral",
    asosVencidos: "0",
    treinamentosPendentes: "0",
    itens: "107128-9; 107129-7",
  }))
    inspection.set(k, v);
  expect(parseSstFields("fiscalizacao", inspection).itens).toEqual(["107128-9", "107129-7"]);
});
it("flags missing CRM and required procedure notes without sending employee identifiers to generation", async () => {
  m.generate.mockResolvedValueOnce({ finishReason: "stop", output: { prioridades: ["medico"] } });
  const cpf = "52998224725";
  const result = await auditS2220EventFlow({
    cpfTrabalhador: cpf,
    tipoExame: "1",
    dataAso: "2025-05-02",
    medicoEmitente: { nome: "Exemplo" },
    examesComplementares: [{ codigoProcedimento: "0583", dataExame: "2025-05-02" }],
  });
  const fields = result.inconsistenciasDetectadas.map((i) => i.campo);
  expect(fields).toContain("medicoEmitente");
  expect(fields.some((field) => field.endsWith(".observacao"))).toBe(true);
  expect(m.generate.mock.lastCall[0].prompt).not.toContain(cpf);
});
it("copies exam fields from a draft but never assumes disclosure authorization", () => {
  const draft = {
    documento: "ASO_INDIVIDUAL",
    tipoExame: "1",
    resultadoAso: "1",
    medicoEmitente: {},
    exames: [
      { codigoProcedimento: "0281", dataExame: "2025-05-01", ordemExame: "2", resultado: "1" },
    ],
  };
  const { aso } = applyAsoDraft({}, draft, false);
  expect(aso.exames).toMatchObject([{ procRealizado: "0281", ordExame: 2, indResult: 1 }]);
  expect(aso.resultDisclosureAuthorized).toBe(false);
});
it.each([
  [{ status: 422 }, "invalid_request"],
  [{ code: "OTHER" }, "unknown"],
  [{ status: 504 }, "timeout"],
])("classifies a provider error %o with a bounded attempt count", async (error, reason) => {
  m.generate.mockRejectedValue(error);
  await expect(
    generateWithFallback({ prompt: "local", outputSchema: z.string() })
  ).rejects.toMatchObject({
    failedProviders: expect.arrayContaining([
      expect.objectContaining({ provider: "gemini", error: reason }),
    ]),
  });
  expect(m.generate).toHaveBeenCalledTimes(reason === "timeout" ? 3 : 1);
});
it("stops after a provider blocks generation", async () => {
  m.generate.mockResolvedValueOnce({ finishReason: "blocked" });
  await expect(
    generateWithFallback({ prompt: "local", outputSchema: z.string() })
  ).rejects.toMatchObject({
    attemptsCount: 1,
    failedProviders: [{ provider: "gemini", error: "blocked", retriesTried: 0 }],
  });
});
it("rejects misconfiguration and distinguishes transport errors, safety refusals and truncated replies", async () => {
  expect(() => vertexContentUrl("project", "invalid")).toThrow("Configuração");
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "local");
  vi.stubEnv("NAI_VERTEX_LOCATION", "us");
  const invoke = registerAuditVertex({ defineModel: (_, fn) => fn });
  const call = () => invoke({ messages: [{ role: "user", content: [{ text: "local" }] }] }, {});
  fetch.mockResolvedValueOnce({ ok: false, status: 503 });
  await expect(call()).rejects.toMatchObject({ status: 503 });
  fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ promptFeedback: { blockReason: "SAFETY" } }),
  });
  await expect(call()).rejects.toMatchObject({ name: "GenerationBlockedError" });
  fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ candidates: [{ finishReason: "MAX_TOKENS" }] }),
  });
  await expect(call()).rejects.toMatchObject({ name: "OutputInvalid" });
});
it("writes development logs with a bounded timeout and preserves a console fallback", async () => {
  const fallback = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "demo-local");
  m.write.mockRejectedValueOnce(Error("offline"));
  logResilienceEvent({
    event: "AI_EXECUTION_STOPPED",
    primaryProvider: "gemini",
    attemptsCount: 1,
    latencyMs: 9,
    fallbackOccurred: false,
    failedProviders: [],
  });
  await vi.waitFor(() => expect(fallback).toHaveBeenCalledTimes(1));
  expect(m.config).toHaveBeenCalledWith({ projectId: "demo-local" });
  expect(m.write).toHaveBeenCalledWith(
    expect.objectContaining({ metadata: { severity: "ERROR" } }),
    { gaxOptions: { timeout: 1500, retry: null } }
  );
});
