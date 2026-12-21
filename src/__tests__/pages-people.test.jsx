import React, { act } from "react";
import { it, vi, expect, beforeEach } from "vitest";
import { setupPages, clickTwice, find, all, change, click, text, response } from "./pages-dom";
import Audits from "../app/audits/page";
import Employees from "../app/employees/page";
import Medical from "../app/medical-certificates/page";
import Agents from "../app/agentes-ia/page";

const state = vi.hoisted(() => ({
  user: { uid: "u", getIdToken: vi.fn() },
  isGlobalStaff: true,
  activeClientId: "a",
  role: "ADMIN",
  servedCompanies: [],
  toast: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  extract: vi.fn(),
  ask: vi.fn(),
  validate: vi.fn(),
  attachmentError: vi.fn(),
  companies: [{ id: "a", name: "Unidade A" }],
  employees: [{ id: "e", companyId: "a", name: "Pessoa A" }],
  exams: [{ examCode: "GLI" }, { examCode: "GLI" }, { examCode: "HEM" }],
}));
vi.mock("../firebase", () => ({
  useUser: () => state,
  useFirestore: () => state.db,
  useMemoFirebase: (f) => f(),
  useDoc: () => ({ data: null }),
  useAuth: () => ({ currentUser: state.user }),
  useCollection: (path) => ({ data: state[path?.split("/").at(-1)] || [], isLoading: false }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => state }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => state }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "tok" }));
vi.mock("../ai/flows/document-ocr-autofill-flow", () => ({
  extractDocumentAutofillData: state.extract,
}));
vi.mock("../ai/flows/medical-certificate-validator-flow", () => ({
  validateMedicalCertificate: state.validate,
}));
vi.mock("../actions/sesmt-agents-actions", () => ({ askSesmtAgentAction: state.ask }));
vi.mock("../components/employees/employee-create-dialog", () => ({
  EmployeeCreateDialog: ({ open, onSaved, onOpenChange, initialValues }) =>
    open ? (
      <section>
        {initialValues?.name} {initialValues?.jobTitle}
        <button
          onClick={() => {
            onSaved();
            onOpenChange(false);
          }}
        >
          Confirmar cadastro
        </button>
      </section>
    ) : null,
}));
vi.mock("../components/medical/exam-history-chart", () => ({
  ExamHistoryChart: ({ examCode, data }) => (
    <span>
      {examCode}:{data.length}
    </span>
  ),
}));
vi.mock("../components/documents/document-upload-field", () => ({
  DocumentUploadField: ({ onDocumentsChange }) => (
    <button
      onClick={() =>
        onDocumentsChange([], { type: "add", document: { id: "attachment" } }).catch(
          state.attachmentError
        )
      }
    >
      Adicionar anexo
    </button>
  ),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }));
vi.mock("firebase/firestore", () => {
  const path = (_db, ...parts) => parts.join("/");
  return {
    collection: path,
    doc: path,
    query: (ref) => ref,
    orderBy: vi.fn(),
    where: vi.fn(),
    addDoc: state.add,
    updateDoc: state.update,
    arrayUnion: (v) => [v],
    arrayRemove: vi.fn(),
    serverTimestamp: () => "server",
  };
});
vi.mock("../components/ui/select", () => ({
  Select: ({ children, onValueChange, value, defaultValue }) => (
    <select
      defaultValue={defaultValue}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      <option value="" />
      {children}
    </select>
  ),
  SelectValue: () => null,
  SelectTrigger: () => null,
  SelectContent: ({ children }) => children,
  SelectItem: ({ children, value }) => <option value={value}>{children}</option>,
}));
const { render, api } = setupPages();
const tab = (label) =>
  act(async () => {
    find(label).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  });
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { isGlobalStaff: true, role: "ADMIN", db: "db", activeClientId: "a" });
  state.user.getIdToken.mockResolvedValue("token");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
it("reenvia a auditoria após falha e recarrega a fila somente ao confirmar o agendamento", async () => {
  api.mockResolvedValue(
    response({
      audits: [
        {
          companyId: "a",
          id: "p",
          status: "planned",
          scope: "ISO 45001:2018",
          date: "2026-01-01",
          auditorName: "Teste",
        },
      ],
    })
  );
  state.add.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce({ id: "x" });
  await render(<Audits />);
  await click("Agendar Ciclo");
  await change(all("select")[0], "a");
  await change(all("select")[1], "ISO 9001:2015");
  await change('[name="auditorName"]', "Auditor A");
  await click("Protocolar Agendamento");
  expect(state.toast).toHaveBeenCalledWith({ variant: "destructive", title: "Erro ao Salvar" });
  expect(api).toHaveBeenCalledTimes(1);
  await click("Protocolar Agendamento");
  expect(state.add).toHaveBeenCalledWith(
    "companies/a/audits",
    expect.objectContaining({
      scope: "ISO 9001:2015",
      auditorName: "Auditor A",
      companyName: "Unidade A",
      status: "planned",
    })
  );
  expect(api).toHaveBeenCalledTimes(2);
  await click(/Teste/, "tr");
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(all('[role="dialog"]')).toHaveLength(0);
});
it("submete o texto de captura para revisão e mantém o cadastro pendente até confirmação", async () => {
  state.extract
    .mockRejectedValueOnce(Error("Serviço interrompido"))
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ nomeCompleto: "Ana Teste", cargoOuServico: "Assistente" });
  await render(<Employees />);
  await click(/Captura NAI/);
  await change("textarea", "Ana Teste - Assistente");
  await click(/Executar Pré-cadastro/);
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Erro no Pré-cadastro" })
  );
  await click(/Executar Pré-cadastro/);
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Falha na Extração" }));
  await click(/Executar Pré-cadastro/);
  expect(text()).toContain("Ana Teste Assistente");
  expect(state.add).not.toHaveBeenCalled();
  await click("Confirmar cadastro");
  expect(text()).not.toContain("Ana Teste Assistente");
  expect(state.toast).toHaveBeenLastCalledWith({ title: "Colaborador salvo" });
});
it("agrupa exames e alterna a unidade de medição ao escolher outro exame", async () => {
  await render(<Employees />);
  await click(/Pessoa A/, "tr");
  await tab("Histórico");
  expect(text()).toContain("GLI:2");
  expect(text()).toContain("HEM:1");
  await click("Lançar Exame");
  await change(all("select").at(-1), "HEM");
  expect(text()).toContain("Resultado (g/dL)");
  await change('input[type="number"]', "12");
  await clickTwice("Salvar no Histórico Analítico");
  expect(state.add).toHaveBeenCalledTimes(1);
  expect(state.add).toHaveBeenCalledWith(
    "companies/a/employees/e/exams",
    expect.objectContaining({ examCode: "HEM", value: 12, unit: "g/dL" })
  );
});
it("persiste anexos no vínculo em aberto e fecha a ficha ao arquivar", async () => {
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  await render(<Employees />);
  await click(/Pessoa A/, "tr");
  await tab("Documentos CLT");
  await click("Adicionar anexo");
  expect(state.update).toHaveBeenCalledWith("companies/a/employees/e", {
    documents: [{ id: "attachment" }],
  });
  await clickTwice("Arquivar Colaborador");
  expect(window.confirm).toHaveBeenCalledTimes(1);
  expect(state.update).toHaveBeenCalledTimes(2);
  expect(state.update).toHaveBeenCalledWith("companies/a/employees/e", {
    isArchived: true,
    archivedAt: "server",
  });
  expect(text()).not.toContain("Pessoa A");
});
it("exibe falha de leitura local do atestado sem chamar o validador", async () => {
  await render(<Medical />);
  const input = all('[type="file"]')[0];
  const choose = vi.spyOn(input, "click").mockImplementation(() => {});
  await click("Selecionar Arquivo");
  expect(choose).toHaveBeenCalled();
  const file = new File(["x"], "sample.pdf", { type: "application/pdf" });
  vi.spyOn(file, "slice").mockImplementation(() => {
    throw Error("leitura indisponível");
  });
  for (const type of ["dragenter", "dragover", "dragleave", "drop"]) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [file] } });
    await act(async () => {
      input.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  }
  expect(text()).toContain("Não foi possível ler o arquivo.");
  expect(state.validate).not.toHaveBeenCalled();
});
it("exibe orientações do agente solicitado e permite retornar após falha de autenticação da mesa", async () => {
  state.ask
    .mockResolvedValueOnce({
      success: true,
      data: {
        agentRole: "engenheiro_seguranca",
        actionItems: ["Revisar item"],
        relevantStandards: ["NR-X"],
      },
    })
    .mockResolvedValueOnce({ success: false, error: "Serviço indisponível" });
  await render(<Agents />);
  await click(/PGR & Risco de Máquinas/);
  expect(text()).toContain("Revisar item");
  expect(text()).toContain("NR-X");
  await click(/Técnico em Segurança/, "h3");
  await click("Consultar IA");
  expect(state.ask.mock.lastCall[0]).toBe("tecnico_seguranca");
  expect(text()).toContain("Serviço indisponível");
  state.user.getIdToken.mockRejectedValueOnce(Error());
  await click(/Mesa Redonda SESMT/);
  await click("Consultar Mesa Redonda");
  expect(text()).toContain("Não foi possível iniciar a Mesa Redonda");
  await click("Consulta Individual");
  expect(text()).toContain("Consultar IA");
});

it("não oferece o diretório ao agendar auditoria sem vínculo com empresa", async () => {
  Object.assign(state, { role: "CLIENT_ADMIN", isGlobalStaff: false });
  api.mockResolvedValueOnce(response({ audits: [] }));
  await render(<Audits />);
  await click("Agendar Ciclo");
  expect(all("select")[0].options).toHaveLength(1);
  expect(all("select")[0].textContent).not.toContain("Unidade A");
  expect(state.add).not.toHaveBeenCalled();
});

it("impede a gravação do anexo na ficha global se a base estiver indisponível", async () => {
  Object.assign(state, { activeClientId: "all", db: null });
  api.mockResolvedValueOnce(response({ employees: state.employees }));
  await render(<Employees />);
  await click(/Pessoa A/, "tr");
  await tab("Documentos CLT");
  await click("Adicionar anexo");
  expect(state.attachmentError).toHaveBeenCalledWith(
    expect.objectContaining({ message: "Empresa ou colaborador indisponível para gravação." })
  );
  expect(state.update).not.toHaveBeenCalled();
});
