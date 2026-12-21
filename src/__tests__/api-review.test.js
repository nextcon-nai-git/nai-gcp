// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import * as review from "../app/api/pgr/agent-review/route";
import * as assistant from "../app/api/work-assistant/route";
import { GET as records } from "../app/api/pgr/records/route";
import { POST as agent } from "../app/api/ai-agents/route";
import { processarRelatorioSST as visit } from "../actions/sst-report-processor";
const { db, generate, load, ask, provider } = vi.hoisted(() => {
  const db = {
    get: vi.fn(),
    create: vi.fn(),
    set: vi.fn(),
    runTransaction: (fn) => fn(db),
    path: "demo",
  };
  for (const key of ["collection", "doc", "orderBy", "limit"]) db[key] = vi.fn().mockReturnThis();
  return { db, generate: vi.fn(), load: vi.fn(), ask: vi.fn(), provider: vi.fn() };
});
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../lib/auth/require-auth", () => ({
  requireAuth: async () => ({ uid: "user", role: "ADMIN" }),
}));
vi.mock("../lib/auth/ai-action", () => ({
  requireAiAction: async () => ({ uid: "user" }),
  DOCUMENT_AI_ROLES: ["ADMIN"],
}));
vi.mock("../lib/auth/require-pgr-access", () => ({
  requirePgrRole: vi.fn(),
  requirePgrCompany: vi.fn(),
  isPgrGlobalAdmin: () => true,
}));
vi.mock("../lib/auth/require-pgr-app-check", () => ({ requirePgrAppCheck: vi.fn() }));
vi.mock("../lib/pgr-save-plan", () => ({ assertPgrClientBinding: vi.fn() }));
vi.mock("../services/nai-import-review", () => ({ loadNaiImportForReview: load }));
vi.mock("../services/pgr-ai-provider", () => ({ getPgrAi: provider }));
vi.mock("../services/pgr-workspace", () => ({
  getPgrCompanies: vi.fn().mockRejectedValue(new Error("offline")),
}));
vi.mock("../services/work-assistant-openai", () => ({
  askWorkAssistant: ask,
  workAssistantConfigured: () => true,
}));
vi.mock("../services/work-source-read", () => ({ readWorkSources: vi.fn() }));
vi.mock("../services/operational-kits", () => ({ prepareKitBatch: vi.fn() }));
vi.mock("../ai/genkit", () => ({ ai: { generate } }));
vi.mock("../ai/flows/sesmt-agents-flow", () => ({ processSesmtAgentRequest: vi.fn() }));
const input = { companyId: "a", cardId: "a".repeat(64), role: "engenheiro_seguranca" };
const context = { ref: db, companyRef: db, analysis: { acoesCategorizadas: [] } };
const output = {
  resumo: "Exemplo",
  achados: [],
  checklist: [],
  encaminhamentos: [],
  limites: "Revisão",
};
const req = (body) =>
  new NextRequest("https://nai.test/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
const post = (data) => req(JSON.stringify(data));
const snap = (value) => ({ id: "id", exists: !!value, data: () => value });
beforeEach(() => {
  vi.clearAllMocks();
  db.get.mockReset().mockResolvedValue(snap({ name: "Empresa" }));
  provider.mockReturnValue({ generate });
  generate.mockReset().mockResolvedValue({ output });
  load.mockReset().mockResolvedValue(context);
});
afterEach(() => vi.useRealTimers());
it("suspende consulta se o documento mudou durante a leitura", async () => {
  load
    .mockResolvedValueOnce(context)
    .mockResolvedValueOnce({ ...context, ref: { path: "alterado" } });
  const query = new URLSearchParams(input).toString();
  expect((await review.GET(new NextRequest("https://nai.test/?" + query))).status).toBe(409);
  expect((await records(req())).status).toBe(503);
});
it("não inicia análise sem provedor ou durante outra revisão", async () => {
  provider.mockReturnValueOnce(null);
  expect((await review.POST(post(input))).status).toBe(503);
  db.get
    .mockResolvedValueOnce(snap({}))
    .mockResolvedValueOnce(snap({ busyUntil: Date.now() + 90000 }));
  expect((await review.POST(post(input))).status).toBe(429);
  expect(generate).not.toHaveBeenCalled();
});
it("cancela após o prazo e libera o agente sem criar revisão", async () => {
  vi.useFakeTimers();
  generate.mockImplementationOnce(() => new Promise(() => {}));
  const result = review.POST(post(input));
  await vi.advanceTimersByTimeAsync(61000);
  expect((await result).status).toBe(503);
  expect(generate.mock.calls[0][0].abortSignal.aborted).toBe(true);
  expect(db.set).toHaveBeenLastCalledWith({ busyUntil: 0 }, { merge: true });
  expect(db.create).not.toHaveBeenCalled();
});
it("confere novamente a empresa antes de gravar uma revisão", async () => {
  db.get
    .mockResolvedValueOnce(snap({}))
    .mockResolvedValueOnce(snap({}))
    .mockResolvedValueOnce(snap(null));
  expect((await review.POST(post(input))).status).toBe(400);
  expect(db.create).not.toHaveBeenCalled();
});
it.each(["inicial", "concorrente"])(
  "reutiliza o relatório idêntico %s sem duplicar a visita",
  async (phase) => {
    const data = {
      companyId: "a",
      title: "Visita",
      content: "Relato técnico de visita em unidade de teste.",
    };
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(["user", data.companyId, data.title, data.content]))
      .digest("hex");
    const aiAnalysis = {
      nivel_risco_geral: "Baixo",
      resumo_executivo: "Teste",
      acoes_imediatas_recomendadas: [],
    };
    db.get.mockResolvedValueOnce(snap({}));
    if (phase === "concorrente") db.get.mockResolvedValueOnce(snap(null));
    db.get.mockResolvedValueOnce(snap({ fingerprint, aiAnalysis }));
    generate.mockResolvedValueOnce({
      output: { ...aiAnalysis, resumo_executivo: "Outra análise" },
    });
    expect(await visit(data)).toMatchObject({ sucesso: true, analise: aiAnalysis });
    expect(db.create).not.toHaveBeenCalled();
  }
);
it("respeita limite de consultas e exige mensagem do usuário", async () => {
  const chat = (role) =>
    assistant.POST(
      post({ companyId: "x", action: "chat", messages: [{ role, content: "teste" }] })
    );
  expect(await (await assistant.GET(req())).json()).toEqual({ configured: true });
  expect((await agent(req("{"))).status).toBe(400);
  expect((await chat("assistant")).status).toBe(400);
  db.get
    .mockResolvedValueOnce(snap({}))
    .mockResolvedValueOnce(snap({ count: 10, startedAt: Date.now() }));
  expect((await chat("user")).status).toBe(429);
  expect(ask).not.toHaveBeenCalled();
});
it("monta contexto resumido sem dados extras de documentos ou tarefas", async () => {
  const page = {
    docs: [snap({ name: "Doc", title: "Tarefa", extra: "privado", description: "x".repeat(1200) })],
  };
  db.get
    .mockResolvedValueOnce(snap({}))
    .mockResolvedValueOnce(snap({}))
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page);
  ask.mockResolvedValueOnce({ answer: "ok", actions: [] });
  const result = await assistant.POST(
    post({ companyId: "x", action: "chat", messages: [{ role: "user", content: "teste" }] })
  );
  expect((await result.json()).proposalId).toBeNull();
  const data = ask.mock.calls[0][1];
  expect(data.documents).toEqual([{ id: "id", name: "Doc" }]);
  expect(data.tasks[0].instructions).toHaveLength(1000);
  expect(data.tasks[0]).not.toHaveProperty("extra");
});
