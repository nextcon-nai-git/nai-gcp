import "server-only";
import type { AuthContext } from "@/lib/auth/auth-context";
import { badRequest } from "@/lib/auth/errors";
import { contractFlowOverview } from "@/lib/financial/contract-flow";
import { financeSummary, sumCents, type FinanceBook } from "@/lib/financial/operations";
import { brazilToday } from "@/lib/financial/treasury";
import { billingQueue, billingQueueSummary } from "@/lib/production/billing-queue";
import { checkCycleFinance, matchesFinanceContract, receiptIndex } from "@/lib/production/finance";
import type { ProductionBook } from "@/lib/production/model";
import { queueStats, workQueue } from "@/lib/production/queue";
import { addCalendarDays } from "@/lib/production/scheduling";
import { requireCurrentFinancialAccess } from "./financial-access";
import { getFinanceBook } from "./financial-operations";
import { getProductionBook } from "./production-central";

type Evidence = { facts: string[]; source: string; href: string };
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (cents: number) => brl.format(cents / 100).replace(/\u00a0/g, " ");

// Only allow aggregate numbers and calendar dates into the model context.
// In particular, queue issues, evidence, owners and descriptions are free text.
function audit(central: ProductionBook, book: FinanceBook, today: string): string[] {
  const active = central.records.filter((r) => r.active);
  const cycles = active.flatMap((r) => r.cycles);
  const titles = book.titles.filter((t) => t.kind === "receivable" && t.status === "approved");
  const services = book.services.filter((s) => !s.voided && s.billingMode === "separate");
  if (!cycles.length && !titles.length && !services.length) return [];

  const queue = billingQueue(central, book);
  const summary = billingQueueSummary(queue);
  const receipts = receiptIndex(book);
  const allocated = new Set(
    book.serviceBillingAllocations.filter((a) => !a.voided).map((a) => a.recordId + ":" + a.cycleId)
  );
  const usage = new Map<string, number>();
  for (const record of central.records)
    for (const { financeTitleId: id } of record.cycles)
      if (id) usage.set(id, (usage.get(id) || 0) + 1);

  const checks = { divergent: 0, pending: 0, reconciled: 0, unlinked: 0 };
  let reused = 0;
  for (const record of active) {
    for (const cycle of record.cycles) {
      if (!cycle.financeTitleId) {
        if (cycle.invoicedCents && !allocated.has(record.id + ":" + cycle.id)) checks.unlinked++;
      } else if (usage.get(cycle.financeTitleId)! > 1) {
        reused++;
      } else {
        checks[checkCycleFinance(record, cycle, book, receipts).status]++;
      }
    }
  }
  const overdue: number[] = [];
  let unreconciled = 0;
  let excess = 0;
  for (const title of titles) {
    const receipt = receipts.get(title.id);
    const balance =
      title.amountCents - (receipt?.receivedCents ?? 0) - (receipt?.adjustmentCents ?? 0);
    if (balance < 0) excess++;
    if (balance > 0 && title.dueDate < today) overdue.push(balance);
    unreconciled += receipt?.unreconciledCount ?? 0;
  }
  const candidates = queue.filter((item) => item.candidateCount > 0).length;
  const ready = queue.filter((item) => item.status === "invoice").length;
  const delivered = queue.filter((item) => item.delivered && !item.measurementApproved).length;
  return [
    `Central v${central.version} e ERP interno v${book.version} em ${today}. A conferência inclui ciclos de registros ativos (${cycles.length}) e títulos a receber aprovados (${titles.length}) de todas as competências.`,
    `Ciclos na fila da Central (${summary.cycles}), para revisão (${summary.needsReview}), sem medição aprovada (${summary.awaitingMeasurement}) e com entrega confirmada mas sem medição aprovada (${delivered}). Os grupos podem se sobrepor.`,
    `O saldo medido na etapa de faturar é de ${money(summary.measuredBalanceCents)}. Ciclos considerados (${ready}) excluem revisões e antecipações.`,
    `Conferir ciclos com possível título no mesmo contrato e competência (${candidates}) e ciclos faturados sem título direto nem rateio ativo (${checks.unlinked}) antes de cobrar.`,
    `Vínculos diretos por ciclo com divergência (${checks.divergent}), com saldo ou conciliação pendente (${checks.pending}), conciliados (${checks.reconciled}) e com título reutilizado (${reused}). Conferir contrato, competência, valores e baixas.`,
    `Os títulos aprovados a receber em atraso (${overdue.length}) têm saldo de ${money(sumCents(overdue))}. Verificar também baixas sem conciliação bancária (${unreconciled}) e títulos com baixas acima do principal (${excess}) entre os aprovados.`,
    `Serviços de cobrança separada no ERP sem título direto (${services.filter((s) => !s.titleId).length} de ${services.length}). Conferir cobertura e rateios. Não somar serviços do ERP aos ciclos da Central.`,
  ];
}

function margin(book: FinanceBook, today: string): Evidence {
  const href = "/financial/operacoes";
  const source = `ERP interno v${book.version} · títulos e serviços`;
  const current = today.slice(0, 7);
  const approved = book.titles.filter((t) => t.status === "approved");
  const services = book.services.filter((s) => !s.voided);
  const month = [...approved.map((t) => t.competence), ...services.map((s) => s.date.slice(0, 7))]
    .filter((m) => m <= current)
    .sort()
    .at(-1);
  if (!month)
    return {
      href,
      facts: [],
      source: `${source} · sem títulos aprovados ou serviços válidos até ${current}.`,
    };

  const titles = approved.filter((t) => t.competence === month);
  const production = services.filter((s) => s.date.startsWith(month));
  const summary = financeSummary(book, month, today);
  const { revenue, expense, result } = summary;
  const costs = sumCents(production.map((s) => s.unitCostCents * s.quantity));
  const closed = book.periods.some((p) => p.month === month && p.closed);
  const contracts = summary.contracts.filter((c) => c.revenue || c.cost || c.operationalCost);
  const comparable = contracts.filter((c) => c.revenue && c.cost);
  const losses = comparable.filter((c) => c.contribution < 0);
  const percentage =
    revenue && expense
      ? `Margem de ${(result / revenue).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 })} sobre os títulos aprovados.`
      : "Margem não calculada por falta de receita ou despesa aprovada.";
  return {
    href,
    source: `${source} · ${month}`,
    facts: [
      `ERP interno v${book.version}. A última competência com registros até ${current} é ${month} (${closed ? "fechada" : "em aberto, resultado parcial"}). A análise inclui títulos aprovados (${titles.length}) e serviços válidos (${production.length}).`,
      `Na competência, receita de ${money(revenue)}, despesa de ${money(expense)} e diferença de ${money(result)}. ${percentage} Este cálculo não representa fluxo de caixa ou lucro líquido.`,
      `Contratos com valores (${contracts.length}), com receita e despesa aprovadas (${comparable.length}) e, entre estes, com contribuição negativa (${losses.length}). ${losses.length ? "Déficit conjunto de " + money(sumCents(losses.map((c) => -c.contribution))) + "." : ""}`.trim(),
      `Revisar contratos com receita sem despesa aprovada (${contracts.filter((c) => c.revenue && !c.cost).length}), com custo ou despesa sem receita aprovada (${contracts.filter((c) => !c.revenue).length}) e títulos aprovados sem contrato (${titles.filter((t) => !t.contractId).length}).`,
      `O custo operacional estimado dos serviços é de ${money(costs)}. Conferir registros com custo unitário zero (${production.filter((s) => !s.unitCostCents).length}). Não somar a estimativa às despesas aprovadas.`,
    ],
  };
}

function contracts(central: ProductionBook, book: FinanceBook, today: string): string[] {
  const active = central.records.filter((r) => r.active);
  const month = today.slice(0, 7);
  const flows = contractFlowOverview(book, month, today).filter((row) => row.contract.active);
  if (!active.length && !flows.length) return [];
  const formalized = active.filter((r) => r.formalizedAt);
  // A signed future amendment must not hide the expiry of the current terms.
  const terms = formalized.flatMap((r) => {
    const revision = r.revisions.findLast((v) => v.effectiveOn <= today);
    return revision && revision.terms.startsOn <= today ? [revision.terms] : [];
  });
  const through = addCalendarDays(today, 30);
  const queue = queueStats(workQueue(active, today));
  const monthly = flows.filter((row) => row.readyForMonthly);
  const certificates = flows.flatMap((row) => row.contract.commercialTerms.certificates);
  const mentions = terms.filter((term) =>
    [term.paymentTerms, term.scope, term.deliverables].some((value) =>
      /\b(reajust\w*|IPCA|INPC|IGP[ -]?M)\b/i.test(value)
    )
  );
  return [
    `Em ${today}, a Central v${central.version} inclui registros ativos (${active.length}), formalizados (${formalized.length}) e sem formalização (${active.length - formalized.length}). Os contratos ativos do ERP interno v${book.version} (${flows.length}) podem se sobrepor a esses registros.`,
    `Revisões já iniciadas de contratos formalizados (${terms.length}) com término anterior a hoje (${terms.filter((t) => t.endsOn && t.endsOn < today).length}), de hoje até ${through} (${terms.filter((t) => t.endsOn >= today && t.endsOn <= through).length}) ou sem data final (${terms.filter((t) => !t.endsOn).length}). Conferir aditivos.`,
    `Revisões com menção a reajuste ou índice de preços no escopo, entregas ou pagamento (${mentions.length} de ${terms.length}). Confirmar cláusula, índice e data-base no contrato original antes de aplicar reajuste.`,
    `Verificar contratos formalizados sem vínculo financeiro (${formalized.filter((r) => !r.financeContractId).length}) ou com vínculo sem correspondência ativa de contrato e cadastro fiscal no ERP (${formalized.filter((r) => r.financeContractId && !matchesFinanceContract(r, book)).length}).`,
    `Etapas e obrigações em aberto (${queue.open}), atrasadas (${queue.overdue}), vencendo hoje (${queue.dueToday}), nos próximos 7 dias (${queue.upcoming}), bloqueadas (${queue.blocked}) e sem prazo ou responsável (${queue.unplanned}). Alertas podem se sobrepor.`,
    `No ERP em ${month}, verificar implantações atrasadas (${flows.filter((row) => row.implementationLate).length}) e contratos elegíveis sem título recorrente (${monthly.length}), inclusive os que já têm outro título a receber (${monthly.filter((row) => row.titles.length).length}). Verificar cobertura antes de cobrar.`,
    `Contratos com documentos pendentes no ERP (${flows.filter((row) => row.contract.commercialTerms.pendingDocuments.length).length}). Conferir certidões cadastradas (${certificates.length}), com validade impressa vencida (${certificates.filter((c) => c.printedValidThrough && c.printedValidThrough < today).length}) e sem confirmação do emissor registrada (${certificates.filter((c) => c.issuerStatus !== "confirmed").length}).`,
  ];
}

export async function financeEvidence(id: string, user: AuthContext): Promise<Evidence> {
  if (!["auditor-financeiro", "controlador-margem", "gestor-contratos"].includes(id))
    throw badRequest("Agente financeiro desconhecido.");
  await requireCurrentFinancialAccess(user);
  const today = brazilToday();
  if (id === "controlador-margem") return margin(await getFinanceBook(user), today);
  const [central, book] = await Promise.all([getProductionBook(user), getFinanceBook(user)]);
  const billing = id === "auditor-financeiro";
  const facts = billing ? audit(central, book, today) : contracts(central, book, today);
  const source = `Central v${central.version} e ERP interno v${book.version}`;
  return {
    facts,
    source: facts.length
      ? source
      : source +
        (billing
          ? " · sem ciclos ativos, serviços avulsos ou recebíveis aprovados."
          : " · sem registros ou contratos ativos."),
    href: "/production",
  };
}
