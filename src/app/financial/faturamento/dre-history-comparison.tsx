"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod/v3";
import { useUser } from "@/firebase";
import { SANTANDER_STATEMENT_SUMMARY } from "@/lib/santander-statement-data";
import { Button } from "@/components/ui/button";
import {
  DRE_DATA_2026,
  DRE_TOTALS_2026,
  formatCurrency,
} from "@/components/financial/dre-statement-tab";
import { isCalendarDate, omieAmountUnits, omieUnitsToCents } from "@/lib/financial/omie-dre";

const period = { start: "2026-01-01", end: "2026-08-31", dateBasis: "registration" } as const;
const cents = z.number().int().safe().min(-1e14).max(1e14);

// Only compare a verified report for the same issuer, period and date basis.
// Keep aggregate accounts only. An empty response is not a zero balance.
const historicalIssuer = SANTANDER_STATEMENT_SUMMARY.cnpj.replace(/\D/g, "");
const comparison = z.object({
  schemaVersion: z.literal(1),
  cnpj: z
    .string()
    .refine((id) => historicalIssuer.length === 14 && id.replace(/\D/g, "") === historicalIssuer),
  query: z.object({
    start: z.literal(period.start),
    end: z.literal(period.end),
    dateBasis: z.literal(period.dateBasis),
  }),
  queriedAt: z.string().datetime(),
  rows: z
    .array(
      z.object({
        date: z.string().refine((d) => isCalendarDate(d) && d >= period.start && d <= period.end),
        account: z.string().trim().min(1),
        amountCents: cents,
        amountDecimal: z.string().max(32).optional(),
      })
    )
    .min(1)
    .max(50000),
  summary: z.object({
    totalSignedCents: cents,
    accounts: z.array(z.object({ account: z.string().trim().min(1), amountCents: cents })).min(1),
    months: z
      .array(z.object({ month: z.string(), amountCents: cents }))
      .min(1)
      .max(8),
  }),
});

const accounts = [
  ["01. Receita Bruta de Vendas", "receitaBruta"],
  ["02. Impostos", "impostos"],
  ["02. Receitas Financeiras", "receitasFinanceiras"],
  ["02. Custo dos Serviços Prestados", "custoServicos"],
  ["02. Recuperação de Despesas Variáveis", "recuperacaoDespesas"],
  ["01. Despesas com Pessoal", "despesasPessoal"],
  ["02. Despesas Administrativas", "despesasAdmin"],
  ["03. Despesas Financeiras", "despesasFinanceiras"],
  ["04. Despesas de Vendas e Marketing", "despesasVendasMkt"],
  ["Soma das linhas", "totalGeral"],
] as const;

type Metric = (typeof accounts)[number][1];
type Month = { net: bigint; byAccount: Map<string, bigint> };
const monthNames = new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" });
const monthsInPeriod = Array.from({ length: Number(period.end.slice(5, 7)) }, (_, index) => {
  const id = period.start.slice(0, 5) + String(index + 1).padStart(2, "0");
  const name = monthNames.format(new Date(id + "-01T00:00:00Z"));
  return { id, name };
});

// Align rows by the same date basis as the server. Keep four-place allocations
// until every monthly and period subtotal has been accumulated.
function reconcile({ rows, summary, queriedAt }: z.infer<typeof comparison>) {
  const months = new Map<string, Month>();
  const sums = new Map<string, bigint>();
  let net = BigInt(0);
  for (const row of rows) {
    const units =
      row.amountDecimal === undefined
        ? BigInt(row.amountCents) * BigInt(100)
        : omieAmountUnits(row.amountDecimal);
    if (omieUnitsToCents(units) !== row.amountCents) return null;
    const id = row.date.slice(0, 7);
    const month = months.get(id) ?? { net: BigInt(0), byAccount: new Map<string, bigint>() };
    month.net += units;
    month.byAccount.set(row.account, (month.byAccount.get(row.account) ?? BigInt(0)) + units);
    months.set(id, month);
    sums.set(row.account, (sums.get(row.account) ?? BigInt(0)) + units);
    net += units;
  }
  if (omieUnitsToCents(net) !== summary.totalSignedCents || months.size !== summary.months.length)
    return null;
  for (const [month, entry] of months) {
    if (
      !summary.months.some(
        (s) => s.month === month && s.amountCents === omieUnitsToCents(entry.net)
      )
    )
      return null;
    for (const units of entry.byAccount.values()) {
      if (!cents.safeParse(omieUnitsToCents(units)).success) return null;
    }
  }
  const totals = new Map<Metric, number>([["totalGeral", summary.totalSignedCents]]);
  for (const [label, key] of accounts) {
    if (key === "totalGeral") continue;
    const matches = summary.accounts.filter((s) => s.account === label);
    // A repeated account label can correspond to different financial groups.
    if (matches.length !== 1) continue;
    const units = sums.get(label);
    if (units === undefined || omieUnitsToCents(units) !== matches[0].amountCents) return null;
    totals.set(key, matches[0].amountCents);
  }
  return { count: rows.length, queriedAt, totals, months };
}

type VerifiedReport = NonNullable<ReturnType<typeof reconcile>>;

function MonthlyComparison({ report }: { report: VerifiedReport }) {
  const [metric, setMetric] = useState<Metric>("receitaBruta");
  const label = accounts.find(([, key]) => key === metric)?.[0];
  if (!label) return null;
  const total = report.totals.get(metric);
  const historicalTotal = Math.round(DRE_TOTALS_2026[metric] * 100);
  const series = monthsInPeriod.map(({ id, name }) => {
    const fixed = DRE_DATA_2026.filter((month) => month.mes.toLocaleLowerCase("pt-BR") === name);
    const bucket = report.months.get(id);
    const units = metric === "totalGeral" ? bucket?.net : bucket?.byAccount.get(label);
    const actual = units === undefined || total === undefined ? null : omieUnitsToCents(units);
    const base = fixed.length === 1 ? Math.round(fixed[0][metric] * 100) : null;
    return {
      month: name[0].toLocaleUpperCase("pt-BR") + name.slice(1),
      actual,
      base,
      delta: actual === null || base === null ? null : base - actual,
    };
  });
  const differences = series.filter((s) => s.delta !== null && s.delta !== 0);
  const missing = series.filter((s) => s.delta === null);
  return (
    <div className="mb-6 space-y-3">
      <h3 className="text-base font-semibold">Apuração mensal pelo Omie</h3>
      <label className="block text-sm font-medium">
        Conta para comparar por mês
        <select
          value={metric}
          onChange={(e) => setMetric(e.target.value as Metric)}
          className="mt-1 block w-full max-w-sm rounded-lg border border-slate-300 bg-white p-2 text-slate-900"
        >
          {accounts.map(([name, key]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="space-y-2 text-sm" aria-live="polite">
        <p>Acumulado de janeiro a agosto de 2026</p>
        <dl className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-cyan-50 p-3">
            <dt>Omie por registro</dt>
            <dd className="text-lg font-bold">
              {total === undefined ? "A conferir" : formatCurrency(total / 100)}
            </dd>
          </div>
          <div className="rounded-lg bg-slate-100 p-3">
            <dt>Histórico fixo</dt>
            <dd className="text-lg font-semibold">{formatCurrency(historicalTotal / 100)}</dd>
          </div>
          <div
            className={
              total === undefined || historicalTotal !== total
                ? "rounded-lg bg-amber-50 p-3"
                : "rounded-lg bg-emerald-50 p-3"
            }
          >
            <dt>Histórico menos Omie</dt>
            <dd className="text-lg font-semibold">
              {total === undefined ? "—" : formatCurrency((historicalTotal - total) / 100)}
            </dd>
          </div>
        </dl>
        {differences.length > 0 && (
          <p className="mt-1 text-amber-900">
            Diferenças em {differences.map((x) => x.month.toLocaleLowerCase("pt-BR")).join(", ")}.
          </p>
        )}
        {missing.length > 0 && (
          <p className="mt-1">Meses sem lançamento ou com conta ambígua ficam a conferir.</p>
        )}
        {!missing.length && !differences.length && (
          <p>
            {historicalTotal === total
              ? "Os oito meses e o acumulado conferem."
              : "Os oito meses conferem em centavos. Revise os arredondamentos no acumulado."}
          </p>
        )}
      </div>
      <div className="overflow-x-auto">
        <table
          aria-label="Comparação mensal da DRE"
          className="w-full text-right text-sm tabular-nums"
        >
          <thead>
            <tr className="bg-slate-100">
              <th scope="col" className="p-3 text-left">
                Mês
              </th>
              <th scope="col" className="p-3">
                Omie por registro
              </th>
              <th scope="col" className="p-3">
                Histórico fixo
              </th>
              <th scope="col" className="p-3">
                Histórico menos Omie
              </th>
            </tr>
          </thead>
          <tbody>
            {series.map(({ month, base, actual, delta }) => (
              <tr
                key={month}
                className={
                  delta === null
                    ? "border-t bg-slate-50"
                    : delta !== 0
                      ? "border-t bg-amber-50"
                      : "border-t"
                }
              >
                <th scope="row" className="p-3 text-left font-medium">
                  {month}
                </th>
                <td className="whitespace-nowrap p-3 font-semibold">
                  {actual === null ? "A conferir" : formatCurrency(actual / 100)}
                </td>
                <td className="whitespace-nowrap p-3">
                  {base === null ? "A conferir" : formatCurrency(base / 100)}
                </td>
                <td className="whitespace-nowrap p-3">
                  {delta === null ? "—" : formatCurrency(delta / 100)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-600">
        O NAI arredonda cada subtotal do Omie depois da soma. Rateios podem causar diferenças de
        centavos entre a soma dos meses exibidos e o acumulado do período.
      </p>
    </div>
  );
}

export function DreHistoryComparison() {
  const { user } = useUser();
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<VerifiedReport | null>(null);
  const [error, setError] = useState("");

  useEffect(() => () => request.current?.abort(), []);

  async function compare() {
    if (!user || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    setReport(null);
    try {
      const token = await user.getIdToken();
      if (controller.signal.aborted) return;
      const response = await fetch("/api/financial/omie/dre?" + new URLSearchParams(period), {
        cache: "no-store",
        headers: { Authorization: "Bearer " + token },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(270000)]),
      });
      if (!response.ok) throw new Error();
      const result = comparison.safeParse(await response.json());
      if (controller.signal.aborted) return;
      const verified = result.success ? reconcile(result.data) : null;
      if (verified) setReport(verified);
      else
        setError(
          "Sem dados compatíveis para comparar. Confira a empresa, a base e o período no Omie."
        );
    } catch {
      if (!controller.signal.aborted)
        setError("Não foi possível consultar a DRE no Omie. Tente novamente.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="mb-6 rounded-2xl border border-cyan-200 bg-white p-5 text-slate-900">
      <h2 className="text-lg font-semibold">Conferência do histórico com o Omie</h2>
      <p className="my-3 text-sm">
        A base histórica de janeiro a agosto de 2026 é uma referência fixa. Consulte o mesmo período
        por registro para conferir as diferenças antes do fechamento. Esta consulta preserva o
        histórico e os lançamentos.
      </p>
      <Button type="button" disabled={busy || !user} onClick={compare}>
        {busy ? "Consultando por registro…" : "Comparar com o Omie"}
      </Button>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-800">
          {error}
        </p>
      )}
      {report && (
        <>
          <p className="my-3 text-sm" role="status">
            Nextcon · {report.count.toLocaleString("pt-BR")} lançamentos ·{" "}
            {new Date(report.queriedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}{" "}
            (Brasília)
          </p>
          <MonthlyComparison report={report} />
          <h3 className="mb-3 font-semibold">Acumulado por conta · janeiro a agosto de 2026</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm tabular-nums">
              <thead>
                <tr className="bg-slate-100">
                  <th className="p-3 text-left">Conta</th>
                  <th className="p-3">Omie por registro</th>
                  <th className="p-3">Histórico fixo</th>
                  <th className="p-3">Histórico menos Omie</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map(([label, key]) => {
                  const actual = report.totals.get(key) ?? null;
                  const base = DRE_TOTALS_2026[key];
                  const delta = actual === null ? null : Math.round(base * 100) - actual;
                  return (
                    <tr key={key} className="border-t">
                      <th scope="row" className="p-3 text-left font-medium">
                        {label}
                      </th>
                      <td className="whitespace-nowrap p-3 font-semibold">
                        {actual === null ? "A conferir" : formatCurrency(actual / 100)}
                      </td>
                      <td className="whitespace-nowrap p-3">{formatCurrency(base)}</td>
                      <td className="whitespace-nowrap p-3 font-semibold">
                        {delta === null ? "—" : formatCurrency(delta / 100)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-600">
            A soma do Omie considera todas as contas retornadas, inclusive as sem correspondência no
            histórico. Confira contas ausentes ou repetidas, estornos e provisões na DRE completa.
          </p>
        </>
      )}
    </section>
  );
}
