import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase-admin";
import type { AuthContext } from "@/lib/auth/auth-context";
import { AuthError } from "@/lib/auth/errors";
import { brazilToday } from "@/lib/financial/treasury";
import { operationsAgents, type AgentReport, type OperationsAgent } from "@/lib/operations-agents";
import { agentVersion } from "./operations-agent-model";
import type { AgentRequest } from "./operations-agent-run";

// The existing workAssistantUsage tree is denied to browser clients by Firestore rules.
// Scope a single daily result per role, admin and agent. Personal questions and media are not cached.
export async function reserveRun(user: AuthContext, agent: OperationsAgent, input: AgentRequest) {
  const hash = (values: string[]) =>
    createHash("sha256").update(JSON.stringify(values)).digest("hex");
  const usage = adminDb.collection("workAssistantUsage");
  const quota = usage.doc("agent-limits-" + hash([user.uid]));
  const daily = usage
    .doc("agent-round-" + hash([user.uid, user.role, user.tenantId || ""]))
    .collection("results");
  const ref = daily.doc(agent.id);
  const grouped = input.daily || input.round;
  const key = randomUUID();
  const now = Date.now();
  const day = brazilToday(new Date(now));
  const cached = await adminDb.runTransaction(async (tx) => {
    const entry = grouped ? (await tx.get(ref)).data() : undefined;
    if (grouped && entry?.leaseUntil > now)
      throw new AuthError(
        "Este agente já está processando a rodada. Consulte novamente em instantes.",
        409
      );
    if (
      input.daily &&
      entry?.day === day &&
      entry.version === agentVersion &&
      entry.report?.id === agent.id
    )
      return entry.report as AgentReport;
    const current = (await tx.get(quota)).data();
    const window = current && now - current.start < 60000 ? current : { start: now, count: 0 };
    if (window.count >= 30)
      throw new AuthError("Limite de consultas atingido. Aguarde um minuto.", 429);
    tx.set(quota, { start: window.start, count: window.count + 1 });
    if (grouped) tx.set(ref, { key, leaseUntil: now + 120000 }, { merge: true });
    return null;
  });
  async function reviews() {
    if (!grouped || !["auditor-qualidade", "diretor-executivo"].includes(agent.id)) return [];
    const prior = operationsAgents
      .slice(0, operationsAgents.indexOf(agent))
      .filter((row) => row.auto);
    const snapshots = await adminDb.getAll(...prior.map((row) => daily.doc(row.id)));
    return snapshots.flatMap((snapshot, i) => {
      const data = snapshot.data();
      if (
        !data ||
        data.day !== day ||
        data.version !== agentVersion ||
        data.leaseUntil ||
        data.report?.id !== prior[i].id
      )
        return [];
      const report: AgentReport = data.report;
      return [
        JSON.stringify({
          agent: prior[i].name,
          at: report.at,
          status: report.status,
          indicators: report.facts.slice(0, 3),
          draft: report.summary.slice(0, 500),
          gap: report.gaps[0],
        }).slice(0, 1500),
      ];
    });
  }
  async function finish(report?: AgentReport) {
    if (!grouped || cached) return;
    await adminDb.runTransaction(async (tx) => {
      if ((await tx.get(ref)).data()?.key !== key) return;
      if (report) tx.set(ref, { day, version: agentVersion, report });
      else tx.set(ref, { leaseUntil: 0, key: "" }, { merge: true });
    });
  }
  return { day, cached, reviews, finish };
}
