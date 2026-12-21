// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as portal } from "../app/api/clinic-portal/route";
import { POST as upload } from "../app/api/clinic-portal/document/route";
import { POST as report } from "../app/api/compliance/reports/route";
const { db, file, verify } = vi.hoisted(() => {
  const db = {
    collection: vi.fn().mockReturnThis(),
    doc: vi.fn().mockReturnThis(),
    get: vi.fn(),
    runTransaction: (fn) => fn(db),
    create: vi.fn(),
    update: vi.fn(),
  };
  return {
    db,
    verify: vi.fn(),
    file: { save: vi.fn(), delete: vi.fn().mockRejectedValue(new Error("offline")) },
  };
});
vi.mock("../lib/firebase-admin", () => ({ adminDb: db, adminAuth: { verifyIdToken: verify } }));
vi.mock("../firebase/config", () => ({ firebaseConfig: { storageBucket: "demo" } }));
vi.mock("../lib/auth/require-auth", () => ({
  requireAuth: async () => ({ uid: "demo", role: "ADMIN" }),
  extractBearerToken: () => "example",
}));
vi.mock("../lib/auth/claims", () => ({ parseClaims: (p) => p }));
vi.mock("firebase-admin/storage", () => ({
  getStorage: () => ({ bucket: () => ({ file: () => file }) }),
}));
vi.mock("../services/compliance-reports", () => ({
  createComplianceReport: async () => "receipt",
}));
const id = "b".repeat(48);
const email = "doctor@example.org";
const payload = {
  requestId: "demo",
  clinicName: "Unidade",
  doctorEmail: email,
  receptionEmail: "",
  doctorName: "Exemplo",
  crm: "1",
  uf: "SP",
  days: 5,
  reviewed: true,
};
const owner = { role: "ADMIN" };
const order = {
  employeeName: "Teste",
  companyName: "Exemplo",
  cpf: "demo",
  cnpj: "demo",
  roleTitle: "Técnico",
  exams: [{ code: "a", name: "A" }],
  clinicPortalId: id,
};
const invitation = {
  grants: [{ role: "doctor", email }],
  version: 1,
  revoked: false,
  expiresAt: "2199-01-01",
  state: "draft",
};
const post = (data, headers = {}) =>
  new NextRequest("https://nai.test/", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(data),
  });
function answers(...values) {
  for (const data of values) db.get.mockResolvedValueOnce({ exists: !!data, data: () => data });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CLINIC_PORTAL_ENABLED", "true");
  verify.mockResolvedValue({ uid: "doctor", email, email_verified: true });
  db.get.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
it("exige cadastro completo e revoga apenas o convite do mesmo responsável", async () => {
  const invite = () => portal(post({ action: "invite", payload }));
  answers(owner, {}, owner, order, { ownerUid: "outro" }, owner, order, { ownerUid: "demo" });
  expect((await invite()).status).toBe(400);
  expect((await invite()).status).toBe(403);
  expect(db.update).not.toHaveBeenCalled();
  expect((await invite()).status).toBe(200);
  expect(db.update).toHaveBeenCalledWith(db, expect.objectContaining({ revoked: true }));
});
it("recusa sessão expirada, convite revogado e perfil de prestador restrito", async () => {
  verify.mockRejectedValueOnce(new Error());
  const read = () => portal(post({ action: "read", id }));
  expect((await read()).status).toBe(401);
  answers({ role: "SCOPED_PROVIDER" }, {}, { ...invitation, revoked: true });
  for (const message of ["CNPJs", "revogado"])
    expect((await (await read()).json()).error).toContain(message);
});
it("exige revisão e resultado completos para encaminhar à assinatura", async () => {
  const clinical = {
    attendanceDate: "2020-01-01",
    history: "",
    occupationalHistory: "",
    medications: "",
    complaints: "",
    vitalSigns: "",
    physicalExam: "",
    results: "",
    conduct: "",
    conclusion: "pendente",
    observations: "",
  };
  answers({}, invitation);
  const response = await portal(
    post({ action: "submit", id, version: 1, payload: clinical, reviewed: true })
  );
  expect((await response.json()).error).toContain("exame físico");
  expect(db.update).not.toHaveBeenCalled();
  expect((await portal(post({ action: "irregular" }))).status).toBe(400);
});
it("não registra PDF se a permissão for perdida durante a gravação", async () => {
  const send = (length = 100) => {
    const form = new FormData();
    form.set("id", id);
    form.set("attestation", "true");
    form.set(
      "file",
      new File(["%PDF-" + "a".repeat(length)], "demo.pdf", { type: "application/pdf" })
    );
    return upload(new NextRequest("https://nai.test/", { method: "POST", body: form }));
  };
  verify.mockRejectedValueOnce(new Error());
  expect((await send()).status).toBe(401);
  answers(
    {},
    {},
    invitation,
    {},
    { ...invitation, state: "awaiting_signature" },
    {},
    { ...invitation, revoked: true }
  );
  expect((await send(10)).status).toBe(400);
  expect((await send()).status).toBe(403);
  expect(file.save).not.toHaveBeenCalled();
  expect((await send()).status).toBe(403);
  expect(db.update).not.toHaveBeenCalled();
  expect(file.delete).toHaveBeenCalledTimes(1);
});
it("aplica limite por origem temporário aos relatos de conformidade", async () => {
  vi.useFakeTimers();
  vi.stubEnv("COMPLIANCE_APP_CHECK_ENFORCE", "false");
  const submit = (ip) => report(post({}, { "x-real-ip": ip }));
  for (let i = 0; i < 20; i++) expect((await submit("192.0.2.1")).status).toBe(201);
  expect((await submit("192.0.2.1")).status).toBe(429);
  expect((await submit("192.0.2.2")).status).toBe(201);
  vi.advanceTimersByTime(600001);
  expect((await submit("192.0.2.1")).status).toBe(201);
});
it("confirma convite ativo e preserva falhas internas do portal", async () => {
  answers({}, { ...invitation, state: "invited" });
  const confirm = () => portal(post({ action: "confirm", id, version: 1 }));
  expect((await (await confirm()).json()).state).toBe("confirmed");
  db.get.mockRejectedValueOnce(new Error("interno"));
  expect((await confirm()).status).toBe(500);
});

it("recusa novas origens no limite global e libera a fila ao expirar a janela", async () => {
  vi.useFakeTimers();
  vi.stubEnv("COMPLIANCE_APP_CHECK_ENFORCE", "true");
  vi.resetModules();
  const { POST } = await import("../app/api/compliance/reports/route");
  // Sem token a validação termina antes de consumir o corpo ou registrar o relato.
  const request = post({});
  const attempt = async (id) => {
    request.headers.set("x-real-ip", "2001:db8::" + id.toString(16));
    return (await POST(request)).status;
  };
  let deniedByAppCheck = 0;
  for (let i = 1; i <= 5000; i++) if ((await attempt(i)) === 403) deniedByAppCheck++;
  expect(deniedByAppCheck).toBe(5000);
  expect(await attempt(5001)).toBe(429);
  vi.advanceTimersByTime(600001);
  expect(await attempt(5001)).toBe(403);
});
