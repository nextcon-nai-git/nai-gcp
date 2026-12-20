"use client";

import * as React from "react";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AVP_COST_BANDS,
  avpCostBand,
  avpEvidenceCsv,
  avpDriveSource,
  AvpEvidenceSchema,
  type AvpEvidence,
  type AvpPayment,
  type AvpAsoEvidence,
} from "@/lib/avp-evidence";
import { formatBrlCents, isAvpCostAtLeast40 } from "@/lib/avp-costs";
import { AvpAsoReceipt } from "./avp-aso-receipt";
import { z } from "zod/v3";
import { AvpAsoComparison, type ComparableAso } from "./avp-aso-comparison";

function isConfirmedPayment(r: AvpPayment) {
  return r.confirmation === "Comprovante" && r.scope === "AVP";
}

function missingQuantityGroup(r: AvpPayment) {
  if (r.quantity != null || !isConfirmedPayment(r)) return null;
  if (isAvpCostAtLeast40(r.unitCents)) return "unit";
  if (r.unitCents == null && isAvpCostAtLeast40(r.amountCents)) return "total";
  return null;
}

type Stored = AvpEvidence & { uploaded?: boolean; linkConfirmation?: { reference: string } };
export function AvpEvidencePanel({ kind }: { kind: "payment" | "aso" }) {
  const { user } = useUser();
  return <AvpEvidenceSession key={JSON.stringify([user?.uid, kind])} kind={kind} />;
}
function AvpEvidenceSession({ kind }: { kind: "payment" | "aso" }) {
  const { user } = useUser();
  const [records, setRecords] = React.useState<Stored[]>([]);
  const [comparisonId, setComparisonId] = React.useState("");
  const [pending, setPending] = React.useState<AvpEvidence[]>([]);
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [attachmentFilter, setAttachmentFilter] = React.useState("all");
  const [reviewFilter, setReviewFilter] = React.useState("all");
  const [band, setBand] = React.useState("all");
  const [basis, setBasis] = React.useState("unit");
  const [paymentGroup, setPaymentGroup] = React.useState("all");
  const [above, setAbove] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const active = React.useRef(true);
  const mutating = React.useRef(false);
  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const owner = React.useRef(user?.uid);
  const refreshVersion = React.useRef(0);
  const indexVersion = React.useRef(0);
  React.useLayoutEffect(() => {
    owner.current = user?.uid;
  }, [user?.uid]);
  const api = React.useCallback(
    async (init?: RequestInit, query = "") => {
      if (!user) throw new Error("Entre no NAI para consultar evidências.");
      const token = await user.getIdToken();
      if (!active.current) throw new Error("Sessão encerrada.");
      const response = await fetch("/api/clients/grupo-avp/evidence" + query, {
        ...init,
        headers: { ...init?.headers, Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!active.current) throw new Error("Sessão encerrada.");
      if (!response.ok) {
        if ([401, 403].includes(response.status)) {
          setRecords([]);
          setPending([]);
        }
        const data = await response.json();
        throw new Error(data.error || "Não foi possível concluir.");
      }
      return response;
    },
    [user]
  );
  const refresh = React.useCallback(async () => {
    const uid = user?.uid;
    const version = ++refreshVersion.current;
    try {
      const loaded: Stored[] = [];
      let cursor: string | null = null;
      const seen = new Set<string>();
      do {
        const data = await (
          await api(undefined, cursor ? "?cursor=" + encodeURIComponent(cursor) : "")
        ).json();
        if (!active.current || owner.current !== uid || refreshVersion.current !== version)
          return false;
        loaded.push(...data.records);
        cursor = data.nextCursor ?? null;
        if (cursor) {
          if (seen.has(cursor)) throw new Error("Paginação inconsistente. Atualize a consulta.");
          seen.add(cursor);
        }
      } while (cursor);
      if (active.current && owner.current === uid && refreshVersion.current === version) {
        setRecords(loaded);
        setMessage("");
      }
      return true;
    } catch (e) {
      if (active.current && owner.current === uid && refreshVersion.current === version)
        setMessage(e instanceof Error ? e.message : "Erro na consulta.");
      return false;
    }
  }, [api, user?.uid]);
  React.useEffect(() => {
    const guard = refreshVersion;
    setRecords([]);
    setPending([]);
    setMessage("");
    if (user) void refresh();
    return () => {
      guard.current++;
    };
  }, [refresh, user]);
  React.useEffect(
    () => setPage(1),
    [kind, search, band, basis, above, paymentGroup, attachmentFilter, reviewFilter]
  );
  async function readIndex(file?: File) {
    const version = ++indexVersion.current;
    setPending([]);
    setComparisonId("");
    setMessage(file ? "Lendo o índice de evidências..." : "");
    if (!file) return;
    try {
      if (file.size > 5000000) throw new Error("Índice excede 5 MB.");
      const data = z
        .array(AvpEvidenceSchema)
        .max(3000)
        .parse(JSON.parse(await file.text()).records);
      if (!active.current || indexVersion.current !== version) return;
      const selection = data.filter((r) => r.kind === kind);
      if (new Set(selection.map((r) => r.id)).size !== selection.length)
        throw new Error("Há IDs repetidos no índice.");
      setPending(selection);
      setMessage(
        `${selection.length} evidências prontas para importar. Nenhum registro foi salvo ainda.`
      );
    } catch (e) {
      if (!active.current || indexVersion.current !== version) return;
      setPending([]);
      setMessage(e instanceof Error ? e.message : "Índice inválido.");
    }
  }
  async function save() {
    if (!user || mutating.current) return;
    mutating.current = true;
    const uid = user.uid;
    setBusy(true);
    let added = 0,
      unchanged = 0;
    try {
      for (let i = 0; i < pending.length; i += 100) {
        if (!active.current || owner.current !== uid)
          throw new Error("A sessão mudou. Reabra a importação.");
        const result = await (
          await api({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ records: pending.slice(i, i + 100) }),
          })
        ).json();
        if (!active.current) return;
        added += result.added;
        unchanged += result.unchanged;
        setMessage(`${added} salvos; ${unchanged} já existentes.`);
      }
      if (!active.current) return;
      setPending([]);
      if (!active.current) return;
      const refreshed = await refresh();
      if (active.current && owner.current === uid)
        setMessage(
          `Importação confirmada: ${added} salvos; ${unchanged} já existentes.${refreshed ? "" : " Não foi possível atualizar a consulta. Use Atualizar evidências."}`
        );
    } catch (e) {
      if (!active.current) return;
      setMessage(
        `${added} salvos nesta tentativa. ${e instanceof Error ? e.message : "Falha na importação."} O índice pode ser reenviado sem duplicar os registros confirmados.`
      );
    } finally {
      mutating.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function saveAsoAction(request: RequestInit, confirmation: string) {
    if (!user || mutating.current) return false;
    mutating.current = true;
    setBusy(true);
    setMessage("");
    try {
      await api(request);
      if (!active.current) return false;
      const refreshed = await refresh();
      if (active.current)
        setMessage(confirmation + (refreshed ? "" : " Atualize a lista para consultar."));
      return true;
    } catch (e) {
      if (!active.current) return false;
      const message = e instanceof Error ? e.message : "Recebimento não confirmado.";
      await refresh();
      if (active.current) setMessage(message);
      return false;
    } finally {
      mutating.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function uploadFiles(files: File[], target?: ComparableAso) {
    if (!files.length || !user || mutating.current) return;
    mutating.current = true;
    setBusy(true);
    let saved = 0;
    const failures: string[] = [];
    const uid = user?.uid;
    try {
      for (const file of files) {
        if (!active.current || owner.current !== uid) throw new Error("A sessão mudou.");
        const matches = target
          ? [target]
          : records.filter(
              (r): r is AvpAsoEvidence & { uploaded?: boolean } =>
                r.kind === "aso" && r.fileName === file.name
            );
        if (!matches.length) {
          failures.push(`${file.name}: sem índice`);
          continue;
        }
        if (matches.length > 1) {
          failures.push(
            `${file.name}: nome em mais de um cadastro. Use Anexar PDF na linha do colaborador.`
          );
          continue;
        }
        try {
          const form = new FormData();
          form.set("id", matches[0].id);
          form.set("file", file);
          await api({ method: "POST", body: form });
          if (!active.current) return;
          saved++;
        } catch (e) {
          failures.push(`${file.name}: ${e instanceof Error ? e.message : "falhou"}`);
        }
        if (!active.current) return;
        setMessage(`${saved} PDFs anexados. ${failures.length} pendências.`);
      }
      if (!active.current) return;
      const refreshed = await refresh();
      if (active.current && owner.current === uid)
        setMessage(
          `${saved} PDFs anexados com confirmação.${failures.length ? " Pendências: " + failures.join("; ") : ""}${refreshed ? "" : " Não foi possível atualizar a consulta. Use Atualizar evidências."}`
        );
    } catch (e) {
      if (!active.current) return;
      setMessage(e instanceof Error ? e.message : "Falha no envio.");
    } finally {
      mutating.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function openDocument(id: string, fileName: string) {
    try {
      const blob = await (await api(undefined, "?document=" + id)).blob();
      if (!active.current) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      if (!active.current) return;
      setMessage(e instanceof Error ? e.message : "Documento indisponível.");
    }
  }
  // Prefer the stored attachment status when an index is reimported.
  const comparisonChoices = React.useMemo(() => {
    if (!comparisonId || kind !== "aso") return [];
    const byId = new Map<string, ComparableAso>();
    for (const r of [...pending, ...records]) {
      if (r.kind === "aso") byId.set(r.id, r);
    }
    return Array.from(byId.values());
  }, [comparisonId, kind, pending, records]);
  const firstVia = comparisonChoices.find((r) => r.id === comparisonId);
  const payments = records.filter((r): r is AvpPayment => r.kind === "payment");
  const filtered = records
    .filter((r) => {
      if (r.kind !== kind) return false;
      if (
        search &&
        !JSON.stringify(r)
          .normalize("NFD")
          .replace(/\p{Diacritic}/gu, "")
          .toLowerCase()
          .includes(
            search
              .normalize("NFD")
              .replace(/\p{Diacritic}/gu, "")
              .toLowerCase()
          )
      )
        return false;
      if (r.kind === "aso") {
        if (
          (attachmentFilter === "pending" && r.uploaded) ||
          (attachmentFilter === "attached" && !r.uploaded)
        )
          return false;
        if (reviewFilter !== "all" && r.review !== reviewFilter) return false;
      }
      if (r.kind === "payment") {
        if (paymentGroup === "confirmed" && !isConfirmedPayment(r)) return false;
        if (
          (paymentGroup === "unit" || paymentGroup === "total") &&
          missingQuantityGroup(r) !== paymentGroup
        )
          return false;
        const cents = basis === "unit" ? r.unitCents : r.amountCents;
        if (above && !isAvpCostAtLeast40(cents)) return false;
        if (band !== "all" && avpCostBand(cents) !== band) return false;
      }
      return true;
    })
    .sort((a, b) =>
      a.kind === "payment" && b.kind === "payment"
        ? b.date.localeCompare(a.date)
        : a.kind === "aso" && b.kind === "aso"
          ? a.employee.localeCompare(b.employee)
          : 0
    );
  const visible = filtered.slice((page - 1) * 50, page * 50);
  const confirmed = payments.filter(isConfirmedPayment);
  const unitUnknownQty = confirmed.filter((r) => missingQuantityGroup(r) === "unit").length;
  const totalUnknownQty = confirmed.filter((r) => missingQuantityGroup(r) === "total").length;
  function exportCsv() {
    const url = URL.createObjectURL(
      new Blob([avpEvidenceCsv(filtered.filter((r): r is AvpPayment => r.kind === "payment"))], {
        type: "text/csv;charset=utf-8",
      })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "Pagamentos-clinicas-AVP.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="space-y-5 rounded-2xl border bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold">
            {kind === "payment" ? "Pagamentos às clínicas" : "ASOs recebidos"}
          </h2>
          <p className="text-sm text-slate-600">
            {kind === "payment"
              ? "Comprovantes e solicitações identificados, com valor total e custo por exame separados."
              : "Evidências documentais recebidas. Retificações e vínculos pendentes permanecem sinalizados."}
          </p>
        </div>
        <Button variant="outline" onClick={() => void refresh()} disabled={busy}>
          Atualizar evidências
        </Button>
      </div>
      {kind === "payment" && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-4">
              <p>Pagamentos comprovados AVP</p>
              <strong className="text-2xl">{confirmed.length}</strong>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p>Total comprovado AVP</p>
              <strong className="text-2xl">
                {formatBrlCents(confirmed.reduce((s, r) => s + r.amountCents, 0))}
              </strong>
            </div>
            <div className="rounded-xl bg-purple-50 p-4">
              <p>Exames de R$ 40 ou mais</p>
              <strong className="text-2xl">
                {confirmed
                  .filter((r) => isAvpCostAtLeast40(r.unitCents))
                  .reduce((s, r) => s + (r.quantity ?? 0), 0)}
              </strong>
              <p className="text-xs">
                Somente quantidades confirmadas. Comprovantes com preço por exame de R$ 40 ou mais e
                quantidade desconhecida: {unitUnknownQty}.
              </p>
              <p className="mt-1 text-xs">
                Comprovantes de R$ 40 ou mais no total sem preço por exame nem quantidade:{" "}
                {totalUnknownQty}.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(AVP_COST_BANDS).map(([key, b]) => (
              <span
                key={key}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${b.className}`}
              >
                {b.label}
              </span>
            ))}
          </div>
          <p className="text-xs text-slate-600">
            Os indicadores acima consideram todos os comprovantes vinculados à AVP. Os filtros
            abaixo se aplicam à tabela e à exportação. O total de um lote pode incluir vários
            exames.
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-3">
        <Input
          aria-label="Buscar evidência"
          placeholder="Buscar clínica, colaborador ou cidade"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md"
        />
        {kind === "aso" && (
          <>
            <select
              aria-label="Situação do PDF"
              value={attachmentFilter}
              onChange={(e) => setAttachmentFilter(e.target.value)}
              className="rounded border p-2"
            >
              <option value="all">Todos os PDFs</option>
              <option value="pending">Pendentes de anexo</option>
              <option value="attached">PDFs anexados</option>
            </select>
            <select
              aria-label="Conferência do ASO"
              value={reviewFilter}
              onChange={(e) => setReviewFilter(e.target.value)}
              className="rounded border p-2"
            >
              <option value="all">Todas as situações</option>
              <option>Recebido</option>
              <option>Conferir vínculo</option>
              <option>Conferir retificação</option>
            </select>
          </>
        )}
        {kind === "payment" && (
          <>
            <select
              aria-label="Grupo de pagamentos"
              value={paymentGroup}
              onChange={(e) => {
                const group = e.target.value;
                setPaymentGroup(group);
                if (group === "unit" || group === "total") {
                  setBasis(group);
                  setAbove(false);
                  setBand("all");
                }
              }}
              className="min-w-0 max-w-full rounded border p-2"
            >
              <option value="all">Comprovantes e solicitações</option>
              <option value="confirmed">Comprovantes AVP ({confirmed.length})</option>
              <option value="unit">
                AVP · R$ 40 ou mais por exame, sem quantidade ({unitUnknownQty})
              </option>
              <option value="total">
                AVP · total de R$ 40 ou mais, sem preço unitário nem quantidade ({totalUnknownQty})
              </option>
            </select>
            <select
              aria-label="Base do semáforo"
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
              className="rounded border p-2"
            >
              <option value="unit">Semáforo por exame</option>
              <option value="total">Semáforo por pagamento total</option>
            </select>
            <select
              aria-label="Faixa de custo"
              value={band}
              onChange={(e) => setBand(e.target.value)}
              className="rounded border p-2"
            >
              <option value="all">Todas as faixas</option>
              {Object.entries(AVP_COST_BANDS).map(([key, b]) => (
                <option key={key} value={key}>
                  {b.label}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={above} onChange={(e) => setAbove(e.target.checked)} />
              Somente valores de R$ 40 ou mais
            </label>
            <Button variant="outline" onClick={exportCsv}>
              Exportar pagamentos
            </Button>
          </>
        )}
      </div>
      <p className="text-sm" role="status">
        {message}
      </p>
      {kind === "aso" && (
        <AvpAsoReceipt
          busy={busy || !user}
          onReceive={(payload) =>
            saveAsoAction({ method: "POST", body: payload }, "ASO e PDF confirmados no NAI.")
          }
        />
      )}
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer font-semibold">Importar evidências e anexos</summary>
        <div className="mt-3 space-y-3">
          <label className="block text-sm">
            Índice de evidências (JSON)
            <input
              type="file"
              accept=".json"
              disabled={busy}
              onChange={(e) => void readIndex(e.target.files?.[0])}
              className="block"
            />
          </label>
          {pending.length > 0 && (
            <>
              <p>
                {pending.length} registros para importar. A reimportação idêntica não duplica os
                registros.
              </p>
              <div className="max-h-40 overflow-auto text-xs">
                {pending.slice(0, 10).map((r) => (
                  <p key={r.id}>
                    {r.kind === "payment"
                      ? `${r.clinic} · ${formatBrlCents(r.amountCents)} · ${r.confirmation}`
                      : `${r.employee} · ${r.company} · ${r.review}`}
                    {r.kind === "aso" && (
                      <Button variant="link" size="sm" onClick={() => setComparisonId(r.id)}>
                        Comparar vias
                      </Button>
                    )}
                  </p>
                ))}
              </div>
              <Button onClick={() => void save()} disabled={busy}>
                Salvar {pending.length} evidências
              </Button>
            </>
          )}
          {kind === "aso" && (
            <label className="block text-sm">
              Anexar PDFs dos ASOs já indexados
              <input
                type="file"
                accept=".pdf"
                multiple
                disabled={busy}
                onChange={(e) => {
                  const files = Array.from(e.currentTarget.files || []);
                  e.currentTarget.value = "";
                  void uploadFiles(files);
                }}
                className="block"
              />
            </label>
          )}
        </div>
      </details>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-left">
            <tr>
              {(kind === "payment"
                ? [
                    "Semáforo",
                    "Data / clínica",
                    "Cidade / UF",
                    "Colaboradores",
                    "Total",
                    "Qtd.",
                    "Por exame",
                    "Situação / fonte",
                  ]
                : [
                    "Colaborador",
                    "Empresa / exame",
                    "Data do exame",
                    "Recebido",
                    "Situação / fonte",
                    "PDF",
                  ]
              ).map((h) => (
                <th key={h} className="p-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) =>
              r.kind === "payment" ? (
                <tr key={r.id} className="border-b align-top">
                  <td className="p-3">
                    <span
                      className={`inline-block rounded px-2 py-1 ${AVP_COST_BANDS[avpCostBand(basis === "unit" ? r.unitCents : r.amountCents)].className}`}
                    >
                      {
                        AVP_COST_BANDS[avpCostBand(basis === "unit" ? r.unitCents : r.amountCents)]
                          .label
                      }
                    </span>
                  </td>
                  <td className="p-3">
                    <strong>{r.clinic}</strong>
                    <p>{r.date.split("-").reverse().join("/")}</p>
                  </td>
                  <td className="p-3">
                    {r.city || "A confirmar"} {r.uf}
                  </td>
                  <td className="min-w-48 p-3">{r.employees || "A vincular"}</td>
                  <td className="whitespace-nowrap p-3">{formatBrlCents(r.amountCents)}</td>
                  <td className="p-3">{r.quantity ?? "—"}</td>
                  <td className="whitespace-nowrap p-3">
                    {r.unitCents == null ? "Não apurado" : formatBrlCents(r.unitCents)}
                  </td>
                  <td className="min-w-64 p-3">
                    <strong>
                      {r.confirmation} · {r.scope}
                    </strong>
                    <p className="text-xs break-all">{r.source}</p>
                    <p className="mt-1 text-xs">{r.notes}</p>
                  </td>
                </tr>
              ) : (
                <tr key={r.id} className="border-b align-top">
                  <td className="p-3">
                    <strong>{r.employee}</strong>
                    <Button
                      variant="link"
                      size="sm"
                      className="block px-0"
                      onClick={() => setComparisonId(r.id)}
                    >
                      Comparar vias
                    </Button>
                  </td>
                  <td className="p-3">
                    {r.company}
                    {r.companyCnpj && <p>CNPJ {r.companyCnpj}</p>}
                    {r.socEmployeeCode && <p>SOC {r.socEmployeeCode}</p>}
                    <p>{r.examType}</p>
                  </td>
                  <td className="p-3">{r.examDate || "Conferir no ASO"}</td>
                  <td className="p-3">{r.receivedDate}</td>
                  <td className="min-w-64 p-3">
                    <strong>{r.review}</strong>
                    <p className="break-all text-xs">{r.source}</p>
                    {avpDriveSource(r.source) && (
                      <a
                        className="text-sm underline"
                        href={avpDriveSource(r.source)!}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Abrir original no Drive
                      </a>
                    )}
                    <p className="text-xs">{r.notes}</p>
                    {r.linkConfirmation && (
                      <p className="text-xs">Vínculo conferido · {r.linkConfirmation.reference}</p>
                    )}
                    {r.uploaded && r.review === "Conferir vínculo" && (
                      <details className="mt-2">
                        <summary className="cursor-pointer">Confirmar vínculo</summary>
                        <form
                          className="grid gap-2 py-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const fields = new FormData(e.currentTarget);
                            void saveAsoAction(
                              {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  id: r.id,
                                  companyCnpj: fields.get("companyCnpj"),
                                  reference: fields.get("reference"),
                                }),
                              },
                              "Vínculo confirmado."
                            );
                          }}
                        >
                          <label>
                            CNPJ conferido no ASO e na fonte do vínculo
                            <Input name="companyCnpj" required maxLength={24} />
                          </label>
                          <label>
                            Referência da conferência
                            <Input
                              name="reference"
                              required
                              minLength={3}
                              maxLength={500}
                              placeholder="Pedido SOC ou documento de confirmação"
                            />
                          </label>
                          <Button disabled={busy} type="submit">
                            Salvar conferência
                          </Button>
                        </form>
                      </details>
                    )}
                  </td>
                  <td className="p-3">
                    {r.uploaded ? (
                      <Button variant="outline" onClick={() => void openDocument(r.id, r.fileName)}>
                        Abrir ASO
                      </Button>
                    ) : (
                      <label className="block text-sm">
                        <span className="block">Pendente de anexo</span>
                        <span>Anexar PDF</span>
                        <input
                          type="file"
                          accept=".pdf,application/pdf"
                          aria-label={`Anexar PDF de ${r.employee}`}
                          disabled={busy}
                          className="block max-w-56"
                          onChange={(e) => {
                            const files = Array.from(e.currentTarget.files || []);
                            e.currentTarget.value = "";
                            void uploadFiles(files, r);
                          }}
                        />
                      </label>
                    )}
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>
      {firstVia && (
        <AvpAsoComparison
          key={firstVia.id}
          first={firstVia}
          choices={comparisonChoices}
          onClose={() => setComparisonId("")}
          onOpenPdf={openDocument}
        />
      )}
      {!filtered.length && (
        <p className="p-5 text-slate-500">Nenhuma evidência encontrada nesta seleção.</p>
      )}
      <div className="flex items-center justify-between">
        <p>
          {filtered.length} registros · página {page} de{" "}
          {Math.max(1, Math.ceil(filtered.length / 50))}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Anterior
          </Button>
          <Button
            variant="outline"
            disabled={page * 50 >= filtered.length}
            onClick={() => setPage((p) => p + 1)}
          >
            Próxima
          </Button>
        </div>
      </div>
    </section>
  );
}
