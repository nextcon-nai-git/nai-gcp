// @vitest-environment node
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { gerarOrcamentoComNai as quote } from "../actions/nai-quote";
import { askSesmtAgentAction as ask } from "../actions/sesmt-agents-actions";
import {
  getAsoRequestsAction as queue,
  runAsoOrchestratorAnalysisAction as analyze,
} from "../actions/aso-scheduler-actions";
const { ai, db, auth } = vi.hoisted(() => ({
  ai: vi.fn(async () => ({ result: "ok" })),
  auth: vi.fn(async () => ({ uid: "demo", role: "ADMIN" })),
  db: {
    collection: vi.fn().mockReturnThis(),
    doc: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    startAfter: vi.fn().mockReturnThis(),
    get: vi.fn(),
  },
}));
vi.mock("../lib/auth/ai-action", () => ({
  requireAiAction: vi.fn(),
  FINANCIAL_AI_ROLES: ["ADMIN"],
}));
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: auth }));
vi.mock("../lib/agent-access-control", () => ({
  getAllowedAgentsForUser: () => ({ allowedRoles: ["TST"] }),
}));
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../lib/auth/claims", () => ({ parseClaims: (p) => p }));
vi.mock("../lib/integrations/rd-aso-request", () => ({ canManageRdAso: () => false }));
vi.mock("../ai/flows/nai-quote-flow", () => ({ generateNaiQuote: ai }));
vi.mock("../ai/flows/sesmt-agents-flow", () => ({ processSesmtAgentRequest: ai }));
vi.mock("../ai/flows/aso-scheduler-system-flow", () => ({ processAsoSystemOrchestration: ai }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
it("valida papel e mensagem antes de pedir resposta ao SESMT", async () => {
  expect((await ask("outro", "teste")).error).toContain("autorizado");
  expect((await ask("TST", " ")).error).toContain("pergunta");
  expect(ai).not.toHaveBeenCalled();
  expect(await ask("TST", "teste")).toEqual({ success: true, data: { result: "ok" } });
  ai.mockRejectedValueOnce(new Error("offline"));
  expect((await ask("TST", "teste")).success).toBe(false);
});
it("não expõe os detalhes técnicos de uma falha de orçamento", async () => {
  expect(await quote({})).toEqual({ sucesso: true, orcamento: { result: "ok" } });
  ai.mockRejectedValueOnce(new Error("interno"));
  const result = await quote({});
  expect(result.sucesso).toBe(false);
  expect(result.mensagem).not.toContain("interno");
});
it("bloqueia convidados antes de analisar um ASO", async () => {
  auth.mockResolvedValueOnce({ role: "GUEST" });
  expect((await analyze("exemplo")).success).toBe(false);
  expect(ai).not.toHaveBeenCalled();
  expect((await analyze("exemplo")).success).toBe(true);
});
it("pagina a fila acima de 500 registros", async () => {
  const doc = { data: () => ({ createdAt: "2026-02-01" }) };
  db.get
    .mockResolvedValueOnce({ docs: Array(500).fill(doc) })
    .mockResolvedValueOnce({ docs: [{ data: () => ({ createdAt: "2026-01-01" }) }] });
  const result = await queue();
  expect(result.data).toHaveLength(501);
  expect(result.data[500].createdAt).toBe("2026-01-01");
  expect(db.startAfter).toHaveBeenCalledWith(doc);
});
