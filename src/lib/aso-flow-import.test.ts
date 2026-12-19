import { describe, expect, it } from "vitest";
import {
  ASO_FLOW_TEMPLATE,
  combineAsoFlowPreview,
  parseAsoFlowCsv,
  parseAsoFlowTable,
} from "./aso-flow-import";
import type { AsoFlowPreviewRow } from "./aso-flow";

const headers = [
  "CNPJ empregador",
  "CPF",
  "Colaborador",
  "Cidade",
  "UF",
  "Unidade",
  "Tipo de exame",
  "Competência",
  "Cargo",
  "Setor",
];
const row = [
  "00.000.000/0001-00",
  "000.000.000-00",
  "Pessoa de teste",
  "Curitiba",
  "pr",
  "Unidade de teste",
  "Periódico",
  "11/2026",
  "Cargo teste",
  "Setor teste",
];

describe("importação de solicitações de ASO", () => {
  it("identifica conteúdo excedente no CSV sem descartar o último campo em silêncio", () => {
    const csv = headers.join(";") + "\r\n" + row.join(";") + ";outro setor\r\n";
    expect(() => parseAsoFlowCsv(csv)).toThrow("linha 2");
    expect(parseAsoFlowCsv(csv.replace(";outro setor", ";"))[0].department).toBe("Setor teste");
  });
  it("preserva documentos como texto, empregador separado de clínica e número original de linha", () => {
    const parsed = parseAsoFlowTable([
      [],
      headers.concat("CNPJ clínica"),
      row.concat("99.999.999/0001-99"),
    ]);
    expect(parsed).toEqual([
      {
        companyCnpj: row[0],
        employeeCpf: row[1],
        employeeName: row[2],
        city: "Curitiba",
        state: "PR",
        unit: row[5],
        examType: "periodico",
        cycle: "2026-11",
        roleTitle: "Cargo teste",
        department: "Setor teste",
        sourceRow: 3,
      },
    ]);
  });
  it("aceita CSV com ponto e vírgula e aspas sem avaliar fórmulas", () => {
    const parsed = parseAsoFlowCsv(
      ASO_FLOW_TEMPLATE +
        '00.000.000/0001-00;000.000.000-00;"Teste; pessoa";Curitiba;PR;Unidade;Periódico;2026-11;=HYPERLINK("x");Setor\r\n'
    );
    expect(parsed[0].employeeName).toBe("Teste; pessoa");
    expect(parsed[0].roleTitle).toBe('=HYPERLINK("x")');
    expect(parsed[0].employeeCpf).toBe("000.000.000-00");
  });
  it("deixa dados ausentes e tipo desconhecido para a conferência por linha no servidor", () => {
    const broken = [...row];
    broken[0] = "";
    broken[6] = "tipo não reconhecido";
    broken[7] = "";
    const parsed = parseAsoFlowTable([headers, broken]);
    expect(parsed[0]).toMatchObject({
      companyCnpj: "",
      examType: "tipo não reconhecido",
      cycle: "",
    });
  });
  it("preserva nomes de propriedades de objeto como texto para a validação do servidor", () => {
    const unknownType = [...row];
    unknownType[6] = "constructor";
    expect(parseAsoFlowTable([headers, unknownType])[0].examType).toBe("constructor");
  });
  it("não presume que CNPJ de clínica seja o empregador e rejeita colunas ambíguas", () => {
    expect(() => parseAsoFlowTable([["CNPJ clínica", ...headers.slice(1)], row])).toThrow(
      "CNPJ empregador"
    );
    expect(() => parseAsoFlowTable([headers.concat("CNPJ empresa"), row.concat(row[0])])).toThrow(
      "mais de uma coluna"
    );
  });
  it("rejeita fórmulas Excel e linhas além do limite sem cortar silenciosamente", () => {
    const formula = [...row] as unknown[];
    formula[1] = { formula: "A1", result: "00000000000" };
    expect(() => parseAsoFlowTable([headers, formula])).toThrow("somente com valores");
    expect(() => parseAsoFlowTable([headers, ...Array.from({ length: 5001 }, () => row)])).toThrow(
      "excede 5000"
    );
  });
});

describe("conferência de ASOs entre lotes", () => {
  const record: AsoFlowPreviewRow = {
    index: 2,
    id: "case-a",
    companyId: "company",
    employeeId: "person",
    state: "ready",
    errors: [],
    row: parseAsoFlowTable([headers, row])[0],
  };
  const other = { ...record, index: 202, id: "case-b", row: { ...record.row, city: "Londrina" } };
  it("preserva o registro já salvo e exige justificativa somente no atendimento adicional", () => {
    const original = { ...record, state: "exists" as const };
    expect(combineAsoFlowPreview([original, other])).toMatchObject({
      ready: 0,
      existing: 1,
      blocked: 1,
    });
    const justified = {
      ...other,
      row: { ...other.row, distinctReason: "Outro atendimento confirmado" },
    };
    expect(combineAsoFlowPreview([original, justified])).toMatchObject({
      ready: 1,
      existing: 1,
      blocked: 0,
    });
  });
  it("preserva linhas bloqueadas pelo servidor mesmo quando ele omite o ID do card", () => {
    const blocked = {
      ...other,
      state: "blocked" as const,
      errors: ["Conferir unidade"],
      id: undefined,
    };
    const result = combineAsoFlowPreview([blocked, record]);
    expect(result).toMatchObject({ ready: 0, existing: 0, blocked: 2 });
    expect(result.rows[0]).toEqual(blocked);
    expect(record.state).toBe("ready");
  });
  it("mantém apenas um card por repetição exata sem misturar competências, clientes, exames e pessoas", () => {
    const result = combineAsoFlowPreview([
      record,
      { ...record, index: 202, row: { ...record.row, city: "  CURITIBA  " } },
      { ...other, companyId: "another-company" },
      { ...other, id: "case-c", employeeId: "another-person" },
      { ...other, id: "case-d", row: { ...other.row, cycle: "2026-12" } },
      { ...other, id: "case-e", row: { ...other.row, examType: "demissional" } },
    ]);
    expect(result).toMatchObject({ ready: 5, existing: 1, blocked: 0 });
    expect(result.rows[1].errors.join(" ")).toContain("Repetido");
  });
});
