import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/auth-context";
import { inspectionEvidence } from "./agent-inspections";

const io = vi.hoisted(() => ({
  profile: vi.fn(),
  getAll: vi.fn(),
  collectionGroup: vi.fn(),
  select: vi.fn(),
  limit: vi.fn(),
  query: vi.fn(),
}));
vi.mock("@/lib/firebase-admin", () => ({
  adminDb: {
    collection: (name: string) => ({
      doc: (id: string) => (name === "users" ? { get: io.profile } : { id }),
    }),
    collectionGroup: io.collectionGroup,
    getAll: io.getAll,
  },
}));

const user: AuthContext = {
  uid: "internal",
  email: "admin@example.test",
  role: "ADMIN",
  tenantId: null,
  permissions: [],
  servedCompanies: [],
};
const units = ["privado", "inativo", "excluido"];
function row(path: string, data: Record<string, unknown>) {
  return { ref: { path }, data: () => data };
}
function risk(data: Record<string, unknown> = {}, company = units[0]) {
  return row("companies/" + company + "/risks/privado", {
    companyId: company,
    status: "identified",
    category: "ergonomico",
    hazard: "privado",
    owner: "privado",
    probability: 5,
    severity: 5,
    dueDate: "2027-01-30",
    ...data,
  });
}
const permit = (data: Record<string, unknown>) =>
  row("clinic_portal_private/pt-apr/companies/privado/permits/privado", {
    employeeName: "privado",
    status: "awaiting_review",
    createdAt: "2027-01-23T02:00:00Z",
    ...data,
  });
function source(...docs: ReturnType<typeof row>[]) {
  io.query.mockResolvedValue({ size: docs.length, docs });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-02-01T01:00:00Z"));
  io.profile.mockResolvedValue({ data: () => ({ role: "ADMIN" }) });
  io.collectionGroup.mockReturnValue({ select: io.select });
  io.select.mockReturnValue({ limit: io.limit });
  io.limit.mockReturnValue({ get: io.query });
  io.getAll.mockResolvedValue(
    units.map((id) => ({
      id,
      data: () => ({ active: id !== "inativo", isDeleted: id === "excluido" }),
    }))
  );
  source();
});
afterEach(() => {
  vi.useRealTimers();
});
describe("documentary inspection indicators", () => {
  it("requires a known agent and a current global grant before the group read", async () => {
    await expect(inspectionEvidence("unknown", user)).rejects.toMatchObject({ status: 400 });
    for (const actor of [
      { ...user, tenantId: "privado" },
      { ...user, role: "ENGINEER" as const, servedCompanies: units },
    ])
      await expect(inspectionEvidence("inspetor-virtual", actor)).rejects.toMatchObject({
        status: 403,
      });
    expect(io.profile).not.toHaveBeenCalled();
    for (const profile of [
      undefined,
      { role: "ADMIN", companyId: "privado" },
      { role: "SUPER_ADMIN", accessEnabled: false },
      { role: "ADMIN", isDeleted: true },
    ]) {
      io.profile.mockResolvedValue({ data: () => profile });
      await expect(inspectionEvidence("engenheiro-assistente", user)).rejects.toMatchObject({
        status: 403,
      });
    }
    expect(io.collectionGroup).not.toHaveBeenCalled();
  });
  it.each(["inspetor-virtual", "engenheiro-assistente", "ergonomista-assistente"])(
    "returns no unsupported conclusions with an empty source for %s",
    async (id) => {
      const result = await inspectionEvidence(id, user);
      expect(result.facts).toEqual([]);
      expect(result.source).toContain("sem registros");
      expect(io.getAll).not.toHaveBeenCalled();
    }
  );
  it("reads PT/APR statuses and waiting days in Brasília without personal or visual fields", async () => {
    source(
      permit({}),
      permit({ status: "awaiting_signature" }),
      permit({ createdAt: "2027-03-01" }),
      permit({ status: "invalid" }),
      permit({ companyId: "other" }),
      row("companies/privado/permits/privado", { status: "awaiting_review" })
    );
    const result = await inspectionEvidence("inspetor-virtual", user);
    expect(io.collectionGroup).toHaveBeenCalledWith("permits");
    expect(io.select.mock.calls[0]).toEqual([
      "companyId",
      "status",
      "isDeleted",
      "deletedAt",
      "restricted",
      "documentType",
      "createdAt",
    ]);
    expect(result.href).toBe("/risk-management/pt-apr");
    const facts = result.facts.join(" ");
    expect(facts).toContain("revisão da APR (2) ou assinatura (1)");
    expect(facts).toContain("desde a abertura (9)");
    expect(facts).toContain("Não houve inspeção visual");
    expect(JSON.stringify(result)).not.toContain("privado");
  });
  it("excludes invalid paths, inactive units, inconsistent parents, clinical, restricted or deleted records", async () => {
    source(
      risk(),
      risk({ companyId: "other" }),
      risk({ restricted: true }),
      risk({ documentType: "PCMSO" }),
      risk({ isDeleted: true }),
      risk({ deletedAt: 1 }),
      risk({}, "inativo"),
      risk({}, "excluido"),
      risk({}, "missing"),
      risk({}, "all"),
      row("archive/companies/privado/risks/id", risk().data())
    );
    const result = await inspectionEvidence("engenheiro-assistente", user);
    expect(io.collectionGroup).toHaveBeenCalledWith("risks");
    expect(io.select.mock.calls[0]).toEqual([
      "companyId",
      "status",
      "isDeleted",
      "deletedAt",
      "restricted",
      "documentType",
      "category",
      "assessmentStatus",
      "probability",
      "severity",
      "dueDate",
    ]);
    expect(result.facts.join(" ")).toContain("conferidos (1)");
    expect(JSON.stringify(result)).not.toContain("privado");
  });
  it("uses only documented scores and filters ergonomic risks before counting deadlines", async () => {
    source(
      risk(),
      risk({ category: "acidente" }),
      risk({ status: "controlled" }),
      risk({ status: "treating", probability: 3, severity: 4, dueDate: "2027-01-31" }),
      risk({
        probability: null,
        severity: null,
        assessmentStatus: "pending",
        dueDate: "2027-02-31",
      }),
      risk({ category: "other" }),
      risk({ status: "other" })
    );
    const engineering = await inspectionEvidence("engenheiro-assistente", user);
    expect(engineering.facts.join(" ")).toContain("conferidos (5)");
    const result = await inspectionEvidence("ergonomista-assistente", user);
    const facts = result.facts.join(" ");
    expect(facts).toContain("ergonômicos conferidos (4)");
    expect(facts).toContain("em aberto (3)");
    expect(facts).toContain("vencidos (1), vencendo hoje (1) e ausentes ou inválidos (1)");
    expect(facts).toContain("crítica (1), alta (1) ou sem dados válidos para pontuação (1)");
    expect(facts).toContain("pendentes em aberto (1)");
  });
  it("marks coverage partial when the 500-record bound is reached before category filtering", async () => {
    source(...Array.from({ length: 500 }, () => risk({ category: "acidente" })));
    const result = await inspectionEvidence("ergonomista-assistente", user);
    expect(io.limit).toHaveBeenCalledWith(500);
    expect(result.partial).toBe(true);
    expect(result.source).toContain("500 registros antes dos filtros");
    expect(result.facts).toEqual([]);
  });
  it("fails closed when the authoritative company read fails", async () => {
    source(risk());
    io.getAll.mockRejectedValue(new Error("indisponível"));
    await expect(inspectionEvidence("engenheiro-assistente", user)).rejects.toThrow("indisponível");
  });
});
