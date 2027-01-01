// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/auth-context";
import { BRITANIA_CNPJS } from "@/lib/britania-group";
import { operationsEvidence } from "./agent-operations";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  where: vi.fn(),
  select: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  suppliers: vi.fn(),
  doc: vi.fn(),
}));
vi.mock("@/lib/firebase-admin", () => {
  const collection = () => ({
    where: m.where.mockImplementation(collection),
    orderBy: m.orderBy.mockImplementation(collection),
    select: m.select.mockImplementation(collection),
    limit: m.limit.mockImplementation(collection),
    get: m.get,
    doc: m.doc.mockImplementation(() => ({ get: m.get, collection })),
  });
  return { adminDb: { collection, collectionGroup: collection } };
});
vi.mock("./supplier-qualification", () => ({ getSuppliers: m.suppliers }));
const user: AuthContext = {
  role: "ADMIN",
  uid: "sensitive",
  tenantId: null,
  email: "person@example.test",
  servedCompanies: [],
  permissions: [],
};
const hash = "a".repeat(64);
const today = "2027-01-02";
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(today + "T20:00:00Z"));
  vi.clearAllMocks();
  m.suppliers.mockResolvedValue({ applications: [] });
});
afterEach(() => vi.useRealTimers());
function rows(...items: Record<string, unknown>[]) {
  m.get.mockResolvedValue({
    size: items.length,
    docs: items.map((data, n) => ({
      id: "sensitive" + n,
      ref: { path: data.path || "companies/sensitive/tasks/" + n },
      data: () => data,
    })),
  });
}
async function verify(id: string) {
  const report = await operationsEvidence(id, user);
  expect(report.href).toMatch(/^\//);
  expect(JSON.stringify(report)).not.toMatch(
    /sensitive|@example|ignore|\d{11}|a{64}|mail\.google/i
  );
  expect(report.facts.length).toBeLessThanOrEqual(12);
  expect(report.facts.every((f) => f.length <= 350)).toBe(true);
  return report.facts.join(" ");
}
it("rejects scoped access before touching data and keeps service-specific restrictions", async () => {
  for (const role of [
    "CLIENT_ADMIN",
    "OPERATIONS",
    "PROVIDER",
    "SCOPED_PROVIDER",
    "ADMIN",
  ] as const) {
    await expect(
      operationsEvidence("credenciamento", {
        ...user,
        role,
        tenantId: role === "ADMIN" ? "unit" : null,
      })
    ).rejects.toMatchObject({ status: 403 });
  }
  const root = { ...user, role: "SUPER_ADMIN" as const, tenantId: "nextcon" };
  await expect(operationsEvidence("auditor-asos", root)).rejects.toMatchObject({ status: 403 });
  expect(m.get).not.toHaveBeenCalled();
  expect(m.suppliers).not.toHaveBeenCalled();
  rows({ status: "prospecting" });
  expect((await operationsEvidence("diretor-comercial", root)).facts.length).toBeGreaterThan(0);
});

it("filters foreign task paths, hidden and deleted cards and qualifies contacts without exporting them", async () => {
  rows(
    {
      status: "Prospecção",
      companyName: "Sensitive Ltda",
      contactEmail: user.email,
      dueDate: "2027-01-01",
    },
    {
      status: "prospecting",
      companyName: "sênsitive ltda",
      emailThreadUrl: "https://mail.google.com/ignore",
      contactEmail: "invalid",
    },
    { status: "sent", dueDate: "2027-01-01" },
    { status: "Implantação Projeto" },
    { status: "approved", type: "pericia_medica" },
    { status: "sent", path: "other/sensitive/tasks/0" },
    { status: "sent", restricted: true },
    { status: "to_review", deletedAt: "2027-01-01" },
    { status: "prospecting", isDeleted: true }
  );
  expect(await verify("diretor-comercial")).toContain(
    "Funil: 4 cards. Prospecção: 2. A revisar: 0. Enviados: 1."
  );
  expect(await verify("cacador-clientes")).toContain(
    "Repetições de nome normalizado a conferir: 1."
  );
  expect(await verify("investigador-comercial")).toContain("link de conversa para investigar: 1");
  expect(m.where).toHaveBeenCalledWith(
    "status",
    "in",
    expect.arrayContaining(["prospecting", "sent"])
  );
  expect(m.limit).toHaveBeenCalledWith(501);
  rows(
    { status: "doing", dueDate: "2027-01-01" },
    { status: "done" },
    { status: "todo", dueDate: "2027-01-04" }
  );
  expect(await verify("diretor-executivo")).toContain(
    "Pendências vencidas: 1. Vencimento entre hoje e os próximos 7 dias: 1."
  );
  expect(m.orderBy).toHaveBeenCalledWith("createdAt", "desc");
});

it("marks truncated views and does not extrapolate", async () => {
  rows(...Array.from({ length: 501 }, () => ({ status: "prospecting" })));
  const report = await operationsEvidence("diretor-comercial", user);
  expect(report.partial).toBe(true);
  expect(report.facts[0]).toContain("500 cards");
  expect(report.source).toContain("recorte");
});

it("distinguishes contractors, clinics and supplier application review", async () => {
  rows(
    { type: "NURSE", active: true, name: "sensitive" },
    { type: "DOCTOR", active: true, isDeleted: true }
  );
  expect(await verify("recrutador")).toContain("Enfermagem e técnicos: 1");
  rows(
    { type: "CLINIC", active: true, servedCompanies: ["sensitive"] },
    { type: "HOSPITAL", active: false }
  );
  expect(await verify("credenciamento")).toContain("Com vínculo e sem e-mail em formato válido: 1");
  m.suppliers.mockResolvedValue({
    applications: [
      { status: "submitted", issues: ["sensitive"] },
      { status: "approved", current: false },
      { status: "approved", current: true },
    ],
  });
  const facts = await verify("credenciamento");
  expect(facts).toContain("Vigentes: 1. Aprovados sem validade atual: 1");
  expect(facts).toContain("Submetidos com pendências de requisitos: 1");
});

it("checks only published city aggregates, distinguishes missing and stale readings, rejects broken manifests", async () => {
  function version(checkedAt: string, n = 3) {
    m.get
      .mockResolvedValueOnce({
        data: () => ({ sourceVersion: hash, checkedAt, status: "CONNECTED" }),
      })
      .mockResolvedValueOnce({ data: () => ({ parts: { cities: 1 }, sizes: { cities: n } }) })
      .mockResolvedValueOnce({
        data: () => ({
          items: [
            { listed: 8, review: 0, contracted: 2, minClinicalCents: 4001, city: "sensitive" },
            { listed: 1, review: 2, contracted: 0, minClinicalCents: null },
            { listed: 0, review: 0, contracted: 0, minClinicalCents: 4500 },
          ],
        }),
      });
  }
  version(new Date().toISOString());
  expect(await verify("negociador")).toContain(
    "Registros listados nesses municípios acima de R$ 40: 8."
  );
  expect(m.doc.mock.calls.flat()).toEqual(["avp_periodic_control", hash, "cities-0"]);
  version("2026-12-01");
  expect((await operationsEvidence("negociador", user)).partial).toBe(true);
  version("2026-12-01", 4);
  await expect(operationsEvidence("negociador", user)).rejects.toThrow("incompleta");
});

it("flags document and kit mismatches and checks scheduling in São Paulo without patient data", async () => {
  const complete = {
    status: "delivered",
    aso: { hash, examDate: today },
    archive: { hash },
    delivery: { hash },
    review: { hash, documentChecked: true, identityConfirmed: true },
  };
  rows(
    complete,
    { ...complete, delivery: { hash: "sensitive" } },
    { status: "received" },
    { status: "kit_sent", appointment: { date: "2027-01-01" }, mailLock: { kind: "kit" } },
    { status: "scheduled", appointment: { date: today }, clinic: { id: "sensitive" } },
    { status: "unknown" }
  );
  const audit = await verify("auditor-asos");
  expect(audit).toContain("ausente ou divergente: 2");
  expect(audit).toContain("comparecimento informado: 1");
  const quality = await verify("auditor-qualidade");
  expect(quality).toContain("sem correspondência documental: 1");
  expect(quality).toContain("Situação não reconhecida: 1");
  expect(await verify("telefonista")).toContain("Para hoje: 1. Anteriores a hoje, a conferir: 1.");
  expect(m.select.mock.calls.flat()).not.toContain("employeeName");
  expect(m.select.mock.calls.at(-1)).toEqual(["appointment.date", "clinic.id", "status"]);
});

it("counts discrepancies in a validated private FAP dossier without returning identities", async () => {
  m.get.mockResolvedValue({
    exists: true,
    data: () => ({
      dossier: {
        version: 1,
        sourceName: "sensitive",
        sha256: hash,
        controlName: "",
        controlSha256: "",
        cases: [
          {
            name: "sensitive",
            key: "00000000000",
            sourceCnpj: BRITANIA_CNPJS[0],
            reportedCnpjs: [BRITANIA_CNPJS[1]],
            sourcePath: "sensitive",
            hasRegistration: true,
            registration: "",
            jobTitles: [],
            department: "",
            admission: "2026-10-20",
            termination: "2026-09-01",
            benefits: "",
            dib: "",
            ddb: "",
            cost: null,
            alerts: "",
            rhNotes: "",
            leaves: [],
          },
        ],
      },
    }),
  });
  const facts = await verify("investigador-fap");
  expect(facts).toContain("Sem custo numérico: 1");
  expect(facts).toContain("sem correspondência na origem: 1");
  expect(facts).toContain("desligamento anterior à admissão: 1");
});

it("returns no claims without evidence or for unsupported agents", async () => {
  rows();
  for (const id of [
    "diretor-comercial",
    "cacador-clientes",
    "investigador-comercial",
    "diretor-executivo",
    "auditor-asos",
    "negociador",
    "investigador-fap",
    "recrutador",
    "credenciamento",
    "desconhecido",
  ]) {
    if (id === "negociador") m.get.mockResolvedValueOnce({ data: () => undefined });
    expect(await verify(id)).toBe("");
  }
});
