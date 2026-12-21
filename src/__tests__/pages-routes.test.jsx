import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, vi, expect } from "vitest";
import { setupPages, stubReload, all, click, text } from "./pages-dom";
import Schedule from "../app/safety/operational-scale/page";
import Flow from "../app/agency/nai-flow/page";
import Cloud from "../app/agency/cloud-infra/page";
import Intro from "../app/integrations/page";
import Docs from "../app/developer/docs/page";
import Fire from "../app/reports/fire-safety-cetesb/page";
import NotFound from "../app/not-found";
import Privacy from "../app/privacy/page";
import Terms from "../app/terms/page";
import Documents from "../app/documents/page";
import Network from "../app/accredited-network/page";
import Nativa from "../app/reports/technical-visit/nativa/page";
import Engehosp from "../app/reports/technical-visit/engehosp/page";
import Infographic from "../app/reports/nativa-infographic/page";
import Ergonomics from "../app/reports/industrial-ergonomics/page";
import Psychosocial from "../app/psychosocial/page";
import Importar from "../app/importar/page";
import Crm from "../app/crm/page";
import Hub from "../app/clinic-hub/page";
import ClientMap from "../app/agency/client-map/page";
import Butler from "../app/agency/butler/page";
import Analytics from "../app/analytics/page";
import Messaging from "../app/esocial/messaging/page";
import Analysis from "../app/analises-sst/[modulo]/page";
import Production from "../app/production/page";
import Operations from "../app/admin/operations/page";
import Suppliers from "../app/suppliers/qualification/page";
import Manifest from "../app/manifest";
import RouteError from "../app/error";
import GlobalError from "../app/global-error";
import Layout from "../app/layout";
import { getRiskLevel, getRiskScore, getCategoryConfig } from "../app/risk-management/risk-data";
import { Header } from "../app/risk-management/components/Header";
import { RiskTable } from "../app/risk-management/components/RiskTable";
import { reviewDeadlines } from "../app/trainings/deadlines";
import Chart from "../app/recharts-wrapper";

const router = vi.hoisted(() => ({ replace: vi.fn(), redirect: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  redirect: router.redirect,
  notFound: () => {
    throw Error("404");
  },
}));
vi.mock("next/link", () => ({ default: ({ href, children }) => <a href={href}>{children}</a> }));
vi.mock("next/image", () => ({ default: ({ alt }) => <span>{alt}</span> }));
vi.mock("../components/sst/analysis-link", () => ({ SstAnalysisLink: () => null }));
vi.mock("../components/providers/occupational-clinics-map", () => ({
  OccupationalClinicsMap: () => <div>Mapa de clínicas</div>,
}));
vi.mock("../components/sst/analysis-form", () => ({
  SstAnalysisForm: ({ moduleId }) => <div>{moduleId}</div>,
}));
vi.mock("../components/esocial/messaging-workspace", () => ({
  default: ({ initialCompany, initialAso }) => (
    <div>
      {initialCompany}/{initialAso}
    </div>
  ),
}));
vi.mock("../components/production/workspace", () => ({ default: () => <div>Produção</div> }));
vi.mock("../components/suppliers/qualification-workspace", () => ({
  SupplierQualificationWorkspace: () => <div>Qualificação</div>,
}));
vi.mock("../components/operations/operational-status-panel", () => ({
  OperationalStatusPanel: () => <div>Operações</div>,
}));
vi.mock("../firebase/config", () => ({ firebaseConfig: { projectId: "test-project" } }));
vi.mock("../app/globals.css", () => ({}));
vi.mock("../components/ui/toaster", () => ({ Toaster: () => null }));
vi.mock("../firebase/client-provider", () => ({
  FirebaseClientProvider: ({ children }) => children,
}));
vi.mock("../contexts/sgi-context", () => ({ SgiProvider: ({ children }) => children }));
vi.mock("../components/layout/app-content", () => ({ AppContent: ({ children }) => children }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }) => children,
  AreaChart: ({ children }) =>
    React.Children.toArray(children).filter((child) => child.type !== "defs"),
  Tooltip: ({ content }) => (
    <>
      {content}
      {React.cloneElement(content, { active: true, payload: [{ value: 45.5 }] })}
    </>
  ),
  Area: () => null,
}));
const { render, api } = setupPages();
it.each([
  ["Gerenciador Equipes Operacionais", Schedule],
  ["NAI FLOW", Flow],
  ["Integrações", Intro],
  ["NAI Developer Hub Docs", Docs],
  ["CETESB", Fire],
  ["Recurso ou Rota Indisponível", NotFound],
  ["Privacidade no NAI", Privacy],
  ["Informações de uso do NAI", Terms],
  ["Documentos", Documents],
  ["Mapa de clínicas", Network],
  ["Produção", Production],
  ["Operações", Operations],
  ["Qualificação", Suppliers],
])("abre a rota de %s sem iniciar requisições", async (title, Page) => {
  await render(<Page />);
  expect(text()).toContain(title);
  expect(api).not.toHaveBeenCalled();
});
it("fornece links do projeto sem indicar uma consulta automatizada de saúde", async () => {
  await render(<Cloud />);
  expect(text()).toContain("Status não consultado");
  expect(all("a").some((a) => a.href.includes("/project/test-project/apphosting"))).toBe(true);
});
it.each([
  ["Relatório de Visita Técnica", Nativa, 2],
  ["Visita Técnica & Inspeção", Engehosp, 2],
  ["Infográfico Integrado", Infographic, 1],
  ["AEP 2026", Ergonomics, 1],
])("abre a impressão local do documento %s", async (title, Page, count) => {
  vi.stubGlobal("print", vi.fn());
  await render(<Page />);
  expect(text()).toContain(title);
  for (const button of all("button").filter((el) => /Imprimir|PDF/.test(el.textContent)))
    await click(button);
  expect(window.print).toHaveBeenCalledTimes(count);
});
it.each([
  [Psychosocial, "/medical/health-management"],
  [Importar, "/data-import"],
  [Crm, "/comercial?aba=funil"],
  [Hub, "/"],
  [ClientMap, "/"],
  [Butler, "/action-plans"],
])("mantém o redirecionamento de %s para %s", async (Page, url) => {
  router.replace.mockClear();
  await render(<Page />);
  expect(router.replace).toHaveBeenCalledWith(url);
});
it("direciona o painel antigo de análise para o início", () => {
  Analytics();
  expect(router.redirect).toHaveBeenCalledWith("/");
});
it("propaga somente parâmetros únicos à mensageria e exige um módulo de análise conhecido", async () => {
  await render(
    await Messaging({ searchParams: Promise.resolve({ company: "c", aso: ["x", "y"] }) })
  );
  expect(text()).toBe("c/");
  await expect(Analysis({ params: Promise.resolve({ modulo: "inexistente" }) })).rejects.toThrow(
    "404"
  );
  await render(await Analysis({ params: Promise.resolve({ modulo: "ergonomia" }) }));
  expect(text()).toBe("ergonomia");
});
it("mantém a aplicação em português, permite recuperar a tela após erro e não exibe a mensagem interna", async () => {
  expect(Manifest()).toMatchObject({ start_url: "/", display: "standalone", short_name: "NAI" });
  const doc = document.implementation.createHTMLDocument();
  const root = createRoot(doc);
  const reset = vi.fn();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = Error("falha-interna");
  try {
    await act(async () => root.render(<Layout>Conteúdo</Layout>));
    expect(doc.documentElement.lang).toBe("pt-BR");
    expect(doc.body.textContent).toContain("Conteúdo");
    await act(async () => root.render(<GlobalError reset={reset} error={error} />));
    expect(doc.body.textContent).not.toContain("falha-interna");
    expect(log).toHaveBeenCalledWith("Fatal Platform Crash:", error);
    await click(doc.querySelector("button"));
    expect(reset).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
});
it("classifica as faixas de risco e exibe as categorias do inventário", async () => {
  expect([5, 6, 10, 15].map((score) => getRiskLevel(score).label)).toEqual([
    "Tolerável",
    "Moderado",
    "Substancial",
    "Crítico",
  ]);
  expect(getRiskScore(3, 5)).toBe(15);
  const categories = ["físico", "químico", "biológico", "ergonômico", "acidente", "outro"];
  const risks = categories.map((category, id) => ({
    category,
    id,
    hazard: "Agente " + id,
    control: "Isolamento",
  }));
  await render(
    <>
      <Header />
      <RiskTable risks={risks} />
    </>
  );
  expect(all("a")[0].getAttribute("href")).toBe("/risk-management/pgr-analysis");
  expect(all("tbody tr")).toHaveLength(categories.length);
  expect(new Set(categories.map((c) => getCategoryConfig(c).icon)).size).toBe(categories.length);
  expect(text()).toContain("Isolamento");
});
it("mostra valores monetários e quantidades em formatos distintos", async () => {
  await render(<Chart data={[{ value: 45.5 }]} isCurrency />);
  expect(text()).toMatch(/R\$\s*45,50/);
  await render(<Chart data={[{ value: 45.5 }]} />);
  expect(text()).toBe("45");
});
it("indica a linha do treinamento com código excessivo", () => {
  expect(reviewDeadlines("x".repeat(61) + ";NR;01/01/2026", "2026-01-01").issues[0]).toContain(
    "Linha 1 — limite"
  );
});

it("recarrega o portal por ação explícita após falha de permissões", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reset = vi.fn();
  await render(<RouteError error={Error("permission denied")} reset={reset} />);
  expect(text()).toContain("Bloqueio de Conformidade");
  const reload = stubReload();
  await click("Atualizar Portal");
  expect(reload).toHaveBeenCalledTimes(1);
  expect(reset).not.toHaveBeenCalled();
});
it.each(["ausente", "com falha"])(
  "recarrega a página após erro fatal com recuperação %s",
  async (mode) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reset =
      mode === "ausente"
        ? undefined
        : vi.fn(() => {
            throw Error("indisponível");
          });
    const doc = document.implementation.createHTMLDocument();
    const root = createRoot(doc);
    try {
      await act(async () => root.render(<GlobalError reset={reset} error={Error("falha")} />));
      const reload = stubReload();
      await click(doc.querySelector("button"));
      expect(reload).toHaveBeenCalledTimes(1);
      if (reset) expect(reset).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => root.unmount());
    }
  }
);
