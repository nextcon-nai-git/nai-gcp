import React, { act } from "react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import { AVP_TEST_ASOS } from "./avp-test-fixture";
import { GrupoAvpCredenciamentoHub } from "../components/clients/grupo-avp-credenciamento-hub";
import { GrupoAvpRedundancyModal } from "../components/clients/grupo-avp-redundancy-modal";
import {
  getStoredNationalClinics,
  saveCustomNationalClinic,
  NATIONAL_CLINICS_STORAGE_KEY,
} from "../lib/avp-national-clinics-directory";

const mock = vi.hoisted(() => ({
  toast: vi.fn(),
  copy: vi.fn(),
  open: vi.fn(),
}));
vi.mock("../hooks/use-toast", () => ({
  useToast: () => ({ toast: mock.toast }),
}));
vi.mock("../components/ui/select", () => import("../../tests/ui/native-select"));
vi.mock("../lib/avp-verified-clinics", async (importOriginal) => ({
  ...(await importOriginal()),
  VERIFIED_AVP_CLINICS: [],
}));
vi.mock("../lib/avp-clinics-data", () => ({
  GLOBAL_CLINICS_CATALOG: [
    {
      id: "one",
      name: "Alfa",
      cities: ["Rio/PR", "Lago/PR"],
      status: "ACTIVE",
    },
    { id: "two", name: "Beta", cities: ["Lago/PR"], status: "ACTIVE" },
  ],
}));
let v;
const add = (cidade, whatsapp) =>
  saveCustomNationalClinic({
    nome: "Unidade " + cidade,
    uf: "PR",
    cidade,
    telefone: whatsapp,
    whatsapp,
    endereco: "Rua A",
    email: "teste@example.org",
    especialidades: ["ASO"],
    horarioFuncionamento: "09h",
    isPoloAvp: true,
    totalAsosPolo: 4,
  });
beforeEach(() => {
  v = ui();
  vi.clearAllMocks();
  vi.stubGlobal("open", mock.open);
  vi.stubGlobal(
    "navigator",
    Object.create(navigator, {
      clipboard: {
        value: { writeText: mock.copy.mockResolvedValue(undefined) },
      },
    })
  );
});
afterEach(async () => {
  await v.cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.removeItem(NATIONAL_CLINICS_STORAGE_KEY);
});
const body = () => document.body.textContent;
async function select(i, value) {
  const select = document.querySelectorAll("select")[i];
  select.dataset.current = "yes";
  await v.input('[data-current="yes"]', value);
  delete select.dataset.current;
}
it("prefills an empty search, validates and stores only a completed manual registration", async () => {
  await v.render(<GrupoAvpCredenciamentoHub />);
  await v.click("Cadastrar clínica");
  await v.submit();
  expect(mock.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Campos Obrigatórios" })
  );
  expect(getStoredNationalClinics()).toHaveLength(0);
  await v.click("Cancelar");
  await v.click("Buscar no Google Maps");
  await v.input('input[placeholder^="Buscar"]', "Vila");
  await select(0, "PR");
  await act(async () =>
    [...document.querySelectorAll("button")]
      .filter((b) => b.textContent.includes("Google Maps"))[1]
      .click()
  );
  expect(decodeURIComponent(mock.open.mock.lastCall[0])).toMatch(/Vila.*PR/);
  await v.click("Cadastrar Clínica para este Polo");
  expect(document.querySelector("form select").value).toBe("PR");
  expect(document.querySelector('input[placeholder*="Caxias"]').value).toBe("Vila");
  for (const [placeholder, value] of [
    ["MedTrabalho", "Clínica Alfa"],
    ["Caxias", "Vila Norte"],
    ["5499", "41999990000"],
    ["3214", "4130000000"],
    ["Júlio", "Rua A"],
    ["Audiometria", "ASO, Raio-X, "],
  ])
    await v.input('input[placeholder*="' + placeholder + '"]', value);
  await v.input("form select", "SC");
  await v.submit();
  expect(getStoredNationalClinics()).toMatchObject([
    {
      nome: "Clínica Alfa",
      especialidades: ["ASO", "Raio-X"],
      whatsapp: "5541999990000",
      uf: "SC",
    },
  ]);
  await v.click("✕");
  await select(0, "ALL");
  await select(2, "MENSAGEM_ENVIADA");
  expect(getStoredNationalClinics()[0].statusCredenciamento).toBe("MENSAGEM_ENVIADA");
  await select(1, "CREDENCIADA");
  expect(body()).toContain("Nenhuma clínica encontrada");
});
it("previews an editable message separately from copying and opening the standard proposal", async () => {
  add("Rio", "41999990000");
  await v.render(<GrupoAvpCredenciamentoHub />);
  vi.useFakeTimers();
  await v.click("Copiar Texto");
  expect(mock.copy).toHaveBeenCalledTimes(1);
  expect(mock.open).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(2500));
  vi.useRealTimers();
  await v.click("Ver / Editar");
  await v.click("Cancelar");
  expect(mock.open).not.toHaveBeenCalled();
  await v.click("Ver / Editar");
  await v.click("Close");
  expect(document.querySelector("textarea")).toBeNull();
  await v.click("Enviar WhatsApp");
  expect(mock.open.mock.lastCall[0]).toContain("wa.me/5541999990000");
  await v.click("Ver / Editar");
  await v.input("textarea", "Proposta & dados");
  await v.click("Disparar Agora");
  expect(new URL(mock.open.mock.lastCall[0]).searchParams.get("text")).toBe("Proposta & dados");
  expect(mock.copy).toHaveBeenLastCalledWith("Proposta & dados");
  expect(document.querySelector("textarea")).toBeNull();
});
it("refuses a contact without valid digits in the preview", async () => {
  add("Rio", "12");
  await v.render(<GrupoAvpCredenciamentoHub />);
  await v.click("Ver / Editar");
  await v.click("Disparar Agora");
  expect(mock.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "WhatsApp Inválido" }));
  expect(mock.open).not.toHaveBeenCalled();
});
it("classifies redundancy by active units and filters by clinic, location and contingency", async () => {
  const close = vi.fn();
  add("Rio", "41999990000");
  add("Vila", "1");
  const rows = ["Lago", "Rio", "Vila"].map((cidade) => ({
    ...AVP_TEST_ASOS[0],
    cidade,
    uf: "PR",
  }));
  await v.render(<GrupoAvpRedundancyModal open currentAsos={rows} onOpenChange={close} />);
  for (const [card, city] of [
    ["Zero Clínicas", "VILA"],
    ["Apenas 1 Clínica", "RIO"],
    ["Resilientes (2+)", "LAGO"],
  ]) {
    await act(async () =>
      [...document.querySelectorAll("span")].find((el) => el.textContent.trim() === card).click()
    );
    expect(body()).toContain(city);
    expect(
      [...document.querySelectorAll("button")].filter((b) =>
        b.textContent.includes("Copiar Mensagem")
      )
    ).toHaveLength(1);
  }
  await v.click("Vulneráveis");
  await v.click("WhatsApp 1-Clique");
  expect(mock.open).toHaveBeenCalledTimes(1);
  await v.click("Críticos");
  await v.click("WhatsApp 1-Clique");
  expect(mock.open).toHaveBeenCalledTimes(1);
  expect(mock.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "WhatsApp Indisponível" })
  );
  await v.click("Resilientes (1)");
  await v.click("Copiar Mensagem");
  expect(mock.copy).toHaveBeenCalledTimes(2);
  await v.click("Todos (3)");
  await v.input('input[placeholder^="Buscar polo"]', "beta");
  expect(body()).toContain("LAGO");
  expect(body()).not.toContain("VILA");
  await v.click("Fechar");
  expect(close).toHaveBeenCalledWith(false);
});
