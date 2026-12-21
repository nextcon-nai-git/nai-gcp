import React, { act } from "react";
import { it, vi, expect, beforeEach } from "vitest";
import { setupPages, stubReload, change, click, text, all, response, upload } from "./pages-dom";
import Contracts from "../app/contracts/page";
import Reports from "../app/reports/page";
import Client from "../app/client-center/page";
const s = vi.hoisted(() => ({
  user: { uid: "admin", getIdToken: async () => "token" },
  role: "ADMIN",
  activeClientId: "a",
  db: "db",
  toast: vi.fn(),
  analyze: vi.fn(),
  integrate: vi.fn(),
  classify: vi.fn(),
  blob: vi.fn(),
  companies: [{ id: "a", name: "Teste", active: true, cnpj: "11222333000181" }],
  contracts: [
    {
      id: "ct",
      companyId: "a",
      companyName: "Cliente A",
      operationalTasks: [{ title: "Preparar documentação" }],
    },
  ],
  reports: [
    {
      id: "doc",
      name: "Laudo A",
      companyId: "a",
      statusIA: "Concluído",
      type: "pgr",
      storagePath: "clientes/a/sst_nrs/pgr/original.pdf",
      aiAnalysis: { resumo_executivo: "Revisão do laudo", acoes_imediatas_recomendadas: [] },
    },
  ],
}));
vi.mock("../firebase", () => ({
  useUser: () => s,
  useFirestore: () => s.db,
  useStorage: () => s.storage,
  useMemoFirebase: (f) => f(),
  useCollection: (ref) => ({ data: s[ref] || [], error: s.error }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => s }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => s }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "token" }));
vi.mock("../ai/flows/contract-analysis-flow", () => ({ analyzeContract: s.analyze }));
vi.mock("../ai/flows/document-classifier-flow", () => ({ classifyDocument: s.classify }));
vi.mock("../lib/contracts/integration", () => ({
  hashContractFile: async () => "hash",
  preserveContractSource: async () => ({ sha256: "a".repeat(64), sizeBytes: 8 }),
  integrateAnalyzedContract: s.integrate,
  ContractImportConfirmationPending: class extends Error {},
}));
vi.mock("next/link", () => ({ default: ({ href, children }) => <a href={href}>{children}</a> }));
vi.mock("firebase/storage", () => ({
  ref: (_s, path) => path,
  getBlob: s.blob,
  uploadBytes: vi.fn(),
  getDownloadURL: vi.fn(),
}));
vi.mock("firebase/firestore", () => ({
  collection: (_db, ...args) => args.at(-1),
  collectionGroup: (_db, group) => group,
  limit: vi.fn(),
  orderBy: vi.fn(),
  query: (r) => r,
  addDoc: vi.fn(),
  serverTimestamp: vi.fn(),
}));
const { render, api } = setupPages();
const file = new File(["%PDF-1.7"], "arquivo.pdf", { type: "application/pdf" });
const close = () =>
  act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
beforeEach(() => {
  s.db = "db";
  s.storage = { app: { options: { storageBucket: "test" } } };
  s.error = null;
  vi.clearAllMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    "FileReader",
    class {
      readAsDataURL() {
        this.result = "data:application/pdf;base64,VEVTVA==";
        this.onload();
      }
    }
  );
});
it("apresenta as tarefas vinculadas ao contrato salvo e fecha a consulta por ambos os controles", async () => {
  await render(<Contracts />);
  await click(/Cliente A/);
  expect(text()).toContain("Preparar documentação");
  await click("Fechar");
  expect(text()).not.toContain("Preparar documentação");
  await click(/Cliente A/);
  await close();
  await click("Atualizar acervo e clientes");
  expect(text()).not.toContain("Preparar documentação");
});
it.each(["abort", "invalid", "throw"])(
  "bloqueia a análise se a leitura falhar (%s)",
  async (mode) => {
    vi.stubGlobal(
      "FileReader",
      class {
        readAsDataURL() {
          if (mode === "abort") this.onabort();
          else if (mode === "invalid") this.onload();
          else throw Error("Leitura indisponível");
        }
      }
    );
    await render(<Contracts />);
    await upload('[type="file"]', file);
    expect(text()).toContain("nenhum contrato foi integrado");
    expect(s.analyze).not.toHaveBeenCalled();
  }
);
it("interrompe a leitura do contrato quando a tela é fechada", async () => {
  const abort = vi.fn();
  vi.stubGlobal(
    "FileReader",
    class {
      readAsDataURL() {}
      abort = abort;
    }
  );
  await render(<Contracts />);
  await upload('[type="file"]', file);
  await render(null);
  expect(abort).toHaveBeenCalledTimes(1);
  expect(s.analyze).not.toHaveBeenCalled();
});
it("não confirma integração se a gravação falhar", async () => {
  s.analyze.mockResolvedValueOnce({
    clientInfo: s.companies[0],
    clauses: { duties: [] },
    operationalTasks: [],
  });
  s.integrate.mockRejectedValueOnce(Error());
  await render(<Contracts />);
  await upload('[type="file"]', file);
  await change("select", "a");
  await click(all('input[type="checkbox"]')[0]);
  await click("Integrar SGI");
  expect(text()).toContain("Não foi possível confirmar a integração");
});
it("preserva o parecer quando o download falha", async () => {
  s.blob.mockRejectedValueOnce(Error("indisponível"));
  await render(<Reports />);
  await click("Baixar documento original");
  expect(s.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Não foi possível baixar o protocolo." })
  );
  await click("Ver Parecer IA");
  expect(text()).toContain("Revisão do laudo");
  await click("Fechar");
  await click("Ver Parecer IA");
  await close();
  expect(all('[role="dialog"]')).toHaveLength(0);
});
it("avisa sobre falha de classificação e impede o protocolo sem conexão com a base", async () => {
  s.classify
    .mockRejectedValueOnce(Error("Classificador indisponível"))
    .mockResolvedValueOnce({ docType: "pgr", companyName: "Unidade" });
  await render(<Reports />);
  await click(/Adicionar ao acervo/);
  const input = document.getElementById("ai-sorter");
  const picker = vi.spyOn(input, "click").mockImplementation(() => {});
  await click(input.parentElement);
  expect(picker).toHaveBeenCalled();
  await upload(input, file);
  expect(s.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Erro na Triagem IA" }));
  await upload("#ai-sorter", file);
  s.db = null;
  await render(<Reports />);
  await click("Confirmar armazenamento");
  expect(s.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Unidade não selecionada" })
  );
});
it("vincula os atalhos de indicadores aos filtros de periódicos e departamentos", async () => {
  const rows = ["overdue", "soon", "missing"].map((situation, i) => ({
    name: "Pessoa " + i,
    id: String(i),
    situation,
    dueDate: i === 2 ? null : "2026-01-01",
    department: "A",
  }));
  api.mockResolvedValue(
    response({
      company: { id: "a", name: "A" },
      issues: [],
      generatedAt: "2026-01-01T12:00:00Z",
      documents: [],
      requests: [],
      tasks: { open: 0, priorities: [] },
      periodics: { total: 3, items: rows, overdue: 1, soon: 1, missing: 1, current: 0 },
    })
  );
  await render(<Client />);
  const scroll = vi.fn();
  document.getElementById("priorities").scrollIntoView = scroll;
  await click(/Ações em aberto/);
  expect(scroll).toHaveBeenCalledWith({ behavior: "smooth" });
  for (const [i, label] of [
    /Prazos de ASO vencidos/,
    /Próximos 30 dias/,
    /Conferir datas ausentes/,
  ].entries()) {
    await click(label);
    expect(text()).toContain("Pessoa " + i);
    expect(text()).not.toContain("Pessoa " + ((i + 1) % 3));
    await click("Visão geral");
  }
  await click(/Solicitações em atendimento/);
  expect(text()).toContain("Nova solicitação");
  await click("Visão geral");
  await click("Engenharia e segurança");
  expect(document.getElementById("request-department").value).toBe("engineering");
  await change("#request-department", "financial");
  expect(document.getElementById("request-department").value).toBe("financial");
  expect(api).toHaveBeenCalledTimes(1);
});

it("retira os dados do contrato se o acesso for revogado e permite nova verificação", async () => {
  await render(<Contracts />);
  await click(/Cliente A/);
  expect(text()).toContain("Preparar documentação");
  s.error = { code: "permission-denied" };
  await render(<Contracts />);
  expect(text()).not.toContain("Preparar documentação");
  expect(text()).not.toContain("Cliente A");
  const reload = stubReload();
  await click("Verificar acesso novamente");
  expect(reload).toHaveBeenCalledTimes(1);
});
it("não tenta baixar um documento se o armazenamento estiver indisponível", async () => {
  s.storage = null;
  await render(<Reports />);
  await click("Baixar documento original");
  expect(s.blob).not.toHaveBeenCalled();
  expect(text()).toContain("Laudo A");
});
