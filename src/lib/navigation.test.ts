import { describe, expect, it } from "vitest";
import { additionalStaffShortcuts, matchesNavigationTask } from "./navigation";

describe("Busca de módulos por tarefa", () => {
  it.each([
    ["Agendar um exame", "/health-control?tab=esteira"],
    ["Quero ver o ISS da NFS-e", "/financial/notas-fiscais"],
    ["RPS no Omie", "/financial/notas-fiscais"],
    ["S 2220", "/esocial/messaging"],
    ["S-2220", "/esocial/messaging"],
    ["Licitações PNCP", "/comercial"],
    ["Comparar a DRE com Omie", "/financial/faturamento"],
    ["custo por sessão em Home Care", "/providers"],
    ["RDC 917", "/providers/home-care"],
    ["Licença sanitária CNES", "/providers/home-care"],
    ["atendimento domiciliar", "/providers"],
    ["Prazos de implantação", "/production"],
    ["a receber", "/financial"],
    ["buscar clínica", "/assistente"],
    ["OCR de LTCAT", "/nai-importa"],
    ["Treinamentos", "/trainings"],
  ])("localiza %s", (query, href) => expect(matchesNavigationTask(query, "", href)).toBe(true));
  it("rejeita uma busca vazia, pontuação isolada e termos incompletos", () => {
    for (const term of ["", " / ", "para a", "abrir contas geladeira"])
      expect(matchesNavigationTask(term, "Financeiro", "/financial")).toBe(false);
  });
  it("mantém apenas destinos internos únicos, pesquisáveis por título", () => {
    const paths = new Set<string>();
    for (const [href, title] of additionalStaffShortcuts) {
      expect(href).toMatch(/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/);
      expect(paths.has(href)).toBe(false);
      paths.add(href);
      expect(matchesNavigationTask(title, title, href)).toBe(true);
    }
    expect(paths.size).toBeGreaterThan(0);
  });
});
