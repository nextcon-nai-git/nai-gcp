"use client";
import { useState } from "react";

type Candidate = {
  id: string;
  name?: string;
  displayName?: string;
  profession?: string;
  specialty?: string;
  city?: string;
  state?: string;
  active?: boolean;
  isDeleted?: boolean;
};

type Assignment = { id: string; days: number[]; daily: string; price: string; completed: string };
const weekdays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const field =
  "block w-full min-w-0 rounded-lg border border-slate-500 bg-slate-950 p-2 text-white [color-scheme:dark]";
const button =
  "rounded-lg border border-cyan-600 px-3 py-2 font-semibold text-cyan-100 hover:bg-slate-800 disabled:opacity-50";

function date(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const ms = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : NaN;
}

// Count the actual weekdays in the inclusive period, including partial weeks.
function calendar(from: string, to: string) {
  const start = date(from),
    end = date(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const length = (end - start) / 86400000 + 1;
  const first = (new Date(start).getUTCDay() + 6) % 7;
  return weekdays.map((_, i) => Math.floor(length / 7) + Number((i - first + 7) % 7 < length % 7));
}
function estimate(row: Assignment, counts: number[]) {
  if (!row.days.length) return "Selecione os dias da semana.";
  const visits = row.days.reduce((n, d) => n + counts[d], 0);
  if (!visits) return "Os dias escolhidos não ocorrem no período.";
  if (!/^\d{1,2}$/.test(row.daily) || Number(row.daily) < 1)
    return "Informe de 1 a 99 sessões por dia.";
  const planned = visits * Number(row.daily);
  const match = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(row.price.trim());
  if (!match) return "Informe o valor por sessão sem separador de milhar, por exemplo 125,50.";
  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  if (!cents || !Number.isSafeInteger(planned * cents))
    return "Confira o valor por sessão e o período.";
  if (row.completed !== "" && !/^\d{1,9}$/.test(row.completed))
    return "Confira o número de sessões realizadas.";
  const done = row.completed === "" ? null : Number(row.completed);
  return { planned, cost: planned * cents, done, remaining: done === null ? null : planned - done };
}
// A slash cannot occur inside a Firestore document ID.
const vacancies: Candidate[] = [
  "Enfermagem",
  "Técnico de enfermagem",
  "Fisioterapia",
  "Fonoaudiologia",
  "Medicina",
  "Nutrição",
  "Psicologia",
  "Terapia ocupacional",
  "Outra especialidade",
].map((profession) => ({ id: "vacancy/" + profession, name: "A contratar", profession }));
function label(p: Candidate) {
  return [
    p.name || p.displayName || "Sem nome",
    p.profession || p.specialty,
    [p.city, p.state].filter(Boolean).join("/"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function HomeCarePlanner({
  providers,
  matches,
}: {
  providers: Candidate[];
  matches: Candidate[];
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState<Assignment[]>([]);
  const available = new Map(
    providers.filter((p) => p.id && p.active === true && !p.isDeleted).map((p) => [p.id, p])
  );
  vacancies.forEach((p) => available.set(p.id, p));
  const added = new Set(rows.map((r) => r.id));
  const choices = open ? matches.filter((p) => available.has(p.id) && !added.has(p.id)) : [];
  const vacantChoices = vacancies.filter((p) => !added.has(p.id));
  const hasChoice = choices.length > 0 || vacantChoices.length > 0;
  const vacantCount = rows.filter((r) => r.id.startsWith("vacancy/")).length;
  const counts = calendar(from, to);
  const estimates = rows.map((r) => (available.has(r.id) && counts ? estimate(r, counts) : null));
  const total = estimates.reduce(
    (acc, e) =>
      e && typeof e !== "string"
        ? { sessions: acc.sessions + e.planned, cost: acc.cost + e.cost }
        : acc,
    { sessions: 0, cost: 0 }
  );
  const complete =
    rows.length > 0 &&
    estimates.every((e) => !!e && typeof e !== "string") &&
    Number.isSafeInteger(total.cost);
  function changePeriod(setValue: (value: string) => void, value: string) {
    setValue(value);
    setRows((prev) => prev.map((r) => (r.completed ? { ...r, completed: "" } : r)));
  }
  const update = (id: string, patch: Partial<Assignment>) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 text-sm text-white">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left font-semibold"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>Home Care · Simular escala e custos</span>
        <span aria-hidden>{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-4">
          <p className="text-slate-300">
            Use a busca abaixo para filtrar os prestadores ativos ou escolha vagas a contratar. Os
            vínculos já simulados permanecem na escala. O cálculo conta as duas datas e inclui
            feriados. Ao sair ou trocar de cliente, a simulação é descartada. Nenhum agendamento ou
            pagamento é criado. Mudar as datas limpa as quantidades realizadas.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label>
              Início
              <input
                className={field}
                type="date"
                name="care-start"
                value={from}
                onChange={(e) => changePeriod(setFrom, e.target.value)}
              />
            </label>
            <label>
              Fim
              <input
                className={field}
                type="date"
                name="care-end"
                value={to}
                onChange={(e) => changePeriod(setTo, e.target.value)}
              />
            </label>
            <label className="min-w-0 lg:col-span-2">
              Adicionar à escala
              <select
                className={field}
                name="care-provider"
                value=""
                disabled={!hasChoice}
                onChange={(e) => {
                  const id = e.target.value;
                  if (![...choices, ...vacantChoices].some((p) => p.id === id)) return;
                  setRows((prev) =>
                    prev.some((r) => r.id === id)
                      ? prev
                      : [...prev, { id, days: [], daily: "1", price: "", completed: "" }]
                  );
                }}
              >
                <option value="">
                  {hasChoice ? "Escolha um prestador ou uma vaga" : "Sem opções nesta busca"}
                </option>
                <optgroup label="Vagas a contratar">
                  {vacantChoices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.profession}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Prestadores ativos">
                  {choices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {label(p)} · {p.id}
                    </option>
                  ))}
                </optgroup>
              </select>
              <span className="text-xs text-slate-300">
                Prestadores ativos disponíveis na busca · {choices.length}
              </span>
            </label>
          </div>
          {!counts && (
            <p className="text-amber-200">
              {from && to ? "Confira a ordem das datas." : "Informe o início e o fim do período."}
            </p>
          )}
          {rows.map((r, i) => {
            const p = available.get(r.id),
              e = estimates[i];
            return (
              <fieldset
                key={r.id}
                className="min-w-0 space-y-3 rounded-xl border border-slate-600 p-3"
              >
                <legend className="max-w-full break-words px-1 font-semibold">
                  {p ? label(p) : "Prestador indisponível"}
                </legend>
                {p ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {weekdays.map((day, d) => (
                        <label
                          key={day}
                          className="flex cursor-pointer items-center gap-2 rounded-lg bg-slate-800 px-3 py-2"
                        >
                          <input
                            type="checkbox"
                            checked={r.days.includes(d)}
                            onChange={(ev) =>
                              update(r.id, {
                                days: ev.target.checked
                                  ? [...r.days, d]
                                  : r.days.filter((n) => n !== d),
                              })
                            }
                          />
                          {day}
                        </label>
                      ))}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label>
                        Sessões por dia
                        <input
                          className={field}
                          name="care-daily"
                          inputMode="numeric"
                          value={r.daily}
                          onChange={(ev) => update(r.id, { daily: ev.target.value })}
                        />
                      </label>
                      <label>
                        R$ por sessão
                        <input
                          className={field}
                          name="care-price"
                          placeholder="0,00"
                          inputMode="decimal"
                          value={r.price}
                          onChange={(ev) => update(r.id, { price: ev.target.value })}
                        />
                      </label>
                      {!r.id.startsWith("vacancy/") && (
                        <label>
                          Sessões realizadas
                          <input
                            className={field}
                            name="care-done"
                            placeholder="Opcional"
                            inputMode="numeric"
                            value={r.completed}
                            onChange={(ev) => update(r.id, { completed: ev.target.value })}
                          />
                        </label>
                      )}
                    </div>
                    {typeof e === "string" ? (
                      <p className="text-amber-200">{e}</p>
                    ) : (
                      e && (
                        <p>
                          {e.planned} previstas · {money(e.cost)} ·{" "}
                          {e.remaining === null
                            ? r.id.startsWith("vacancy/")
                              ? "Ainda sem prestador"
                              : "Realização não informada"
                            : e.remaining < 0
                              ? -e.remaining + " acima do previsto"
                              : e.remaining + (e.remaining === 1 ? " restante" : " restantes")}
                        </p>
                      )
                    )}
                  </>
                ) : (
                  <p role="alert">Remova este vínculo antes de totalizar a escala.</p>
                )}
                <button
                  className={button}
                  type="button"
                  onClick={() => setRows((prev) => prev.filter((item) => item.id !== r.id))}
                >
                  Remover da simulação
                </button>
              </fieldset>
            );
          })}
          {vacantCount > 0 && (
            <p className="text-amber-200">Vagas sem prestador na simulação · {vacantCount}</p>
          )}
          {rows.length > 0 && (
            <p role="status" className="rounded-xl bg-slate-800 p-3 text-base font-semibold">
              {complete
                ? "Total previsto · " + total.sessions + " sessões · " + money(total.cost)
                : "Total pendente. Confira todos os prestadores e o período."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
