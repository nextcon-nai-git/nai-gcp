import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { AsoAgentAlert, AsoRequest } from "@/types/aso-scheduler-types";

export const alertPriority = { CRITICAL: 3, WARNING: 2, INFO: 1 };
const severity = { CRITICAL: "Crítico", WARNING: "Atenção", INFO: "Informativo" };
const severityColor = {
  CRITICAL: "bg-red-400/15 text-red-200",
  WARNING: "bg-amber-400/15 text-amber-200",
  INFO: "bg-cyan-400/15 text-cyan-200",
};
const agent: Record<AsoAgentAlert["agentType"], string> = {
  TRIAGEM: "Triagem",
  PROTOCOLOS: "Protocolos",
  AGENDAMENTO: "Agendamento",
  MONTAGEM_KIT: "Montagem do kit",
  COMUNICACAO: "Comunicação",
  FOLLOWUP: "Acompanhamento",
  SUPERVISOR: "Supervisão",
};
const pageSize = 20;

type Entry = { request: AsoRequest; alert: AsoAgentAlert };

export function groupSchedulingAlerts(requests: AsoRequest[]) {
  const pending: Entry[] = [];
  const resolved: Entry[] = [];
  for (const request of requests) {
    for (const alert of request.alerts ?? []) {
      if (alert.status === "PENDING") pending.push({ request, alert });
      if (alert.status === "RESOLVED") resolved.push({ request, alert });
    }
  }
  pending.sort((a, b) => alertPriority[b.alert.severity] - alertPriority[a.alert.severity]);
  return { pending, resolved };
}

export function SchedulingAlerts({
  alerts,
  ready,
  loadError,
  onFind,
}: {
  alerts: ReturnType<typeof groupSchedulingAlerts>;
  ready: boolean;
  loadError: string;
  onFind: (request: AsoRequest) => void;
}) {
  const [view, setView] = useState<"pending" | "resolved">("pending");
  const [limit, setLimit] = useState(pageSize);
  const entries = alerts[view];
  const current = ready && !loadError;
  return (
    <section aria-label="Alertas dos atendimentos" className="space-y-3">
      <h3 className="flex items-center gap-2 text-base font-semibold text-white">
        <AlertTriangle aria-hidden="true" className="size-5 text-amber-400" />
        Alertas dos atendimentos
      </h3>
      <div className="flex flex-wrap gap-2">
        {(["pending", "resolved"] as const).map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={view === key}
            onClick={() => {
              setView(key);
              setLimit(pageSize);
            }}
            className="min-h-11 rounded-lg border border-slate-700 px-3 text-sm aria-pressed:border-cyan-400 aria-pressed:text-cyan-200"
          >
            {key === "pending" ? "Pendentes" : "Resolvidos"}
            {current && ` (${alerts[key].length})`}
          </button>
        ))}
      </div>
      {!current && (
        <p role="status" className="text-sm text-slate-300">
          {loadError ? "A lista de alertas pode estar incompleta." : "Carregando alertas…"}
        </p>
      )}
      {current && entries.length === 0 && (
        <p role="status" className="text-sm text-slate-300">
          {view === "pending"
            ? "Nenhum alerta pendente nos atendimentos carregados."
            : "Nenhum alerta resolvido nos atendimentos carregados."}
        </p>
      )}
      {entries.slice(0, limit).map(({ request, alert }) => (
        <article
          key={`${request.id}:${alert.id}`}
          className="space-y-2 break-words rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm"
        >
          <h4 className="font-semibold text-white">
            {request.employeeName} · {request.companyName}
          </h4>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            <span className={`rounded px-2 py-1 font-semibold ${severityColor[alert.severity]}`}>
              {severity[alert.severity]}
            </span>
            <span>{agent[alert.agentType]}</span>
            <span className="min-w-0 break-all">Pedido {request.id}</span>
          </div>
          <p>{alert.message}</p>
          {view === "pending" && alert.suggestedAction && (
            <p className="text-cyan-200">{alert.suggestedAction}</p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="min-h-11 rounded-lg border border-slate-600 px-3 text-cyan-200"
              aria-label={`Buscar pedido ${request.id}`}
              onClick={() => onFind(request)}
            >
              Buscar pedido
            </button>
            {view === "pending" ? (
              <button
                type="button"
                disabled
                title="Esta tela não registra a resolução de alertas."
                className="text-xs text-amber-200"
              >
                Resolução pendente
              </button>
            ) : (
              <span className="text-xs text-emerald-300">Resolvido</span>
            )}
          </div>
        </article>
      ))}
      {entries.length > limit && (
        <button
          type="button"
          className="min-h-11 text-sm text-cyan-200 underline"
          onClick={() => setLimit((count) => count + pageSize)}
        >
          Mostrar mais alertas ({entries.length - limit})
        </button>
      )}
    </section>
  );
}
