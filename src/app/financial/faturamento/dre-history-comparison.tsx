"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod/v3";
import { useUser } from "@/firebase";
import { SANTANDER_STATEMENT_SUMMARY } from "@/lib/santander-statement-data";
import { Button } from "@/components/ui/button";
import { DRE_TOTALS_2026, formatCurrency } from "@/components/financial/dre-statement-tab";

const period = { start: "2026-01-01", end: "2026-08-31", dateBasis: "registration" } as const;
const cents = z.number().int().safe();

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
    .array(z.unknown())
    .min(1)
    .transform((rows) => rows.length),
  summary: z.object({
    totalSignedCents: cents,
    accounts: z.array(z.object({ account: z.string(), amountCents: cents })).min(1),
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

export function DreHistoryComparison() {
  const { user } = useUser();
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<z.infer<typeof comparison> | null>(null);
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
      if (result.success) setReport(result.data);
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
            Nextcon · {report.rows.toLocaleString("pt-BR")} lançamentos ·{" "}
            {new Date(report.queriedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}{" "}
            (Brasília)
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm tabular-nums">
              <thead>
                <tr className="bg-slate-100">
                  <th className="p-3 text-left">Conta</th>
                  <th className="p-3">Histórico</th>
                  <th className="p-3">Omie por registro</th>
                  <th className="p-3">Histórico menos Omie</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map(([label, key]) => {
                  const matches = report.summary.accounts.filter(
                    (row) => row.account.trim() === label
                  );
                  const actual =
                    key === "totalGeral"
                      ? report.summary.totalSignedCents
                      : matches.length === 1
                        ? matches[0].amountCents
                        : null;
                  const base = DRE_TOTALS_2026[key];
                  const delta = actual === null ? null : Math.round(base * 100) - actual;
                  return (
                    <tr key={key} className="border-t">
                      <th scope="row" className="p-3 text-left font-medium">
                        {label}
                      </th>
                      <td className="whitespace-nowrap p-3">{formatCurrency(base)}</td>
                      <td className="whitespace-nowrap p-3">
                        {actual === null ? "A conferir" : formatCurrency(actual / 100)}
                      </td>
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
