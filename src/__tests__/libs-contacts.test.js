import { it, expect, vi, afterEach } from "vitest";
import * as directory from "../lib/avp-national-clinics-directory";
import * as catalog from "../lib/avp-clinics-data";
import { calculateDistance } from "../lib/utils";
import { MSG_TEMPLATES, getWhatsAppLink } from "../lib/whatsapp-utils";
import {
  getPublicDomainUrl,
  OFFICIAL_BASE_URL,
  generateProviderInviteMessage,
  generateClinicProposalMessage,
} from "../lib/domain-config";
import { EXAM_REFERENCES, getExamStatus } from "../lib/exams-reference";
import { EmployeeSchema, CompanySchema, RiskSchema, TaskSchema } from "../lib/schemas/sst";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});
it("persists manual clinics, tracks outreach and applies independent filters", () => {
  const c = directory.saveCustomNationalClinic({
    nome: "Exemplo",
    cidade: "Campo Sul",
    uf: "PR",
    telefone: "4133334444",
    whatsapp: "(41) 99999-0000",
    especialidades: ["NR"],
    endereco: "Via 1",
    isPoloAvp: false,
  });
  expect(c).toMatchObject({
    id: expect.stringMatching(/^custom_nat_clin_campo_sul_/),
    origem: "MANUAL",
    statusCredenciamento: "NAO_CONTATADO",
    whatsapp: "5541999990000",
  });
  expect(directory.getStoredNationalClinics()).toContainEqual(c);
  directory.updateClinicOutreachStatus(c.id, "MENSAGEM_ENVIADA", "conferir");
  const saved = directory.getStoredNationalClinics().find((x) => x.id === c.id);
  expect(saved).toMatchObject({
    statusCredenciamento: "MENSAGEM_ENVIADA",
    observacoes: "conferir",
    dataEnvioMensagem: expect.any(String),
  });
  for (const params of [
    { onlyAvpPolos: true },
    { onlyUrgent: true },
    { status: "NAO_CONTATADO" },
    { uf: "SP" },
    { query: "sem correspondência" },
  ])
    expect(directory.searchNationalClinics([saved], params)).toEqual([]);
  expect(directory.searchNationalClinics([saved], { query: "nr", uf: "pr" })).toEqual([saved]);
  expect(directory.formatBrazilianPhoneDisplay("554133334444")).toBe("(41) 3333-4444");
  expect(directory.formatBrazilianPhoneDisplay("123")).toBe("123");
});
it("falls back to the verified directory if storage is corrupt, full or unavailable", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.setItem(directory.NATIONAL_CLINICS_STORAGE_KEY, "{");
  expect(directory.getStoredNationalClinics()).toEqual(directory.DEFAULT_BRAZIL_NATIONAL_CLINICS);
  expect(warn).toHaveBeenCalled();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("quota");
  });
  directory.saveNationalClinicsToStorage([]);
  expect(log).toHaveBeenCalledOnce();
  vi.stubGlobal("window", undefined);
  directory.saveNationalClinicsToStorage([]);
  expect(log).toHaveBeenCalledOnce();
  expect(directory.getStoredNationalClinics()).toEqual(directory.DEFAULT_BRAZIL_NATIONAL_CLINICS);
});
it("looks up catalog entries by city and state and measures distance in kilometres", () => {
  const c = catalog.GLOBAL_CLINICS_CATALOG.find((entry) => entry.cities.length && entry.ufs.length);
  const uf = c.ufs[0].toLowerCase(),
    city = c.cities[0].toUpperCase();
  expect(catalog.getClinicById(c.id)).toBe(c);
  expect(catalog.getClinicsByUF(uf)).toContain(c);
  expect(catalog.getClinicsByCity(city)).toContain(c);
  expect(catalog.searchClinics("  " + city, uf)).toContain(c);
  expect(catalog.searchClinics("", "ZZ")).toEqual([]);
  expect(calculateDistance(0, 0, 0, 1)).toBeCloseTo(111.195, 2);
  expect(calculateDistance(-21, -48, -21, -48)).toBe(0);
});
it("builds shareable URLs, avoiding localhost in invitations", () => {
  vi.stubGlobal("window", { location: { origin: "http://localhost:9002" } });
  expect(getPublicDomainUrl("login")).toBe(OFFICIAL_BASE_URL + "/login");
  vi.stubGlobal("window", { location: { origin: "https://example.invalid" } });
  expect(getPublicDomainUrl("/portal")).toBe("https://example.invalid/portal");
  vi.stubGlobal("window", undefined);
  expect(getPublicDomainUrl()).toBe(OFFICIAL_BASE_URL + "/");
  expect(generateProviderInviteMessage("Exemplo", "x@example.invalid")).toContain(
    OFFICIAL_BASE_URL + "/login"
  );
  expect(generateClinicProposalMessage(" ABC ")).toContain("da ABC!");
  expect(generateClinicProposalMessage("")).toContain("[Nome da Clínica]");
});
it("encodes the complete WhatsApp message without duplicating the country code", () => {
  const messages = [
    [MSG_TEMPLATES.EXAME_VENCENDO("Ana", "ASO", "30/01"), "ANA"],
    [MSG_TEMPLATES.AVISO_GESTOR("RH", "Ana", "A & B"), "A & B"],
    [MSG_TEMPLATES.ALERTA_LIMBO("Ana"), "Ana"],
    [
      MSG_TEMPLATES.CONFIRMACAO_AGENDAMENTO("Ana", "ASO", "Clínica", "31/01", "14:30", "Rua A"),
      "14:30",
    ],
  ];
  for (const [text, part] of messages) {
    expect(text).toContain(part);
    const url = new URL(getWhatsAppLink("(41) 99999-0000", text));
    expect(url.pathname).toBe("/5541999990000");
    expect(url.searchParams.get("text")).toBe(text);
    expect(getWhatsAppLink("+55 41 99999-0000", text)).toBe(url.href);
  }
  expect(getWhatsAppLink("", "test")).toBe("#");
});
it("classifies boundary values according to the configured reference, leaving unknown codes neutral", () => {
  const { min, max } = EXAM_REFERENCES.GLI;
  expect([min - 1, min, max, max + 1].map((value) => getExamStatus("GLI", value))).toEqual([
    "abnormal",
    "normal",
    "normal",
    "abnormal",
  ]);
  expect(getExamStatus("unknown", 0)).toBe("neutral");
});
it("validates employee links, company identifiers, risks and task status before import", () => {
  const employee = {
    id: "1",
    name: "Teste",
    companyId: "c",
    cpf: "000.000.000-00",
    status: "active",
    job_role: { id: "r", title: "Teste" },
  };
  expect(EmployeeSchema.parse(employee)).toEqual(employee);
  expect(EmployeeSchema.safeParse({ ...employee, companyId: "" }).success).toBe(false);
  expect(
    CompanySchema.safeParse({
      id: "c",
      name: "Demo",
      cnpj: "00.000.000/0000-00",
      segment: "INDUSTRY",
      city: "Teste",
      state: "PR",
      risk_degree: 4,
    }).success
  ).toBe(true);
  expect(
    RiskSchema.safeParse({ id: "r", category: "fisico", hazard: "", controlMeasures: [] }).success
  ).toBe(false);
  expect(TaskSchema.shape.status.safeParse("unknown").success).toBe(false);
});

it("releases the agenda object URL only after starting the calendar download", async () => {
  const { downloadTaskCalendar } = await import("../lib/task-workspace");
  vi.useFakeTimers();
  const a = document.createElement("a");
  vi.spyOn(a, "click").mockImplementation(() => {});
  vi.spyOn(document, "createElement").mockReturnValue(a);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL: () => "blob:demo", revokeObjectURL });
  downloadTaskCalendar([]);
  expect(a.click).toHaveBeenCalledOnce();
  expect(a.download).toBe("nai-agenda.ics");
  expect(revokeObjectURL).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:demo");
});

it("keeps tenant clock access scoped to the company even if a fallback company differs", async () => {
  const { canRecordClockPunch } = await import("../lib/time-tracking");
  const profile = { role: "CLIENT_ADMIN", tenantId: "primary", companyId: "legacy" };
  expect(canRecordClockPunch(profile, "primary")).toBe(true);
  expect(canRecordClockPunch(profile, "legacy")).toBe(false);
  expect(MSG_TEMPLATES.SOLICITAR_GRADE_CLINICA("Clínica Exemplo")).toContain("Clínica Exemplo");
});
it("keeps sector identifiers and NR checklist templates usable in the task selector", async () => {
  const { NR_TEMPLATES } = await import("../lib/nr-task-templates");
  const { CETESB_ORG_STRUCTURE } = await import("../lib/cetesb-org-data");
  expect(NR_TEMPLATES.find((t) => t.nr === "NR-01").checklist.length).toBeGreaterThan(0);
  const sites = CETESB_ORG_STRUCTURE.locations;
  expect(sites.length).toBeGreaterThan(0);
  expect(new Set(sites.map((site) => site.id)).size).toBe(sites.length);
});
