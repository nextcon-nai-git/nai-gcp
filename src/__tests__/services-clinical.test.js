// @vitest-environment node
import { it, expect, beforeEach, vi, afterEach } from "vitest";
import { clinicalQueueToday, clinicalQueueQuery } from "../services/clinical-queue";
import {
  advanceClinicalAppointment,
  createClinicalAppointment,
} from "../services/clinical-scheduling";
import { criarDenuncia } from "../services/compliance-service";
import { AuditService } from "../services/audit-service";
import { auditService } from "../services/audit/audit-service";
import { PpeCatalogService as ppe } from "../services/ppe/ppe-catalog-service";
import { executeAuthorizedAudit } from "../services/esocial/s2220-audit-access";
const m = vi.hoisted(() => ({
  history: vi.fn(),
  add: vi.fn(),
  get: vi.fn(),
  appCheck: vi.fn(),
  verify: vi.fn(),
  audit: vi.fn(),
  parse: vi.fn(),
  profile: vi.fn(),
}));
vi.mock("firebase/app", () => ({ getApps: () => [], initializeApp: () => ({}) }));
vi.mock("firebase/firestore", () => ({
  getFirestore: () => ({}),
  addDoc: m.add,
  collection: (_, ...path) => path.join("/"),
  doc: (_, ...path) => ({ id: path.at(-1) }),
  orderBy: (...a) => a,
  limit: (n) => n,
  where: (...a) => a,
  query: (...a) => a,
  serverTimestamp: () => "now",
  getDocsFromServer: m.history,
  runTransaction: (_, run) => run({ get: m.get }),
}));
vi.mock("../firebase/app-check", () => ({ getNaiAppCheckToken: m.appCheck }));
vi.mock("firebase-admin/app", () => ({ getApps: () => [{ name: "[DEFAULT]" }] }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifyIdToken: m.verify }) }));
vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => ({
    collection: () => ({ doc: () => ({ get: () => ({ data: m.profile }) }) }),
  }),
}));
vi.mock("../lib/genkit/flows/audit-s2220", () => ({
  ESocialS2220InputSchema: { safeParse: m.parse },
  auditS2220EventFlow: m.audit,
}));
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("aplica o fuso de São Paulo, limita a unidade e preserva atendimentos pendentes", () => {
  expect(clinicalQueueToday(new Date("2026-01-01T02:00:00Z"))).toBe("2025-12-31");
  const query = (mode, day) => clinicalQueueQuery({}, "c", mode, day, 3);
  expect(clinicalQueueQuery({}, "all", "active")).toBeNull();
  expect(query("scheduled", "2026-02-29")).toBeNull();
  expect(query("scheduled", "01/01/26")).toBeNull();
  expect(query("scheduled", "2024-02-29")).toEqual([
    "companies/c/agendamentos",
    ["status", "==", "Agendado"],
    ["data_hora", ">=", "2024-02-29T00:00:00"],
    ["data_hora", "<", "2024-03-01T00:00:00"],
    ["data_hora", "asc"],
    4,
  ]);
  expect(query("active")).toEqual([
    "companies/c/agendamentos",
    ["status", "in", ["Em Espera", "Em Atendimento"]],
    4,
  ]);
  expect(query("completed")).toContainEqual(["completedAt", "desc"]);
});
it("reconhece agendamentos já abertos e bloqueia duplicidade e check-in futuro", async () => {
  const data = {
    companyId: "c",
    employeeId: "e",
    date: "2099-12-31",
    time: "09:00",
    type: "Admissional",
  };
  const create = () => createClinicalAppointment({}, data);
  const record = {
    colaborador_id: "e",
    data_hora: "2099-12-31T09:00:00",
    tipo: data.type,
    status: "Agendado",
  };
  const legacy = { id: "old", ref: { id: "old" }, data: () => record };
  m.history.mockResolvedValue({ docs: [legacy] });
  let existing = false;
  m.get.mockImplementation(({ id }) => ({
    exists: () => !id.startsWith("agenda_") || existing,
    data: () => (id === "c" || id === "e" ? { name: id } : record),
  }));
  expect(await create()).toEqual({ id: "old", employeeName: "e" });
  record.status = "Concluído";
  await expect(create()).rejects.toThrow("Já existe");
  m.history.mockResolvedValueOnce({ docs: [legacy, legacy] });
  await expect(create()).rejects.toThrow("duplicados");
  existing = true;
  await expect(create()).rejects.toThrow("Já existe");
  record.status = "Agendado";
  expect((await create()).id).toMatch(/^agenda_/);
  await expect(advanceClinicalAppointment({}, "c", "old", "Em Espera")).rejects.toThrow(
    "não chegou"
  );
});
it("encaminha o token de App Check sem cache e exige protocolo", async () => {
  const post = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ protocol: "xyz" }))
    .mockResolvedValueOnce(new Response("bad", { status: 502 }));
  vi.stubGlobal("fetch", post);
  m.appCheck.mockResolvedValueOnce("test");
  expect(await criarDenuncia({}, { texto: "teste" })).toBe("xyz");
  expect(post).toHaveBeenCalledWith(
    "/api/compliance/reports",
    expect.objectContaining({
      method: "POST",
      cache: "no-store",
      headers: expect.objectContaining({ "X-Firebase-AppCheck": "test" }),
    })
  );
  await expect(criarDenuncia({}, {})).rejects.toThrow("registrar");
});
it("grava trilhas distintas e contém indisponibilidade do armazenamento", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  m.add.mockResolvedValue({ id: "entry" });
  expect(await auditService.record({ action: "view" })).toBe("entry");
  await AuditService.log({}, { action: "CREATE" });
  expect(m.add.mock.calls.map(([p]) => p)).toEqual(["audit_logs", "system_audit_logs"]);
  m.add.mockRejectedValue(Error("offline"));
  expect(await auditService.record({})).toBe("");
  await AuditService.log({}, { action: "UPDATE" });
  expect(log).toHaveBeenCalledTimes(2);
});
it("não recomenda itens inativos e não aceita entrega sem identificação e CA", () => {
  const entries = [{ active: false }, { active: true, compatibleRoles: ["Motorista"] }];
  expect(ppe.getRecommendedPpeByRole("", entries)).toEqual(entries.slice(1));
  expect(ppe.getRecommendedPpeByRole("Motorista", entries)).toEqual(entries.slice(1));
  expect(ppe.validateDeliveryCompliance({}).issues).toHaveLength(4);
  expect(ppe.calculatePpeAlerts([{ caExpirationDate: "invalid" }]).expiredOrCanceled).toBe(1);
});
it("revalida o token da auditoria, oculta valores inválidos e envia só dados validados", async () => {
  m.verify.mockRejectedValueOnce(Error("expired")).mockResolvedValue({ uid: "user" });
  const run = () => executeAuthorizedAudit("demo", "c", {});
  await expect(run()).rejects.toMatchObject({ code: "unauthenticated" });
  m.profile.mockReturnValue({ role: "DOCTOR", servedCompanies: ["c"] });
  m.parse
    .mockReturnValueOnce({ success: false, error: { issues: [{ path: ["aso", "crm"] }] } })
    .mockReturnValue({ success: true, data: { id: "ok" } });
  expect((await run()).validationErrors).toEqual({ "aso.crm": ["Confira este campo."] });
  expect(m.audit).not.toHaveBeenCalled();
  m.audit.mockResolvedValue({ ok: true });
  expect(await run()).toEqual({ success: true, data: { ok: true } });
  expect(m.verify).toHaveBeenCalledWith("demo", true);
  expect(m.audit).toHaveBeenCalledWith({ id: "ok" });
});
