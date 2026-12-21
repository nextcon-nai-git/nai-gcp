import { describe, it, expect, vi } from "vitest";
import { pgrRequestHeaders } from "../lib/pgr-request-headers";
import { assertPgrClientBinding } from "../lib/pgr-save-plan";
import { suggestedPgrCompany } from "../lib/pgr-schema";
import { naiDocumentAnalysisPrompt } from "../lib/pgr-agent-prompts";
import { parsePgrDocumentPages } from "../lib/pgr-document-parser";
import { readPgrRiskTable } from "../lib/pgr-risk-table";

vi.mock("firebase/app", () => ({ getApp: () => ({}) }));
vi.mock("../firebase/app-check", () => ({ getNaiAppCheckToken: async () => "app" }));

describe("PGR — autenticação e identificação da empresa", () => {
  it("inclui credenciais de usuário, aplicativo e tipo de corpo na requisição JSON", async () => {
    const user = { getIdToken: async () => "local" };
    expect(await pgrRequestHeaders(user, true)).toEqual({
      Authorization: "Bearer local",
      "X-Firebase-AppCheck": "app",
      "Content-Type": "application/json",
    });
  });
  it.each([
    ["ambigua", "11222333000181", /Identificação ausente/],
    ["identificada", "00000000000000", /extraído é inválido/],
    ["identificada", "11222333000181", /cadastro não tem CNPJ/],
    ["identificada", "", /razão social precisa coincidir/],
  ])(
    "bloqueia vínculo com identidade %s e CNPJ '%s' quando o nome diverge",
    (status, cnpj, reason) => {
      const analysis = {
        identidade: { status },
        pgrCardDetalhado: { cnpj, razaoSocial: "Empresa A" },
      };
      const company = { id: "unit", name: "Empresa B", cnpj: "" };
      expect(suggestedPgrCompany(analysis, [company])).toBeNull();
      expect(() => assertPgrClientBinding(analysis, company)).toThrow(reason);
    }
  );
  it("recusa o documento sem agente designado", () => {
    expect(() => naiDocumentAnalysisPrompt({ tipo: "PGR" })).toThrow(/agente responsável/);
  });
});
describe("PGR — evidências de exposição", () => {
  it("distingue ausência explícita de exposição e risco documentado", () => {
    const parse = (description) =>
      parsePgrDocumentPages([
        { numero: 1, texto: "Inventário de riscos\nGHE 1 - Exemplo\n" + description },
      ]).riscosIdentificados;
    expect(parse("Sem exposição a ruído.")).toEqual([]);
    expect(parse("Exposição a ruído.")).toHaveLength(1);
  });
  it("descarta linha contendo apenas categoria em uma tabela reconhecida", () => {
    const labels = [
      "Tipo do",
      "Descrição do Perigo",
      "Relacionada ao Risco",
      "Circunstância",
      "Frequência e",
      "Prevenção Existentes",
      "Propagação",
      "Possíveis Agravos",
      "S",
      "P",
      "Nível",
      "Avaliação /",
      "Medidas de Prevenção Sugeridas",
    ];
    const item = (str, i = 0) => ({ str, width: 10, transform: [1, 0, 0, 1, i * 20, 1] });
    expect(
      readPgrRiskTable([item("GHE 1 - Exemplo"), ...labels.map(item), item("Físico")])
    ).toEqual([]);
  });
});
