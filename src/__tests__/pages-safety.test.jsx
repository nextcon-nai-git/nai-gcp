import React, { act } from "react";
import { it, vi, expect, beforeEach } from "vitest";
import { setupPages, find, all, change, click, text, response } from "./pages-dom";
import Permits from "../app/risk-management/pt-apr/page";
import Importer from "../app/risk-management/pgr-analysis/page";
import WorkOrders from "../app/work-orders/page";
const session = vi.hoisted(() => ({
  role: "ENGINEER",
  servedCompanies: ["a", "b"],
  activeClientId: "all",
  toast: vi.fn(),
  setActiveClientId: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => session }));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => session }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => session }));
vi.mock("../lib/pgr-request-headers", () => ({ pgrRequestHeaders: async () => ({}) }));
vi.mock("../components/pgr-agent-review", () => ({ PgrAgentReview: () => null }));
vi.mock("next/link", () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }));
vi.mock("../components/ui/select", () => ({
  Select: ({ children, onValueChange, value }) => (
    <select id="nai-company" value={value} onChange={(e) => onValueChange(e.target.value)}>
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
beforeEach(() => {
  session.user = { uid: "u", getIdToken: async () => "test" };
});
it("reconsulta a fila na troca de empresa e preserva apenas uma cópia de cada PT", async () => {
  const item = { id: "1", task: "Verificar escada", status: "awaiting_review" };
  api
    .mockResolvedValueOnce(response({ error: "Fila indisponível" }, 503))
    .mockResolvedValueOnce(response({ items: [], next: null }))
    .mockResolvedValueOnce(response({ items: [item], next: "abc", canReview: true }))
    .mockRejectedValueOnce(Error("Falha temporária"))
    .mockResolvedValueOnce(response({ items: [item, { id: "2", task: "Instalar painel" }] }))
    .mockResolvedValueOnce(response({}, 403));
  await render(<Permits />);
  expect(text()).toContain("Fila indisponível");
  await click("Atualizar fila");
  expect(text()).toContain("Nenhuma PT");
  await change("select", "b");
  expect(api.mock.lastCall[0]).toContain("company=b");
  await click("Carregar mais");
  expect(text()).toContain("Falha temporária");
  await click("Carregar mais");
  expect(api.mock.lastCall[0]).toContain("after=abc");
  expect(all("li")).toHaveLength(2);
  await click("Abrir PT");
  expect(text()).toContain("Não foi possível consultar o acervo");
});
it("lida com falha na consulta da equipe e registra a PT para a empresa escolhida", async () => {
  api
    .mockResolvedValueOnce(response({ items: [] }))
    .mockRejectedValueOnce(Error("Diretório indisponível"))
    .mockResolvedValueOnce(response({ employees: [{ id: "e", name: "Ana" }] }))
    .mockResolvedValueOnce(response({ id: "p", status: "awaiting_review", task: "Manutenção" }));
  await render(<Permits />);
  await click("Nova permissão");
  expect(text()).toContain("Diretório indisponível");
  await click("Cancelar");
  await click("Nova permissão");
  await change('[name="employee"]', "e");
  await change('[name="location"]', "Setor 2");
  await change('[name="task"]', "Manutenção");
  await click("Registrar PT");
  expect(body()).toMatchObject({
    companyId: "a",
    employeeId: "e",
    task: "Manutenção",
    location: "Setor 2",
    action: "create",
  });
  expect(text()).toContain("PT registrada e aguardando APR");
});

const companies = [
  { id: "a", name: "Empresa A" },
  { id: "b", name: "Empresa B" },
];
const source = { pagina: 1, trecho: "Lote de teste" };
const analysis = {
  identidade: { status: "identificada", evidencias: [] },
  pgrCardDetalhado: { razaoSocial: "Unidade X", cnpj: "11.222.333/0001-81" },
  analiseAgente: { status: "concluida", resumo: "Parecer registrado" },
  leitura: {
    modo: "extracao_documental",
    avisos: ["Página incompleta"],
    paginas: 1,
    paginasComTexto: 1,
  },
  prestadoresIdentificados: [
    { id: "p", nome: "Clínica X", cnpj: "04.252.011/0001-10", evidencias: [source] },
  ],
  riscosIdentificados: [
    { id: "r", agente: "Ruído local", evidencia: source, controlesDocumentados: [] },
  ],
  acoesCategorizadas: [],
};
const draft = { draftId: "d1", companies, analysis, canRegisterProviders: true };
const pdf = new File(["x"], "modelo.pdf", { type: "application/pdf" });
const drag = (type, files = []) =>
  act(async () => {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "dataTransfer", { value: { files } });
    document.querySelector('[aria-label="Enviar documento para o NAI importa"]').dispatchEvent(ev);
  });
it("exige sessão para receber arquivos arrastados", async () => {
  session.user = null;
  await render(<Importer />);
  await drag("drop", [pdf]);
  expect(text()).toContain("Entre no NAI para analisar documentos");
  expect(api).not.toHaveBeenCalled();
});
it("valida tamanho, formato e quantidade antes do envio", async () => {
  api.mockResolvedValueOnce(response({ error: "Diretório indisponível" }, 503));
  await render(<Importer />);
  expect(text()).toContain("Diretório indisponível");
  const choose = vi.spyOn(all('[type="file"]')[0], "click").mockImplementation(() => {});
  await click("Importar arquivo");
  expect(choose).toHaveBeenCalled();
  await drag("dragover");
  await drag("dragleave");
  await drag("drop", [pdf, pdf]);
  expect(text()).toContain("um documento por vez");
  await drag("drop", [new File([], "vazio.pdf")]);
  expect(text()).toContain("até 12 MB");
  await drag("drop", [new File(["x"], "formato.txt")]);
  expect(text()).toContain("Exporte outros formatos");
  expect(api).toHaveBeenCalledTimes(1);
});
it("exige nova confirmação após alterar vínculos e conserva o formulário após falha de gravação", async () => {
  api
    .mockResolvedValueOnce(response({ companies }))
    .mockResolvedValueOnce(response({ error: "Falha de leitura" }, 503))
    .mockResolvedValueOnce(
      response({
        ...draft,
        analysis: { ...analysis, identidade: { status: "incompleta", evidencias: [] } },
      })
    )
    .mockResolvedValueOnce(response(draft))
    .mockResolvedValueOnce(response({ error: "Gravação bloqueada" }, 403));
  await render(<Importer />);
  await drag("drop", [pdf]);
  expect(text()).toContain("Falha de leitura");
  await click("Tentar analisar novamente");
  expect(find("Organizar no sistema").disabled).toBe(true);
  await click("Analisar novamente");
  await act(async () => {
    find("Leitura e evidências").dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, button: 0 })
    );
  });
  expect(text()).toContain("Ruído local");
  expect(text()).toContain("Página incompleta");
  await change("#nai-company", "b");
  await click(document.querySelector("#nai-confirmed"));
  await click(document.querySelector("#nai-include-providers"));
  expect(find("Organizar no sistema").disabled).toBe(true);
  await change("#nai-due-date", "2026-12-01");
  await click(document.querySelector("#nai-confirmed"));
  await click("Organizar no sistema");
  expect(Object.fromEntries(api.mock.lastCall[1].body)).toMatchObject({
    companyId: "b",
    includeProviders: "false",
    dueDate: "2026-12-01",
  });
  expect(text()).toContain("Gravação bloqueada");
  expect(document.querySelector("#nai-company").value).toBe("b");
});
it("limpa a análise ao mudar o filtro do histórico", async () => {
  api
    .mockResolvedValueOnce(response({ companies }))
    .mockRejectedValueOnce(Error("Serviço indisponível"))
    .mockResolvedValueOnce(
      response({ records: [{ id: "doc", companyId: "a", fileName: "Teste.pdf", analysis }] })
    );
  await render(<Importer />);
  await change("#nai-history-company", "a");
  await click("Tentar novamente");
  await click(/Teste.pdf/);
  expect(text()).toContain("Unidade X");
  await change("#nai-history-company", "");
  expect(text()).not.toContain("Unidade X");
});
it("atualiza a prévia da ordem com instruções, riscos, exclusões e responsável", async () => {
  await render(<WorkOrders />);
  await change("#controle", "OS001");
  await change("#vigencia", "Janeiro");
  await click("Adicionar risco");
  await click("Adicionar risco");
  await change("select", "Físico");
  await click("Remover risco 2");
  await click("Adicionar EPI");
  await click("Remover EPI 1");
  await change("#instrucoes", "Isolar a área\nUsar capacete");
  await change("#proibicoes", "Não acessar");
  await change("#orientacoes", "Consultar supervisor");
  await change("#responsavel-nome", "Técnico X");
  const preview = document.querySelector("#work-order-preview").textContent;
  for (const value of [
    "Isolar a área",
    "Não acessar",
    "Consultar supervisor",
    "Técnico X",
    "Físico",
  ])
    expect(preview).toContain(value);
  expect(all('[id^="epi-"]')).toHaveLength(0);
});
