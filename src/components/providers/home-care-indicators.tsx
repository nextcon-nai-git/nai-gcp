"use client";

import { useState } from "react";

const census = {
  total: "Atenção domiciliar total, sem duplicações",
  assistance: "Assistência domiciliar",
  admission: "Internação domiciliar",
};

const indicators = [
  ["deaths", "Óbitos em internação domiciliar", "admission"],
  ["hospital", "Pacientes que precisaram de internação hospitalar", "total"],
  ["infection", "Pacientes com infecção em internação domiciliar", "admission"],
  ["discharged", "Altas da assistência domiciliar", "assistance"],
  ["released", "Altas da internação domiciliar", "admission"],
] as const;

type Field = keyof typeof census | (typeof indicators)[number][0];
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 2 });

export function HomeCareIndicators() {
  const [counts, setCounts] = useState<Partial<Record<Field, string>>>({});
  function value(key: Field) {
    const raw = counts[key];
    if (!raw) return undefined;
    return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : NaN;
  }
  const total = value("total"),
    assistance = value("assistance"),
    admission = value("admission");
  const inconsistent =
    total !== undefined &&
    assistance !== undefined &&
    admission !== undefined &&
    (total < Math.max(assistance, admission) || total > assistance + admission);
  const rates = indicators.map(([key, label, base]) => {
    const events = value(key),
      denominator = value(base);
    let rate = "Pendente";
    if (Number.isNaN(events) || Number.isNaN(denominator)) rate = "Revisar";
    else if (denominator === 0) rate = "Sem base";
    else if (events !== undefined && denominator !== undefined)
      rate = percent.format(events / denominator);
    return {
      key,
      label,
      base,
      rate,
      review: events !== undefined && denominator !== undefined && events > denominator,
    };
  });
  const invalid = Object.keys(counts).some((key) => Number.isNaN(value(key as Field)));

  function input(key: Field, label: string) {
    return (
      <input
        aria-label={label}
        aria-invalid={Number.isNaN(value(key))}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        name={key}
        value={counts[key] ?? ""}
        onChange={(event) => setCounts({ ...counts, [key]: event.target.value })}
        className="w-24 rounded-lg border border-slate-300 bg-white p-2 text-right text-base tabular-nums text-slate-900 focus-visible:outline-teal-700 aria-invalid:border-red-600"
      />
    );
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Prévia dos indicadores mensais</h2>
        <button
          type="button"
          onClick={() => setCounts({})}
          className="rounded-lg border border-teal-700 px-3 py-2 font-medium text-teal-700 hover:bg-teal-50"
        >
          Limpar prévia
        </button>
      </div>
      <p>
        Informe apenas quantidades do mesmo mês. Conte cada paciente uma vez por indicador. Use zero
        para ausência confirmada e deixe em branco o que ainda não apurou.
      </p>
      <h3 className="font-semibold">Censo do dia 15</h3>
      <div className="grid gap-2 md:grid-cols-3">
        {Object.entries(census).map(([key, label]) => (
          <label
            key={key}
            className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 md:flex-col md:items-start"
          >
            {label}
            {input(key as keyof typeof census, label)}
          </label>
        ))}
      </div>
      {inconsistent && (
        <p role="alert" className="text-amber-900">
          Confira o censo. O total deve ficar entre a maior contagem por modalidade e a soma das
          duas.
        </p>
      )}
      <h3 className="font-semibold">Ocorrências do mês inteiro</h3>
      <div className="divide-y divide-slate-200">
        {rates.map(({ key, label, base, rate, review }) => (
          <div
            key={key}
            className="grid grid-cols-[1fr_auto] items-center gap-2 py-3 sm:grid-cols-[1fr_auto_auto]"
          >
            <label className="col-span-2 flex items-center justify-between gap-3 sm:contents">
              <span>
                {label}
                <span className="block text-xs text-slate-600">Base · {census[base]}</span>
              </span>
              {input(key, label)}
            </label>
            <output
              aria-label={`Taxa de ${label}`}
              className="col-span-2 text-right font-semibold tabular-nums text-teal-700 sm:col-span-1 sm:min-w-24"
            >
              {rate}
            </output>
            {review && (
              <p role="alert" className="col-span-full text-amber-900">
                O número do mês supera o censo do dia 15. Confira e justifique a diferença.
              </p>
            )}
          </div>
        ))}
      </div>
      {invalid && (
        <p role="alert" className="text-red-800">
          Revise os campos marcados. Use apenas números inteiros não negativos dentro do limite de
          cálculo.
        </p>
      )}
      <p className="rounded-lg bg-teal-50 p-3 text-teal-900">
        A prévia não é salva. Registre cada mês na planilha do módulo. Envie o consolidado à
        Vigilância Sanitária local em julho para janeiro a junho e em janeiro do ano seguinte para
        julho a dezembro.
      </p>
    </section>
  );
}
