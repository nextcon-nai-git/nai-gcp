import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  create: vi.fn(),
  update: vi.fn(),
  revoke: vi.fn(),
  get: vi.fn(),
  byEmail: vi.fn(),
  reset: vi.fn(),
  failCompletionCommit: false,
  loseCompletionAck: false,
  loseAcquisitionAck: false,
  revokeAfterCompletion: false,
  seq: 0,
}));
vi.mock("@/lib/firebase-admin", () => {
  const ref = (path: string) => ({
    path,
    get: async () => ({
      exists: m.rows.has(path),
      data: () => (m.rows.has(path) ? { ...m.rows.get(path) } : undefined),
    }),
  });
  const apply = (r: { path: string }, data: Record<string, unknown>) =>
    m.rows.set(r.path, { ...m.rows.get(r.path), ...data });
  return {
    adminAuth: {
      createUser: m.create,
      updateUser: m.update,
      revokeRefreshTokens: m.revoke,
      getUser: m.get,
      getUserByEmail: m.byEmail,
      generatePasswordResetLink: m.reset,
    },
    adminDb: {
      collection: (c: string) => ({
        doc: (id = String(++m.seq)) => ref(`${c}/${id}`),
        limit: () => ({
          get: async () => ({
            size: 2,
            docs: ["a", "b"].map((id) => ({ id, data: () => ({ name: id }) })),
          }),
        }),
        add: async (data: Record<string, unknown>) => {
          m.rows.set(`${c}/audit-${++m.seq}`, data);
        },
      }),
      runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        const writes: Array<() => unknown> = [];
        let completion = false;
        let acquisition = false;
        const result = await fn({
          get: (r: ReturnType<typeof ref>) => r.get(),
          set: (r: ReturnType<typeof ref>, d: Record<string, unknown>) =>
            writes.push(() => apply(r, d)),
          update: (r: ReturnType<typeof ref>, d: Record<string, unknown>) => {
            if (typeof d.accessOperationId === "string") acquisition = true;
            writes.push(() => {
              if ("accessOperationId" in d && typeof d.accessOperationId !== "string") {
                const copy = { ...d };
                delete copy.accessOperationId;
                delete m.rows.get(r.path)!.accessOperationId;
                return apply(r, copy);
              }
              return apply(r, d);
            });
          },
          create: (r: ReturnType<typeof ref>, d: Record<string, unknown>) => {
            if (d.phase === "COMPLETED") completion = true;
            writes.push(() => apply(r, d));
          },
        });
        if (completion && m.failCompletionCommit) throw new Error("completion commit failed");
        writes.forEach((fn) => fn());
        if (completion && m.revokeAfterCompletion) m.rows.get("users/admin")!.accessEnabled = false;
        if (completion && m.loseCompletionAck) throw new Error("completion acknowledgement lost");
        if (acquisition && m.loseAcquisitionAck)
          throw new Error("acquisition acknowledgement lost");
        return result;
      },
    },
  };
});
import { manageUserAccess, previewUserAccess } from "./user-access";
import { createExpertAccount, previewExpertAccount } from "./expert-accounts";
import type { AuthContext } from "@/lib/auth/auth-context";
import { parseClaims } from "@/lib/auth/claims";
import { dashboardScope } from "@/lib/auth/dashboard-access";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { requirePgrCompany } from "@/lib/auth/require-pgr-access";
const admin: AuthContext = {
  uid: "admin",
  email: "admin@example.test",
  role: "SUPER_ADMIN",
  tenantId: null,
  servedCompanies: [],
  permissions: [],
};
beforeEach(() => {
  vi.clearAllMocks();
  m.rows.clear();
  m.seq = 0;
  m.failCompletionCommit = false;
  m.loseCompletionAck = false;
  m.loseAcquisitionAck = false;
  m.revokeAfterCompletion = false;
  m.rows.set("users/admin", { role: "SUPER_ADMIN", accessEnabled: true });
  m.rows.set("providers/p", {
    name: "Prestador teste",
    email: "provider@example.test",
    active: true,
    servedCompanies: ["a"],
  });
  m.rows.set("nxc_employees/e", {
    name: "Colaborador teste",
    email: "employee@example.test",
    status: "ATIVO",
  });
  m.rows.set("companies/a", { name: "A" });
  m.rows.set("companies/b", { name: "B" });
  m.byEmail.mockRejectedValue({ code: "auth/user-not-found" });
  m.create.mockResolvedValue({ uid: "new" });
  m.update.mockResolvedValue({});
  m.revoke.mockResolvedValue(undefined);
  m.get.mockResolvedValue({
    uid: "new",
    email: "provider@example.test",
    disabled: false,
    emailVerified: false,
    metadata: {},
  });
  m.reset.mockResolvedValue("https://auth.example.test/private-reset-link");
});
async function input(kind = "provider", id = "p", action = "create") {
  const p = await previewUserAccess(admin, kind, id);
  return {
    kind,
    id,
    action,
    revision: p.revision,
    role: "SCOPED_PROVIDER",
    companyIds: ["a"],
    password: "Synthetic-42",
  };
}
function existing(enabled = true) {
  Object.assign(m.rows.get("providers/p")!, { accessUid: "new" });
  m.rows.set("users/new", {
    providerId: "p",
    role: "SCOPED_PROVIDER",
    servedCompanies: ["a"],
    email: "provider@example.test",
    accessEnabled: enabled,
  });
  m.get.mockResolvedValue({
    uid: "new",
    email: "provider@example.test",
    disabled: !enabled,
    emailVerified: false,
    metadata: {},
  });
}
it.each(["ADMIN", "OPERATIONS", "SCOPED_PROVIDER", "GUEST"])(
  "denies %s management before Auth calls",
  async (role) => {
    await expect(manageUserAccess({ ...admin, role: role as never }, {})).rejects.toMatchObject({
      status: 403,
    });
    expect(m.create).not.toHaveBeenCalled();
  }
);
it.each(["suspended", "deleted", "demoted"])(
  "withholds an access preview if its administrator is %s during identity lookup",
  async (change) => {
    m.byEmail.mockImplementation(async () => {
      if (change === "suspended") m.rows.get("users/admin")!.accessEnabled = false;
      if (change === "deleted") m.rows.get("users/admin")!.isDeleted = true;
      if (change === "demoted") m.rows.get("users/admin")!.role = "OPERATIONS";
      throw { code: "auth/user-not-found" };
    });
    await expect(previewUserAccess(admin, "provider", "p")).rejects.toMatchObject({ status: 403 });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
    expect(m.revoke).not.toHaveBeenCalled();
  }
);
it("creates a disabled provider first, narrow profile and audit without secrets", async () => {
  const body = await input();
  await manageUserAccess(admin, body);
  expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ disabled: true }));
  expect(m.rows.get("users/new")).toMatchObject({
    role: "SCOPED_PROVIDER",
    providerId: "p",
    servedCompanies: ["a"],
    accessEnabled: true,
    permissions: [],
  });
  expect(m.revoke).toHaveBeenCalledWith("new");
  expect(JSON.stringify([...m.rows])).not.toContain(body.password);
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(true);
});
it("rejects grants outside provider assignments", async () => {
  await expect(
    manageUserAccess(admin, { ...(await input()), companyIds: ["b"] })
  ).rejects.toMatchObject({ status: 403 });
  expect(m.create).not.toHaveBeenCalled();
});
it("cannot promote a provider", async () => {
  await expect(
    manageUserAccess(admin, { ...(await input()), role: "ADMIN" })
  ).rejects.toMatchObject({ status: 403 });
});
it("rejects stale revisions and busy operations", async () => {
  const body = await input();
  m.rows.get("providers/p")!.email = "changed@example.test";
  await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 409 });
  const fresh = await input();
  m.rows.get("providers/p")!.accessOperationId = "other";
  await expect(manageUserAccess(admin, fresh)).rejects.toMatchObject({ status: 409 });
  expect(m.create).not.toHaveBeenCalled();
});
it("never adopts an existing identity", async () => {
  const body = await input();
  m.byEmail.mockResolvedValue({ uid: "unrelated" });
  await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 409 });
  expect(m.create).not.toHaveBeenCalled();
  expect(m.update).not.toHaveBeenCalled();
});
it("suspends profiles and revokes sessions", async () => {
  existing();
  await manageUserAccess(admin, await input("provider", "p", "disable"));
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect(m.update).toHaveBeenCalledWith("new", { disabled: true });
  expect(m.update).not.toHaveBeenCalledWith("new", { disabled: false });
});
it("generates reset link without reactivating suspended accounts or persisting link", async () => {
  existing(false);
  const result = await manageUserAccess(admin, await input("provider", "p", "reset-password"));
  expect(result.resetLink).toContain("private-reset-link");
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect(m.update).not.toHaveBeenCalledWith("new", { disabled: false });
  expect(JSON.stringify([...m.rows])).not.toContain("private-reset-link");
});
it("keeps access denied if Auth fails to enable", async () => {
  m.update.mockImplementation(async (_uid, changes) => {
    if (changes.disabled === false) throw new Error("auth unavailable");
  });
  await expect(manageUserAccess(admin, await input())).rejects.toThrow("auth unavailable");
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
});
it("refuses operations role with a misleading restricted-company selection", async () => {
  await expect(
    manageUserAccess(admin, { ...(await input("employee", "e")), role: "OPERATIONS" })
  ).rejects.toMatchObject({ status: 400 });
});
it("creates a scoped employee with no arbitrary permissions", async () => {
  await manageUserAccess(admin, {
    ...(await input("employee", "e")),
    role: "DOCTOR",
    permissions: ["*"],
  });
  expect(m.rows.get("users/new")).toMatchObject({
    role: "DOCTOR",
    employeeId: "e",
    companyId: "a",
    tenantId: "a",
    permissions: [],
  });
});
it("requires an active employee and rejects privileged roles", async () => {
  await expect(
    manageUserAccess(admin, { ...(await input("employee", "e")), role: "SUPER_ADMIN" })
  ).rejects.toMatchObject({ status: 400 });
  m.rows.get("nxc_employees/e")!.status = "INATIVO";
  await expect(
    manageUserAccess(admin, { ...(await input("employee", "e")), role: "DOCTOR" })
  ).rejects.toMatchObject({ status: 400 });
});
it("refuses cross-linked profiles", async () => {
  existing();
  m.rows.get("users/new")!.providerId = "other";
  await expect(
    manageUserAccess(admin, { kind: "provider", id: "p", action: "disable", revision: "old" })
  ).rejects.toMatchObject({ status: 409 });
  expect(m.update).not.toHaveBeenCalled();
});
it("updating grants preserves suspended status", async () => {
  existing(false);
  await manageUserAccess(admin, await input("provider", "p", "update"));
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect(m.update).not.toHaveBeenCalledWith("new", { disabled: false });
});
it.each(["suspended", "demoted", "removed", "deleted"])(
  "rejects a stale administrator context after the actor is %s",
  async (change) => {
    const body = await input();
    if (change === "suspended") m.rows.get("users/admin")!.accessEnabled = false;
    if (change === "demoted") m.rows.get("users/admin")!.role = "OPERATIONS";
    if (change === "removed") m.rows.delete("users/admin");
    if (change === "deleted") m.rows.get("users/admin")!.isDeleted = true;
    await expect(previewUserAccess(admin, "provider", "p")).rejects.toMatchObject({ status: 403 });
    await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 403 });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
    expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
  }
);
it("rechecks the administrator before creating an Auth identity", async () => {
  const body = await input();
  m.byEmail.mockImplementation(async () => {
    m.rows.get("users/admin")!.accessEnabled = false;
    throw Object.assign(new Error("User not found"), { code: "auth/user-not-found" });
  });
  await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 403 });
  expect(m.create).not.toHaveBeenCalled();
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
});
it("does not generate a reset credential after administrator revocation", async () => {
  existing();
  const body = await input("provider", "p", "reset-password");
  m.revoke.mockImplementation(async () => {
    m.rows.get("users/admin")!.role = "ADMIN";
  });
  await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 403 });
  expect(m.reset).not.toHaveBeenCalled();
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect(m.update).not.toHaveBeenCalledWith("new", { disabled: false });
});
it("keeps the NAI profile suspended after admin revocation during Auth enable", async () => {
  m.update.mockImplementation(async (_uid, changes) => {
    if (changes.disabled === false) m.rows.get("users/admin")!.accessEnabled = false;
  });
  await expect(manageUserAccess(admin, await input())).rejects.toMatchObject({ status: 403 });
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(false);
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
});
it("keeps the NAI profile suspended after administrator deletion during Auth enable", async () => {
  m.update.mockImplementation(async (_uid, changes) => {
    if (changes.disabled === false) m.rows.get("users/admin")!.isDeleted = true;
  });
  await expect(manageUserAccess(admin, await input())).rejects.toMatchObject({ status: 403 });
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(false);
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
});
it.each(["update", "enable", "reset-password"])(
  "does not %s a deleted target profile even if its access flag remains enabled",
  async (action) => {
    existing();
    m.rows.get("users/new")!.isDeleted = true;
    const preview = await previewUserAccess(admin, "provider", "p");
    expect(preview.account?.enabled).toBe(false);
    await expect(
      manageUserAccess(admin, { ...(await input("provider", "p", action)) })
    ).rejects.toMatchObject({ status: 409 });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.reset).not.toHaveBeenCalled();
    expect(m.rows.get("users/new")?.isDeleted).toBe(true);
  }
);
it("can still suspend the Auth identity and sessions of a deleted target profile", async () => {
  existing();
  m.rows.get("users/new")!.isDeleted = true;
  await manageUserAccess(admin, await input("provider", "p", "disable"));
  expect(m.update).toHaveBeenCalledWith("new", { disabled: true });
  expect(m.update).not.toHaveBeenCalledWith("new", { disabled: false });
  expect(m.revoke).toHaveBeenCalledWith("new");
  expect(m.rows.get("users/new")).toMatchObject({ isDeleted: true, accessEnabled: false });
});
it("does not commit a new grant after the target profile is deleted during Auth enable", async () => {
  m.update.mockImplementation(async (_uid, changes) => {
    if (changes.disabled === false) m.rows.get("users/new")!.isDeleted = true;
  });
  await expect(manageUserAccess(admin, await input())).rejects.toMatchObject({ status: 409 });
  expect(m.rows.get("users/new")).toMatchObject({ isDeleted: true, accessEnabled: false });
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(false);
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
});
it("creates an expert through the real canonical grant workflow with its legacy review fingerprint", async () => {
  const reviewed = await previewExpertAccount(admin, "p");
  const result = await createExpertAccount(admin, {
    providerId: "p",
    revision: reviewed.revision,
    password: "Synthetic-42",
  });
  expect(result).toEqual({ created: true, alreadyExists: false, email: "provider@example.test" });
  expect(m.rows.get("users/new")).toMatchObject({
    role: "SCOPED_PROVIDER",
    providerId: "p",
    servedCompanies: ["a"],
    accessEnabled: true,
    permissions: [],
  });
  expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ disabled: true }));
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(true);
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
});
it("keeps a grant blocked when an administrator is deleted through the expert creation entry point", async () => {
  const reviewed = await previewExpertAccount(admin, "p");
  m.update.mockImplementation(async (_uid, changes) => {
    if (changes.disabled === false) m.rows.get("users/admin")!.isDeleted = true;
  });
  await expect(
    createExpertAccount(admin, {
      providerId: "p",
      revision: reviewed.revision,
      password: "Synthetic-42",
    })
  ).rejects.toMatchObject({ status: 403 });
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(false);
});
it("withholds a reset link if its generation overlaps administrator revocation", async () => {
  existing(false);
  const body = await input("provider", "p", "reset-password");
  m.reset.mockImplementation(async () => {
    m.rows.get("users/admin")!.accessEnabled = false;
    return "https://auth.example.test/private-reset-link";
  });
  await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 403 });
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect(JSON.stringify([...m.rows])).not.toContain("private-reset-link");
});
it("releases its own reservation after a lost acquisition acknowledgement", async () => {
  const body = await input();
  m.loseAcquisitionAck = true;
  await expect(manageUserAccess(admin, body)).rejects.toThrow("acquisition acknowledgement lost");
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
  expect(m.create).not.toHaveBeenCalled();
  expect(m.rows.has("users/new")).toBe(false);
  m.loseAcquisitionAck = false;
  expect((await manageUserAccess(admin, body)).success).toBe(true);
  expect(m.create).toHaveBeenCalledOnce();
});
it("withholds a reset link after receipt recovery if the administrator was revoked", async () => {
  existing(false);
  const body = await input("provider", "p", "reset-password");
  m.loseCompletionAck = true;
  m.revokeAfterCompletion = true;
  await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 403 });
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(true);
  expect(JSON.stringify([...m.rows])).not.toContain("private-reset-link");
});
it("refuses to rewrite a profile linked to another record during token revocation", async () => {
  existing();
  const body = await input("provider", "p", "update");
  m.revoke.mockImplementation(async () => {
    m.rows.get("users/new")!.providerId = "another-provider";
  });
  await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 409 });
  expect(m.rows.get("users/new")?.providerId).toBe("another-provider");
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect(m.update).not.toHaveBeenCalledWith("new", { disabled: false });
});
it("does not publish an enabled profile without its completion audit", async () => {
  m.failCompletionCommit = true;
  await expect(manageUserAccess(admin, await input())).rejects.toThrow("completion commit failed");
  expect(m.rows.get("users/new")?.accessEnabled).toBe(false);
  expect([...m.rows.values()].some((d) => d.phase === "COMPLETED")).toBe(false);
  expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
});
it.each(["enable", "disable", "reset-password"])(
  "recovers a committed %s operation when only its acknowledgement is lost",
  async (action) => {
    existing();
    m.loseCompletionAck = true;
    const result = await manageUserAccess(admin, await input("provider", "p", action));
    expect(result.success).toBe(true);
    expect(m.rows.get("users/new")?.accessEnabled).toBe(action !== "disable");
    expect(m.rows.get("providers/p")?.accessOperationId).toBeUndefined();
    const audits = [...m.rows.values()].filter((d) => d.phase === "COMPLETED");
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action, actorUid: "admin", targetUid: "new" });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.reset).toHaveBeenCalledTimes(action === "reset-password" ? 1 : 0);
    expect(JSON.stringify([...m.rows])).not.toContain("private-reset-link");
  }
);
it.each(["create", "update"])(
  "writes a coherent internal scope for an explicit OPERATIONS %s",
  async (action) => {
    if (action === "update") {
      m.rows.get("nxc_employees/e")!.accessUid = "new";
      m.rows.set("users/new", {
        role: "OPERATIONS",
        employeeId: "e",
        companyId: "nextcon",
        tenantId: null,
        accessEnabled: true,
      });
      m.get.mockResolvedValue({
        uid: "new",
        email: "employee@example.test",
        disabled: false,
        metadata: {},
      });
    }
    await manageUserAccess(admin, {
      ...(await input("employee", "e", action)),
      role: "OPERATIONS",
      companyIds: [],
    });
    const profile = m.rows.get("users/new")!;
    expect(profile).toMatchObject({
      role: "OPERATIONS",
      employeeId: "e",
      companyId: null,
      tenantId: null,
      servedCompanies: [],
      permissions: [],
    });
    const claims = parseClaims(profile);
    const operator: AuthContext = {
      ...admin,
      uid: "new",
      role: claims.role,
      tenantId: claims.tenantId || null,
      servedCompanies: claims.servedCompanies || [],
      permissions: claims.permissions || [],
    };
    expect(dashboardScope(operator, "all")).toBeNull();
    expect(dashboardScope(operator, "a")).toBe("a");
    expect(() => requireFinancialAccess(operator)).toThrow();
    expect(() => requirePgrCompany(operator, "a")).toThrow();
    await expect(manageUserAccess(operator, {})).rejects.toMatchObject({ status: 403 });
  }
);

it("rejeita alteração inválida, empresa repetida, cadastro removido e senha curta", async () => {
  await expect(previewUserAccess(admin, "provider", "/")).rejects.toThrow("Cadastro inválido");
  const body = await input();
  for (const patch of [
    { action: "other" },
    { companyIds: "a" },
    { companyIds: ["a", "a"] },
    { password: "x" },
  ]) {
    await expect(manageUserAccess(admin, { ...body, ...patch })).rejects.toMatchObject({
      status: 400,
    });
  }
  await expect(
    manageUserAccess(admin, {
      ...(await input("employee", "e")),
      companyIds: ["a", "b"],
      role: "ENGINEER",
    })
  ).rejects.toThrow("uma empresa");
  await expect(
    createExpertAccount(admin, { providerId: "p", revision: "x", password: "x" })
  ).rejects.toMatchObject({ status: 400 });
  m.rows.delete("companies/a");
  await expect(manageUserAccess(admin, body)).rejects.toThrow("indisponível");
  await expect(previewExpertAccount(admin, "p")).rejects.toThrow("indisponível");
  expect(m.create).not.toHaveBeenCalled();
});
it("informa conta existente e rejeita identidade divergente sem alterar login", async () => {
  m.byEmail.mockResolvedValueOnce({ uid: "other" });
  expect((await previewUserAccess(admin, "provider", "p")).warning).toMatch(/Já existe/);
  existing();
  const body = await input("provider", "p", "update");
  m.get.mockResolvedValue({ email: "other@example.test" });
  await expect(previewUserAccess(admin, "provider", "p")).rejects.toThrow("inconsistente");
  await expect(manageUserAccess(admin, body)).rejects.toThrow("difere");
  expect(m.update).not.toHaveBeenCalled();
});
it.each(["create", "revoke", "enable"] as const)(
  "nega acesso após troca do e-mail em %s",
  async (stage) => {
    const body = await input();
    const change = () => {
      m.rows.get("providers/p")!.email = "changed@example.test";
    };
    if (stage === "create")
      m.create.mockImplementationOnce(async () => {
        change();
        return { uid: "new" };
      });
    if (stage === "revoke") m.revoke.mockImplementationOnce(async () => change());
    if (stage === "enable")
      m.update.mockImplementation(async (_id, patch) => {
        if (!patch.disabled) change();
      });
    await expect(manageUserAccess(admin, body)).rejects.toMatchObject({ status: 409 });
    expect(m.rows.get("users/new")?.accessEnabled).not.toBe(true);
  }
);
it.each(["revoke", "enable"])(
  "interrompe concessão se uma empresa for removida durante %s",
  async (stage) => {
    const body = await input();
    const change = () => {
      m.rows.get("providers/p")!.servedCompanies = [];
    };
    if (stage === "revoke") m.revoke.mockImplementationOnce(async () => change());
    if (stage === "enable")
      m.update.mockImplementation(async (_id, patch) => {
        if (!patch.disabled) change();
      });
    await expect(manageUserAccess(admin, body)).rejects.toThrow("Vínculos revogados");
    expect(m.rows.get("users/new")?.accessEnabled).not.toBe(true);
  }
);
it("não sobrescreve perfil que já exista para o UID retornado", async () => {
  m.rows.set("users/new", { role: "HR" });
  await expect(manageUserAccess(admin, await input())).rejects.toThrow("Perfil inconsistente");
  expect(m.rows.get("users/new")).toEqual({ role: "HR" });
});

it("impede alterar a própria conta se o perfil se tornar administrador após a prévia", async () => {
  existing();
  const body = await input("provider", "p", "disable");
  m.rows.set("users/new", { role: "SUPER_ADMIN", accessEnabled: true });
  await expect(manageUserAccess({ ...admin, uid: "new" }, body)).rejects.toMatchObject({
    status: 403,
    message: expect.stringContaining("próprio acesso"),
  });
  expect(m.rows.get("users/new")?.accessEnabled).toBe(true);
  expect(m.revoke).not.toHaveBeenCalled();
  expect(m.update).not.toHaveBeenCalled();
});
