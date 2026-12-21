import { parseClaims } from "./claims";

type Profile = {
  role: string | null;
  companyId: string | null;
  tenantId: string | null;
  servedCompanies: string[];
};

// Only decide whether to mount the view. The API and Firestore still authorize each operation.
export function isGlobalAdministrator({ role, companyId, tenantId }: Profile) {
  return (
    role === "SUPER_ADMIN" ||
    (role === "ADMIN" && !tenantId && (!companyId || companyId === "nextcon"))
  );
}

function validCompany(id: string) {
  return (
    !!id &&
    id === id.trim() &&
    id.length <= 128 &&
    !["all", "unauthorized"].includes(id) &&
    !/[\/\\\u0000-\u001f]/.test(id)
  );
}

export function hasClinicalRole(role: string | null) {
  return ["SUPER_ADMIN", "ADMIN", "DOCTOR", "NURSE", "HEALTH_PROFESSIONAL"].includes(role || "");
}

export function canViewClinicalCompany(profile: Profile, id: string) {
  return (
    validCompany(id) &&
    hasClinicalRole(profile.role) &&
    (isGlobalAdministrator(profile) ||
      parseClaims(profile).tenantId === id ||
      profile.servedCompanies?.includes(id))
  );
}

export function canViewContracts(profile: Profile, id: string) {
  if (id !== "all" && !validCompany(id)) return false;
  const { role, tenantId } = parseClaims(profile);
  if (isGlobalAdministrator(profile)) return true;
  // The operational dashboard allows a company selection, not a corporate ledger.
  if (id === "all") return false;
  if (role === "OPERATIONS" && !tenantId) return true;
  return (
    tenantId === id &&
    [
      "ADMIN",
      "OPERATIONS",
      "CLIENT_ADMIN",
      "HR",
      "RH",
      "DOCTOR",
      "NURSE",
      "ENGINEER",
      "SAFETY_TECH",
      "HEALTH_PROFESSIONAL",
      "COMPLIANCE",
    ].includes(role)
  );
}
