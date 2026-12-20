import type { AvpQueueReview } from "@/lib/avp-queue-review";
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

export function AvpQueueReviewPanel({ review }: { review: AvpQueueReview }) {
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
