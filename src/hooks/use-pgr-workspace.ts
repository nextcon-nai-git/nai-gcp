"use client";
import { notifyTaskUpdated, taskUpdatedEvent } from "@/lib/task-updates";
import { pgrRequestHeaders } from "@/lib/pgr-request-headers";
import * as React from "react";
import { useUser } from "@/firebase";
import type { PgrCompany } from "@/lib/pgr-schema";

function usePgrQuery<T>(
  url: string | null,
  field: "companies" | "tasks" | "risks",
  enabled: boolean,
  refresh: boolean
) {
  const { user, role, companyId, tenantId, servedCompanies, isUserLoading, userError } = useUser();
  const scopeKey = JSON.stringify([
    role,
    companyId,
    tenantId,
    [...new Set(servedCompanies || [])].sort(),
  ]);
  const profileReady = !isUserLoading && !userError;
  const target = React.useMemo(
    () => ({ user, url, field, enabled, refresh, scopeKey, profileReady }),
    [user, url, field, enabled, refresh, scopeKey, profileReady]
  );
  const ready = !!target.user && !!target.url && target.enabled && target.profileReady;
  const [state, setState] = React.useState<{
    target: typeof target;
    data: T[];
    loading: boolean;
    error: string;
  } | null>(null);
  const [attempt, retry] = React.useReducer((value: number) => value + 1, 0);
  React.useEffect(() => {
    if (!target.user || !target.url || !target.enabled || !target.profileReady) return;
    const { user, url, field } = target;
    let stopped = false;
    let sequence = 0;
    let controller: AbortController | null = null;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      const request = ++sequence;
      clearTimeout(deadline);
      controller?.abort();
      const currentController = new AbortController();
      controller = currentController;
      const current = () => !stopped && request === sequence && !currentController.signal.aborted;
      // Bound the entire read, including authentication and JSON decoding, before the next poll.
      deadline = setTimeout(() => {
        if (!current()) return;
        currentController.abort();
        setState({
          target,
          data: [],
          loading: false,
          error: "A consulta demorou mais de 25 segundos. Confira a conexão e tente novamente.",
        });
      }, 25000);
      setState((previous) => ({
        target,
        data: previous?.target === target ? previous.data : [],
        loading: true,
        error: "",
      }));
      try {
        const headers = await pgrRequestHeaders(user);
        if (!current()) return;
        const response = await fetch(url, {
          headers,
          cache: "no-store",
          signal: currentController.signal,
        });
        if (!current()) return;
        if (response.status === 401 || response.status === 403) {
          throw new Error("Acesso negado");
        }
        const body = await response.json();
        if (!response.ok)
          throw new Error(typeof body?.error === "string" ? body.error : "Consulta indisponível.");
        if (!body || !Array.isArray(body[field]))
          throw new Error("O servidor não retornou uma lista válida.");
        if (current())
          setState({
            target,
            data: body[field],
            loading: false,
            error: body.limited
              ? "Exibidos os primeiros 500 registros; refine a unidade ou consulte o PGR original."
              : "",
          });
      } catch (error) {
        if (current())
          setState({
            target,
            data: [],
            loading: false,
            error:
              error instanceof Error &&
              !(error instanceof SyntaxError || error instanceof TypeError)
                ? error.message
                : "Consulta indisponível. Confira a conexão e tente novamente.",
          });
      } finally {
        if (request === sequence) clearTimeout(deadline);
      }
    }
    void load();
    const timer = target.refresh ? setInterval(load, 30000) : undefined;
    if (target.refresh) {
      window.addEventListener(taskUpdatedEvent, load);
      window.addEventListener("focus", load);
    }
    return () => {
      stopped = true;
      clearTimeout(deadline);
      controller?.abort();
      if (timer !== undefined) clearInterval(timer);
      if (target.refresh) {
        window.removeEventListener(taskUpdatedEvent, load);
        window.removeEventListener("focus", load);
      }
    };
  }, [target, attempt]);
  // Passive-effect resets expose one render of the previous scope. Derive the
  // visible state from the exact session, endpoint and enabled state instead.
  if (!ready) return { data: [] as T[], loading: false, error: "", retry };
  if (state?.target !== target) return { data: [] as T[], loading: true, error: "", retry };
  return { data: state.data, loading: state.loading, error: state.error, retry };
}

export function usePgrCompanies(enabled: boolean) {
  return usePgrQuery<PgrCompany>("/api/pgr/records", "companies", enabled, false);
}
export function usePgrCollection<T>(
  kind: "tasks" | "risks",
  companyId: string | null,
  enabled: boolean
) {
  const url = companyId ? "/api/pgr/" + kind + "?companyId=" + encodeURIComponent(companyId) : null;
  return usePgrQuery<T>(url, kind, enabled, true);
}
export async function updatePgrTask(
  user: { getIdToken: () => Promise<string> },
  companyId: string,
  taskId: string,
  patch: Record<string, unknown>
) {
  const r = await fetch("/api/pgr/tasks", {
    method: "PATCH",
    headers: await pgrRequestHeaders(user, true),
    body: JSON.stringify({ companyId, taskId, patch }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "O card não foi atualizado.");
  notifyTaskUpdated();
}

export function useOperationalTaskList<T>(
  company: string | null,
  recent = false,
  board?: "commercial"
) {
  const url = company
    ? "/api/operational/tasks?" +
      new URLSearchParams({
        company,
        order: recent ? "recent" : "due",
        ...(board ? { board } : {}),
      })
    : null;
  return usePgrQuery<T>(url, "tasks", !!company, true);
}
