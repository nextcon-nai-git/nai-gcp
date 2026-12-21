import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { setupPages, click, change, response, find, text } from "./pages-dom";
import Inspection from "../app/field-inspection/page";
import Ntep from "../app/legal-financial/ntep-contestation/page";
import PPE from "../app/ppe-management/page";
import Importer from "../app/risk-management/pgr-analysis/page";
import Agents from "../app/agentes-ia/page";

const session = vi.hoisted(() => ({
  role: "ENGINEER",
  activeClientId: "a",
  servedCompanies: ["a"],
  user: { uid: "u", getIdToken: vi.fn() },
  companies: [{ id: "a", name: "Unidade sintética", cnpj: "11.222.333/0001-81" }],
  toast: vi.fn(),
  token: vi.fn(),
  write: vi.fn(),
  analyze: vi.fn(),
  ask: vi.fn(),
  permissions: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => session,
  useFirestore: () => "db",
  useMemoFirebase: (f) => f(),
  useCollection: () => ({ data: [] }),
}));
vi.mock("firebase/firestore", () => ({
  collection: vi.fn(),
  query: vi.fn(),
  orderBy: vi.fn(),
  addDoc: session.write,
  writeBatch: session.write,
  doc: vi.fn(),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => session }));
vi.mock("../hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({ data: session.companies }),
}));
vi.mock("../hooks/use-toast", () => ({ useToast: () => session }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: session.token }));
vi.mock("../lib/offline-storage", () => ({
  offlineStorage: { readDraft: async () => null, saveDraft: async () => {} },
}));
vi.mock("../ai/flows/field-inspection-flow", () => ({
  analyzeFieldInspectionPhoto: session.analyze,
}));
vi.mock("../ai/flows/ntep-contestation-generator", () => ({
  generateNtepContestation: session.analyze,
}));
vi.mock("../ai/flows/ppe-sheet-ocr-flow", () => ({ extractPpeSheetData: session.analyze }));
vi.mock("../lib/pgr-request-headers", () => ({ pgrRequestHeaders: async () => ({}) }));
vi.mock("../components/pgr-agent-review", () => ({ PgrAgentReview: () => null }));
vi.mock("../components/sst/analysis-link", () => ({ SstAnalysisLink: () => null }));
vi.mock("../actions/sesmt-agents-actions", () => ({ askSesmtAgentAction: session.ask }));
vi.mock("../lib/agent-access-control", () => ({ getAllowedAgentsForUser: session.permissions }));
vi.mock("../services/ppe/ppe-catalog-service", async (original) => {
  const actual = await original();
  return {
    ...actual,
    INITIAL_PPE_CATALOG: [
      { ...actual.INITIAL_PPE_CATALOG[0], caStatus: "CANCELADO", caExpirationDate: "2099-12-31" },
    ],
  };
});
// A disabled control is not an authorization boundary. Exercise each handler independently
// of the visual lock, as if a custom button had forwarded an already queued click.
vi.mock("../components/ui/button", async (original) => {
  const { Button } = await original();
  return { Button: ({ disabled, ...props }) => <Button {...props} aria-disabled={!!disabled} /> };
});
const { render, api } = setupPages();
beforeEach(() => {
  vi.clearAllMocks();
  session.activeClientId = "a";
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
async function blocked(label) {
  const button = find(label);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  await click(button);
  expect(session.token).not.toHaveBeenCalled();
  expect(session.analyze).not.toHaveBeenCalled();
}
it("não pede uma inspeção sem local e sem evidências", async () => {
  await render(<Inspection />);
  await blocked(/Auditar Imagem/);
});
it("não gera uma defesa NTEP com campos em branco", async () => {
  await render(<Ntep />);
  await blocked("Preparar minuta para revisão");
});
it("avisa sobre a ficha vazia sem iniciar OCR", async () => {
  await render(<PPE />);
  await click("Scanner Neural OCR");
  await blocked("Extrair dados da ficha");
  expect(session.toast).toHaveBeenCalledWith(
    expect.objectContaining({ variant: "destructive", title: "Entrada vazia" })
  );
});
it("preserva o cancelamento de C.A. mesmo com validade futura e bloqueia o submit direto", async () => {
  await render(<PPE />);
  await click("Nova Entrega Digital");
  expect(text()).toContain("C.A. Cancelado");
  for (const [label, value] of [
    ["Nome do Colaborador", "Pessoa teste"],
    ["CPF ou Matrícula", "TEST-001"],
  ]) {
    await change(find(new RegExp(label), "label").control, value);
  }
  await click(document.querySelector("[type=checkbox]"));
  const submit = find("Registrar Entrega");
  expect(submit.getAttribute("aria-disabled")).toBe("true");
  await act(async () => {
    submit.form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(session.toast).toHaveBeenCalledWith(
    expect.objectContaining({
      variant: "destructive",
      description: expect.stringContaining("CANCELADO"),
    })
  );
  expect(session.write).not.toHaveBeenCalled();
});
it("não grava um relatório importado com a confirmação pendente", async () => {
  const companies = session.companies;
  session.activeClientId = "all";
  api.mockResolvedValueOnce(response({ companies })).mockResolvedValueOnce(
    response({
      companies,
      draftId: "d",
      canRegisterProviders: true,
      analysis: {
        identidade: { status: "identificada", evidencias: [] },
        pgrCardDetalhado: { razaoSocial: companies[0].name, cnpj: companies[0].cnpj },
        analiseAgente: { status: "concluida", resumo: "Conferir" },
        leitura: { modo: "extracao_documental", avisos: [], paginas: 1, paginasComTexto: 1 },
        prestadoresIdentificados: [],
        riscosIdentificados: [],
        acoesCategorizadas: [],
      },
    })
  );
  await render(<Importer />);
  await act(async () => {
    const ev = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), {
      dataTransfer: { files: [new File(["x"], "modelo.pdf", { type: "application/pdf" })] },
    });
    document.querySelector('[aria-label="Enviar documento para o NAI importa"]').dispatchEvent(ev);
  });
  expect(document.querySelector("#nai-confirmed"), text()).not.toBeNull();
  expect(document.querySelector("#nai-confirmed").getAttribute("aria-checked")).toBe("false");
  await blocked("Organizar no sistema");
  expect(api).toHaveBeenCalledTimes(2);
});
it("revalida o agente após a revogação da permissão, antes de pedir o token", async () => {
  const roles = ["engenheiro_seguranca"];
  session.permissions.mockReturnValue({
    allowedRoles: roles,
    isFullAccess: false,
    userTitle: "Teste",
  });
  await render(<Agents />);
  await change("textarea", "Revisar documento");
  roles.length = 0;
  await click("Consultar IA");
  expect(text()).toContain("Agente não autorizado");
  expect(session.user.getIdToken).not.toHaveBeenCalled();
  expect(session.ask).not.toHaveBeenCalled();
});
it("bloqueia a mesa se as permissões forem reduzidas durante a consulta", async () => {
  const permissions = {
    allowedRoles: ["engenheiro_seguranca"],
    isFullAccess: true,
    userTitle: "Teste",
  };
  session.permissions.mockReturnValue(permissions);
  await render(<Agents />);
  await change("textarea", "Revisar documento");
  await click(/Mesa Redonda SESMT/);
  permissions.isFullAccess = false;
  await render(<Agents />);
  await click("Consultar Mesa Redonda");
  expect(text()).toContain("restrita a Gestores");
  expect(session.user.getIdToken).not.toHaveBeenCalled();
  expect(session.ask).not.toHaveBeenCalled();
});
