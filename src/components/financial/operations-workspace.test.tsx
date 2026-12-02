import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyFinanceBook } from "@/lib/financial/operations";
const mocks = vi.hoisted(() => ({
  user: null as null | { uid: string; getIdToken: () => Promise<string> },
  fetch: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: mocks.user }) }));
import { FinanceOperationsWorkspace } from "./operations-workspace";
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.user = { uid: "admin", getIdToken: async () => "synthetic" };
  mocks.fetch.mockReset();
  vi.stubGlobal("fetch", mocks.fetch);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => root.render(<FinanceOperationsWorkspace />));
}
function button(text: string) {
  return [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
}
describe("financial operations UI", () => {
  it.each(["fetch", "body"])("releases a stalled %s and ignores its late data", async (stage) => {
    vi.useFakeTimers();
    let resolve!: (value: unknown) => void;
    const pending = new Promise((done) => {
      resolve = done;
    });
    mocks.fetch.mockReturnValueOnce(
      stage === "fetch" ? pending : Promise.resolve({ ok: true, status: 200, json: () => pending })
    );
    await render();
    await act(async () => button("Abrir controle").click());
    await act(async () => vi.advanceTimersByTimeAsync(45001));
    expect(button("Abrir controle")?.disabled).toBe(false);
    expect(mocks.fetch.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () =>
      resolve(
        stage === "fetch" ? new Response(JSON.stringify(emptyFinanceBook())) : emptyFinanceBook()
      )
    );
    expect(container.textContent).not.toContain("Resultado gerencial registrado");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Tempo limite");
  });
  it("releases the control after a token timeout and never dispatches the abandoned request", async () => {
    vi.useFakeTimers();
    let resolveToken!: (token: string) => void;
    const token = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveToken = resolve;
          })
      )
      .mockResolvedValue("retry-token");
    mocks.user = { uid: "admin", getIdToken: token };
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify(emptyFinanceBook())));
    await render();
    await act(async () => button("Abrir controle").click());
    await act(async () => vi.advanceTimersByTimeAsync(45001));
    expect(button("Abrir controle")?.disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Tempo limite");
    expect(mocks.fetch).not.toHaveBeenCalled();
    await act(async () => resolveToken("abandoned-token"));
    expect(mocks.fetch).not.toHaveBeenCalled();
    await act(async () => button("Abrir controle").click());
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer retry-token");
    expect(container.textContent).toContain("Resultado gerencial registrado");
  });
  it("starts only one request for two clicks before React renders the busy state", async () => {
    const token = vi.fn().mockReturnValue(new Promise(() => {}));
    mocks.user = { uid: "admin", getIdToken: token };
    await render();
    const open = button("Abrir controle");
    await act(async () => {
      open.click();
      open.click();
    });
    expect(token).toHaveBeenCalledTimes(1);
  });
  it("does not invent balances before reading the authenticated book", async () => {
    await render();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("R$");
  });
  it("shows explicit failures instead of an empty successful ledger", async () => {
    mocks.fetch.mockResolvedValue(
      new Response(JSON.stringify({ error: "Acesso negado" }), { status: 403 })
    );
    await render();
    await act(async () => button("Abrir controle").click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Acesso negado");
    expect(container.textContent).not.toContain("Resultado gerencial registrado");
  });
  it("loads real state and exposes the workflows without changing provider data", async () => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify(emptyFinanceBook())));
    await render();
    await act(async () => button("Abrir controle").click());
    expect(container.textContent).toContain("Resultado gerencial registrado");
    expect(container.textContent).toContain("não substitui a DRE");
    await act(async () => button("Pagar e receber").click());
    expect(button("Novo título")).toBeDefined();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][1].method).toBe("GET");
  });
  it("opens the ERP areas without creating transactions", async () => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify(emptyFinanceBook())));
    await render();
    await act(async () => button("Abrir controle").click());
    await act(async () => button("Cadastros").click());
    expect(container.textContent).toContain("Plano de contas gerencial");
    await act(async () => button("Compras e vendas").click());
    expect(button("Novo pedido").disabled).toBe(true);
    await act(async () => button("Cobrança").click());
    expect(container.textContent).toContain("Nenhum recebível aprovado");
    await act(async () => button("Relatórios").click());
    expect(container.textContent).toContain("Não representa saldo histórico");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("discards finance responses after sign out", async () => {
    let done!: (r: Response) => void;
    mocks.fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          done = resolve;
        })
    );
    await render();
    await act(async () => button("Abrir controle").click());
    mocks.user = null;
    await render();
    await act(async () => done(new Response(JSON.stringify(emptyFinanceBook()))));
    expect(container.textContent).toContain("Entre com seu perfil");
    expect(container.textContent).not.toContain("Resultado gerencial");
  });
  it("clears a previously loaded ledger when financial access is revoked", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify(emptyFinanceBook())));
    await render();
    await act(async () => button("Abrir controle").click());
    expect(container.textContent).toContain("Resultado gerencial registrado");
    mocks.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Acesso financeiro revogado" }), { status: 403 })
    );
    await act(async () => button("Atualizar dados").click());
    expect(container.textContent).toContain("Acesso financeiro revogado");
    expect(container.textContent).not.toContain("Resultado gerencial registrado");
    expect(button("Exportar acervo")).toBeUndefined();
  });
  it("clears finance data even when a revoked session receives a non-JSON denial", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify(emptyFinanceBook())));
    await render();
    await act(async () => button("Abrir controle").click());
    expect(container.textContent).toContain("Resultado gerencial registrado");
    mocks.fetch.mockResolvedValueOnce(new Response("Denied", { status: 403 }));
    await act(async () => button("Atualizar dados").click());
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Resultado gerencial registrado");
    expect(button("Exportar acervo")).toBeUndefined();
  });
});
