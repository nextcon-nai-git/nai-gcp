/** Shared by the provider directory, Home Care and the authenticated materials endpoint. */
export function isProviderStaff(
  role?: string | null,
  tenantId?: string | null,
  companyId?: string | null
) {
  return (
    role === "SUPER_ADMIN" ||
    ((role === "ADMIN" || role === "OPERATIONS") &&
      !tenantId &&
      (!companyId || companyId === "nextcon"))
  );
}
