"use client";

import { SstAnalysisLink } from "@/components/sst/analysis-link";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SocDashboard } from "./soc-dashboard";
import { SocOperations } from "./soc-operations";
import type { SocWebAccess } from "@/lib/integrations/soc-access";
import { SocSessionBoundary } from "./soc-session";
import { SocHttpError, useSocRequests, type SocRequest } from "./use-soc-requests";

type Resource = "companies" | "employees" | "asos" | "runs";
type Row = Record<string, string | number | null>;
type Configuration = {
  companyIds: string[];
  principalConfigured?: boolean;
  monitorSecretConfigured?: boolean;
  resources: Record<
    string,
    { configured: boolean; format: string; codeConfigured?: boolean; keyConfigured?: boolean }
  >;
  webAccess?: SocWebAccess;
};
const labels: Record<Resource, string> = {
  companies: "Empresas",
  employees: "Colaboradores",
  asos: "ASOs emitidos",
  runs: "Monitoramento",
};
const columns: Record<Resource, [string, string][]> = {
  companies: [
    ["id", "Código SOC"],
    ["name", "Empresa"],
    ["active", "Ativo"],
    ["integrationCode", "Código de integração"],
  ],
  employees: [
    ["id", "Código SOC"],
    ["name", "Colaborador"],
    ["registration", "Matrícula"],
    ["status", "Situação"],
    ["unit", "Unidade"],
    ["role", "Cargo"],
    ["review", "Conferência"],
  ],
  asos: [
    ["id", "Ficha"],
    ["employeeId", "Colaborador SOC"],
    ["name", "Nome"],
    ["type", "Tipo de ASO"],
    ["issuedAt", "Emissão"],
    ["recordDate", "Data da ficha"],
  ],
  runs: [
    ["startedAt", "Início"],
    ["source", "Origem"],
    ["resource", "Consulta"],
    ["companyId", "Empresa SOC"],
    ["status", "Resultado"],
    ["code", "Diagnóstico"],
    ["periodStart", "Emissão inicial"],
    ["periodEnd", "Emissão final"],
    ["records", "Registros"],
    ["needsReview", "Conferir"],
  ],
};
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const socCode = /^\d{1,20}$/;
function validDay(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

// The server authorizes every request. Mirror its limits before sending any employee codes.
function consultation(
  config: Configuration | null,
  resource: Resource,
  companyId: string,
  employeeIds: string,
  start: string,
  end: string
) {
  if (!config) return { issue: "Verifique a configuração da conexão antes de consultar." };
  const params = new URLSearchParams({ resource });
  if (resource === "runs") return { params };
  if (!config.companyIds.length)
    return {
      issue:
        "A conexão não tem empresas autorizadas. Peça ao administrador para conferir o escopo no servidor.",
    };
  if (config.resources[resource]?.configured !== true)
    return { issue: "Configuração pendente. Confira os requisitos em Conexão e escopo." };
  if (resource === "companies") return { params };
  if (!companyId || !config.companyIds.includes(companyId))
    return { issue: "Selecione uma empresa SOC autorizada." };
  params.set("companyId", companyId);
  if (resource === "employees") return { params };
  if (!validDay(start) || !validDay(end)) return { issue: "Preencha as duas datas de emissão." };
  if (end < start) return { issue: "A emissão final deve ser igual ou posterior à inicial." };
  if (Date.parse(end) - Date.parse(start) > 30 * 86400000)
    return { issue: "Escolha um intervalo de até 31 dias, contando as duas datas." };
  const codes = employeeIds.split(",").map((id) => id.trim());
  if (codes.some((code) => !socCode.test(code)))
    return { issue: "Informe códigos SOC de 1 a 20 dígitos, separados por vírgula." };
  const unique = [...new Set(codes)];
  if (unique.length > 50) return { issue: "Selecione no máximo 50 colaboradores por consulta." };
  params.set("start", start);
  params.set("end", end);
  params.set("employeeIds", unique.join(","));
  return { params, duplicates: codes.length - unique.length };
}

function ConnectionChecks({ config }: { config: Configuration }) {
  const count = config.companyIds.length;
  const pending = (["companies", "employees", "asos"] as const).flatMap((key) => {
    const item = config.resources[key];
    const missing = [
      item?.codeConfigured === false && "o código",
      item?.keyConfigured === false && "a chave",
    ].filter(Boolean);
    return missing.length ? [labels[key] + " · conferir " + missing.join(" e ")] : [];
  });
  return (
    <>
      <p>
        {count === 0
          ? "Nenhuma empresa autorizada"
          : count === 1
            ? "1 empresa autorizada"
            : count + " empresas autorizadas"}{" "}
        no servidor. A carteira do levantamento manual não amplia esse escopo automaticamente.
      </p>
      {config.principalConfigured === false && (
        <p>Confira a empresa principal da conexão no servidor.</p>
      )}
      {pending.length > 0 && (
        <div className="rounded-lg border border-amber-400/60 bg-amber-400/10 p-3">
          <h3 className="font-semibold">Pendências do Exporta Dados</h3>
          <ul className="ml-5 list-disc">
            {pending.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-2">
            A administração deve conferir os relatórios no SOC e atualizar a configuração protegida
            do servidor.
          </p>
        </div>
      )}
      {config.monitorSecretConfigured === false && (
        <p>
          Falta configurar a credencial do monitor no servidor. A equipe técnica deve conferir
          também o agendador das 7h de Brasília.
        </p>
      )}
      {config.monitorSecretConfigured === true && (
        <p>
          O servidor tem uma credencial para o monitor. A ativação do agendamento precisa ser
          confirmada no GitHub Actions.
        </p>
      )}
    </>
  );
}

function MonitorSummary({ rows }: { rows: Row[] }) {
  if (!rows.length)
    return (
      <p>
        Nenhuma consulta registrada no NAI. Confira a configuração do servidor e o histórico do
        agendador das 7h de Brasília.
      </p>
    );
  const scheduled = rows.filter((row) => row.source === "schedule");
  if (!scheduled.length)
    return (
      <p>
        Nenhuma consulta agendada entre os registros exibidos. O histórico mostra até 50 consultas
        de todas as origens.
      </p>
    );
  const success = scheduled.filter((row) => row.status === "success").length;
  const partial = scheduled.filter((row) => row.status === "partial").length;
  const failed = scheduled.filter((row) => row.status === "error").length;
  const unknown = scheduled.length - success - partial - failed;
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <h3 className="font-medium">
        {scheduled.length === 1
          ? "1 registro do agendador"
          : scheduled.length + " registros do agendador"}{" "}
        neste histórico
      </h3>
      <ul className="flex flex-wrap gap-3 text-sm">
        <li>Sucesso {success}</li>
        <li>Parcial {partial}</li>
        <li>Erro {failed}</li>
        {unknown > 0 && <li>Sem classificação {unknown}</li>}
      </ul>
      <p className="text-sm">
        Uma execução pode gerar vários registros. Confira empresa, período e diagnóstico para
        avaliar a cobertura dos lotes.
      </p>
    </div>
  );
}

export default function SocPage() {
  return (
    <SocSessionBoundary>
      <Session />
    </SocSessionBoundary>
  );
}
function Session() {
  const { user } = useUser();
  const startRequest = useSocRequests();
  const querying = useRef<SocRequest | null>(null);
  const [configReload, setConfigReload] = useState(0);
  const [connection, setConnection] = useState<{
    user: typeof user;
    revision: number;
    config: Configuration | null;
  } | null>(null);
  const configLoading = connection?.user !== user || connection?.revision !== configReload;
  const config = configLoading ? null : (connection?.config ?? null);
  const [resource, setResource] = useState<Resource>("employees");
  const [companyId, setCompanyId] = useState("");
  const [employeeIds, setEmployeeIds] = useState("");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [unitFilter, setUnitFilter] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!user) return;
    const request = startRequest();
    if (!request) return;
    (async () => {
      let fresh: Configuration | null = null;
      let failure = "";
      try {
        const data = await request.json<Configuration>("/api/integrations/soc", user);
        if (
          !Array.isArray(data.companyIds) ||
          data.companyIds.some((id) => typeof id !== "string" || !socCode.test(id)) ||
          !data.resources ||
          typeof data.resources !== "object" ||
          Array.isArray(data.resources) ||
          Object.values(data.resources).some((value) => typeof value?.configured !== "boolean")
        )
          throw new Error("Configuração SOC inválida. Verifique a conexão novamente.");
        fresh = data;
      } catch (e) {
        failure = e instanceof Error ? e.message : "Falha de configuração.";
      } finally {
        if (request.isCurrent()) {
          clear();
          setBusy(false);
          setEmployeeIds("");
          setVerified({});
          setError(failure);
          setCompanyId(fresh?.companyIds[0] || "");
          setConnection({ user, revision: configReload, config: fresh });
        }
        request.finish();
      }
    })();
    return () => {
      request.cancel();
      querying.current?.cancel();
      querying.current = null;
    };
  }, [user, configReload, startRequest]);

  function clear() {
    setUnitFilter("");
    setRows(null);
    setNotice("");
    setError("");
    setPage(0);
  }
  const { params, issue, duplicates } = consultation(
    config,
    resource,
    companyId,
    employeeIds,
    start,
    end
  );
  async function query() {
    if (!user || querying.current || !config || !params) return;
    const request = startRequest();
    if (!request) return;
    querying.current = request;
    clear();
    setBusy(true);
    setVerified((previous) => ({ ...previous, [resource]: "" }));
    try {
      const data = await request.json<{ data: Row[]; checkedAt: string; recorded: boolean }>(
        `/api/integrations/soc?${params}`,
        user
      );
      if (!request.isCurrent()) return;
      if (
        !Array.isArray(data.data) ||
        data.data.some(
          (row) =>
            !row ||
            typeof row !== "object" ||
            Array.isArray(row) ||
            columns[resource].some(
              ([key]) => row[key] != null && !["string", "number"].includes(typeof row[key])
            )
        ) ||
        (resource !== "runs" &&
          (typeof data.checkedAt !== "string" ||
            !Number.isFinite(Date.parse(data.checkedAt)) ||
            typeof data.recorded !== "boolean"))
      )
        throw new Error("Resposta do SOC inválida. Confira a conexão e tente novamente.");
      if (
        ((resource === "employees" || resource === "asos") &&
          data.data.some((row) => row.companyId !== companyId)) ||
        (resource === "companies" &&
          data.data.some(
            (row) => typeof row.id !== "string" || !config.companyIds.includes(row.id)
          ))
      )
        throw new Error(
          "O SOC retornou outra empresa. Confira o escopo antes de consultar novamente."
        );
      if (resource === "asos") {
        const requested = new Set(params.get("employeeIds")?.split(","));
        if (
          data.data.some(
            (row) => typeof row.employeeId !== "string" || !requested.has(row.employeeId)
          )
        )
          throw new Error(
            "O SOC retornou um colaborador fora do filtro. Confira os códigos antes de consultar novamente."
          );
      }
      setRows(data.data);
      if (resource !== "runs")
        setVerified((previous) => ({ ...previous, [resource]: data.checkedAt }));
      setNotice(
        resource === "runs"
          ? "Últimas 50 consultas registradas no NAI. Não inclui logs de outros integradores."
          : `Consulta respondida pelo SOC em ${new Date(data.checkedAt).toLocaleString("pt-BR")}. ${data.recorded ? "Resumo registrado." : "O resumo não pôde ser registrado no monitoramento."}`
      );
    } catch (e) {
      if (request.isCurrent()) {
        if (e instanceof SocHttpError && (e.status === 401 || e.status === 403)) {
          setConnection({ user, revision: configReload, config: null });
          setCompanyId("");
          setEmployeeIds("");
          setVerified({});
        }
        setError(e instanceof Error ? e.message : "Consulta não concluída.");
      }
    } finally {
      if (request.isCurrent()) {
        querying.current = null;
        setBusy(false);
      }
      request.finish();
    }
  }
  const units =
    resource === "employees"
      ? [
          ...new Map(
            (rows || []).filter((r) => r.unitId).map((r) => [String(r.unitId), String(r.unit)])
          ).entries(),
        ].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
      : [];
  const visibleRows =
    resource === "employees" && unitFilter
      ? (rows || []).filter((r) => String(r.unitId) === unitFilter)
      : rows || [];
  return (
    <main className="space-y-6 pb-16">
      <header className="space-y-2">
        <Link href="/integrations" className="text-sm underline">
          Integrações
        </Link>
        <h1 className="text-3xl font-semibold text-primary">Central SOC</h1>
        <SstAnalysisLink id="migracao" />
        <p className="text-muted-foreground">
          Acompanhe clientes ativos, relatórios e pendências verificadas da operação.
        </p>
      </header>
      {config && <SocOperations access={config.webAccess} />}
      <SocDashboard />
      <details className="space-y-6 rounded-lg border p-4">
        <summary className="cursor-pointer text-lg font-semibold">
          Consultas diretas e conexão SOC
        </summary>
        <Card>
          <CardHeader>
            <CardTitle>Conexão e escopo</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {config ? (
              Object.entries(config.resources).map(([key, value]) => (
                <p key={key}>
                  {labels[key as Resource]}:{" "}
                  <strong>
                    {verified[key]
                      ? `Resposta recebida neste acesso em ${new Date(verified[key]).toLocaleString("pt-BR")}`
                      : value.configured
                        ? "Credenciais configuradas · consulta real pendente"
                        : "Configuração pendente"}
                  </strong>
                </p>
              ))
            ) : (
              <p>{configLoading ? "Verificando configuração…" : "Configuração não confirmada."}</p>
            )}
            {config && <ConnectionChecks config={config} />}
            <p>A credencial de login no SOC é diferente da chave de cada Exporta Dados.</p>
            <Button
              variant="outline"
              disabled={configLoading || busy}
              onClick={() => {
                if (querying.current) return;
                setEmployeeIds("");
                clear();
                setConfigReload((value) => value + 1);
              }}
            >
              Verificar configuração
            </Button>
          </CardContent>
        </Card>
        <nav aria-label="Consultas SOC" className="flex flex-wrap gap-2">
          {Object.entries(labels).map(([key, label]) => (
            <Button
              disabled={busy || configLoading}
              key={key}
              variant={resource === key ? "default" : "outline"}
              onClick={() => {
                if (querying.current) return;
                setResource(key as Resource);
                clear();
              }}
            >
              {label}
            </Button>
          ))}
        </nav>
        <Card>
          <CardContent className="space-y-4 pt-6">
            <fieldset disabled={busy || !config} className="flex flex-wrap items-end gap-4">
              {["employees", "asos"].includes(resource) && (
                <label className="space-y-2 text-sm">
                  Empresa SOC
                  <select
                    className="block h-10 rounded-md border bg-background px-3"
                    value={companyId}
                    onChange={(e) => {
                      if (querying.current) return;
                      setCompanyId(e.target.value);
                      setEmployeeIds("");
                      setVerified((previous) => ({ ...previous, employees: "", asos: "" }));
                      clear();
                    }}
                  >
                    <option value="">Selecione</option>
                    {config?.companyIds.map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {resource === "asos" && (
                <>
                  <label className="space-y-2 text-sm">
                    Códigos SOC dos colaboradores
                    <Input
                      value={config ? employeeIds : ""}
                      onChange={(e) => {
                        if (querying.current) return;
                        setEmployeeIds(e.target.value);
                        setVerified((previous) => ({ ...previous, asos: "" }));
                        clear();
                      }}
                      placeholder="Códigos separados por vírgula"
                    />
                  </label>
                  <label className="space-y-2 text-sm">
                    Emissão inicial
                    <Input
                      type="date"
                      value={start}
                      onChange={(e) => {
                        if (querying.current) return;
                        setStart(e.target.value);
                        setVerified((previous) => ({ ...previous, asos: "" }));
                        clear();
                      }}
                    />
                  </label>
                  <label className="space-y-2 text-sm">
                    Emissão final
                    <Input
                      type="date"
                      value={end}
                      onChange={(e) => {
                        if (querying.current) return;
                        setEnd(e.target.value);
                        setVerified((previous) => ({ ...previous, asos: "" }));
                        clear();
                      }}
                    />
                  </label>
                </>
              )}
              <Button disabled={!user || !params || busy || configLoading} onClick={query}>
                {busy
                  ? "Consultando…"
                  : resource === "runs"
                    ? "Atualizar monitoramento"
                    : "Consultar SOC"}
              </Button>
            </fieldset>
            {!configLoading && issue && (
              <p role="status" className="text-sm text-amber-900">
                {issue}
              </p>
            )}
            {!!duplicates && (
              <p role="status" className="text-sm text-muted-foreground">
                Códigos repetidos serão consultados uma única vez.
              </p>
            )}
            {resource === "employees" && (
              <p className="text-sm text-muted-foreground">
                Matrículas ausentes ou repetidas são indícios para conferência individual. RG não
                consta neste relatório. Os dados do SOC não comprovam a situação atual no RM.
              </p>
            )}
            {resource === "asos" && (
              <p className="text-sm text-muted-foreground">
                Até 50 colaboradores e 31 dias por consulta. Tipos: 1 Admissional · 2 Periódico · 3
                Retorno · 4 Mudança de função · 5 Demissional · 6 Monitoração. Esta consulta mostra
                ASOs emitidos; a fila de agendamentos do AVP é independente.
              </p>
            )}
            {resource === "runs" && (
              <p className="text-sm text-muted-foreground">
                O agendador, quando habilitado, consulta empresas autorizadas confirmadas como
                ativas e ASOs emitidos nos últimos 31 dias, em lotes. Este relatório não comprova
                vencimentos nem paralisações. Falhas e cobertura parcial precisam ser conferidas no
                histórico; credenciais configuradas não confirmam uma execução.
              </p>
            )}
          </CardContent>
        </Card>
        {!configLoading && error && (
          <p role="alert" className="rounded-lg border border-destructive p-4 text-destructive">
            {error}
          </p>
        )}
        {!configLoading && notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        {config && resource === "runs" && rows !== null && <MonitorSummary rows={rows} />}
        {config && rows !== null && (resource !== "runs" || rows.length > 0) && (
          <section className="space-y-3">
            <p className="text-sm">
              {visibleRows.length} registros exibidos de {rows.length} consultados.
            </p>
            {resource === "employees" && units.length > 0 && (
              <label className="block space-y-2 text-sm">
                Unidade SOC
                <select
                  className="block h-10 max-w-full rounded-md border bg-background px-3"
                  value={unitFilter}
                  onChange={(e) => {
                    setUnitFilter(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">Todas as unidades ({units.length})</option>
                  {units.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name} · código {id}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted">
                  <tr>
                    {columns[resource].map(([key, label]) => (
                      <th key={key} className="p-3">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.slice(page * 50, (page + 1) * 50).map((row, i) => (
                    <tr key={i} className="border-t">
                      {columns[resource].map(([key]) => (
                        <td className="p-3" key={key}>
                          {row[key] ?? "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {visibleRows.length > 50 && (
              <div className="flex items-center gap-3">
                <Button
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Anterior
                </Button>
                <span>
                  Página {page + 1} de {Math.ceil(visibleRows.length / 50)}
                </span>
                <Button
                  variant="outline"
                  disabled={(page + 1) * 50 >= visibleRows.length}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Próxima
                </Button>
              </div>
            )}
          </section>
        )}
        <Card>
          <CardHeader>
            <CardTitle>Conferência com RM</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              Para corrigir RG ou matrícula, confirme empresa, vínculo e código de integração no RM;
              compare com o cadastro SOC; registre o valor correto e a evidência; corrija um
              registro; confira o retorno da próxima carga.
            </p>
            <p>
              Não apague a matrícula usada como identificador do vínculo. O saneamento e a escrita
              no RM/SOC dependem do contrato de integração e ainda não estão habilitados nesta
              central.
            </p>
          </CardContent>
        </Card>
      </details>
    </main>
  );
}
