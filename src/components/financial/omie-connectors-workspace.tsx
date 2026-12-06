"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import type { ExportSelectionType, OmieExportRecord } from "@/lib/financial/omie-export";
type Overview = {
  suppliers: { id: string; name: string; document: string }[];
  titles: {
    id: string;
    kind: "payable" | "receivable";
    party: string;
    description: string;
    amountCents: number;
    dueDate: string;
    competence: string;
    issuedOn?: string;
    externalReference: string;
  }[];
  exports: OmieExportRecord[];
};
type Preview = {
  selection: ExportSelectionType;
  payload: Record<string, unknown>;
  hash: string;
  company: string;
  cnpj: string;
};
type Catalog = {
  kind: string;
  page: number;
  pages: number;
  total: number;
  rows: {
    code: string | number;
    name: string;
    document?: string;
    inactive?: string;
    total?: string;
  }[];
};
const card = "rounded-xl border border-slate-700 bg-slate-900 p-5",
  field = "mt-2 block w-full rounded-lg border border-slate-600 bg-slate-950 p-3 text-white";
const money = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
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
export function OmieConnectorsWorkspace() {
  const { user, role, companyId, tenantId, isUserLoading, userError } = useUser();
  if (isUserLoading) return <p role="status">Verificando acesso aos conectores…</p>;
  if (userError)
    return <p role="alert">Não foi possível verificar seu acesso. Atualize a página.</p>;
  return <OmieConnectorsSession key={JSON.stringify([user?.uid, role, companyId, tenantId])} />;
}
function OmieConnectorsSession() {
  const { user } = useUser();
  const [overview, setOverview] = useState<Overview | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [catalog, setCatalog] = useState<Catalog | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [kind, setKind] = useState<ExportSelectionType["kind"]>("supplier"),
    [catalogKind, setCatalogKind] = useState("catalogParties");
  const epoch = useRef(0),
    running = useRef(false),
    controller = useRef<AbortController | null>(null);
  useEffect(() => {
    epoch.current++;
    controller.current?.abort();
    running.current = false;
    setOverview(null);
    setPreview(null);
    setCatalog(null);
    setBusy(false);
    setError("");
    setNotice("");
    return () => {
      epoch.current++;
      controller.current?.abort();
    };
  }, [user]);
  async function request(action?: string, data?: unknown) {
    if (!user || running.current) return;
    const seq = epoch.current,
      abort = new AbortController();
    controller.current = abort;
    const timeout = setTimeout(
      () => abort.abort(new Error("Tempo limite de comunicação excedido.")),
      45000
    );
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const token = await abortable(user.getIdToken(), abort.signal);
      if (seq !== epoch.current) return;
      const r = await abortable(
        fetch("/api/financial/omie/connectors", {
          method: action ? "POST" : "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            ...(action ? { "Content-Type": "application/json" } : {}),
          },
          body: action ? JSON.stringify({ action, data }) : undefined,
          cache: "no-store",
          signal: abort.signal,
        }),
        abort.signal
      );
      if (seq !== epoch.current) return;
      if (r.status === 401 || r.status === 403) {
        setOverview(null);
        setPreview(null);
        setCatalog(null);
      }
      const result = await abortable(r.json(), abort.signal);
      if (seq !== epoch.current) return;
      if (!r.ok) throw new Error(result.error || "Consulta indisponível.");
      if (!action) {
        setOverview(result);
        setPreview(null);
      } else if (action === "catalog") setCatalog(result);
      else if (action === "preview") setPreview(result);
      else {
        setPreview(null);
        setOverview(null);
        setNotice(result.message + " Atualize o painel para conferir o histórico.");
      }
    } catch (e) {
      if (seq === epoch.current) {
        setError(e instanceof Error ? e.message : "Falha na comunicação.");
        if (action === "execute") {
          setPreview(null);
          setOverview(null);
          setError(
            "Resposta do envio não confirmada. Atualize o painel e confira a reserva antes de continuar. " +
              (e instanceof Error ? e.message : "Falha na comunicação.")
          );
        }
      }
    } finally {
      clearTimeout(timeout);
      if (seq === epoch.current) {
        running.current = false;
        setBusy(false);
      }
    }
  }
  const available = overview
    ? (kind === "supplier"
        ? overview.suppliers.map((s) => ({ id: s.id, label: `${s.name} · ${s.document}` }))
        : overview.titles
            .filter((t) => t.kind === kind && !t.externalReference)
            .map((t) => ({
              id: t.id,
              label: `${t.party} · ${money(t.amountCents)} · competência ${t.competence} · vence ${t.dueDate} · ${t.description}`,
            }))
      ).filter((x) => !overview.exports.some((e) => e.sourceId === x.id))
    : [];
  const selectedTitle = overview?.titles.find((t) => t.id === sourceId && t.kind === kind);
  const sourceIssueDate = selectedTitle?.issuedOn;
  const separateMonths =
    kind === "receivable" &&
    sourceIssueDate &&
    sourceIssueDate.slice(0, 7) !== selectedTitle?.competence;
  function prepare(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setPreview(null);
    void request("preview", {
      kind,
      sourceId: String(f.get("sourceId")),
      ...(kind !== "supplier"
        ? {
            partyCode: Number(f.get("partyCode")),
            categoryCode: String(f.get("categoryCode")),
            accountCode: Number(f.get("accountCode")),
            issueDate: String(f.get("issueDate")),
            ...(separateMonths
              ? { registrationDate: String(f.get("registrationDate") || "") }
              : {}),
          }
        : {
            registration: {
              ...Object.fromEntries(
                ["address", "number", "district", "city", "zipCode"].map((key) => [
                  key,
                  String(f.get(key) || "").trim(),
                ])
              ),
              state: String(f.get("state") || "")
                .trim()
                .toUpperCase(),
              characteristics: String(f.get("characteristics") || "")
                .split("\n")
                .filter((line) => line.trim())
                .map((line) => {
                  const separator = line.indexOf("=");
                  return {
                    field: separator < 0 ? line : line.slice(0, separator),
                    value: separator < 0 ? "" : line.slice(separator + 1),
                  };
                }),
              requirementsReviewed: f.get("requirementsReviewed") === "on",
            },
          }),
    });
  }
  return (
    <main className="min-h-screen space-y-6 bg-slate-950 p-6 text-slate-100">
      <header className="flex flex-wrap justify-between gap-4">
        <div>
          <p className="text-sm text-cyan-300">NAI · Integração financeira</p>
          <h1 className="mt-2 text-3xl font-semibold">Conectores Omie</h1>
          <p className="mt-3 max-w-3xl text-sm text-slate-300">
            Consulte cadastros e envie fornecedores homologados e títulos aprovados. Cada inclusão
            exige conferência da prévia.
          </p>
        </div>
        <Button disabled={busy || !user} onClick={() => void request()}>
          {busy ? "Processando…" : "Atualizar painel"}
        </Button>
      </header>
      <nav className="flex flex-wrap gap-5 text-sm text-cyan-300 underline">
        <Link href="/financial/omie">Conexão e contas a pagar/receber</Link>
        <Link href="/financial/omie/dre">DRE Omie</Link>
        <Link href="/financial/operacoes">ERP financeiro</Link>
        <Link href="/suppliers/qualification">Homologação de fornecedores</Link>
      </nav>
      {error && (
        <p role="alert" className="rounded-lg bg-red-950 p-4 text-red-200">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-emerald-950 p-4 text-emerald-200">
          {notice}
        </p>
      )}
      <section className={card}>
        <h2 className="text-xl font-semibold">Consultar cadastros do Omie</h2>
        <div className="my-4 flex flex-wrap items-end gap-3">
          <label>
            Cadastro
            <select
              className={field}
              value={catalogKind}
              onChange={(e) => {
                setCatalogKind(e.target.value);
                setCatalog(null);
              }}
              disabled={busy}
            >
              <option value="catalogParties">Clientes e fornecedores</option>
              <option value="categories">Categorias financeiras</option>
              <option value="accounts">Contas correntes</option>
            </select>
          </label>
          <Button
            disabled={busy}
            onClick={() => void request("catalog", { kind: catalogKind, page: 1 })}
          >
            Consultar cadastro
          </Button>
        </div>
        {catalog && (
          <>
            <p className="mb-3 text-sm text-slate-300">
              Página {catalog.page} de {catalog.pages} · {catalog.total} registros. Copie os códigos
              conferidos para o envio abaixo.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-2">Código</th>
                    <th className="p-2">Nome</th>
                    <th className="p-2">Identificação / situação</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.rows.map((r, i) => (
                    <tr key={`${r.code}-${i}`} className="border-t border-slate-700">
                      <td className="p-2 font-mono">{r.code}</td>
                      <td className="p-2">{r.name}</td>
                      <td className="p-2">
                        {r.document} {r.inactive === "S" ? "Inativo" : ""}{" "}
                        {r.total === "S" ? "Totalizadora" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex gap-3">
              <Button
                disabled={busy || catalog.page <= 1}
                onClick={() =>
                  void request("catalog", { kind: catalog.kind, page: catalog.page - 1 })
                }
              >
                Anterior
              </Button>
              <Button
                disabled={busy || catalog.page >= catalog.pages}
                onClick={() =>
                  void request("catalog", { kind: catalog.kind, page: catalog.page + 1 })
                }
              >
                Próxima
              </Button>
            </div>
          </>
        )}
      </section>
      {!overview && (
        <p>Atualize o painel para carregar os registros disponíveis e o histórico de envios.</p>
      )}
      {overview && (
        <>
          <form className={card + " space-y-4"} onSubmit={prepare}>
            <h2 className="text-xl font-semibold">Preparar inclusão no Omie</h2>
            <p className="text-sm text-slate-300">
              Títulos enviados ficam protegidos contra alteração e baixa local. Baixas,
              cancelamentos e alterações posteriores devem ser conferidos no Omie; a sincronização
              dessas operações não é automática.
            </p>
            <label className="block">
              Tipo
              <select
                className={field}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as typeof kind);
                  setSourceId("");
                  setPreview(null);
                }}
                disabled={busy}
              >
                <option value="supplier">Fornecedor homologado</option>
                <option value="payable">Conta a pagar aprovada</option>
                <option value="receivable">Conta a receber aprovada</option>
              </select>
            </label>
            <label className="block">
              Registro de origem
              <select
                className={field}
                name="sourceId"
                value={sourceId}
                required
                disabled={busy}
                onChange={(event) => {
                  setSourceId(event.target.value);
                  setPreview(null);
                }}
              >
                <option value="">Selecione</option>
                {available.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
            {!available.length && (
              <p className="text-sm text-amber-200">
                Nenhum registro elegível para este tipo. Confira a homologação ou a aprovação no
                ERP.
              </p>
            )}
            {kind !== "supplier" && (
              <div className="grid gap-4 md:grid-cols-3">
                {[
                  ["partyCode", "Código do cliente/fornecedor"],
                  ["categoryCode", "Código da categoria"],
                  ["accountCode", "Código da conta corrente"],
                ].map(([name, label]) => (
                  <label key={name}>
                    {label}
                    <input
                      name={name}
                      className={field}
                      type={name === "categoryCode" ? "text" : "number"}
                      min="1"
                      required
                      disabled={busy}
                      onChange={() => setPreview(null)}
                    />
                  </label>
                ))}
                <label className="md:col-span-3">
                  Data de emissão do título
                  <input
                    name="issueDate"
                    key={sourceId + (sourceIssueDate || "")}
                    defaultValue={sourceIssueDate || ""}
                    readOnly={!!sourceIssueDate}
                    className={field}
                    type="date"
                    required
                    disabled={busy}
                    onChange={() => setPreview(null)}
                  />
                  <span className="mt-2 block text-sm text-slate-300">
                    {sourceIssueDate
                      ? "Emissão registrada na nota usada para calcular o vencimento."
                      : "Informe a data real do documento na competência exibida."}
                  </span>
                </label>
                {separateMonths && (
                  <label className="md:col-span-3">
                    Data de registro da cobrança no Omie
                    <input
                      key={sourceId}
                      name="registrationDate"
                      className={field}
                      type="date"
                      required
                      disabled={busy}
                      onChange={() => setPreview(null)}
                    />
                    <span className="mt-2 block text-sm text-slate-300">
                      Confira a data de registro da cobrança na competência{" "}
                      {selectedTitle?.competence} antes de preparar o envio.
                    </span>
                  </label>
                )}
              </div>
            )}
            {kind === "supplier" && (
              <fieldset className="space-y-4" disabled={busy}>
                <legend className="mb-3 font-semibold">Dados cadastrais para o Omie</legend>
                <div className="grid gap-4 md:grid-cols-3">
                  {[
                    ["address", "Logradouro", 60],
                    ["number", "Número", 60],
                    ["district", "Bairro", 60],
                    ["city", "Município", 40],
                    ["state", "UF", 2],
                    ["zipCode", "CEP", 9],
                  ].map(([name, label, maxLength]) => (
                    <label key={String(name)}>
                      {label}
                      <input
                        name={String(name)}
                        className={field}
                        required
                        maxLength={Number(maxLength)}
                        onChange={() => setPreview(null)}
                      />
                    </label>
                  ))}
                </div>
                <label className="block">
                  Características exigidas no aplicativo Omie
                  <textarea
                    name="characteristics"
                    className={field}
                    rows={3}
                    maxLength={3000}
                    placeholder="Uma por linha: Nome da característica = Valor"
                    onChange={() => setPreview(null)}
                  />
                  <span className="mt-2 block text-sm text-slate-300">
                    Use os nomes já cadastrados no Omie. Deixe vazio apenas se nenhuma
                    característica for exigida.
                  </span>
                </label>
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    name="requirementsReviewed"
                    required
                    className="mt-1"
                    onChange={() => setPreview(null)}
                  />
                  Conferi as exigências em Configurações → Clientes e Fornecedores no aplicativo
                  Omie conectado e preenchi o endereço e todas as características obrigatórias.
                </label>
              </fieldset>
            )}
            <Button disabled={busy || !available.length}>Gerar prévia</Button>
          </form>
          {preview && (
            <section className="rounded-xl border border-cyan-600 bg-slate-900 p-5">
              <h2 className="text-xl font-semibold">Conferir envio para {preview.company}</h2>
              <p className="my-3">CNPJ da empresa: {preview.cnpj}</p>
              <pre className="overflow-auto rounded-lg bg-slate-950 p-4 text-xs">
                {JSON.stringify(preview.payload, null, 2)}
              </pre>
              <p className="my-4 text-sm text-amber-200">
                A confirmação cria um registro real no Omie. Não emite nota, boleto, pagamento ou
                baixa. Se houver falha, consulte o resultado pelo histórico.
              </p>
              <Button
                disabled={busy}
                onClick={() =>
                  void request("execute", { selection: preview.selection, hash: preview.hash })
                }
              >
                Confirmar inclusão no Omie
              </Button>
            </section>
          )}
          <section className={card}>
            <h2 className="text-xl font-semibold">Histórico de envios</h2>
            <p className="my-3 text-sm text-slate-300">
              “Sem confirmação” pode significar que o Omie recebeu a inclusão. Consultar resultado
              apenas lê o Omie e nunca repete a criação. Reservas sem registro correspondente exigem
              conferência técnica.
            </p>
            {!overview.exports.length && (
              <p className="text-sm text-slate-400">Nenhum envio registrado.</p>
            )}
            {overview.exports
              .slice()
              .reverse()
              .map((e) => (
                <article key={e.key} className="space-y-3 border-t border-slate-700 py-4">
                  <div className="flex flex-wrap justify-between gap-3">
                    <div>
                      <strong>
                        {e.kind === "supplier"
                          ? "Fornecedor"
                          : e.kind === "payable"
                            ? "Conta a pagar"
                            : "Conta a receber"}{" "}
                        · {e.status === "confirmed" ? "Confirmado" : "Sem confirmação"}
                      </strong>
                      <p className="mt-1 text-sm">
                        {e.company} · {e.at} {e.remoteId && `· Código Omie ${e.remoteId}`}
                      </p>
                      <p className="mt-1 break-all text-xs text-slate-400">{e.key}</p>
                    </div>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void request("reconcile", { kind: e.kind, sourceId: e.sourceId })
                      }
                    >
                      Consultar resultado
                    </Button>
                  </div>
                  <details>
                    <summary className="cursor-pointer text-sm">Prévia preservada</summary>
                    <pre className="mt-2 overflow-auto text-xs">
                      {JSON.stringify(e.payload, null, 2)}
                    </pre>
                  </details>
                </article>
              ))}
          </section>
        </>
      )}
    </main>
  );
}
