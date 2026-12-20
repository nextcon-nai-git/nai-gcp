"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import {
  fiscalIssueLabel,
  isPendingOmieCode,
  isNumericOmieOrder,
  fiscalStatusLabel,
  type FiscalPage,
  type FiscalReceipt,
  receiptLabel,
  type InvoiceQuery,
} from "@/lib/financial/nfse";
const card = "rounded-xl border border-slate-700 bg-slate-900 p-5";
const field = "mt-2 block w-full rounded-lg border border-slate-600 bg-slate-950 p-3 text-white";
async function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel = () => {};
  const cancellation = new Promise<never>((_resolve, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([task, cancellation]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
function Receipt({ data }: { data: FiscalReceipt }) {
  const number =
    typeof data.receiptNumber === "string" && /^\d{1,10}$/.test(data.receiptNumber)
      ? data.receiptNumber
      : "";
  const rps = receiptLabel(data.receiptStatus),
    batch = receiptLabel(data.batchStatus);
  if (!number && !rps && !batch) return null;
  return (
    <span className="mt-1 block text-xs">
      {(number || rps) && (
        <span className="block">
          RPS{number ? " " + number : ""}
          {rps ? " · " + rps : ""}
        </span>
      )}
      {batch && <span className="block">Lote · {batch}</span>}
    </span>
  );
}
function money(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
type SummaryPage = Pick<FiscalPage, "cnpj" | "environment" | "page" | "pages" | "total"> & {
  excluded: number;
  entries: Pick<FiscalPage["invoices"][number], "id" | "status" | "issWithheld" | "amountCents">[];
};
function summarizePage(page: FiscalPage): SummaryPage {
  const { cnpj, environment, pages, total } = page;
  return {
    cnpj,
    environment,
    pages,
    total,
    page: page.page,
    excluded: page.omissions?.length || 0,
    entries: page.invoices.map(({ id, status, issWithheld, amountCents }) => ({
      id,
      status,
      issWithheld,
      amountCents,
    })),
  };
}
function FiscalSummary({ parts }: { parts: SummaryPage[] }) {
  const first = parts[0];
  if (!first || !first.total) return null;
  const rows = parts.flatMap((r) => r.entries);
  const excluded = parts.reduce((n, r) => n + r.excluded, 0);
  const all = parts.length === first.pages;
  const seen = new Set(rows.map((i) => i.id));
  if (
    seen.size !== rows.length ||
    rows.length + excluded > first.total ||
    (all && rows.length + excluded !== first.total) ||
    parts.some((r) => r.page < 1 || r.page > first.pages)
  ) {
    return (
      <p className="mt-4 text-amber-200">
        Totais indisponíveis. Os registros entre páginas mudaram ou estão repetidos. Reinicie a
        consulta.
      </p>
    );
  }
  const billed = rows.filter((i) => i.status === "billed");
  const buckets = [
    ["Bruto faturado", billed],
    ["Com retenção do ISS", billed.filter((i) => i.issWithheld === true)],
    ["Sem retenção do ISS", billed.filter((i) => i.issWithheld === false)],
    ["Retenção não informada", billed.filter((i) => i.issWithheld === undefined)],
  ] as const;
  const sums = buckets.map(([, items]) => items.reduce((sum, i) => sum + i.amountCents, 0));
  if (sums.some((n) => !Number.isSafeInteger(n))) return <p>Totais fora do limite de precisão.</p>;
  return (
    <section
      aria-label="Conferência do ISS"
      className="mt-4 rounded-xl border border-slate-600 bg-slate-950/60 p-4 text-sm"
    >
      <h3 className="font-semibold">
        {all && !excluded ? "Faturamento do período" : "Subtotal parcial"} · {parts.length} de{" "}
        {first.pages} página(s) consultada(s)
      </h3>
      <p className="my-2 text-slate-300">
        {billed.length} faturada(s) · {rows.filter((i) => i.status === "cancelled").length}{" "}
        cancelada(s) · {rows.filter((i) => i.status === "not_billed").length} não faturada(s) ·{" "}
        {excluded} pendente(s) de validação.
      </p>
      <dl className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {buckets.map(([label, items], i) => (
          <div key={label}>
            <dt className="text-slate-300">
              {label} ({items.length})
            </dt>
            <dd className="text-base font-bold tabular-nums">
              {items.length ? money(sums[i]) : "—"}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-slate-300">
        Valores brutos das notas faturadas, separados pela retenção indicada no Omie. O ISS devido e
        o pagamento exigem conferência própria. O retorno do RPS e do lote não confirma autorização
        fiscal.
      </p>
      {!all && (
        <p className="mt-2 text-amber-200">
          Avance pelas páginas para incluir os demais registros.
        </p>
      )}
    </section>
  );
}
export function FiscalWorkspace() {
  const { user, role, companyId, tenantId, isUserLoading, userError } = useUser();
  if (isUserLoading) return <p role="status">Verificando acesso às notas fiscais…</p>;
  if (userError)
    return <p role="alert">Não foi possível verificar seu acesso. Atualize a página.</p>;
  return <FiscalSession key={JSON.stringify([user?.uid, role, companyId, tenantId])} />;
}
function FiscalSession() {
  const { user } = useUser();
  const [result, setResult] = useState<FiscalPage | null>(null);
  const [query, setQuery] = useState<InvoiceQuery | null>(null);
  const [parts, setParts] = useState<SummaryPage[]>([]);
  const [pendingPages, setPendingPages] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const epoch = useRef(0),
    running = useRef(false),
    controller = useRef<AbortController | null>(null);
  useEffect(() => {
    epoch.current++;
    controller.current?.abort();
    running.current = false;
    setResult(null);
    setQuery(null);
    setPendingPages([]);
    setParts([]);
    setError("");
    setBusy(false);
    return () => {
      epoch.current++;
      controller.current?.abort();
    };
  }, [user]);
  async function load(q: InvoiceQuery, restart = false) {
    if (!user || running.current) return;
    const current = epoch.current;
    const abort = new AbortController();
    controller.current = abort;
    const timeout = setTimeout(
      () => abort.abort(new Error("Tempo limite de consulta excedido. Tente novamente.")),
      45000
    );
    running.current = true;
    setBusy(true);
    setError("");
    // Pagination may fail after earlier pages were successfully retrieved. Keep
    // that confirmed page and its query together so it can be retried or revisited.
    // A different period or environment must never display the preceding query.
    if (
      !query ||
      query.provider !== q.provider ||
      query.start !== q.start ||
      query.end !== q.end ||
      query.environment !== q.environment
    ) {
      setResult(null);
      setQuery(null);
      setPendingPages([]);
      setParts([]);
    }
    try {
      const token = await abortable(user.getIdToken(), abort.signal);
      if (current !== epoch.current) return;
      const response = await abortable(
        fetch("/api/financial/nfse", {
          method: "POST",
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify(q),
          signal: abort.signal,
        }),
        abort.signal
      );
      if (current !== epoch.current) return;
      if (response.status === 401 || response.status === 403) {
        setResult(null);
        setQuery(null);
        setPendingPages([]);
        setParts([]);
      }
      const data = await abortable(response.json(), abort.signal);
      if (current !== epoch.current) return;
      if (!response.ok) throw new Error(data.error || "Consulta indisponível.");
      const page: FiscalPage = data;
      const part = summarizePage(page);
      const changed =
        restart ||
        !query ||
        query.start !== q.start ||
        query.end !== q.end ||
        query.environment !== q.environment ||
        query.provider !== q.provider ||
        !result ||
        result.cnpj !== part.cnpj ||
        result.environment !== part.environment ||
        result.total !== part.total ||
        result.pages !== part.pages;
      setParts((old) => (changed ? [part] : [...old.filter((r) => r.page !== part.page), part]));
      setPendingPages((previous) => {
        const pages = (changed ? [] : previous).filter((n) => n !== page.page && n <= page.pages);
        if (page.omissions?.length) pages.push(page.page);
        return pages.sort((a, b) => a - b);
      });
      setResult(page);
      setQuery(q);
    } catch (e) {
      if (current === epoch.current)
        setError(e instanceof Error ? e.message : "Consulta indisponível.");
    } finally {
      clearTimeout(timeout);
      if (current === epoch.current) {
        running.current = false;
        controller.current = null;
        setBusy(false);
      }
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void load(
      {
        provider: "omie",
        page: 1,
        start: String(form.get("start")),
        end: String(form.get("end")),
        environment: form.get("environment") as "H" | "P",
      },
      true
    );
  }
  return (
    <main className="min-h-screen space-y-6 bg-slate-950 p-6 text-slate-100">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-cyan-300">NAI · Financeiro</p>
          <h1 className="mt-2 text-3xl font-semibold">Notas fiscais de serviço</h1>
          <p className="mt-3 max-w-3xl text-slate-300">
            Consulte as NFS-e da empresa conectada ao Omie e acompanhe a preparação para emissão
            própria.
          </p>
        </div>
        <Link className="text-cyan-300 underline" href="/financial/omie">
          Conexão Omie
        </Link>
      </header>
      <section className="grid gap-4 lg:grid-cols-2" aria-label="Integrações fiscais">
        <article className={card}>
          <p className="text-sm text-cyan-300">Disponível nesta versão</p>
          <h2 className="mt-2 text-xl font-semibold">Consulta pelo Omie</h2>
          <p className="mt-3 text-sm text-slate-300">
            O certificado A1 permanece no Omie. A emissão e o cancelamento continuam sendo
            realizados lá; esta tela apenas consulta notas.
          </p>
          <p className="mt-3 text-sm">
            Certificado: Configurações → Principais → Certificado Digital.
          </p>
          <a
            className="mt-3 inline-block text-sm text-cyan-300 underline"
            href="https://ajuda.omie.com.br/pt-BR/articles/1369937-adicionando-ou-atualizando-o-certificado-digital"
            target="_blank"
            rel="noopener noreferrer"
          >
            Instruções oficiais do Omie
          </a>
        </article>
        <article className={card}>
          <p className="text-sm text-amber-300">Ainda indisponível</p>
          <h2 className="mt-2 text-xl font-semibold">Emissão direta pelo NAI</h2>
          <p className="mt-3 text-sm text-slate-300">
            A mudança de provedor exige integração fiscal, custódia segura do certificado e
            homologação. Não há upload de certificado nesta versão.
          </p>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-300">
            <li>Validar emissão, consulta e cancelamento antes da migração.</li>
            <li>Preservar XML, PDF, histórico e vínculo com contas a receber.</li>
            <li>Definir uma data de corte e conferir pendências no Omie.</li>
          </ul>
        </article>
      </section>
      <section className={card}>
        <h2 className="text-xl font-semibold">Consultar NFS-e</h2>
        <form onSubmit={submit} className="mt-4 grid items-end gap-4 md:grid-cols-4">
          <label>
            Emissão inicial
            <input className={field} type="date" name="start" required disabled={busy} />
          </label>
          <label>
            Emissão final
            <input className={field} type="date" name="end" required disabled={busy} />
          </label>
          <label>
            Ambiente
            <select name="environment" className={field} defaultValue="P" disabled={busy}>
              <option value="P">Produção</option>
              <option value="H">Homologação</option>
            </select>
          </label>
          <Button type="submit" disabled={!user || busy}>
            {busy ? "Consultando…" : "Consultar notas"}
          </Button>
          {busy && (
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                controller.current?.abort(new Error("Consulta interrompida. Tente novamente."))
              }
            >
              Interromper consulta
            </Button>
          )}
        </form>
        <p className="mt-3 text-sm text-slate-400">
          Até 12 meses por consulta. Esta operação não emite notas nem cria cobranças.
        </p>
        {!user && <p className="mt-3">Entre no NAI para consultar.</p>}
        {error && (
          <p role="alert" className="mt-4 text-rose-300">
            {error}
          </p>
        )}
      </section>
      {result && query && (
        <section className={card} aria-label="Resultado da consulta">
          <h2 className="text-xl font-semibold">{result.company}</h2>
          {error && (
            <p role="status" className="mt-2 text-sm text-amber-300">
              Exibindo a última página consultada com sucesso. A atualização não foi concluída.
            </p>
          )}
          <p className="mt-2 text-sm">
            CNPJ {result.cnpj} · {result.environment === "P" ? "Produção" : "Homologação"} ·{" "}
            {query.start.split("-").reverse().join("/")} a{" "}
            {query.end.split("-").reverse().join("/")}
          </p>
          <p className="mt-2 text-sm text-slate-300">
            {result.total} registros no Omie. “Faturada” é o status do ERP e não substitui a
            conferência da autorização fiscal.
          </p>
          {!error && !busy && <FiscalSummary parts={parts} />}
          {pendingPages.length > 0 && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-amber-500/50 bg-amber-950/40 p-4 text-sm text-amber-100"
            >
              <p className="font-semibold">
                Consulta parcial · confira as pendências no Omie antes de fechar o período.
              </p>
              {result.omissions && result.omissions.length > 0 && (
                <>
                  <p className="mt-2">
                    Página {result.page} · {result.invoices.length} de{" "}
                    {result.invoices.length + result.omissions.length} registros validados. As
                    posições abaixo seguem a ordem recebida do Omie.
                  </p>
                  <ul className="mt-1 list-inside list-disc">
                    {result.omissions.map(({ position, reason, diagnostic }) => (
                      <li key={position}>
                        Posição {position} · {fiscalIssueLabel[reason]}
                        {reason === "status" &&
                          diagnostic &&
                          isPendingOmieCode(diagnostic.code) && (
                            <span>
                              {" "}
                              · Código Omie {diagnostic.code}
                              {isNumericOmieOrder(diagnostic.orderNumber) && (
                                <span> · OS {diagnostic.orderNumber}</span>
                              )}{" "}
                              · Fora das notas validadas e dos totais financeiros.
                              <Receipt data={diagnostic} />
                            </span>
                          )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span>Reconsultar páginas com pendências</span>
                {pendingPages.map((n) => (
                  <Button
                    type="button"
                    key={n}
                    disabled={busy}
                    variant="outline"
                    onClick={() => void load({ ...query, page: n })}
                  >
                    Reconsultar página {n}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {result.invoices.length === 0 && result.omissions?.length ? (
            <p className="mt-5">Nenhuma nota desta página passou na validação.</p>
          ) : result.invoices.length === 0 ? (
            <p className="mt-5">Nenhuma nota encontrada neste período e ambiente.</p>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    {["Nota / OS", "Tomador", "Emissão", "Valor", "Status", "Emissor"].map(
                      (label) => (
                        <th key={label} className="p-3">
                          {label}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {result.invoices.map((invoice) => (
                    <tr className="border-t border-slate-700" key={invoice.id}>
                      <td className="p-3">
                        {invoice.number || "Sem número"}
                        <p className="text-slate-400">OS {invoice.orderNumber || "—"}</p>
                        <Receipt data={invoice} />
                      </td>
                      <td className="p-3">{invoice.customer}</td>
                      <td className="whitespace-nowrap p-3">
                        {invoice.issuedOn.split("-").reverse().join("/")}
                      </td>
                      <td className="whitespace-nowrap p-3">
                        {(invoice.amountCents / 100).toLocaleString("pt-BR", {
                          style: "currency",
                          currency: "BRL",
                        })}
                      </td>
                      <td className="p-3">
                        {fiscalStatusLabel[invoice.status]}
                        {invoice.status === "billed" && (
                          <p className="mt-1 text-xs text-slate-300">
                            {invoice.issWithheld === true
                              ? "ISS retido"
                              : invoice.issWithheld === false
                                ? "ISS sem retenção"
                                : "Retenção de ISS não informada"}
                            {invoice.issCents !== undefined
                              ? " · ISS " + money(invoice.issCents)
                              : ""}
                          </p>
                        )}
                      </td>
                      <td className="p-3">
                        {invoice.issuerCity || "Município não informado"}
                        <p className="text-slate-400">
                          IM {invoice.issuerMunicipalRegistration || "não informada"}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 flex items-center gap-4">
            <Button
              disabled={busy || result.page <= 1}
              onClick={() => void load({ ...query, page: result.page - 1 })}
            >
              Anterior
            </Button>
            <span>
              Página {result.page} de {Math.max(1, result.pages)}
            </span>
            <Button
              disabled={busy || result.page >= result.pages}
              onClick={() => void load({ ...query, page: result.page + 1 })}
            >
              Próxima
            </Button>
          </div>
        </section>
      )}
    </main>
  );
}
