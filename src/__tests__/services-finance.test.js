// @vitest-environment node
import { it, beforeEach, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  getProductionBook,
  productionCompanies,
  readProductionSource,
  saveProductionCommand,
} from "../services/production-central";
import { getFinanceBook, saveFinanceCommand } from "../services/financial-operations";
import { withProductionFinanceLock } from "../services/financial-production-lock";
import {
  listFinancialActions,
  importFinancialActions,
  updateFinancialAction,
} from "../services/financial-actions";
import { readReport } from "../services/financial-reports";
import { readBalance } from "../services/financial-balance";
import { actionImportFixture } from "../../tests/fixtures/financial-actions";
const m = vi.hoisted(() => ({
  get: vi.fn(),
  file: vi.fn(),
  getFiles: vi.fn(),
  getMetadata: vi.fn(),
  download: vi.fn(),
  save: vi.fn(),
  verify: vi.fn(),
}));
vi.mock("../lib/firebase-admin", () => ({
  adminDb: { collection: () => ({ limit: () => ({ get: m.get }), doc: () => ({ get: m.get }) }) },
}));
vi.mock("firebase-admin/storage", () => ({
  getStorage: () => ({ bucket: () => ({ file: m.file, getFiles: m.getFiles }) }),
}));
vi.mock("../services/omie-financial", () => ({ verifyOmieTitleReference: m.verify }));
const admin = { uid: "admin", role: "SUPER_ADMIN" };
const files = new Map();
beforeEach(() => {
  vi.resetAllMocks();
  files.clear();
  m.file.mockImplementation((name) => ({
    name,
    getMetadata: async () => {
      if (!files.has(name)) throw { code: 404 };
      return [{ generation: "1" }];
    },
    download: async () => [Buffer.from(files.get(name))],
    save: async (data) => files.set(name, data),
  }));
  m.getFiles.mockImplementation(async () => [[...files.keys()].map((name) => ({ name })), {}]);
});
it("limita empresas, exclui inativas e normaliza a identificação", async () => {
  m.get.mockResolvedValueOnce({ size: 1001 }).mockResolvedValueOnce({
    size: 2,
    docs: [
      { id: "ok", data: () => ({ active: true, razaoSocial: "Nome", cnpj: "11.222.333/0001-81" }) },
      { id: "x", data: () => ({ active: true, isDeleted: true }) },
    ],
  });
  await expect(productionCompanies(admin)).rejects.toMatchObject({ status: 422 });
  expect(await productionCompanies(admin)).toEqual([
    { id: "ok", name: "Nome", cnpj: "11222333000181" },
  ]);
});
it("não confunde falhas de metadados ou de geração com saldo vazio", async () => {
  m.file.mockReturnValue(m);
  for (const read of [getFinanceBook, getProductionBook]) {
    m.getMetadata
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValueOnce([{ generation: "x" }])
      .mockResolvedValueOnce([{ generation: "1" }]);
    m.download.mockRejectedValueOnce({ code: 404 });
    await expect(read(admin)).rejects.toThrow("offline");
    await expect(read(admin)).rejects.toThrow("metadata");
    await expect(read(admin)).rejects.toMatchObject({ status: 409 });
  }
  const hash = "b".repeat(64);
  m.getMetadata.mockResolvedValue([{ generation: "1", size: 12 }]);
  await expect(
    readProductionSource(admin, {
      sha256: hash,
      storagePath: "internos_nextcon/contract-sources/" + hash,
      generation: "1",
      sizeBytes: 12,
    })
  ).rejects.toThrow("divergente");
  for (const read of [readReport, readBalance]) {
    m.download.mockRejectedValueOnce({ code: 404 }).mockRejectedValueOnce(Error("offline"));
    await expect(read(admin, hash)).rejects.toMatchObject({ status: 404 });
    await expect(read(admin, hash)).rejects.toThrow("offline");
  }
});
it("não toma ou libera travas alheias após perda de concorrência", async () => {
  m.file.mockReturnValue(m);
  const write = vi.fn();
  m.save.mockRejectedValue({ code: 412 });
  for (const code of [404, 500]) {
    m.getMetadata.mockRejectedValueOnce({ code });
    await expect(withProductionFinanceLock("id", write)).rejects.toMatchObject(
      code === 404 ? { status: 409 } : { code }
    );
  }
  m.getMetadata.mockResolvedValue([{ generation: "1", timeCreated: "2020-01-01T00:00:00Z" }]);
  await expect(withProductionFinanceLock("id", write)).rejects.toMatchObject({ status: 409 });
  m.save.mockRejectedValueOnce({ code: 412 }).mockRejectedValueOnce(Error("offline"));
  await expect(withProductionFinanceLock("id", write)).rejects.toThrow("offline");
  expect(write).not.toHaveBeenCalled();
});
it("exige validação da referência e preserva a separação entre criador e aprovador", async () => {
  const data = {
    kind: "payable",
    party: "Clínica",
    description: "Serviço",
    amountCents: 10000,
    competence: "2026-11",
    dueDate: "2026-11-22",
    category: "Exames",
    center: "SST",
    contractId: null,
    sourceKey: "source",
    externalReference: "123",
    evidence: "Nota fiscal",
  };
  const create = () => ({ action: "title", requestId: randomUUID(), expectedVersion: 0, data });
  const first = await saveFinanceCommand(admin, create());
  expect(m.verify).toHaveBeenCalledOnce();
  const id = first.titles[0].id;
  const send = (actor, status, version) =>
    saveFinanceCommand(actor, {
      action: "review",
      status,
      id,
      requestId: randomUUID(),
      expectedVersion: version,
      reason: "Nota conferida",
    });
  const second = await send(admin, "submitted", first.version);
  const approved = await send({ ...admin, uid: "other" }, "approved", second.version);
  expect(approved.titles[0].status).toBe("approved");
  const reference = () =>
    saveFinanceCommand(admin, {
      action: "reference",
      id,
      expectedVersion: approved.version,
      requestId: randomUUID(),
      reference: "999",
      reason: "Conferido",
    });
  expect((await reference()).titles[0].externalReference).toBe("999");
  await expect(
    saveFinanceCommand(admin, {
      ...create(),
      expectedVersion: approved.version + 1,
      data: {
        ...data,
        sourceKey: "other",
        description: "Outro",
        amountCents: 13000,
        externalReference: "999",
      },
    })
  ).rejects.toThrow("referência Omie");
});
it("propaga falhas de gravação e exige confirmação da central", async () => {
  m.get.mockResolvedValue({
    data: () => ({ active: true, cnpj: "11222333000181", name: "Cliente" }),
  });
  m.file.mockReturnValue(m);
  m.getMetadata.mockRejectedValue({ code: 404 });
  m.save.mockRejectedValueOnce(Error("offline")).mockRejectedValueOnce(Error("offline"));
  const request = {
    action: "create",
    requestId: randomUUID(),
    expectedVersion: 0,
    recordId: "record1",
    companyId: "company1",
    cnpj: "11222333000181",
    name: "Serviço",
    owner: "Gestora",
    terms: {
      scope: "Serviço aprovado",
      units: "Unidade A",
      deliverables: "Relatório",
      valueCents: 10000,
      startsOn: "2026-10-01",
      endsOn: "",
      paymentTerms: "Mensal",
      recurring: true,
    },
    document: null,
    effectiveOn: "2026-10-01",
    evidence: "Conferência do cliente",
    reviewed: true,
  };
  await expect(
    saveFinanceCommand(admin, {
      action: "account",
      requestId: randomUUID(),
      name: "Banco",
      expectedVersion: 0,
    })
  ).rejects.toThrow("offline");
  await expect(saveProductionCommand(admin, request)).rejects.toThrow("offline");
  await expect(saveProductionCommand(admin, request)).rejects.toMatchObject({ status: 503 });
});
it("verifica identificadores internos e ordena lotes de ações antes de exibir", async () => {
  await expect(importFinancialActions(admin, {})).rejects.toMatchObject({ status: 400 });
  await importFinancialActions(admin, actionImportFixture);
  await importFinancialActions(admin, {
    ...actionImportFixture,
    idempotencyKey: "other-review-123",
  });
  expect((await listFinancialActions(admin)).batches).toHaveLength(2);
  const key = [...files.keys()][0],
    batch = JSON.parse(files.get(key));
  batch.id = "f".repeat(64);
  files.set(key, JSON.stringify(batch));
  await expect(listFinancialActions(admin)).rejects.toThrow("Invalid financial action");
  m.file.mockReturnValue(m);
  m.getMetadata.mockRejectedValueOnce({ code: 404 });
  await expect(listFinancialActions(admin)).rejects.toMatchObject({ status: 404 });
  await expect(updateFinancialAction(admin, {})).rejects.toMatchObject({ status: 400 });
});
