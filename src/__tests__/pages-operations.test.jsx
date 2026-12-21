import React, { act } from "react";
import { it, vi, expect, beforeEach } from "vitest";
import { setupPages, clickTwice, find, change, click, text, all, response } from "./pages-dom";
import Kiosk from "../app/ppe-kiosk/page";
import PPE from "../app/ppe-management/page";
import Training from "../app/trainings/page";
import Rnc from "../app/non-conformities/page";
import Clock from "../app/time-tracking/page";
import Ergonomics from "../app/reports/industrial-ergonomics/page";
const state = vi.hoisted(() => ({
  user: { uid: "u", getIdToken: async () => "t" },
  role: "ADMIN",
  activeClientId: "a",
  canBrowseAllCompanies: true,
  toast: vi.fn(),
  save: vi.fn(),
  extract: vi.fn(),
  transfer: vi.fn(),
  companies: [{ id: "a", name: "Fábrica" }],
  employees: [{ id: "e", name: "Pessoa A", contractType: "CLT" }],
  ppe_deliveries: [
    { id: "1", caStatus: "WARNING" },
    { id: "2", caStatus: "CANCELADO" },
  ],
  non_conformities: [
    { id: "n1", companyId: "a", description: "Desvio A", plan5W2H: [{ what: "Verificar item" }] },
  ],
}));
vi.mock("../firebase", () => ({
  useUser: () => state,
  useStorage: () => state.storage,
  useFirestore: () => "db",
  useMemoFirebase: (f) => f(),
  useDoc: () => ({ data: null }),
  useCollection: (path) => ({ data: state[path?.split("/").at(-1)] || [], isLoading: false }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => state }));
vi.mock("../hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({ data: state.companies }),
}));
vi.mock("../hooks/use-toast", () => ({ useToast: () => state }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "t" }));
vi.mock("../ai/flows/ppe-sheet-ocr-flow", () => ({ extractPpeSheetData: state.extract }));
vi.mock("firebase/firestore", () => {
  const path = (_db, ...parts) => parts.join("/");
  return {
    collection: path,
    doc: path,
    query: (ref) => ref,
    orderBy: vi.fn(),
    where: vi.fn(),
    setDoc: state.save,
    addDoc: state.save,
    serverTimestamp: () => "now",
    runTransaction: async (_db, fn) =>
      fn({ get: async () => ({ exists: () => false }), set: vi.fn() }),
  };
});
vi.mock("firebase/storage", () => ({ ref: (_s, p) => p, uploadString: state.transfer }));
vi.mock("../components/sst/analysis-link", () => ({ SstAnalysisLink: () => null }));
vi.mock("next/link", () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }));
vi.mock("../components/ui/select", () => ({
  Select: ({ children, onValueChange, value }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectValue: () => null,
  SelectTrigger: () => null,
  SelectContent: ({ children }) => children,
  SelectItem: ({ children, value }) => <option value={value}>{children}</option>,
}));
vi.mock("../lib/real-data", () => ({
  REAL_COMPANIES: state.companies,
  REAL_TRAININGS: [
    {
      id: "tr",
      companyId: "a",
      companyName: "Fábrica",
      title: "Trabalho em altura",
      nrs: ["NR-35"],
      totalHours: 8,
      status: "completed",
      students: [{ id: "e", name: "Pessoa A", status: "certified" }],
    },
    {
      id: "tr2",
      companyId: "b",
      companyName: "Depósito",
      title: "Curso de outra unidade",
      nrs: [],
      students: [],
    },
  ],
  BRITANIA_AEP_DATA: {
    setor: "Produção",
    estatisticas: {},
    diretrizes: {},
    postosCriticos: [{ seq: 1, atv: "Conferência sintética", queixa: "Exemplo" }],
  },
}));
const { render, api } = setupPages();
const submit = () =>
  act(async () => {
    document
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
beforeEach(() => {
  vi.clearAllMocks();
  state.activeClientId = "a";
  state.storage = "storage";
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
it("filtra a matriz e os certificados pelo cliente e avisa que o check-in está indisponível", async () => {
  await render(<Training />);
  expect(text()).toContain("Curso de outra unidade");
  await change("select", "a");
  expect(text()).not.toContain("Curso de outra unidade");
  expect(text()).toContain("NR-35");
  await click("Check-in Digital");
  expect(text()).toContain("Nenhuma presença é registrada aqui");
  await click("Fechar Painel");
  await act(async () => {
    find("Certificados").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  });
  expect(text()).toContain("Pessoa A");
  expect(text()).toContain("Validade não informada");
});
it("apresenta os postos críticos fornecidos pela avaliação", async () => {
  await render(<Ergonomics />);
  expect(text()).toContain("Conferência sintética");
});
it("abre detalhes de não conformidade pelo teclado e fecha com Escape ou botão", async () => {
  await render(<Rnc />);
  for (const key of ["Enter", " "]) {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    await act(async () => {
      find(/Desvio A/, "tr").dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(true);
    expect(text()).toContain("Verificar item");
    if (key === "Enter") await click("Fechar detalhes");
    else
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
    expect(text()).not.toContain("Verificar item");
  }
});
it("identifica corretamente as batidas após a entrada e interrompe o relógio ao mudar de acesso", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  api.mockResolvedValue(response({ punch: { time: "12:00:00", reference: "id" } }));
  await render(<Clock />);
  await act(async () => {
    vi.advanceTimersByTime(1000);
  });
  await change("select", "e");
  for (const name of [/Saída Almoço/, /Volta Almoço/, /Saída Expediente/]) await click(name);
  const payloads = api.mock.calls.map(([, o]) => JSON.parse(o.body));
  expect(payloads).toEqual(
    ["almoco_saida", "almoco_retorno", "saida"].map((type) => ({
      companyId: "a",
      employeeId: "e",
      type,
    }))
  );
  state.activeClientId = "unauthorized";
  await render(<Clock />);
  expect(text()).toContain("Selecione uma empresa autorizada");
});
it("mostra alertas de validade e recusa formulários incompletos sem registrar entregas", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-20T12:00:00Z"));
  await render(<PPE />);
  expect(text()).toContain("C.A. Cancelado MTE");
  expect(text()).toContain("Vence em <30d");
  await click("Ver Catálogo");
  await click("Cadastrar EPI");
  await submit();
  expect(state.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Preencha todos os campos obrigatórios." })
  );
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await click("Nova Entrega Digital");
  const select = all("#ppe-delivery-equipment")[0];
  await change(select, select.options[1].value);
  await submit();
  expect(state.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Bloqueio de Conferência NR-06 pendente" })
  );
  await click("Cancelar");
  expect(state.save).not.toHaveBeenCalled();
});
it("impede entrega manual ou por ficha sem indicar a empresa", async () => {
  state.activeClientId = "all";
  state.extract.mockResolvedValueOnce({
    nomeColaborador: "Pessoa A",
    itens: [{ epiNome: "Calçado", numeroCA: "1", quantidade: 1 }],
  });
  await render(<PPE />);
  await click("Nova Entrega Digital");
  await submit();
  expect(state.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Empresa não selecionada" })
  );
  await click("Cancelar");
  await click("Scanner Neural OCR");
  await change("#ppe-sheet-text", "Ficha de teste");
  await click("Extrair dados da ficha");
  await click("Salvar itens para conferência");
  expect(state.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: expect.stringContaining("uma empresa específica") })
  );
  expect(state.save).not.toHaveBeenCalled();
});
it("exige conexão para registro fotográfico e limpa o colaborador após gravar a entrega simulada", async () => {
  const stop = vi.fn();
  vi.stubGlobal(
    "navigator",
    Object.create(navigator, {
      mediaDevices: { value: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) } },
      geolocation: {
        value: { getCurrentPosition: (cb) => cb({ coords: { latitude: 1, longitude: 2 } }) },
      },
    })
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,YQ==");
  state.storage = null;
  await render(<Kiosk />);
  await change(all("select")[1], "e");
  await change(all("input")[0], "Luva");
  await change(all("input")[1], "12345");
  await click(/Prosseguir para Registro/);
  await click(/CONFIRMAR ENTREGA/);
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Registro incompleto" })
  );
  expect(state.save).not.toHaveBeenCalled();
  state.storage = "storage";
  await render(<Kiosk />);
  Object.defineProperties(all("video")[0], {
    videoWidth: { value: 30 },
    videoHeight: { value: 20 },
  });
  await click(/CONFIRMAR ENTREGA/);
  expect(state.save).toHaveBeenCalledWith(
    expect.stringContaining("companies/a/ppe_deliveries/"),
    expect.objectContaining({
      employeeId: "e",
      gpsLocation: "1.000000, 2.000000",
      status: "ENTREGUE",
    })
  );
  expect(stop).toHaveBeenCalled();
  await click("Nova Entrega de EPI");
  expect(all("select")[1].value).toBe("");
});

it("envia uma única marcação mesmo com ativação dupla do botão de ponto", async () => {
  api.mockResolvedValue(response({ punch: { time: "12:00:00", reference: "id" } }));
  await render(<Clock />);
  await change("select", "e");
  await clickTwice(/Saída Almoço/);
  expect(api).toHaveBeenCalledTimes(1);
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({
    companyId: "a",
    employeeId: "e",
    type: "almoco_saida",
  });
});
