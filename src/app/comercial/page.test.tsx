import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";
import Page from "./page";
import type { OpsTask } from "@/types/schema";

const state = vi.hoisted(() => ({
  auth: { uid: "operator" },
  profile: { role: "ADMIN", tenantId: "current", companyId: "previous" },
  quote: vi.fn(),
  pdf: vi.fn(),
  token: vi.fn(),
  write: vi.fn(),
  transaction: vi.fn(),
  tasks: vi.fn(),
  list: { data: [] as OpsTask[], loading: false, error: "" },
  retry: vi.fn(),
  toast: vi.fn(),
}));
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: state.auth, ...state.profile }),
  useFirestore: () => db,
  useStorage: () => null,
  useMemoFirebase: (make: () => unknown) => make(),
  useDoc: () => ({ data: state.profile }),
}));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...path: string[]) => path.join("/"),
  doc: (_db: unknown, ...path: string[]) => path.join("/"),
  addDoc: state.write,
  runTransaction: state.transaction,
  serverTimestamp: () => 0,
}));
vi.mock("@/hooks/use-pgr-workspace", () => ({
  useOperationalTaskList: (...args: unknown[]) => {
    state.tasks(...args);
    return { ...state.list, retry: state.retry };
  },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/kanban/task-edit-dialog", () => ({
  TaskEditDialog: ({ task }: { task: OpsTask }) => (
    <input aria-label="Rascunho" defaultValue={task.title} />
  ),
}));
vi.mock("@/components/commercial/nai-sales-pitch", () => ({ NaiSalesPitch: () => null }));
vi.mock("@/components/kanban/kanban-board", () => ({ KanbanBoard: () => null }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: state.token }));
vi.mock("@/lib/commercial/quote-pdf", () => ({
  createQuotePdf: state.pdf,
  quoteActivities: () => [],
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock("@/actions/nai-quote", () => ({ gerarOrcamentoComNai: state.quote }));

const result = {
  sucesso: true,
  orcamento: {
    propostaExecutiva: { apresentacao: "Proposta sintética" },
    roiEstimado: { valorEconomiaAnual: 0 },
    pacotes: [],
    cronograma: [],
    dicaEstrategica: "Revisar",
  },
};
let view: ReturnType<typeof ui>;
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/comercial");
  state.list = { data: [], loading: false, error: "" };
  state.profile = { role: "ADMIN", tenantId: "current", companyId: "previous" };
  view = ui();
  state.quote.mockResolvedValue(result);
  state.token.mockResolvedValue("test-token");
});
afterEach(async () => {
  await view.cleanup();
});
async function tab(label: string) {
  const item = [...view.container.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) =>
    el.textContent?.includes(label)
  )!;
  await act(async () =>
    item.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }))
  );
}
async function openManagementPrograms() {
  await tab("Gerador de Escopo");
  const trigger = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find((el) =>
    el.textContent?.includes("Programas de Gestão")
  )!;
  if (trigger.getAttribute("aria-expanded") !== "true") await act(async () => trigger.click());
}
async function fillQuoteForm() {
  await view.input('input[aria-label="Razão Social"]', "Empresa A");
  await view.input('input[aria-label="Setor / Atividade"]', "Indústria");
  await view.input('input[aria-label="Vidas"]', "50");
  await view.input('textarea[aria-label="Necessidades / Dores"]', "Gestão de SST");
}

it("limpa o último serviço removido ao voltar pela aba e impede exportar a proposta anterior", async () => {
  await view.render(<Page />);
  await fillQuoteForm();
  await openManagementPrograms();
  await view.click("Aumentar quantidade de PGR (NR-01)");
  await view.click("Configurar Proposta Final");
  await view.submit();
  expect(state.quote.mock.calls[0][0].servicosDesejados).toBe("PGR (NR-01) — 1 (unidade)");
  await view.click("Ajustar Escopo");
  await view.click("Programas de Gestão");
  await view.click("Diminuir quantidade de PGR (NR-01)");
  expect(view.button("Configurar Proposta Final").disabled).toBe(true);
  await tab("Consultoria NAI");
  expect(view.container.textContent).not.toContain("Exportar Dossiê PDF");
  expect(view.container.querySelector('[aria-label="Escopo selecionado no catálogo"]')).toBeNull();
  await view.submit();
  expect(state.quote.mock.calls[1][0].servicosDesejados).toBeUndefined();
  expect(state.write.mock.calls[1][1].description).not.toContain("PGR");
  expect(state.write.mock.calls[1][1].companyName).toBe("Empresa A");
});

it("recebe 4000 ASOs por digitação, mantém os ajustes e remove apenas o serviço apagado", async () => {
  await view.render(<Page />);
  await fillQuoteForm();
  await tab("Gerador de Escopo");
  await view.click("Saúde e Medicina Ocupacional");
  const selector = 'input[aria-label="Quantidade de Emissão de ASO"]';
  await view.input(selector, "150");
  const quantity = view.container.querySelector<HTMLInputElement>(selector)!;
  await act(async () => quantity.focus());
  expect([quantity.selectionStart, quantity.selectionEnd]).toEqual([0, 3]);
  await view.input(selector, "4000");
  await view.click("Aumentar quantidade de Emissão de ASO");
  await view.click("Diminuir quantidade de Emissão de ASO");
  await view.input('input[aria-label="Quantidade de Audiometria"]', "15");
  await view.input('input[aria-label="Quantidade de Audiometria"]', "");
  await view.click("Configurar Proposta Final");
  await view.submit();
  const scope = "Emissão de ASO — 4000 (vida)";
  expect(state.quote.mock.calls[0][0].servicosDesejados).toBe(scope);
  expect(state.write.mock.calls[0][1].description).toContain(scope);
});

it("impede proposta parcial com quantidade inválida mesmo trocando de aba", async () => {
  await view.render(<Page />);
  await fillQuoteForm();
  await openManagementPrograms();
  await view.click("Aumentar quantidade de PCMSO (NR-07)");
  const input = 'input[aria-label="Quantidade de PGR (NR-01)"]';
  await view.input(input, "1,5");
  expect(view.container.querySelector(input)?.getAttribute("aria-invalid")).toBe("true");
  expect(view.button("Configurar Proposta Final").disabled).toBe(true);
  await tab("Consultoria NAI");
  expect(view.button("Gerar Proposta de Elite").disabled).toBe(true);
  await view.submit();
  expect(state.quote).not.toHaveBeenCalled();
  await openManagementPrograms();
  await view.input(input, "2");
  await view.click("Configurar Proposta Final");
  await view.submit();
  expect(state.quote.mock.calls[0][0].servicosDesejados).toBe(
    "PGR (NR-01) — 2 (unidade)\nPCMSO (NR-07) — 1 (unidade)"
  );
});

it("descarta a geração em andamento ao mudar quantidades e usa o escopo atual no card", async () => {
  const pending = deferred<unknown>();
  state.quote.mockReturnValueOnce(pending.promise);
  await view.render(<Page />);
  await fillQuoteForm();
  await view.submit();
  await openManagementPrograms();
  await view.click("Aumentar quantidade de PCMSO (NR-07)");
  await view.click("Aumentar quantidade de PCMSO (NR-07)");
  await act(async () => pending.resolve(result));
  expect(state.write).not.toHaveBeenCalled();
  await tab("Consultoria NAI");
  await view.submit();
  const scope = "PCMSO (NR-07) — 2 (unidade)";
  expect(state.quote.mock.calls[1][0].servicosDesejados).toBe(scope);
  expect(state.write).toHaveBeenCalledOnce();
  expect(state.write.mock.calls[0][1].description).toContain(scope);
});

it("transfers catalog quantities to the quotation without losing data entered in the form", async () => {
  await view.render(<Page />);
  await view.input('input[placeholder="Ex: Construção Civil"]', "Indústria");
  await openManagementPrograms();
  const add = view.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Aumentar quantidade de PGR (NR-01)"]'
  )!;
  await act(async () => {
    add.click();
    add.click();
  });
  await view.click("Configurar Proposta Final");
  expect(view.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain(
    "Consultoria NAI"
  );
  expect(
    view.container.querySelector<HTMLInputElement>('input[placeholder="Ex: Construção Civil"]')
      ?.value
  ).toBe("Indústria");
  const pending = deferred<unknown>();
  state.write.mockReturnValueOnce(pending.promise);
  await view.submit();
  await view.submit();
  expect(state.quote).toHaveBeenCalledTimes(1);
  expect(state.quote.mock.calls[0][0]).toMatchObject({
    setor: "Indústria",
    servicosDesejados: "PGR (NR-01) — 2 (unidade)",
  });
  expect(state.quote.mock.calls[0][0]).not.toHaveProperty("email");
  expect(state.write).toHaveBeenCalledWith(
    "companies/current/tasks",
    expect.objectContaining({ companyId: "current" })
  );
  expect(state.toast).not.toHaveBeenCalled();
  await act(async () => pending.reject(new Error("denied")));
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: expect.stringContaining("card não foi salvo") })
  );
  expect(view.container.textContent).toContain("Proposta sintética");
});
it("loads the authorized sales funnel only when opened", async () => {
  await view.render(<Page />);
  expect(state.tasks).not.toHaveBeenCalledWith("current", true, "commercial");
  await tab("Funil de Vendas");
  expect(state.tasks).toHaveBeenCalledWith("current", true, "commercial");
});

it("includes internal operations in the global sales funnel", async () => {
  state.profile = { role: "OPERATIONS", tenantId: "", companyId: "nextcon" };
  await view.render(<Page />);
  await tab("Funil de Vendas");
  expect(state.tasks).toHaveBeenCalledWith("all", true, "commercial");
});

it("opens the CRM link directly and preserves the search and draft during a background refresh", async () => {
  window.history.replaceState(null, "", "/comercial?aba=funil");
  state.list.data = [
    {
      id: "task-1",
      companyId: "current",
      companyName: "Empresa São João",
      title: "Proposta de serviços",
      contactEmail: "contato@example.org",
      status: "sent",
      location: "Belém",
      dueDate: "",
    } as OpsTask,
  ];
  await view.render(<Page />);
  expect(state.tasks).toHaveBeenCalledWith("current", true, "commercial");
  const selector = 'input[aria-label="Buscar cards"]';
  await view.input(selector, "sao belem contato@");
  await view.click("Lista");
  expect(view.container.querySelector("tbody")?.textContent).toContain("Propostas Enviadas");
  await view.click("Proposta de serviços");
  await view.input('input[aria-label="Rascunho"]', "Alteração local");
  for (const loading of [true, false]) {
    state.list = { ...state.list, data: state.list.data.map((t) => ({ ...t })), loading };
    await view.render(<Page />);
    expect(view.container.querySelector<HTMLInputElement>(selector)?.value).toBe(
      "sao belem contato@"
    );
    expect(
      view.container.querySelector<HTMLInputElement>('input[aria-label="Rascunho"]')?.value
    ).toBe("Alteração local");
  }
  state.list = { loading: false, data: [], error: "Acesso negado" };
  await view.render(<Page />);
  expect(view.container.querySelector('[aria-label="Rascunho"]')).toBeNull();
  expect(view.container.textContent).not.toContain("Empresa São João");
  await view.click("Tentar novamente");
  expect(state.retry).toHaveBeenCalledOnce();
});

it("honors the chosen tab and keeps unrelated URL parameters when leaving the funnel", async () => {
  window.history.replaceState(null, "", "/comercial?origem=atalho");
  await view.render(<Page />);
  await tab("Funil de Vendas");
  expect(window.location.search).toBe("?origem=atalho&aba=funil");
  await tab("Gerador de Escopo");
  expect(window.location.search).toBe("?origem=atalho");
  expect(view.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain(
    "Gerador de Escopo"
  );
});

it("keeps the four internal proposal shortcuts without advertising client names or prices", async () => {
  await view.render(<Page />);
  const links = [...view.container.querySelectorAll<HTMLAnchorElement>('a[href^="/comercial/"]')];
  expect(new Set(links.map((el) => el.pathname)).size).toBe(4);
  for (const link of links) {
    expect(link.textContent).not.toMatch(/R\$|cliente\s+\S|grátis|\/mês/i);
    expect(link.querySelector("h3")?.textContent?.trim()).toBeTruthy();
  }
});

it("shows the PNCP publication day without assuming that an opportunity is open", async () => {
  const mock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      sucesso: true,
      oportunidades: [
        {
          numeroContratacao: "TEST-A",
          dataPublicacaoPncp: "2026-12-18",
          linkSistemaOrigem: "https://example.org/edital",
        },
        {
          numeroContratacao: "TEST-B",
          dataPublicacaoPncp: "2026-02-30",
          linkSistemaOrigem: "javascript:void(0)",
        },
      ],
    }),
  });
  vi.stubGlobal("fetch", mock);
  try {
    await view.render(<Page />);
    await tab("Radar PNCP");
    await view.click("Capturar Oportunidades");
    const text = view.container.textContent!;
    expect(text).toContain("18/12/2026");
    expect(text).toContain("Não informada");
    expect(text).not.toContain("Edital Ativo");
    expect(text).toContain("Conferir prazo");
    const links = [...view.container.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]')];
    expect(links.map((el) => el.href)).toEqual(["https://example.org/edital"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("lets the user retry a malformed response without freezing the PNCP tab", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sucesso: true }) })
  );
  try {
    await view.render(<Page />);
    await tab("Radar PNCP");
    await view.click("Capturar Oportunidades");
    expect(view.container.textContent).toContain("Tente novamente");
    expect(view.button("Capturar Oportunidades").disabled).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps usable notices when the PNCP returns a numeric date or malformed text", async () => {
  const oportunidades = [
    null,
    [],
    { numeroContratacao: 42, objetoCompra: "Saúde ocupacional", dataPublicacaoPncp: "2026-12-18" },
    {
      numeroContratacao: {},
      dataPublicacaoPncp: 20261218,
      orgaoEntidade: { razaoSocial: {} },
      objetoCompra: {},
      linkSistemaOrigem: ["https://example.org"],
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sucesso: true, oportunidades }) })
  );
  try {
    await view.render(<Page />);
    await tab("Radar PNCP");
    await view.click("Capturar Oportunidades");
    const text = view.container.textContent!;
    expect(text).toContain("Saúde ocupacional");
    expect(text).toContain("18/12/2026");
    expect(text).toContain("Não informada");
    expect(text).toContain("Objeto não informado");
    expect(text.match(/Conferir prazo/g)).toHaveLength(2);
    expect(view.container.querySelector('a[target="_blank"]')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("indica consulta parcial do PNCP sem ocultar os resultados disponíveis", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        sucesso: true,
        consultados: 50,
        parcial: true,
        indisponivel: true,
        oportunidades: [{ numeroContratacao: "PNCP-TESTE", objetoCompra: "Medicina do trabalho" }],
      }),
    })
  );
  try {
    await view.render(<Page />);
    await tab("Radar PNCP");
    await view.click("Capturar Oportunidades");
    expect(view.container.textContent).toContain("Consulta parcial");
    expect(view.container.textContent).toContain("indisponíveis");
    expect(view.container.textContent).toContain("PNCP-TESTE");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("explica a cobertura alternativa e oferece buscas diretas mesmo sem resposta", async () => {
  const buscar = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        sucesso: true,
        fonte: "compras-gov",
        parcial: true,
        consultados: 12,
        oportunidades: [],
      })
    )
    .mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", buscar);
  try {
    await view.render(<Page />);
    await tab("Radar PNCP");
    await view.click("Capturar Oportunidades");
    expect(view.container.textContent).toContain("Consulta parcial pelo Compras.gov.br");
    expect(view.container.textContent).toContain("Nenhum edital de SST no recorte consultado");
    await view.click("Capturar Oportunidades");
    expect(view.container.textContent).not.toContain("Nenhum edital de SST no recorte consultado");
    expect(view.container.textContent).not.toContain("Consulta parcial pelo Compras.gov.br");
    expect(
      view.container.querySelectorAll('nav[aria-label="Buscas diretas no PNCP"] a')
    ).toHaveLength(5);
    expect(view.container.querySelector('a[href*="q=PCMSO"]')?.getAttribute("href")).toBe(
      "https://pncp.gov.br/app/editais?q=PCMSO&status=recebendo_proposta&pagina=1"
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("impede exportar o PDF antigo ao alterar empresa, vidas ou necessidades", async () => {
  await view.render(<Page />);
  await view.input('input[aria-label="Razão Social"]', "Empresa A");
  for (const [field, value] of [
    ['input[aria-label="Razão Social"]', "Empresa B"],
    ['input[aria-label="Vidas"]', "78"],
    ['textarea[aria-label="Necessidades / Dores"]', "Treinamento"],
  ]) {
    await view.submit();
    expect(view.container.textContent).toContain("Exportar Dossiê PDF");
    await view.input(field, value);
    expect(view.container.textContent).toContain("Gere uma nova versão");
    expect(view.container.textContent).not.toContain("Proposta sintética");
    expect(view.container.textContent).not.toContain("Exportar Dossiê PDF");
  }
});

it("descarta uma geração que termina depois de uma alteração e permite uma nova consulta", async () => {
  const pending = deferred<unknown>();
  state.quote.mockReturnValueOnce(pending.promise);
  await view.render(<Page />);
  await view.input('input[aria-label="Razão Social"]', "Empresa A");
  await view.submit();
  await view.input('input[aria-label="Razão Social"]', "Empresa B");
  expect(view.button("Gerar Proposta de Elite").disabled).toBe(false);
  await act(async () => pending.resolve(result));
  expect(state.write).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain("Gere uma nova versão");
  await view.submit();
  expect(state.write).toHaveBeenCalledTimes(1);
  expect(state.write.mock.calls[0][1]).toMatchObject({
    companyName: "Empresa B",
    createdBy: "operator",
  });
  expect(state.write.mock.calls[0][1]).not.toHaveProperty("totalValue");
  expect(view.container.textContent).toContain("Proposta para Empresa B");
});

it("grava a referência existente se a proposta só tiver uma opção e mostra mensalidade zero", async () => {
  state.quote.mockResolvedValueOnce({
    ...result,
    orcamento: {
      ...result.orcamento,
      pacotes: [
        { nome: "Básico", servicosInclusos: [], valorImplementacao: 124.37, valorMensal: 0 },
      ],
    },
  });
  await view.render(<Page />);
  await view.input('input[aria-label="Vidas"]', "15");
  await view.submit();
  expect(state.write.mock.calls[0][1]).toMatchObject({
    totalValue: 124.37,
    description: expect.stringContaining("15 vidas"),
  });
  expect(state.write.mock.calls[0][1].description).toContain("pacote Básico");
  expect(state.write.mock.calls[0][1].description).toMatch(
    /Mensalidade de referência de R\$\s0,00/
  );
  expect(view.container.textContent).toContain("0,00 / mês");
});

it("mantém o preço da implementação e a mensalidade separados no funil, na tela e no PDF", async () => {
  const base = { nome: "Base", servicosInclusos: [], valorImplementacao: 15 };
  state.quote.mockResolvedValueOnce({
    ...result,
    orcamento: {
      ...result.orcamento,
      pacotes: [base, { ...base, nome: "Plus", valorImplementacao: 100.005, valorMensal: 19.995 }],
    },
  });
  state.pdf.mockResolvedValueOnce({ save: vi.fn() });
  await view.render(<Page />);
  await fillQuoteForm();
  await view.submit();
  const card = state.write.mock.calls[0][1];
  expect(card.totalValue).toBe(100.01);
  expect(card.description).toMatch(/pacote Plus por R\$\s100,01/);
  expect(card.description).toMatch(/Mensalidade de referência de R\$\s20,00/);
  expect(view.container.textContent).toContain("100,01");
  expect(view.container.textContent).toContain("20,00 / mês");
  await view.click("Exportar Dossiê PDF");
  expect(state.pdf.mock.calls[0][2].pacotes).toEqual([
    base,
    { ...base, nome: "Plus", valorImplementacao: 100.01, valorMensal: 20 },
  ]);
});

it("impede gravação e exportação quando uma opção fora da referência tem preço inválido", async () => {
  const base = { nome: "Base", servicosInclusos: [], valorImplementacao: 20 };
  state.quote.mockResolvedValueOnce({
    ...result,
    orcamento: { ...result.orcamento, pacotes: [{ ...base, valorMensal: -1 }, base] },
  });
  await view.render(<Page />);
  await fillQuoteForm();
  await view.submit();
  expect(state.write).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain("preço inválido");
  expect(view.container.textContent).not.toContain("Exportar Dossiê PDF");
  await view.submit();
  expect(state.write).toHaveBeenCalledOnce();
});

async function importCsv(rows = 1) {
  const input = view.container.querySelector<HTMLInputElement>(
    'input[aria-label="Arquivo CSV de prospecção"]'
  )!;
  const csv = [
    "Situação para o NAI;Empresa ou unidade;Histórico do contato;Evidências",
    ...Array.from({ length: rows }, (_, i) => "Prospecção;Empresa " + i + ";Contato;Registro"),
  ].join("\n");
  Object.defineProperty(input, "files", { configurable: true, value: [{ text: async () => csv }] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}
async function openFunnel() {
  state.profile = { role: "ADMIN", tenantId: "", companyId: "nextcon" };
  window.history.replaceState(null, "", "/comercial?aba=funil");
  await view.render(<Page />);
}
it("interrompe a prospecção antes de gravar se a sessão mudar durante a leitura do lote", async () => {
  await openFunnel();
  const pending = deferred<unknown>();
  const set = vi.fn();
  state.transaction.mockImplementationOnce((_db, run) => run({ get: () => pending.promise, set }));
  await importCsv();
  expect(state.transaction).toHaveBeenCalledTimes(1);
  state.profile = { role: "ADMIN", tenantId: "outra", companyId: "outra" };
  await view.render(<Page />);
  await act(async () => pending.resolve({ exists: () => false }));
  expect(set).not.toHaveBeenCalled();
  expect(view.container.textContent).not.toContain("Importação concluída");
});
it("mostra quantas empresas foram confirmadas antes de interromper e permite retomar sem duplicatas", async () => {
  await openFunnel();
  const pending = deferred<unknown>();
  const set = vi.fn();
  state.transaction
    .mockImplementationOnce((_db, run) => run({ get: async () => ({ exists: () => false }), set }))
    .mockImplementationOnce((_db, run) => run({ get: () => pending.promise, set }));
  await importCsv(21);
  expect(set).toHaveBeenCalledTimes(20);
  await view.click("Interromper importação");
  await act(async () => pending.resolve({ exists: () => false }));
  expect(set).toHaveBeenCalledTimes(20);
  expect(view.container.textContent).toContain("20 criações confirmadas");
  state.transaction.mockImplementation((_db, run) =>
    run({ get: async (ref: string) => ({ exists: () => !ref.endsWith("-20") }), set })
  );
  await importCsv(21);
  expect(set).toHaveBeenCalledTimes(21);
  expect(view.container.textContent).toContain("1 criadas, 20 já registradas");
});
it("libera nova tentativa ao interromper a espera e ignora a resposta atrasada", async () => {
  const pending = deferred<unknown>();
  state.quote.mockReturnValueOnce(pending.promise);
  await view.render(<Page />);
  await view.submit();
  await view.click("Interromper espera");
  expect(view.container.textContent).toContain("Nenhum card criado nesta tentativa");
  await view.submit();
  expect(state.write).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(result));
  expect(state.write).toHaveBeenCalledTimes(1);
});
it("limita o tempo da geração sem cancelar a gravação de um card em andamento", async () => {
  vi.useFakeTimers();
  try {
    const quote = deferred<unknown>();
    state.quote.mockReturnValueOnce(quote.promise);
    await view.render(<Page />);
    await view.submit();
    await act(async () => vi.advanceTimersByTimeAsync(90000));
    expect(view.container.textContent).toContain("Tempo limite");
    await act(async () => quote.resolve(result));
    expect(state.write).not.toHaveBeenCalled();
    const write = deferred<unknown>();
    state.write.mockReturnValueOnce(write.promise);
    await view.submit();
    await act(async () => vi.advanceTimersByTimeAsync(91000));
    expect(view.container.textContent).toContain("Salvando o card no funil");
    expect(view.container.textContent).not.toContain("Interromper espera");
    await act(async () => write.resolve({}));
    expect(view.container.textContent).toContain("Proposta sintética");
    expect(state.write).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("descarta o PDF feito sob outra revisão da ficha", async () => {
  const pending = deferred<unknown>();
  const save = vi.fn();
  state.pdf.mockReturnValueOnce(pending.promise);
  await view.render(<Page />);
  await view.submit();
  await view.click("Exportar Dossiê PDF");
  expect(state.pdf).toHaveBeenCalledOnce();
  await view.input('select[aria-label="Grau de Risco"]', "2");
  await act(async () => pending.resolve({ save }));
  expect(save).not.toHaveBeenCalled();
});
it("descarta o PDF anterior ao gerar novos preços com a mesma ficha", async () => {
  const pending = deferred<unknown>();
  const save = vi.fn();
  state.pdf.mockReturnValueOnce(pending.promise);
  for (const value of [100, 120]) {
    state.quote.mockResolvedValueOnce({
      ...result,
      orcamento: {
        ...result.orcamento,
        pacotes: [{ nome: "Base", servicosInclusos: [], valorImplementacao: value }],
      },
    });
  }
  await view.render(<Page />);
  await fillQuoteForm();
  await view.submit();
  await view.click("Exportar Dossiê PDF");
  expect(state.pdf).toHaveBeenCalledOnce();
  await view.submit();
  expect(view.container.textContent).toContain("120,00");
  await act(async () => pending.resolve({ save }));
  expect(save).not.toHaveBeenCalled();
});
it("não inicia a geração depois de mudar a sessão durante autenticação", async () => {
  const token = deferred<string>();
  state.token.mockReturnValueOnce(token.promise);
  await view.render(<Page />);
  await view.submit();
  state.profile = { role: "ADMIN", tenantId: "outra", companyId: "outra" };
  await view.render(<Page />);
  await act(async () => token.resolve("token-anterior"));
  expect(state.quote).not.toHaveBeenCalled();
  expect(state.write).not.toHaveBeenCalled();
});
