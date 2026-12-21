"use client";

import * as React from "react";
import { CalendarDays } from "lucide-react";
import { useSgi } from "@/contexts/sgi-context";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  labels,
  maxChars,
  normalizeText,
  reviewDeadlines,
  todayInBrazil,
  type Bucket,
} from "./deadlines";

const pageSize = 25;
const inputStyle =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-primary";
const badge: Record<Bucket, string> = {
  overdue: "bg-rose-100 text-rose-900",
  today: "bg-amber-100 text-amber-900",
  soon: "bg-blue-100 text-blue-900",
  later: "bg-emerald-100 text-emerald-900",
  missing: "bg-slate-100 text-slate-800",
};

export function DeadlineReview({ unit }: { unit: string }) {
  const { user, role, tenantId, companyId, servedCompanies, isUserLoading, userError } = useUser();
  const { activeClientId } = useSgi();
  if (!user || isUserLoading || userError || !activeClientId || activeClientId === "unauthorized")
    return null;
  return (
    <ReviewForm
      key={JSON.stringify([
        user.uid,
        role,
        tenantId,
        companyId,
        servedCompanies,
        activeClientId,
        unit,
      ])}
    />
  );
}

function ReviewForm() {
  const [input, setInput] = React.useState("");
  const [date, setDate] = React.useState("");
  const dateField = React.useRef<HTMLInputElement>(null);
  const [tooLarge, setTooLarge] = React.useState(false);
  const [review, setReview] = React.useState<ReturnType<typeof reviewDeadlines> | null>(null);
  const [filter, setFilter] = React.useState<"all" | Bucket>("all");
  const [term, setTerm] = React.useState("");
  const [limit, setLimit] = React.useState(pageSize);

  const clear = React.useCallback(() => {
    setInput("");
    setDate("");
    setTooLarge(false);
    setReview(null);
    setFilter("all");
    setTerm("");
    setLimit(pageSize);
  }, []);
  React.useEffect(() => {
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, [clear]);

  function check() {
    if (dateField.current && !dateField.current.reportValidity()) return;
    setFilter("all");
    setTerm("");
    setLimit(pageSize);
    setReview(reviewDeadlines(input, date || todayInBrazil()));
  }

  const query = normalizeText(term);
  const rows = review?.entries || [];
  const filtered = rows.filter(
    (row) =>
      (filter === "all" || row.bucket === filter) &&
      (!query || normalizeText(row.code + " " + row.course).includes(query))
  );
  const filters = { all: "Todos", ...labels };

  return (
    <Card className="min-w-0 overflow-hidden rounded-2xl border-slate-200 bg-white shadow-sm">
      <CardContent className="space-y-5 p-4 sm:p-6">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-primary">
            <CalendarDays aria-hidden="true" className="size-5 shrink-0" /> Conferência de
            vencimentos
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Cole até 500 linhas de uma planilha, sem nomes ou CPF. Use três colunas na ordem código,
            treinamento e vencimento. Separe por tabulação ou ponto e vírgula. Deixe a última coluna
            vazia quando faltar a data.
          </p>
        </div>
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_15rem]">
          <label className="block min-w-0 space-y-2 text-sm font-semibold text-primary">
            <span>Dados da matriz</span>
            <textarea
              className={cn(inputStyle, "block min-h-32 resize-y font-mono text-sm font-normal")}
              rows={5}
              autoComplete="off"
              spellCheck={false}
              autoCorrect="off"
              value={input}
              placeholder={"Código;Treinamento;Vencimento\nA01;NR-10;15/07/2027\nA02;NR-35;"}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setReview(null);
                setInput(next.length > maxChars ? "" : next);
                setTooLarge(next.length > maxChars);
              }}
            />
          </label>
          <div className="space-y-3">
            <label className="block space-y-2 text-sm font-semibold text-primary">
              <span>Data de referência</span>
              <input
                ref={dateField}
                className={cn(inputStyle, "block font-normal")}
                type="date"
                autoComplete="off"
                value={date}
                onChange={(event) => {
                  setReview(null);
                  setDate(event.currentTarget.value);
                }}
              />
            </label>
            <p className="text-xs text-slate-600">Em branco, vale a data de hoje em São Paulo.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={check} disabled={tooLarge || !input.trim()}>
                Conferir prazos
              </Button>
              <Button type="button" variant="outline" onClick={clear}>
                Limpar
              </Button>
            </div>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-slate-600">
          Use DD/MM/AAAA ou AAAA-MM-DD. A conferência usa apenas os prazos informados e não valida
          certificados. Os dados ficam nesta tela e são descartados ao trocar de empresa ou sair da
          matriz.
        </p>
        {tooLarge && (
          <p role="alert">O texto ultrapassa 100 mil caracteres. Cole uma parte menor.</p>
        )}
        {review && (
          <section aria-label="Resultado da conferência" className="space-y-4 border-t pt-5">
            {review.issues.length > 0 && (
              <div role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-semibold">
                  Revise os dados indicados. Linhas com problemas ficam fora da contagem.
                </p>
                <ul className="mt-2 max-h-40 list-inside list-disc overflow-y-auto">
                  {review.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              </div>
            )}
            {rows.length > 0 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p role="status" className="text-sm font-semibold text-primary">
                    Referência em {review.reference} · {filtered.length} de {rows.length} registros
                    no filtro
                  </p>
                  <input
                    type="search"
                    aria-label="Buscar código ou treinamento"
                    placeholder="Buscar código ou treinamento"
                    className={cn(inputStyle, "sm:max-w-xs")}
                    autoComplete="off"
                    spellCheck={false}
                    value={term}
                    onChange={(event) => {
                      setTerm(event.currentTarget.value);
                      setLimit(pageSize);
                    }}
                  />
                </div>
                <div role="group" aria-label="Filtrar por prazo" className="flex flex-wrap gap-2">
                  {(Object.keys(filters) as (keyof typeof filters)[]).map((key) => (
                    <Button
                      key={key}
                      type="button"
                      variant={filter === key ? "default" : "outline"}
                      aria-pressed={filter === key}
                      onClick={() => {
                        setFilter(key);
                        setLimit(pageSize);
                      }}
                    >
                      {filters[key]}{" "}
                      {key === "all"
                        ? rows.length
                        : rows.filter((row) => row.bucket === key).length}
                    </Button>
                  ))}
                </div>
                {filtered.length === 0 ? (
                  <p className="text-sm">Nenhum registro corresponde aos filtros.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border">
                    <table className="w-full text-left text-sm text-slate-900">
                      <caption className="sr-only">
                        Vencimentos por ordem de data e número de linha
                      </caption>
                      <thead className="bg-slate-50 text-primary">
                        <tr>
                          {["Linha", "Código", "Treinamento", "Vencimento", "Prazo"].map(
                            (title) => (
                              <th key={title} scope="col" className="p-3">
                                {title}
                              </th>
                            )
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.slice(0, limit).map((row) => (
                          <tr key={row.line} className="border-t">
                            <td className="p-3 text-slate-600">{row.line}</td>
                            <td className="max-w-48 break-words p-3">{row.code}</td>
                            <td className="max-w-80 break-words p-3">{row.course}</td>
                            <td className="p-3 tabular-nums">{row.date || "Não informado"}</td>
                            <td className="whitespace-nowrap p-3">
                              <span
                                className={cn(
                                  "rounded-md px-2 py-1 text-xs font-semibold",
                                  badge[row.bucket]
                                )}
                              >
                                {labels[row.bucket]}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {filtered.length > limit && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setLimit((n) => n + pageSize)}
                  >
                    Mostrar mais registros
                  </Button>
                )}
              </>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  );
}
