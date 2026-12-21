// @vitest-environment node
import { it, vi, expect } from "vitest";
import { authenticateRequest, getTenantFromContext } from "../lib/auth/authorization";
import { requireRole } from "../lib/auth/require-role";
import { requirePermission } from "../lib/auth/require-permission";
import { requireTenant } from "../lib/auth/require-tenant";
import { handleAuthError } from "../lib/auth/errors";
const api = vi.hoisted(() => ({
  get: vi.fn(),
  where: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
}));
vi.mock("../lib/firebase-admin", () => ({ adminDb: { collection: () => api } }));
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: async () => ({ tenantId: "a" }) }));
const request = (headers) => new Request("https://example.invalid", { headers });
it("selects the signed-in account first and keeps global and scoped machine contexts distinct", async () => {
  const ctx = await authenticateRequest(
    request({ authorization: "Bearer fixture", "x-api-key": "sample" })
  );
  expect(ctx.type).toBe("USER");
  expect(getTenantFromContext(ctx)).toBe("a");
  expect(api.get).not.toHaveBeenCalled();
  for (const clientId of ["b", "GLOBAL"]) {
    api.get.mockResolvedValueOnce({
      empty: false,
      docs: [{ id: "k", data: () => ({ clientId, scopes: ["read"] }) }],
    });
    const machine = await authenticateRequest(request({ "x-nai-api-key": "fixture" }));
    expect(machine.type).toBe("API_KEY");
    expect(getTenantFromContext(machine)).toBe(clientId === "GLOBAL" ? null : "b");
  }
  await expect(authenticateRequest(request({}))).rejects.toMatchObject({ status: 401 });
  api.get.mockResolvedValueOnce({ empty: true });
  await expect(authenticateRequest(request({ "x-api-key": "retired" }))).rejects.toMatchObject({
    status: 401,
  });
  expect(handleAuthError(undefined).status).toBe(500);
});
it("checks tenant membership independently of roles and permissions", () => {
  const provider = { role: "PROVIDER", servedCompanies: ["a"], permissions: ["read"] };
  for (const check of [
    (user) => requireRole(user, ["PROVIDER"]),
    (user) => requireTenant(user, "a"),
    (user) => requirePermission(user, "read"),
  ]) {
    expect(() => check(null)).toThrow();
    expect(() => check(provider)).not.toThrow();
    expect(() => check({ role: "SUPER_ADMIN" })).not.toThrow();
  }
  expect(() => requireTenant(provider, "")).toThrow(/obrigatório/);
  expect(() => requireTenant(provider, "b")).toThrow(/credenciamento/);
  expect(() => requirePermission(provider, "write")).toThrow(/write/);
  expect(() => requirePermission({ ...provider, permissions: ["*"] }, "write")).not.toThrow();
});
