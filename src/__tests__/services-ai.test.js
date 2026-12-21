// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../ai/dev";
import { suggestExams } from "../ai/flows/suggest-exams-flow";
import { medicalAssistant } from "../ai/flows/medical-assistant-flow";
import { validateMedicalCertificate } from "../ai/flows/medical-certificate-validator-flow";
import { analyzeFieldInspectionPhoto } from "../ai/flows/field-inspection-flow";
import { runEsocialCrossAudit } from "../ai/flows/esocial-cross-audit-flow";
import { analyzePgrPdf } from "../ai/flows/pgr-analysis-flow";
import { extractDocumentAutofillData } from "../ai/flows/document-ocr-autofill-flow";
import { processDataIntelligence } from "../ai/flows/data-intelligence-agent-flow";
import { architectPgrData } from "../ai/flows/pgr-data-architect-flow";
import { analyzeFiscalScenario } from "../ai/flows/fiscal-intelligence-flow";
import { enrichProviderData } from "../ai/flows/enrich-provider-flow";
import { riskMitigationPlanGenerator } from "../ai/flows/risk-mitigation-plan-generator";
import { predictiveHealthAnalyticsFlow } from "../ai/flows/predictive-health-analytics-flow";
import { esocialPreAuditFlow } from "../ai/flows/esocial-pre-audit-flow";
import { extractPpeSheetData } from "../ai/flows/ppe-sheet-ocr-flow";
import { runComplianceAudit } from "../ai/flows/compliance-auditor-flow";
import { analyzeSafetyReport } from "../ai/flows/report-analysis-flow";
import { extractEmployeesFromText } from "../ai/flows/employee-extraction-flow";
import { processAsoSchedulerKitRequest } from "../ai/flows/aso-scheduler-kit-agent-flow";
import "../ai/flows/aso-full-ingestion-flow";
import { executeAiGatewayCall } from "../services/ai/ai-gateway";
import { retrieveApplicableNorms } from "../services/ai/normative-kb";
import { authorizeSst, technicalRoles } from "../services/sst-analysis-access";

const m = vi.hoisted(() => ({
  flows: {},
  generate: vi.fn(),
  auth: vi.fn(),
  action: vi.fn(),
  history: vi.fn(),
  check: vi.fn(),
  analyze: vi.fn(),
  add: vi.fn(),
  model: vi.fn(),
  content: vi.fn(),
}));
vi.mock("dotenv", () => ({ config: vi.fn() }));
vi.mock("genkit", async () => ({
  z: (await import("zod/v3")).z,
  genkit: () => ({
    defineFlow: ({ name }, handler) => {
      m.flows[name] = handler;
      return handler;
    },
    definePrompt: () => m.generate,
    generate: m.generate,
  }),
}));
vi.mock("@genkit-ai/google-genai", () => ({ googleAI: vi.fn() }));
vi.mock("@genkit-ai/firebase", () => ({ enableFirebaseTelemetry: vi.fn() }));
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: m.auth }));
vi.mock("../lib/auth/require-pgr-app-check", () => ({ requirePgrAppCheck: m.check }));
vi.mock("../lib/auth/ai-action", () => ({
  requireAiAction: m.action,
  DOCUMENT_AI_ROLES: ["ENGINEER"],
  FINANCIAL_AI_ROLES: ["ADMIN"],
  CLINICAL_AI_ROLES: ["DOCTOR"],
}));
vi.mock("../lib/firebase-admin", () => ({ adminDb: { collection: () => ({ add: m.add }) } }));
vi.mock("../services/medical-history", () => ({ getAuthorizedMedicalHistory: m.history }));
vi.mock("../services/pgr-document-analysis", () => ({ analyzePgrDocument: m.analyze }));
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel = m.model;
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.auth.mockResolvedValue({ role: "DOCTOR" });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const pdf = { pdfDataUri: "data:application/pdf;base64,JVBERg==" };
describe("Ações e fluxos Genkit com fornecedor isolado", () => {
  it("busca o histórico autorizado no servidor e ignora o histórico enviado no formulário", async () => {
    const input = {
      mensagemMedico: "Revisar",
      pacienteId: "p",
      companyId: "c",
      history: "forjado",
      idToken: "token-test",
    };
    await expect(medicalAssistant({ ...input, mensagemMedico: " " })).rejects.toThrow("Mensagem");
    m.history.mockResolvedValue({ nota: "conferida" });
    m.generate.mockResolvedValue({ text: "ok" });
    expect(await medicalAssistant(input)).toBe("ok");
    expect(m.history).toHaveBeenCalledWith({ role: "DOCTOR" }, "c", "p");
    const { prompt } = m.generate.mock.calls[0][0];
    expect(prompt).toContain("conferida");
    expect(prompt).not.toMatch(/forjado|token-test/);
  });
  it("só recomenda exames sob perfil clínico e não repassa o token ao modelo", async () => {
    const input = { idToken: "token-test", jobTitle: "Operador", companyRisks: ["Ruído"], age: 30 };
    m.auth.mockResolvedValueOnce({ role: "HR" });
    await expect(suggestExams(input)).rejects.toMatchObject({ status: 403 });
    m.generate.mockResolvedValueOnce({}).mockResolvedValue({ output: { recommendedExams: [] } });
    await expect(suggestExams(input)).rejects.toThrow("sugestão");
    expect(await suggestExams(input)).toEqual({ recommendedExams: [] });
    expect(m.generate.mock.calls[0][0].prompt).not.toContain(input.idToken);
  });
  it("confere App Check antes de analisar e exige empresa liberada", async () => {
    const input = { ...pdf, idToken: "token", appCheckToken: "check" };
    m.analyze.mockResolvedValue("analysis");
    expect(await analyzePgrPdf(input)).toBe("analysis");
    expect(m.check.mock.calls[0][0].headers.get("X-Firebase-AppCheck")).toBe("check");
    expect(m.check.mock.invocationCallOrder[0]).toBeLessThan(m.analyze.mock.invocationCallOrder[0]);
    m.action.mockResolvedValue({ role: "ENGINEER", servedCompanies: ["c"] });
    await expect(authorizeSst("token", "all", technicalRoles)).rejects.toMatchObject({
      status: 400,
    });
    await expect(authorizeSst("token", "x", technicalRoles)).rejects.toMatchObject({ status: 403 });
    expect(await authorizeSst("token", "c", technicalRoles)).toMatchObject({ role: "ENGINEER" });
  });
  it("recusa texto como anexo, normaliza as quebras de linha e verifica evidência textual", async () => {
    await expect(validateMedicalCertificate({ fileDataUri: "texto" })).rejects.toThrow("PDF");
    m.generate.mockResolvedValueOnce({
      output: {
        authenticity: "inconclusive",
        confidence: 0,
        extractedData: { patientName: " Ana\nExemplo  " },
        reasoning: "Pendente",
        redFlags: [],
      },
    });
    expect(
      (await validateMedicalCertificate({ fileDataUri: pdf.pdfDataUri })).extractedData.patientName
    ).toBe("Ana Exemplo");
    m.generate.mockResolvedValueOnce({
      output: { nomeCompleto: "Ana Exemplo", tipoDocumentoIdentificado: "CNH", cidade: "Teste" },
    });
    expect((await extractDocumentAutofillData("Nome: Ana Exemplo", "CNH")).cidade).toBe("Teste");
  });
  it("incorpora coordenadas consentidas e plataforma sem fabricar pessoas", async () => {
    m.generate.mockResolvedValueOnce({ output: { inspectionTitle: "Vistoria" } });
    expect(
      await analyzeFieldInspectionPhoto({
        imageBase64: "data:image/png;base64,AA==",
        gpsCoordinates: { latitude: 1, longitude: 2, accuracy: 12 },
        devicePlatform: "iOS",
      })
    ).toMatchObject({ gpsLocation: "1.00000, 2.00000 (±12m)", deviceSource: "iOS" });
    expect(m.generate.mock.calls[0][0].prompt[1].media.url).toContain("data:image");
    m.generate.mockResolvedValueOnce({ output: { companyName: "Empresa X" } });
    expect(
      (await runEsocialCrossAudit({ companyName: "Empresa X", employeesData: [{ name: "Teste" }] }))
        .companyName
    ).toBe("Empresa X");
  });
  it("normaliza CNPJ retornado pelo fluxo de prestador e recusa documentos ilegíveis", async () => {
    m.generate
      .mockResolvedValueOnce({ output: { cnpj: "12.345.678/0001-00" } })
      .mockResolvedValue({});
    expect(await m.flows.providerContractAnalysisFlow(pdf)).toEqual({ cnpj: "12345678000100" });
    await expect(m.flows.providerContractAnalysisFlow(pdf)).rejects.toThrow("ilegível");
  });
  it("sinaliza credencial inválida ao extrair mídia e preserva outras falhas", async () => {
    m.generate
      .mockRejectedValueOnce(Error("API key not valid"))
      .mockRejectedValueOnce(Error("offline"));
    await expect(processDataIntelligence({})).rejects.toThrow("chave de API");
    await expect(processDataIntelligence({})).rejects.toThrow("offline");
  });
  it.each([
    ["esocialAuditFlow", /relatório/],
    ["addressResolverFlow", /endereço/],
    ["safetyCopilotFlow", /análise/],
    ["realTimeFiscalFlow", /fiscal/],
    ["NAI_Nextcon_Flow", /proposta/],
    ["nai_Commercial_Elite_Flow", /proposta/],
    ["contractAnalysisFlow", /cláusulas/],
  ])("%s encaminha os dados ao prompt e rejeita resposta vazia", async (name, error) => {
    const input = name === "contractAnalysisFlow" ? pdf : { companyName: "Empresa fictícia" };
    const output = { summary: "Resposta simulada" };
    m.generate.mockResolvedValueOnce({ output }).mockResolvedValueOnce({});
    expect(await m.flows[name](input)).toEqual(output);
    expect(m.generate).toHaveBeenCalledWith(input);
    await expect(m.flows[name](input)).rejects.toThrow(error);
  });
  it.each([
    [predictiveHealthAnalyticsFlow, { topCidCodes: [], environmentalRisks: ["Ruído"] }, /saúde/],
    [esocialPreAuditFlow, { eventType: "S-2220" }, /eSocial/],
    [architectPgrData, { rawText: "teste" }, /arquitetar/],
    [analyzeFiscalScenario, { companyName: "Empresa" }, /fiscal/],
    [runComplianceAudit, { rawText: "teste" }, /conformidade/],
    [extractPpeSheetData, "Ficha de teste", /EPI/],
    [analyzeSafetyReport, { content: "Relatório" }, /parecer/],
    [extractEmployeesFromText, { rawText: "Teste" }, /válidos/],
    [
      processDataIntelligence,
      { contextType: "INCIDENT", mediaDataUri: "data:image/png;base64,AA==" },
      /mídia/,
    ],
  ])("recusa resposta vazia no fluxo %s", async (run, input, error) => {
    const output = { summary: "resposta de teste" };
    m.generate.mockResolvedValueOnce({ output }).mockResolvedValueOnce({});
    expect(await run(input)).toEqual(output);
    await expect(run(input)).rejects.toThrow(error);
  });
  it.each([enrichProviderData, riskMitigationPlanGenerator])(
    "repassa entrada do fluxo %s ao prompt",
    async (run) => {
      const input = { description: "Teste" };
      m.generate.mockResolvedValue({ output: { summary: "gerado" } });
      expect(await run(input)).toEqual({ summary: "gerado" });
      expect(m.generate).toHaveBeenCalledWith(input);
    }
  );
  it("limita o tempo de processamento de documentos e não preenche conclusões sem fonte", async () => {
    vi.useFakeTimers();
    m.generate.mockImplementation(() => new Promise(() => {}));
    const results = Promise.allSettled([
      m.flows.extractMedicalCertificateFlow("teste"),
      m.flows.documentClassifierFlow(pdf),
      m.flows.pcmsoAnalysisFlow(pdf),
      m.flows.ltcatAnalysisFlow(pdf),
      processAsoSchedulerKitRequest({}),
      m.flows.asoIngestionFlow({ asoContent: pdf.pdfDataUri }),
      extractDocumentAutofillData("Nome: Ana Exemplo"),
    ]);
    await vi.runAllTimersAsync();
    const list = await results;
    expect(list.slice(0, 6).map((r) => r.status)).toEqual(Array(6).fill("rejected"));
    expect(list.at(-1).value).toMatchObject({ scoreConfiabilidade: 0 });
    expect(m.generate).toHaveBeenCalledTimes(7);
  });
});
describe("Gateway e conhecimento normativo", () => {
  const req = {
    tenantId: "c",
    actorId: "u",
    flow: "sample",
    model: "test",
    schema: {},
    promptText: "Pergunta",
  };
  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GOOGLE_GENAI_API_KEY", "");
    m.model.mockReturnValue({ generateContent: m.content });
  });
  it("usa alternativa local sem credenciais somente quando disponível", async () => {
    await expect(executeAiGatewayCall(req)).rejects.toThrow("não configurada");
    expect(await executeAiGatewayCall(req, () => "local")).toMatchObject({
      output: "local",
      model: "FALLBACK_LOCAL",
      confidenceSource: "HEURISTIC",
    });
    expect(m.add).toHaveBeenCalledWith(
      expect.objectContaining({ status: "FALLBACK", tenantId: "c" })
    );
    expect(m.content).not.toHaveBeenCalled();
  });
  it("processa JSON e audita falha de interpretação sem depender do banco", async () => {
    vi.stubEnv("GEMINI_API_KEY", "fake");
    m.content
      .mockResolvedValueOnce({ response: { text: () => '{"ok":true}' } })
      .mockResolvedValue({ response: { text: () => "bad-json" } });
    m.add.mockRejectedValueOnce(Error("offline"));
    expect(await executeAiGatewayCall(req)).toMatchObject({
      output: { ok: true },
      confidenceSource: "MODEL",
    });
    expect(m.model.mock.calls[0][0].generationConfig.responseMimeType).toBe("application/json");
    await expect(executeAiGatewayCall(req)).rejects.toThrow(SyntaxError);
    expect(m.add).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ERROR" }));
    expect((await executeAiGatewayCall(req, () => "local")).output).toBe("local");
    m.content.mockRejectedValueOnce(Error("offline"));
    expect(await executeAiGatewayCall(req, () => "offline")).toMatchObject({
      output: "offline",
      model: "FALLBACK_LOCAL",
    });
  });
  it("prioriza a categoria, pontua siglas e palavras-chave e limita a cinco resultados", () => {
    expect(retrieveApplicableNorms("")).toEqual([]);
    const list = retrieveApplicableNorms("NR-35 NR-33 NR-12 ESCADA", ["RISCO_ELETRICO"]);
    expect(list).toHaveLength(5);
    expect(list.slice(0, 2).map((d) => d.source)).toEqual(["NR-10", "NR-10"]);
    expect(list[2].section).toBe("35.1.2");
  });
});
