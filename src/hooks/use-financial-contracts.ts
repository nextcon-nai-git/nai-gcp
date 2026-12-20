"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUser } from "@/firebase";
import { canViewContracts } from "@/lib/auth/view-access";
type Contract = {
  id: string;
  companyName: string;
  title: string;
  value: number | null;
  statusLabel?: string | null;
  fixedMonthly?: boolean;
};
export function useFinancialContracts(scope: string) {
  const profile = useUser();
  const { user, role, companyId, tenantId, isUserLoading, userError } = profile;
  const enabled = !!user?.uid && !isUserLoading && !userError && canViewContracts(profile, scope);
  const [revision, setRevision] = useState(0);
  // A → B → A must not revive the first response while the second A request is pending.
  const request = useMemo(
    () => (enabled && user ? { user, role, companyId, tenantId, scope, revision } : null),
    [enabled, user, role, companyId, tenantId, scope, revision]
  );
  const [result, setResult] = useState<{
    request: NonNullable<typeof request>;
    data: Contract[];
    error: string | null;
  } | null>(null);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const token = await request.user.getIdToken();
        if (signal.aborted) return;
        const response = await fetch(
          `/api/financial/contracts?company=${encodeURIComponent(request.scope)}`,
          {
            cache: "no-store",
            signal,
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Falha ao consultar contratos.");
        if (!Array.isArray(body.contracts)) throw new Error("Resposta de contratos inválida.");
        if (!signal.aborted) setResult({ request, data: body.contracts, error: null });
      } catch (e) {
        if (!signal.aborted) {
          setResult({
            request,
            data: [],
            error: e instanceof Error ? e.message : "Falha ao consultar contratos.",
          });
        }
      }
    })();
    return () => controller.abort();
  }, [request]);
  const current = result?.request === request ? result : null;
  return {
    data: current?.data ?? [],
    error: current?.error ?? null,
    isLoading: isUserLoading || (enabled && !current),
    refresh,
  };
}
