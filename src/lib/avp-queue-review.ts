import { avpCostSummary, parseAvpQuoteCents } from "./avp-costs";
import { isOpenAvpUrgency, type GrupoAvpAso } from "./grupo-avp-asos-data";

function counts(rows: GrupoAvpAso[]) {
  const amounts = avpCostSummary(rows);
  return {
    scheduled: rows.filter((row) => row.status === "AGENDADO").length,
    completed: rows.filter((row) => row.status === "EXAME FEITO").length,
    urgent: rows.filter(isOpenAvpUrgency).length,
    quoted: amounts.quoted,
    missing: amounts.missing,
    atLeast40: amounts.atLeast40,
    cost: amounts.totalCostCents,
    margin: amounts.grossMarginCents,
  };
}

/** Use only the same transaction's two views. Never transfer private fields or manual notes. */
export function reviewAvpQueue(
  source: GrupoAvpAso[],
  current: GrupoAvpAso[],
  conflicts: { id: string; field: string }[]
) {
  const byId = new Map(current.map((item) => [item.id, item]));
  const conflictIds = new Set(conflicts.map((entry) => entry.id));
  const lines = {
    status: [] as number[],
    urgency: [] as number[],
    price: [] as number[],
    conflicts: [] as number[],
  };
  for (const row of source) {
    const item = byId.get(row.id);
    const line = row.sourceRow;
    if (!item || !line || !Number.isSafeInteger(line) || line < 2) continue;
    if (item.status !== row.status) lines.status.push(line);
    if (item.urgencia !== row.urgencia) lines.urgency.push(line);
    if (parseAvpQuoteCents(item.valorAso) !== parseAvpQuoteCents(row.valorAso))
      lines.price.push(line);
    if (conflictIds.has(row.id)) lines.conflicts.push(line);
  }
  return { spreadsheet: counts(source), queue: counts(current), lines };
}

export type AvpQueueReview = ReturnType<typeof reviewAvpQueue> & {
  revision?: string;
  disputes?: AvpQueueDispute[];
};

// Only internal AVP reviewers receive this server comparison. The browser
// submits a choice, never the value to be applied.
export type AvpResolution = {
  id: string;
  field: string;
  choice: "source" | "local";
};
export type AvpQueueDispute = {
  id: string;
  field: string;
  line: number;
  source: string;
  local: string;
  reason: "identity" | "clinic" | "value";
};
