"use client";

import { useState } from "react";
import {
  ESOCIAL_EVENT_FORMS,
  ESOCIAL_EVENT_TYPES,
  type EsocialEventType,
} from "@/lib/esocial-events";
import type { EsocialEnvironment, EsocialMessagingCapabilities } from "@/lib/esocial-messaging";
import { esocialEventBlockers, esocialCertificateReady } from "@/lib/esocial-readiness";

type Props = {
  companyId: string;
  capabilities: EsocialMessagingCapabilities;
};

const field = "mt-1 block w-full min-w-0 rounded-md border bg-white px-3 py-2 text-sm font-normal";

// Read-only: use the same checks as the event screen, without creating a draft or calling the API.
export function DeliveryCheck({ companyId, capabilities }: Props) {
  const [kind, setKind] = useState<EsocialEventType>("S2220");
  const [source, setSource] = useState<EsocialEventType>("S2220");
  const [environment, setEnvironment] = useState<EsocialEnvironment>("restricted");
  const [open, setOpen] = useState(false);
  const issues = open
    ? esocialEventBlockers(
        {
          companyId,
          eventType: kind,
          replacesType: kind === "S3000" ? source : undefined,
          status: "draft",
          environment,
        },
        capabilities
      )
    : [];
  return (
    <section aria-label="Conferência de envio" className="rounded-xl border bg-white p-4 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-3 text-left font-semibold text-teal-800"
      >
        Conferir requisitos de envio
        <span aria-hidden="true" className="text-lg leading-none">
          {open ? "−" : "+"}
        </span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-slate-600">
            Use a configuração carregada para identificar pendências antes de preparar o evento.
            Esta consulta não grava dados nem transmite ao eSocial.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 font-medium">
              Evento a conferir
              <select
                className={field}
                value={kind}
                onChange={(e) => setKind(e.target.value as EsocialEventType)}
              >
                {ESOCIAL_EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {ESOCIAL_EVENT_FORMS[t].title}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 font-medium">
              Ambiente a conferir
              <select
                className={field}
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as EsocialEnvironment)}
              >
                <option value="restricted">Produção restrita</option>
                <option value="production">Produção</option>
              </select>
            </label>
            {kind === "S3000" && (
              <label className="min-w-0 font-medium">
                Evento de origem da exclusão
                <select
                  className={field}
                  value={source}
                  onChange={(e) => setSource(e.target.value as EsocialEventType)}
                >
                  {ESOCIAL_EVENT_TYPES.filter((t) => t !== "S3000").map((t) => (
                    <option key={t} value={t}>
                      {ESOCIAL_EVENT_FORMS[t].title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="rounded-lg bg-slate-50 p-3"
          >
            <p className="font-medium">
              {ESOCIAL_EVENT_FORMS[kind].title} ·{" "}
              {environment === "production" ? "Produção" : "Produção restrita"}
            </p>
            {issues.length ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900">
                {issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1">
                Nenhum bloqueio na configuração consultada. O evento ainda exige validação e
                aprovação.
              </p>
            )}
            {!esocialCertificateReady(capabilities.certificate) && (
              <p className="mt-2 text-slate-700">
                A conferência da procuração depende de um A1 válido.
              </p>
            )}
          </div>
          <p className="text-xs text-slate-600">
            A seleção vale só para esta consulta. Use Atualizar para reler a configuração. A
            confirmação final ocorre no servidor.
          </p>
        </div>
      )}
    </section>
  );
}
