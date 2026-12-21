import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui, deferred } from "../../tests/ui/harness";
import { AvpEvidencePanel as Evidence } from "../components/clients/avp-evidence-panel";
import { AvpWorkflowPanel as Workflow } from "../components/clients/avp-workflow-panel";
import { emptyWorkflow } from "../lib/avp-workflow";
const session = vi.hoisted(() => ({ user: { uid: "operator", getIdToken: async () => "local" } }));
vi.mock("../firebase", () => ({ useUser: () => session }));
let v;
const body = () => document.body.textContent;
const reply = (data, status = data.error ? 400 : 200) =>
  fetch.mockResolvedValueOnce({ ok: status === 200, status, json: async () => data });
beforeEach(() => {
  v = ui();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const aso = {
  id: "a".repeat(64),
  kind: "aso",
  source: "Planilha sintética",
  sourceHash: "b".repeat(64),
  fileHash: "c".repeat(64),
  employee: "Pessoa Teste",
  company: "Empresa",
  city: "Curitiba",
  uf: "PR",
  fileName: "exam.pdf",
  examType: "Periódico",
  examDate: "2026-01-01",
  receivedDate: "2026-01-02",
  review: "Conferir vínculo",
  notes: "",
};
const principal = { ...aso, uploaded: true };
it("discards a stale JSON response after a fresher AVP query", async () => {
  const first = deferred();
  fetch.mockResolvedValueOnce({ ok: true, json: () => first.promise });
  await v.render(<Evidence kind="aso" />);
  reply({ records: [principal] });
  await v.click("Atualizar evidências");
  await act(async () => first.resolve({ records: [], nextCursor: "stale" }));
  expect(body()).toContain(principal.employee);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it.each(["index", "pdf"])(
  "prevents a %s upload when the account changes before the view catches up",
  async (kind) => {
    reply({ records: [aso] });
    await v.render(<Evidence kind="aso" />);
    async function selectFile(selector, file) {
      const field = document.querySelector(selector);
      Object.defineProperty(field, "files", { value: [file] });
      await act(async () => {
        field.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    await selectFile('input[accept=".json"]', {
      size: 50,
      text: async () => JSON.stringify({ records: [aso] }),
    });
    const owner = session.user.uid;
    try {
      reply({ records: [] });
      session.user.uid = "other";
      if (kind === "index") await v.click("Salvar 1 evidências");
      else await selectFile('input[accept=".pdf"][multiple]', new File(["%PDF-"], aso.fileName));
      expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
      expect(body()).not.toContain(principal.employee);
      expect(body()).not.toContain("Salvar 1 evidências");
    } finally {
      session.user.uid = owner;
    }
  }
);
it("submits a link confirmation, reloads the record and displays a rejected correction", async () => {
  const load = () => reply({ records: [principal] });
  load();
  await v.render(<Evidence kind="aso" />);
  await v.input('input[placeholder^="Pedido SOC"]', "Referência 123");
  const form = v.button("Salvar conferência").form;
  form.elements.companyCnpj.value = "11.222.333/0001-81";
  const submit = () =>
    act(async () => {
      form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    });
  reply({ error: "Vínculo não localizado" });
  load();
  await submit();
  expect(body()).toContain("Vínculo não localizado");
  expect(fetch.mock.calls[1][1].method).toBe("PATCH");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    id: aso.id,
    reference: "Referência 123",
  });
  reply({});
  reply({ records: [{ ...principal, review: "Recebido" }] });
  await submit();
  expect(body()).toContain("Vínculo confirmado");
  expect(body()).not.toContain("Salvar conferência");
});
it("sends an explicit receipt and reports a confirmed upload separately from its failed refresh", async () => {
  reply({ records: [] });
  await v.render(<Evidence kind="aso" />);
  const pdf = new File(["%PDF-"], "exam.pdf", { type: "application/pdf" });
  const get = FormData.prototype.get;
  vi.spyOn(FormData.prototype, "get").mockImplementation(function (k) {
    return k === "file" ? pdf : get.call(this, k);
  });
  for (const [k, value] of Object.entries({
    employee: aso.employee,
    company: aso.company,
    source: aso.source,
    companyCnpj: "11.222.333/0001-81",
    examDate: aso.examDate,
    receivedDate: aso.receivedDate,
    examType: aso.examType,
  }))
    await v.input("[name=" + k + "]", value);
  await act(async () => document.querySelector("[name=onlySignedAso]").click());
  reply({});
  reply({ error: "Offline" });
  await v.submit();
  expect(body()).toContain("ASO e PDF confirmados no NAI. Atualize a lista");
  expect(fetch.mock.calls[1][1].body).toBeInstanceOf(FormData);
});
it("compares a pending index with a stored attachment and reports unavailability without saving the index", async () => {
  reply({ records: [principal] });
  await v.render(<Evidence kind="aso" />);
  const file = new File(["{}"], "index.json", { type: "application/json" });
  Object.defineProperty(file, "text", {
    value: async () =>
      JSON.stringify({ records: [{ ...aso, id: "d".repeat(64), fileName: "new.pdf" }] }),
  });
  const field = document.querySelector('input[accept=".json"]');
  Object.defineProperty(field, "files", { value: [file] });
  await act(async () => {
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await v.click("Comparar vias");
  await v.input("[role=dialog] input", "Pessoa");
  await v.input("[role=dialog] select", aso.id);
  reply({ error: "Arquivo ausente" });
  await v.click("Abrir PDF");
  expect(fetch.mock.lastCall[0]).toContain("?document=" + aso.id);
  await v.click("Close");
  expect(body()).toContain("Arquivo ausente");
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("paginates clinical payments and filters by cost and search independently", async () => {
  const records = Array.from({ length: 51 }, (_, i) => ({
    kind: "payment",
    id: String(i),
    clinic: "Clínica " + i,
    amountCents: 3000,
    unitCents: 3000,
    date: "2026-01-01",
    scope: "AVP",
    confirmation: "Comprovante",
    source: "Example",
    employees: "",
    city: "Curitiba",
    uf: "PR",
  }));
  reply({ records });
  await v.render(<Evidence kind="payment" />);
  await v.click("Próxima");
  expect(body()).toContain("página 2 de 2");
  await v.click("Anterior");
  await v.input('[aria-label="Buscar evidência"]', "clinica 50");
  expect(body()).toContain("1 registros");
  await v.input('[aria-label="Faixa de custo"]', "red");
  expect(body()).toContain("0 registros");
});
it("copies a draft only from a saved case and clears the editor when the operator loses access", async () => {
  const writeText = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("clipboard"));
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  const person = {
    id: "p1",
    name: "Pessoa Teste",
    city: "Curitiba",
    unit: "Sul",
    admission: "2025-01-02",
  };
  const saved = {
    ...emptyWorkflow(person),
    id: "record",
    version: 3,
    identityChecked: true,
    socCheck: "existing-order",
    socOrder: "123",
    socReference: "SOC ref",
    clinic: "Clínica",
    clinicEmail: "sample@example.org",
    stage: "kit",
    owner: "Equipe",
  };
  await v.render(<Workflow />);
  reply({ error: "Base indisponível" });
  reply({ records: [] });
  await v.click("Carregar campanha");
  expect(body()).toContain("Base indisponível");
  reply({ people: [person] });
  reply({ records: [saved] });
  reply({ records: [] });
  await v.click("Carregar campanha");
  await v.input('[aria-label="Buscar caso da esteira"]', "sul");
  await v.click("Abrir caso");
  await v.click("Preparar cobrança à clínica");
  await v.click("Copiar rascunho");
  expect(writeText.mock.lastCall[0]).toContain("sample@example.org");
  expect(body()).toContain("nenhum e-mail enviado");
  await v.click("Copiar rascunho");
  expect(body()).toContain("Não foi possível copiar");
  const [stage, soc] = document.querySelectorAll("select");
  stage.dataset.field = "stage";
  soc.dataset.field = "soc";
  await v.input("[data-field=stage]", "waiting");
  await v.input("[data-field=soc]", "no-order");
  await v.input("input[type=email]", "other@example.org");
  for (const box of document.querySelectorAll("input[type=checkbox]"))
    await act(async () => box.click());
  await v.click("Preparar cobrança à clínica");
  expect(body()).toContain("Salve a conferência");
  reply({ error: "Acesso expirado" }, 403);
  await v.click("Salvar acompanhamento");
  expect(body()).toContain("Acesso expirado");
  expect(body()).not.toContain(person.name);
  expect(document.querySelector("select")).toBeNull();
});
