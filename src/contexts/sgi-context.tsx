"use client";

import * as React from "react";
import { useUser } from "@/firebase";

interface SgiContextType {
  activeClientId: string;
  setActiveClientId: (id: string) => void;
  isGlobalView: boolean;
  isStaff: boolean;
  isGlobalStaff: boolean;
  canBrowseAllCompanies: boolean;
  isAuthorizedProvider: boolean;
  authorizedCompanies: string[];
  isLoading: boolean;
}

const SgiContext = React.createContext<SgiContextType | undefined>(undefined);

// Internal view markers cannot stand in for authorized tenant IDs.
function isCompanyId(id: string | null | undefined): id is string {
  return typeof id === "string" && !!id.trim() && id !== "all" && id !== "unauthorized";
}

/**
 * ENGINE DE GOVERNANÇA SGI v4.0 (Zero-Trust)
 * Gerencia o isolamento multi-tenant e a reatividade do sistema estritamente
 * a partir das Custom Claims e papéis RBAC emitidos pelo backend.
 * O frontend apenas reflete as permissões concedidas.
 */
export function SgiProvider({ children }: { children: React.ReactNode }) {
  const {
    user,
    role,
    companyId: legacyCompanyId,
    tenantId,
    servedCompanies: served,
    isUserLoading,
    userError,
  } = useUser();
  const sessionReady = !!user?.uid && !isUserLoading && !userError;
  const assigned = tenantId || legacyCompanyId;
  const companyId = sessionReady && isCompanyId(assigned) ? assigned : null;
  // useUser can supply a fresh array on every render. Preserve a pending
  // selection across identical claims, but invalidate it on a scope change.
  const servedKey = JSON.stringify(
    sessionReady && Array.isArray(served) ? served.filter(isCompanyId) : []
  );
  const servedCompanies = React.useMemo(() => JSON.parse(servedKey) as string[], [servedKey]);
  // A shared browser can switch accounts without remounting this provider.
  // Never adopt the old unscoped preference, whose owner is unknown.
  const uid = user?.uid;
  const preference = uid ? "nai_active_client_id:" + uid : null;
  const restored = React.useMemo(() => {
    if (preference && typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(preference);
        if (saved?.trim() && saved !== "unauthorized") return saved;
      } catch {
        // Storage may be unavailable in a private browsing session.
      }
    }
    return "all";
  }, [preference]);
  const [choice, setChoice] = React.useState<{ owner: string | null; id: string } | null>(null);
  const activeClientId = choice?.owner === preference ? choice.id : restored;

  const roleUpper = sessionReady ? (role || "").toUpperCase() : "";
  const isProvider = roleUpper === "PROVIDER";
  const isScopedClinical = ["ADMIN", "DOCTOR", "NURSE", "HEALTH_PROFESSIONAL"].includes(roleUpper);

  const allowedForProvider = React.useMemo(() => {
    if (servedCompanies.length > 0) {
      return servedCompanies;
    }
    if (companyId) {
      return [companyId];
    }
    return [];
  }, [servedCompanies, companyId]);
  const allowedForDoctor = React.useMemo(
    () => [...new Set([...servedCompanies, ...(companyId ? [companyId] : [])])],
    [servedCompanies, companyId]
  );

  // Determina se o usuário é do Time Central Nextcon / Super Admin (Sem amarras a uma única empresa)
  const isGlobalStaff = React.useMemo(() => {
    return (
      !isUserLoading &&
      (roleUpper === "SUPER_ADMIN" ||
        (roleUpper === "ADMIN" && !tenantId && (!legacyCompanyId || legacyCompanyId === "nextcon")))
    );
  }, [roleUpper, tenantId, legacyCompanyId, isUserLoading]);
  // Operations may browse the operational directory without acquiring the
  // global clinical/admin capability consumed by other pages.
  const canBrowseAllCompanies =
    isGlobalStaff ||
    (!isUserLoading &&
      roleUpper === "OPERATIONS" &&
      !tenantId &&
      (!legacyCompanyId || legacyCompanyId === "nextcon"));

  // Determina se o usuário possui qualquer papel técnico/administrativo
  const isAnyStaff = React.useMemo(
    () => ["SUPER_ADMIN", "ADMIN", "ENGINEER", "DOCTOR", "PROVIDER", "AUDITOR"].includes(roleUpper),
    [roleUpper]
  );

  const currentSelector = React.useRef<SgiContextType["setActiveClientId"] | null>(null);
  const setActiveClientId = React.useCallback(
    function select(id: string) {
      if (
        currentSelector.current !== select ||
        !sessionReady ||
        !id.trim() ||
        id === "unauthorized"
      )
        return;
      const selectable =
        canBrowseAllCompanies ||
        (isProvider && allowedForProvider.includes(id)) ||
        (isScopedClinical && allowedForDoctor.includes(id));
      const ownCompany = !isProvider && roleUpper && roleUpper !== "GUEST" && id === companyId;
      if (!selectable && !ownCompany) return;
      setChoice({ owner: preference, id });
      if (selectable && preference && typeof window !== "undefined") {
        try {
          localStorage.setItem(preference, id);
        } catch {
          // The current account can still switch units in memory.
        }
      }
    },
    [
      sessionReady,
      preference,
      canBrowseAllCompanies,
      companyId,
      isProvider,
      isScopedClinical,
      allowedForProvider,
      allowedForDoctor,
      roleUpper,
    ]
  );
  // A delayed callback can retain the prior account's permissions. Only the
  // selector committed for the current scope may write state or storage.
  React.useLayoutEffect(() => {
    currentSelector.current = setActiveClientId;
    return () => {
      currentSelector.current = null;
    };
  }, [setActiveClientId]);

  // Derive the visible tenant in the same render as the permissions. Waiting
  // for an effect exposed the previous account's selection to data hooks.
  const scopedClientId = !sessionReady
    ? "unauthorized"
    : canBrowseAllCompanies
      ? activeClientId
      : isProvider
        ? allowedForProvider.includes(activeClientId)
          ? activeClientId
          : allowedForProvider[0] || "unauthorized"
        : isScopedClinical
          ? allowedForDoctor.includes(activeClientId)
            ? activeClientId
            : allowedForDoctor[0] || "unauthorized"
          : roleUpper && roleUpper !== "GUEST" && companyId
            ? companyId
            : "unauthorized";

  const value = React.useMemo(
    () => ({
      activeClientId: scopedClientId,
      setActiveClientId,
      isGlobalView: isGlobalStaff && scopedClientId === "all",
      isStaff: isAnyStaff,
      isGlobalStaff,
      canBrowseAllCompanies,
      isAuthorizedProvider: isProvider,
      authorizedCompanies: isScopedClinical ? allowedForDoctor : allowedForProvider,
      isLoading: isUserLoading,
    }),
    [
      scopedClientId,
      setActiveClientId,
      isGlobalStaff,
      canBrowseAllCompanies,
      isAnyStaff,
      isProvider,
      isScopedClinical,
      allowedForProvider,
      allowedForDoctor,
      isUserLoading,
    ]
  );

  return <SgiContext.Provider value={value}>{children}</SgiContext.Provider>;
}

export function useSgi() {
  const context = React.useContext(SgiContext);
  if (!context) {
    throw new Error("useSgi deve ser utilizado dentro de um SgiProvider");
  }
  return context;
}
