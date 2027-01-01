import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { requireAuth } from "@/lib/auth/require-auth";
import { requirePgrAppCheck } from "@/lib/auth/require-pgr-app-check";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { badRequest, forbidden } from "@/lib/auth/errors";
import { limitedJson, privateFailure, privateHeaders } from "@/lib/http/private-api";
import { findOperationsAgent } from "@/lib/operations-agents";
import { agentVersion } from "@/services/operations-agent-model";
import {
  agentInput,
  runOperationsAgent,
  validateAgentRequest,
} from "@/services/operations-agent-run";
import { reserveRun } from "@/services/operations-agent-round";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    requireFinancialAccess(user);
    await requirePgrAppCheck(request);
    const parsed = agentInput.safeParse(await limitedJson(request, 1750000));
    if (!parsed.success) throw badRequest("Verifique o agente, a descrição e as imagens.");
    const input = parsed.data;
    const agent = findOperationsAgent(input.id);
    if (!agent) throw badRequest("Agente de gestão desconhecido.");
    validateAgentRequest(agent, input);
    const run = await reserveRun(user, agent, input);
    if (run.cached) return NextResponse.json({ report: run.cached }, { headers: privateHeaders });
    try {
      const report = await runOperationsAgent(agent, input, user, run.day, await run.reviews());
      const current = await requireAuth(request);
      requireFinancialAccess(current);
      if (
        current.uid !== user.uid ||
        current.role !== user.role ||
        current.tenantId !== user.tenantId
      )
        throw forbidden("O perfil mudou durante a consulta. Entre novamente.");
      await adminDb
        .collection("ai_audit_logs")
        .doc(report.traceId)
        .create({
          actorId: user.uid,
          flow: "operations/" + agent.id,
          promptVersion: agentVersion,
          model: report.model,
          startedAt: report.at,
          completedAt: new Date().toISOString(),
          outcome: report.status,
          mode: input.daily ? "daily" : input.round ? "round" : "individual",
          indicators: report.facts.length,
          frames: input.images.length,
        });
      await run.finish(report);
      return NextResponse.json({ report }, { headers: privateHeaders });
    } catch (error) {
      await run.finish().catch(() => undefined);
      throw error;
    }
  } catch (error) {
    return privateFailure(error);
  }
}
