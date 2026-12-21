// @vitest-environment node
import { afterEach, beforeEach, it, vi, expect } from "vitest";
import { extractBalancePdf } from "../services/financial-balance-pdf";
import { readPgrPdfPages } from "../services/pgr-pdf-text";
import {
  saveSupplier,
  uploadSupplierDocument,
  downloadSupplierDocument,
} from "../services/supplier-qualification";
import { readPrivate, writePrivate } from "../services/private-json-store";
import { saveEsocialArtifact, readEsocialArtifact } from "../services/esocial/artifacts";
import { esocialFailure } from "../services/esocial/http";
import { EsocialXmlValidationError } from "../services/esocial/events";
import { EsocialXmlService } from "../services/esocial/xml-generator";
import { EsocialXmlBuilder } from "../services/esocial/xml-builder";
const m = vi.hoisted(() => ({
  getDocument: vi.fn(),
  parse: vi.fn(),
  save: vi.fn(),
  download: vi.fn(),
  getMetadata: vi.fn(),
}));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({ getDocument: m.getDocument }));
vi.mock("../lib/financial/balance", () => ({ parseBalancePages: m.parse }));
vi.mock("../lib/firebase-admin", () => ({ adminDb: {} }));
vi.mock("firebase-admin/storage", () => ({
  getStorage: () => ({ bucket: () => ({ file: () => m }) }),
}));
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.useRealTimers());
const bytes = Buffer.from("%PDF-example");
it("extrai somente texto e coordenadas do balanço, libera página e respeita limites", async () => {
  const page = { getTextContent: vi.fn(), cleanup: vi.fn() };
  const pdf = { numPages: 1, getPage: () => page };
  const destroy = vi.fn();
  m.getDocument.mockReturnValue({ promise: Promise.resolve(pdf), destroy });
  page.getTextContent.mockResolvedValue({
    items: [{}, { str: "Receita", transform: [1, 0, 0, 1, 12, 22] }],
  });
  await extractBalancePdf(bytes);
  expect(m.parse).toHaveBeenCalledWith([[{ text: "Receita", x: 12, y: 22 }]]);
  expect(page.cleanup).toHaveBeenCalledOnce();
  pdf.numPages = 301;
  await expect(extractBalancePdf(bytes)).rejects.toThrow("20 páginas");
  await expect(readPgrPdfPages(bytes)).rejects.toThrow("300 páginas");
  pdf.numPages = 1;
  page.getTextContent.mockResolvedValue({ items: [{ str: "x".repeat(1000001), transform: [] }] });
  await expect(readPgrPdfPages(bytes)).rejects.toThrow("texto acima");
  expect(destroy).toHaveBeenCalledTimes(4);
});
it.each([extractBalancePdf, readPgrPdfPages])(
  "cancela leitura travada com tempo limitado em %s",
  async (run) => {
    vi.useFakeTimers();
    let reject;
    const promise = new Promise((_, fail) => {
      reject = fail;
    });
    const destroy = vi.fn(() => reject(Error("aborted")));
    m.getDocument.mockReturnValue({ promise, destroy });
    const result = expect(run(bytes)).rejects.toThrow("aborted");
    await vi.waitFor(() => expect(m.getDocument).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(46000);
    await result;
    expect(destroy).toHaveBeenCalled();
  }
);
it("exige integridade e geração estável para objetos privados", async () => {
  const read = () => readPrivate("path", {}, () => ({}));
  m.getMetadata
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce([{}])
    .mockResolvedValue([{ generation: 1 }]);
  await expect(read()).rejects.toThrow("offline");
  await expect(read()).rejects.toThrow("metadata");
  m.download
    .mockRejectedValueOnce({ code: 404 })
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue([{ length: 17 * 1024 * 1024 }]);
  await expect(read()).rejects.toMatchObject({ status: 409 });
  await expect(read()).rejects.toThrow("offline");
  await expect(read()).rejects.toMatchObject({ status: 413 });
  m.save.mockRejectedValue(Error("offline"));
  await expect(writePrivate("path", {}, "1")).rejects.toThrow("offline");
});
it("rejeita referência de outra empresa e bytes alterados com o mesmo tamanho", async () => {
  await expect(saveEsocialArtifact("c", "d", "signed", "")).rejects.toMatchObject({ status: 400 });
  const artifact = await saveEsocialArtifact("c", "d", "signed", "<a/>");
  await expect(readEsocialArtifact("x", "d", "signed", artifact)).rejects.toMatchObject({
    status: 409,
  });
  m.getMetadata.mockResolvedValue([{ size: 4 }]);
  m.download.mockResolvedValue([Buffer.from("<b/>")]);
  await expect(readEsocialArtifact("c", "d", "signed", artifact)).rejects.toThrow("Integridade");
});
it("não vaza dados do XML em mensagens de validação", async () => {
  for (const [input, pattern] of [
    ["ASO", /identidade/],
    ["Exclusão", /recibo/],
    ["empregador", /S-1000/],
    ["CPF", /matrícula/],
    ["Dados eSocial incompletos ou inválidos. payload.unknown: campo", /dados da operação/],
  ]) {
    const result = await esocialFailure(new EsocialXmlValidationError(input + " sigiloso")).json();
    expect(result.error).toMatch(pattern);
    expect(result.error).not.toContain("sigiloso");
  }
  for (const draft of [
    EsocialXmlBuilder.buildEvent,
    EsocialXmlService.generateS2221,
    EsocialXmlService.generateS2230,
    EsocialXmlService.generateS3000,
  ]) {
    expect(() => draft({})).toThrow(EsocialXmlValidationError);
  }
});
it("permite retomar envio de fornecedor somente com bytes idênticos", async () => {
  const provider = { role: "PROVIDER", uid: "user" },
    admin = { role: "SUPER_ADMIN", uid: "admin" };
  let book;
  m.getMetadata.mockImplementation(async () => {
    if (!book) throw { code: 404 };
    return [{ generation: "1" }];
  });
  m.download.mockImplementation(async () => [Buffer.from(book)]);
  m.save.mockImplementation(async (data) => {
    if (typeof data === "string") book = data;
    else throw { code: 412 };
  });
  const applicationId = crypto.randomUUID(),
    requirementId = crypto.randomUUID();
  await expect(saveSupplier(provider, {})).rejects.toMatchObject({ status: 400 });
  const first = await saveSupplier(provider, {
    action: "create",
    requestId: applicationId,
    expectedVersion: 0,
    profile: {
      name: "Fornecedor",
      document: "12345678000100",
      email: "test@example.test",
      phone: "",
      services: "Consulta",
      city: "Cidade",
    },
  });
  const info = {
    applicationId,
    requirementId,
    requestId: crypto.randomUUID(),
    expectedVersion: first.applications[0].version,
    name: "teste.pdf",
    mime: "application/pdf",
    expires: null,
  };
  await expect(uploadSupplierDocument(provider, info, bytes)).rejects.toThrow("Requisito");
  const edited = await saveSupplier(admin, {
    action: "requirements",
    id: applicationId,
    reason: "Documento obrigatório",
    expectedVersion: info.expectedVersion,
    requestId: crypto.randomUUID(),
    requirements: [{ id: requirementId, label: "Comprovante", required: true }],
  });
  info.expectedVersion = edited.applications[0].version;
  await expect(uploadSupplierDocument(provider, info, bytes)).rejects.toThrow("conflitante");
  m.download.mockResolvedValueOnce([Buffer.from(book)]).mockResolvedValueOnce([bytes]);
  await uploadSupplierDocument(provider, info, bytes);
  await expect(downloadSupplierDocument(provider, applicationId, info.requestId)).rejects.toThrow(
    "integridade"
  );
});
