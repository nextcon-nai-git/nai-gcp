import { describe, it, expect, vi, afterEach } from "vitest";
import {
  extractCityAndUf,
  parseExcelBuffer,
  parseSpreadsheetText,
  formatGoogleSheetsCsvUrl,
  mergeSpreadsheetData,
} from "../lib/avp-sheet-importer";
import { parseAvpSourceValues, preserveAvpSourceIds } from "../lib/avp-source-parser";
import { AVP_SOURCE_HEADERS } from "../lib/avp-source-config";
import { adaptLiveAccreditation } from "../lib/avp-periodic-live";
import {
  CAMPAIGN_HEADERS,
  PRICE_HEADERS,
  PROVIDER_HEADERS,
  buildAvpPeriodicControl,
} from "../lib/avp-periodic-control";
import { periodicPatchSchema, validatePeriodicTransition } from "../lib/avp-periodic-workflow";
import { avpUnitLink, ASSOBES_SOC_COMPANY } from "../lib/avp-workforce";
import { confirmedMapClinics } from "../lib/avp-map-clinics";
import { emptyWorkflow, workflowDraft } from "../lib/avp-workflow";

afterEach(() => vi.restoreAllMocks());

describe("AVP — preservação da fonte", () => {
  const request = ["7", "", "", "", "Olinda/PE", "Pessoa Teste", "", "", "", "Pendente"];
  it("mantém a situação original separada da atualização manual e aponta a linha com defeito", () => {
    const { rows, warnings } = parseAvpSourceValues([AVP_SOURCE_HEADERS, ["6"], request]);
    expect(warnings).toEqual([expect.stringContaining("Linha 2: sem colaborador")]);
    const result = mergeSpreadsheetData(rows, [
      { numero: "7", status: "Agendado" },
      {
        get status() {
          throw new Error("Célula inválida");
        },
      },
    ]);
    expect(result.errors).toEqual(["Linha 2: Célula inválida"]);
    expect(result.updatedCount).toBe(1);
    expect(result.mergedAsos[0]).toMatchObject({
      statusRaw: "Pendente",
      manualStatusRaw: "Agendado",
    });
    expect(rows[0].manualStatusRaw).toBeUndefined();
  });
  it("bloqueia fonte vazia ou colisão de identificadores da fila", () => {
    expect(() => parseAvpSourceValues([AVP_SOURCE_HEADERS])).toThrow(/fila válida/);
    const {
      rows: [row],
    } = parseAvpSourceValues([AVP_SOURCE_HEADERS, request]);
    expect(() => preserveAvpSourceIds([row, { ...row }], [])).toThrow(/conferência/);
    expect(() => adaptLiveAccreditation([], "2026-06-03")).toThrow(/Credenciamento vazio/);
  });
  it("retorna CSV sem dados e orienta sobre arquivo Excel ilegível", async () => {
    expect(parseSpreadsheetText("Nome;Cidade;UF")).toEqual([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(parseExcelBuffer(new ArrayBuffer(8))).rejects.toThrow(/Use XLSX ou CSV/);
  });
  it("não inventa uma UF e só aceita formatos de link reconhecidos", () => {
    expect(extractCityAndUf("Olinda ZZ")).toEqual({ cidade: "Olinda ZZ", uf: "BR" });
    const link = "https://docs.google.com/spreadsheets/d/teste/export?format=csv";
    expect(formatGoogleSheetsCsvUrl(link)).toEqual({ csvUrl: link });
    expect(formatGoogleSheetsCsvUrl(" ").error).toContain("não fornecida");
    expect(formatGoogleSheetsCsvUrl("https://docs.google.com/").error).toContain("não reconhecido");
  });
});

describe("AVP — conferência de periódicos", () => {
  const checkedAt = "2026-06-03T15:00:00Z";
  const control = (uf) =>
    buildAvpPeriodicControl(
      [CAMPAIGN_HEADERS, ["id", "Olinda", uf, "Pessoa Teste"]],
      [PROVIDER_HEADERS, ["Clínica Teste", "", "", "Olinda", "PE"]],
      [PRICE_HEADERS, ["CLINICA TESTE", "Olinda/PE", "35,00", "ASO"]],
      [{ name: "Sem localização", type: "CLINIC" }],
      checkedAt
    );
  it("associa o custo sem CNPJ pelo nome normalizado e município e descarta prestador incompleto", () => {
    expect(() => control("")).toThrow(/UF válida/);
    const { clinics, cities } = control("PE");
    expect(clinics).toHaveLength(1);
    expect(clinics[0].prices[0]).toMatchObject({ match: "Nome e município", cents: 3500 });
    expect(cities[0].minClinicalCents).toBe(3500);
  });
  it("contabiliza uma clínica confirmada por CNPJ mesmo com formatos diferentes", () => {
    const clinic = {
      id: "a",
      nome: "Olinda",
      source: "mapa",
      cnpj: "11.222.333/0001-81",
      status: "Confirmada",
    };
    expect(confirmedMapClinics([clinic, { ...clinic, id: "b", cnpj: "11222333000181" }])).toEqual([
      "Olinda",
    ]);
  });
  it("sinaliza códigos SOC divergentes e impede o rascunho antes da conferência", () => {
    expect(
      avpUnitLink("test", { socCompanyId: ASSOBES_SOC_COMPANY, socCode: "other" })
    ).toMatchObject({ conflict: true });
    const record = emptyWorkflow({
      id: "a",
      name: "Pessoa Teste",
      unit: "Matriz",
      admission: "2026-06-01",
      city: "Olinda",
    });
    expect(() => workflowDraft(record, "clinic")).toThrow(/conferência/i);
  });
  it("bloqueia evidência futura, evidência de outra etapa e data inexistente", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(checkedAt));
      const patch = {
        id: "periodico-2026-" + "f".repeat(64),
        sourceVersion: "a".repeat(64),
        revision: 0,
        stage: "validar",
        responsible: "Equipe",
        nextDate: "2026-02-30",
        evidence: "Registro conferido",
        evidenceDate: "2026-06-03",
        evidenceKind: "review",
        clinic: "",
        appointmentTime: "",
        receiptNumber: "",
        nonApplicabilityReason: "",
      };
      const invalid = periodicPatchSchema.safeParse({
        ...patch,
        evidenceDate: "2026-06-04",
        evidenceKind: "aso",
      });
      expect(invalid.error.issues.map((i) => i.message)).toEqual([
        expect.stringContaining("futura"),
        expect.stringContaining("corresponder"),
      ]);
      expect(() => validatePeriodicTransition({}, null, patch)).toThrow(/próxima ação inválida/);
    } finally {
      vi.useRealTimers();
    }
  });
});
