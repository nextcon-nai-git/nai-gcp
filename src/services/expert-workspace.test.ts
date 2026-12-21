import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  collection: vi.fn(),
  profile: {} as Record<string, unknown>,
  provider: {} as Record<string, unknown>,
  gets: [] as string[],
  profiles: 0,
  revoke: false,
  onTasksRead: vi.fn(),
}));
vi.mock("@/lib/firebase-admin", () => ({ adminDb: { collection: m.collection } }));
import { readExpertWorkspace } from "./expert-workspace";
import type { AuthContext } from "@/lib/auth/auth-context";
const actor: AuthContext = {
  uid: "expert",
  email: "expert@example.test",
  role: "SCOPED_PROVIDER",
  tenantId: null,
  permissions: [],
  servedCompanies: ["allowed"],
};
beforeEach(() => {
  m.gets = [];
  m.profiles = 0;
  m.revoke = false;
  m.onTasksRead.mockReset();
  m.profile = {
    role: "SCOPED_PROVIDER",
    accessEnabled: true,
    providerId: "provider",
    servedCompanies: ["allowed", "stale"],
  };
  m.provider = { email: actor.email, accessUid: actor.uid, servedCompanies: ["allowed"] };
  m.collection.mockImplementation((collection: string) => ({
    doc: (id: string) => ({
      get: async () => {
        m.gets.push(`${collection}/${id}`);
        const data =
          collection === "users"
            ? ++m.profiles > 1 && m.revoke
              ? { ...m.profile, accessEnabled: false }
              : m.profile
            : collection === "providers"
              ? m.provider
              : { name: "Unidade sintética", cnpj: "123", contract: "private", billing: "private" };
        return { id, exists: true, data: () => data };
      },
      collection: () => ({
        limit: () => ({
          get: async () => {
            m.onTasksRead();
            return {
              size: 1,
              docs: [
                {
                  id: "task",
                  data: () => ({
                    companyId: "allowed",
                    title: "Card sintético",
                    status: "todo",
                    contract: "private",
                  }),
                },
              ],
            };
          },
        }),
      }),
    }),
  }));
});
it("intersects the stored grant and current provider links, returning only projected data", async () => {
  const data = await readExpertWorkspace(actor, "allowed");
  expect(data.companies.map((c) => c.id)).toEqual(["allowed"]);
  expect(data.tasks.map((c) => c.title)).toEqual(["Card sintético"]);
  expect(JSON.stringify(data)).not.toContain("private");
  expect(m.gets).not.toContain("companies/stale");
});
it.each(["other", "stale", "all"])(
  "rejects an ungranted unit before any company query (%s)",
  async (id) => {
    await expect(readExpertWorkspace(actor, id)).rejects.toMatchObject({ status: 403 });
    expect(m.gets.some((p) => p.startsWith("companies/"))).toBe(false);
  }
);
it("rejects revocation during a read and a provider linked to someone else", async () => {
  m.revoke = true;
  await expect(readExpertWorkspace(actor, "allowed")).rejects.toMatchObject({ status: 403 });
  m.provider.accessUid = "other";
  await expect(readExpertWorkspace(actor, "allowed")).rejects.toMatchObject({ status: 403 });
});

it("rejects a deleted profile before reading company data", async () => {
  m.profile.isDeleted = true;
  await expect(readExpertWorkspace(actor, "allowed")).rejects.toMatchObject({ status: 403 });
  expect(m.gets.some((path) => path.startsWith("companies/"))).toBe(false);
});

it("withholds the workspace if the profile is deleted during the task query", async () => {
  m.onTasksRead.mockImplementation(() => {
    m.profile.isDeleted = true;
  });
  await expect(readExpertWorkspace(actor, "allowed")).rejects.toMatchObject({ status: 403 });
  expect(m.onTasksRead).toHaveBeenCalledOnce();
});
it("rejeita e-mail divergente ou prestador sem empresas", async () => {
  m.provider.email = "other@example.test";
  await expect(readExpertWorkspace(actor, "allowed")).rejects.toMatchObject({ status: 403 });
  m.provider.email = actor.email;
  m.provider.servedCompanies = [];
  await expect(readExpertWorkspace(actor, "allowed")).rejects.toThrow("Nenhuma");
});
it("filtra unidade removida e ordena tarefas da unidade disponível", async () => {
  const original = m.collection.getMockImplementation()!;
  let removed = true;
  m.collection.mockImplementation((name) =>
    name !== "companies"
      ? original(name)
      : {
          doc: () => ({
            get: async () => ({
              exists: !removed,
              id: "allowed",
              data: () => ({ name: "Unidade" }),
            }),
            collection: () => ({
              limit: () => ({
                get: async () => ({
                  docs: ["B", "A"].map((title) => ({ id: title, data: () => ({ title }) })),
                  size: 2,
                }),
              }),
            }),
          }),
        }
  );
  await expect(readExpertWorkspace(actor, "allowed")).rejects.toThrow("indisponível");
  removed = false;
  expect((await readExpertWorkspace(actor, "allowed")).tasks.map((t) => t.title)).toEqual([
    "A",
    "B",
  ]);
});
