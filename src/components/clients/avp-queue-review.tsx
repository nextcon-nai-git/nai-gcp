"use client";

import { useState } from "react";
import type { AvpQueueReview, AvpResolution, AvpQueueDispute } from "@/lib/avp-queue-review";
import { formatBrlCents } from "@/lib/avp-costs";

const names = {
  scheduled: "Agendados",
  completed: "Exames feitos",
  urgent: "Urgentes em aberto",
  quoted: "Com preço único",
  missing: "Sem preço único",
  atLeast40: "Preço a partir de R$ 40",
  cost: "Custo dos pedidos cotados",
  margin: "Margem simulada",
} as const;
const lines = {
  conflicts: "Conflito · prevaleceu a planilha",
  status: "Situação ajustada",
  urgency: "Urgência ajustada",
  price: "Preço ajustado",
} as const;

const fieldNames: Record<string, string> = {
  urgencia: "Urgência",
  status: "Situação",
  manualStatusRaw: "Situação manual",
  responsavel: "Responsável",
  dataAgendada: "Data agendada",
  tipoSolicitacao: "Tipo de solicitação",
  nomeClinica: "Clínica",
  telefoneClinica: "Telefone da clínica",
  emailClinica: "E-mail da clínica",
  valorAso: "Valor do ASO",
  cnpjClinica: "CNPJ da clínica",
  chavePix: "Chave Pix (final)",
  pixRealizado: "Pix realizado",
  enderecoClinica: "Endereço da clínica",
  oQueFazer: "Próxima ação",
  observacoes: "Observações",
};
type Resolve = (revision: string, decision: AvpResolution) => Promise<void>;

function CompareField({
  item,
  revision,
  onResolve,
  disabled,
}: {
  item: AvpQueueDispute;
  revision: string;
  onResolve: Resolve;
  disabled?: boolean;
}) {
  const [choice, setChoice] = useState<AvpResolution["choice"] | null>(null);
  const { id, field, line, reason } = item;
  const title = "Linha " + line + " · " + fieldNames[field];
  const blocked = reason === "identity";
  return (
    <fieldset disabled={disabled} className="my-3 min-w-0 rounded-lg border border-slate-200 p-3">
      <legend className="px-1 font-semibold">{title}</legend>
      {blocked ? (
        <p>Diferencie os pedidos duplicados na planilha e atualize a fila antes de decidir.</p>
      ) : (
        <>
          {reason === "clinic" && (
            <p className="mb-2 text-amber-800">
              A clínica mudou. Para evitar aplicar dados da clínica anterior, só é possível manter a
              planilha.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {(["source", "local"] as const).map((key) => (
              <div key={key} className="flex min-w-0 flex-col gap-2">
                <strong>{key === "source" ? "Planilha" : "Ajuste no NAI"}</strong>
                <p className="grow whitespace-pre-wrap break-words rounded bg-slate-50 p-2">
                  {item[key] || "Em branco"}
                </p>
                <button
                  type="button"
                  aria-pressed={choice === key}
                  className="rounded border px-2 py-2 text-xs font-semibold aria-pressed:bg-slate-800 aria-pressed:text-white disabled:opacity-50"
                  disabled={key === "local" && reason === "clinic"}
                  onClick={() => setChoice(key)}
                >
                  {key === "source" ? "Manter planilha" : "Manter ajuste local"}
                </button>
              </div>
            ))}
          </div>
          {choice && (
            <div className="mt-3">
              <p role="status">
                {choice === "source"
                  ? "O ajuste local deste campo será removido."
                  : "O ajuste local deste campo será aplicado apenas na fila do NAI."}{" "}
                A planilha não será alterada.
              </p>
              <button
                type="button"
                className="mt-2 rounded bg-slate-900 px-3 py-2 font-semibold text-white"
                onClick={() => {
                  setChoice(null);
                  void onResolve(revision, { id, field, choice });
                }}
              >
                Confirmar decisão
              </button>
              <button type="button" className="ml-3 p-2" onClick={() => setChoice(null)}>
                Cancelar
              </button>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}

export function AvpQueueReviewPanel({
  review,
  onResolve,
  disabled,
}: {
  review: AvpQueueReview;
  onResolve?: Resolve;
  disabled?: boolean;
}) {
  const revision = review.revision;
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Conferir planilha e fila do NAI</summary>
      <p className="my-3 text-xs text-slate-600">
        Comparação da última leitura da planilha com a fila inteira após os ajustes da equipe. A
        margem considera receita de R$ 40 por pedido com preço único, sem taxas.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead>
            <tr>
              <th className="text-left">Indicador</th>
              <th>Planilha</th>
              <th>NAI</th>
              <th>NAI menos planilha</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(names) as (keyof typeof names)[]).map((key) => {
              const source = review.spreadsheet[key];
              const current = review.queue[key];
              const diff = current - source;
              const show = key === "margin" || key === "cost" ? formatBrlCents : String;
              return (
                <tr key={key} className="border-t">
                  <th scope="row" className="py-2 text-left font-normal">
                    {names[key]}
                  </th>
                  <td>{show(source)}</td>
                  <td>{show(current)}</td>
                  <td className={diff ? "font-semibold text-amber-800" : ""}>
                    {diff > 0 ? "+" : ""}
                    {show(diff)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {revision && onResolve && !!review.disputes?.length && (
        <section className="mt-4">
          <h3 className="font-semibold">Revisar divergências por campo</h3>
          <p className="text-xs text-slate-600">
            Até a confirmação, a fila usa o valor da planilha. Cada decisão é registrada
            individualmente.
          </p>
          {review.disputes.map((item) => (
            <CompareField
              key={revision + ":" + item.id + ":" + item.field}
              item={item}
              revision={revision}
              onResolve={onResolve}
              disabled={disabled}
            />
          ))}
        </section>
      )}
      {(Object.keys(lines) as (keyof typeof lines)[]).map((key) => {
        const rows = review.lines[key];
        return rows.length ? (
          <details key={key} className="mt-2 text-xs">
            <summary className="cursor-pointer font-semibold">
              {lines[key]} · {rows.length} linha(s)
            </summary>
            <p className="mt-1 max-h-32 overflow-y-auto">Linhas da planilha: {rows.join(", ")}</p>
          </details>
        ) : null;
      })}
    </details>
  );
}
