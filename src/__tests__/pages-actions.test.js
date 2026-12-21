import { vi, expect, it } from "vitest";
import { z } from "zod/v3";
import { executeS2220AuditAction } from "../app/actions/audit-s2220";
import { processAsoPdfAction } from "../app/actions/ocr-aso";
import { runSstAnalysis } from "../app/actions/sst-analysis";

const flows = vi.hoisted(() => ({ audit: vi.fn(), ocr: vi.fn(), ergonomics: vi.fn() }));
vi.mock("../services/sst-analysis-access", () => ({
  authorizeSst: vi.fn(),
  technicalRoles: [],
  healthRoles: [],
}));
vi.mock("../services/esocial/s2220-audit-access", () => ({
  executeAuthorizedAudit: flows.audit,
  AuditAccessError: class extends Error {},
}));
vi.mock("../lib/genkit/flows/ocr-ingest", () => ({ ocrIngestFlow: flows.ocr }));
vi.mock("../lib/genkit/flows/ergonomic-assessment", () => ({
  ergonomicAssessmentFlow: flows.ergonomics,
}));
vi.mock("../lib/genkit/flows/fap-ntep-audit", () => ({ fapNtepAuditFlow: vi.fn() }));
vi.mock("../lib/genkit/flows/aft-nr28-simulator", () => ({ aftNr28SimulatorFlow: vi.fn() }));
vi.mock("../lib/genkit/flows/accident-investigation", () => ({
  accidentInvestigationFlow: vi.fn(),
}));
vi.mock("../lib/genkit/flows/legacy-etl-migration", () => ({ legacyEtlMigrationFlow: vi.fn() }));
vi.mock("../lib/genkit/flows/training-compliance", () => ({ trainingValidationFlow: vi.fn() }));
it("repassa uma auditoria autorizada e protege os detalhes de erros não classificados", async () => {
  flows.audit.mockResolvedValueOnce({ success: true }).mockRejectedValueOnce(Error("interno"));
  expect(await executeS2220AuditAction("token", "a", {})).toEqual({ success: true });
  expect(flows.audit).toHaveBeenCalledWith("token", "a", {});
  expect(await executeS2220AuditAction("token", "a", {})).toEqual({
    success: false,
    error: "Não foi possível concluir a auditoria.",
  });
});
it("distingue um arquivo ausente de uma falha do leitor de ASO", async () => {
  const form = new FormData();
  expect((await processAsoPdfAction("t", "c", form)).error).toContain("10 MiB");
  expect(flows.ocr).not.toHaveBeenCalled();
  form.set("asoFile", new File(["%PDF"], "test.pdf"));
  flows.ocr.mockRejectedValueOnce(Error());
  expect((await processAsoPdfAction("t", "c", form)).error).toContain("manualmente");
});
it("devolve rótulos dos campos de análise inválidos e resguarda detalhes de exceções internas", async () => {
  const form = new FormData();
  const run = () => runSstAnalysis("t", "c", "ergonomia", form);
  expect((await run()).error).toContain("Confira os dados");
  form.set("postoTrabalho", "Mesa");
  form.set("atividadeExecutada", "Simulação");
  form.set("metodo", "RULA");
  flows.ergonomics.mockImplementationOnce((input) =>
    z.object({ postoTrabalho: z.string().min(20) }).parse(input)
  );
  expect((await run()).error).toBe("Confira os campos: Posto de trabalho");
});
