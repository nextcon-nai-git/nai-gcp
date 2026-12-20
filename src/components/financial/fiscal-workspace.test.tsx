import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({ user: null as any, fetch: vi.fn() }));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: m.user }) }));
import { FiscalWorkspace } from "./fiscal-workspace";
const result = {
  company: "Empresa sintética",
  cnpj: "11222333000181",
  environment: "P",
  total: 2,
  page: 1,
  pages: 2,
  invoices: [
    {
      id: "one",
      number: "NF-10",
      orderNumber: "OS-1",
      customer: "Cliente sintético",
      issuedOn: "2026-10-01",
      amountCents: 123456,
      status: "billed",
    },
  ],
};
const response = (body: unknown, ok = true) => ({ ok, json: async () => body });
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.user = { uid: "a", getIdToken: vi.fn().mockResolvedValue("token-a") };
  m.fetch.mockReset().mockResolvedValue(response(result));
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await v.cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function query() {
  await v.input('[name="start"]', "2026-10-01");
  await v.input('[name="end"]', "2026-10-18");
  await v.submit();
}
describe("read-only fiscal consultation", () => {
  it("does not query without authentication and makes issuance limits explicit", async () => {
    m.user = null;
    await v.render(<FiscalWorkspace />);
    expect(v.button("Consultar notas").disabled).toBe(true);
    await query();
    expect(m.fetch).not.toHaveBeenCalled();
    expect(v.container.textContent).toContain("esta tela apenas consulta notas");
  });
  it("sends the chosen period and environment and formats money in cents", async () => {
    await v.render(<FiscalWorkspace />);
    await v.input('[name="environment"]', "H");
    await query();
    expect(JSON.parse(m.fetch.mock.calls[0][1].body)).toEqual({
      provider: "omie",
      page: 1,
      start: "2026-10-01",
      end: "2026-10-18",
      environment: "H",
    });
    expect(v.container.textContent).toContain("1.234,56");
    expect(v.container.textContent).toContain("01/10/2026");
    expect(v.container.textContent).toContain("Município não informado");
  });
  it("paginates without losing the selected query", async () => {
    await v.render(<FiscalWorkspace />);
    await query();
    expect(v.button("Anterior").disabled).toBe(true);
    m.fetch.mockResolvedValueOnce(response({ ...result, page: 2 }));
    await v.click("Próxima");
    expect(JSON.parse(m.fetch.mock.calls[1][1].body).page).toBe(2);
    expect(v.button("Próxima").disabled).toBe(true);
    await v.click("Anterior");
    expect(JSON.parse(m.fetch.mock.calls[2][1].body).page).toBe(1);
  });
  it("distinguishes no results from a service failure and supports retry", async () => {
    await v.render(<FiscalWorkspace />);
    m.fetch.mockResolvedValueOnce(response({ error: "Omie indisponível" }, false));
    await query();
    expect(v.container.textContent).toContain("Omie indisponível");
    expect(v.container.textContent).not.toContain("Nenhuma nota encontrada");
    m.fetch.mockResolvedValueOnce(response({ ...result, invoices: [], total: 0, pages: 0 }));
    await query();
    expect(v.container.textContent).toContain("Nenhuma nota encontrada");
    expect(v.container.textContent).toContain("Página 1 de 1");
  });
  it("blocks repeated requests while pending", async () => {
    await v.render(<FiscalWorkspace />);
    const p = deferred<any>();
    m.fetch.mockReturnValueOnce(p.promise);
    await query();
    await v.submit();
    expect(m.fetch).toHaveBeenCalledOnce();
    await act(async () => p.resolve(response(result)));
  });
  it("clears old invoices on logout and ignores late results", async () => {
    await v.render(<FiscalWorkspace />);
    const p = deferred<any>();
    m.fetch.mockReturnValueOnce(p.promise);
    await query();
    m.user = null;
    await v.render(<FiscalWorkspace />);
    await act(async () => p.resolve(response(result)));
    expect(v.container.textContent).not.toContain("NF-10");
  });
  it("does not send a token resolved after logout", async () => {
    await v.render(<FiscalWorkspace />);
    const p = deferred<string>();
    m.user.getIdToken.mockReturnValueOnce(p.promise);
    await query();
    m.user = null;
    await v.render(<FiscalWorkspace />);
    await act(async () => p.resolve("old"));
    expect(m.fetch).not.toHaveBeenCalled();
  });
  it("surfaces network failures and unlocks a new attempt", async () => {
    await v.render(<FiscalWorkspace />);
    m.fetch.mockRejectedValueOnce(Error("Conexão falhou"));
    await query();
    expect(v.container.textContent).toContain("Conexão falhou");
    expect(v.button("Consultar notas").disabled).toBe(false);
  });
  it("keeps the last confirmed page available when the next page fails", async () => {
    await v.render(<FiscalWorkspace />);
    await query();
    m.fetch.mockResolvedValueOnce(response({ error: "Omie indisponível" }, false));
    await v.click("Próxima");
    expect(v.container.textContent).toContain("Omie indisponível");
    expect(v.container.textContent).toContain("NF-10");
    expect(v.container.textContent).toContain("Página 1 de 2");
    expect(v.button("Próxima").disabled).toBe(false);
    m.fetch.mockResolvedValueOnce(response({ ...result, page: 2 }));
    await v.click("Próxima");
    expect(JSON.parse(m.fetch.mock.lastCall![1].body).page).toBe(2);
    expect(v.container.textContent).toContain("Página 2 de 2");
  });
  it("does not keep invoices from a previous period when a new query fails", async () => {
    await v.render(<FiscalWorkspace />);
    await query();
    await v.input('[name="start"]', "2026-11-01");
    await v.input('[name="end"]', "2026-11-30");
    m.fetch.mockResolvedValueOnce(response({ error: "Omie indisponível" }, false));
    await v.submit();
    expect(v.container.textContent).not.toContain("NF-10");
    expect(v.container.textContent).toContain("Omie indisponível");
  });
  it("releases a stalled token request at the time limit and ignores its late token", async () => {
    vi.useFakeTimers();
    await v.render(<FiscalWorkspace />);
    const token = deferred<string>();
    m.user.getIdToken.mockReturnValueOnce(token.promise);
    await query();
    expect(v.button("Consultando…").disabled).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(45000));
    expect(v.button("Consultar notas").disabled).toBe(false);
    expect(v.container.textContent).toContain("Tempo limite");
    await act(async () => token.resolve("late-token"));
    expect(m.fetch).not.toHaveBeenCalled();
    await query();
    expect(v.container.textContent).toContain("NF-10");
  });
  it("interrupts a stalled page request without discarding confirmed invoices", async () => {
    await v.render(<FiscalWorkspace />);
    await query();
    const pending = deferred<unknown>();
    m.fetch.mockReturnValueOnce(pending.promise);
    await v.click("Próxima");
    const signal = m.fetch.mock.lastCall![1].signal as AbortSignal;
    await v.click("Interromper consulta");
    expect(signal.aborted).toBe(true);
    expect(v.container.textContent).toContain("Consulta interrompida");
    expect(v.container.textContent).toContain("Página 1 de 2");
    expect(v.button("Consultar notas").disabled).toBe(false);
    await act(async () => pending.resolve(response({ ...result, page: 2 })));
    expect(v.container.textContent).toContain("Página 1 de 2");
  });
  it.each([401, 403])(
    "clears confirmed invoices if authorization is refused with %s",
    async (status) => {
      await v.render(<FiscalWorkspace />);
      await query();
      m.fetch.mockResolvedValueOnce({
        ...response({ error: "Acesso não autorizado" }, false),
        status,
      });
      await v.click("Próxima");
      expect(v.container.textContent).not.toContain("NF-10");
      expect(v.container.textContent).toContain("Acesso não autorizado");
    }
  );
});

describe("páginas fiscais com pendências", () => {
  const partial = { ...result, omissions: [{ position: 2, reason: "scope" }], total: 3 };
  it("mantém o aviso entre páginas e retira a pendência depois de nova validação", async () => {
    await v.render(<FiscalWorkspace />);
    m.fetch.mockResolvedValueOnce(response(partial));
    await query();
    expect(v.container.textContent).toContain("Consulta parcial");
    expect(v.container.textContent).toContain("Posição 2 · Emissor ou ambiente incompatível");
    expect(v.container.textContent).toContain("1 de 2 registros validados");
    expect(v.container.textContent).toContain("NF-10");
    m.fetch.mockResolvedValueOnce(response({ ...result, page: 2, total: 3 }));
    await v.click("Próxima");
    expect(v.container.textContent).toContain("Página 2 de 2");
    expect(v.container.textContent).toContain("Reconsultar página 1");
    expect(v.container.textContent).not.toContain("Posição 2");
    await v.click("Reconsultar página 1");
    expect(JSON.parse(m.fetch.mock.lastCall![1].body)).toMatchObject({
      page: 1,
      start: "2026-10-01",
      end: "2026-10-18",
    });
    expect(v.container.textContent).not.toContain("Consulta parcial");
  });
  it("distingue uma página bloqueada de um período sem notas e deixa avançar", async () => {
    await v.render(<FiscalWorkspace />);
    m.fetch.mockResolvedValueOnce(response({ ...partial, invoices: [] }));
    await query();
    expect(v.container.textContent).toContain("Nenhuma nota desta página passou na validação.");
    expect(v.container.textContent).not.toContain("Nenhuma nota encontrada");
    expect(v.button("Próxima").disabled).toBe(false);
    await v.input('[name="environment"]', "H");
    await v.submit();
    expect(v.container.textContent).not.toContain("Reconsultar página 1");
  });
  it("exibe código e OS apenas no aviso, sem renderizar diagnóstico inválido", async () => {
    await v.render(<FiscalWorkspace />);
    m.fetch.mockResolvedValueOnce(
      response({
        ...partial,
        total: 5,
        omissions: [
          { position: 2, reason: "status", diagnostic: { code: "R", orderNumber: "075" } },
          { position: 3, reason: "status", diagnostic: { code: "D", orderNumber: "NOME OCULTO" } },
          { position: 4, reason: "status", diagnostic: { code: "INDEVIDO", orderNumber: "777" } },
          { position: 5, reason: "scope", diagnostic: { code: "E", orderNumber: "999" } },
        ],
      })
    );
    await query();
    const alert = v.container.querySelector('[role="alert"]')?.textContent;
    expect(alert).toContain("Código Omie R · OS 075");
    expect(alert).toContain("Código Omie D");
    expect(alert).not.toMatch(/NOME OCULTO|INDEVIDO|777|999|Código Omie E/);
    expect(v.container.querySelector("table")?.textContent).not.toContain("075");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(1);
  });
});

describe("conferência do faturamento e do ISS", () => {
  const one = {
    ...result.invoices[0],
    issWithheld: true,
    issCents: 123,
    receiptNumber: "0032",
    receiptStatus: "004",
  };
  const two = { ...result.invoices[0], id: "two", issWithheld: false, amountCents: 1010 };
  const three = { ...result.invoices[0], id: "three", status: "cancelled", amountCents: 9000 };
  const summary = () => v.container.querySelector('[aria-label="Conferência do ISS"]')?.textContent;
  it("soma só as faturadas, separa o ISS e substitui páginas revisitadas", async () => {
    const first = { ...result, total: 3, invoices: [one, three] };
    const second = { ...result, total: 3, page: 2, invoices: [two] };
    await v.render(<FiscalWorkspace />);
    m.fetch
      .mockResolvedValueOnce(response(first))
      .mockResolvedValueOnce(response(second))
      .mockResolvedValueOnce(response(first));
    await query();
    expect(summary()).toContain("Subtotal parcial");
    expect(v.container.textContent).toContain("RPS 0032 · 004 · processado com sucesso");
    expect(v.container.textContent).toContain("ISS retido");
    await v.click("Próxima");
    expect(summary()).toContain("Faturamento do período");
    expect(summary()).toContain("1.244,66");
    expect(summary()).toContain("Com retenção do ISS (1)");
    expect(summary()).toContain("Sem retenção do ISS (1)");
    await v.click("Anterior");
    expect(summary()).toContain("1.244,66");
    await query();
    expect(summary()).toContain("Subtotal parcial");
    expect(summary()).toContain("Retenção não informada (1)");
    m.user = null;
    await v.render(<FiscalWorkspace />);
    expect(summary()).toBeUndefined();
  });
  it("mantém parcial mesmo na última página com um RPS pendente e omite código inseguro", async () => {
    await v.render(<FiscalWorkspace />);
    m.fetch.mockResolvedValueOnce(
      response({
        ...result,
        pages: 1,
        omissions: [
          {
            position: 2,
            reason: "status",
            diagnostic: {
              code: "R",
              receiptNumber: "ABC",
              receiptStatus: "003",
              batchStatus: "INDEVIDO",
            },
          },
        ],
      })
    );
    await query();
    expect(summary()).toContain("Subtotal parcial");
    expect(v.container.textContent).toContain("003 · processado com erro");
    expect(v.container.textContent).not.toMatch(/ABC|INDEVIDO/);
  });
  it("bloqueia notas repetidas entre páginas e reinicia por emitente", async () => {
    await v.render(<FiscalWorkspace />);
    await query();
    m.fetch.mockResolvedValueOnce(response({ ...result, page: 2 }));
    await v.click("Próxima");
    expect(summary()).toBeUndefined();
    expect(v.container.textContent).toContain("Totais indisponíveis");
    m.fetch.mockResolvedValueOnce(response({ ...result, cnpj: "22222222222222", invoices: [two] }));
    await v.click("Anterior");
    expect(summary()).toContain("1 de 2");
    expect(summary()).not.toContain("1.244,66");
  });
});
