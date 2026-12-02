"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { z } from "zod/v3";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { abortable } from "@/lib/abortable";
import {
  AiDiagnosticResponseSchema,
  providerFailureReasonMessages,
  type AiDiagnosticResponse,
} from "@/lib/ai-diagnostic";

class DiagnosticRequestError extends Error {}
const overviewSchema = z.object({ issues: z.array(z.unknown()) });

function useDiagnosticTask<T>(failureMessage: string, timeoutMs: number) {
  const current = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ loading: boolean; result: T | null; error: string }>({
    loading: false,
    result: null,
    error: "",
  });
  useEffect(
    () => () => {
      const request = current.current;
      current.current = null;
      request?.abort();
    },
    []
  );
  async function run(task: (signal: AbortSignal) => Promise<T>) {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setState({ loading: true, result: null, error: "" });
    const timer = setTimeout(
      () => controller.abort(new DOMException("Timeout", "TimeoutError")),
      timeoutMs
    );
    try {
      const result = await abortable(task(controller.signal), controller.signal);
      if (current.current === controller) setState({ loading: false, result, error: "" });
    } catch (error) {
      if (current.current === controller)
        setState({
          loading: false,
          result: null,
          error:
            error instanceof DiagnosticRequestError
              ? error.message
              : controller.signal.reason?.name === "TimeoutError"
                ? "A consulta excedeu o tempo limite. Tente novamente."
                : failureMessage,
        });
    } finally {
      clearTimeout(timer);
      if (current.current === controller) current.current = null;
    }
  }
  return { ...state, run };
}

export default function AuditSetupPage() {
  const { user, role, companyId, tenantId, isUserLoading, userError } = useUser();
  const ready = Boolean(user) && !isUserLoading && !userError;
  return (
    <AuditSetupSession
      key={JSON.stringify([user?.uid, role, companyId, tenantId, ready])}
      user={ready ? user : null}
      isAdmin={ready && role === "SUPER_ADMIN"}
    />
  );
}

function AuditSetupSession({
  user,
  isAdmin,
}: {
  user: ReturnType<typeof useUser>["user"];
  isAdmin: boolean;
}) {
  const overview = useDiagnosticTask<string>(
    "Não foi possível concluir a consulta. Confira seu acesso e tente novamente. Nenhum cadastro foi alterado.",
    30000
  );
  const ai = useDiagnosticTask<AiDiagnosticResponse>(
    "Não foi possível concluir o diagnóstico da IA. Tente novamente.",
    45000
  );
  async function authenticatedJson(path: string, signal: AbortSignal, method = "GET") {
    if (!user) throw new DiagnosticRequestError("Entre novamente para realizar a consulta.");
    let token: string;
    try {
      token = await abortable(user.getIdToken(), signal);
      if (!token.trim()) throw new Error("missing token");
    } catch (error) {
      if (signal.aborted) throw error;
      throw new DiagnosticRequestError(
        "Não foi possível validar sua sessão. Entre novamente e tente a consulta."
      );
    }
    signal.throwIfAborted();
    const response = await abortable(
      fetch(path, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal,
      }),
      signal
    );
    if (response.status === 401)
      throw new DiagnosticRequestError("Sua sessão expirou. Entre novamente para consultar.");
    if (response.status === 403)
      throw new DiagnosticRequestError("Seu perfil não está autorizado a realizar esta consulta.");
    if (!response.ok) throw new Error("diagnostic unavailable");
    return abortable(response.json() as Promise<unknown>, signal);
  }
  function inspect() {
    if (!user) return;
    void overview.run(async (signal) => {
      const result = overviewSchema.parse(
        await authenticatedJson("/api/dashboard/overview?company=all", signal)
      );
      return result.issues.length
        ? `Consulta concluída com ${result.issues.length} pendência(s) de fonte. Confira o painel executivo.`
        : "Consulta do painel executivo concluída. Este resultado não certifica os demais módulos, integrações ou conformidade normativa.";
    });
  }
  function inspectAi() {
    if (!user || !isAdmin) return;
    void ai.run(async (signal) =>
      AiDiagnosticResponseSchema.parse(
        await authenticatedJson("/api/admin/ai-diagnostic", signal, "POST")
      )
    );
  }
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6 text-white">
      <Link href="/" className="text-cyan-300 underline">
        Voltar ao painel
      </Link>
      <h1 className="text-3xl font-bold">Diagnóstico do NAI</h1>
      <p>
        Verifique a resposta do painel executivo com seu acesso atual. A consulta é somente leitura.
      </p>
      <Button
        onClick={inspect}
        disabled={!user || overview.loading}
        className="bg-cyan-800 text-white hover:bg-cyan-700"
      >
        {overview.loading ? "Consultando…" : "Consultar disponibilidade"}
      </Button>
      {!user && <p>Entre com uma sessão válida para realizar as consultas.</p>}
      <p role="status" aria-live="polite">
        {overview.loading ? "Consultando o painel executivo…" : overview.error || overview.result}
      </p>
      {isAdmin && (
        <section className="space-y-3 rounded-xl border border-white/20 p-5" aria-busy={ai.loading}>
          <h2 className="text-xl font-semibold">Disponibilidade da IA documental</h2>
          <p>
            Testa o provedor usado na leitura documental e nas revisões PGR, com uma solicitação
            curta sem documentos ou dados pessoais. Os demais motores de IA exigem verificação
            própria.
          </p>
          <Button onClick={inspectAi} disabled={ai.loading}>
            {ai.loading ? "Testando IA…" : "Testar provedor de IA"}
          </Button>
          <p role="status" aria-live="polite">
            {ai.loading
              ? "Testando a resposta do provedor documental…"
              : ai.error || (ai.result && `${ai.result.message} Código: ${ai.result.code}.`)}
          </p>
          {ai.result && (
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="font-semibold">Provedor efetivo</dt>
              <dd>
                {
                  {
                    vertex: "Vertex AI",
                    googleai: "Google AI (API Gemini)",
                    disabled: "Desativado",
                    unconfigured: "Não configurado",
                  }[ai.result.configuration.provider]
                }
              </dd>
              <dt className="font-semibold">Modelo</dt>
              <dd className="break-all">{ai.result.configuration.model || "Não se aplica"}</dd>
              <dt className="font-semibold">Região</dt>
              <dd>{ai.result.configuration.location || "Não se aplica"}</dd>
              <dt className="font-semibold">Autenticação do provedor</dt>
              <dd>
                {
                  {
                    application_default: "Credenciais do ambiente (ADC)",
                    api_key: "Chave de API configurada no servidor",
                    none: "Não configurada",
                  }[ai.result.configuration.authentication]
                }
              </dd>
              <dt className="font-semibold">Seleção do provedor</dt>
              <dd>
                {ai.result.configuration.selection === "explicit" ? "Explícita" : "Automática"}
              </dd>
              {ai.result.providerReason && (
                <>
                  <dt className="font-semibold">Motivo informado pelo provedor</dt>
                  <dd>
                    {providerFailureReasonMessages[ai.result.providerReason]} Código:{" "}
                    {ai.result.providerReason}.
                  </dd>
                </>
              )}
            </dl>
          )}
        </section>
      )}
      <section className="space-y-3 rounded-xl border border-white/20 p-5">
        <h2 className="text-xl font-semibold">Revisão de cadastros</h2>
        <p>
          Cadastros com nomes semelhantes exigem conferência de CNPJ, unidade e vínculos antes de
          qualquer alteração.
        </p>
        <Link href="/admin/client-portfolio" className="text-cyan-300 underline">
          Abrir revisão da carteira
        </Link>
      </section>
    </main>
  );
}
