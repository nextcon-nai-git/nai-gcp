import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  user: { uid: "a", getIdToken: vi.fn() } as {
    uid: string;
    getIdToken: ReturnType<typeof vi.fn>;
  } | null,
  list: vi.fn(),
  create: vi.fn(),
  advance: vi.fn(),
  triage: vi.fn(),
  copy: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: m.user }) }));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: "all" }) }));
vi.mock("@/actions/aso-scheduler-actions", () => ({
  getAsoRequestsAction: m.list,
  createAsoRequestAction: m.create,
  advancePipelineStepAction: m.advance,
  runAsoOrchestratorAnalysisAction: m.triage,
}));
import Page from "./scheduling-workspace";
let v: ReturnType<typeof ui>;
const picker = () =>
  v.container.querySelector<HTMLSelectElement>('select[aria-label^="Mover cartão"]')!;
async function chooseStage(stage: string) {
  await act(async () => {
    const select = picker();
    select.value = stage;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const kit = {
  guiaNumber: "MINUTA-synthetic",
  companyDetails: { name: "Empresa Teste", cnpj: "synthetic" },
  employeeDetails: {
    name: "Pessoa sintética",
    cpf: "synthetic",
    roleTitle: "Função",
    department: "Setor",
  },
  examType: "admissional",
  appointmentDateTime: "A confirmar",
  clinicDetails: { name: "A confirmar", address: "" },
  examList: [
    {
      code: "x",
      name: "Exame para revisão",
      mandatory: "CONDICIONAL",
      patientPreparo: "Conferir",
      pcmsoJustification: "Revisar",
    },
  ],
  patientInstructions: ["Conferir orientação"],
  clinicInstructions: ["Conferir pedido"],
  returnDeadlineDays: 2,
  asoTemplate: { declaredRisks: [], fitnessChecklist: "", doctorNotes: "" },
};
const request = {
  id: "synthetic",
  employeeName: "Pessoa sintética",
  companyName: "Empresa Teste",
  roleTitle: "Função",
  examType: "admissional",
  status: "solicitado",
  exams: [],
  alerts: [
    {
      id: "alert",
      status: "PENDING",
      agentType: "SUPERVISOR",
      severity: "WARNING",
      requestId: "synthetic",
      message: "Conferir dados",
      suggestedAction: "Revisão humana",
    },
  ],
  digitalKit: kit,
};
const analysis = {
  triagem: { observacoes_triagem: "Revisar triagem" },
  protocolos: { exames_obrigatorios: [{ code: "test", name: "Exame para revisão" }] },
  agendamento_matching: {
    clinica_recomendada_nome: "A confirmar",
    score_compatibilidade: 0,
    motivo_escolha: "Revisar",
  },
  supervisor: { requer_intervencao_humana: true, mensagem_alerta: "Revisar análise" },
};
beforeEach(() => {
  v = ui();
  m.user = { uid: "a", getIdToken: vi.fn().mockResolvedValue("a-token") };
  m.list.mockReset().mockResolvedValue({ success: true, data: [request] });
  m.create.mockReset().mockResolvedValue({ success: true, data: { ...request, id: "created" } });
  m.advance
    .mockReset()
    .mockResolvedValue({ success: true, data: { ...request, status: "validando" } });
  m.triage.mockReset().mockResolvedValue({ success: true, data: analysis });
  m.copy.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: m.copy },
  });
});
afterEach(async () => {
  await v.cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe("scheduling persistence and session boundaries", () => {
  it("requires a session", async () => {
    m.user = null;
    await v.render(<Page />);
    expect(m.list).not.toHaveBeenCalled();
    expect(v.container.textContent).toContain("Entre no NAI");
  });
  it("loads requests and starts an empty, non-fabricated form", async () => {
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Pessoa sintética");
    await v.click("Nova Solicitação de ASO");
    expect(
      [...v.container.querySelectorAll('input:not([type="checkbox"]),textarea')]
        .map((e) => (e as HTMLInputElement).value)
        .every((x) => x === "")
    ).toBe(true);
  });
  it("groups periodic requests by city while preserving individual actions", async () => {
    m.list.mockResolvedValueOnce({
      success: true,
      data: [
        {
          ...request,
          id: "ilh-1",
          employeeName: "Pessoa Ilhéus 1",
          examType: "periodico",
          requestedCity: "Ilhéus/BA",
          exams: [{ name: "Clínico" }],
        },
        {
          ...request,
          id: "ilh-2",
          employeeName: "Pessoa Ilhéus 2",
          clinicName: "A confirmar",
          digitalKit: undefined,
          examType: "periodico",
          requestedCity: "Ilhéus/BA",
          exams: [{ name: "Clínico" }, { name: "Audiometria" }],
        },
        {
          ...request,
          id: "sal-1",
          employeeName: "Pessoa Salvador",
          examType: "periodico",
          requestedCity: "Salvador/BA",
          exams: [],
        },
      ],
    });
    await v.render(<Page />);

    expect(v.container.textContent).toContain("Pessoa Ilhéus 1");
    await v.click("Agrupar por cidade");
    expect(v.container.textContent).toContain("Periódicos · ILHÉUS/BA");
    expect(v.container.textContent).toContain("2 pedidos");
    expect(v.container.textContent).toContain("Sem clínica: 2");
    expect(v.container.textContent).toContain("Com kit vinculado: 1");
    expect(v.container.textContent).toContain("Sem kit vinculado: 1");
    expect(v.container.textContent).toContain("Periódicos · SALVADOR/BA");
    expect(v.container.textContent).not.toContain("Pessoa Ilhéus 1");

    await v.click("Periódicos · ILHÉUS/BA");
    expect(v.container.textContent).toContain("Pessoa Ilhéus 1");
    expect(v.container.textContent).toContain("Pessoa Ilhéus 2");

    const group = [...v.container.querySelectorAll("div")].find((node) =>
      node.textContent?.includes("Pessoa Ilhéus 1")
    );
    expect(group).toBeTruthy();
    expect(picker().getAttribute("aria-label")).toContain("Pessoa Ilhéus 1");
    await chooseStage("validando");
    expect(m.advance.mock.calls[0][0]).toBe("ilh-1");
  });
  it("searches all loaded cards before paging and keeps the search when returning from the selected kit", async () => {
    const others = Array.from({ length: 23 }, (_, i) => ({
      ...request,
      id: "outro-" + i,
      employeeName: "Outro " + i,
    }));
    const target = {
      ...request,
      id: "SOL-984",
      employeeName: "Lídia Dias",
      requestedCity: "Gurupi",
      companyName: "Escola Modelo",
      clinicName: "Clínica do Sol",
      digitalKit: { ...kit, guiaNumber: "GUIA-984" },
    };
    m.list.mockResolvedValueOnce({ success: true, data: [...others, target] });
    await v.render(<Page />);
    expect(v.container.textContent).not.toContain("Lídia Dias");
    expect(v.container.textContent).toContain("24 de 24");
    await v.click("Mostrar mais");
    expect(v.container.textContent).toContain("Lídia Dias");
    const search = 'input[aria-label="Buscar atendimentos"]';
    await v.input(search, "984 LIDIA  gurupi escola clinica");
    expect(v.container.textContent).toContain("1 de 24");
    expect(v.container.textContent).not.toContain("Outro 0");
    await v.click("Detalhes de Lídia Dias");
    expect(v.container.textContent).toContain("Clínica do Sol");
    await v.click("Abrir kit deste pedido");
    expect(v.container.textContent).toContain("GUIA-984");
    await v.click("Atendimentos");
    expect(v.container.textContent).toContain("1 de 24");
    expect(m.advance).not.toHaveBeenCalled();
  });
  it("counts one request per pending human action and combines the action filter with stage and search", async () => {
    const warning = { ...request.alerts[0], requiresHumanIntervention: true };
    const urgent = {
      ...warning,
      id: "urgent",
      severity: "CRITICAL",
      message: "Documento divergente",
      suggestedAction: "Conferir a empresa",
    };
    const data = [
      {
        ...request,
        id: "a",
        employeeName: "Pessoa Um",
        status: "agendado",
        alerts: [warning, urgent],
      },
      {
        ...request,
        id: "b",
        employeeName: "Pessoa Dois",
        status: "agendado",
        alerts: [{ ...urgent, status: "RESOLVED" }],
      },
      {
        ...request,
        id: "c",
        employeeName: "Pessoa Três",
        alerts: [{ ...urgent, requiresHumanIntervention: false }],
      },
    ];
    m.list.mockResolvedValueOnce({ success: true, data });
    await v.render(<Page />);
    await v.click("Ação da equipe (1)");
    expect(v.container.textContent).toContain("1 de 3");
    expect(v.container.textContent).toContain("Documento divergente");
    expect(v.container.textContent).toContain("Conferir a empresa");
    expect(v.container.textContent).not.toContain("Pessoa Dois");
    await v.input('select[aria-label="Filtrar por etapa"]', "solicitado");
    expect(v.container.textContent).toContain("Nenhum atendimento corresponde aos filtros.");
    await v.input('select[aria-label="Filtrar por etapa"]', "agendado");
    await v.input('input[type="search"]', "inexistente");
    expect(v.container.textContent).toContain("0 de 3");
    await v.click("Limpar filtros");
    expect(v.container.textContent).toContain("3 de 3");
    expect(m.advance).not.toHaveBeenCalled();
  });
  it("only shows an empty queue after a successful read", async () => {
    const pending = deferred<unknown>();
    m.list.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Carregando atendimentos");
    expect(v.container.textContent).not.toContain("Nenhum atendimento cadastrado");
    await act(async () => pending.resolve({ success: true, data: [] }));
    expect(v.container.textContent).toContain("Nenhum atendimento cadastrado");
  });
  it("creates with reviewed input, splits risks and waits for save", async () => {
    await v.render(<Page />);
    await v.click("Alertas & Exceções");
    await v.click("Buscar pedido");
    await v.click("Nova Solicitação de ASO");
    const inputs = [...v.container.querySelectorAll("input")];
    const values = [
      "Empresa Teste",
      "synthetic-cnpj",
      "Pessoa nova",
      "synthetic-cpf",
      "Função",
      "Setor",
      "Ruído, , Calor",
    ];
    for (let i = 0; i < values.length; i++) {
      const input = inputs[i];
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          values[i]
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    const p = deferred<unknown>();
    m.create.mockReturnValueOnce(p.promise);
    await v.submit();
    await v.submit();
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.create.mock.calls[0][0]).toMatchObject({
      employeeName: "Pessoa nova",
      declaredRisks: ["Ruído", "Calor"],
    });
    expect(v.container.textContent).not.toContain("registrada.");
    await act(async () => p.resolve({ success: true, data: { ...request, id: "created" } }));
    expect(v.container.textContent).toContain("created registrada");
    expect(v.container.textContent).toContain("2 de 2");
    await v.click("Nova Solicitação de ASO");
    expect((v.container.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(
      false
    );
    expect(
      [...v.container.querySelectorAll('input:not([type="checkbox"]),textarea')].every(
        (e) => (e as HTMLInputElement).value === ""
      )
    ).toBe(true);
  });
  it.each(["reject", "response"])(
    "recovers create failure (%s) without losing input",
    async (mode) => {
      await v.render(<Page />);
      await v.click("Nova Solicitação de ASO");
      await v.input("input", "Empresa digitada");
      if (mode === "reject") m.create.mockRejectedValueOnce(new Error("Falha sintética"));
      else m.create.mockResolvedValueOnce({ success: false, error: "Falha sintética" });
      await v.submit();
      expect(v.container.textContent).toContain("Falha sintética");
      expect(v.button("Criar & Processar").disabled).toBe(false);
      expect(v.container.querySelector("input")?.value).toBe("Empresa digitada");
    }
  );
  it("preserves the next draft when a previous submission completes", async () => {
    const saved = deferred<unknown>();
    m.create.mockReturnValueOnce(saved.promise);
    await v.render(<Page />);
    await v.click("Nova Solicitação de ASO");
    await v.input("input", "Primeira empresa");
    await v.submit();
    await v.input("input", "Segunda empresa");
    await act(async () => saved.resolve({ success: true, data: { ...request, id: "first" } }));
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.create.mock.calls[0][0].companyName).toBe("Primeira empresa");
    expect(v.container.textContent).toContain("first registrada");
    expect(v.container.textContent).toContain("alterações posteriores");
    expect(v.container.querySelector("input")?.value).toBe("Segunda empresa");
    await v.click("Atendimentos");
    expect(v.container.textContent).toContain("2 de 2");
  });
  it("keeps the open kit when another submission completes in the background", async () => {
    const saved = deferred<unknown>();
    m.create.mockReturnValueOnce(saved.promise);
    await v.render(<Page />);
    await v.click("Nova Solicitação de ASO");
    await v.input("input", "Empresa enviada");
    await v.submit();
    await v.click("Kit Digital");
    await act(async () => saved.resolve({ success: true, data: { ...request, id: "new" } }));
    expect(v.container.querySelector("select")?.value).toBe("synthetic");
    expect(v.container.textContent).toContain("new registrada");
    await v.click("Nova Solicitação de ASO");
    expect(v.container.querySelector("input")?.value).toBe("");
  });
  it("shows triage only after successful analysis and recovers failure", async () => {
    await v.render(<Page />);
    await v.click("Nova Solicitação de ASO");
    m.triage.mockRejectedValueOnce(new Error("Falha na análise"));
    await v.click("Simular Triagem");
    expect(v.container.textContent).toContain("Falha na análise");
    expect(v.button("Simular Triagem").disabled).toBe(false);
    await v.click("Simular Triagem");
    expect(v.container.textContent).toContain("Revisar triagem");
  });
  it.each([
    ["empresa", "input", "Outra empresa"],
    ["colaborador", "input:nth-of-type(1)", "Outra pessoa"],
    ["tipo de exame", "select", "periodico"],
    ["observações", "textarea", "Conferir outro atendimento"],
  ])("clears the simulated triage after editing %s", async (_field, selector, value) => {
    await v.render(<Page />);
    await v.click("Nova Solicitação de ASO");
    await v.click("Simular Triagem");
    expect(v.container.textContent).toContain("Revisar triagem");
    const input = _field === "colaborador" ? v.container.querySelectorAll("input")[2] : null;
    if (input) input.setAttribute("data-test-worker", "true");
    await v.input(input ? "[data-test-worker]" : selector, value);
    expect(v.container.textContent).not.toContain("Revisar triagem");
    expect(v.button("Simular Triagem").disabled).toBe(false);
    expect(m.create).not.toHaveBeenCalled();
  });
  it("discards an in-flight simulation after the form changes, even if values are restored", async () => {
    await v.render(<Page />);
    await v.click("Nova Solicitação de ASO");
    await v.input("input", "Empresa inicial");
    const pending = deferred<unknown>();
    m.triage.mockReturnValueOnce(pending.promise);
    await v.click("Simular Triagem");
    await v.input("input", "Outra empresa");
    await v.input("input", "Empresa inicial");
    await act(async () => pending.resolve({ success: true, data: analysis }));
    expect(v.container.textContent).not.toContain("Revisar triagem");
    expect(v.button("Simular Triagem").disabled).toBe(false);
    await v.click("Simular Triagem");
    expect(v.container.textContent).toContain("Revisar triagem");
  });
  it("does not start an obsolete simulation after delayed authentication", async () => {
    await v.render(<Page />);
    await v.click("Nova Solicitação de ASO");
    const token = deferred<string>();
    m.user!.getIdToken.mockReturnValueOnce(token.promise);
    await v.click("Simular Triagem");
    await v.input("input", "Empresa alterada");
    await act(async () => token.resolve("a-token"));
    expect(m.triage).not.toHaveBeenCalled();
    expect(v.button("Simular Triagem").disabled).toBe(false);
  });
  it("blocks duplicate advances and retains request after failure", async () => {
    await v.render(<Page />);
    const p = deferred<unknown>();
    m.advance.mockReturnValue(p.promise);
    await chooseStage("validando");
    await chooseStage("validando");
    expect(m.advance).toHaveBeenCalledTimes(1);
    expect(m.advance).toHaveBeenCalledWith("synthetic", "validando", "a-token", {
      from: "solicitado",
      updatedAt: null,
    });
    await act(async () => p.resolve({ success: false, error: "Etapa não salva" }));
    expect(v.container.textContent).toContain("Etapa não salva");
    expect(picker().disabled).toBe(false);
  });
  it("applies persisted advance and disables completed requests", async () => {
    await v.render(<Page />);
    m.advance.mockResolvedValue({ success: true, data: { ...request, status: "aso_concluido" } });
    await chooseStage("validando");
    expect(picker().disabled).toBe(true);
  });
  it("drops a card with the mouse and undoes the saved move", async () => {
    const receipt = { id: "receipt-1", from: "solicitado", to: "validando", updatedAt: "now" };
    m.advance
      .mockResolvedValueOnce({
        success: true,
        receipt,
        data: { ...request, status: "validando", updatedAt: "now" },
      })
      .mockResolvedValueOnce({ success: true, data: request });
    await v.render(<Page />);
    const card = picker().closest('[draggable="true"]')!;
    const target = v.container.querySelector('[data-aso-stage="validando"]')!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    for (const [element, type] of [
      [card, "dragstart"],
      [target, "dragover"],
      [target, "drop"],
    ] as const) {
      await act(async () => {
        element.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })
        );
      });
    }
    expect(m.advance).toHaveBeenCalledTimes(1);
    expect(target.contains(picker())).toBe(true);
    await v.click("Desfazer");
    expect(m.advance).toHaveBeenLastCalledWith("synthetic", "solicitado", "a-token", {
      from: "validando",
      updatedAt: "now",
      undoId: "receipt-1",
    });
    expect(picker().value).toBe("solicitado");
    expect(v.container.textContent).not.toContain("Desfazer");
  });
  it("preserves touch scrolling and explains a destination that requires evidence", async () => {
    await v.render(<Page />);
    const card = picker().closest<HTMLDivElement>('[draggable="true"]')!;
    await act(async () => {
      card.dispatchEvent(
        Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType: "touch" })
      );
    });
    expect(card.draggable).toBe(false);
    await chooseStage("aso_concluido");
    expect(m.advance).not.toHaveBeenCalled();
    expect(picker().value).toBe("solicitado");
    expect(v.container.textContent).toContain("arquivamento");
  });
  it("does not pretend alerts were resolved", async () => {
    await v.render(<Page />);
    await v.click("Alertas & Exceções");
    expect(v.container.textContent).toContain("Conferir dados");
    expect(v.button("Resolução pendente").disabled).toBe(true);
  });
  it("does not report a clear supervisor queue before a successful read", async () => {
    vi.useFakeTimers();
    const load = deferred<unknown>();
    m.list.mockReturnValueOnce(load.promise).mockResolvedValue({ success: true, data: [] });
    await v.render(<Page />);
    await v.click("Alertas & Exceções");
    expect(v.container.textContent).toContain("Carregando alertas");
    expect(v.container.textContent).not.toContain("Nenhum alerta");
    await act(async () => load.reject(new Error("offline")));
    expect(v.container.textContent).toContain("Não foi possível atualizar");
    expect(v.container.textContent).not.toContain("Nenhum alerta");
    await act(async () => vi.advanceTimersByTime(15000));
    expect(v.container.textContent).toContain("Nenhum alerta pendente");
    expect(v.container.textContent).not.toContain("solicitações estão regulares");
  });
  it("flags stale alerts after a failed refresh and recovers without hiding pending work", async () => {
    vi.useFakeTimers();
    await v.render(<Page />);
    await v.click("Alertas & Exceções");
    await v.click("Resolvidos (0)");
    expect(v.container.textContent).toContain("Nenhum alerta resolvido");
    m.list.mockRejectedValueOnce(new Error("offline"));
    await act(async () => vi.advanceTimersByTime(15000));
    expect(v.container.textContent).toContain("A lista de alertas pode estar incompleta");
    expect(v.container.textContent).not.toContain("Nenhum alerta resolvido");
    expect(v.container.textContent).not.toContain("Resolvidos (0)");
    await v.click("Pendentes");
    expect(v.container.textContent).toContain("Conferir dados");
    await act(async () => vi.advanceTimersByTime(15000));
    expect(v.container.textContent).toContain("Pendentes (1)");
    expect(v.container.textContent).not.toContain("incompleta");
  });
  it("separates resolved alerts and finds the related request without moving it", async () => {
    const closed = {
      ...request.alerts[0],
      id: "closed",
      status: "RESOLVED",
      message: "Pendência antiga",
    };
    m.list.mockResolvedValue({
      success: true,
      data: [
        { ...request, alerts: [...request.alerts, closed] },
        { ...request, id: "synthetic-other", employeeName: "Pessoa B", alerts: [] },
      ],
    });
    await v.render(<Page />);
    await v.input('input[type="search"]', "Pessoa B");
    await v.click("Alertas & Exceções (1)");
    expect(v.container.textContent).toContain("Conferir dados");
    expect(v.container.textContent).not.toContain("Pendência antiga");
    await v.click("Resolvidos (1)");
    expect(v.container.textContent).toContain("Pendência antiga");
    expect(v.container.textContent).not.toContain("Resolução pendente");
    await v.click("Pendentes (1)");
    await v.click("Buscar pedido");
    expect(v.container.textContent).toContain("1 de 2");
    expect(v.container.textContent).toContain("Pessoa sintética");
    expect(v.container.textContent).not.toContain("Pessoa B");
    await v.input('input[type="search"]', "Pessoa B");
    expect(v.container.textContent).toContain("Pessoa B");
    await v.click("Limpar filtros");
    expect(v.container.textContent).toContain("2 de 2");
    expect(m.advance).not.toHaveBeenCalled();
  });
  it("prioritizes a critical alert at the end of 4000 requests before paging", async () => {
    const data = Array.from({ length: 4000 }, (_, i) => ({
      ...request,
      id: "req-" + i,
      alerts: [
        {
          ...request.alerts[0],
          requestId: "req-" + i,
          severity: i === 3999 ? "CRITICAL" : "WARNING",
          message: "Revisar pedido " + i,
        },
      ],
    }));
    m.list.mockResolvedValue({ success: true, data });
    await v.render(<Page />);
    await v.click("Alertas & Exceções (4000)");
    expect(v.container.querySelectorAll("article")).toHaveLength(20);
    expect(v.container.querySelector("article")?.textContent).toContain("Revisar pedido 3999");
    expect(v.container.textContent).not.toContain("Revisar pedido 29");
    await v.click("Mostrar mais alertas");
    expect(v.container.textContent).toContain("Revisar pedido 29");
    await v.click("Atendimentos");
    await v.click("Alertas & Exceções");
    expect(v.container.textContent).not.toContain("Revisar pedido 29");
  });
  it("keeps in-company visits separate from missing clinics and requests deadline review", async () => {
    const onsite = {
      ...request,
      attendanceMode: "in_company",
      onSiteAddress: "Local de teste",
      examType: "periodico",
      requestedCity: "Cidade/BA",
      status: "kit_montado",
      digitalKit: {
        ...kit,
        returnDeadlineDays: null,
        clinicDetails: { name: "Sede da empresa", address: "Local de teste" },
      },
    };
    m.list.mockResolvedValue({ success: true, data: [onsite] });
    await v.render(<Page />);
    await v.click("Agrupar por cidade");
    expect(v.container.textContent).toContain("In company: 1");
    expect(v.container.textContent).not.toContain("Sem clínica");
    await v.click("Periódicos · CIDADE/BA");
    await v.click("Detalhes de Pessoa sintética");
    expect(v.container.textContent).toContain("Local de teste");
    await v.click("Abrir kit deste pedido");
    await v.click("Copiar Kit");
    const text = m.copy.mock.lastCall![0];
    expect(text).toContain("In company");
    expect(text).toContain("Local de teste");
    expect(text).not.toContain("Clínica Parceira");
    expect(text).not.toContain("0 dias úteis");
    expect(text).toContain("Prazo de devolução do ASO/XML eSocial a confirmar");
  });
  it("counts a mixed city once per request and searches the on-site mode", async () => {
    const periodic = { ...request, examType: "periodico", requestedCity: "Cidade/PR" };
    m.list.mockResolvedValue({
      success: true,
      data: [
        { ...periodic, id: "site", attendanceMode: "in_company" },
        { ...periodic, id: "none", clinicName: "A confirmar", digitalKit: undefined },
        {
          ...periodic,
          id: "known",
          clinicName: "Clínica Exemplo",
          exams: [{ name: "Clínico" }],
          digitalKit: { ...kit, kitSentAt: "recorded" },
        },
      ],
    });
    await v.render(<Page />);
    await v.click("Agrupar por cidade");
    const summary = v.button("Periódicos · CIDADE/PR");
    for (const item of [
      "3 pedidos · 1 exame",
      "In company: 1",
      "Sem clínica: 1",
      "Com kit vinculado: 2",
      "Sem kit vinculado: 1",
      "Envio registrado: 1",
      "Clínica Exemplo",
    ])
      expect(summary.textContent).toContain(item);
    await v.input('input[type="search"]', "in company");
    expect(v.container.textContent).toContain("1 de 3");
  });
  it.each([
    [0, "0 dias úteis"],
    [1, "1 dia útil"],
    [2, "2 dias úteis"],
  ] as const)("preserves a recorded return deadline of %s", async (days, label) => {
    m.list.mockResolvedValue({
      success: true,
      data: [{ ...request, digitalKit: { ...kit, returnDeadlineDays: days } }],
    });
    await v.render(<Page />);
    await v.click("Kit Digital");
    await v.click("Copiar Kit");
    const copied = m.copy.mock.lastCall![0];
    expect(copied).toContain(label);
    if (days === 0) expect(copied).toContain("confirmar se a devolução é no mesmo dia");
  });
  it("does not show another request's kit for copying, PDF generation or invitation", async () => {
    m.list.mockResolvedValue({
      success: true,
      data: [{ ...request, digitalKit: { ...kit, requestId: "different" } }],
    });
    await v.render(<Page />);
    await v.click("Kit Digital");
    expect(v.container.textContent).toContain("O kit pertence a outro pedido");
    expect(v.container.textContent).not.toContain("Copiar Kit");
    expect(v.container.textContent).not.toContain("Baixar kit");
    expect(v.container.textContent).not.toContain("Portal restrito");
    expect(v.container.textContent).not.toContain(kit.guiaNumber);
  });
  it("keeps an explicitly cleared or removed kit unselected across polling", async () => {
    vi.useFakeTimers();
    const other = { ...request, id: "other", digitalKit: { ...kit, guiaNumber: "GUIA-2" } };
    m.list.mockResolvedValue({ success: true, data: [request, other] });
    await v.render(<Page />);
    await v.click("Kit Digital");
    expect(v.container.querySelector("select")?.value).toBe("");
    expect(v.container.textContent).not.toContain("Portal restrito");
    await v.input("select", "other");
    expect(v.container.textContent).toContain("GUIA-2");
    await v.input("select", "");
    await act(async () => vi.advanceTimersByTime(15000));
    expect(v.container.querySelector("select")?.value).toBe("");
    await v.input("select", "other");
    m.list.mockResolvedValue({ success: true, data: [request] });
    await act(async () => vi.advanceTimersByTime(30000));
    expect(v.container.querySelector("select")?.value).toBe("");
    expect(v.container.textContent).not.toContain("Portal restrito");
    expect(m.copy).not.toHaveBeenCalled();
  });
  it.each(["success", "failure"])("isolates delayed clipboard %s by request", async (result) => {
    const other = { ...request, id: "other", digitalKit: { ...kit, guiaNumber: "GUIA-2" } };
    m.list.mockResolvedValue({ success: true, data: [request, other] });
    const write = deferred<void>();
    m.copy.mockReturnValueOnce(write.promise);
    await v.render(<Page />);
    await v.click("Kit Digital");
    await v.input("select", "synthetic");
    await v.click("Copiar Kit");
    await v.input("select", "other");
    expect(v.container.textContent).toContain("GUIA-2");
    expect(v.button("Aguarde a cópia anterior").disabled).toBe(true);
    await act(async () => {
      if (result === "success") write.resolve();
      else write.reject(new Error("clipboard unavailable"));
    });
    expect(v.container.textContent).not.toContain("Kit Copiado!");
    expect(v.container.textContent).not.toContain("Não foi possível copiar");
    await v.click("Copiar Kit");
    expect(m.copy.mock.lastCall![0]).toContain("GUIA-2");
    expect(v.container.textContent).toContain("Kit Copiado!");
    await v.input("select", "synthetic");
    expect(v.container.textContent).not.toContain("Kit Copiado!");
  });
  it("ignores clipboard success from an older revision of the same kit", async () => {
    vi.useFakeTimers();
    const write = deferred<void>();
    m.copy.mockReturnValueOnce(write.promise);
    await v.render(<Page />);
    await v.click("Kit Digital");
    await v.click("Copiar Kit");
    m.list.mockResolvedValue({
      success: true,
      data: [{ ...request, updatedAt: "changed", digitalKit: { ...kit, guiaNumber: "GUIA-3" } }],
    });
    await act(async () => vi.advanceTimersByTime(15000));
    await act(async () => write.resolve());
    expect(v.container.textContent).toContain("GUIA-3");
    expect(v.container.textContent).not.toContain("Kit Copiado!");
  });
  it("copies a kit only on clipboard confirmation and reports errors", async () => {
    vi.useFakeTimers();
    await v.render(<Page />);
    await v.click("Kit Digital");
    m.copy.mockRejectedValueOnce(new Error("clipboard unavailable"));
    await v.click("Copiar Kit");
    expect(v.container.textContent).toContain("Não foi possível copiar");
    expect(v.container.textContent).not.toContain("Kit Copiado!");
    await v.click("Copiar Kit");
    expect(v.container.textContent).toContain("Kit Copiado!");
    expect(v.container.textContent).not.toContain("Não foi possível copiar");
    expect(m.copy.mock.lastCall![0]).toContain("Exame para revisão");
    expect(m.copy.mock.lastCall![0]).toContain("2 dias úteis");
    await act(async () => vi.advanceTimersByTime(3000));
    expect(v.container.textContent).not.toContain("Kit Copiado!");
  });
  it("hides old requests and ignores stale create completion on logout", async () => {
    await v.render(<Page />);
    await v.click("Nova Solicitação de ASO");
    const p = deferred<unknown>();
    m.create.mockReturnValueOnce(p.promise);
    await v.submit();
    m.user = null;
    await v.render(<Page />);
    await act(async () => p.resolve({ success: true, data: request }));
    expect(v.container.textContent).not.toContain("Pessoa sintética");
    expect(v.container.textContent).not.toContain("registrada");
  });
  it("never starts a request whose token completes after leaving", async () => {
    const p = deferred<string>();
    m.user!.getIdToken.mockReturnValueOnce(p.promise);
    await v.render(<Page />);
    m.user = null;
    await v.render(<Page />);
    await act(async () => p.resolve("stale"));
    expect(m.list).not.toHaveBeenCalled();
  });
  it("retries failed polling without overlap", async () => {
    vi.useFakeTimers();
    m.list.mockRejectedValueOnce(new Error("temporary"));
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Não foi possível atualizar");
    await act(async () => vi.advanceTimersByTime(15000));
    expect(v.container.textContent).toContain("Pessoa sintética");
    expect(v.container.textContent).not.toContain("Não foi possível atualizar");
  });
});
