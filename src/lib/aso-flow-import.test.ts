import { describe, expect, it } from "vitest";
import {
  ASO_FLOW_TEMPLATE,
  asoFlowBatches,
  combineAsoFlowPreview,
  previewAsoFlowBatch,
  parseAsoFlowCsv,
  parseAsoFlowTable,
} from "./aso-flow-import";
import { ASO_FLOW_REQUEST_BYTES, type AsoFlowPreviewRow } from "./aso-flow";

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
  it("reserva espaço para os identificadores ao dividir textos longos em UTF-8", () => {
    const value = "中".repeat(240);
    const rows = Array.from({ length: 200 }, (_, i) => ({
      ...record.row,
      sourceRow: i + 2,
      employeeName: value,
      roleTitle: value,
      department: value,
      unit: value,
      distinctReason: value.repeat(2),
    }));
    const groups = [...asoFlowBatches(rows)];
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.flat()).toEqual(rows);
    const ready = rows.map((row) => ({ ...record, row, id: "a".repeat(64) }));
    for (const batch of asoFlowBatches(ready)) {
      const body = JSON.stringify({
        action: "import",
        companyId: "x".repeat(128),
        sourceName: "ç".repeat(240),
        rows: batch.map((item) => item.row),
        expectedIds: batch.map((item) => item.id),
      });
      expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(ASO_FLOW_REQUEST_BYTES);
    }
  });
  it("mantém 4.000 solicitações em ordem com erros de formato, duplicidades e pendências em lotes diferentes", async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => ({
      ...record.row,
      sourceRow: i + 2,
      state: i === 199 ? "Paraná" : "PR",
      employeeName: i === 3999 ? "Teste 0" : `Teste ${i}`,
    }));
    const sent: number[] = [];
    const entries: AsoFlowPreviewRow[] = [];
    for (const batch of asoFlowBatches(rows)) {
      entries.push(
        ...(await previewAsoFlowBatch(batch, async (valid) => {
          sent.push(valid.length);
          return valid.map((row) =>
            row.sourceRow === 202
              ? { row, index: 202, state: "blocked" as const, errors: ["Vínculo a conferir"] }
              : {
                  ...record,
                  row,
                  index: row.sourceRow!,
                  employeeId: row.employeeName,
                  id: Number(row.employeeName.split(" ")[1]).toString(16).padStart(64, "0"),
                }
          );
        }))
      );
    }
    expect(sent).toEqual([199, ...Array(19).fill(200)]);
    const result = combineAsoFlowPreview(entries);
    expect(result).toMatchObject({ ready: 3997, existing: 1, blocked: 2 });
    expect(result.rows.map((item) => item.index)).toEqual(rows.map((item) => item.sourceRow));
    expect(result.rows[199].errors[0]).toContain("UF");
    expect(result.rows[200].errors).toEqual(["Vínculo a conferir"]);
    expect(result.rows.at(-1)).toMatchObject({ duplicateOf: 2, state: "exists" });
  });
  it("recusa a prévia incompleta ou com identidade, conteúdo ou índice trocado", async () => {
    const ok = { ...record, id: "1".repeat(64) };
    for (const result of [
      [],
      [{ ...ok, index: 3 }],
      [{ ...ok, row: other.row }],
      [{ ...ok, id: "" }],
      [{ ...ok, employeeId: undefined }],
      [{ ...ok, errors: ["pendência"] }],
    ]) {
      await expect(previewAsoFlowBatch([record.row], async () => result)).rejects.toThrow("prévia");
    }
    await expect(
      previewAsoFlowBatch([{ ...record.row, sourceRow: undefined }], async () => [])
    ).rejects.toThrow("origem");
    const invalidSource = await previewAsoFlowBatch(
      [{ ...record.row, sourceRow: 1.5 }],
      async () => []
    );
    expect(invalidSource[0].errors).toContain("Confira o formato de Linha.");
    const invalid = { ...record.row, distinctReason: "curta", unit: "X".repeat(241) };
    const entries = await previewAsoFlowBatch([invalid], async () => {
      throw new Error("não enviar");
    });
    expect(entries[0].errors.join(" ")).toMatch(/Unidade.*240.*Justificativa.*10/);
  });
  it("não conta uma repetição local como card salvo quando a linha original ficou bloqueada", () => {
    const copy = {
      ...record,
      index: 201,
      state: "exists" as const,
      duplicateOf: 2,
      row: { ...record.row, distinctReason: "Atendimento diferente" },
    };
    const result = combineAsoFlowPreview([record, copy, other]);
    expect(result).toMatchObject({ ready: 0, existing: 0, blocked: 3 });
    expect(result.rows[1].errors.join(" ")).toContain("linha 2");
  });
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
