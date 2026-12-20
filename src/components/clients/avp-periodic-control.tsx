"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { AVP_SOURCE } from "@/lib/avp-source-config";
import { formatBrlCents, isAvpCostAtLeast40 } from "@/lib/avp-costs";
import type {
  AvpPeriodicControl,
  AvpObservedPrice,
  PeriodicPerson,
} from "@/lib/avp-periodic-control";
import { ClinicContractDialog } from "./clinic-contract-dialog";
import { AvpPeriodicWork } from "./avp-periodic-work";
import { AVP_COST_BANDS, avpCostBand } from "@/lib/avp-evidence";
import {
  AVP_PERIODIC_INTERVAL_MS,
  AVP_PERIODIC_PROGRESS,
  periodicProgress,
} from "@/lib/avp-periodic-status";
import { AvpPeriodicMap } from "./avp-periodic-map";
import { AvpPeriodicSettings } from "./avp-periodic-settings";
import { AVP_WORKFLOW_UPDATED_EVENT } from "@/lib/avp-workflow-progress";

function Price({ price }: { price: AvpObservedPrice }) {
  const color = AVP_COST_BANDS[avpCostBand(price.cents)].className;
  return (
    <div className="space-y-1 border-b border-border py-2 last:border-0">
      <span className={`inline-block rounded px-2 py-1 text-xs font-bold ${color}`}>
        {price.cents === null ? "Sem preço unitário" : formatBrlCents(price.cents)}
      </span>
      <p className="text-xs">
        {price.current ? "Atual · " : "Histórico · "}
        {price.service} · {price.evidence}
      </p>
      <p className="text-xs text-muted-foreground">
        {price.date || "Data não informada"} · {price.reference} · {price.match}
      </p>
      {price.notes && <p className="text-xs text-muted-foreground">{price.notes}</p>}
    </div>
  );
}
const selectClass =
  "rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground";
const cellClass = "p-3 text-left align-top text-sm";

function campaignReview(p: PeriodicPerson) {
  const current = p.progress ?? periodicProgress(p.status, p.asoReceivedAt);
  const source =
    p.sourceProgress ??
    (p.sourceStatus != null ? periodicProgress(p.sourceStatus, p.asoReceivedAt) : current);
  const missingDate = source === "received" && !p.asoReceivedAt?.trim();
  const conflict = Boolean(p.progressConflict || p.sourceAppointmentConflict);
  return {
    current,
    source,
    missingDate,
    conflict,
    review: current !== source || conflict || missingDate || current === "unknown",
  };
}

function campaignTotals(people: PeriodicPerson[]) {
  const keys = [...Object.keys(AVP_PERIODIC_PROGRESS), "unknown"];
  const map = new Map(keys.map((k) => [k, { source: 0, current: 0 }]));
  let changed = 0,
    review = 0,
    conflicts = 0,
    missingDates = 0;
  for (const person of people) {
    const item = campaignReview(person);
    const from = map.get(item.source);
    const to = map.get(item.current);
    if (from) from.source++;
    if (to) to.current++;
    if (item.source !== item.current) changed++;
    if (item.review) review++;
    if (item.conflict) conflicts++;
    if (item.missingDate) missingDates++;
  }
  return { map, changed, review, conflicts, missingDates };
}

export function AvpPeriodicControlPanel({ onOpenCosts }: { onOpenCosts?: () => void } = {}) {
  const { user } = useUser();
  const [snapshot, setSnapshot] = useState<{ owner: string; data: AvpPeriodicControl } | null>(
    null
  );
  const data = snapshot?.owner === user?.uid ? (snapshot?.data ?? null) : null;
  const identity = useRef(user?.uid);
  const generation = useRef(0);
  useLayoutEffect(() => {
    identity.current = user?.uid;
    generation.current++;
  }, [user?.uid]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("");
  const [view, setView] = useState("map");
  const [expandedCities, setExpandedCities] = useState<Set<string>>(new Set());
  const [coverage, setCoverage] = useState("all");
  const [priceFilter, setPriceFilter] = useState("all");
  const [peopleFilter, setPeopleFilter] = useState("all");
  const [progressFilter, setProgressFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [contract, setContract] = useState<{ owner: string; clinicId: string | null } | null>(null);
  const load = useCallback(
    async (signal?: AbortSignal, force = false) => {
      if (!user || typeof user.getIdToken !== "function") return;
      const request = ++generation.current;
      const isCurrent = () =>
        !signal?.aborted && identity.current === user.uid && generation.current === request;
      setLoading(true);
      setError("");
      try {
        const token = await user.getIdToken();
        if (!isCurrent()) return;
        const response = await fetch(
          `/api/clients/grupo-avp/periodic-control${force ? "?force=1" : ""}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
            signal,
          }
        );
        const result = await response.json();
        if (!isCurrent()) return;
        if (response.status === 401 || response.status === 403) setSnapshot(null);
        if (!response.ok) throw new Error(result.error || "Falha na consulta.");
        setSnapshot({ owner: user.uid, data: result });
      } catch (e) {
        if (isCurrent()) setError(e instanceof Error ? e.message : "Falha na consulta.");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    },
    [user]
  );
  useEffect(() => {
    setSnapshot(null);
    setError("");
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => void load(controller.signal), AVP_PERIODIC_INTERVAL_MS);
    const visible = () => {
      if (document.visibilityState === "visible") void load(controller.signal);
    };
    const workflowUpdated = (event: Event) => {
      if ((event as CustomEvent<{ uid?: string }>).detail?.uid === user?.uid && user)
        void load(controller.signal);
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener(AVP_WORKFLOW_UPDATED_EVENT, workflowUpdated);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener(AVP_WORKFLOW_UPDATED_EVENT, workflowUpdated);
    };
  }, [load, user]);
  useEffect(() => setPage(0), [city, search, peopleFilter, progressFilter]);
  const matches = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .includes(
        search
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
      );
  const cities = (data?.cities || []).filter(
    (c) =>
      (!city || c.key === city) &&
      matches(`${c.city} ${c.uf}`) &&
      (coverage !== "missing" || c.contracted === 0) &&
      (coverage !== "covered" || c.contracted > 0) &&
      (coverage !== "expensive" || c.above40 > 0)
  );
  const clinics = (data?.clinics || []).filter(
    (c) =>
      (!city || c.cityKey === city) &&
      matches(`${c.name} ${c.cnpj} ${c.city} ${c.uf}`) &&
      (priceFilter !== "above40" || c.prices.some((p) => isAvpCostAtLeast40(p.cents))) &&
      (priceFilter !== "missing" || !c.prices.some((p) => p.clinical && p.cents !== null))
  );
  const campaign = useMemo(() => campaignTotals(data?.people ?? []), [data]);
  const people = (data?.people || []).filter(
    (p) =>
      (!city || p.cityKey === city) &&
      matches(`${p.name} ${p.city} ${p.unit}`) &&
      (peopleFilter === "all" || p.classification === peopleFilter) &&
      (progressFilter === "all" ||
        (progressFilter === "reconcile"
          ? campaignReview(p).review
          : (p.progress || periodicProgress(p.status)) === progressFilter))
  );
  const selectedCity = useMemo(() => data?.cities.find((c) => c.key === city), [data, city]);
  const exportCities = () => {
    const escape = (v: unknown) =>
      '"' +
      String(v ?? "")
        .replace(/^(?=\s*[=+@-])/, "'")
        .replace(/"/g, '""') +
      '"';
    const rows = [
      [
        "Cidade",
        "UF",
        "Pessoas únicas",
        "Cancelados",
        "Conferir convocação",
        "Sem ressalva na fonte",
        "Clínicas com contrato informado",
        "Menor ASO observado R$",
        "Clínicas com algum serviço de R$ 40 ou mais",
        "Próxima ação",
      ],
      ...cities.map((c) => [
        c.city,
        c.uf,
        c.total,
        c.cancelled,
        c.review,
        c.listed,
        c.contracted,
        c.minClinicalCents === null ? "" : (c.minClinicalCents / 100).toFixed(2).replace(".", ","),
        c.above40,
        c.action,
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob(["\ufeff" + rows.map((r) => r.map(escape).join(";")).join("\r\n")], {
        type: "text/csv;charset=utf-8",
      })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "AVP_Cobertura_Credenciamento.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="space-y-5" aria-label="Periódicos e rede AVP">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-2xl font-bold">Periódicos e rede AVP</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void load(undefined, true)} disabled={loading}>
            {loading ? "Consultando..." : "Atualizar controle"}
          </Button>
          {onOpenCosts && (
            <Button variant="outline" onClick={onOpenCosts}>
              Mapa de custos
            </Button>
          )}
          {data?.sources ? (
            <>
              <Button variant="outline" asChild>
                <a href={data.sources.campaignUrl} target="_blank" rel="noreferrer">
                  Campanha
                </a>
              </Button>
              <Button variant="outline" asChild>
                <a href={data.sources.accreditationUrl} target="_blank" rel="noreferrer">
                  Credenciamento
                </a>
              </Button>
            </>
          ) : (
            <Button variant="outline" asChild>
              <a
                href={`https://docs.google.com/spreadsheets/d/${AVP_SOURCE.spreadsheetId}/edit`}
                target="_blank"
                rel="noreferrer"
              >
                Abrir planilha
              </a>
            </Button>
          )}
        </div>
      </div>
      <AvpPeriodicSettings onSaved={() => void load()} />
      {data?.sync?.error && (
        <p role="alert" className="rounded border border-destructive p-3 text-sm">
          {data.sync.error}
        </p>
      )}
      {error && (
        <div role="alert" className="rounded border border-destructive p-4">
          <p>{error}</p>
          {data && <p className="text-sm">Exibindo os dados da última consulta bem-sucedida.</p>}
        </div>
      )}
      {!data && (
        <p role="status">{loading ? "Carregando periódicos..." : "Aguardando acesso aos dados."}</p>
      )}
      {data && (
        <>
          <p className="text-xs text-muted-foreground">
            Consulta: {new Date(data.checkedAt).toLocaleString("pt-BR")} · {data.summary.sourceRows}{" "}
            linhas · {data.summary.duplicates} repetições · {data.people.length} vínculos
            consolidados.{" "}
            {data.sync &&
              `Próxima consulta a partir de ${new Date(data.sync.nextCheckAt).toLocaleTimeString("pt-BR")}.`}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              ["Pessoas únicas", data.summary.uniquePeople],
              ["Validar convocação", data.summary.review],
              ["Cancelados na fonte", data.summary.cancelled],
              ["Cidades sem contrato informado", data.summary.uncovered],
              ["Clínicas com serviço de R$ 40 ou mais", data.summary.above40],
            ].map(([label, value]) => (
              <Card className="p-4" key={label}>
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-2xl font-bold">{value}</p>
              </Card>
            ))}
          </div>
          <details className="rounded-xl border bg-card p-4 text-sm">
            <summary className="cursor-pointer font-semibold">
              Comparar campanha e operação · {campaign.review} vínculos para conferir
            </summary>
            <p className="my-2 text-xs text-muted-foreground">
              Campanha inteira, antes dos filtros. Uma pessoa pode ter mais de um vínculo. Os totais
              agrupam linhas da planilha por vínculo.
            </p>
            <table className="w-full max-w-xl text-right">
              <thead>
                <tr>
                  <th className="text-left">Etapa</th>
                  <th>Planilha</th>
                  <th>NAI</th>
                </tr>
              </thead>
              <tbody>
                {[...campaign.map].map(([key, counts]) => (
                  <tr key={key} className="border-t">
                    <th className="py-1 text-left font-normal">
                      {key === "unknown"
                        ? "Status a conferir"
                        : AVP_PERIODIC_PROGRESS[key as keyof typeof AVP_PERIODIC_PROGRESS].label}
                    </th>
                    <td>{counts.source}</td>
                    <td>{counts.current}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="my-2">
              Etapa diferente da fonte: {campaign.changed} · Conflitos: {campaign.conflicts} ·
              Recebidos sem data na fonte: {campaign.missingDates}.
            </p>
            <p className="mb-3 text-xs text-muted-foreground">
              A conferência inclui também os status desconhecidos. Um vínculo pode ter mais de um
              alerta.
            </p>
            <Button
              variant="outline"
              disabled={!campaign.review}
              onClick={() => {
                setSearch("");
                setCity("");
                setPeopleFilter("all");
                setProgressFilter("reconcile");
                setView("people");
                setPage(0);
              }}
            >
              Ver vínculos para conferir
            </Button>
          </details>
          <div className="flex flex-wrap gap-2">
            {[
              ["map", "Mapa de periódicos"],
              ["city-cards", "Cards por cidade"],
              ["cities", "Cobertura por cidade"],
              ["clinics", "Clínicas e valores"],
              ["people", "Lista de periódicos"],
              ["work", "Fila de trabalho"],
            ].map(([value, label]) => (
              <Button
                key={value}
                variant={view === value ? "default" : "outline"}
                onClick={() => setView(value)}
              >
                {label}
              </Button>
            ))}
            <Button
              variant="outline"
              onClick={() => setContract({ owner: user!.uid, clinicId: null })}
            >
              Modelo de contrato
            </Button>
          </div>
          <div className="flex flex-wrap gap-3">
            <Input
              aria-label="Buscar no controle de periódicos"
              placeholder="Buscar cidade, clínica, CNPJ ou colaborador..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-md"
            />
            <select
              aria-label="Cidade da campanha"
              className={selectClass}
              value={city}
              onChange={(e) => setCity(e.target.value)}
            >
              <option value="">Todas as cidades</option>
              {data.cities.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.city || "Local a confirmar"}/{c.uf || "UF a confirmar"} ({c.total})
                </option>
              ))}
            </select>
          </div>
          {selectedCity && (
            <p className="text-sm">
              <strong>
                {selectedCity.city}/{selectedCity.uf}:
              </strong>{" "}
              {selectedCity.total} vínculos · {selectedCity.cancelled} canceladas ·{" "}
              {selectedCity.review} para conferência · {selectedCity.action}.
            </p>
          )}
          {(view === "map" || view === "people") && (
            <select
              aria-label="Status do periódico"
              className={selectClass}
              value={progressFilter}
              onChange={(e) => setProgressFilter(e.target.value)}
            >
              <option value="all">Todos os status</option>
              {Object.entries(AVP_PERIODIC_PROGRESS).map(([value, item]) => (
                <option key={value} value={value}>
                  {item.label}
                </option>
              ))}
              <option value="unknown">Status a conferir</option>
              <option value="reconcile">Diferenças e pendências da campanha</option>
            </select>
          )}
          {view === "map" && (
            <AvpPeriodicMap
              people={people}
              onSelect={(key, progress) => {
                setCity(key);
                setProgressFilter(progress);
                setView("people");
              }}
            />
          )}
          {view === "city-cards" && (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {cities.map((c) => {
                const cityPeople = (data.people || []).filter((p) => p.cityKey === c.key);
                const expanded = expandedCities.has(c.key);
                const progress = cityPeople.reduce<Record<string, number>>((acc, person) => {
                  const key = person.progress || periodicProgress(person.status);
                  acc[key] = (acc[key] || 0) + 1;
                  return acc;
                }, {});
                const needsClinic =
                  c.contracted === 0
                    ? cityPeople.filter((p) => p.classification !== "cancelled").length
                    : 0;
                const scheduled = progress.scheduled || 0;
                const received = progress.received || 0;
                const pending = progress.pending || 0;
                return (
                  <Card key={c.key} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <button
                          type="button"
                          className="font-bold underline text-left"
                          aria-expanded={expanded}
                          onClick={() =>
                            setExpandedCities((current) => {
                              const next = new Set(current);
                              if (next.has(c.key)) next.delete(c.key);
                              else next.add(c.key);
                              return next;
                            })
                          }
                        >
                          {c.city || "Local a confirmar"}/{c.uf || "UF a confirmar"}
                        </button>
                        <p className="text-xs text-muted-foreground">
                          {c.total} colaboradores · {c.contracted} clínica(s) com contrato informado
                        </p>
                      </div>
                      <span className="rounded bg-muted px-2 py-1 text-xs font-bold">
                        {c.minClinicalCents === null
                          ? "Preço a confirmar"
                          : formatBrlCents(c.minClinicalCents)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      {needsClinic > 0 && (
                        <span className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1">
                          Sem clínica: {needsClinic}
                        </span>
                      )}
                      {pending > 0 && (
                        <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1">
                          Não iniciados: {pending}
                        </span>
                      )}
                      {scheduled > 0 && (
                        <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1">
                          Agendados: {scheduled}
                        </span>
                      )}
                      {received > 0 && (
                        <span className="rounded border border-blue-500/30 bg-blue-500/10 px-2 py-1">
                          ASOs recebidos: {received}
                        </span>
                      )}
                      {(progress.cancelled || 0) > 0 && (
                        <span className="rounded border px-2 py-1">
                          Cancelados/faltas: {progress.cancelled}
                        </span>
                      )}
                    </div>
                    <p className="text-xs">{c.action}</p>
                    {expanded && (
                      <div className="max-h-80 overflow-auto rounded border">
                        {cityPeople.map((p) => (
                          <button
                            type="button"
                            key={p.id}
                            className="block w-full border-b p-3 text-left last:border-0 hover:bg-muted/50"
                            onClick={() => {
                              setCity(c.key);
                              setSearch(p.name);
                              setView("people");
                            }}
                          >
                            <strong className="text-sm">{p.name}</strong>
                            <p className="text-xs text-muted-foreground">
                              {p.unit} · {p.status}
                            </p>
                            <p className="text-xs">{p.review || "Conferência não informada"}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
          {view === "cities" && (
            <>
              <div className="flex flex-wrap gap-3">
                <select
                  aria-label="Filtrar cobertura"
                  className={selectClass}
                  value={coverage}
                  onChange={(e) => setCoverage(e.target.value)}
                >
                  <option value="all">Toda a cobertura</option>
                  <option value="missing">Precisa credenciar</option>
                  <option value="covered">Tem contrato informado</option>
                  <option value="expensive">Algum serviço de R$ 40 ou mais</option>
                </select>
                <Button variant="outline" onClick={exportCities}>
                  Exportar cobertura CSV
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {cities.length} de {data.summary.cities} municípios
              </p>
              <div className="overflow-auto rounded border">
                <table className="w-full">
                  <thead className="bg-muted">
                    <tr>
                      {[
                        "Localidade",
                        "Pessoas / conferência",
                        "Rede local",
                        "ASO observado",
                        "Próxima ação",
                      ].map((h) => (
                        <th key={h} className={cellClass}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {cities.map((c) => (
                      <tr key={c.key} className="border-t">
                        <td className={cellClass}>
                          <button
                            className="font-bold underline"
                            onClick={() => {
                              setCity(c.key);
                              setView("clinics");
                              setSearch("");
                            }}
                          >
                            {c.city || "Local a confirmar"}/{c.uf || "UF a confirmar"}
                          </button>
                        </td>
                        <td className={cellClass}>
                          {c.total} pessoas
                          <br />
                          <span className="text-xs text-muted-foreground">
                            {c.review} conferir · {c.cancelled} canceladas
                          </span>
                        </td>
                        <td className={cellClass}>
                          {c.contracted
                            ? `${c.contracted} com contrato informado`
                            : "Sem contrato informado"}
                        </td>
                        <td className={cellClass}>
                          {c.minClinicalCents === null
                            ? "Preço a confirmar"
                            : formatBrlCents(c.minClinicalCents)}
                          <br />
                          <span className="text-xs text-muted-foreground">
                            {c.above40} clínica(s) com serviço de R$ 40 ou mais
                          </span>
                        </td>
                        <td className={cellClass}>{c.action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {view === "clinics" && (
            <>
              <select
                aria-label="Filtrar valores das clínicas"
                className={selectClass}
                value={priceFilter}
                onChange={(e) => setPriceFilter(e.target.value)}
              >
                <option value="all">Todos os valores</option>
                <option value="above40">Algum serviço de R$ 40 ou mais</option>
                <option value="missing">Sem preço de ASO clínico</option>
              </select>
              <p className="text-xs text-muted-foreground">
                Clínicas no filtro: {clinics.length}. Antes de agendar, confirme o preço específico
                do periódico e a disponibilidade.
              </p>
              <div className="overflow-auto rounded border">
                <table className="w-full">
                  <thead className="bg-muted">
                    <tr>
                      {["Clínica e local", "Cadastro / contato", "Valores observados"].map((h) => (
                        <th key={h} className={cellClass}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {clinics.map((c) => (
                      <tr key={c.id} className="border-t">
                        <td className={cellClass}>
                          <strong>{c.name}</strong>
                          <p className="text-xs text-muted-foreground">
                            {c.origin === "provider-list"
                              ? "Lista de prestadores"
                              : c.origin === "nai"
                                ? "Cadastro mestre NAI"
                                : "Histórico de valores AVP"}
                          </p>
                          <p>
                            {c.city || "Local a confirmar"}/{c.uf || "UF a confirmar"}
                          </p>
                          <p className="text-xs">CNPJ: {c.cnpj || "A confirmar"}</p>
                          <p className="text-xs">
                            {c.contractConflict
                              ? "Contrato divergente: conferir"
                              : c.contractReported
                                ? "Contrato ativo informado na lista"
                                : "Contrato não confirmado"}
                          </p>
                          <Button
                            className="mt-3"
                            size="sm"
                            variant="outline"
                            onClick={() => setContract({ owner: user!.uid, clinicId: c.id })}
                          >
                            Preparar contrato
                          </Button>
                        </td>
                        <td className={cellClass}>
                          {c.phones.join(" · ") || "Telefone a confirmar"}
                          <p>{c.emails.join(" · ")}</p>
                          {c.addresses.map((a) => (
                            <p className="text-xs text-muted-foreground" key={a}>
                              {a}
                            </p>
                          ))}
                          <p className="text-xs">
                            {c.naiRegistered
                              ? `Cadastro NAI localizado${c.naiActive ? " (ativo)" : " (inativo)"}`
                              : "Cadastro NAI não localizado para este CNPJ e município"}
                          </p>
                        </td>
                        <td className={cellClass}>
                          {c.prices.length ? (
                            c.prices.map((p, i) => <Price key={`${p.reference}-${i}`} price={p} />)
                          ) : (
                            <p>Solicite a cotação do periódico.</p>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!!data.unmatchedPrices.length && (
                <details className="rounded border p-4">
                  <summary className="cursor-pointer font-bold">
                    Preços históricos sem vínculo confirmado ({data.unmatchedPrices.length})
                  </summary>
                  <p className="text-sm text-muted-foreground">Todos os municípios.</p>
                  {data.unmatchedPrices
                    .filter(
                      (p) =>
                        matches(`${p.clinic} ${p.city} ${p.cnpj}`) &&
                        (priceFilter !== "above40" || isAvpCostAtLeast40(p.cents))
                    )
                    .map((p, i) => (
                      <div className="mt-3" key={`${p.reference}-${i}`}>
                        <strong className="text-sm">
                          {p.clinic} · {p.city || "Local a confirmar"}/{p.uf || "UF a confirmar"}
                        </strong>
                        <Price price={p} />
                      </div>
                    ))}
                </details>
              )}
            </>
          )}
          {view === "work" && <AvpPeriodicWork />}
          {view === "people" && (
            <>
              <select
                aria-label="Filtrar conferência dos periódicos"
                className={selectClass}
                value={peopleFilter}
                onChange={(e) => setPeopleFilter(e.target.value)}
              >
                <option value="all">Todos os vínculos</option>
                <option value="review">Validar convocação</option>
                <option value="listed">Sem ressalva de conferência na fonte</option>
                <option value="cancelled">Cancelados na fonte</option>
              </select>
              <p className="text-sm">Vínculos no filtro: {people.length}</p>
              <div className="overflow-auto rounded border">
                <table className="w-full">
                  <thead className="bg-muted">
                    <tr>
                      {["Colaborador / unidade", "Cidade", "Situação e conferência", "Contato"].map(
                        (h) => (
                          <th key={h} className={cellClass}>
                            {h}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {people.slice(page * 50, page * 50 + 50).map((p) => (
                      <tr key={p.id} className="border-t">
                        <td className={cellClass}>
                          <strong>{p.name}</strong>
                          <p className="text-xs">{p.unit}</p>
                          <p className="text-xs text-muted-foreground">
                            Admissão: {p.admission || "A conferir"}
                          </p>
                        </td>
                        <td className={cellClass}>
                          {p.city}/{p.uf}
                        </td>
                        <td className={cellClass}>
                          {p.status}
                          {p.progressSource === "workflow" && (
                            <p className="text-xs text-muted-foreground">Fonte: {p.sourceStatus}</p>
                          )}
                          {campaignReview(p).review && (
                            <p className="text-xs font-medium text-amber-900">
                              {campaignReview(p).missingDate &&
                                "Recebimento indicado sem data na planilha. "}
                              {p.sourceAppointmentConflict &&
                                "Agendamentos divergentes na planilha. "}
                              {p.sourceRows.length > 0 &&
                                p.duplicateRows === 0 &&
                                `Linha da fonte: ${p.sourceRows.join(", ")}`}
                            </p>
                          )}
                          {p.asoReceivedAt && (
                            <p className="text-xs">
                              Recebimento de ASO na fonte: {p.asoReceivedAt}
                            </p>
                          )}
                          <p className="text-xs">{p.review || "Conferência não informada"}</p>
                          {p.duplicateRows > 0 && (
                            <p className="text-xs font-bold">
                              {p.duplicateRows} repetição(ões) na fonte: revisar linhas{" "}
                              {p.sourceRows.join(", ")}
                            </p>
                          )}
                        </td>
                        <td className={cellClass}>
                          {p.phone || "Telefone não informado"}
                          <p className="text-xs">{p.email}</p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-3 items-center">
                <Button
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Anterior
                </Button>
                <span className="text-sm">
                  Página {page + 1} de {Math.max(1, Math.ceil(people.length / 50))}
                </span>
                <Button
                  variant="outline"
                  disabled={(page + 1) * 50 >= people.length}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Próxima
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {data &&
        contract &&
        contract.owner === user?.uid &&
        (contract.clinicId === null || data.clinics.some((c) => c.id === contract.clinicId)) && (
          <ClinicContractDialog
            key={`${user?.uid}-${contract.clinicId || "template"}`}
            clinic={data.clinics.find((c) => c.id === contract.clinicId) || null}
            onClose={() => setContract(null)}
          />
        )}
    </section>
  );
}
