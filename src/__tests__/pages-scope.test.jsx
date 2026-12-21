import React, { act } from "react";
import { it, vi, expect, beforeEach } from "vitest";
import { setupPages, clickTwice, change, click, text, all, response } from "./pages-dom";
import Risks from "../app/risk-management/page";
import Actions from "../app/action-plans/page";
import { SourcePanel } from "../app/esocial/audit/source-panel";
import Expert from "../app/expert/page";
import Settings from "../app/settings/page";
import Diagnostic from "../app/audit-setup/page";
import Incident from "../app/accidents/report/page";
import Compliance from "../app/governance/compliance-audit/page";
import Developer from "../app/developer/page";
const state = vi.hoisted(() => ({
  user: {
    uid: "user",
    email: "user@example.test",
    providerData: [{ providerId: "google.com" }],
    getIdToken: async () => "token",
  },
  role: "ADMIN",
  companyId: null,
  isGlobalStaff: true,
  activeClientId: "all",
  toast: vi.fn(),
  setActiveClientId: vi.fn(),
  audit: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  directory: vi.fn(),
  companies: [{ id: "a", name: "Unidade A" }],
  risks: [
    {
      id: "r",
      hazard: "Calor excessivo",
      dueDate: "2026-03-05",
      category: "fisico",
      severity: 1,
      probability: 1,
      status: "identified",
    },
  ],
}));
vi.mock("../firebase", () => ({
  useUser: () => state,
  useFirestore: () => "db",
  useMemoFirebase: (f) => f(),
  useDoc: () => ({ data: state }),
  useAuth: () => ({ currentUser: state.user }),
  useCollection: (path) => ({ data: state[path?.split("/").at(-1)] || [], isLoading: false }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => state }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => state }));
vi.mock("../hooks/use-company-directory", () => ({ useCompanyDirectory: state.directory }));
vi.mock("../hooks/use-company-tasks", () => ({ useCompanyTasks: () => ({ data: [] }) }));
vi.mock("../hooks/use-pgr-workspace", () => ({
  usePgrCollection: () => ({ data: [] }),
  usePgrCompanies: () => ({ data: [] }),
  useOperationalTaskList: () => ({ data: [] }),
}));
vi.mock("../components/kanban/task-workspace", () => ({ TaskWorkspace: () => null }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "t" }));
vi.mock("../components/sst/analysis-link", () => ({ SstAnalysisLink: () => null }));
vi.mock("../ai/flows/compliance-auditor-flow", () => ({ runComplianceAudit: state.audit }));
vi.mock("firebase/auth", () => ({ sendPasswordResetEmail: vi.fn() }));
vi.mock("firebase/firestore", () => {
  const path = (_db, ...parts) => parts.join("/");
  return {
    collection: path,
    doc: path,
    query: (ref) => ref,
    collectionGroup: path,
    orderBy: vi.fn(),
    where: vi.fn(),
    addDoc: state.add,
    deleteDoc: state.remove,
  };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({}),
}));
vi.mock("next/link", () => ({ default: ({ href, children }) => <a href={href}>{children}</a> }));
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
const { render, api } = setupPages();
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, {
    activeClientId: "a",
    role: "ADMIN",
    companyId: null,
    servedCompanies: [],
  });
  state.directory.mockReturnValue({ data: state.companies });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
it("altera a unidade do quadro sem permitir criar uma ordem incompleta", async () => {
  state.activeClientId = "all";
  await render(<Actions />);
  await change("select", "a");
  expect(state.setActiveClientId).toHaveBeenCalledWith("a");
  await click("Designar OS");
  await click("Criar ordem de serviço");
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Dados Incompletos" }));
  expect(state.add).not.toHaveBeenCalled();
});
it("deduplica a lista de unidades do prestador e não oferece criação de ordens", async () => {
  Object.assign(state, { role: "PROVIDER", servedCompanies: ["a", "a", "invalido/1", "b", ""] });
  await render(<Actions />);
  expect(state.directory.mock.lastCall[3]).toEqual(["a", "b"]);
  expect(text()).not.toContain("Designar OS");
});
it("preserva a tela sem consultas de unidade para perfil sem empresa", async () => {
  Object.assign(state, { role: "CLIENT_ADMIN", activeClientId: "all" });
  await render(<Actions />);
  expect(text()).toContain("Nenhuma intervenção designada");
  expect(text()).not.toContain("Designar OS");
});
it("preserva o prazo civil e permite cancelar tanto a inclusão como a exclusão do risco", async () => {
  state.companyId = "a";
  await render(<Risks />);
  expect(text()).toContain("05/03/2026");
  await click("Registrar risco");
  await click("Cancelar");
  await click(document.querySelector('[aria-label="Excluir Calor excessivo"]'));
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(all('[role="dialog"]')).toHaveLength(0);
  expect(state.remove).not.toHaveBeenCalled();
  expect(state.add).not.toHaveBeenCalled();
});
it("permite consultar o lote original por páginas sem sobrescrevê-lo em uma segunda colagem", async () => {
  await render(<SourcePanel />);
  const paste = async (value) => {
    const event = new Event("paste", { cancelable: true, bubbles: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => value } });
    await act(async () => {
      document.querySelector("textarea").dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  };
  await paste(
    Array.from({ length: 1001 }, (_, i) => "V-" + String(i + 1).padStart(6, "0") + ";PGR").join(
      "\n"
    )
  );
  await paste("V-999999;BASE");
  await click("Conferir vínculos");
  await click("Próxima");
  expect(all("tbody th")[0].textContent).toBe("V-000021");
  await click("Anterior");
  expect(all("tbody th")[0].textContent).toBe("V-000001");
  expect(api).not.toHaveBeenCalled();
});
it("exibe o estado de cada item de revisão sem disponibilizar edição ao prestador", async () => {
  state.role = "SCOPED_PROVIDER";
  api.mockResolvedValueOnce(
    response({
      companyId: "a",
      companies: state.companies,
      tasks: [
        {
          id: "t",
          title: "Revisão",
          status: "review",
          dueDate: "",
          checklist: [
            { text: "Conferência", checked: false },
            { text: "Leitura", checked: true },
          ],
        },
      ],
    })
  );
  await render(<Expert />);
  expect(all("li [aria-label]").map((el) => el.getAttribute("aria-label"))).toEqual([
    "Pendente",
    "Concluído",
  ]);
  expect(all('input[type="checkbox"]')).toHaveLength(0);
});
it("orienta usuários de login Google", async () => {
  await render(<Settings />);
  expect(text()).toContain("Seu acesso Google");
});
it("resume as fontes com pendências no diagnóstico sem iniciar ações de reparo", async () => {
  api.mockResolvedValueOnce(response({ issues: ["A", "B"] }));
  await render(<Diagnostic />);
  await click("Consultar disponibilidade");
  expect(text()).toContain("2 pendência(s) de fonte");
  expect(api.mock.lastCall[1].method).toBe("GET");
});
it("permite indicar uma condição ambiental em vez de quase-acidente", async () => {
  await render(<Incident />);
  await change("select", "RISCO_AMBIENTAL");
  expect(all("option:checked")[0].textContent).toContain("CONDIÇÃO AMBIENTAL");
  expect(api).not.toHaveBeenCalled();
});
it("apresenta as recomendações recebidas para revisão da inspeção", async () => {
  state.audit.mockResolvedValueOnce({
    applicableNrs: [],
    findings: [],
    preventiveAlerts: [],
    actionPlan5W2H: [{ what: "Inspecionar área", who: "Equipe A", howMuch: "A confirmar" }],
  });
  await render(<Compliance />);
  await change("textarea", '{"achados":[]}');
  await click("Iniciar Auditoria Legal");
  expect(all("tbody tr")[0].textContent).toContain("Inspecionar área");
  expect(text()).toContain("Equipe A");
});
it("remove da tela a credencial simulada após fechar a confirmação", async () => {
  state.companyId = "a";
  api.mockResolvedValueOnce(response({ keys: [] })).mockResolvedValueOnce(
    response({
      rawKey: "fixture-value",
      id: "1",
      name: "Terminal de teste",
      keyPrefix: "test",
      createdAt: "2026-01-01T12:00:00Z",
    })
  );
  await render(<Developer />);
  await click("Gerar Credencial M2M");
  await change('input[placeholder^="Ex: Catraca"]', "Terminal de teste");
  await click("Gerar Chave Live");
  expect(all("input[readonly]")[0].value).toBe("fixture-value");
  await click("Concluído");
  expect(all("input[readonly]")).toHaveLength(0);
  await click("Gerar Credencial M2M");
  expect(all("input[readonly]")).toHaveLength(0);
});

it("envia uma única exclusão de risco quando a confirmação é acionada duas vezes", async () => {
  state.companyId = "a";
  await render(<Risks />);
  await click(document.querySelector('[aria-label="Excluir Calor excessivo"]'));
  await clickTwice("Confirmar exclusão");
  expect(state.remove).toHaveBeenCalledTimes(1);
  expect(state.remove).toHaveBeenCalledWith("companies/a/risks/r");
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Risco removido" }));
});
