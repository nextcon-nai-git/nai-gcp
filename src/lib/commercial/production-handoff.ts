import { z } from "zod/v3";
import { normalizeTaskStatus } from "@/types/kanban";

const documentId = z
  .string()
  .min(1)
  .max(350)
  .refine(
    (value) => value !== "." && value !== ".." && !value.includes("/") && !/^__.*__$/.test(value),
    "Identificador de proposta inválido."
  );
export const ProposalSourceSchema = z
  .object({ companyId: documentId, taskId: documentId })
  .strict();
export type ProposalSource = z.infer<typeof ProposalSourceSchema>;
export type CommercialProposal = {
  source: ProposalSource;
  title: string;
  companyName: string;
};

export function approvedForHandoff(task: {
  type?: unknown;
  status?: unknown;
  isDeleted?: unknown;
  deletedAt?: unknown;
}) {
  return (
    task.type === "comercial" &&
    !task.isDeleted &&
    !task.deletedAt &&
    typeof task.status === "string" &&
    ["approved", "implementation"].includes(normalizeTaskStatus(task.status))
  );
}

export function sameProposal(a: ProposalSource | undefined, b: ProposalSource) {
  return a?.companyId === b.companyId && a.taskId === b.taskId;
}
