// @vitest-environment node
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const mock = vi.hoisted(() => ({
  genkit: vi.fn(),
  vertex: vi.fn(),
  model: vi.fn(),
  google: { generate: vi.fn() },
  cloud: { generate: vi.fn() },
}));
vi.mock("genkit", () => ({ genkit: mock.genkit }));
vi.mock("@genkit-ai/google-genai", () => ({
  vertexAI: Object.assign(mock.vertex, { model: mock.model }),
}));
vi.mock("@/ai/genkit", () => ({ ai: mock.google }));
import { getPgrAi, getPgrAiConfiguration } from "./pgr-ai-provider";
beforeEach(() => {
  vi.clearAllMocks();
  for (const key of [
    "PGR_AI_PROVIDER",
    "GOOGLE_GENAI_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "K_SERVICE",
    "GEMINI_MODEL",
    "GOOGLE_CLOUD_PROJECT",
  ])
    vi.stubEnv(key, "");
  mock.genkit.mockReturnValue(mock.cloud);
});
afterEach(() => vi.unstubAllEnvs());
describe("IA do PGR no servidor", () => {
  it("retorna indisponível localmente sem credencial, em vez de simular IA", () => {
    expect(getPgrAi()).toBeNull();
    expect(mock.genkit).not.toHaveBeenCalled();
  });
  it("reutiliza o provedor configurado por chave no servidor", () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    expect(getPgrAi()).toBe(mock.google);
    expect(mock.vertex).not.toHaveBeenCalled();
  });
  it.each(["GOOGLE_GENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"])(
    "respeita Vertex explícito mesmo quando %s está presente",
    (key) => {
      vi.stubEnv("PGR_AI_PROVIDER", "vertex");
      vi.stubEnv(key, "synthetic-key-not-for-vertex");
      expect(getPgrAi()).toBe(mock.cloud);
      expect(getPgrAiConfiguration()).toMatchObject({
        provider: "vertex",
        authentication: "application_default",
        selection: "explicit",
        location: "global",
      });
      expect(JSON.stringify(getPgrAiConfiguration())).not.toContain("synthetic-key");
    }
  );
  it("usa a identidade de execução do App Hosting para Vertex sem arquivo de chave", () => {
    vi.stubEnv("K_SERVICE", "nai");
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "demo-nai-security");
    expect(getPgrAi()).toBe(mock.cloud);
    expect(mock.vertex).toHaveBeenCalledWith({
      projectId: "demo-nai-security",
      location: "global",
    });
    expect(mock.model).toHaveBeenCalledWith("gemini-3.8-flash");
  });
  it("permite desativar a geração sem perder a extração documental", () => {
    vi.stubEnv("PGR_AI_PROVIDER", "disabled");
    vi.stubEnv("K_SERVICE", "nai");
    vi.stubEnv("GEMINI_API_KEY", "synthetic-key");
    expect(getPgrAi()).toBeNull();
    expect(getPgrAiConfiguration()).toEqual({
      provider: "disabled",
      model: null,
      location: null,
      authentication: "none",
      selection: "explicit",
    });
  });
  it("preserva a seleção automática por chave mesmo no ambiente de execução", () => {
    vi.stubEnv("K_SERVICE", "synthetic-service");
    vi.stubEnv("GOOGLE_GENAI_API_KEY", "synthetic-key");
    vi.stubEnv("GEMINI_MODEL", "synthetic-model");
    expect(getPgrAi()).toBe(mock.google);
    expect(getPgrAiConfiguration()).toEqual({
      provider: "googleai",
      model: "synthetic-model",
      location: null,
      authentication: "api_key",
      selection: "automatic",
    });
    expect(mock.vertex).not.toHaveBeenCalled();
  });
  it("identifica indisponibilidade sem inventar credenciais ou configuração", () => {
    expect(getPgrAiConfiguration()).toEqual({
      provider: "unconfigured",
      model: null,
      location: null,
      authentication: "none",
      selection: "automatic",
    });
  });
});
