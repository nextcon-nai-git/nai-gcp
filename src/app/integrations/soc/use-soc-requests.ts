"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

export const SOC_REQUEST_TIMEOUT_MS = 45000;

export class SocHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export type SocRequest = {
  readonly signal: AbortSignal;
  readonly dispatched: boolean;
  isCurrent: () => boolean;
  wait: <T>(work: () => Promise<T>) => Promise<T>;
  json: <T>(
    url: string,
    user: { getIdToken: () => Promise<string> },
    init?: Pick<RequestInit, "method" | "body">
  ) => Promise<T>;
  cancel: () => void;
  finish: () => void;
};

/** One deadline covers identity, transport and body; unmount cancels every pending stage. */
export function useSocRequests() {
  const mounted = useRef(false);
  const pending = useRef(new Set<SocRequest>());
  useLayoutEffect(() => {
    mounted.current = true;
    const requests = pending.current;
    return () => {
      mounted.current = false;
      for (const request of requests) request.cancel();
      requests.clear();
    };
  }, []);

  return useCallback((): SocRequest | null => {
    if (!mounted.current) return null;
    const controller = new AbortController();
    let cancelled = false;
    let dispatched = false;
    const timeout = setTimeout(
      () =>
        controller.abort(
          new Error("Tempo limite de comunicação com o SOC excedido. Tente novamente.")
        ),
      SOC_REQUEST_TIMEOUT_MS
    );
    const wait = async <T>(work: () => Promise<T>): Promise<T> => {
      if (controller.signal.aborted) throw controller.signal.reason;
      let abort = () => {};
      const interrupted = new Promise<never>((_resolve, reject) => {
        abort = () => reject(controller.signal.reason);
        controller.signal.addEventListener("abort", abort, { once: true });
      });
      try {
        return await Promise.race([work(), interrupted]);
      } finally {
        controller.signal.removeEventListener("abort", abort);
      }
    };
    const request: SocRequest = {
      signal: controller.signal,
      get dispatched() {
        return dispatched;
      },
      isCurrent: () => mounted.current && !cancelled,
      wait,
      async json<T>(
        url: string,
        user: { getIdToken: () => Promise<string> },
        init?: Pick<RequestInit, "method" | "body">
      ) {
        const token = await wait(() => user.getIdToken());
        const response = await wait(() => {
          dispatched = true;
          return fetch(url, {
            ...init,
            cache: "no-store",
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${token}`,
              ...(init?.body ? { "Content-Type": "application/json" } : {}),
            },
          });
        });
        // Authorization denial must clear protected UI even for an HTML or stalled error body.
        if (response.status === 401 || response.status === 403)
          throw new SocHttpError(
            response.status,
            response.status === 401
              ? "Entre novamente no NAI para consultar o SOC."
              : "A central SOC é restrita à equipe interna autorizada."
          );
        let body: unknown;
        try {
          body = await wait(() => response.json());
        } catch {
          if (controller.signal.aborted) throw controller.signal.reason;
          throw new SocHttpError(
            response.ok ? 502 : response.status,
            "Resposta do SOC inválida. Tente novamente."
          );
        }
        if (!body || typeof body !== "object" || Array.isArray(body))
          throw new SocHttpError(
            response.ok ? 502 : response.status,
            "Resposta do SOC inválida. Tente novamente."
          );
        const details = body as Record<string, unknown>;
        if (!response.ok)
          throw new SocHttpError(
            response.status,
            (typeof details.code === "string" ? `${details.code}: ` : "") +
              (typeof details.error === "string" ? details.error : "Consulta SOC não concluída.")
          );
        return body as T;
      },
      cancel: () => {
        cancelled = true;
        controller.abort(new DOMException("Solicitação cancelada.", "AbortError"));
        request.finish();
      },
      finish: () => {
        clearTimeout(timeout);
        pending.current.delete(request);
      },
    };
    pending.current.add(request);
    return request;
  }, []);
}
