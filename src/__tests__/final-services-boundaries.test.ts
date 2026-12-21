// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { consultarTaxasEIndicesOficiais } from "@/actions/economic-rates";
import { consultarFeriadosNacionais } from "@/actions/holidays";
import { buildMaterializedAccessRecord } from "@/services/access-control/materialize-access";
import { writePrivate } from "@/services/private-json-store";

const providers = vi.hoisted(() => ({ telemetry: vi.fn(), storage: vi.fn() }));
vi.mock("@/lib/firebase-admin", () => ({ adminDb: {} }));
vi.mock("firebase-admin/storage", () => ({ getStorage: providers.storage }));
vi.mock("firebase-admin/firestore", () => ({ FieldValue: {} }));
vi.mock("genkit", () => ({ genkit: vi.fn() }));
vi.mock("@genkit-ai/google-genai", () => ({ googleAI: vi.fn() }));
vi.mock("@genkit-ai/firebase", () => ({ enableFirebaseTelemetry: providers.telemetry }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("habilita métricas no servidor sem registrar conteúdo dos documentos ou respostas", async () => {
  vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS", "synthetic.json");
  vi.stubEnv("NEXT_PHASE", undefined);
  vi.spyOn(console, "info").mockImplementation(() => {});
  providers.telemetry.mockResolvedValue(undefined);
  await import("@/ai/genkit");
  expect(providers.telemetry).toHaveBeenCalledExactlyOnceWith({
    disableLoggingInputAndOutput: true,
  });
});

it("evita retornar índices sem data de consulta válida", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => [{ nome: "Selic", valor: 10 }] })
  );
  vi.spyOn(Date.prototype, "toISOString")
    .mockReturnValueOnce("2026-01-01T12:00:00.000Z")
    .mockImplementationOnce(() => {
      throw new RangeError("Data indisponível");
    });
  await expect(consultarTaxasEIndicesOficiais()).resolves.toEqual({
    sucesso: false,
    mensagem: "Data indisponível",
  });
});

it("explica falha na data local se a fonte de feriados também estiver indisponível", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  vi.spyOn(Date, "UTC").mockImplementationOnce(() => {
    throw new Error();
  });
  await expect(consultarFeriadosNacionais(2026)).resolves.toEqual({
    sucesso: false,
    mensagem: "Erro ao calcular a lista de feriados nacionais.",
  });
});

it("mede o tamanho do acervo em bytes UTF-8 antes de acessar o armazenamento", async () => {
  const value = "á".repeat(8 * 1024 * 1024);
  await expect(writePrivate("unit.json", value, "1")).rejects.toMatchObject({ status: 413 });
  expect(providers.storage).not.toHaveBeenCalled();
});

it.each([
  ["GLOBAL", "e"],
  ["client", "a/b"],
])("recusa vínculo inválido %s / %s antes de gerar índice de acesso", (companyId, id) => {
  expect(() => buildMaterializedAccessRecord(companyId, { id })).toThrow(
    "Vínculo de acesso inválido"
  );
});

it("usa a última renovação válida de cada NR e aponta a primeira que vai expirar", () => {
  const record = buildMaterializedAccessRecord(
    "client",
    {
      id: "e",
      requiredNrs: ["NR10", "NR12", "NR35"],
      completedNrs: { NR10: "2026-02-10" },
      trainings: [
        { nr: "NR10", validUntil: "2026-10-10" },
        { nr: "NR12", validUntil: "2026-09-01" },
        { nr: "NR35", validUntil: "2025-12-05" },
        { nr: "NR35", validUntil: "2026-02-31" },
        { nr: "NR23", validUntil: "2026-01-10" },
        null,
      ],
    },
    new Date("2026-01-02T12:00:00Z")
  );
  expect(record.trainingValidUntil).toBe("2026-09-01");
  expect(record.missingNrs).toEqual(["NR35"]);
});
