"use client";
import * as React from "react";
import type { ProductionRecord } from "@/lib/production/model";
import { workQueue, queueStats, searchWorkItem, type WorkItem } from "@/lib/production/queue";
import { stages, stageNames, type Stage } from "@/lib/production/instructions";
import { Button } from "@/components/ui/button";

const field = "rounded-md border border-input bg-background p-2 text-sm";
const statusName = {
  todo: "A fazer",
  doing: "Em andamento",
  blocked: "Bloqueado",
  done: "Concluído",
  na: "Não aplicável",
};
export function PriorityQueue({
  records,
  today,
  onOpen,
}: {
  records: ProductionRecord[];
  today: string;
  onOpen: (item: WorkItem) => void;
}) {
  const [stage, setStage] = React.useState<Stage | "all">("all");
  const [filter, setFilter] = React.useState("all");
  const [search, setSearch] = React.useState("");
  const [limit, setLimit] = React.useState(20);
  const items = React.useMemo(() => workQueue(records, today), [records, today]);
  const scoped = items.filter(
    (item) => (stage === "all" || item.stage === stage) && searchWorkItem(item, search)
  );
  const stats = queueStats(scoped);
  const filtered = scoped.filter(
    (item) =>
      filter === "all" ||
      (filter === "dueToday" && item.dueToday) ||
      (filter === "upcoming" && item.upcoming) ||
      (filter === "overdue" && item.overdue) ||
      (filter === "blocked" && item.status === "blocked") ||
      (filter === "unplanned" && item.unplanned)
  );
  return (
    <section aria-label="Fila de prioridades" className="space-y-4 rounded-lg border p-4">
      <div>
        <h2 className="text-lg font-semibold">Fila de prioridades</h2>
        <p className="text-sm text-muted-foreground">
          Cards e obrigações dos contratos ativos. Datas de referência: Brasília. Prazos ausentes
          precisam ser programados.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">
        {(
          [
            ["all", "Etapas e tarefas abertas", stats.open],
            ["overdue", "Com prazo vencido", stats.overdue],
            ["dueToday", "Vencem hoje", stats.dueToday],
            ["upcoming", "Próximos 7 dias", stats.upcoming],
            ["blocked", "Bloqueadas", stats.blocked],
            ["unplanned", "Sem responsável ou prazo", stats.unplanned],
          ] as const
        ).map(([key, label, value]) => (
          <button
            type="button"
            aria-pressed={filter === key}
            className="rounded-md border bg-muted p-3 text-left hover:bg-accent aria-pressed:border-primary focus-visible:ring-2"
            key={key}
            onClick={() => {
              setFilter(key);
              setLimit(20);
            }}
          >
            <span className="block text-xs">{label}</span>
            <strong className="text-xl">{value}</strong>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Os próximos 7 dias começam amanhã. Uma tarefa pode estar em mais de um indicador. Concluir a
        etapa continua dependendo das conferências e evidências do contrato.
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="grid gap-1 text-sm">
          Buscar na fila
          <input
            className={field}
            value={search}
            placeholder="Cliente, CNPJ, tarefa, responsável ou bloqueio"
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(20);
            }}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Filtrar etapa
          <select
            className={field}
            value={stage}
            onChange={(e) => {
              setStage(e.target.value as Stage | "all");
              setLimit(20);
            }}
          >
            <option value="all">Todas as etapas</option>
            {stages.map((s) => (
              <option key={s} value={s}>
                {stageNames[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Filtrar prioridade
          <select
            className={field}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setLimit(20);
            }}
          >
            <option value="all">Todas as pendências</option>
            <option value="overdue">Prazo vencido</option>
            <option value="dueToday">Vencem hoje</option>
            <option value="upcoming">Próximos 7 dias</option>
            <option value="blocked">Bloqueadas</option>
            <option value="unplanned">Sem responsável ou prazo</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm">
          {filtered.length} pendência(s) no filtro · exibindo {Math.min(limit, filtered.length)}
        </p>
        {(stage !== "all" || filter !== "all" || search) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setStage("all");
              setFilter("all");
              setSearch("");
              setLimit(20);
            }}
          >
            Limpar filtros da fila
          </Button>
        )}
      </div>
      {filtered.length === 0 ? (
        <p className="text-sm">Nenhuma pendência corresponde a este filtro.</p>
      ) : (
        <div className="max-h-[32rem] overflow-auto rounded border">
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">Prioridades dos contratos ativos</caption>
            <thead className="sticky top-0 bg-muted">
              <tr>
                {[
                  "Cliente e contrato",
                  "Etapa e tarefa",
                  "Responsável e prazo",
                  "Situação",
                  "Ação",
                ].map((h) => (
                  <th key={h} scope="col" className="p-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, limit).map((item) => (
                <tr key={item.key} className="border-t align-top">
                  <td className="p-3">
                    <p className="font-medium">{item.company}</p>
                    <p className="text-xs text-muted-foreground">{item.cnpj}</p>
                    <p className="text-xs">{item.contract}</p>
                    {item.cycle && <p className="text-xs text-muted-foreground">{item.cycle}</p>}
                  </td>
                  <td className="p-3">
                    <p className="text-xs text-muted-foreground">{stageNames[item.stage]}</p>
                    {item.title}
                  </td>
                  <td className="p-3">
                    <p>{item.owner || "Responsável pendente"}</p>
                    <p>
                      {item.due ? item.due.split("-").reverse().join("/") : "Prazo não programado"}
                    </p>
                  </td>
                  <td className="p-3">
                    <p>
                      {statusName[item.status]}
                      {item.overdue ? " · Atrasado" : item.dueToday ? " · Vence hoje" : ""}
                    </p>
                    {item.status === "blocked" && (
                      <p className="mt-1 text-xs">{item.blocker || "Detalhar bloqueio"}</p>
                    )}
                  </td>
                  <td className="p-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Abrir ${item.title} de ${item.company}`}
                      onClick={() => onOpen(item)}
                    >
                      Abrir
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {limit < filtered.length && (
        <Button type="button" variant="outline" onClick={() => setLimit((n) => n + 20)}>
          Mostrar mais 20
        </Button>
      )}
    </section>
  );
}
