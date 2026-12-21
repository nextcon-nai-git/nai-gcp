import React from "react";
import { it, expect, vi } from "vitest";
import { setupPages, change, text, all, click, response, upload } from "./pages-dom";
import { SocDashboard } from "../app/integrations/soc/soc-dashboard";
import SOC from "../app/integrations/soc/page";
import Convocations from "../app/integrations/soc/convocations/page";
import { summarizeConvocations } from "../lib/integrations/soc-convocations";

vi.mock("../firebase", () => {
  const user = { uid: "staff", getIdToken: async () => "token" };
  return { useUser: () => ({ user, role: "ADMIN" }) };
});
vi.mock("next/link", () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }));
const { render, api, body } = setupPages();
const snapshot = {
  schemaVersion: 1,
  source: "SOC · consulta manual",
  observedAt: "2025-01-01T12:00:00Z",
  dueSoonEnd: "2025-01-31",
  inactiveExcluded: 0,
  activeCompanies: Array.from({ length: 16 }, (_, i) => ({
    id: String(i + 1),
    name: "Fábrica " + (i + 1),
    lastReportedLives: 5,
  })),
  reports: [
    {
      id: "1",
      title: "Relatório A",
      scope: "Todos",
      category: "documents",
      status: "ready",
      periodStart: null,
      periodEnd: null,
      scheduledFor: null,
      note: "Teste",
    },
  ],
  administrativeTasks: [{ id: "1", task: "Conferência de unidade", company: "A" }],
  limitation: "Dados sintéticos",
};
const data = { snapshot, version: "v1", canPublish: true };
it("mostra totais e filtra os relatórios e a página de clientes de forma independente", async () => {
  api.mockResolvedValueOnce(response(data));
  await render(<SocDashboard />);
  expect(text()).toContain("Vidas na última contagem SOC: 80");
  expect(text()).toContain("Conferência de unidade");
  await click("Próxima");
  expect(text()).toContain("Página 2 de 2");
  await click("Anterior");
  await change('[placeholder="Nome ou código SOC"]', "fabrica 16");
  expect(text()).toContain("1 de 16 clientes");
  await change(all("select")[1], "documents");
  expect(text()).toContain("Relatório A");
  await change(all("select")[2], "empty");
  expect(text()).toContain("Nenhum relatório neste filtro");
  expect(text()).toContain("1 de 16 clientes");
});
it("bloqueia prévias inválidas antes da publicação e anexa a versão consultada à gravação simulada", async () => {
  api
    .mockResolvedValueOnce(response(data))
    .mockResolvedValueOnce(response({ ...data, version: "v2" }));
  await render(<SocDashboard />);
  const load = (payload) => upload('input[accept*="json"]', new File([payload], "test.json"));
  await load("x".repeat(750000));
  expect(text()).toContain("Arquivo maior");
  await load("{}");
  expect(text()).toContain("Arquivo fora do formato");
  await load("{");
  expect(text()).toContain("Arquivo JSON inválido");
  expect(api).toHaveBeenCalledTimes(1);
  await load(JSON.stringify(snapshot));
  await click("Publicar levantamento");
  expect(body()).toEqual({ snapshot, expectedVersion: "v1" });
  expect(text()).toContain("Levantamento publicado no painel interno");
});
it("rejeita arquivo CSV com colunas insuficientes mesmo em codificação legada", async () => {
  api.mockResolvedValueOnce(response(data));
  await render(<SocDashboard />);
  await change("select", "1");
  await change(all('[type="date"]')[0], "2025-01-01");
  await change(all('[type="date"]')[1], "2025-01-31");
  await upload('input[accept*="csv"]', new File([new Uint8Array([0xe3, 59, 65])], "test.csv"));
  expect(all('[role="alert"]')).toHaveLength(1);
  expect(api).toHaveBeenCalledTimes(1);
});
it("sinaliza resposta não estruturada", async () => {
  api.mockResolvedValueOnce(response([]));
  await render(<SocDashboard />);
  expect(text()).toContain("Resposta do SOC inválida");
});
it("confere a versão relida e aplica filtros às linhas das convocações", async () => {
  const rows = Array.from({ length: 51 }, (_, n) => ({
    Nome: "Técnico " + n,
    "Código Funcionario": String(n),
    "CNPJ DA UNIDADE": "11222333000181",
    UNIDADE: "Fábrica",
    Exame: "Clínico",
    "Refazer em": "",
  }));
  const summary = summarizeConvocations(rows, "2026-01-01");
  const base = { rows, summary, importId: "b", importedAt: "2026-01-01T12:00:00Z" };
  api
    .mockResolvedValueOnce(response({ snapshot: null }))
    .mockResolvedValueOnce(response({ summary, importId: "a" }))
    .mockResolvedValueOnce(response({ snapshot: base }));
  await render(<Convocations />);
  await upload("#convocation-file", new File(["test"], "test.csv"));
  expect(text()).toContain("A versão ativa mudou");
  await click("Próxima");
  expect(all("tbody tr")).toHaveLength(1);
  await click("Anterior");
  await change("input:not([type=file])", "tecnico 50");
  await change(all("select")[0], "Fábrica");
  await change(all("select")[1], "Sem vencimento informado");
  expect(all("tbody tr")).toHaveLength(1);
  expect(text()).toContain("Técnico 50");
});
it("bloqueia a consulta sem escopo e recusa retorno de empresa não autorizada", async () => {
  let companyIds = [];
  api.mockImplementation(async (url) => {
    if (url.includes("/dashboard")) return response({ snapshot: null });
    if (url.includes("resource=companies"))
      return response({
        data: [{ id: "2", name: "Fora da lista" }],
        recorded: true,
        checkedAt: "2026-01-01T12:00:00Z",
      });
    return response({ companyIds, resources: { companies: { configured: true } } });
  });
  await render(<SOC />);
  expect(text()).toContain("não tem empresas autorizadas");
  companyIds = ["1"];
  await click(/Verificar configuração/);
  await click("Empresas");
  await click("Consultar SOC");
  expect(text()).toContain("O SOC retornou outra empresa");
  expect(text()).not.toContain("Fora da lista");
});
it("confirma a quantidade lida apenas quando a versão ativa permanece a mesma", async () => {
  const summary = summarizeConvocations([], "2026-02-01");
  const base = { rows: [], summary, importId: "x", importedAt: "2026-02-01T12:00:00Z" };
  api
    .mockResolvedValueOnce(response({ snapshot: null }))
    .mockResolvedValueOnce(response({ summary, importId: "x" }))
    .mockResolvedValueOnce(response({ snapshot: base }));
  await render(<Convocations />);
  await upload("#convocation-file", new File(["test"], "test.csv"));
  expect(text()).toContain("Os dados foram relidos do servidor.");
});
