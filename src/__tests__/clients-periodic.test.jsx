import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import { AvpPeriodicControlPanel as Control } from "../components/clients/avp-periodic-control";
import { AvpPeriodicWork as Work } from "../components/clients/avp-periodic-work";
import {
  buildAvpPeriodicControl,
  CAMPAIGN_HEADERS,
  PROVIDER_HEADERS,
  PRICE_HEADERS,
} from "../lib/avp-periodic-control";
const session = vi.hoisted(() => ({
  role: "ADMIN",
  user: { uid: "operator", getIdToken: async () => "local" },
}));
vi.mock("../firebase", () => ({ useUser: () => session }));
const body = () => document.body.textContent;
const reply = (data) =>
  fetch.mockResolvedValueOnce({
    ok: !data.error,
    json: async () => data,
    blob: async () => new Blob(),
  });
let v, downloads, revoke;
beforeEach(() => {
  v = ui();
  vi.stubGlobal("fetch", vi.fn());
  downloads = [];
  revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:test";
      static revokeObjectURL = revoke;
    }
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
    downloads.push(this.download);
  });
});
afterEach(async () => {
  await v.cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function campaign() {
  const records = Array.from({ length: 52 }, (_, i) => {
    const fields = Array(31).fill("");
    Object.assign(fields, {
      0: String(i + 1),
      1: i === 51 ? "Vila inexistente" : "Fortaleza",
      2: "CE",
      3: "Pessoa " + (100 + i),
      4: String(i + 1).padStart(11, "0"),
      6: "Agendado",
      22: "01/01/2020",
      28: "OK - vence na campanha",
      30: String(i + 2),
    });
    return fields;
  });
  const data = buildAvpPeriodicControl(
    [CAMPAIGN_HEADERS, ...records],
    [
      PROVIDER_HEADERS,
      ["Clínica teste", "", "00000000000001", "Fortaleza", "CE", "", "", "", "", "", "Não", "2"],
    ],
    [
      PRICE_HEADERS,
      [
        "Outra clínica",
        "Recife/PE",
        50,
        "Exame ocupacional / ASO",
        "Preço informado",
        "2026-10-20",
        "",
        "B",
        "00000000000002",
        "",
        "10",
      ],
    ]
  );
  data.unmatchedPrices = [
    { clinic: "Outra clínica", city: "Recife", uf: "PE", cents: 5000, reference: "B" },
  ];
  data.clinics[0].addresses = ["Rua da clínica"];
  data.clinics[0].emails = ["clinic@example.org"];
  return data;
}
it("links a keyboard map selection to the list, handles unlocated cities and paginates the campaign", async () => {
  const data = campaign();
  reply(data);
  await v.render(<Control />);
  expect(body()).toContain("Sem posição confirmada");
  await act(async () => {
    document
      .querySelector('g[role="button"]')
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(body()).toContain("Página 1 de 2");
  await v.click("Próxima");
  expect(body()).toContain("Página 2 de 2");
  await v.click("Anterior");
  await v.input('[aria-label="Cidade da campanha"]', "");
  await v.input('[aria-label="Status do periódico"]', "all");
  await v.input('[aria-label="Filtrar conferência dos periódicos"]', "review");
  await v.click("Cards por cidade");
  await v.click("Fortaleza/CE");
  await v.click("Pessoa 100");
  expect(document.querySelector('[aria-label="Buscar no controle de periódicos"]').value).toBe(
    "Pessoa 100"
  );
  await v.input('[aria-label="Buscar no controle de periódicos"]', "");
});
it("filters clinics missing clinical prices without treating other exams as an ASO quote", async () => {
  const data = campaign();
  const clinic = data.clinics[0];
  const price = { clinical: true, cents: 3000, description: "ASO", reference: "Ref" };
  data.clinics = [
    { ...clinic, prices: [{ ...price, clinical: false }] },
    { ...clinic, cnpj: "00000000000004", name: "Clínica cotada", prices: [price] },
  ];
  reply(data);
  await v.render(<Control />);
  await v.click("Cobertura por cidade");
  await v.click("Fortaleza/CE");
  expect(body()).toContain("Clínica cotada");
  await v.input('[aria-label="Filtrar valores das clínicas"]', "missing");
  expect(body()).not.toContain("Clínica cotada");
  expect(body()).toContain("Clínica teste");
});
it("exports the filtered coverage, opens the linked clinic and checks the contract before downloading", async () => {
  const data = campaign();
  reply(data);
  await v.render(<Control />);
  await v.click("Cobertura por cidade");
  await v.input('[aria-label="Filtrar cobertura"]', "missing");
  await v.click("Exportar cobertura CSV");
  expect(downloads).toEqual(["AVP_Cobertura_Credenciamento.csv"]);
  expect(revoke).toHaveBeenCalledTimes(1);
  await v.click("Fortaleza/CE");
  await v.input('[aria-label="Filtrar valores das clínicas"]', "missing");
  expect(body()).toContain("Rua da clínica");
  expect(body()).toContain("Outra clínica");
  reply({ error: "Modelo indisponível" });
  await v.click("Modelo de contrato");
  expect(body()).toContain("Modelo indisponível");
  await v.click("Close");
  reply({ ready: false, canUpload: true, name: "original.docx" });
  await v.click("Preparar contrato");
  const field = document.querySelector('input[accept=".docx"]');
  Object.defineProperty(field, "files", { value: [new File(["modelo"], "modelo.docx")] });
  reply({});
  await act(async () => {
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(body()).toContain("Modelo original cadastrado");
  expect(fetch.mock.lastCall[1].body.get("file").name).toBe("modelo.docx");
  vi.useFakeTimers();
  reply({});
  await v.click("Baixar modelo original");
  expect(v.button("Baixar minuta Word").disabled).toBe(true);
  reply({ pending: [], text: "Minuta sintética" });
  await v.click("Conferir minuta");
  for (const label of ["Baixar minuta Word", "Baixar rascunho de e-mail"]) {
    reply({});
    await v.click(label);
  }
  expect(downloads.slice(1)).toEqual([
    "original.docx",
    "Minuta_Credenciamento_NEXTCON.docx",
    "Rascunho_Email_Credenciamento.eml",
  ]);
  await act(async () => vi.advanceTimersByTime(1000));
  expect(revoke).toHaveBeenCalledTimes(4);
  await v.input('[role="dialog"] input[type=text]', "Novo nome");
  expect(v.button("Baixar minuta Word").disabled).toBe(true);
});
it("reloads on visibility and after validating the new accreditation source", async () => {
  const data = campaign();
  reply(data);
  await v.render(<Control />);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  reply(data);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  reply({ error: "Revisar origem" });
  await v.click("Fontes e atualização");
  expect(body()).toContain("Revisar origem");
  await v.click("Fontes e atualização");
  reply({ revision: "v1", campaignUrl: "a", accreditationUrl: "b" });
  await v.click("Fontes e atualização");
  await v.input('[aria-label="Planilha de credenciamento"]', "nova");
  reply({ revision: "v2", sourceRows: 52, municipalities: 2, clinics: 1 });
  reply(data);
  await v.click("Validar e conectar fontes");
  expect(JSON.parse(fetch.mock.calls.at(-2)[1].body)).toMatchObject({
    revision: "v1",
    accreditationUrl: "nova",
  });
  expect(fetch.mock.lastCall[0]).toContain("/periodic-control");
});
function card(i, stage) {
  const hash = String(i).padStart(64, "0");
  return {
    id: "periodico-2026-" + hash,
    sourceVersion: hash,
    revision: 0,
    state: null,
    stage,
    blocked: false,
    sourceChanged: false,
    overdue: false,
    person: {
      id: "id-" + i,
      name: "Pessoa " + i,
      city: "Fortaleza",
      uf: "CE",
      cityKey: "FORTALEZA|CE",
      unit: "Unidade",
      status: "Agendado",
      review: "Conferir",
      classification: "review",
      duplicateRows: 0,
      phone: "",
      email: "",
      sourceRows: [i + 1],
      workIdentityComplete: true,
    },
  };
}
it("keeps failed history reads separate, validates stage-specific evidence and handles a failed save", async () => {
  fetch.mockRejectedValueOnce(Error("Sem rede"));
  await v.render(<Work />);
  expect(body()).toContain("Sem rede");
  reply({ checkedAt: "2026-01-01", cards: [card(1, "agendar"), card(2, "conferir_esocial")] });
  await v.click("Atualizar cards");
  await v.click("Colaboradores");
  await v.click("Cidades");
  await v.click("Abrir colaboradores de Fortaleza/CE");
  await v.click("Ativos (2)");
  await v.input('[aria-label="Cidade dos registros"]', "FORTALEZA|CE");
  await v.click("Colaboradores");
  const history = "Histórico e evidências de Pessoa 1 — Unidade";
  reply({ error: "Revisar acesso" });
  await v.click(history);
  expect(body()).toContain("Revisar acesso");
  fetch.mockRejectedValueOnce(Error("Falha de leitura"));
  await v.click(history);
  expect(body()).toContain("Falha de leitura");
  await v.click("Registrar próxima ação de Pessoa 1 — Unidade");
  await v.input("form select", "confirmar_realizacao");
  await v.input('form input[maxlength="240"]', "Clínica A");
  await v.input("input[type=time]", "09:45");
  await v.click("Cancelar");
  expect(document.querySelector("form")).toBeNull();
  await v.click("Registrar próxima ação de Pessoa 2 — Unidade");
  await v.input("form select", "concluido");
  await v.input('form input[minlength="5"]', "000077");
  await v.input('form label:has(option[value="not_applicable"]) select', "not_applicable");
  await v.input('form input[minlength="20"]', "Referência documental sintética");
  fetch.mockRejectedValueOnce(Error("Falha de gravação"));
  await v.submit();
  expect(body()).toContain("Falha de gravação");
  expect(JSON.parse(fetch.mock.lastCall[1].body)).toMatchObject({
    stage: "concluido",
    evidenceKind: "not_applicable",
  });
});
