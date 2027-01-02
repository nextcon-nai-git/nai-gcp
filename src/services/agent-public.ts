import "server-only";
import { z } from "zod/v3";
import { brazilToday } from "@/lib/financial/treasury";
import { publicTenders } from "./public-tenders";

export type AgentEvidence = { href: string; source: string; facts: string[]; partial?: boolean };
const href = "/comercial";
const price = (amount: number | undefined) =>
  typeof amount === "number" && Number.isFinite(amount) && amount > 0
    ? amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    : "não informado";
const clean = (text: string, limit: number) =>
  text
    .split(/\s+/)
    .map((word) => (word.includes("@") ? "[omitido]" : word))
    .join(" ")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[omitido]")

    .trim()
    .slice(0, limit);

export async function tenderEvidence(): Promise<AgentEvidence> {
  const result = await publicTenders();
  if (!result.sucesso)
    return { href, source: "PNCP e Compras.gov.br indisponíveis", facts: [], partial: true };
  const source =
    (result.fonte === "pncp" ? "PNCP" : "Compras.gov.br") +
    " · " +
    result.consultados +
    " publicações consultadas";
  const usable = result.oportunidades.filter((item) =>
    /^\d{14}-1-\d{1,9}\/\d{4}$/.test(item.numeroContratacao)
  );
  const facts = usable
    .slice(0, 10)
    .map((item) =>
      [
        item.numeroContratacao,
        clean(item.orgaoEntidade.razaoSocial, 60),
        clean(item.objetoCompra, 135),
        "estimativa " + price(item.valorTotalEstimado),
        "encerramento " +
          (item.dataEncerramento?.match(/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/)?.[0] ?? "a confirmar"),
      ].join(" · ")
    );
  return {
    href,
    source,
    partial: result.parcial || result.total > facts.length,
    facts: [
      `Editais de SST na amostra: ${result.total}. Exibidos com número de controle válido: ${facts.length}. Conferir retificações e prazos no portal.`,
      ...facts,
    ],
  };
}

const contract = z.object({
  numeroControlePNCP: z.string().regex(/^\d{14}-2-\d{1,9}\/\d{4}$/),
  tipoPessoa: z.literal("PJ"),
  nomeRazaoSocialFornecedor: z.string(),
  objetoContrato: z.string(),
  valorGlobal: z.number().optional().nullable(),
  dataVigenciaFim: z
    .string()
    .regex(/^\d{4}-\d\d-\d\d/)
    .optional()
    .nullable(),
});
const matcher =
  /\b(?:sst|pcmso|pgr|ltcat|medicina do trabalho|saude ocupacional|seguranca (?:do|no) trabalho|exames? ocupacion(?:al|ais)|ergonomia)\b/;
export async function marketEvidence(): Promise<AgentEvidence> {
  const now = Date.now();
  const start = brazilToday(new Date(now - 6 * 86400000)),
    end = brazilToday(new Date(now));
  const params = new URLSearchParams({
    dataInicial: start.replaceAll("-", ""),
    dataFinal: end.replaceAll("-", ""),
    pagina: "1",
    tamanhoPagina: "500",
  });
  const response = await fetch("https://pncp.gov.br/api/consulta/v1/contratos?" + params, {
    signal: AbortSignal.timeout(28000),
    redirect: "error",
    next: { revalidate: 3600 },
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("PNCP indisponível");
  const page =
    response.status === 204
      ? { data: [], totalPaginas: 0 }
      : z
          .object({ data: z.array(z.unknown()).max(500), totalPaginas: z.number().optional() })
          .parse(await response.json());
  const entries = new Map<string, string>();
  for (const raw of page.data) {
    const parsed = contract.safeParse(raw);
    if (!parsed.success) continue;
    const item = parsed.data;
    if (
      !matcher.test(
        item.objetoContrato
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
      )
    )
      continue;
    entries.set(
      item.numeroControlePNCP,
      [
        item.numeroControlePNCP,
        clean(item.nomeRazaoSocialFornecedor, 75),
        clean(item.objetoContrato, 135),
        "global " + price(item.valorGlobal ?? undefined),
        "fim " + (item.dataVigenciaFim?.slice(0, 10) ?? "a verificar"),
      ].join(" · ")
    );
  }
  return {
    href,
    source: `PNCP · contratos publicados de ${start} a ${end} · primeira página`,
    partial: (page.totalPaginas !== 1 && page.data.length > 0) || entries.size > 10,
    facts: [
      `Registros consultados: ${page.data.length}. Contratos de pessoa jurídica com termos de SST: ${entries.size}. Valores globais não equivalem a preços por exame.`,
      ...Array.from(entries.values()).slice(0, 10),
    ],
  };
}

const monitoredWorkflows = [
  "CI",
  "Security",
  "Firebase validation",
  "RD Conversas webhook tests",
  "Publicar serviço de auditoria SST",
] as const;
const workflow = z.object({
  name: z.enum(monitoredWorkflows),
  id: z.number().int().positive(),
  head_sha: z.string().regex(/^[0-9a-f]{40}$/),
  status: z.string(),
  conclusion: z.string().nullable(),
});
export async function developerEvidence(): Promise<AgentEvidence> {
  // Fixed public feed. No organization token, logs, actor names, branches or free-text commit messages.
  const response = await fetch(
    "https://api.github.com/repos/nextcon-nai-git/nai-gcp/actions/runs?branch=main&per_page=20",
    {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      next: { revalidate: 600 },
    }
  );
  if (!response.ok) throw new Error("Validações indisponíveis");
  const list = z
    .object({ workflow_runs: z.array(z.unknown()).max(20) })
    .parse(await response.json());
  const runs = new Map<string, string>();
  const statuses: Record<string, string> = {
    success: "sucesso",
    failure: "falha",
    timed_out: "tempo excedido",
    cancelled: "cancelado",
    skipped: "ignorado",
    in_progress: "em execução",
    queued: "na fila",
  };
  for (const raw of list.workflow_runs) {
    const parsed = workflow.safeParse(raw);
    if (!parsed.success) continue;
    const run = parsed.data;
    const key = run.conclusion ?? run.status;
    if (!runs.has(run.name))
      runs.set(
        run.name,
        `${run.name} · versão ${run.head_sha.slice(0, 8)} · execução ${run.id} · ${Object.hasOwn(statuses, key) ? statuses[key] : "sem conclusão confirmada"}`
      );
  }
  return {
    href: "/developer",
    source: "GitHub Actions · main · última execução encontrada por fluxo na amostra de 20",
    facts: Array.from(runs.values()),
    partial: runs.size < monitoredWorkflows.length,
  };
}
