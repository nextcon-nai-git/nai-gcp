export type Status =
  | "prospecting"
  | "to_review"
  | "sent"
  | "approved"
  | "implementation"
  | "started"
  | "todo"
  | "doing"
  | "review"
  | "done"
  | "archived";
export type Priority = "low" | "medium" | "high" | "critical";
export type TaskType =
  | "pgr"
  | "pcmso"
  | "ltcat"
  | "aso"
  | "pericia_medica"
  | "aep"
  | "aet"
  | "ergonomia"
  | "treinamento"
  | "vistoria"
  | "esocial"
  | "comercial"
  | "rnc"
  | "ambiental";

export interface SSTTask {
  id: string;
  title: string;
  company: string;
  status: Status;
  priority: Priority;
  type: TaskType;
  dueDate?: Date;
  assigneeAvatar?: string;
}

export const COMMERCIAL_COLUMNS: { id: Status; title: string; color: string }[] = [
  { id: "prospecting", title: "Prospecção", color: "bg-teal-50" },
  { id: "to_review", title: "Propostas a Revisar", color: "bg-orange-50" },
  { id: "sent", title: "Propostas Enviadas", color: "bg-blue-50" },
  { id: "approved", title: "Propostas Aprovadas", color: "bg-emerald-50" },
  { id: "implementation", title: "Implantação Projeto", color: "bg-purple-50" },
];

export const OPERATIONAL_COLUMNS: { id: Status; title: string; color: string }[] = [
  { id: "started", title: "Triagem / Backlog", color: "bg-indigo-50" },
  { id: "todo", title: "Planejamento", color: "bg-slate-100" },
  { id: "doing", title: "Em Execução", color: "bg-blue-50" },
  { id: "review", title: "Revisão Técnica", color: "bg-yellow-50" },
  { id: "done", title: "Protocolado / Concluído", color: "bg-green-50" },
];

export const SGI_OPERATIONAL_COLUMNS: { id: Status; title: string; color: string }[] = [
  { id: "todo", title: "Planejamento", color: "bg-amber-500/10" },
  { id: "doing", title: "Execução", color: "bg-blue-500/10" },
  { id: "review", title: "Revisão / Eficácia", color: "bg-indigo-500/10" },
  { id: "done", title: "Concluído", color: "bg-emerald-500/10" },
];

export const KANBAN_COLUMNS = OPERATIONAL_COLUMNS; // Fonte canônica padrão

// Firestore filters by exact spelling before the application can normalize a card.
// Include the historical labels written by older boards as well as their IDs.
export const COMMERCIAL_STATUS_VALUES = [
  ...COMMERCIAL_COLUMNS.map(({ id }) => id),
  ...COMMERCIAL_COLUMNS.map(({ title }) => title),
  "propostas",
  "enviado",
  "aprovado",
  "implantacao",
  "implantação",
  "Implantação",
  "Implantacao",
  "IMPLANTAÇÃO",
  "IMPLANTACAO",
  "prospeccao",
  "prospecção",
  "Propostas",
  "Enviado",
  "Aprovado",
];

/** Unknown values must remain distinguishable from an actual planning task in reports. */
export function parseTaskStatus(rawStatus: unknown): Status | null {
  if (typeof rawStatus !== "string") return null;
  const clean = rawStatus
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ");

  switch (clean) {
    case "prospeccao":
    case "prospecting":
      return "prospecting";
    case "planejamento":
    case "todo":
    case "a_fazer":
      return "todo";
    case "em execucao":
    case "execucao":
    case "doing":
    case "em_andamento":
      return "doing";
    case "revisao tecnica":
    case "revisao / eficacia":
    case "revisao":
    case "review":
    case "efficacy_check":
      return "review";
    case "protocolado / concluido":
    case "concluido":
    case "done":
    case "finalizado":
    case "protocolado":
      return "done";
    case "propostas a revisar":
    case "propostas":
    case "to_review":
      return "to_review";
    case "propostas enviadas":
    case "sent":
    case "enviado":
      return "sent";
    case "propostas aprovadas":
    case "approved":
    case "aprovado":
      return "approved";
    case "implantacao projeto":
    case "implementation":
    case "implantacao":
      return "implementation";
    case "archived":
    case "arquivado":
      return "archived";
    case "triagem / backlog":
    case "started":
    case "iniciado":
      return "started";
    default:
      return null;
  }
}

/** Legacy board callers expect a default column. */
export function normalizeTaskStatus(rawStatus: string | undefined | null): Status {
  return parseTaskStatus(rawStatus) ?? "todo";
}
