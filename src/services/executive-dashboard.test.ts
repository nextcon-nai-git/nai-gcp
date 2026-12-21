import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/auth-context";
const mock = vi.hoisted(() => ({
  collection: vi.fn(),
  avp: vi.fn(),
  roster: vi.fn(),
  failEmployees: false,
}));
vi.mock("@/lib/firebase-admin", () => ({ adminDb: { collection: mock.collection } }));
vi.mock("./avp-workforce", () => ({ getAvpWorkforce: mock.roster }));
vi.mock("@/services/avp-sheet-sync", () => ({ getAvpSnapshot: mock.avp }));
import { getExecutiveDashboard } from "./executive-dashboard";
const user = (role: AuthContext["role"], tenantId: string | null = null): AuthContext => ({
  uid: "synthetic",
  email: "synthetic@example.test",
  role,
  tenantId,
  servedCompanies: [],
  permissions: [],
});
const company = (id: string) => ({
  id,
  exists: true,
  data: () => ({
    name: `Company ${id}`,
    city: "Brasília",
    state: "DF",
    active: true,
    omie_app_secret: "NEVER_SERIALIZE",
  }),
});
beforeEach(() => {
  vi.clearAllMocks();
  mock.failEmployees = false;
  const subcollection = (name: string) => ({
    select: () => ({
      limit: () => ({
        get: async () => ({
          size: 1,
          docs: [
            {
              id: "task",
              data: () => ({
                title: "Synthetic task",
                status: "todo",
                dueDate: "2026-01-01",
                description: "PRIVATE_DESCRIPTION",
              }),
            },
          ],
        }),
      }),
    }),
    count: () => ({
      get: async () => {
        if (mock.failEmployees && name === "employees") throw new Error("offline");
        return { data: () => ({ count: name === "employees" ? 12 : 2 }) };
      },
    }),
    where: () => ({ count: () => ({ get: async () => ({ data: () => ({ count: 3 }) }) }) }),
  });
  mock.collection.mockImplementation(() => ({
    select: () => ({
      get: async () => ({ docs: [company("a"), company("b"), company("GRUPO_AVP")] }),
    }),
    doc: (id: string) => ({ get: async () => company(id), collection: subcollection }),
  }));
  mock.avp.mockResolvedValue({ revision: "", items: [], status: "CONFIGURATION_REQUIRED" });
});
describe("Dashboard server data boundary", () => {
  it("rejects a foreign company before reading the database", async () => {
    await expect(getExecutiveDashboard(user("HR", "a"), "b")).rejects.toThrow();
    expect(mock.collection).not.toHaveBeenCalled();
  });
  it("returns only a tenant's own aggregates and no raw sensitive fields", async () => {
    const result = await getExecutiveDashboard(user("HR", "a"), "all");
    expect(result.choices).toEqual([{ id: "a", name: "Company a" }]);
    expect(result.clients).toHaveLength(1);
    expect(result.clients[0]).toMatchObject({ employees: 12, pgr: 2, risksToReview: 3 });
    expect(JSON.stringify(result)).not.toMatch(/NEVER_SERIALIZE|PRIVATE_DESCRIPTION/);
    expect(mock.avp).not.toHaveBeenCalled();
    expect(mock.roster).not.toHaveBeenCalled();
  });
  it("keeps the AVP roster independent of the ASO queue", async () => {
    const source = {
      historical: { records: 5685, observedOn: "2026-10-16" },
      reading: null,
      issue: "configuration",
      source: "manual",
    };
    mock.roster.mockResolvedValue(source);
    mock.avp.mockRejectedValueOnce(new Error("offline"));
    expect((await getExecutiveDashboard(user("SUPER_ADMIN"), "all")).avpWorkforce).toEqual(source);
    expect((await getExecutiveDashboard(user("ADMIN"), "GRUPO_AVP")).avpWorkforce).toEqual(source);
  });
  it("does not read the internal SOC source in unrelated scopes or on a tenant profile", async () => {
    for (const [viewer, scope] of [
      [user("SUPER_ADMIN"), "a"],
      [user("HR", "GRUPO_AVP"), "all"],
      [user("OPERATIONS"), "all"],
    ] as const) {
      expect((await getExecutiveDashboard(viewer, scope)).avpWorkforce).toBeNull();
    }
    expect(mock.roster).not.toHaveBeenCalled();
  });
  it("keeps failed sources null and flags the incomplete view", async () => {
    mock.failEmployees = true;
    const result = await getExecutiveDashboard(user("SUPER_ADMIN"), "all");
    expect(result.clients.every((c) => c.employees === null)).toBe(true);
    expect(result.issues.some((s) => s.includes("colaboradores"))).toBe(true);
    expect(result.clients[0].tasks?.total).toBe(1);
    expect(result.avp).toBeNull();
  });
});

it("resolve seleção explícita fora da lista e assinala fontes parciais", async () => {
  const original = mock.collection.getMockImplementation()!;
  mock.collection.mockImplementationOnce(() => {
    const c = original();
    const doc = c.doc;
    return {
      ...c,
      doc: (id: string) => {
        const d = doc(id);
        return {
          ...d,
          collection: (name: string) =>
            name === "tasks"
              ? {
                  select: () => ({ limit: () => ({ get: async () => ({ docs: [], size: 501 }) }) }),
                }
              : d.collection(name),
        };
      },
    };
  });
  const scoped = await getExecutiveDashboard(user("SUPER_ADMIN"), "new");
  expect(scoped.clients.map((c) => c.id)).toEqual(["new"]);
  expect(scoped.issues.join(" ")).toContain("500");
  mock.roster.mockRejectedValueOnce(Error("offline"));
  mock.avp.mockResolvedValueOnce({ revision: "v1", items: [], status: "OK" });
  const data = await getExecutiveDashboard(user("ADMIN"), "GRUPO_AVP");
  expect(data.avp).not.toBeNull();
  expect(data.issues.join(" ")).toContain("cobertura");
});
