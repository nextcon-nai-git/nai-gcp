import { expect, it } from "vitest";
import { USER_ROLES, type AuthContext } from "./auth-context";
import { parseClaims } from "./claims";
import { dashboardScope } from "./dashboard-access";
import { requireClinicalAccess } from "./require-clinical-access";
import { canViewClinicalCompany, canViewContracts, isGlobalAdministrator } from "./view-access";

function permitted(check: () => void) {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

it.each(USER_ROLES)("mantém a tela de %s dentro dos limites do servidor", (role) => {
  for (const binding of [
    { companyId: null, tenantId: null },
    { companyId: "nextcon", tenantId: null },
    { companyId: "legacy", tenantId: "primary" },
    { companyId: "legacy", tenantId: null },
  ]) {
    const profile = { role, ...binding, servedCompanies: ["served"] };
    const user: AuthContext = {
      uid: "synthetic",
      email: "",
      role,
      tenantId: parseClaims(profile).tenantId || null,
      permissions: [],
      servedCompanies: profile.servedCompanies,
    };
    for (const company of ["legacy", "primary", "served", "other"]) {
      expect(canViewClinicalCompany(profile, company)).toBe(
        permitted(() => requireClinicalAccess(user, company))
      );
      const allowed =
        role !== "PROVIDER" &&
        role !== "SCOPED_PROVIDER" &&
        permitted(() => dashboardScope(user, company));
      expect(canViewContracts(profile, company)).toBe(allowed);
    }
    const global = role === "SUPER_ADMIN" || (role === "ADMIN" && !user.tenantId);
    expect(isGlobalAdministrator(profile)).toBe(global);
    expect(canViewContracts(profile, "all")).toBe(global);
  }
});
it.each(["", "unauthorized", "other/bad", " other", "x".repeat(129)])(
  "não monta a consulta para escopo inválido %s",
  (id) => {
    const profile = { role: "SUPER_ADMIN", companyId: null, tenantId: null, servedCompanies: [] };
    expect(canViewClinicalCompany(profile, id)).toBe(false);
    expect(canViewContracts(profile, id)).toBe(false);
  }
);
