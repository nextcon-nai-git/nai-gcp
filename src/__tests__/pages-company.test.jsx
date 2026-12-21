import React, { act } from "react";
import { it, vi, expect, beforeEach } from "vitest";
import { setupPages, stubReload, find, click, all, text, change, response } from "./pages-dom";
import Checklists from "../app/checklists/page";
import Ntep from "../app/legal-financial/ntep-contestation/page";
import Pericias from "../app/legal-financial/pericias/page";
import Accidents from "../app/accidents/page";
import Compliance from "../app/compliance/page";
import Review from "../app/reports/review/page";
import Portfolio from "../app/admin/client-portfolio/page";
import Events from "../app/esocial-audit/page";
import Dashboard from "../app/page";
import Environmental from "../app/environmental/page";

import Medical from "../app/medical-auditing/page";
import Exams from "../app/client/exams/page";
import Legal from "../app/legal-financial/page";

const state = vi.hoisted(() => ({
  user: { uid: "staff", getIdToken: async () => "id-test" },
  role: "SUPER_ADMIN",
  activeClientId: "c",
  isGlobalStaff: true,
  docs: [],
  profile: {},
  company: { id: "c", name: "Unidade teste", cnpj: "00000000000000" },
  toast: vi.fn(),
  petition: vi.fn(),
  pericias: vi.fn(),
  report: vi.fn(),
  visit: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => state,
  useFirestore: () => "db",
  useFirebaseApp: () => "app",
  useMemoFirebase: (fn) => fn(),
  useCollection: () => ({ data: state.docs }),
  useDoc: () => ({ data: state.profile }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => state }));
vi.mock("../hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({ data: [state.company] }),
}));
vi.mock("../hooks/use-toast", () => ({ useToast: () => state }));
vi.mock("../lib/pgr-request-headers", () => ({ pgrRequestHeaders: async () => ({}) }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "id-test" }));
vi.mock("../ai/flows/ntep-contestation-generator", () => ({
  generateNtepContestation: state.petition,
}));
vi.mock("../actions/sst-report-processor", () => ({ processarRelatorioSST: state.visit }));
vi.mock("../services/compliance-service", async () => ({
  criarDenuncia: state.report,
  CATEGORIAS_COMPLIANCE: (await import("../lib/compliance")).CATEGORIAS_COMPLIANCE,
}));
vi.mock("next/navigation", () => ({ useRouter: () => state }));
vi.mock("next/link", () => ({ default: ({ href, children }) => <a href={href}>{children}</a> }));
vi.mock("../components/sst/analysis-link", () => ({ SstAnalysisLink: () => null }));
vi.mock("../components/dashboard/executive-dashboard", () => ({
  ExecutiveDashboardView: () => <div>Painel interno</div>,
}));
vi.mock("firebase/firestore", () => ({
  collection: (...args) => args,
  orderBy: vi.fn(),
  limit: vi.fn(),
  where: vi.fn(),
  doc: (...args) => args.join("/"),
  query: vi.fn((ref) => ref),
  getDocs: state.pericias,
}));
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
const { render, api, body } = setupPages();
const copy = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, {
    role: "SUPER_ADMIN",
    companyId: null,
    activeClientId: "c",
    isGlobalStaff: true,
    docs: [state.company],
    profile: {},
  });
  vi.stubGlobal(
    "navigator",
    Object.create(navigator, { clipboard: { value: { writeText: copy } } })
  );
});
const open = () => click("PGR - NR-01", "h3");
const draftKey = JSON.stringify(["nai-nr-draft", "staff", "c", "NR-01"]);
it("mantém somente as respostas válidas do rascunho e reutiliza o protocolo após falha", async () => {
  state.role = "ENGINEER";
  state.companyId = "c";
  localStorage.setItem(draftKey, "{");
  await render(<Checklists />);
  await open();
  expect(find("Finalizar e Protocolar").disabled).toBe(true);
  await click("CONFORME");
  await click("Salvar Rascunho");
  const saved = JSON.parse(localStorage.getItem(draftKey));
  expect(Object.values(saved.responses)).toEqual(["CONFORME"]);
  await open();
  for (const choice of all("button")
    .filter((b) => b.textContent === "NÃO AVALIADO")
    .slice(1))
    await click(choice);
  api
    .mockResolvedValueOnce(response({ error: "Serviço indisponível" }, 503))
    .mockResolvedValueOnce(response({ alreadyRegistered: true }));
  await click("Finalizar e Protocolar");
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: "Serviço indisponível" })
  );
  expect(body()).toMatchObject({
    protocolId: saved.id,
    companyId: "c",
    nr: "nr01",
    responses: saved.responses,
  });
  await click("Finalizar e Protocolar");
  expect(body().protocolId).toEqual(saved.id);
  expect(state.toast).toHaveBeenLastCalledWith({ title: "Protocolo já registrado" });
  expect(localStorage.getItem(draftKey)).toBeNull();
});
it("exige unidade e deixa o formulário disponível em caso de indisponibilidade do armazenamento local", async () => {
  state.docs.push({ id: "d", name: "Outra unidade" });
  await render(<Checklists />);
  await open();
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Unidade Obrigatória" })
  );
  await change("select", "c");
  await open();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw Error("quota");
  });
  await click("Salvar Rascunho");
  expect(state.toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "destructive" }));
  vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {
    throw Error("blocked");
  });
  await click("Descartar rascunho");
  expect(state.toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "destructive" }));
  await click("Descartar rascunho");
  expect(state.toast).toHaveBeenLastCalledWith({ title: "Rascunho descartado" });
  await open();
  await click(all('[role="dialog"] button')[0]);
  expect(all('[role="dialog"]')).toHaveLength(0);
  await open();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(all('[role="dialog"]')).toHaveLength(0);
});
it("gera uma minuta para a empresa selecionada e permite copiar o texto para revisão", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  state.petition.mockRejectedValueOnce(Error("Falha")).mockResolvedValueOnce({
    primaryDefenseStrategy: "Tese A",
    technicalArguments: ["Argumento A"],
    legalGrounds: ["Referência A"],
    fullPetitionText: "Minuta de teste",
  });
  await render(<Ntep />);
  const label = "Preparar minuta para revisão";
  expect(find(label).disabled).toBe(true);
  for (const [i, value] of ["Pessoa", "Técnico", "X01", "1234", "Oficina"].entries())
    await change(all("input,textarea")[i], value);
  await click(label);
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  await click(label);
  expect(state.petition).toHaveBeenCalledWith(
    expect.objectContaining({
      employeeName: "Pessoa",
      companyName: "Unidade teste",
      workEnvironment: "Oficina",
    }),
    "id-test"
  );
  expect(text()).toContain("Argumento A");
  expect(text()).toContain("Referência A");
  await click("Copiar Petição");
  expect(copy).toHaveBeenCalledWith("Minuta de teste");
  await act(async () => {
    vi.advanceTimersByTime(2500);
  });
  expect(text()).toContain("Copiar Petição");
});
it("separa a pauta do histórico e preserva os dados ao buscar novamente", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("print", vi.fn());
  const docs = ["AGENDADA", "REALIZADA"].map((status, id) => ({
    id: String(id),
    data: () => ({
      status,
      date: "2026-04-03",
      adverseParty: "Parte " + id,
      technicalAssistantChecklist: ["Conferir documentos"],
    }),
  }));
  state.pericias
    .mockRejectedValueOnce(Error("Sem leitura"))
    .mockResolvedValueOnce({ docs, size: 2 });
  await render(<Pericias />);
  await click("Atualizar registros");
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Erro ao consultar a pauta",
      description: "Sem leitura",
      variant: "destructive",
    })
  );
  await click("Atualizar registros");
  expect(state.toast).toHaveBeenLastCalledWith({
    title: "Pauta consultada",
    description: "2 registros de perícias judiciais carregados.",
  });
  expect(text()).toContain("Conferir documentos");
  await click("Copiar Dados");
  expect(copy).toHaveBeenCalledWith(expect.stringContaining("Reclamante: Parte 0"));
  await act(async () => {
    vi.advanceTimersByTime(2500);
  });
  await click("Imprimir Pauta");
  expect(window.print).toHaveBeenCalled();
  await act(async () => {
    find(/Histórico de Perícias/).dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, button: 0 })
    );
  });
  expect(text()).toContain("Parte 1");
});
it("filtra os incidentes pelo cliente e mantém o parecer vinculado ao dossiê", async () => {
  state.docs = [
    {
      id: "i",
      companyId: "c",
      type: "Queda",
      severity: "GRAVE",
      requiresCatS2210: true,
      status: "ABERTO",
      technicalOpinion: { findings: [{ recommendedAction: "Revisar barreira" }] },
    },
    { id: "j", companyId: "d", type: "Outro tipo" },
  ];
  await render(<Accidents />);
  expect(text()).toContain("1 Registros pendentes");
  expect(text()).not.toContain("Outro tipo");
  await click(/Queda/, "tr");
  expect(text()).toContain("Revisar barreira");
  await click("Fechar Dossiê");
  await click(/Queda/, "tr");
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(all('[role="dialog"]')).toHaveLength(0);
});
it("alterna a identificação do relato e mostra protocolo apenas depois do aceite", async () => {
  state.report.mockRejectedValueOnce(Error("Indisponível")).mockResolvedValueOnce("relato-77");
  await render(<Compliance />);
  await change("select", "conflito_interesses");
  await change('input[type="date"]', "2026-03-01");
  await change('input[placeholder*="Galpão"]', "Fábrica");
  await change("textarea", "Relato de teste");
  await click(/Nome e e-mail serão/);
  await change('[placeholder="Seu Nome"]', "Ana");
  await change('[type="email"]', "ana@example.test");
  await click(/Enviar Relato/);
  expect(state.report).toHaveBeenCalledWith(
    "app",
    expect.objectContaining({
      isAnonimo: false,
      categoria: "conflito_interesses",
      nome: "Ana",
      local: "Fábrica",
    })
  );
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  await click(/sem nome ou e-mail/);
  await click(/Enviar Relato/);
  expect(state.report.mock.lastCall[1].isAnonimo).toBe(true);
  expect(text()).toContain("relato-77");
  const reload = stubReload();
  await click("Novo Relato");
  expect(reload).toHaveBeenCalledTimes(1);
  expect(state.report).toHaveBeenCalledTimes(2);
});
it("reutiliza a identificação da visita em novas tentativas e impede o reenvio após salvar", async () => {
  state.visit
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ sucesso: false, erro: "Documento incompleto" })
    .mockResolvedValueOnce({
      sucesso: true,
      relatorioId: "id-3",
      analise: { acoes_imediatas_recomendadas: ["Conferir unidade"] },
    });
  await render(<Review />);
  await change("input", "Visita");
  await change("textarea", "Conteúdo da visita à unidade demonstrativa");
  await click(/Analisar e salvar/);
  expect(text()).toContain("Confira sua sessão");
  await click(/Analisar e salvar/);
  expect(text()).toContain("Documento incompleto");
  await click(/Analisar e salvar/);
  expect(new Set(state.visit.mock.calls.map(([payload]) => payload.submissionId)).size).toBe(1);
  expect(text()).toContain("Conferir unidade");
  expect(all("fieldset")[0].disabled).toBe(true);
});
it("consulta a revisão antes de aplicar e não oferece uma segunda aplicação", async () => {
  api
    .mockResolvedValueOnce(response({ revision: "ver", groups: [{ name: "Fábrica", records: 2 }] }))
    .mockResolvedValueOnce(response({ error: "Permissão negada" }, 403))
    .mockResolvedValueOnce(response({}));
  await render(<Portfolio />);
  await click("Consultar revisão da carteira");
  expect(text()).toContain("Fábrica");
  await click("Aplicar carteira aprovada");
  expect(text()).toContain("Permissão negada");
  await click("Aplicar carteira aprovada");
  expect(body()).toEqual({ revision: "ver" });
  expect(text()).toContain("Esta relação já foi aplicada");
});
it("limita a fila de eventos a uma empresa", async () => {
  state.activeClientId = "all";
  state.docs = [{ id: "e", eventType: "S-2220" }];
  await render(<Events />);
  expect(text()).toContain("Selecione um cliente");
  state.activeClientId = "c";
  await render(<Events />);
  expect(text()).toContain("S-2220");
  expect(all("a")[0].getAttribute("href")).toContain("company=c");
});
it("exibe índices ambientais documentados e descarta proporções impossíveis", async () => {
  state.profile = { source: "Registro A", wasteKg: 200, disposedKg: 50, divertedKg: 250 };
  await render(<Environmental />);
  await change("input", "2025-03");
  expect(text()).toContain("25%");
  expect(text()).not.toContain("125%");
  state.profile = { ...state.profile, source: "" };
  await render(<Environmental />);
  expect(text()).not.toContain("25%");
});
it("encaminha prestadores pelo perfil e reserva o painel para usuários internos", async () => {
  await render(<Dashboard />);
  expect(text()).toContain("Painel interno");
  state.profile = { role: "provider", specialty: "Técnico em Segurança" };
  await render(<Dashboard />);
  expect(state.replace).toHaveBeenCalledWith("/risk-management");
  state.profile = { role: "PROVIDER", type: "Médico" };
  await render(<Dashboard />);
  expect(state.replace).toHaveBeenCalledWith("/health-control");
  expect(text()).not.toContain("Painel interno");
});

vi.mock("../components/documents/download-aso-button", () => ({ DownloadAsoButton: () => null }));
it("exibe somente as divergências de auditoria médica com conteúdo textual", async () => {
  state.docs = [{ id: "a", inconsistencias: ["Sem vínculo", null, 34, "  "] }, { id: "b" }];
  await render(<Medical />);
  expect(all("li li").map((e) => e.textContent)).toEqual(["Sem vínculo"]);
  expect(text()).toContain("Sem divergências documentadas");
});
it("filtra o histórico de exames da empresa por status e nome", async () => {
  state.profile = { companyId: "c" };
  state.docs = [
    { id: "a", employeeName: "Ana", status_esocial: "aberto" },
    { id: "b", employeeName: "Bia", status_esocial: "pendente" },
  ];
  await render(<Exams />);
  await change("input", "ANA");
  expect(text()).toContain("Ana");
  expect(text()).not.toContain("Bia");
  await change("select", "pendente");
  expect(text()).not.toContain("Ana");
});
it("soma riscos a partir dos processos registrados", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  state.docs = [
    { id: "1", value: 60, caseNumber: "A1" },
    { id: "2", value: 30, caseNumber: "A2" },
  ];
  await render(<Legal />);
  expect(text()).toContain("Processo A1");
  expect(text()).toContain("90,00");
});
it("não inicia um protocolo para conta sem unidade atribuída", async () => {
  state.role = "ENGINEER";
  state.docs = [];
  await render(<Checklists />);
  await open();
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Unidade Obrigatória" })
  );
  expect(api).not.toHaveBeenCalled();
});
