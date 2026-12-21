// @vitest-environment node
import { it, expect } from "vitest";
import { Workbook } from "exceljs";
import {
  parseAsoFlowCsv,
  parseAsoFlowTable,
  ASO_FLOW_TEMPLATE,
  readAsoFlowFile,
} from "../lib/aso-flow-import";
import { analyzeNetworkRedundancy, formatBrazilianWhatsApp } from "../lib/avp-clinic-intelligence";
it("preserves spreadsheet text and rejects unsupported cells or excessive CSV rows", () => {
  const headers = ASO_FLOW_TEMPLATE.trim().split(";");
  const row = ["00", "01", { richText: [{ text: "Clí" }, { text: "nica" }] }, { text: " Cidade " }];
  expect(parseAsoFlowTable([headers, row])).toMatchObject([
    { employeeName: "Clínica", city: "Cidade" },
  ]);
  expect(() => parseAsoFlowTable([headers, [{ unknown: true }]])).toThrow(/formato/);
  expect(() => parseAsoFlowCsv("a;b\n".repeat(5005))).toThrow(/excede/);
});
it.each(["tabs", "columns"])("rejects ambiguous XLSX input before preview (%s)", async (kind) => {
  const book = new Workbook();
  const sheet = book.addWorksheet("one");
  sheet.getCell("A1").value = "CPF";
  if (kind === "tabs") book.addWorksheet("two").getCell("A1").value = "CPF";
  else sheet.getCell(1, 101).value = "extra";
  const bytes = await book.xlsx.writeBuffer();
  await expect(readAsoFlowFile(new File([bytes], "sample.xlsx"))).rejects.toThrow(
    kind === "tabs" ? /uma única aba/ : /100 colunas/
  );
});
it("counts distinct active clinics without treating a spreadsheet claim as a credential", () => {
  const clinic = (id, status = "ACTIVE") => ({
    id,
    name: "Demo " + id,
    status,
    cities: ["Cidade/PR"],
  });
  const queued = {
    cidade: "Cidade",
    uf: "PR",
    nomeClinica: "Demo A",
    urgencia: "URGENTE",
    status: "NÃO INICIADO",
  };
  const result = analyzeNetworkRedundancy(
    [queued, { ...queued, cidade: "Outro", nomeClinica: "Aguardando" }],
    [clinic("a"), clinic("a"), clinic("b"), clinic("c", "INACTIVE")]
  );
  expect(result).toMatchObject({
    totalCidadesResilientes: 1,
    totalCidadesCriticas: 1,
    percentualCoberturaMinima2: 50,
  });
  expect(result.relatorioPorCidade.find((x) => x.cidade === "CIDADE")).toMatchObject({
    totalClinicasCadastradas: 2,
    urgente: true,
  });
  expect(formatBrazilianWhatsApp("4133334444").formatted).toBe("(41) 3333-4444");
});
