// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { CassiGuideData } from "@/lib/cassi-automation";
import { generateCassiXml } from "./cassi-xml";
const g = {
  authorizationNumber: "SENHA1",
  authorizationDate: "2026-11-11",
  providerGuideNumber: "100",
  beneficiaryCardNumber: "123",
  isNewbornCare: false,
  operatorCode: "1234",
  cnesCode: "1234567",
  contractedName: "Empresa de teste",
  requesterName: "Profissional Teste",
  requesterCouncilType: "CRM",
  requesterCouncilNumber: "123456",
  requesterCouncilUf: "SP",
  requesterCbo: "225125",
  careCharacter: "1",
  attendanceType: "04",
  primaryCid: "",
  totalGuideValue: 123,
  procedures: [
    {
      code: "10101012",
      description: "Consulta sintética",
      date: "2026-11-11",
      quantity: 1,
      unitValue: 123,
      totalValue: 123,
    },
  ],
  otherExpenses: [],
  attachments: [],
} as unknown as CassiGuideData;
const fields = {
  regime: "01",
  requesterCode: "1234",
  requesterUnit: "Solicitante",
  accident: "9",
  admissionGuide: "999",
  billing: "1",
  start: "2026-11-10",
  end: "2026-11-12",
  startTime: "08:00:00",
  endTime: "12:00:00",
  admissionType: "1",
  admissionRegime: "1",
  endReason: "11",
  participation: "00",
  professionalCode: "555",
  siteCode: "123",
  siteName: "Local teste",
  siteCnes: "1234567",
  issued: "2026-11-13",
};
it.each([2.675, 1.005, 0.001, NaN, Infinity, -1])(
  "recusa valor unitário não monetário ou com precisão excedente: %s",
  async (unitValue) => {
    const totalValue = Math.round(unitValue * 100) / 100;
    await expect(
      generateCassiXml(
        {
          ...g,
          guideType: "SP_SADT",
          totalGuideValue: totalValue,
          procedures: [{ ...g.procedures[0], unitValue, totalValue }],
        },
        fields
      )
    ).rejects.toThrow();
  }
);
it("conserva centavos no XML e tolera apenas o ruído binário de uma soma", async () => {
  const xml = (
    await generateCassiXml(
      {
        ...g,
        guideType: "SP_SADT",
        totalGuideValue: 0.1 + 0.2,
        procedures: [{ ...g.procedures[0], quantity: 3, unitValue: 0.1, totalValue: 0.1 + 0.2 }],
      },
      fields
    )
  ).toString("latin1");
  expect(xml).toContain("<ans:valorUnitario>0.10</ans:valorUnitario>");
  expect(xml).toContain("<ans:valorTotal>0.30</ans:valorTotal>");
});
it.each([
  ["SP_SADT", "guiaSP-SADT"],
  ["INTERNACAO", "guiaResumoInternacao"],
  ["HONORARIOS", "guiaHonorarios"],
] as const)(
  "valida o documento completo %s e recusa códigos incompatíveis",
  async (guideType, tag) => {
    const xml = await generateCassiXml({ ...g, guideType }, fields);
    expect(xml.toString("latin1")).toContain("<ans:" + tag + ">");
    await expect(
      generateCassiXml({ ...g, guideType, cnesCode: "inválido demorado" }, fields)
    ).rejects.toThrow();
  }
);

it("produz um script CASSI com sintaxe válida mesmo com caracteres em observações", async () => {
  const { generateCassiRpaScript } = await import("@/lib/cassi-automation");
  expect(
    () =>
      new Function(
        generateCassiRpaScript({ ...g, requesterName: "Teste */ com aspas ' e quebra\nde linha" })
      )
  ).not.toThrow();
});

it.each([
  ["SP_SADT", "COREN", "02"],
  ["SP_SADT", "CRP", "09"],
  ["HONORARIOS", "COREN", "02"],
  ["HONORARIOS", "CRP", "09"],
] as const)(
  "exporta %s com o conselho %s = %s e o checksum TISS",
  async (guideType, requesterCouncilType, expected) => {
    const { DOMParser } = await import("@xmldom/xmldom");
    const { createHash } = await import("node:crypto");
    const requesterName = "Clínica A & B <C> &lt;";
    const bytes = await generateCassiXml(
      { ...g, guideType, requesterCouncilType, requesterName, passwordValidity: "2026-12-01" },
      fields
    );
    const doc = new DOMParser().parseFromString(bytes.toString("latin1"), "application/xml");
    const ns = "http://www.ans.gov.br/padroes/tiss/schemas";
    const professional = doc.getElementsByTagNameNS(
      ns,
      guideType === "SP_SADT" ? "profissionalSolicitante" : "profissionais"
    )[0];
    expect(professional.getElementsByTagNameNS(ns, "conselhoProfissional")[0].textContent).toBe(
      expected
    );
    const name = professional.getElementsByTagNameNS(ns, "nomeProfissional")[0];
    expect(name.textContent).toBe(requesterName);
    expect(name.getElementsByTagName("*").length).toBe(0);
    const root = doc.documentElement!;
    const footer = root.removeChild(doc.getElementsByTagNameNS(ns, "epilogo")[0]);
    expect(footer.textContent).toBe(
      createHash("md5").update(root.textContent!, "latin1").digest("hex")
    );
  }
);

it("impede exportação TISS incompleta, divergente ou fora da competência", async () => {
  const guide = { ...g, guideType: "INTERNACAO" as const };
  await expect(generateCassiXml({ ...guide, procedures: [] }, fields)).rejects.toThrow(
    "procedimentos"
  );
  await expect(
    generateCassiXml({ ...guide, attachments: [{}] as typeof g.attachments }, fields)
  ).rejects.toThrow("revisão");
  await expect(generateCassiXml({ ...guide, beneficiaryCardNumber: "" }, fields)).rejects.toThrow(
    "TISS"
  );
  for (const quantity of [0, 2])
    await expect(
      generateCassiXml({ ...guide, procedures: [{ ...g.procedures[0], quantity }] }, fields)
    ).rejects.toThrow("quantidades");
  await expect(generateCassiXml({ ...guide, totalGuideValue: 100 }, fields)).rejects.toThrow(
    "divergente"
  );
  await expect(generateCassiXml(guide, { ...fields, start: "2026-11-12" })).rejects.toThrow(
    "período"
  );
});

it("não exporta sem validador XSD e retoma a inicialização na tentativa seguinte", async () => {
  vi.resetModules();
  const register = vi.fn().mockReturnValue(false);
  vi.doMock("libxml2-wasm", () => ({
    xmlRegisterInputProvider: register,
    XmlBufferInputProvider: class {},
  }));
  const guide = { ...g, guideType: "SP_SADT" as const };
  try {
    const isolated = await import("./cassi-xml");
    await expect(isolated.generateCassiXml(guide, fields)).rejects.toThrow("XSD indisponível");
    vi.doUnmock("libxml2-wasm");
    const xml = await isolated.generateCassiXml(guide, fields);
    expect(xml.toString("latin1")).toContain("<ans:guiaSP-SADT>");
    expect(register).toHaveBeenCalledOnce();
  } finally {
    vi.doUnmock("libxml2-wasm");
    vi.resetModules();
  }
});
