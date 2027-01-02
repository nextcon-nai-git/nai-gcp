// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { AuthError } from "@/lib/auth/errors";
import { operationsAgents } from "@/lib/operations-agents";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  app: vi.fn(),
  finance: vi.fn(),
  operations: vi.fn(),
  technical: vi.fn(),
  public: vi.fn(),
  generate: vi.fn(),
  engine: vi.fn(),
  logs: vi.fn(),
  data: new Map<string, Record<string, unknown>>(),
}));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: m.auth }));
vi.mock("@/lib/auth/require-pgr-app-check", () => ({ requirePgrAppCheck: m.app }));
vi.mock("@/services/agent-finance", () => ({ financeEvidence: m.finance }));
vi.mock("@/services/agent-operations", () => ({ operationsEvidence: m.operations }));
vi.mock("@/services/agent-inspections", () => ({ inspectionEvidence: m.technical }));
vi.mock("@/services/agent-public", () => ({
  tenderEvidence: m.public,
  marketEvidence: m.public,
  developerEvidence: m.public,
}));
vi.mock("@/services/pgr-ai-provider", () => ({
  getPgrAi: m.engine,
  getPgrAiConfiguration: () => ({ model: "synthetic", provider: "vertex" }),
}));
vi.mock("@/lib/firebase-admin", () => {
  const ref = (path: string) => ({
    collection: (id: string) => ref(path + "/" + id),
    doc: (id: string) => ref(path + "/" + id),
    path,
    data: () => m.data.get(path),
    create: m.logs,
  });
  const tx = {
    get: async (entry: unknown) => entry,
    set: (entry: { path: string }, data: Record<string, unknown>, opts?: { merge: boolean }) => {
      m.data.set(
        entry.path,
        opts?.merge
          ? { ...m.data.get(entry.path), ...structuredClone(data) }
          : structuredClone(data)
      );
    },
  };
  return {
    adminDb: {
      ...ref(""),
      runTransaction: async (fn: (value: typeof tx) => unknown) => fn(tx),
      getAll: async (...refs: unknown[]) => refs,
    },
  };
});
import { POST } from "./route";
const id = "auditor-financeiro";
const user = { uid: "example", role: "ADMIN", tenantId: null };
const invoke = (body: unknown) =>
  POST(
    new NextRequest("https://nai.test/api/ai-agents/operations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
beforeEach(() => {
  vi.resetAllMocks();
  m.data.clear();
  m.auth.mockResolvedValue(user);
  for (const fn of [m.finance, m.operations, m.technical, m.public])
    fn.mockImplementation(async () => ({
      facts: ["Dez registros de teste."],
      source: "Base de teste",
      href: "/production",
    }));
  m.engine.mockReturnValue({ generate: m.generate });
  m.generate.mockResolvedValue({
    output: { summary: "Minuta de teste", actions: ["Validar o lote"], gaps: [] },
  });
});
afterEach(() => vi.useRealTimers());

it("executa os vinte agentes na ordem, habilita revisão cruzada e não repete as inferências do dia", async () => {
  expect(operationsAgents).toHaveLength(20);
  expect(new Set(operationsAgents.map((a) => a.id)).size).toBe(20);
  expect(operationsAgents.map((a) => a.priority)).toEqual([
    1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5, 6, 6, 6, 7, 7, 7,
  ]);
  for (const agent of operationsAgents) {
    const response = await invoke({ id: agent.id, daily: true });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const { report } = await response.json();
    expect(report).toMatchObject({
      id: agent.id,
      model: "vertex · synthetic",
      status: "analisado",
    });
    expect(report.reviewer).toBeTruthy();
    expect(m.generate.mock.lastCall?.[0].system).toContain(agent.name);
    const data = JSON.parse(m.generate.mock.lastCall?.[0].prompt[0].text);
    expect(data.minutasDaRodada).toHaveLength(
      agent.id === "auditor-qualidade" ? 18 : agent.id === "diretor-executivo" ? 19 : 0
    );
    expect((await (await invoke({ id: agent.id, daily: true })).json()).report.traceId).toBe(
      report.traceId
    );
  }
  expect(m.finance).toHaveBeenCalledTimes(3);
  expect(m.technical).toHaveBeenCalledTimes(3);
  expect(m.operations).toHaveBeenCalledTimes(11);
  expect(m.public).toHaveBeenCalledTimes(4);
  expect(m.generate).toHaveBeenCalledTimes(20);
  expect(m.logs).toHaveBeenCalledTimes(20);
});

it("separa o operador, a consulta individual e a virada do dia em Brasília", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-01T02:59:59Z"));
  const first = await (await invoke({ id, daily: true })).json();
  const same = await (await invoke({ id, daily: true })).json();
  expect(same).toEqual(first);
  await invoke({ id, context: "relato-isolado" });
  expect(JSON.stringify([...m.data])).not.toContain("relato-isolado");
  expect(JSON.stringify(m.logs.mock.calls)).not.toContain("relato-isolado");
  vi.setSystemTime(new Date("2026-10-01T03:00:01Z"));
  await invoke({ id, daily: true });
  m.auth.mockResolvedValue({ ...user, uid: "outro" });
  await invoke({ id, daily: true });
  await invoke({ id, round: true });
  expect(m.generate).toHaveBeenCalledTimes(5);
});

it.each([
  { role: "ADMIN", tenantId: "outro" },
  { role: "CLIENT_ADMIN" },
  { role: "SCOPED_PROVIDER" },
  { role: "DOCTOR" },
  { role: "OPERATIONS" },
])("nega perfil fora da administração global %s", async (profile) => {
  m.auth.mockResolvedValue({ ...user, ...profile });
  expect((await invoke({ id })).status).toBe(403);
  expect(m.data.size).toBe(0);
  expect(m.finance).not.toHaveBeenCalled();
});
it("revalida o operador após a geração e limpa a reserva se o acesso mudar", async () => {
  m.auth.mockResolvedValueOnce(user).mockResolvedValueOnce({ ...user, uid: "changed" });
  expect((await invoke({ id, daily: true })).status).toBe(403);
  expect(m.logs).not.toHaveBeenCalled();
  expect((await invoke({ id, daily: true })).status).toBe(200);
});
it("aplica sessão e App Check antes da leitura", async () => {
  m.auth.mockRejectedValueOnce(new AuthError("Expirado", 401));
  expect((await invoke({})).status).toBe(401);
  m.app.mockRejectedValueOnce(new AuthError("Inválido", 403));
  expect((await invoke({})).status).toBe(403);
  expect(m.generate).not.toHaveBeenCalled();
});
it.each([
  { id: "constructor" },
  { id: "__proto__" },
  { id, context: "x".repeat(8001) },
  { id, context: "ana@example.org" },
  { id, context: "123.456.789-00" },
  { id, role: "ADMIN" },
  { id, daily: true, round: true },
  { id, daily: true, context: "não misturar" },
  { id, round: true, context: "mistura" },
  { id, images: ["data:image/jpeg;base64,/9j/"], mediaAuthorized: true },
  { id: "inspetor-virtual", images: ["data:image/jpeg;base64,/9j/"] },
  { id: "inspetor-virtual", images: ["data:image/jpeg;base64,/9j/"], mediaAuthorized: true },
])("rejeita conteúdo inválido ou fora de escopo %s", async (data) => {
  expect((await invoke(data)).status).toBe(400);
  expect(m.generate).not.toHaveBeenCalled();
});
it("limita os bytes recebidos e a frequência por operador", async () => {
  expect((await invoke({ id, context: "x".repeat(1800000) })).status).toBe(413);
  for (let i = 0; i < 30; i++) expect((await invoke({ id })).status).toBe(200);
  expect((await invoke({ id })).status).toBe(429);
});
it("normaliza quadros autorizados, remove metadados e isola imagens da rodada", async () => {
  const original = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "white" },
  })
    .withMetadata()
    .jpeg()
    .toBuffer();
  const frame = "data:image/jpeg;base64," + original.toString("base64");
  const r = await invoke({ id: "inspetor-virtual", images: [frame], mediaAuthorized: true });
  expect(r.status).toBe(200);
  expect(m.technical).not.toHaveBeenCalled();
  const sent = m.generate.mock.calls[0][0].prompt[1].media.url;
  expect((await sharp(Buffer.from(sent.split(",")[1], "base64")).metadata()).exif).toBeUndefined();
  expect(JSON.stringify([...m.data])).not.toContain("image/jpeg");
  expect(JSON.stringify(m.logs.mock.calls)).not.toContain("image/jpeg");
});
it("não inventa análise na ausência de dados ou de autorização do modelo", async () => {
  m.finance.mockResolvedValueOnce({ facts: [], source: "Sem registros", href: "/production" });
  expect((await (await invoke({ id })).json()).report.status).toBe("pendente");
  expect(m.generate).not.toHaveBeenCalled();
  m.generate.mockRejectedValueOnce(new Error("PERMISSION_DENIED confidential"));
  const result = await (await invoke({ id })).json();
  expect(result.report).toMatchObject({ status: "parcial", facts: ["Dez registros de teste."] });
  expect(JSON.stringify(result)).not.toContain("confidential");
  m.generate.mockResolvedValueOnce({ output: { summary: "Incompleto" } });
  expect((await (await invoke({ id })).json()).report.status).toBe("parcial");
  m.engine.mockReturnValueOnce(null);
  expect(
    (await (await invoke({ id: "inspetor-virtual", context: "Relato" })).json()).report.status
  ).toBe("pendente");
});
it("isola a falha de uma fonte e não exibe diagnósticos do provedor", async () => {
  m.operations.mockRejectedValue(new Error("informação privada"));
  const partial = await (await invoke({ id: "cacador-clientes" })).json();
  expect(partial.report.status).toBe("parcial");
  expect(JSON.stringify(partial)).not.toContain("privada");
  expect((await (await invoke({ id: "auditor-asos" })).json()).report.status).toBe("pendente");
});
it("evita duas execuções simultâneas do mesmo agente e libera a reserva ao falhar a auditoria", async () => {
  let resolve!: () => void;
  const wait = new Promise<void>((ok) => {
    resolve = ok;
  });
  m.finance.mockImplementationOnce(async () => {
    await wait;
    return { source: "teste", facts: [], href: "/production" };
  });
  const first = invoke({ id, daily: true });
  await vi.waitFor(() => expect(m.finance).toHaveBeenCalledOnce());
  expect((await invoke({ id, daily: true })).status).toBe(409);
  m.logs.mockRejectedValueOnce(new Error("confidencial"));
  resolve();
  expect((await first).status).toBe(503);
  expect((await invoke({ id, daily: true })).status).toBe(200);
});

it.each([
  ["auditor-qualidade", 18],
  ["diretor-executivo", 19],
] as const)(
  "sinaliza cobertura incompleta de %s mesmo com minuta válida",
  async (reviewer, expected) => {
    await invoke({ id, daily: true });
    const { report } = await (await invoke({ id: reviewer, daily: true })).json();
    expect(report.status).toBe("parcial");
    expect(report.gaps.join(" ")).toContain(`1 de ${expected}`);
    expect(JSON.parse(m.generate.mock.lastCall?.[0].prompt[0].text).recorteParcial).toBe(true);
    expect((await (await invoke({ id: reviewer })).json()).report.status).toBe("analisado");
  }
);
it("avisa quando há relatórios mas a esteira de ASOs não tem dados", async () => {
  await invoke({ id, daily: true });
  m.operations.mockResolvedValueOnce({ facts: [], source: "Esteira vazia", href: "/" });
  const { report } = await (await invoke({ id: "auditor-qualidade", round: true })).json();
  expect(report.status).toBe("parcial");
  expect(report.gaps.join(" ")).toContain("Sem indicadores diretos");
});
it("mantém a pendência se não há fonte nem relatórios", async () => {
  m.operations.mockResolvedValueOnce({ facts: [], source: "Sem dados", href: "/" });
  const { report } = await (await invoke({ id: "diretor-executivo", daily: true })).json();
  expect(report.status).toBe("pendente");
  expect(report.gaps.join(" ")).toContain("0 de 19");
  expect(m.generate).not.toHaveBeenCalled();
});
