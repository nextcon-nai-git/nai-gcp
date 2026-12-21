import React, { act } from "react";
import { it, vi, expect } from "vitest";
import { setupPages, find, click, all, text, change, response } from "./pages-dom";
import RD from "../app/integrations/rd-conversas/page";
import Saved from "../app/integrations/rd-conversas/contatos/page";
import Meta from "../app/integrations/whatsapp-meta/page";

vi.mock("../firebase", () => {
  const user = { uid: "operator", getIdToken: async () => "test" };
  return { useUser: () => ({ user, role: "SUPER_ADMIN" }) };
});
vi.mock("next/link", () => ({ default: ({ href, children }) => <a href={href}>{children}</a> }));
const { render, api, body } = setupPages();
const linked = { companyId: "c", employeeId: "w", companyName: "Factory", employeeName: "Person" };
function simulateRD() {
  api.mockImplementation(async (url, opts) => {
    const params = Object.fromEntries(new URL(url, "https://example.test").searchParams);
    const page = Number(params.page || 1);
    const data = JSON.parse(opts.body || "{}");
    switch (params.resource || data.action) {
      case "contacts":
        return response({
          page,
          pages: 2,
          data: [
            { id: "a", name: "Ana", phone: "", company: "", link: linked },
            { id: "b", name: "Bob", phone: "" },
          ],
        });
      case "directory": {
        const id = (params.companyId ? "w" : "c") + (params.after ? "2" : "");
        return response({ data: [{ id, name: id }], next: params.after ? null : "next" });
      }
      case "operators":
        return response({ data: [{ id: "op", name: "Operador A" }] });
      case "reports":
        return response({
          data: [{ contact: "Visitante", openedAt: "2026-12-20T01:00:00Z" }],
          summary: { loaded: 1, opened: 1, closed: 0, operators: 1 },
        });
      case "operation":
        return response({
          webhookDiagnostics: [],
          requests: [{ employeeName: "Pessoa" }],
          messages: [],
        });
      case "history":
        return response({ page, pages: 2, data: [{ text: "Mensagem " + page }] });
      case "link":
        return response({ link: { ...linked, companyName: "Nova unidade" } });
      case "draft":
        return response({ ...data, draftId: "review" });
      case "send":
        return response({ message: "Envio simulado" });
      default:
        throw Error("Requisição inesperada");
    }
  });
}
it("consulta relatórios filtrados, operadores e solicitações em painéis distintos", async () => {
  simulateRD();
  await render(<RD />);
  await click("Atendimentos e indicadores");
  expect(text()).toContain("Visitante");
  await change(all("input")[0], "2026-01-03");
  await change(all("input")[1], "2026-01-10");
  await change("select", "opened");
  expect(text()).not.toContain("Visitante");
  await click("Consultar período");
  expect(api.mock.lastCall[0]).toContain("start=2026-01-03&end=2026-01-10&status=opened");
  expect(text()).toContain("Registros carregados");
  await click("Operadores");
  expect(text()).toContain("Operador A");
  await click("Operação ASO");
  expect(text()).toContain("Solicitações de ASO · 1");
});
it("vincula um contato a uma unidade paginada e exige revisão antes de confirmar um envio simulado", async () => {
  simulateRD();
  await render(<RD />);
  await click("Atualizar consulta");
  await click("Próxima");
  expect(text()).toContain("Página 2 de 2");
  await click("Anterior");
  await change("input", "ana");
  expect(text()).not.toContain("Bob");
  await click("Vínculo, histórico e mensagem");
  expect(all("select")[1].value).toBe("w");
  await click("Carregar mais clientes");
  await change(all("select")[0], "c2");
  expect(all("select")[1].value).toBe("");
  await click("Carregar mais colaboradores");
  await change(all("select")[1], "w2");
  await click("Salvar vínculo");
  expect(body()).toEqual({ action: "link", contactId: "a", companyId: "c2", employeeId: "w2" });
  expect(text()).toContain("Nova unidade");
  api.mockResolvedValueOnce(response({ error: "Histórico bloqueado" }, 403));
  await click("Consultar histórico");
  expect(text()).toContain("Histórico bloqueado");
  await click("Consultar histórico");
  await click("Próxima", "button", 1);
  expect(text()).toContain("Mensagem 2");
  await click("Anterior", "button", 1);
  expect(text()).toContain("Mensagem 1");
  await change('[aria-label="Operador Tallos"]', "op");
  await change("textarea", "Teste de revisão");
  await click("Preparar revisão");
  expect(body()).toMatchObject({
    action: "draft",
    operatorId: "op",
    contactId: "a",
    message: "Teste de revisão",
  });
  expect(find("Autorizar e enviar agora").disabled).toBe(true);
  await click("Voltar e editar");
  await click("Preparar revisão");
  await change('[aria-label="Confirmação de envio"]', "AUTORIZAR ENVIO");
  await click("Autorizar e enviar agora");
  expect(body()).toEqual({ action: "send", draftId: "review", confirmation: "AUTORIZAR ENVIO" });
  expect(text()).toContain("Envio simulado");
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(all('[role="dialog"]')).toHaveLength(0);
});
it("recupera a agenda e reinicia a paginação ao filtrar telefones pendentes", async () => {
  const data = Array.from({ length: 51 }, (_, row) => ({
    row,
    name: row === 50 ? "Última" : "Teste " + row,
    phone: "",
    whatsapp: row === 50 ? "" : "https://example.test",
  }));
  api
    .mockResolvedValueOnce(response({ error: "Falha de consulta" }, 503))
    .mockResolvedValueOnce(response({ data }));
  await render(<Saved />);
  expect(text()).toContain("Falha de consulta");
  await click("Tentar novamente");
  await click("Próxima");
  expect(text()).toContain("Última");
  await click("Anterior");
  expect(text()).not.toContain("Última");
  await change("input", "ultima");
  await click(all("input")[1]);
  expect(all("tbody tr")).toHaveLength(1);
  expect(text()).toContain("Última");
});
const config = { phoneNumberId: "11223", recipient: "5511000000000", revision: 2 };
const snapshot = {
  config,
  canConfigure: true,
  canReply: true,
  events: [{ key: "one", kind: "status", at: 0, text: "delivered" }],
};
it("recupera a conexão, normaliza o cadastro do piloto e interrompe a exibição se a permissão for perdida", async () => {
  api
    .mockResolvedValueOnce(response({ error: "Serviço offline" }, 503))
    .mockResolvedValueOnce(response({ ...snapshot, config: null }))
    .mockImplementation(async (_, opts) =>
      response(opts.body ? { message: "Ação simulada" } : snapshot)
    );
  await render(<Meta />);
  expect(text()).toContain("Serviço offline");
  await click("Tentar novamente");
  await change(all("input")[0], "11223");
  await change(all("input")[1], "+55 (11) 00000-0000");
  await click("Salvar números de teste");
  expect(body()).toEqual({ ...config, revision: null, action: "configure" });
  await click("Verificar conexão com a Meta");
  expect(body()).toEqual({ action: "check", revision: 2 });
  await click(/Enviar modelo/);
  expect(body()).toMatchObject({ action: "send", body: null, revision: 2 });
  api.mockResolvedValueOnce(response({ error: "Acesso revogado" }, 403));
  await click("Atualizar conversa");
  expect(text()).toContain("Acesso revogado");
  expect(text()).not.toContain(config.recipient);
});
it("preserva a chave de repetição após falha temporária e troca após rejeição definitiva", async () => {
  api.mockResolvedValue(response(snapshot));
  await render(<Meta />);
  await change("textarea", " Mensagem ");
  for (const status of [503, 422, 503]) {
    api.mockResolvedValueOnce(response({ error: "Falha simulada" }, status));
    await click(/Enviar resposta/);
  }
  const posts = api.mock.calls.slice(1).map(([, o]) => JSON.parse(o.body));
  expect(posts[0]).toMatchObject({ action: "send", body: "Mensagem", revision: 2 });
  expect(posts[0].requestId).toBeTruthy();
  expect(posts[0].requestId).toBe(posts[1].requestId);
  expect(posts[2].requestId).not.toBe(posts[1].requestId);
});
it("atualiza o histórico a cada 30 segundos sem perder o histórico anterior quando a leitura falha", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  api
    .mockResolvedValueOnce(response({ ...snapshot, events: [] }))
    .mockResolvedValueOnce(response(snapshot))
    .mockRejectedValueOnce(Error("Consulta interrompida"));
  await render(<Meta />);
  expect(text()).not.toContain("Entregue");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(text()).toContain("Entregue");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(text()).toContain("Consulta interrompida");
  expect(text()).toContain("Entregue");
});
