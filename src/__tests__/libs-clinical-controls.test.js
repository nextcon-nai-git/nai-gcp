import { it, expect, vi } from "vitest";
import { downloadAsoForSignature } from "../lib/clinic-portal/aso-pdf";
import { MedicalAuditLogger } from "../lib/medical-audit-logger";
import { employeeAttachmentPath } from "../lib/employee-attachment-path";
import { reportAttachmentPath } from "../lib/report-attachment-path";
import { readAsoFields } from "../lib/nai-aso-fields";
import { getLabelByCode } from "../lib/esocial-codes";
import { asoFlowRowProblems } from "../lib/aso-flow";
import { getAllowedAgentsForUser } from "../lib/agent-access-control";
import { parseProspects } from "../lib/commercial/prospect-import";
import { createProviderAccount } from "../lib/provider-auth-service";
import { subscribeToUserSession } from "../firebase/user-session";

const state = vi.hoisted(() => ({
  addPage: vi.fn(),
  text: vi.fn(),
  save: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock("jspdf", () => ({
  jsPDF: class {
    addPage = state.addPage;
    text = state.text;
    save = state.save;
    splitTextToSize(value) {
      return [value];
    }
    setFontSize() {}
  },
}));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_, ok, fail) => {
    state.fail = fail;
    return state.unsubscribe;
  },
}));
vi.mock("../lib/logger", () => ({ logger: { audit: vi.fn() }, maskPatientName: () => "F." }));
it("paginates requested exams without printing private clinical observations", () => {
  const exams = Array.from({ length: 55 }, (_, i) => ({ name: "Exame " + i }));
  downloadAsoForSignature(
    {
      identity: { companyName: "Empresa fictícia", employeeName: "Teste" },
      exams,
      risks: [],
      doctorName: "Médico fictício",
      crm: "0",
      uf: "PR",
    },
    {
      attendanceDate: "2026-01-01",
      conclusion: "apto",
      diagnosis: "confidencial",
      medications: "confidencial",
    }
  );
  expect(state.addPage).toHaveBeenCalled();
  const lines = state.text.mock.calls.map(([text]) => text);
  expect(lines.filter((s) => s.includes("Realizado em:"))).toHaveLength(55);
  expect(lines.join(" ")).not.toContain("confidencial");
  expect(state.save).toHaveBeenCalledWith("ASO-NAI-para-assinatura.pdf");
});
it("returns a detached audit list stripped of local identity fields", () => {
  MedicalAuditLogger.logAccess({
    action: "CREATE_ASO",
    patientName: "Fictício",
    patientEmployeeId: "emp",
    userName: "Autor",
    userRole: "MEDICO",
    companyId: "a",
    userId: "u",
    ipAddress: "192.0.2.1",
  });
  const [first] = MedicalAuditLogger.getAuditTrail();
  expect(first).toMatchObject({
    patientName: "",
    patientEmployeeId: "",
    companyId: "",
    userName: "",
    ipAddress: "",
    userId: "",
  });
  first.companyId = "altered";
  expect(MedicalAuditLogger.getAuditTrail()[0].companyId).toBe("");
});
it("rejects malformed legacy references and uncertain exam marks", () => {
  const legacy = { url: "invalid" };
  expect(
    employeeAttachmentPath(legacy, { companyId: "c", employeeId: "e" }, "test")
  ).toBeUndefined();
  expect(reportAttachmentPath(legacy, "c", "test")).toBeUndefined();
  const result = readAsoFields([
    { numero: 1, texto: "Nome do trabalhador: Teste Fictício\n[?] Periódico" },
  ]);
  expect(result.pending).toBe(true);
  expect(result.complete).toBe(false);
  expect(getLabelByCode([], 0)).toBe("Não informado");
  const issues = asoFlowRowProblems({
    employeeCpf: "",
    employeeName: "Demo",
    companyCnpj: "",
    unit: "u",
    city: "Teste",
    state: "PR",
    cycle: "2026-13",
    examType: "unknown",
  });
  expect(issues.join(" ")).toMatch(/competência/);
});
it("limits the ergonomist view and keeps account provisioning separate", async () => {
  expect(getAllowedAgentsForUser({ professionalType: "CREFITO" })).toMatchObject({
    allowedRoles: ["ergonomista"],
    isFullAccess: false,
  });
  await expect(createProviderAccount("demo@example.invalid", "Teste")).rejects.toThrow(
    /administrador/
  );
});
it("clears a failed authentication and stops publishing on disposal", () => {
  const publish = vi.fn();
  const stop = subscribeToUserSession({}, {}, publish);
  state.fail(new Error("expired"));
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ user: null, isUserLoading: false, userError: expect.any(Error) })
  );
  stop();
  const count = publish.mock.calls.length;
  state.fail(new Error("late"));
  expect(publish).toHaveBeenCalledTimes(count);
  expect(state.unsubscribe).toHaveBeenCalledOnce();
});
it("identifies missing columns and invalid company lengths in prospect files", () => {
  expect(() => parseProspects("wrong;columns\na;b")).toThrow(/colunas/);
  expect(() =>
    parseProspects(
      "Situação para o NAI;Empresa ou unidade;Histórico do contato;Evidências\nProspecção;" +
        "a".repeat(301) +
        ";Registro;Arquivo"
    )
  ).toThrow(/linha 2/);
});
