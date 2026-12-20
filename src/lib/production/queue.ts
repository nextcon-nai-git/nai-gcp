import { normalizeCnpj } from "@/lib/cnpj";
import type { ProductionRecord, ProductionCard } from "./model";
import { instructions, type Stage } from "./instructions";

export type WorkItem = {
  key: string;
  recordId: string;
  cycleId: string;
  company: string;
  cnpj: string;
  contract: string;
  cycle: string;
  title: string;
  stage: Stage;
  owner: string;
  due: string;
  status: ProductionCard["status"];
  blocker: string;
  overdue: boolean;
  dueToday: boolean;
  upcoming: boolean;
  unplanned: boolean;
};
const complete = (status: ProductionCard["status"]) => status === "done" || status === "na";
export function workItemKey(recordId: string, cycleId: string, kind: "card" | "task", id: string) {
  return `production:${recordId}:${cycleId}:${kind}:${id}`;
}

export function workQueue(records: ProductionRecord[], today: string): WorkItem[] {
  const result: WorkItem[] = [];
  // "today" comes from the Brasília calendar. Calculate the boundary once, independently of the browser timezone.
  const end = new Date(today + "T12:00:00Z");
  end.setUTCDate(end.getUTCDate() + 7);
  const through = Number.isFinite(end.getTime()) ? end.toISOString().slice(0, 10) : "";
  for (const record of records) {
    if (!record.active) continue;
    const add = (
      item: Pick<ProductionCard, "owner" | "due" | "status" | "blocker">,
      key: string,
      title: string,
      stage: Stage,
      cycleId = "",
      cycle = ""
    ) => {
      if (complete(item.status)) return;
      result.push({
        ...item,
        key,
        recordId: record.id,
        cycleId,
        company: record.companyName,
        cnpj: record.cnpj,
        contract: record.name,
        cycle,
        title,
        stage,
        overdue: Boolean(item.due && item.due < today),
        dueToday: item.due === today,
        upcoming: item.due > today && item.due <= through,
        unplanned: !item.owner.trim() || !item.due,
      });
    };
    const addCard = (card: ProductionCard, cycleId = "", cycle = "") => {
      const instruction = instructions.find((i) => i.id === card.id)!;
      add(
        card,
        workItemKey(record.id, cycleId, "card", card.id),
        instruction.title,
        instruction.stage,
        cycleId,
        cycle
      );
    };
    record.commercial.forEach((card) => addCard(card));
    for (const cycle of record.cycles) {
      const name = `${cycle.service} · ${cycle.period}`;
      cycle.cards.forEach((card) => addCard(card, cycle.id, name));
      cycle.tasks.forEach((task) =>
        add(
          task,
          workItemKey(record.id, cycle.id, "task", task.obligation.id),
          task.obligation.title,
          "operacional",
          cycle.id,
          name
        )
      );
    }
  }
  const priority = (item: WorkItem) =>
    item.status === "blocked"
      ? 0
      : item.overdue
        ? 1
        : item.dueToday
          ? 2
          : item.upcoming
            ? 3
            : item.unplanned
              ? 4
              : 5;
  return result.sort(
    (a, b) => priority(a) - priority(b) || (a.due || "9999").localeCompare(b.due || "9999")
  );
}
const searchable = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
export function searchProductionRecord(
  record: Pick<ProductionRecord, "companyName" | "cnpj" | "name">,
  query: string
) {
  const term = searchable(query);
  if (!term) return true;
  const cnpj = normalizeCnpj(query);
  return (
    searchable([record.companyName, record.cnpj, record.name].join(" ")).includes(term) ||
    (cnpj.length >= 8 && normalizeCnpj(record.cnpj).includes(cnpj))
  );
}
export function searchWorkItem(item: WorkItem, query: string) {
  const search = searchable(query.trim());
  if (!search) return true;
  return searchProductionRecord(
    {
      companyName: item.company,
      cnpj: item.cnpj,
      name: [
        item.contract,
        item.cycle,
        item.title,
        item.owner,
        item.status === "blocked" ? item.blocker : "",
      ].join(" "),
    },
    search
  );
}
export function queueStats(items: WorkItem[]) {
  return {
    open: items.length,
    overdue: items.filter((i) => i.overdue).length,
    dueToday: items.filter((i) => i.dueToday).length,
    upcoming: items.filter((i) => i.upcoming).length,
    blocked: items.filter((i) => i.status === "blocked").length,
    unplanned: items.filter((i) => i.unplanned).length,
  };
}
