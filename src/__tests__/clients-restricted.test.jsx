import React, { act } from "react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import Access from "../app/providers/access/page";
import Britania from "../app/clients/grupo-britania/page";
import { AvpAdmissionsPanel } from "../components/clients/avp-admissions-panel";
import { AvpAsoReceipt } from "../components/clients/avp-aso-receipt";

const session = vi.hoisted(() => ({
  user: { uid: "internal", getIdToken: async () => "local" },
  inspect: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => session }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "local" }));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => session }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(session.query) }));
vi.mock("../lib/britania-dossier", () => ({ readBritaniaDossier: session.inspect }));
vi.mock("../components/clients/client-documents", () => ({ ClientDocuments: () => null }));
let v;
const body = () => document.body.textContent;
const reply = (data) => fetch.mockResolvedValueOnce({ ok: !data.error, json: async () => data });
const click = (selector) => act(async () => document.querySelector(selector).click());
beforeEach(() => {
  v = ui();
  vi.stubGlobal("fetch", vi.fn());
  Object.assign(session, { isGlobalStaff: true, role: "SUPER_ADMIN", query: "" });
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const provider = (id) => ({
  id,
  revision: "r-" + id,
  ready: true,
  name: "Prestador " + id,
  email: id + "@example.org",
  companies: [{ id: "company-" + id, name: "Sede " + id }],
});

it("keeps restricted users out of both administrative views", async () => {
  session.role = "SCOPED_PROVIDER";
  session.isGlobalStaff = false;
  await v.render(
    <>
      <Access />
      <Britania />
    </>
  );
  expect(body()).toContain("exclusivo");
  expect(body()).toContain("acesso administrativo");
  expect(fetch).not.toHaveBeenCalled();
});
it.each(["provider=individual", ""])(
  "shows the account preview error without creating accounts (%s)",
  async (query) => {
    session.query = query;
    reply({ error: "Equipe sem autorização" });
    await v.render(<Access />);
    expect(body()).toContain("Equipe sem autorização");
    expect(fetch).toHaveBeenCalledTimes(1);
  }
);
it("submits the reviewed revision and permits a retry after a server rejection", async () => {
  session.query = "provider=individual";
  reply(provider("individual"));
  await v.render(<Access />);
  expect(body()).toContain("Sede individual");
  await v.input("input[type=password]", "local-test");
  await click("input[type=checkbox]");
  reply({ error: "Revisão pendente" });
  await v.submit();
  expect(body()).toContain("Revisão pendente");
  reply({ alreadyExists: true });
  await v.submit();
  expect(JSON.parse(fetch.mock.lastCall[1].body)).toEqual({
    providerId: "individual",
    revision: "r-individual",
    password: "local-test",
  });
  expect(body()).toContain("senha não foi alterada");
  expect(document.querySelector("input[type=password]")).toBeNull();
});
it("skips unavailable providers, continues after a failed row and clears batch credentials", async () => {
  reply({
    providers: [
      provider("a"),
      provider("b"),
      { ...provider("c"), ready: false, reason: "Sem vínculo" },
      provider("d"),
    ],
  });
  await v.render(<Access />);
  await v.submit();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[aria-label="Selecionar Prestador c"]').disabled).toBe(true);
  for (const id of ["a", "a", "a", "b", "d"])
    await click('[aria-label="Selecionar Prestador ' + id + '"]');
  await v.input("input[type=password]", "local-test");
  await click("input[type=checkbox]:not([aria-label])");
  reply({ error: "Cadastro desatualizado" });
  reply({ alreadyExists: true });
  reply({});
  await v.submit();
  expect(fetch.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body).providerId)).toEqual([
    "a",
    "b",
    "d",
  ]);
  for (const status of ["Cadastro desatualizado", "senha preservada", "Nenhum convite enviado"])
    expect(body()).toContain(status);
  expect(document.querySelector("input[type=password]").value).toBe("");
});

it("previews a FAP dossier locally, retains rejected data and filters saved history by site and name", async () => {
  const dossier = {
    sourceName: "sample.zip",
    cases: ["A", "B"].map((key) => ({
      key,
      name: "Pessoa " + key,
      sourceCnpj: key,
      reportedCnpjs: ["B"],
      jobTitles: ["Analista"],
      cost: null,
      hasRegistration: key === "A",
      leaves: key === "A" ? [{ reason: "Transferência" }] : [],
    })),
  };
  reply({ error: "Base indisponível" });
  await v.render(<Britania />);
  expect(body()).toContain("Base indisponível");
  for (const ext of ["zip", "csv"]) {
    const file = new File(["fake"], "sample." + ext);
    Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(4) });
    const field = document.querySelector('input[accept=".' + ext + '"]');
    Object.defineProperty(field, "files", { value: [file] });
    await act(async () => {
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  session.inspect.mockRejectedValueOnce(new Error("ZIP inválido")).mockResolvedValueOnce(dossier);
  await v.click("Conferir pacote");
  expect(body()).toContain("ZIP inválido");
  await v.click("Conferir pacote");
  expect(body()).toContain("2 colaboradores");
  expect(fetch).toHaveBeenCalledTimes(1);
  reply({ error: "Revisar dossiê" });
  await v.click("Salvar dossiê");
  expect(body()).toContain("Revisar dossiê");
  reply({});
  await v.click("Salvar dossiê");
  expect(JSON.parse(fetch.mock.lastCall[1].body)).toEqual(dossier);
  expect(body()).toContain("Transferência");
  expect(body()).toContain("Divergência de CNPJ");
  await v.input("select", "B");
  expect(body()).not.toContain("Pessoa A");
  expect(body()).toContain("Pessoa B");
  await v.input("input:not([type=file])", "Pessoa A");
  expect(document.querySelectorAll("details")).toHaveLength(0);
  await v.render(null);
  reply({ dossier });
  await v.render(<Britania />);
  expect(fetch.mock.lastCall[1]).toMatchObject({
    cache: "no-store",
    headers: { Authorization: "Bearer local" },
  });
  expect(body()).toContain("Pessoa A");
  expect(body()).toContain("Pessoa B");
  expect(body()).toContain("Transferência");
});
it("filters the admission queue and drops stale results on a failed refresh", async () => {
  reply({
    records: ["Centro", "Sul"].map((unit) => ({
      name: "Pessoa " + unit,
      unit,
      owner: "Equipe",
      stage: "Recebido",
      available: "12/04",
      received: "14/04",
    })),
  });
  await v.render(<AvpAdmissionsPanel />);
  expect(body()).toContain("sem protocolo");
  expect(body()).toContain("sem comprovante");
  await v.input('[aria-label="Buscar admissional"]', "sul");
  expect(body()).toContain("Pessoa Sul");
  expect(body()).not.toContain("Pessoa Centro");
  reply({ error: "Sem acesso à fila" });
  await v.click("Atualizar fila");
  expect(body()).toContain("Sem acesso à fila");
  expect(body()).not.toContain("Pessoa Sul");
});
it("requires a file and a valid employer before sending a separate signed ASO payload", async () => {
  const receive = vi.fn().mockResolvedValue(true);
  await v.render(<AvpAsoReceipt busy={false} onReceive={receive} />);
  await v.submit();
  expect(body()).toContain("15 MB");
  // JSDOM does not populate the file in FormData from a synthetic file input.
  const pdf = new File(["%PDF-"], "signed.pdf", { type: "application/pdf" });
  const originalGet = FormData.prototype.get;
  vi.spyOn(FormData.prototype, "get").mockImplementation(function (key) {
    return key === "file" ? pdf : originalGet.call(this, key);
  });
  for (const [name, value] of Object.entries({
    employee: "Pessoa Teste",
    company: "Empresa",
    companyCnpj: "000",
    examType: "Admissional",
    examDate: "2026-05-01",
    receivedDate: "2026-05-02",
    source: "Remessa A",
  }))
    await v.input("[name=" + name + "]", value);
  await click("[name=onlySignedAso]");
  await v.submit();
  expect(receive).not.toHaveBeenCalled();
  expect(body()).toContain("Confira o CNPJ");
  await v.input("[name=companyCnpj]", "11.222.333/0001-81");
  await v.submit();
  expect(receive).toHaveBeenCalledTimes(1);
  const [payload] = receive.mock.lastCall;
  expect(JSON.parse(payload.get("receipt"))).toMatchObject({
    companyCnpj: "11222333000181",
    onlySignedAso: true,
  });
  expect(originalGet.call(payload, "file").name).toBe("signed.pdf");
  expect(document.querySelector("[name=employee]").value).toBe("");
});
