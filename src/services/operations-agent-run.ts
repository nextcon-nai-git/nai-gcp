import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod/v3";
import { AuthError, badRequest } from "@/lib/auth/errors";
import type { AuthContext } from "@/lib/auth/auth-context";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { operationsAgents, type AgentReport, type OperationsAgent } from "@/lib/operations-agents";
import { financeEvidence } from "./agent-finance";
import { operationsEvidence } from "./agent-operations";
import { inspectionEvidence } from "./agent-inspections";
import {
  tenderEvidence,
  marketEvidence,
  developerEvidence,
  type AgentEvidence,
} from "./agent-public";
import { draftReport, reviewerFor } from "./operations-agent-model";

export const agentInput = z
  .object({
    id: z.string().min(1).max(50),
    context: z.string().trim().max(8000).default(""),
    images: z
      .array(
        z
          .string()
          .max(546200)
          .regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$/)
      )
      .max(3)
      .default([]),
    mediaAuthorized: z.boolean().default(false),
    daily: z.boolean().default(false),
    round: z.boolean().default(false),
  })
  .strict();
export type AgentRequest = z.infer<typeof agentInput>;

export function validateAgentRequest(agent: OperationsAgent, input: AgentRequest) {
  if (
    (input.daily && input.round) ||
    ((input.daily || input.round) &&
      (!agent.auto || input.images.length || input.context || input.mediaAuthorized))
  )
    throw badRequest("A rodada aceita somente consultas diretas às fontes.");
  if (input.images.length && (!agent.visual || !input.mediaAuthorized))
    throw badRequest("Envie imagens autorizadas apenas a agentes de inspeção.");
  if (
    /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|@|-----BEGIN [^\n]*PRIVATE KEY|\bBearer\s+\S+/i.test(
      input.context
    )
  )
    throw badRequest("Remova dados pessoais, contatos e credenciais antes de consultar.");
}

async function prepareFrames(images: string[]) {
  const prepared: string[] = [];
  for (const image of images) {
    const bytes = Buffer.from(image.slice(image.indexOf(",") + 1), "base64");
    if (bytes.length > 400 * 1024) throw badRequest("Cada imagem deve ter no máximo 400 KB.");
    try {
      const reader = sharp(bytes, { limitInputPixels: 4096000, failOn: "warning" });
      const meta = await reader.metadata();
      if (meta.format !== "jpeg" || !meta.width || !meta.height) throw new Error();
      // Decode and re-encode: no original EXIF, GPS tags, filenames or extra payloads reach the model.
      const clean = await reader
        .rotate()
        .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();
      prepared.push("data:image/jpeg;base64," + clean.toString("base64"));
    } catch {
      throw badRequest("Quadro JPEG inválido ou acima de 4 megapixels.");
    }
  }
  return prepared;
}

async function readEvidence(agent: OperationsAgent, user: AuthContext): Promise<AgentEvidence> {
  if (agent.priority === 1) return financeEvidence(agent.id, user);
  if (agent.visual) return inspectionEvidence(agent.id, user);
  if (agent.id === "licitacoes") return tenderEvidence();
  if (agent.id === "inteligencia-competitiva") return marketEvidence();
  if (agent.id === "desenvolvedor") return developerEvidence();
  if (agent.id === "cacador-clientes") {
    const [crm, tenders] = await Promise.allSettled([
      operationsEvidence(agent.id, user),
      tenderEvidence(),
    ]);
    if (crm.status === "rejected" && crm.reason instanceof AuthError) throw crm.reason;
    const results = [crm, tenders].flatMap((entry) =>
      entry.status === "fulfilled" ? [entry.value] : []
    );
    if (!results.length) throw new Error("Fontes indisponíveis");
    return {
      facts: results.flatMap((row) => row.facts),
      href: "/comercial",
      source:
        results.map((row) => row.source).join(" + ") +
        (results.length === 1 ? " · uma fonte indisponível" : ""),
      partial: results.length < 2 || results.some((row) => row.partial),
    };
  }
  return operationsEvidence(agent.id, user);
}

export async function runOperationsAgent(
  agent: OperationsAgent,
  input: AgentRequest,
  user: AuthContext,
  day: string,
  reviews: string[] = []
): Promise<AgentReport> {
  requireFinancialAccess(user);
  validateAgentRequest(agent, input);
  const images = await prepareFrames(input.images);
  let evidence: AgentEvidence;
  const gaps: string[] = [];
  // A local inspection must not be mixed with unrelated corporate statistics.
  if (agent.visual && (images.length || input.context)) {
    evidence = {
      facts: [],
      source: images.length
        ? `Quadros autorizados nesta consulta: ${images.length}`
        : "Relato sem imagem",
      href: agent.href,
    };
  } else {
    try {
      evidence = await readEvidence(agent, user);
    } catch (error) {
      if (error instanceof AuthError && error.status !== 403) throw error;
      const reason =
        error instanceof AuthError
          ? "Seu perfil não permite consultar esta fonte."
          : "A fonte não respondeu com dados válidos. Tente novamente.";
      evidence = { source: agent.name + " · fonte indisponível", facts: [], href: agent.href };
      gaps.push(reason);
    }
    if (input.context) evidence.source += " + relato fornecido";
  }
  if (evidence.partial)
    gaps.push(
      "Cobertura parcial ou dados que precisam de atualização. Confira o recorte da fonte."
    );
  if (
    (input.daily || input.round) &&
    ["auditor-qualidade", "diretor-executivo"].includes(agent.id)
  ) {
    const expected = operationsAgents
      .slice(0, operationsAgents.indexOf(agent))
      .filter((a) => a.auto).length;
    if (reviews.length < expected) {
      gaps.push(
        `Rodada incompleta. Disponíveis ${reviews.length} de ${expected} relatórios anteriores de hoje. Confira as ausências e os horários.`
      );
      evidence.partial = true;
    }
    if (!evidence.facts.length && reviews.length) {
      gaps.push(
        "Sem indicadores diretos da fonte deste agente. A revisão usa apenas os relatórios disponíveis."
      );
      evidence.partial = true;
    }
  }
  if (reviews.length) {
    evidence.source += " + relatórios da rodada de hoje";
    evidence.facts.push(
      `Relatórios anteriores disponíveis hoje: ${reviews.length}. Consultas individuais ficam fora da rodada.`
    );
  }
  const base = {
    id: agent.id,
    at: new Date().toISOString(),
    source: evidence.source,
    href: evidence.href,
    facts: evidence.facts,
    reviewer: reviewerFor(agent),
    traceId: randomUUID(),
  };
  if (!evidence.facts.length && !input.context && !images.length) {
    return {
      ...base,
      status: "pendente",
      summary: "Evidência insuficiente para analisar este recorte.",
      actions: [agent.hint],
      gaps: gaps.length ? gaps : ["Sem registros utilizáveis na fonte consultada."],
      model: "Sem chamada de IA",
    };
  }
  const { draft, model, failure } = await draftReport(
    agent,
    evidence,
    input.context,
    images,
    reviews,
    day
  );
  if (!draft) {
    return {
      ...base,
      model,
      status: evidence.facts.length ? "parcial" : "pendente",
      summary: evidence.facts.length
        ? "Consulta direta concluída. A interpretação por IA ficou pendente."
        : "Não foi possível analisar o material enviado.",
      actions: ["Confira a fonte original e repita a consulta após a correção."],
      gaps: [...gaps, failure ?? "Resposta indisponível."],
    };
  }
  return {
    ...base,
    model,
    status: gaps.length || draft.gaps.length ? "parcial" : "analisado",
    summary: draft.summary,
    actions: draft.actions,
    gaps: [...gaps, ...draft.gaps],
  };
}
