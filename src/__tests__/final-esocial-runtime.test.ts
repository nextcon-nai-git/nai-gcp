// @vitest-environment node
import { createHash } from "node:crypto";
import { XmlDocument, XmlElement, XmlEntityReference } from "libxml2-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ESOCIAL_EVENT_ELEMENTS, buildEsocialEventXml } from "@/services/esocial/events";
import { currentEventFixture } from "../../tests/fixtures/esocial/current-events";

// Pacote local sintético para simular falhas de instalação, sem gravar nos XSDs oficiais.
const runtime = vi.hoisted(() => ({
  readFile: vi.fn(),
  register: vi.fn(),
}));
vi.mock("node:fs/promises", () => ({ readFile: runtime.readFile }));
vi.mock("libxml2-wasm", async (original) => ({
  ...(await original<typeof import("libxml2-wasm")>()),
  xmlRegisterInputProvider: runtime.register,
}));

const xml =
  '<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtMonit/v_S_01_03_00"><evtMonit Id="ID1123456780000002026110109000000001"/></eSocial>';
const schema = Buffer.from('<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"/>');
const files = [
  ...Object.values(ESOCIAL_EVENT_ELEMENTS).map((name) => name + ".xsd"),
  "tipos.xsd",
  "xmldsig-core-schema.xsd",
].map((file) => ({
  file,
  bytes: schema.length,
  sha256: createHash("sha256").update(schema).digest("hex"),
}));

beforeEach(() => {
  vi.resetModules();
  runtime.readFile
    .mockReset()
    .mockImplementation(async (path: string) =>
      path.endsWith("provenance.json") ? JSON.stringify({ files }) : schema
    );
  runtime.register.mockReset().mockReturnValue(true);
});
afterEach(() => vi.restoreAllMocks());

describe("Inicialização do validador eSocial", () => {
  it("rejeita pacote divergente antes de registrar o provedor e retenta a inicialização após falha", async () => {
    const { validateEsocialXml } = await import("@/services/esocial/events");
    runtime.readFile.mockResolvedValueOnce(JSON.stringify({ files: files.slice(1) }));
    await expect(validateEsocialXml(xml)).rejects.toThrow("Integridade do pacote");
    expect(runtime.register).not.toHaveBeenCalled();

    runtime.register.mockReturnValueOnce(false);
    await expect(validateEsocialXml(xml)).rejects.toThrow("Validador XSD não inicializado");
    await expect(validateEsocialXml(xml)).rejects.toThrow("sem assinatura");
    expect(runtime.register).toHaveBeenCalledTimes(2);
  });

  it("recusa rascunho se o esquema não contiver a regra esperada de assinatura", async () => {
    const { validateEsocialXml } = await import("@/services/esocial/events");
    const parse = vi.spyOn(XmlDocument, "fromString");
    await expect(validateEsocialXml(xml, { allowUnsigned: true })).rejects.toThrow(
      "incompatível com o XSD"
    );
    // O documento de entrada foi lido. A compilação de um esquema inesperado não pode iniciar.
    expect(parse).toHaveBeenCalledOnce();
    expect(parse.mock.calls[0][0]).toBe(xml);
  });

  it("interrompe a validação se o leitor devolver um nó de referência a entidade", async () => {
    const { validateEsocialXml } = await import("@/services/esocial/events");
    vi.spyOn(XmlElement.prototype, "firstChild", "get").mockReturnValueOnce(
      Object.create(XmlEntityReference.prototype)
    );
    await expect(validateEsocialXml(xml, { allowUnsigned: true })).rejects.toThrow(
      "Tipo de nó não permitido"
    );
  });
});

it("identifica o campo inválido sem reproduzir o valor do CPF na mensagem de erro", () => {
  const draft = currentEventFixture("S2220");
  draft.ideVinculo.cpfTrab = "CPF-SINTETICO-PRIVADO";
  const serialize = () => buildEsocialEventXml(draft);
  expect(serialize).toThrow("ideVinculo.cpfTrab");
  expect(serialize).not.toThrow(draft.ideVinculo.cpfTrab);
  expect(runtime.readFile).not.toHaveBeenCalled();
});
