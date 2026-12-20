"use client";
import * as React from "react";
import Link from "next/link";
import { useUser } from "@/firebase";
import type { CommercialProposal } from "@/lib/commercial/production-handoff";
import { getActionIdToken } from "@/lib/auth/action-token";
import { hashContractFile } from "@/lib/contracts/integration";
import {
  type ProductionBook,
  type ProductionRecord,
  type ProductionCard,
  type Cycle,
  type Command,
  type TermsSchema,
  type DocumentSchema,
  progress,
  totals,
  instructionFor,
} from "@/lib/production/model";
import {
  stages,
  stageNames,
  agentNames,
  instructions,
  instructionVersion,
  type Stage,
} from "@/lib/production/instructions";
import { billingCompetence, cycleBillingCompetence } from "@/lib/production/scheduling";
import { taskComplete } from "@/lib/production/obligations";
import type { CycleFinanceCheck } from "@/lib/production/finance";
import type { BillingQueueSnapshot } from "@/lib/production/billing-queue";
import type { ServiceReceiptsSnapshot } from "@/lib/production/service-receipts";
import { BillingQueue } from "./billing-queue";
import { ServiceReceipts, type ServiceReceiptCommand } from "./service-receipts";
import { brasiliaToday, useBrasiliaDate } from "@/hooks/use-brasilia-date";
import { searchProductionRecord, workItemKey } from "@/lib/production/queue";
import { PriorityQueue } from "./priority-queue";
import { SchedulePlanner } from "./schedule-planner";
import {
  ObligationsFields,
  readObligations,
  RevisionObligationSelection,
  ObligationTaskEditor,
} from "./obligations-editor";
import type { Extraction } from "@/lib/production/analysis";
import type { z } from "zod/v3";
import { Button } from "@/components/ui/button";
import { OperatingProcedure } from "./operating-procedure";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Company = { id: string; name: string; cnpj: string };
type FinanceOptions = {
  version: number;
  cycles: CycleFinanceCheck[];
  contracts: { id: string; name: string; client: string; monthlyCents: number }[];
  titles: {
    id: string;
    description: string;
    competence: string;
    amountCents: number;
    receivedCents: number;
    adjustmentCents: number;
    unreconciledCount: number;
  }[];
};
type Terms = z.infer<typeof TermsSchema>;
type Document = z.infer<typeof DocumentSchema>;
type Mutation = Command extends infer C
  ? C extends Command
    ? Omit<C, "requestId" | "expectedVersion">
    : never
  : never;
const inputClass = "w-full rounded-md border border-input bg-background p-2 text-sm";
const money = (v: number) =>
  (v / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const statusNames = {
  todo: "A fazer",
  doing: "Em andamento",
  blocked: "Bloqueado",
  done: "Concluído",
  na: "Não aplicável",
};
const value = (f: FormData, name: string) => String(f.get(name) || "").trim();
function amount(f: FormData, name: string) {
  const raw = value(f, name).replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(raw))
    throw new Error("Informe valores positivos com até duas casas decimais.");
  return Math.round(Number(raw) * 100);
}
function Field({
  label,
  name,
  defaultValue = "",
  type = "text",
  required = false,
  maxLength = 2000,
}: {
  label: string;
  name: string;
  defaultValue?: string | number;
  type?: string;
  required?: boolean;
  maxLength?: number;
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span>{label}</span>
      <input
        className={inputClass}
        name={name}
        defaultValue={defaultValue}
        type={type}
        required={required}
        maxLength={maxLength}
        step={type === "number" ? "0.01" : undefined}
        min={type === "number" ? "0" : undefined}
      />
    </label>
  );
}
function TextField({
  label,
  name,
  defaultValue = "",
  required = false,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  required?: boolean;
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span>{label}</span>
      <textarea
        className={inputClass}
        name={name}
        defaultValue={defaultValue}
        required={required}
        maxLength={2000}
        rows={3}
      />
    </label>
  );
}
class ApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}
function useRequestScope() {
  const scopeRef = React.useRef(new AbortController());
  React.useEffect(() => {
    if (scopeRef.current.signal.aborted) scopeRef.current = new AbortController();
    return () => scopeRef.current.abort();
  }, []);
  return scopeRef;
}
type AccessDeniedHandler = (error: ApiError) => void;
const AccessContext = React.createContext<AccessDeniedHandler>(() => {});
function useProtectedRequest() {
  const onAccessDenied = React.useContext(AccessContext);
  return {
    api: (path: string, signal: AbortSignal, body?: unknown) =>
      api(path, signal, body, onAccessDenied),
    authorizedFetch: (path: string, signal: AbortSignal, options?: RequestInit) =>
      authorizedFetch(path, signal, options, onAccessDenied),
  };
}
async function authorizedFetch(
  path: string,
  signal: AbortSignal,
  options?: RequestInit,
  onAccessDenied?: AccessDeniedHandler
) {
  signal.throwIfAborted();
  const token = await getActionIdToken();
  signal.throwIfAborted();
  const response = await fetch(path, {
    ...options,
    signal,
    cache: "no-store",
    headers: { ...options?.headers, Authorization: `Bearer ${token}` },
  });
  signal.throwIfAborted();
  if ([401, 403].includes(response.status)) {
    let message = "Seu acesso à central não foi autorizado. Verifique sua sessão.";
    try {
      const result = await response.json();
      if (typeof result.error === "string") message = result.error;
    } catch {
      /* A proxy may return an empty or non-JSON denial. */
    }
    signal.throwIfAborted();
    const error = new ApiError(message, response.status);
    onAccessDenied?.(error);
    throw error;
  }
  return response;
}
async function api(
  path: string,
  signal: AbortSignal,
  body?: unknown,
  onAccessDenied?: AccessDeniedHandler
) {
  const response = await authorizedFetch(
    path,
    signal,
    {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    },
    onAccessDenied
  );
  const result = await response.json();
  signal.throwIfAborted();
  if (!response.ok)
    throw new ApiError(result.error || "Não foi possível concluir a operação.", response.status);
  return result;
}
export default function ProductionWorkspace() {
  const { user, role, companyId, tenantId, isUserLoading, userError } = useUser();
  if (isUserLoading)
    return (
      <p role="status" className="p-8">
        Verificando acesso à central…
      </p>
    );
  if (userError)
    return (
      <p role="alert" className="p-8">
        Não foi possível verificar sua sessão. Atualize a página.
      </p>
    );
  return user ? (
    <Workspace key={JSON.stringify([user.uid, role, companyId, tenantId])} />
  ) : (
    <p className="p-8">Entre no NAI para acessar a central.</p>
  );
}
function Workspace() {
  const currentDate = useBrasiliaDate();
  const scopeRef = useRequestScope();
  const reading = React.useRef<AbortController | null>(null);
  const [book, setBook] = React.useState<ProductionBook | null>(null),
    [companies, setCompanies] = React.useState<Company[]>([]);
  const [proposal, setProposal] = React.useState<CommercialProposal | null>(null);
  const [selectedCycle, setSelectedCycle] = React.useState("");
  const [editorTarget, setEditorTarget] = React.useState<{ key: string } | null>(null);
  React.useLayoutEffect(() => {
    if (!editorTarget) return;
    const details = document.getElementById(editorTarget.key);
    if (details instanceof HTMLDetailsElement) {
      details.open = true;
      const summary = details.querySelector("summary");
      summary?.focus({ preventScroll: true });
      summary?.scrollIntoView?.({ block: "center" });
    }
  }, [editorTarget]);

  const [selected, setSelected] = React.useState(""),
    [tab, setTab] = React.useState<
      "work" | "billing" | "receipts" | "training" | "procedure" | "agents"
    >("work");
  const [busy, setBusy] = React.useState(false),
    [error, setError] = React.useState(""),
    [notice, setNotice] = React.useState("");
  const [pending, setPending] = React.useState<Command | null>(null),
    [showCreate, setShowCreate] = React.useState(false),
    [search, setSearch] = React.useState("");
  React.useEffect(() => {
    if (new URLSearchParams(window.location.search).get("new") === "contract") {
      setShowCreate(true);
    }
  }, []);
  const mounted = React.useRef(true),
    lock = React.useRef(false);
  const clearAccess = React.useCallback(
    (error: ApiError) => {
      scopeRef.current.abort();
      reading.current?.abort();
      setError(error.message);
      setNotice("");
      setBook(null);
      setProposal(null);
      setCompanies([]);
      setSelected("");
      setPending(null);
      setShowCreate(false);
    },
    [scopeRef]
  );
  const loadBillingSnapshot = React.useCallback(
    (signal: AbortSignal, expectedVersion: number): Promise<BillingQueueSnapshot> =>
      api(
        `/api/production/billing-queue?expectedVersion=${expectedVersion}`,
        AbortSignal.any([signal, scopeRef.current.signal]),
        undefined,
        clearAccess
      ),
    [scopeRef, clearAccess]
  );
  const loadServiceReceipts = React.useCallback(
    (signal: AbortSignal, expectedVersion: number): Promise<ServiceReceiptsSnapshot> =>
      api(
        `/api/production/service-receipts?expectedVersion=${expectedVersion}`,
        AbortSignal.any([signal, scopeRef.current.signal]),
        undefined,
        clearAccess
      ),
    [scopeRef, clearAccess]
  );
  const saveServiceReceipt = React.useCallback(
    (signal: AbortSignal, command: ServiceReceiptCommand) =>
      api(
        "/api/production/service-receipts",
        AbortSignal.any([signal, scopeRef.current.signal]),
        command,
        clearAccess
      ),
    [scopeRef, clearAccess]
  );
  const loadCentral = React.useCallback(
    async (signal: AbortSignal) => {
      const params = new URLSearchParams(window.location.search);
      const source = new URLSearchParams();
      for (const name of ["proposalCompany", "proposalTask"]) {
        if (params.has(name)) source.set(name, params.get(name)!);
      }
      const data = await api(
        source.size ? `/api/production?${source}` : "/api/production",
        signal,
        undefined,
        clearAccess
      );
      if (signal.aborted || !mounted.current) return;
      setBook(data.book);
      setCompanies(data.companies);
      setProposal(data.handoff?.proposal || null);
      if (data.handoff?.recordId) {
        setSearch("");
        setSelected(data.handoff.recordId);
        setShowCreate(false);
      } else if (data.handoff?.proposal) {
        setShowCreate(true);
      }
    },
    [clearAccess]
  );
  React.useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    reading.current = controller;
    const signal = AbortSignal.any([controller.signal, scopeRef.current.signal]);
    void (async () => {
      try {
        await loadCentral(signal);
      } catch (e) {
        if (mounted.current && !signal.aborted) setError((e as Error).message);
      }
    })();
    return () => {
      mounted.current = false;
      controller.abort();
    };
  }, [scopeRef, loadCentral]);
  const reload = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    reading.current?.abort();
    if (scopeRef.current.signal.aborted) scopeRef.current = new AbortController();
    const signal = scopeRef.current.signal;
    try {
      await loadCentral(signal);
      if (mounted.current) {
        setPending(null);
        setError("");
        setNotice("Central atualizada. Confira o histórico antes de repetir uma operação.");
      }
    } catch (e) {
      if (mounted.current) {
        setError((e as Error).message);
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const saveCommand = async (command: Command) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setPending(command);
    reading.current?.abort();
    try {
      const next = await api("/api/production", scopeRef.current.signal, command, clearAccess);
      if (!mounted.current) return false;
      setBook(next);
      setPending(null);
      setSelected(command.recordId);
      if (command.action === "cycle") setSelectedCycle(command.cycleId);
      if (command.action === "scheduleCycles") setSelectedCycle(`${command.seriesId}_1`);
      if (command.action === "create" || command.action === "linkProposal") {
        setSelectedCycle("");
        setSearch("");
        setProposal(null);
        setShowCreate(false);
      }
      setNotice(
        command.action === "create"
          ? "Contrato salvo e confirmado. A esteira foi criada com 3 etapas comerciais, 6 etapas operacionais/financeiras e as obrigações extraídas para revisão."
          : "Alteração salva e confirmada."
      );
      return true;
    } catch (e) {
      if (
        mounted.current &&
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        e.status !== 409
      )
        setPending(null);
      if (mounted.current)
        setError(
          `${(e as Error).message} ${e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 409 ? "Corrija os dados e salve novamente." : "A solicitação foi preservada para nova tentativa; em caso de conflito, atualize e revise."}`
        );
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const mutate = async (command: Mutation) => {
    if (!book || pending) return false;
    return saveCommand({
      ...command,
      requestId: crypto.randomUUID(),
      expectedVersion: book.version,
    } as Command);
  };
  const record = book?.records.find((r) => r.id === selected);
  const matches = (book?.records || []).filter((r) => searchProductionRecord(r, search));
  const outsideFilter = !!record && !matches.includes(record);
  return (
    <AccessContext.Provider value={clearAccess}>
      <main className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">NAI · Gestão de serviços</p>
            <h1 className="text-2xl font-bold">Central de Contratos e Produção</h1>
            <p className="text-sm text-muted-foreground">
              Do orçamento à implantação, entrega e recebimento.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={reload}>
              Atualizar
            </Button>
            <Button
              disabled={!book || busy || !!pending}
              onClick={() => setShowCreate(!showCreate)}
            >
              Novo registro
            </Button>
          </div>
        </header>
        <p className="rounded-lg border bg-muted/30 p-3 text-sm">
          Acesso à central completa: administração interna, pois contém dados comerciais e
          financeiros. Os agentes preparam orientações e rascunhos. Nenhum e-mail, mensagem, NF ou
          cobrança é enviado ou emitido automaticamente.
        </p>
        {error && (
          <div role="alert" className="rounded-md border border-red-400 p-3 text-sm">
            {error}
          </div>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        {pending && (
          <Button variant="outline" disabled={busy} onClick={() => saveCommand(pending)}>
            Repetir a mesma solicitação com segurança
          </Button>
        )}
        {!book ? (
          <p>
            {error
              ? "A central não foi carregada. Verifique seu acesso e tente atualizar."
              : "Carregando central…"}
          </p>
        ) : (
          <>
            <nav className="flex flex-wrap gap-2" aria-label="Áreas da central">
              {(
                [
                  ["work", "Esteira de produção"],
                  ["billing", "Operação e faturamento"],
                  ["receipts", "Serviços e recebimentos"],
                  ["training", "Instruções de trabalho"],
                  ["procedure", "Procedimento completo"],
                  ["agents", "3 agentes IA"],
                ] as const
              ).map(([id, label]) => (
                <Button
                  key={id}
                  variant={tab === id ? "default" : "outline"}
                  onClick={() => setTab(id)}
                >
                  {label}
                </Button>
              ))}
              <Button asChild variant="outline">
                <Link href="/financial/operacoes">Abrir ERP financeiro</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/contracts">Importações anteriores</Link>
              </Button>
            </nav>
            {tab === "work" && (
              <PriorityQueue
                records={book.records}
                today={currentDate}
                onOpen={(item) => {
                  setSelected(item.recordId);
                  setSelectedCycle(item.cycleId);
                  setSearch("");
                  setEditorTarget({ key: item.key });
                }}
              />
            )}
            {showCreate && (
              <RecordForm
                companies={companies}
                disabled={busy || !!pending}
                proposal={proposal}
                existingRecords={book.records}
                onLink={async (recordId, reason) => {
                  if (proposal)
                    await mutate({
                      action: "linkProposal",
                      recordId,
                      proposalSource: proposal.source,
                      reason,
                    });
                }}
                onCancel={() => {
                  setProposal(null);
                  setShowCreate(false);
                }}
                onSave={async (c) => {
                  if (await mutate(c)) setShowCreate(false);
                }}
              />
            )}
            {tab === "procedure" ? (
              <OperatingProcedure />
            ) : tab === "training" ? (
              <Training />
            ) : tab === "billing" ? (
              <BillingQueue
                centralVersion={book.version}
                loadSnapshot={loadBillingSnapshot}
                onOpen={(recordId, cycleId) => {
                  setTab("work");
                  setSelected(recordId);
                  setSelectedCycle(cycleId);
                  setSearch("");
                  requestAnimationFrame(() =>
                    document
                      .getElementById("production-record")
                      ?.scrollIntoView?.({ behavior: "smooth", block: "start" })
                  );
                }}
              />
            ) : tab === "receipts" ? (
              <ServiceReceipts
                centralVersion={book.version}
                loadSnapshot={loadServiceReceipts}
                saveCommand={saveServiceReceipt}
                onOpen={(recordId, cycleId) => {
                  setTab("work");
                  setSelected(recordId);
                  setSelectedCycle(cycleId);
                  setSearch("");
                  requestAnimationFrame(() =>
                    document
                      .getElementById("production-record")
                      ?.scrollIntoView?.({ behavior: "smooth", block: "start" })
                  );
                }}
              />
            ) : (
              <>
                <label className="block text-sm">
                  Buscar cliente, CNPJ ou contrato
                  <input
                    className={inputClass}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <label className="block text-sm">
                  Registro
                  <select
                    className={inputClass}
                    value={outsideFilter ? "" : selected}
                    onChange={(e) => {
                      setSelected(e.target.value);
                      setSelectedCycle("");
                    }}
                  >
                    <option value="">Selecione um registro</option>
                    {matches.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.companyName} · {r.name} · {r.cnpj}
                        {!r.active ? " · encerrado" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {search && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status" className="text-sm">
                      {matches.length === 0
                        ? "Nenhum registro encontrado."
                        : matches.length + " registro(s) na busca."}
                      {outsideFilter &&
                        " O registro em edição ficou fora da busca. Limpe a busca para retomá-lo ou selecione outro registro."}
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={() => setSearch("")}>
                      Limpar busca do registro
                    </Button>
                  </div>
                )}
                <fieldset className="min-w-0" hidden={outsideFilter} disabled={outsideFilter}>
                  {!record ? (
                    <p className="p-8 text-center text-muted-foreground">
                      Cadastre uma proposta ou contrato, revise os dados extraídos e gere a esteira.
                      Também é possível cadastrar manualmente.
                    </p>
                  ) : tab === "agents" ? (
                    <Agents key={record.id} record={record} />
                  ) : (
                    <RecordView
                      key={record.id + ":" + book.version}
                      record={record}
                      selectedCycle={selectedCycle}
                      onSelectCycle={setSelectedCycle}
                      book={book}
                      disabled={busy || !!pending}
                      mutate={mutate}
                    />
                  )}
                </fieldset>
              </>
            )}
          </>
        )}
      </main>
    </AccessContext.Provider>
  );
}
const emptyTerms: Terms = {
  scope: "",
  units: "",
  deliverables: "",
  valueCents: null,
  startsOn: "",
  endsOn: "",
  paymentTerms: "",
  recurring: false,
  obligations: [],
};
function TermsFields({
  terms,
  suggestions = [],
}: {
  terms: Terms;
  suggestions?: Terms["obligations"];
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <TextField label="Escopo revisado" name="scope" defaultValue={terms.scope} required />
      <TextField label="Entregáveis" name="deliverables" defaultValue={terms.deliverables} />
      <TextField label="Unidades atendidas" name="units" defaultValue={terms.units} />
      <TextField
        label="Pagamento, frequência e base do valor"
        name="paymentTerms"
        defaultValue={terms.paymentTerms}
      />
      <Field
        label="Valor contratado para o ciclo inicial (R$); vazio = pendente"
        name="value"
        type="number"
        defaultValue={terms.valueCents === null ? "" : terms.valueCents / 100}
      />
      <Field
        label="Início da vigência; vazio = pendente"
        name="startsOn"
        type="date"
        defaultValue={terms.startsOn}
      />
      <Field
        label="Fim da vigência; vazio = pendente"
        name="endsOn"
        type="date"
        defaultValue={terms.endsOn}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="recurring" defaultChecked={terms.recurring} />
        Contrato recorrente (conferido)
      </label>
      <ObligationsFields initial={terms.obligations} suggestions={suggestions} />
    </div>
  );
}
function readTerms(f: FormData): Terms {
  return {
    scope: value(f, "scope"),
    units: value(f, "units"),
    deliverables: value(f, "deliverables"),
    valueCents: value(f, "value") ? amount(f, "value") : null,
    startsOn: value(f, "startsOn"),
    endsOn: value(f, "endsOn"),
    paymentTerms: value(f, "paymentTerms"),
    recurring: f.get("recurring") === "on",
    obligations: readObligations(f),
  };
}
function SourceUpload({
  onChange,
  disabled,
  onBusy,
}: {
  onChange: (document: Document | null, extraction: Extraction | null) => void;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const { api, authorizedFetch } = useProtectedRequest();
  const scopeRef = useRequestScope();
  const lock = React.useRef(false);
  const [busy, setBusy] = React.useState(false),
    [error, setError] = React.useState(""),
    [document, setDocument] = React.useState<Document | null>(null),
    [kind, setKind] = React.useState<Document["kind"]>("contrato");
  return (
    <div className="space-y-3 rounded-md border p-4">
      <label className="block text-sm">
        Tipo de documento
        <select
          className={inputClass}
          disabled={busy || disabled}
          value={kind}
          onChange={(e) => {
            const k = e.target.value as Document["kind"];
            setKind(k);
            if (document) {
              const d = { ...document, kind: k };
              setDocument(d);
              onChange(d, null);
            }
          }}
        >
          <option value="proposta">Proposta</option>
          <option value="contrato">Contrato</option>
          <option value="anexo">Anexo</option>
          <option value="aditivo">Aditivo</option>
        </select>
      </label>
      <label className="block text-sm">
        Preservar PDF original (menos de 10 MB)
        <input
          className={inputClass}
          type="file"
          accept="application/pdf"
          disabled={busy || disabled}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file || lock.current) return;
            lock.current = true;
            const signal = AbortSignal.any([scopeRef.current.signal, AbortSignal.timeout(120000)]);
            setDocument(null);
            onChange(null, null);
            setBusy(true);
            onBusy(true);
            setError("");
            try {
              const hash = await hashContractFile(file);
              const response = await authorizedFetch("/api/production/source", signal, {
                method: "PUT",
                headers: {
                  "Content-Type": "application/pdf",
                },
                body: file,
                cache: "no-store",
              });
              const result = await response.json();
              signal.throwIfAborted();
              if (!response.ok)
                throw new Error(
                  result.error || "Não foi possível preservar o PDF. Tente novamente."
                );
              const source = result.source as Document["source"];
              if (source.sha256 !== hash || source.sizeBytes !== file.size)
                throw new Error("A integridade do arquivo enviado não foi confirmada.");
              const d = { name: file.name, kind, source };
              setDocument(d);
              onChange(d, null);
              const analysis = await api("/api/production/assistant", signal, {
                action: "extract",
                source: d.source,
              });
              signal.throwIfAborted();
              onChange(d, analysis.extraction);
            } catch (e) {
              if (!scopeRef.current.signal.aborted) setError((e as Error).message);
            } finally {
              lock.current = false;
              if (!scopeRef.current.signal.aborted) {
                setBusy(false);
                onBusy(false);
              }
            }
          }}
        />
      </label>
      {document && (
        <>
          <p className="break-all text-xs">
            Fonte preservada: {document.name} · SHA-256 {document.source.sha256}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={busy || disabled}
            onClick={async () => {
              if (lock.current) return;
              lock.current = true;
              const signal = scopeRef.current.signal;
              setBusy(true);
              onBusy(true);
              setError("");
              try {
                const data = await api("/api/production/assistant", signal, {
                  action: "extract",
                  source: document.source,
                });
                onChange(document, data.extraction);
              } catch (e) {
                if (!signal.aborted) setError((e as Error).message);
              } finally {
                lock.current = false;
                if (!signal.aborted) {
                  setBusy(false);
                  onBusy(false);
                }
              }
            }}
          >
            Analisar novamente com IA
          </Button>
        </>
      )}
      {busy && <p role="status">Processando documento…</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
function RecordForm({
  companies,
  disabled,
  onSave,
  onCancel,
  record,
  proposal,
  existingRecords = [],
  onLink,
}: {
  proposal?: CommercialProposal | null;
  existingRecords?: ProductionRecord[];
  onLink?: (recordId: string, reason: string) => Promise<void>;
  companies: Company[];
  disabled: boolean;
  onSave: (c: Mutation) => Promise<void>;
  onCancel?: () => void;
  record?: ProductionRecord;
}) {
  const [sourceBusy, setSourceBusy] = React.useState(false);
  const [document, setDocument] = React.useState<Document | null>(null),
    [extraction, setExtraction] = React.useState<Extraction | null>(null),
    [terms, setTerms] = React.useState<Terms>(record?.revisions.at(-1)?.terms || emptyTerms),
    [revision, setRevision] = React.useState(0),
    [error, setError] = React.useState("");
  const proposalCompany =
    proposal?.source.companyId !== "leads"
      ? companies.find((item) => item.id === proposal?.source.companyId)
      : undefined;
  const [companyId, setCompanyId] = React.useState(record?.companyId || proposalCompany?.id || ""),
    [cnpj, setCnpj] = React.useState(record?.cnpj || proposalCompany?.cnpj || "");
  const availableCompanies =
    proposal && proposal.source.companyId !== "leads"
      ? companies.filter((item) => item.id === proposal.source.companyId)
      : companies;
  const matches = proposal
    ? existingRecords.filter(
        (item) => item.companyId === companyId && item.active && !item.proposalSource
      )
    : [];
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle>
          {record ? "Anexar documento / aprovar aditivo" : "Cadastrar contrato e gerar tarefas"}
        </CardTitle>
        {proposal && (
          <p className="text-sm">
            Proposta do funil: {proposal.title} · {proposal.companyName}
          </p>
        )}
        {onCancel && (
          <Button type="button" variant="outline" disabled={disabled} onClick={onCancel}>
            Cancelar novo registro
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (sourceBusy) return;
            setError("");
            try {
              const f = new FormData(e.currentTarget),
                evidence = value(f, "evidence");
              if (record) {
                if (!document) throw new Error("Anexe o documento.");
                if (document.kind === "aditivo")
                  await onSave({
                    action: "amend",
                    recordId: record.id,
                    terms: readTerms(f),
                    document,
                    effectiveOn: value(f, "effectiveOn"),
                    evidence,
                    reviewed: true,
                  });
                else await onSave({ action: "document", recordId: record.id, document, evidence });
              } else
                await onSave({
                  action: "create",
                  ...(proposal ? { proposalSource: proposal.source } : {}),
                  recordId: crypto.randomUUID(),
                  companyId,
                  cnpj,
                  name: value(f, "name"),
                  owner: value(f, "owner"),
                  terms: readTerms(f),
                  document,
                  effectiveOn: value(f, "effectiveOn"),
                  evidence,
                  reviewed: true,
                });
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <fieldset disabled={disabled || sourceBusy} className="space-y-4">
            <SourceUpload
              disabled={disabled}
              onBusy={setSourceBusy}
              onChange={(d, x) => {
                setDocument(d);
                if (!x) {
                  setExtraction(null);
                  if (!d) {
                    setTerms(record?.revisions.at(-1)?.terms || emptyTerms);
                    setRevision((n) => n + 1);
                    if (!record) {
                      setCnpj(proposalCompany?.cnpj || "");
                      setCompanyId(proposalCompany?.id || "");
                    }
                  }
                  return;
                }
                setExtraction(x);
                if (!record && x.cnpj) {
                  const normalized = x.cnpj.replace(/[^a-z\d]/gi, "").toUpperCase();
                  setCnpj(normalized);
                  setCompanyId(availableCompanies.find((c) => c.cnpj === normalized)?.id || "");
                }
                setTerms((old) => ({
                  scope: x.scope ?? old.scope,
                  units: x.units ?? old.units,
                  deliverables: x.deliverables ?? old.deliverables,
                  valueCents: x.valueCents ?? old.valueCents,
                  startsOn: x.startsOn ?? old.startsOn,
                  endsOn: x.endsOn ?? old.endsOn,
                  paymentTerms: x.paymentTerms ?? old.paymentTerms,
                  recurring: x.recurring ?? old.recurring,
                  // An addendum is a partial source, never a replacement for the contract.
                  obligations: record ? old.obligations : x.obligations,
                }));
                setRevision((n) => n + 1);
              }}
            />
            {extraction && (
              <div className="rounded-md bg-muted p-3 text-sm">
                <p>
                  Cliente identificado: {extraction.clientName || "Pendente"} ·{" "}
                  {extraction.cnpj || "CNPJ pendente"}
                </p>
                <p>Confira o original. Extração não equivale a validação contratual.</p>
                <ul className="list-disc pl-5">
                  {extraction.pending.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
                <details>
                  <summary>Referências da extração</summary>
                  {extraction.references.map((r, i) => (
                    <p key={i}>
                      {r.field}: {r.pageOrClause} — {r.excerpt}
                    </p>
                  ))}
                </details>
              </div>
            )}
            {!record && (
              <div className="grid gap-3 md:grid-cols-2">
                <label className="text-sm">
                  Cliente cadastrado
                  <select
                    className={inputClass}
                    required
                    value={companyId}
                    onChange={(e) => {
                      setCompanyId(e.target.value);
                      if (!extraction)
                        setCnpj(companies.find((c) => c.id === e.target.value)?.cnpj || "");
                    }}
                  >
                    <option value="">Selecione o cliente</option>
                    {availableCompanies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.cnpj}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  CNPJ conferido no documento
                  <input
                    className={inputClass}
                    required
                    value={cnpj}
                    onChange={(e) => setCnpj(e.target.value)}
                  />
                </label>
                <Field
                  name="name"
                  label="Nome do contrato / serviço inicial"
                  defaultValue={proposal?.title || ""}
                  required
                  maxLength={180}
                />
                <Field name="owner" label="Gestor responsável" required maxLength={180} />
                {matches.length > 0 && (
                  <div className="space-y-2 md:col-span-2">
                    <p className="text-sm">
                      Já existe registro deste cliente? Confira o contrato correspondente para
                      vincular a proposta.
                    </p>
                    {matches.map((item) => (
                      <Button
                        key={item.id}
                        type="button"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => {
                          void onLink?.(
                            item.id,
                            `Vínculo conferido com a proposta comercial: ${proposal!.title}`
                          );
                        }}
                      >
                        Vincular ao registro {item.name}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {(!record || document?.kind === "aditivo") && (
              <>
                {record && (
                  <p className="text-sm">
                    As obrigações vigentes foram mantidas. Confira as sugestões do aditivo e
                    atualize a lista consolidada antes de aprovar esta versão. Remova um serviço
                    somente quando o documento comprovar sua exclusão.
                  </p>
                )}
                <TermsFields
                  key={revision}
                  terms={terms}
                  suggestions={record ? extraction?.obligations : []}
                />
                <Field
                  name="effectiveOn"
                  label="Data de efeito desta versão (revisada)"
                  type="date"
                  defaultValue={brasiliaToday()}
                  required
                />
                {record && (
                  <details>
                    <summary>
                      Comparar com a versão vigente (rev. {record.revisions.length})
                    </summary>
                    <pre className="whitespace-pre-wrap text-xs">
                      {JSON.stringify(record.revisions.at(-1)?.terms, null, 2)}
                    </pre>
                    <p className="text-sm">
                      A nova versão será usada ao selecionar futuros ciclos. Os ciclos existentes
                      mantêm escopo e valores históricos; não são alterados automaticamente.
                    </p>
                  </details>
                )}
              </>
            )}
            <TextField
              name="evidence"
              label="Evidência da revisão / aprovação e pendências identificadas"
              required
            />
            <label className="flex items-start gap-2 text-sm">
              <input key={String(revision) + document?.source.sha256} type="checkbox" required />
              Conferi o cliente, o documento original, os dados e as obrigações consolidadas.
              Autorizo salvar esta versão e gerar as tarefas, sem autorizar envio externo.
            </label>
            {error && <p role="alert">{error}</p>}
            <Button type="submit">
              {record ? "Salvar documento / versão aprovada" : "Salvar e gerar esteira"}
            </Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
  );
}
function RecordView({
  record,
  book,
  disabled,
  mutate,
  selectedCycle,
  onSelectCycle,
}: {
  record: ProductionRecord;
  book: ProductionBook;
  selectedCycle: string;
  onSelectCycle: (id: string) => void;
  disabled: boolean;
  mutate: (c: Mutation) => Promise<boolean>;
}) {
  const { api } = useProtectedRequest();
  const scopeRef = useRequestScope();
  const [finance, setFinance] = React.useState<FinanceOptions | null>(null);
  const [financeBusy, setFinanceBusy] = React.useState(false);
  const financeAlive = React.useRef(true);
  React.useEffect(() => {
    financeAlive.current = true;
    return () => {
      financeAlive.current = false;
    };
  }, []);
  const loadFinance = async () => {
    if (financeBusy) return;
    setFinanceBusy(true);
    setFinance(null);
    setError("");
    try {
      const data = await api(
        `/api/production/finance?recordId=${encodeURIComponent(record.id)}`,
        scopeRef.current.signal
      );
      if (financeAlive.current) setFinance(data);
    } catch (e) {
      if (financeAlive.current) setError((e as Error).message);
    } finally {
      if (financeAlive.current) setFinanceBusy(false);
    }
  };
  const cycleId = record.cycles.some((c) => c.id === selectedCycle)
    ? selectedCycle
    : record.cycles.at(-1)?.id || "";
  const [documents, setDocuments] = React.useState(false),
    [error, setError] = React.useState("");
  const cycle = record.cycles.find((c) => c.id === cycleId),
    sum = totals(record),
    p = progress(record);
  return (
    <div id="production-record" className="space-y-5 scroll-mt-4">
      <div className="rounded-lg border p-4">
        <h2 className="text-xl font-semibold">{record.name}</h2>
        <p>
          {record.companyName} · {record.cnpj} · Gestor: {record.owner}
        </p>
        {record.proposalSource && (
          <p className="text-sm">Proposta de origem no funil: {record.proposalSource.taskId}</p>
        )}
        <p className="text-sm">
          {record.active
            ? record.formalizedAt
              ? "Contrato ativo"
              : "Em negociação / formalização"
            : record.formalizedAt
              ? "Contrato encerrado"
              : "Negociação encerrada"}{" "}
          · {p.completed}/{p.total} cards concluídos · {record.revisions.length} versão(ões)
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              ["Contratado nos ciclos", sum.contracted],
              ["Medido", sum.measured],
              ["Faturado registrado", sum.invoiced],
              ["Recebido registrado", sum.received],
              ["Retenções e descontos", sum.adjustments],
              ["Saldo registrado a receber", sum.outstanding],
            ] as const
          ).map(([label, v]) => (
            <div className="rounded-md bg-muted p-3" key={label}>
              <p className="text-xs">{label}</p>
              <strong>{money(v)}</strong>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Totais dos ciclos cadastrados, não projeção de toda a vigência. Valores contratados
          pendentes: {record.cycles.filter((c) => c.contractedCents === null).length}. Registros da
          central não substituem emissão fiscal nem lançamentos do ERP.
        </p>
      </div>
      {record.active &&
        !record.formalizedAt &&
        !record.financeContractId &&
        record.cycles.length === 1 && (
          <details className="rounded border p-4">
            <summary>Corrigir identificação do registro</summary>
            <form
              className="mt-3 space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const name = value(data, "recordName");
                const reason = value(data, "renameReason");
                if (name.length < 3 || reason.length < 3 || name === record.name) {
                  setError(
                    "Informe um nome diferente e uma justificativa com pelo menos três caracteres cada."
                  );
                  return;
                }
                setError("");
                await mutate({
                  action: "rename",
                  recordId: record.id,
                  previousName: record.name,
                  name,
                  reason,
                });
              }}
            >
              <fieldset className="space-y-3" disabled={disabled}>
                <p className="text-sm">
                  Corrija o título antes da formalização. O ciclo inicial acompanha a mudança quando
                  usa o mesmo nome. Os valores, os documentos e as tarefas são preservados. O
                  histórico registra os dois nomes e o motivo.
                </p>
                <Field
                  name="recordName"
                  label="Nome correto do registro"
                  defaultValue={record.name}
                  required
                  maxLength={180}
                />
                <TextField name="renameReason" label="Motivo e fonte da correção" required />
                <Button type="submit">Salvar identificação</Button>
              </fieldset>
            </form>
          </details>
        )}
      <details className="rounded border p-4">
        <summary>Revisar dados iniciais antes da formalização</summary>
        <p className="my-2 text-sm">
          Use para resolver dados pendentes. Reabra os cards comerciais primeiro. A revisão atualiza
          o único ciclo inicial ainda sem execução; após formalização, registre um aditivo.
        </p>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const f = new FormData(e.currentTarget);
              await mutate({
                action: "revise",
                recordId: record.id,
                terms: readTerms(f),
                effectiveOn: value(f, "effectiveOn"),
                evidence: value(f, "evidence"),
                reviewed: true,
              });
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <fieldset disabled={disabled || !record.active} className="space-y-3">
            <TermsFields key={record.revisions.length} terms={record.revisions.at(-1)!.terms} />
            <Field
              name="effectiveOn"
              label="Data de efeito revisada"
              type="date"
              defaultValue={record.revisions.at(-1)!.effectiveOn}
              required
            />
            <TextField name="evidence" label="Evidência e motivo da correção" required />
            <label className="flex gap-2 text-sm">
              <input type="checkbox" required />
              Conferi as alterações e o valor do ciclo inicial.
            </label>
            <Button type="submit">Salvar revisão inicial</Button>
          </fieldset>
        </form>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setDocuments(!documents)}>
          Documentos e aditivos ({record.documents.length})
        </Button>
        <Button type="button" variant="outline" disabled={financeBusy} onClick={loadFinance}>
          {financeBusy ? "Consultando ERP…" : "Consultar contratos e títulos do ERP"}
        </Button>
        <Button asChild variant="outline">
          <Link href="/financial/operacoes">Conferir lançamentos no ERP</Link>
        </Button>
      </div>
      {finance && (
        <section
          className="space-y-3 rounded-lg border p-4"
          aria-label="Conferência financeira dos ciclos"
        >
          <h3 className="font-semibold">Conferência com o ERP · versão {finance.version}</h3>
          <p className="text-sm text-muted-foreground">
            Retrato da última consulta. Baixa registrada e conciliação bancária são verificações
            distintas. Consulte novamente após alterar títulos, baixas ou extratos no ERP.
          </p>
          {finance.cycles?.map((check) => {
            const item = record.cycles.find((c) => c.id === check.cycleId);
            return (
              <div key={check.cycleId} className="space-y-1 rounded border p-3 text-sm">
                <p className="font-medium">
                  {item?.service} · {item?.period}
                </p>
                <p>
                  {
                    {
                      unlinked: "Sem título vinculado — conferência manual",
                      divergent: "Divergência com o ERP",
                      pending: "Recebimento ou conciliação pendente",
                      reconciled: "Quitado e conciliado no ERP",
                    }[check.status]
                  }
                </p>
                {check.receipts && (
                  <p>
                    Recebido principal: {money(check.receipts.receivedCents)} · Retenções/descontos:{" "}
                    {money(check.receipts.adjustmentCents)} · Saldo:{" "}
                    {money(check.outstandingCents || 0)}
                  </p>
                )}
                {check.issues.length > 0 && (
                  <ul className="list-disc pl-5">
                    {check.issues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                )}
                {check.status === "unlinked" && (
                  <p>
                    Este ciclo não foi verificado contra as baixas e o extrato do ERP. Vincule o
                    título ou preserve a evidência da conferência manual.
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onSelectCycle(check.cycleId)}
                >
                  Abrir este ciclo
                </Button>
              </div>
            );
          })}
        </section>
      )}
      {documents && (
        <>
          <div className="space-y-2">
            {record.documents.map((d) => (
              <div
                key={d.source.sha256}
                className="flex flex-wrap items-center gap-2 rounded border p-2"
              >
                <span>
                  {d.kind} · {d.name}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const signal = scopeRef.current.signal;
                    try {
                      const r = await authorizedFetch("/api/production/source", signal, {
                        method: "POST",
                        headers: {
                          "Content-Type": "application/json",
                        },
                        body: JSON.stringify(d.source),
                      });
                      if (!r.ok) throw new Error("Não foi possível obter o original.");
                      const blob = await r.blob();
                      signal.throwIfAborted();
                      const url = URL.createObjectURL(blob);
                      const a = window.document.createElement("a");
                      a.href = url;
                      a.download = d.name;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    } catch (e) {
                      if (!signal.aborted) setError((e as Error).message);
                    }
                  }}
                >
                  Baixar original
                </Button>
              </div>
            ))}
          </div>
          <RecordForm
            record={record}
            companies={[]}
            disabled={disabled || !record.active}
            onSave={async (c) => {
              if (await mutate(c)) setDocuments(false);
            }}
          />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <section>
        <h2 className="mb-3 text-lg font-semibold">Comercial · uma vez por negociação</h2>
        <div className="grid gap-3 lg:grid-cols-3">
          {record.commercial.map((card) => (
            <CardEditor
              key={card.id}
              editorId={workItemKey(record.id, "", "card", card.id)}
              card={card}
              disabled={disabled || !record.active}
              save={(c) =>
                mutate({
                  action: "card",
                  recordId: record.id,
                  cycleId: "",
                  card: c.card,
                  reason: c.reason,
                })
              }
            />
          ))}
        </div>
      </section>
      <label className="block text-sm">
        Ciclo operacional / competência
        <select
          className={inputClass}
          value={cycleId}
          onChange={(e) => onSelectCycle(e.target.value)}
        >
          {record.cycles.map((c) => (
            <option key={c.id} value={c.id}>
              {c.service} · {c.period} · revisão {c.revision + 1}
            </option>
          ))}
        </select>
      </label>
      <SchedulePlanner
        key={`${record.id}:${book.version}:${cycle?.id || ""}`}
        record={record}
        cycleId={cycle?.id || ""}
        disabled={disabled}
        save={(command) => mutate({ ...command, recordId: record.id })}
      />
      {cycle && (
        <>
          <details key={`replan:${cycle.id}`} className="rounded border p-3">
            <summary>Escopo preservado deste ciclo · revisão {cycle.revision + 1}</summary>
            <form
              className="my-3 space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const f = new FormData(e.currentTarget);
                  await mutate({
                    action: "replan",
                    obligationIds: f.getAll("obligationIds").map(String),
                    recordId: record.id,
                    cycleId: cycle.id,
                    revision: Number(value(f, "revision")),
                    contractedCents: value(f, "value") ? amount(f, "value") : null,
                    reason: value(f, "reason"),
                    reviewed: true,
                  });
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <fieldset className="space-y-3" disabled={disabled || !record.active}>
                <RevisionObligationSelection
                  key={cycle.id + record.revisions.length}
                  record={record}
                  initialRevision={record.revisions.length - 1}
                  selected={cycle.tasks.map((t) => t.obligation.id)}
                />
                <Field
                  name="value"
                  label="Valor revisado deste ciclo (R$); vazio = pendente"
                  type="number"
                  defaultValue={cycle.contractedCents === null ? "" : cycle.contractedCents / 100}
                />
                <TextField name="reason" label="Aprovação e impacto do replanejamento" required />
                <label className="flex gap-2 text-sm">
                  <input type="checkbox" required />
                  Conferi a vigência aplicável e confirmo que este ciclo não foi iniciado.
                  Autorizações anteriores de antecipação serão removidas.
                </label>
                <Button type="submit" variant="outline">
                  Aplicar revisão ao ciclo planejado
                </Button>
              </fieldset>
            </form>
            <p className="whitespace-pre-wrap text-sm">
              {record.revisions[cycle.revision].terms.scope}
            </p>
            <p className="text-sm">
              Entregáveis: {record.revisions[cycle.revision].terms.deliverables || "Pendente"}
            </p>
            <p className="text-sm">
              Antecipação: {cycle.advanceEvidence || "Não autorizada; medição após entrega."}
            </p>
          </details>
          <section aria-label="Tarefas por obrigação contratual">
            <h2 className="mb-3 text-lg font-semibold">
              Obrigações deste ciclo · {cycle.tasks.filter(taskComplete).length}/
              {cycle.tasks.length} concluídas
            </h2>
            {cycle.tasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma obrigação estruturada neste ciclo. Confira o escopo contratado antes de
                liberar a execução.
              </p>
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {cycle.tasks.map((task) => (
                  <ObligationTaskEditor
                    key={cycle.id + task.obligation.id + task.updatedAt}
                    editorId={workItemKey(record.id, cycle.id, "task", task.obligation.id)}
                    task={task}
                    disabled={disabled || !record.active}
                    save={(data, reason) =>
                      mutate({
                        action: "task",
                        recordId: record.id,
                        cycleId: cycle.id,
                        taskId: task.obligation.id,
                        data,
                        reason,
                      })
                    }
                  />
                ))}
              </div>
            )}
          </section>
          {(["operacional", "faturamento"] as const).map((stage) => (
            <section key={stage}>
              <h2 className="mb-3 text-lg font-semibold">{stageNames[stage]}</h2>
              <div className="grid gap-3 lg:grid-cols-3">
                {cycle.cards
                  .filter((c) => instructionFor(c.id).stage === stage)
                  .map((card) => (
                    <CardEditor
                      key={cycle.id + card.id}
                      editorId={workItemKey(record.id, cycle.id, "card", card.id)}
                      card={card}
                      disabled={disabled || !record.active}
                      save={(c) =>
                        mutate({
                          action: "card",
                          recordId: record.id,
                          cycleId: cycle.id,
                          card: c.card,
                          reason: c.reason,
                        })
                      }
                    />
                  ))}
              </div>
            </section>
          ))}
          <BillingEditor
            key={cycle.id}
            finance={finance}
            cycle={cycle}
            disabled={disabled || !record.active}
            save={async (data) =>
              mutate({ action: "billing", recordId: record.id, cycleId: cycle.id, ...data })
            }
          />
        </>
      )}
      <details className="rounded border p-4">
        <summary>Novo ciclo / serviço / competência</summary>
        <form
          className="mt-3 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            try {
              await mutate({
                action: "cycle",
                obligationIds: f.getAll("obligationIds").map(String),
                recordId: record.id,
                cycleId: crypto.randomUUID(),
                service: value(f, "service"),
                period: value(f, "period"),
                revision: Number(value(f, "revision")),
                contractedCents: value(f, "value") ? amount(f, "value") : null,
                advanceEvidence: value(f, "advance"),
              });
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <fieldset disabled={disabled || !record.active} className="grid gap-3 md:grid-cols-2">
            <Field name="service" label="Serviço" required />
            <Field name="period" label="Competência (AAAA-MM) ou número da ordem" required />
            <RevisionObligationSelection
              key={record.revisions.length}
              record={record}
              initialRevision={record.revisions.length - 1}
            />
            <Field name="value" label="Valor contratado para este ciclo (R$)" type="number" />
            <TextField
              name="advance"
              label="Cláusula e aprovação de sinal/antecipação (opcional)"
            />
            <Button type="submit">Criar ciclo e tarefas selecionadas</Button>
          </fieldset>
        </form>
      </details>
      <details className="rounded border p-4">
        <summary>Vínculo financeiro e encerramento do contrato</summary>
        <p className="my-2 text-sm">
          Contrato ERP vinculado:{" "}
          {record.financeContractId
            ? finance?.contracts.find((c) => c.id === record.financeContractId)?.name ||
              "Vinculado; consulte o ERP para ver os dados atuais"
            : "Nenhum"}
          . O vínculo exige fluxo do ERP com o mesmo CNPJ e não gera lançamentos.
        </p>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            await mutate({
              action: "linkFinance",
              recordId: record.id,
              financeContractId: value(f, "financeContractId"),
              reason: value(f, "reason"),
            });
          }}
        >
          <fieldset disabled={disabled || !record.active} className="space-y-3">
            <label className="block text-sm">
              Contrato correspondente no ERP
              <select
                className={inputClass}
                name="financeContractId"
                required
                defaultValue={record.financeContractId}
                key={String(finance?.version)}
                disabled={!finance}
              >
                <option value="">
                  {finance
                    ? "Selecione o contrato do mesmo CNPJ"
                    : "Use Consultar contratos e títulos do ERP acima"}
                </option>
                {finance?.contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.client} · {c.name} · {money(c.monthlyCents)}/mês
                  </option>
                ))}
              </select>
            </label>
            <TextField name="reason" label="Evidência da conferência do vínculo" required />
            <Button type="submit" variant="outline">
              Vincular contrato do ERP
            </Button>
          </fieldset>
        </form>
        <form
          className="mt-5 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            await mutate({
              action: "active",
              recordId: record.id,
              active: !record.active,
              reason: value(new FormData(e.currentTarget), "reason"),
            });
          }}
        >
          <fieldset disabled={disabled} className="space-y-3">
            <TextField
              name="reason"
              label="Justificativa de encerramento / reativação do contrato"
              required
            />
            <label className="flex gap-2 text-sm">
              <input type="checkbox" required />
              Conferi vigência, recorrência, obrigações e pendências.
            </label>
            <Button type="submit" variant="outline">
              {record.active
                ? record.formalizedAt
                  ? "Encerrar contrato inteiro"
                  : "Encerrar negociação sem contratação"
                : "Reativar registro"}
            </Button>
          </fieldset>
        </form>
      </details>
      <details className="rounded border p-4">
        <summary>Histórico de versões e auditoria</summary>
        {record.revisions.map((r, i) => (
          <div key={i} className="my-3 border-b pb-2">
            <strong>
              Revisão {i + 1} · efeito {r.effectiveOn}
            </strong>
            <p className="text-sm">
              {r.evidence} · {r.actor} · {r.at}
            </p>
            <details>
              <summary>Dados aprovados</summary>
              <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(r.terms, null, 2)}</pre>
            </details>
          </div>
        ))}
        {book.audit
          .filter((a) => a.recordId === record.id)
          .slice()
          .reverse()
          .map((a) => (
            <details key={a.requestId} className="border-b py-2 text-xs">
              <summary>
                {a.at} · {a.action} · {a.actor} · {a.reason}
              </summary>
              <pre className="whitespace-pre-wrap">{a.details}</pre>
            </details>
          ))}
      </details>
    </div>
  );
}
function CardEditor({
  editorId,
  card,
  disabled,
  save,
}: {
  editorId: string;
  card: ProductionCard;
  disabled: boolean;
  save: (c: { card: ProductionCard; reason: string }) => Promise<boolean>;
}) {
  const i = instructionFor(card.id);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{i.title}</CardTitle>
        <p className="text-xs">
          {statusNames[card.status]} · {card.owner || "Responsável pendente"}
          {card.due ? ` · ${card.due}` : ""}
        </p>
      </CardHeader>
      <CardContent>
        <details id={editorId}>
          <summary className="cursor-pointer text-sm">
            Editar card e consultar passo a passo
          </summary>
          <form
            className="mt-3 space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              await save({
                card: {
                  ...card,
                  owner: value(f, "owner"),
                  due: value(f, "due"),
                  status: value(f, "status") as ProductionCard["status"],
                  checks: i.steps.map((_, n) => f.get(`check${n}`) === "on"),
                  evidence: value(f, "evidence"),
                  blocker: value(f, "blocker"),
                },
                reason: value(f, "reason"),
              });
            }}
          >
            <fieldset disabled={disabled} className="space-y-3">
              <p className="text-xs">
                <strong>Entrada:</strong> {i.input}
              </p>
              {i.steps.map((step, n) => (
                <label key={n} className="flex items-start gap-2 text-xs">
                  <input type="checkbox" name={`check${n}`} defaultChecked={card.checks[n]} />
                  {n + 1}. {step}
                </label>
              ))}
              <p className="text-xs">
                <strong>Saída:</strong> {i.output}
              </p>
              <p className="text-xs">
                <strong>Em caso de pendência:</strong> {i.exception}
              </p>
              <Field name="owner" label="Responsável" defaultValue={card.owner} maxLength={180} />
              <Field name="due" label="Prazo" type="date" defaultValue={card.due} />
              <label className="block text-sm">
                Situação
                <select className={inputClass} name="status" defaultValue={card.status}>
                  {Object.entries(statusNames)
                    .filter(([s]) => s !== "na" || ["budget", "proposal"].includes(card.id))
                    .map(([s, label]) => (
                      <option value={s} key={s}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
              <TextField
                name="evidence"
                label="Evidências, protocolo ou justificativa"
                defaultValue={card.evidence}
              />
              <TextField
                name="blocker"
                label="Bloqueio e responsável pela resolução"
                defaultValue={card.blocker}
              />
              <TextField name="reason" label="Motivo desta atualização" required />
              <Button type="submit" size="sm">
                Salvar card
              </Button>
            </fieldset>
          </form>
        </details>
      </CardContent>
    </Card>
  );
}
function BillingEditor({
  finance,
  cycle,
  disabled,
  save,
}: {
  cycle: Cycle;
  finance: FinanceOptions | null;
  disabled: boolean;
  save: (d: {
    data: Extract<Command, { action: "billing" }>["data"];
    reason: string;
  }) => Promise<boolean>;
}) {
  const [error, setError] = React.useState("");
  return (
    <details className="rounded border p-4">
      <summary>Registrar medição, NF, recebimento e conciliação</summary>
      <p className="my-3 text-sm">
        Registro de evidências de operações efetivas. Emissão de NF e cobrança são realizadas no
        emissor habilitado. Para corrigir dados de um card concluído, reabra primeiro suas etapas
        dependentes. Saldo:{" "}
        {money(cycle.invoicedCents - cycle.receivedCents - cycle.adjustmentCents)}.
      </p>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try {
            const f = new FormData(e.currentTarget);
            await save({
              data: {
                ...(value(f, "billingMonth") ? { billingMonth: value(f, "billingMonth") } : {}),
                measuredCents: amount(f, "measuredCents"),
                invoicedCents: amount(f, "invoicedCents"),
                receivedCents: amount(f, "receivedCents"),
                adjustmentCents: amount(f, "adjustmentCents"),
                measurementEvidence: value(f, "measurementEvidence"),
                invoiceReference: value(f, "invoiceReference"),
                invoiceEvidence: value(f, "invoiceEvidence"),
                receiptEvidence: value(f, "receiptEvidence"),
                adjustmentEvidence: value(f, "adjustmentEvidence"),
                financeTitleId: value(f, "financeTitleId"),
              },
              reason: value(f, "reason"),
            });
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <fieldset disabled={disabled} className="grid gap-3 md:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span>Competência da medição</span>
            <input
              type="month"
              name="billingMonth"
              className={inputClass}
              min="2000-01"
              max="2100-12"
              defaultValue={cycleBillingCompetence(cycle) || ""}
              readOnly={Boolean(billingCompetence(cycle.period))}
            />
          </label>
          {(
            [
              ["measuredCents", "Valor medido (R$)"],
              ["invoicedCents", "Valor faturado em NF válida (R$)"],
              ["receivedCents", "Valor recebido principal (R$)"],
              ["adjustmentCents", "Retenções/descontos aprovados (R$)"],
            ] as const
          ).map(([name, label]) => (
            <Field
              key={name}
              name={name}
              label={label}
              type="number"
              defaultValue={cycle[name] / 100}
              required
            />
          ))}
          {(
            [
              ["measurementEvidence", "Memória de cálculo e aprovação da medição"],
              ["invoiceEvidence", "Evidência de NF válida e cobrança"],
              ["receiptEvidence", "Extrato / evidência de conciliação"],
              ["adjustmentEvidence", "Aprovação de retenções/descontos"],
            ] as const
          ).map(([name, label]) => (
            <TextField key={name} name={name} label={label} defaultValue={cycle[name]} />
          ))}
          <Field
            name="invoiceReference"
            label="Identificador único da NF (emissor/série/número)"
            defaultValue={cycle.invoiceReference}
            maxLength={180}
          />
          <label className="block text-sm">
            Título aprovado do contrato vinculado (opcional)
            <select
              className={inputClass}
              name="financeTitleId"
              defaultValue={cycle.financeTitleId}
              key={String(finance?.version)}
            >
              <option value="">Sem vínculo com título ERP</option>
              {cycle.financeTitleId &&
                !finance?.titles.some((t) => t.id === cycle.financeTitleId) && (
                  <option value={cycle.financeTitleId}>
                    Título já vinculado; consulte o ERP para conferir
                  </option>
                )}
              {finance?.titles.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.description} · {t.competence} · faturado {money(t.amountCents)} · recebido{" "}
                  {money(t.receivedCents)} · ajustes {money(t.adjustmentCents)}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted-foreground">
              Consulte os títulos acima e confira os valores da medição/NF e da conciliação. O
              servidor verifica novamente ao salvar.
            </span>
          </label>
          <TextField name="reason" label="Motivo da atualização" required />
          <Button type="submit">Salvar registros financeiros</Button>
          {error && <p role="alert">{error}</p>}
        </fieldset>
      </form>
    </details>
  );
}
function Training() {
  return (
    <section className="space-y-5">
      <h2 className="text-xl font-semibold">
        Instruções de trabalho · versão {instructionVersion}
      </h2>
      <p className="text-sm">
        Treinamento: leia a entrada, execute cada passo, registre a evidência e peça ao responsável
        a conferência antes de concluir. O checklist de cada card acompanha a execução real.
      </p>
      {stages.map((stage) => (
        <div key={stage}>
          <h3 className="mb-3 text-lg font-semibold">
            {stageNames[stage]} · {agentNames[stage]}
          </h3>
          <div className="grid gap-4 lg:grid-cols-3">
            {instructions
              .filter((i) => i.stage === stage)
              .map((i) => (
                <Card key={i.id}>
                  <CardHeader>
                    <CardTitle className="text-base">{i.title}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <p>
                      <strong>Responsável:</strong> {i.owner}
                    </p>
                    <p>
                      <strong>Entrada:</strong> {i.input}
                    </p>
                    <ol className="list-decimal space-y-2 pl-5">
                      {i.steps.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ol>
                    <p>
                      <strong>Critério de conclusão:</strong> {i.output}
                    </p>
                    <p>
                      <strong>Pendências:</strong> {i.exception}
                    </p>
                  </CardContent>
                </Card>
              ))}
          </div>
        </div>
      ))}
    </section>
  );
}
function Agents({ record }: { record: ProductionRecord }) {
  const { api } = useProtectedRequest();
  const scopeRef = useRequestScope();
  const [stage, setStage] = React.useState<Stage>("comercial"),
    [question, setQuestion] = React.useState(
      "Revise as pendências desta etapa e indique o próximo passo com as evidências necessárias."
    ),
    [answer, setAnswer] = React.useState(""),
    [busy, setBusy] = React.useState(false),
    [error, setError] = React.useState("");
  const active = React.useRef(true);
  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return (
    <section className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        {stages.map((s) => (
          <Button
            key={s}
            variant={s === stage ? "default" : "outline"}
            disabled={busy}
            onClick={() => {
              setStage(s);
              setAnswer("");
            }}
          >
            {agentNames[s]}
          </Button>
        ))}
      </div>
      <p className="text-sm">
        Cada agente consulta o registro selecionado e sua instrução de trabalho. Respostas são
        orientações e rascunhos para revisão; não alteram dados nem realizam envios.
      </p>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          setAnswer("");
          try {
            const result = await api("/api/production/assistant", scopeRef.current.signal, {
              action: "consult",
              stage,
              recordId: record.id,
              question,
            });
            if (active.current)
              setAnswer(
                `${agentNames[stage]} · baseado na versão ${result.basedOnVersion} da central\n\n${result.answer}`
              );
          } catch (e) {
            if (active.current) setError((e as Error).message);
          } finally {
            if (active.current) setBusy(false);
          }
        }}
      >
        <label className="block text-sm">
          Consulta ou rascunho solicitado
          <textarea
            className={inputClass}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            required
            maxLength={4000}
            rows={4}
            disabled={busy}
          />
        </label>
        <Button disabled={busy}>
          {busy ? "Consultando agente…" : "Consultar " + agentNames[stage]}
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {answer && (
        <div
          role="status"
          className="whitespace-pre-wrap rounded-lg border bg-muted/30 p-5 text-sm"
        >
          {answer}
        </div>
      )}
    </section>
  );
}
