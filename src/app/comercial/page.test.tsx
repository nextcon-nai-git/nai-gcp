import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";
import Page from "./page";
import type { OpsTask } from "@/types/schema";

const state = vi.hoisted(() => ({
  auth: { uid: "operator" },
  profile: { role: "ADMIN", tenantId: "current", companyId: "previous" },
  quote: vi.fn(),
  write: vi.fn(),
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
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: async () => "test-token" }));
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
it("transfers catalog quantities to the quotation without losing data entered in the form", async () => {
  await view.render(<Page />);
  await view.input('input[placeholder="Ex: Construção Civil"]', "Indústria");
  await tab("Gerador de Escopo");
  const trigger = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find((el) =>
    el.textContent?.includes("Programas de Gestão")
  )!;
  if (trigger.getAttribute("aria-expanded") !== "true") await act(async () => trigger.click());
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
