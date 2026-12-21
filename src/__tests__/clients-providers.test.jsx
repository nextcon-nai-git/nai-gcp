import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import Page from "../app/providers/page";
const m = vi.hoisted(() => ({
  user: { uid: "synthetic" },
  db: {},
  role: "ADMIN",
  companyId: "nextcon",
  activeClientId: "all",
  reserve: vi.fn(),
  update: vi.fn(),
  toast: vi.fn(),
  lookup: vi.fn(),
  parse: vi.fn(),
  ai: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => m,
  useStorage: () => ({}),
  useFirestore: () => m.db,
  useMemoFirebase: (f) => f(),
  useCollection: (type) => ({
    data: type === "providers" ? m.providers : m.companies,
    error: m.errors[type],
    isLoading: false,
  }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => m }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "local" }));
vi.mock("../actions/company-enrichment", () => ({ enriquecerDadosEmpresa: m.lookup }));
vi.mock("../ai/flows/provider-contract-analysis-flow", () => ({ analyzeProviderContract: m.ai }));
vi.mock("../components/access/user-access-settings", () => ({ UserAccessSettings: () => null }));
vi.mock("firebase/firestore", () => ({
  collection: (_db, type) => type,
  doc: (_db, ...path) => path.join("/"),
  query: (t) => t,
  orderBy: vi.fn(),
  serverTimestamp: () => 123,
}));
vi.mock("firebase/storage", () => ({
  ref: vi.fn(),
  uploadBytes: vi.fn(),
  getDownloadURL: vi.fn(),
}));
vi.mock("../lib/provider-integrity", async (original) => ({
  ...(await original()),
  hashProviderIdentifier: async (value) => value,
  createFirestoreProviderConditionalWriteStore: () => ({}),
  createFirestoreProviderReservationStore: () => ({}),
  reserveAndWriteProvider: m.reserve,
  updateProviderIfCurrent: m.update,
}));
vi.mock("papaparse", () => ({ default: { parse: m.parse } }));
vi.mock("../components/ui/select", () => import("../../tests/ui/native-select"));

const provider = {
  id: "clinic",
  name: "Clínica exemplo",
  cnpj: "11222333000181",
  active: true,
  taxIdStatus: "verified",
  revision: 3,
  servedCompanies: ["a"],
  phone: "41999990000",
  rating: 4,
};
const body = () => document.body.textContent;
const click = (el) => act(async () => el.click());
const focus = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const toast = (title) => expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title }));
let v;
beforeEach(() => {
  v = ui();
  vi.resetAllMocks();
  m.providers = [provider];
  m.companies = [{ id: "a", name: "Empresa Alfa", active: true }];
  m.errors = {};
  m.reserve.mockResolvedValue({ status: "confirmed" });
  m.update.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(async () => {
  vi.useRealTimers();
  await v.cleanup();
  await focus();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function file(id, file = new File(["example"], "test.csv", { type: "text/csv" })) {
  const field = document.querySelector(id);
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  await act(async () => {
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
it("keeps billing and risk previews separate and resets copied state after the timeout", async () => {
  m.providers = [
    {
      ...provider,
      nfseData: {
        numeroNfse: "demo",
        servico: { valorServicos: 10, valorLiquido: 10 },
        pagamento: { chavePix: "pix@example.org" },
      },
      boletoData: { linhaDigitavel: "1234567", valorDocumento: 10 },
      pgrReportData: {
        companyName: "Teste",
        ghes: [{ ghe: "Grupo A", count: 2, description: "Registro do grupo" }],
        actionPlan: ["Revisar risco"],
      },
    },
  ];
  const print = vi.fn(),
    writeText = vi.fn().mockResolvedValue();
  vi.stubGlobal("print", print);
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  await v.render(<Page />);
  const link = document.querySelector('[aria-label^="Preparar convite WhatsApp"]');
  link.addEventListener("click", (event) => event.preventDefault());
  await click(link);
  await act(async () => {
    document
      .querySelector('[aria-label="4 de 5 estrelas"] svg')
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await v.click("PGR DW Montec");
  expect(body()).toContain("Registro do grupo");
  expect(body()).toContain("Revisar risco");
  await v.click("Fechar");
  await focus();
  await v.click("Boleto Sicredi");
  vi.useFakeTimers();
  await v.click("Copiar Código");
  expect(writeText).toHaveBeenCalledWith("1234567");
  await act(async () => vi.advanceTimersByTime(2500));
  vi.useRealTimers();
  expect(v.button("Copiar Código")).toBeTruthy();
  await v.click("Imprimir Boleto");
  await v.click("Fechar");
  await focus();
  await v.click("NFS-e nº demo");
  await v.click("Imprimir DANFSe");
  await v.click("Fechar");
  expect(print).toHaveBeenCalledTimes(2);
});
it("keeps verified provider evaluation independent from form changes and prevents activation on a changed identifier", async () => {
  m.errors.companies = Error("unavailable");
  await v.render(<Page />);
  await v.click(provider.name);
  m.errors.companies = null;
  await v.click("Tentar carregar unidades");
  const unit = () =>
    [...document.querySelectorAll("[role=dialog] p")].find(
      (p) => p.textContent.trim() === "Empresa Alfa"
    );
  await click(unit());
  await click(unit());
  await v.click("5 estrelas");
  await v.input('[aria-label="Avaliação do prestador"] textarea', "  Atendimento pontual  ");
  await v.click("Salvar situação e avaliação");
  expect(m.update.mock.lastCall[0]).toMatchObject({
    reference: "providers/clinic",
    update: {
      rating: 5,
      ratingNote: "Atendimento pontual",
      revision: 4,
      ratingUpdatedBy: "synthetic",
    },
  });
  await v.input("input[name=cnpj]", "00000000000000");
  await v.click("Salvar situação e avaliação");
  expect(m.update).toHaveBeenCalledTimes(1);
  expect(body()).toContain("Não foi possível salvar a avaliação");
});
it("only prepares local attachments, fills the verified city and preserves it if CEP fails", async () => {
  await v.render(<Page />);
  await v.click("Novo Credenciamento");
  for (const label of ["Anexar Contrato", "Anexar Foto", "Anexar Carteira"]) await v.click(label);
  m.lookup.mockResolvedValueOnce({
    sucesso: true,
    dados: { municipio: "Vila Sul", logradouro: "Rua A", numero: "123", bairro: "Centro" },
  });
  await v.input("[name=cnpj]", provider.cnpj);
  await act(async () => {
    const lookup = v.button("Buscar CNPJ");
    lookup.click();
    lookup.click();
  });
  expect(m.lookup).toHaveBeenCalledTimes(1);
  expect(document.querySelector("[name=city]").value).toBe("Vila Sul");
  fetch.mockResolvedValueOnce({ ok: false });
  await v.input("[name=cep]", "80000000");
  await act(async () => {
    const lookup = v.button("Buscar CEP");
    lookup.click();
    lookup.click();
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  toast("Consulta de CEP indisponível");
  expect(document.querySelector("[name=city]").value).toBe("Vila Sul");
  expect(m.reserve).not.toHaveBeenCalled();
});
it("shows a failed contract review without claiming a credential was saved", async () => {
  vi.stubGlobal(
    "FileReader",
    class {
      readAsDataURL() {
        this.result = "data:application/pdf;base64,dGVzdA==";
        this.onload();
      }
    }
  );
  m.ai.mockRejectedValueOnce(Error("unavailable"));
  await v.render(<Page />);
  await v.click("Análise de Contrato");
  await file("#ai-onboarding", new File(["fake"], "demo.pdf", { type: "application/pdf" }));
  toast("Falha na Análise");
  expect(m.reserve).not.toHaveBeenCalled();
});
it("refuses an import while the provider snapshot is unavailable", async () => {
  m.errors.providers = Error("offline");
  await v.render(<Page />);
  await v.click("Importar CSV");
  await file("#provider-csv-import");
  toast("Dados indisponíveis");
  expect(m.parse).not.toHaveBeenCalled();
});
it("preserves a confirmed row on retry and includes a legacy identity appearing after preview", async () => {
  const rows = [
    { NOME: "Prestador novo", CNPJ: "04252011000110" },
    { NOME: "Prestador alternativo", CNPJ: "11444777000161" },
    { NOME: "Prestador sem documento", CNPJ: "" },
  ];
  m.parse.mockImplementationOnce((_, opts) => opts.complete({ data: rows, errors: [] }));
  m.reserve
    .mockResolvedValueOnce({ status: "confirmed" })
    .mockResolvedValueOnce({ status: "outcome_unknown" })
    .mockResolvedValueOnce({ status: "duplicate" });
  await v.render(<Page />);
  await file("#provider-csv-import");
  await v.click("Confirmar gravação dos válidos");
  expect(m.reserve).toHaveBeenCalledTimes(2);
  expect(body()).toContain("CPF/CNPJ ausente");
  const attempt = m.reserve.mock.lastCall[0].attemptId;
  m.providers = [provider, { ...provider, id: "legacy", cnpj: rows[1].CNPJ }];
  await v.render(<Page />);
  await v.click("Repetir tentativas incertas");
  expect(m.reserve).toHaveBeenCalledTimes(3);
  expect(m.reserve.mock.lastCall[0]).toMatchObject({
    attemptId: attempt,
    legacyProviderRefs: ["providers/legacy"],
  });
});
it("requires a valid attempt identifier before reserving an otherwise valid CSV record", async () => {
  m.parse.mockImplementationOnce((_, opts) =>
    opts.complete({ data: [{ NOME: "Clínica nova", CNPJ: "04252011000110" }], errors: [] })
  );
  await v.render(<Page />);
  vi.spyOn(crypto, "randomUUID").mockReturnValueOnce("");
  await file("#provider-csv-import");
  await v.click("Confirmar gravação dos válidos");
  expect(m.reserve).not.toHaveBeenCalled();
  expect(body()).toContain("Reabra a prévia para gerar uma nova chave");
});
it("checks a verified provider without a tax ID against a same-name manual draft in the transaction", async () => {
  m.providers = [{ ...provider, cnpj: "" }];
  m.reserve.mockResolvedValueOnce({ status: "duplicate" });
  await v.render(<Page />);
  await v.click("Novo Credenciamento");
  await v.input("[name=name]", provider.name);
  await v.submit();
  expect(m.reserve.mock.lastCall[0].legacyProviderRefs).toEqual(["providers/clinic"]);
  expect(m.update).not.toHaveBeenCalled();
  toast("Erro na Gravação");
});
it("sends no existing identity to reservation for an unrelated provider", async () => {
  await v.render(<Page />);
  await v.click("Novo Credenciamento");
  await v.input("[name=name]", "Clínica Nova");
  await v.input("[name=cnpj]", "04252011000110");
  await v.submit();
  expect(m.reserve.mock.lastCall[0].legacyProviderRefs).toEqual([]);
});
