"use client";
import { useEffect, useRef, useState } from "react";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { executeS2220AuditAction } from "@/app/actions/audit-s2220";

import {
  AuditFormFields,
  auditInputFromEvent,
  type AuditActionResult,
} from "@/lib/genkit/s2220-contract";
import { AIProviderSchema, type AIProvider } from "@/lib/genkit/providers";

async function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel = () => {};
  const cancellation = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([task, cancellation]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export function S2220AuditPanel({
  companyId,
  payload,
  cleanPayload,
  agents = "",
  onAgentsChange,
}: {
  companyId: string;
  agents?: string;
  onAgentsChange?: (value: string) => void;
  payload: Record<string, unknown>;
  cleanPayload: () => Record<string, unknown>;
}) {
  const {
    user,
    role,
    companyId: profileCompanyId,
    tenantId,
    servedCompanies,
    isUserLoading,
    userError,
  } = useUser();
  const context = JSON.stringify([
    user?.uid,
    role,
    profileCompanyId,
    tenantId,
    [...(servedCompanies || [])].sort(),
    companyId,
    isUserLoading,
    Boolean(userError),
  ]);
  const pending = useRef<AbortController | null>(null);
  const [provider, setProvider] = useState<AIProvider>("gemini");
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    payload: typeof payload;
    provider: AIProvider;
    agents: string;
    context: string;
    result: AuditActionResult;
  } | null>(null);
  useEffect(() => {
    setSnapshot(null);
    setBusy(false);
    return () => {
      const obsolete = pending.current;
      pending.current = null;
      obsolete?.abort();
    };
  }, [context, payload, provider, agents]);
  const result =
    snapshot?.context === context &&
    snapshot.payload === payload &&
    snapshot.provider === provider &&
    snapshot.agents === agents
      ? snapshot.result
      : null;
  async function run() {
    if (pending.current || !user || isUserLoading || userError) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 120_000);
    setBusy(true);
    setSnapshot(null);
    try {
      const parsed = AuditFormFields.safeParse(cleanPayload());
      if (!parsed.success) {
        const fields = Array.from(
          new Set(parsed.error.issues.map((issue) => issue.path.join(".")))
        ).slice(0, 8);
        setSnapshot({
          agents,
          payload,
          provider,
          context,
          result: { success: false, error: "Confira os campos do evento: " + fields.join(", ") },
        });
        return;
      }
      const token = await abortable(user.getIdToken(), controller.signal);
      controller.signal.throwIfAborted();
      const data = await abortable(
        executeS2220AuditAction(token, companyId, {
          ...auditInputFromEvent(parsed.data, provider),
          ...(agents.trim() ? { agentesNocivosRelacionados: agents.trim().split(/[\s,;]+/) } : {}),
        }),
        controller.signal
      );
      if (pending.current !== controller) return;
      setSnapshot({ agents, payload, provider, context, result: data });
    } catch {
      if (pending.current !== controller) return;
      setSnapshot({
        agents,
        payload,
        provider,
        context,
        result: {
          success: false,
          error: controller.signal.aborted
            ? "Tempo limite para receber a auditoria excedido. Tente novamente."
            : "Falha na conexão com a auditoria.",
        },
      });
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <fieldset className="space-y-3 rounded-xl border p-4">
      <legend className="px-1 text-sm font-semibold">Auditoria do S-2220</legend>
      {onAgentsChange && (
        <label className="grid gap-1 text-sm">
          Agentes da Tabela 24 para a auditoria (opcional)
          <input
            value={agents}
            maxLength={2048}
            onChange={(e) => onAgentsChange(e.target.value)}
            className="rounded border p-2"
          />
        </label>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          Provedor inicial
          <select
            className="rounded-md border px-2 py-2"
            value={provider}
            disabled={busy}
            onChange={(e) => setProvider(AIProviderSchema.parse(e.target.value))}
          >
            <option value="gemini">Gemini</option>
            <option value="gpt">GPT</option>
            <option value="claude">Claude</option>
          </select>
        </label>
        <Button
          type="button"
          variant="outline"
          onClick={run}
          disabled={busy || !user || isUserLoading || Boolean(userError)}
        >
          {busy ? "Auditando…" : "Auditar evento"}
        </Button>
      </div>
      <div aria-live="polite">
        {result &&
          (result.success ? (
            <div className="space-y-2 text-sm">
              <strong>
                {
                  {
                    CONFORME: "Conforme nas verificações locais",
                    ATENCAO: "Atenção",
                    NAO_CONFORME: "Há pendências documentais",
                  }[result.data.statusConformidade]
                }
              </strong>
              <p>Índice de pendências: {result.data.scoreRisco}/100</p>
              <p>
                {result.data.modeloUtilizado
                  ? (result.data.fallbackAcionado ? "Modelo alternativo: " : "Modelo: ") +
                    result.data.modeloUtilizado
                  : "IA indisponível. Verificações locais concluídas."}
              </p>
              {result.data.revisaoMedicaPrioritaria && (
                <p>ASO inapto. Encaminhar para revisão médica prioritária.</p>
              )}
              <ul className="list-disc pl-5">
                {result.data.inconsistenciasDetectadas.map((i, n) => (
                  <li key={n}>
                    {i.descricaoErro} ({i.campo})
                  </li>
                ))}
              </ul>
              <ul className="list-disc pl-5">
                {result.data.recomendacoesCorrecao.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="text-xs">{result.data.escopo}</p>
            </div>
          ) : (
            <p role="alert">
              {result.error} {Object.keys(result.validationErrors || {}).join(", ")}
            </p>
          ))}
      </div>
    </fieldset>
  );
}
