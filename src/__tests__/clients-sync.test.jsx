import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui, deferred } from "../../tests/ui/harness";
import { AVP_TEST_ASOS } from "./avp-test-fixture";
import {
  GrupoAvpSheetSyncModal as Modal,
  DEFAULT_AVP_SHEET_URL,
} from "../components/clients/grupo-avp-sheet-sync-modal";
import { GrupoAvpAsoManager as Manager } from "../components/clients/grupo-avp-aso-manager";
const m = vi.hoisted(() => ({
  user: { uid: "agent", getIdToken: async () => "local" },
  auth: {},
  toast: vi.fn(),
  update: vi.fn(),
  refresh: vi.fn(),
  close: vi.fn(),
  merge: vi.fn(),
  parse: vi.fn(),
  excel: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => m, useAuth: () => m.auth }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));
vi.mock("../hooks/use-avp-queue", () => ({
  useAvpQueue: () => ({
    asosList: m.rows,
    campaignCount: { additional: 0, pending: 0 },
    syncState: { status: "CONNECTED", checkedAt: "2026-01-02" },
    source: { url: "https://example.org" },
    refresh: m.refresh,
    updateAsos: m.update,
  }),
}));
vi.mock("../lib/avp-sheet-importer", async (orig) => ({
  ...(await orig()),
  parseSpreadsheetText: m.parse,
  parseExcelBuffer: m.excel,
  mergeSpreadsheetData: m.merge,
}));
vi.mock("../components/ui/select", () => import("../../tests/ui/native-select"));
vi.mock("../components/clients/grupo-avp-queue-map", () => ({
  GrupoAvpQueueMap: ({ onSelectCityFilter }) => (
    <button onClick={() => onSelectCityFilter("Lago")}>Selecionar Lago</button>
  ),
}));
vi.mock("../components/clients/grupo-avp-redundancy-modal", () => ({
  GrupoAvpRedundancyModal: ({ open }) => (open ? "Radar aberto" : null),
}));
vi.mock("../components/clients/avp-clinic-alternatives", () => ({
  AvpClinicAlternatives: () => null,
}));
let v;
const key = "nai_grupo_avp_sheet_sync_config:agent";
const body = () => document.body.textContent;
const mount = () =>
  v.render(<Modal open currentAsos={[]} onApplyUpdate={m.update} onOpenChange={m.close} />);
const merge = {
  success: true,
  mergedAsos: [AVP_TEST_ASOS[0]],
  addedCount: 1,
  updatedCount: 0,
  unchangedCount: 0,
  totalParsed: 1,
  errors: ["Linha 9 em branco"],
  diffLog: [{ colaborador: "Pessoa nova", campo: "Status", valorNovo: "Agendado" }],
};
beforeEach(() => {
  vi.resetAllMocks();
  v = ui();
  vi.stubGlobal("fetch", vi.fn());
  m.auth.currentUser = m.user;
  m.merge.mockReturnValue(merge);
  m.parse.mockReturnValue([{ status: "AGENDADO" }]);
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem(key);
});
async function manual() {
  await mount();
  await act(async () => {
    v.button("Importação de Arquivo").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
}
async function upload(file) {
  const field = document.querySelector("input[type=file]");
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  await act(async () => {
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const toast = (title) => expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title }));
it("does not fetch an invalid link or continue after the account changes", async () => {
  localStorage.setItem(key, "{}");
  await mount();
  const url = 'input[placeholder^="https"]';
  expect(document.querySelector(url).value).toBe(DEFAULT_AVP_SHEET_URL);
  await v.input(url, "invalido");
  await v.click("Sincronizar Agora");
  toast("Confira o link da planilha");
  await v.input(url, DEFAULT_AVP_SHEET_URL);
  m.auth.currentUser = null;
  await v.click("Sincronizar Agora");
  expect(body()).toContain("Entre novamente");
  expect(fetch).not.toHaveBeenCalled();
});
it("rejects bad replies and keeps the row-level warnings and actual changes visible on success", async () => {
  await mount();
  for (const [data, msg] of [
    [{ error: "Sem acesso" }, "Sem acesso"],
    [{ success: true }, "resposta da planilha é inválida"],
    [{ success: true, mergeResult: merge }, "Linha 9 em branco"],
  ]) {
    fetch.mockResolvedValueOnce({ ok: !data.error, json: async () => data });
    await v.click("Sincronizar Agora");
    expect(body()).toContain(msg);
  }
  expect(m.update).toHaveBeenCalledTimes(1);
  expect(body()).toContain("Pessoa nova");
});
it("recovers from invalid stored JSON and treats unavailable storage as non-fatal", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  localStorage.setItem(key, "{");
  await mount();
  expect(warn).toHaveBeenCalled();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw Error("Quota");
  });
  await v.input('input[placeholder^="https"]', "invalido");
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("salvar config"), expect.any(Error));
  await act(async () => document.querySelector("[role=switch]").click());
  await v.input("select", "120");
  expect(JSON.parse(localStorage.getItem(key))).toMatchObject({
    pollInterval: 120,
    autoSyncEnabled: true,
  });
});
it("checks the upload size before reading it and refuses empty and malformed files", async () => {
  await manual();
  await v.click("Escolher Arquivo");
  await upload({ name: "big.csv", size: 5000001 });
  toast("Arquivo excede 5 MB");
  m.parse.mockReturnValueOnce([]);
  await upload({ name: "empty.csv", text: async () => "" });
  toast("Arquivo Vazio ou Incompatível");
  m.excel.mockRejectedValueOnce(Error("corrupt"));
  await upload({ name: "data.xlsx", arrayBuffer: async () => new ArrayBuffer(0) });
  toast("Erro ao Ler Arquivo");
  expect(m.update).not.toHaveBeenCalled();
});
it("keeps a manual preview open across queue changes and a rejected update", async () => {
  await manual();
  await upload({ name: "list.csv", text: async () => "status\nAGENDADO" });
  toast("Arquivo Processado!");
  const apply = () => v.click("Aplicar Alterações");
  m.merge.mockReturnValueOnce({ ...merge, errors: [] });
  await apply();
  toast("A fila mudou");
  expect(m.update).not.toHaveBeenCalled();
  await apply();
  m.merge.mockReturnValueOnce({ ...merge, success: false });
  await apply();
  toast("Confira a importação");
  expect(m.update).not.toHaveBeenCalled();
  m.update.mockReturnValueOnce(false);
  await apply();
  toast("Alteração não aplicada");
  expect(m.close).not.toHaveBeenCalled();
  await apply();
  expect(m.close).toHaveBeenCalledWith(false);
});
it("discards delayed file reads, including failures, after the pasted data replaces them", async () => {
  await manual();
  for (const failed of [false, true]) {
    const read = deferred();
    await upload({ name: "file.csv", text: () => read.promise });
    await v.input("textarea", failed ? "Second" : "First");
    await act(async () => {
      if (failed) read.reject(Error("stale"));
      else read.resolve("late data");
    });
  }
  expect(m.toast).not.toHaveBeenCalled();
  m.parse.mockReturnValueOnce([]).mockImplementationOnce(() => {
    throw Error("invalid");
  });
  await v.click("Processar Texto Colado");
  toast("Formato Inválido");
  await v.click("Processar Texto Colado");
  toast("Erro no Processamento");
});
it("filters queue states, copies a selected record and requests a managed sync", async () => {
  const statuses = [
    "2 VIA ASO",
    "CADASTRANDO NO SOC",
    "REAGENDAMENTO",
    "AG. RETORNO CLINICA",
    "ENVIAR COMPROV. PAG",
    "OUTRO",
    "AGENDADO",
    "NÃO INICIADO",
    "EXAME FEITO",
  ];
  m.rows = statuses.map((status, i) => ({
    ...AVP_TEST_ASOS[i],
    cidade: i ? "Rio" : "Lago",
    status,
  }));
  const writeText = vi.fn().mockResolvedValue();
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
  try {
    await v.render(<Manager />);
    expect(body()).toContain("Comprovante PIX");
    for (const label of ["Agendados", "Não Iniciados", "Exames Feitos", "Solicitações na fila"]) {
      await act(async () =>
        [...document.querySelectorAll("span")].find((el) => el.textContent.trim() === label).click()
      );
      expect(document.querySelectorAll("tbody tr")).toHaveLength(
        label === "Solicitações na fila" ? statuses.length : 1
      );
    }
    await v.click("Selecionar Lago");
    expect(scroll).toHaveBeenCalled();
    expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
    await act(async () => document.querySelector("tbody tr").click());
    await v.click("Copiar Mensagem WhatsApp");
    expect(writeText).toHaveBeenCalledTimes(1);
    await v.click("Close");
    await v.click("Importar / Google Drive");
    const refresh = [...document.querySelectorAll("[role=dialog] button")].find(
      (el) => el.textContent.trim() === "Atualizar agora"
    );
    await act(async () => refresh.click());
    expect(m.refresh).toHaveBeenCalledTimes(1);
    expect(m.refresh).toHaveBeenCalledWith(true);
    await v.click("Fechar");
    await act(async () =>
      document.querySelector('[title^="Clique para abrir configurações"]').click()
    );
    await v.click("Restaurar Lista");
    expect(m.update).toHaveBeenCalled();
    await v.click("Fechar");
    await v.click("Rede & Contingência");
    expect(body()).toContain("Radar aberto");
  } finally {
    delete HTMLElement.prototype.scrollIntoView;
  }
});
