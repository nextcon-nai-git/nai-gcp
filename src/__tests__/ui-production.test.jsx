import React, { act } from "react";
import { it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  setupTestDom,
  all,
  click,
  draw,
  input,
  submit,
  find,
  reply,
  text,
  upload,
  interceptDownloads,
} from "./ui-fixtures";
import Workspace from "../components/production/workspace";
import { PriorityQueue } from "../components/production/priority-queue";
import { SchedulePlanner } from "../components/production/schedule-planner";
import { ObligationTaskEditor } from "../components/production/obligations-editor";
import { applyCommand, CommandSchema, emptyBook } from "../lib/production/model";

const m = vi.hoisted(() => ({
  session: { user: { uid: "u" }, role: "ADMIN", companyId: "nextcon", tenantId: "" },
  fetch: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => m.session, useStorage: () => ({}) }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "stub" }));
vi.mock("../lib/contracts/integration", () => ({ hashContractFile: async () => "a".repeat(64) }));
setupTestDom();
const company = { id: "c1", name: "Cliente exemplo", cnpj: "11222333000181" };
const source = { sha256: "a".repeat(64), sizeBytes: 3 };
const terms = {
  scope: "Exame e avaliação",
  units: "Filial",
  deliverables: "Relatório",
  valueCents: 10000,
  startsOn: "2026-10-01",
  endsOn: "",
  paymentTerms: "Mensal",
  recurring: true,
  obligations: [
    {
      id: "pgr",
      title: "Revisar PGR",
      serviceType: "PGR",
      owner: "Engenharia",
      due: "2026-10-30",
      trigger: "",
      deadlineRule: "Após liberação",
      sourceReference: "Cláusula 2",
      sourceExcerpt: "Revisar documento em quinze dias.",
    },
  ],
};
const create = CommandSchema.parse({
  action: "create",
  requestId: "fa57b815-55d0-42bc-b01c-de52cbdb320a",
  expectedVersion: 0,
  recordId: "r1",
  companyId: company.id,
  cnpj: company.cnpj,
  name: "Contrato de teste",
  owner: "Equipe",
  terms,
  document: null,
  effectiveOn: "2026-10-01",
  evidence: "Conferência",
  reviewed: true,
});
const initial = applyCommand(
  emptyBook(),
  create,
  "admin",
  "2026-10-01T12:00:00Z",
  "create",
  company.name
);
const file = new File(["pdf"], "contrato.pdf", { type: "application/pdf" });
let book, record;
const denied = (error) => ({ ...reply({ error }, false), status: 422 });
const lastCommand = () => JSON.parse(m.fetch.mock.calls.at(-1)[1].body);
const form = (title) => find("button", title).closest("form");
const fill = async (f, values) => {
  for (const [k, v] of Object.entries(values)) await input(f.elements.namedItem(k), v);
};
const open = () => draw(<Workspace />);
beforeEach(() => {
  book = structuredClone(initial);
  record = book.records[0];
  vi.stubGlobal(
    "fetch",
    m.fetch.mockReset().mockImplementation(async (url, opts) => {
      if (url === "/api/production")
        return reply(
          opts.method === "POST"
            ? book
            : { book, companies: [company], handoff: { recordId: record.id } }
        );
      if (url === "/api/production/source") return reply({ source });
      if (url === "/api/production/assistant")
        return reply({
          answer: "Orientação teste",
          basedOnVersion: 1,
          extraction: {
            ...terms,
            cnpj: "11.222.333/0001-81",
            clientName: company.name,
            pending: ["Rever vigência"],
            references: [{ field: "Valor", pageOrClause: "Página 1", excerpt: "Mensal" }],
          },
        });
      throw new Error("Unexpected request " + url);
    })
  );
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
});
it("opens a new contract, checks upload integrity and maps the extracted CNPJ to its company", async () => {
  window.history.replaceState(null, "", "/production?new=contract");
  m.fetch.mockResolvedValueOnce(reply({ book, companies: [company] }));
  await open();
  const f = form("Salvar e gerar esteira");
  const customer = find("label", "Cliente cadastrado", f).querySelector("select");
  await input(customer, "c1");
  const cnpj = find("label", "CNPJ conferido", f).querySelector("input");
  expect(cnpj.value).toBe(company.cnpj);
  await input(cnpj, "");
  const picker = f.querySelector("[type=file]");
  m.fetch.mockResolvedValueOnce(denied("Falha ao preservar"));
  await upload(picker, file);
  expect(text()).toContain("Falha ao preservar");
  await upload(picker, file);
  expect(text()).toContain("Rever vigência");
  expect(text()).toContain("Página 1");
  expect(cnpj.value).toBe(company.cnpj);
  await fill(f, {
    name: "Novo contrato",
    owner: "Equipe",
    effectiveOn: "2026-10-01",
    evidence: "Conferido",
  });
  await submit(f);
  expect(lastCommand()).toMatchObject({
    action: "create",
    companyId: "c1",
    terms: { valueCents: 10000 },
    document: { name: file.name, source },
  });
  expect(text()).toContain("Contrato salvo e confirmado");
});
it("retrieves the original by its source and attaches a new annex without replacing the contractual revision", async () => {
  record.documents = [{ name: file.name, source, kind: "contrato" }];
  const files = interceptDownloads();
  await open();
  await click("Documentos e aditivos");
  const f = form("Salvar documento / versão aprovada");
  await submit(f);
  expect(text()).toContain("Anexe o documento");
  m.fetch.mockResolvedValueOnce(denied("Falha"));
  await click("Baixar original");
  expect(text()).toContain("Não foi possível obter o original");
  vi.useFakeTimers();
  await click("Baixar original");
  expect(files).toEqual([file.name]);
  expect(lastCommand()).toEqual(source);
  await vi.advanceTimersByTimeAsync(1000);
  expect(URL.revokeObjectURL).toHaveBeenCalled();
  vi.useRealTimers();
  await upload(f.querySelector("[type=file]"), file);
  await input(f.querySelector("select"), "anexo");
  await fill(f, { evidence: "Anexo conferido" });
  await submit(f);
  expect(lastCommand()).toMatchObject({
    action: "document",
    recordId: "r1",
    document: { kind: "anexo" },
  });
});
it.each([
  ["Salvar revisão inicial", "revise", "value"],
  ["Aplicar revisão ao ciclo planejado", "replan", "value"],
  ["Criar ciclo e tarefas selecionadas", "cycle", "value"],
  ["Salvar registros financeiros", "billing", "measuredCents"],
])("validates cent precision before %s", async (label, action, field) => {
  await open();
  const f = form(label);
  const initialCalls = m.fetch.mock.calls.length;
  await fill(f, { [field]: "15.555" });
  await submit(f);
  expect(text()).toContain("duas casas decimais");
  expect(m.fetch).toHaveBeenCalledTimes(initialCalls);
  await fill(f, { [field]: "15.55" });
  if (action === "cycle") await fill(f, { service: "Inspeção", period: "2026-10" });
  if (f.elements.namedItem("reason")) await fill(f, { reason: "Revisão aprovada" });
  await submit(f);
  expect(lastCommand()).toMatchObject({ action, recordId: "r1" });
  expect(JSON.stringify(lastCommand())).toContain("1555");
});
it("uses explicit evidence to post a task and a separate cycle card, handling a rejected closure", async () => {
  await open();
  let f = form("Salvar tarefa");
  await fill(f, { owner: "Revisora", reason: "Revisão interna" });
  await submit(f);
  expect(lastCommand()).toMatchObject({
    action: "task",
    cycleId: "r1_initial",
    data: { owner: "Revisora" },
  });
  f = all("form")
    .filter((e) => e.textContent.includes("Salvar card"))
    .at(-1);
  await fill(f, { reason: "Atualizado" });
  await submit(f);
  expect(lastCommand()).toMatchObject({ action: "card", cycleId: "r1_initial" });
  m.fetch.mockResolvedValueOnce(denied("Bloqueado pela negociação"));
  await submit(form("Encerrar negociação"));
  expect(lastCommand()).toMatchObject({ action: "active", active: false });
  expect(text()).toContain("Corrija os dados");
});
it("uses the ERP check for the selected cycle and links the reviewed contract", async () => {
  record.financeContractId = "f1";
  record.cycles[0].financeTitleId = "old";
  await open();
  expect(text()).toContain("Título já vinculado");
  m.fetch.mockResolvedValueOnce(
    reply({
      version: 7,
      contracts: [{ id: "f1", client: company.name, name: "ERP Exemplo", monthlyCents: 15500 }],
      titles: [
        {
          id: "old",
          description: "Mensalidade",
          competence: "2026-10",
          amountCents: 15000,
          receivedCents: 0,
          adjustmentCents: 0,
        },
      ],
      cycles: [
        {
          cycleId: "r1_initial",
          titleId: "old",
          status: "pending",
          issues: ["Em aberto"],
          outstandingCents: 15000,
          receipts: { receivedCents: 0, adjustmentCents: 0 },
        },
      ],
    })
  );
  await click("Consultar contratos e títulos");
  await click("Abrir este ciclo");
  expect(text()).toContain("ERP Exemplo");
  expect(text()).toContain("Mensalidade");
  const f = form("Vincular contrato do ERP");
  await fill(f, { reason: "Mesmo CNPJ" });
  await submit(f);
  expect(lastCommand()).toMatchObject({ action: "linkFinance", financeContractId: "f1" });
});
it("keeps the selected operational consultation separate from the billing agent", async () => {
  await open();
  await click("3 agentes IA");
  await click("NAI Operacional");
  await input("textarea", "Prazos do ciclo");
  await click("Consultar NAI Operacional");
  expect(lastCommand()).toMatchObject({
    action: "consult",
    stage: "operacional",
    question: "Prazos do ciclo",
  });
  expect(text()).toContain("Orientação teste");
  await click("NAI Faturamento");
  expect(text()).not.toContain("Orientação teste");
});
it("resets the queue page on a stage, status or search change", async () => {
  const records = Array.from({ length: 4 }, (_, i) => ({
    ...record,
    id: "r" + i,
    companyName: "Cliente " + i,
  }));
  await draw(<PriorityQueue records={records} today="2026-10-01" onOpen={vi.fn()} />);
  await click("Mostrar mais");
  expect(all('button[aria-label^="Abrir "]').length).toBeGreaterThan(20);
  const [stage, filter] = all("select");
  await input(stage, "operacional");
  await input(filter, "unplanned");
  await input("input", "Sem correspondência");
  expect(all('button[aria-label^="Abrir "]')).toHaveLength(0);
});
it("uses the reviewed revision for future cycles", async () => {
  record.revisions.push({ ...record.revisions[0], terms: { ...terms, obligations: [] } });
  await open();
  const f = form("Criar ciclo e tarefas");
  await fill(f, { revision: "0" });
  expect(f.querySelector("[name=obligationIds]")).toBeTruthy();
  await fill(f, { revision: "1" });
  expect(f.querySelector("[name=obligationIds]")).toBeNull();
});
const plan = async () => {
  const f = document.querySelector('[aria-label="Preparar programação"]');
  await fill(f, {
    scheduleAnchorLabel: "Ordem recebida",
    scheduleAnchorOn: "2026-10-10",
    scheduleReason: "Revisão de serviço",
  });
  await click(f.querySelector("[name=scheduleObligationIds]"));
  await fill(f, { "scheduleOffset.pgr": "15" });
  await submit(f);
  await click(document.querySelector('[aria-label="Prévia da programação"] input[type=checkbox]'));
  await click("Aplicar programação aprovada");
};
it("schedules tasks only for the selected contract", async () => {
  record.formalizedAt = "2026-10-01T12:00:00Z";
  await open();
  await plan();
  expect(lastCommand()).toMatchObject({
    action: "scheduleTasks",
    recordId: "r1",
    cycleId: "r1_initial",
  });
});
it("rejects invalid scheduling evidence and revokes review when saving fails", async () => {
  record.formalizedAt = "2026-10-01T12:00:00Z";
  const save = vi.fn().mockRejectedValue(Error("Acesso perdido"));
  await draw(<SchedulePlanner record={record} cycleId="r1_initial" disabled={false} save={save} />);
  await submit();
  expect(text()).toContain("Informe a fonte");
  await input("[name=scheduleReason]", "Verificar");
  await click(document.querySelector("[name=scheduleObligationIds]"));
  await input('[name="scheduleOffset.pgr"]', "1.5");
  await submit();
  expect(text()).toContain("quantidade inteira");
  await click(document.querySelector("[name=scheduleObligationIds]"));
  await plan();
  expect(save).toHaveBeenCalledTimes(1);
  expect(find("button", "Aplicar programação aprovada").disabled).toBe(true);
});
it("keeps an obligation draft open on error", async () => {
  await draw(
    <ObligationTaskEditor
      task={record.cycles[0].tasks[0]}
      save={vi.fn().mockRejectedValue(Error("Revisão alterada"))}
    />
  );
  await input("[name=owner]", "Analista");
  await submit();
  expect(text()).toContain("Revisão alterada");
  expect(document.querySelector("[name=owner]").value).toBe("Analista");
});
it("allows a procedure detail to be reopened after manual collapse", async () => {
  await open();
  await click("Procedimento completo");
  const element = document.querySelector("details[id^=pop-]");
  for (const value of [true, false, true]) {
    await act(async () => {
      element.open = value;
      element.dispatchEvent(new Event("toggle"));
    });
    expect(element.open).toBe(value);
  }
});
const billing = {
  id: "d1",
  titleId: "t1",
  description: "Medição",
  amountCents: 9000,
  outstandingCents: 9000,
  receipts: [],
  issues: ["Conferir distribuição"],
};
const amounts = {
  principalCents: 10000,
  interestCents: 0,
  fineCents: 0,
  discountCents: 500,
  withholdingCents: 1000,
};
const service = {
  id: "s1",
  supplier: "Equipe externa",
  city: "Curitiba",
  description: "Inspeção",
  quantity: 1,
  costCents: 4000,
  date: "2026-10-20",
  billingMode: "included",
};
const receiptSnapshot = (count = 1) => ({
  centralVersion: book.version,
  financeVersion: 7,
  generatedAt: "2026-10-31T12:00:00Z",
  items: Array.from({ length: count }, (_, i) => ({
    key: "line-" + i,
    recordId: record.id,
    cycleId: record.cycles[0].id,
    taskId: "pgr",
    title: "Revisar PGR " + i,
    companyName: company.name,
    cnpj: company.cnpj,
    contractName: record.name,
    period: "2026-10",
    revision: 0,
    financialStatus: "open",
    operationalStatus: "done",
    documentationStatus: "reviewed",
    services: i ? [] : [service],
    billings: i ? [] : [billing],
    issues: ["Conferir prazo"],
    billedCents: 9000,
    outstandingCents: 9000,
    receivedCents: 0,
    adjustmentCents: 0,
    costCents: 4000,
  })),
  titles: [],
  settlements: [{ id: "pay", titleId: "t1", date: "2026-10-21", ...amounts, available: amounts }],
  services: [],
  issues: ["Revisar período"],
  recovery: { services: [], billings: [] },
  summary: {
    count,
    reviewCount: 1,
    unallocatedCount: 0,
    billedCents: 9000,
    receivedCents: 0,
    outstandingCents: 9000,
    costCents: 4000,
    withoutTasksCount: 0,
  },
});
const receipts = async (count = 1) => {
  await open();
  m.fetch.mockResolvedValue(reply(receiptSnapshot(count)));
  await click("Serviços e recebimentos");
};
it("paginates and filters by the linked provider before opening the matching cycle", async () => {
  vi.stubGlobal("requestAnimationFrame", (cb) => {
    cb(0);
    return 1;
  });
  await receipts(21);
  await click("Mostrar mais 20");
  expect(text()).toContain("Revisar PGR 20");
  await input('[placeholder^="Cliente, CNPJ, contrato"]', "Curitiba");
  expect(all("article[aria-label^=Serviço]")).toHaveLength(1);
  expect(text()).toContain("Conferir distribuição");
  await click("Abrir ciclo na Central");
  expect(document.querySelector("#production-record")).toBeTruthy();
});
it("rejects a stale receipt snapshot and validates principal, discount and remaining cash against the title", async () => {
  await receipts();
  const f = form("Salvar distribuição da baixa");
  await input(f.querySelector("select"), "pay");
  await fill(f, { reason: "Conferir título", evidence: "Nota teste" });
  await click(f.querySelector("[name=reviewed]"));
  for (const [principalCents, discountCents, problem] of [
    ["15.555", "0", "duas casas"],
    ["0", "0", "valor válido"],
    ["95", "0", "saldo deste serviço"],
    ["1", "2", "Desconto e retenção"],
    ["88", "0", "principal líquido"],
  ]) {
    await fill(f, {
      principalCents,
      discountCents,
      interestCents: "0",
      fineCents: "0",
      withholdingCents: "0",
    });
    await submit(f);
    expect(f.textContent).toContain(problem);
  }
  expect(m.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  m.fetch.mockResolvedValueOnce(reply({ ...receiptSnapshot(), centralVersion: 0 }));
  await click("Atualizar serviços");
  expect(text()).toContain("A Central mudou");
});
it.each([
  [
    "Confirmar retirada do vínculo de produção",
    { action: "unlinkProductionService", serviceId: "s1" },
  ],
  [
    "Confirmar anulação da distribuição do título",
    { action: "voidServiceTitleAllocation", id: "d1" },
  ],
])("sends the reviewed correction with both versions for %s", async (label, command) => {
  await receipts();
  const f = form(label);
  await fill(f, { reason: "Revisão de cadastro" });
  await click(f.querySelector("[name=reviewed]"));
  await submit(f);
  const posts = m.fetch.mock.calls.filter(([, o]) => o.method === "POST");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0][1].body)).toMatchObject({
    ...command,
    expectedCentralVersion: book.version,
    expectedVersion: 7,
    reviewed: true,
  });
});
