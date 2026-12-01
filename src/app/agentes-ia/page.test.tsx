import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";

const state = vi.hoisted(() => ({
  user: null as { uid: string; getIdToken: () => Promise<string> } | null,
  role: "ADMIN",
  company: "EMPRESA_A",
  token: vi.fn(),
  ask: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: state.user, role: state.role }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: state.company }),
}));
vi.mock("@/actions/sesmt-agents-actions", () => ({ askSesmtAgentAction: state.ask }));
vi.mock("next/link", () => ({
  default: ({ children, href }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href}>{children}</a>
  ),
}));
import Page from "./page";
let view: ReturnType<typeof ui>;
function answer(role = "engenheiro_seguranca", analysis = "Análise sintética") {
  return { success: true, data: { agentRole: role, agentTitle: role, analysis } };
}
beforeEach(() => {
  view = ui();
  state.role = "ADMIN";
  state.company = "EMPRESA_A";
  state.token.mockReset().mockResolvedValue("synthetic-token");
  state.user = { uid: "synthetic-admin", getIdToken: state.token };
  state.ask.mockReset().mockImplementation(async (role: string) => answer(role));
});
afterEach(async () => {
  await view.cleanup();
  vi.restoreAllMocks();
});
async function fill() {
  await view.render(<Page />);
  await view.input("textarea", "Revisar o plano de prevenção sintético.");
}
describe("SESMT agent actions", () => {
  it("submits to all five permitted specialists when the round-table mode is selected", async () => {
    await fill();
    await view.click("Mesa Redonda SESMT (5 IAs)");
    const submit = [...view.container.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("Consultar")
    )!;
    await act(async () => submit.click());
    expect(state.ask.mock.calls.map(([role]) => role)).toEqual([
      "engenheiro_seguranca",
      "tecnico_seguranca",
      "enfermeiro_trabalho",
      "ergonomista",
      "medico_trabalho",
    ]);
    expect(state.token).toHaveBeenCalledOnce();
  });

  it("does not issue overlapping requests through a quick prompt", async () => {
    const pending = deferred<ReturnType<typeof answer>>();
    state.ask.mockReturnValueOnce(pending.promise);
    await fill();
    await view.click("Consultar IA");
    await view.click("PGR & Risco de Máquinas");
    expect(state.ask).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(answer()));
  });

  it("discards a response completed after switching the active company", async () => {
    const pending = deferred<ReturnType<typeof answer>>();
    state.ask.mockReturnValueOnce(pending.promise);
    await fill();
    await view.click("Consultar IA");
    state.company = "EMPRESA_B";
    await view.render(<Page />);
    await act(async () => pending.resolve(answer(undefined, "Análise da empresa anterior")));
    expect(view.container.textContent).not.toContain("Análise da empresa anterior");
  });

  it("does not send a request using a token resolved after a company change", async () => {
    const token = deferred<string>();
    state.token.mockReturnValueOnce(token.promise);
    await fill();
    await view.click("Consultar IA");
    state.company = "EMPRESA_B";
    await view.render(<Page />);
    await act(async () => token.resolve("old-token"));
    expect(state.ask).not.toHaveBeenCalled();
  });

  it("recovers from an expired session token and allows another individual consultation", async () => {
    state.token.mockRejectedValueOnce(Error("expired"));
    await fill();
    await view.click("Consultar IA");
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Tente novamente"
    );
    expect(view.button("Consultar IA").disabled).toBe(false);
    expect(state.ask).not.toHaveBeenCalled();
    await view.click("Consultar IA");
    expect(state.ask).toHaveBeenCalledOnce();
    expect(view.container.textContent).toContain("Análise sintética");
  });

  it("shows each failed specialist while preserving the successful round-table responses", async () => {
    state.ask.mockImplementation(async (role: string) => {
      if (role === "tecnico_seguranca")
        return { success: false, error: "Especialista indisponível" };
      if (role === "enfermeiro_trabalho") throw Error("network");
      return answer(role, `Resposta sintética ${role}`);
    });
    await fill();
    await view.click("Mesa Redonda SESMT (5 IAs)");
    await view.click("Consultar Mesa Redonda");
    expect(state.ask).toHaveBeenCalledTimes(5);
    expect(view.container.textContent).toContain("Especialista indisponível");
    expect(view.container.textContent).toContain("A conexão com este agente foi interrompida");
    expect(view.container.textContent).toContain("Resposta sintética medico_trabalho");
    expect(view.button("Consultar Mesa Redonda").disabled).toBe(false);
  });

  it("stops the remaining round-table requests when the company changes", async () => {
    const pending = deferred<ReturnType<typeof answer>>();
    state.ask.mockReturnValueOnce(pending.promise);
    await fill();
    await view.click("Mesa Redonda SESMT (5 IAs)");
    await view.click("Consultar Mesa Redonda");
    state.company = "EMPRESA_B";
    await view.render(<Page />);
    await act(async () => pending.resolve(answer(undefined, "Resposta anterior")));
    expect(state.ask).toHaveBeenCalledOnce();
    expect(view.container.textContent).not.toContain("Resposta anterior");
  });

  it("does not retain an answer when the professional role loses access", async () => {
    await fill();
    await view.click("Consultar IA");
    expect(view.container.textContent).toContain("Análise sintética");
    state.role = "CLIENT";
    await view.render(<Page />);
    expect(view.container.textContent).not.toContain("Análise sintética");
    expect(view.button("Consultar IA").disabled).toBe(true);
  });

  it("requires a signed-in session", async () => {
    state.user = null;
    await view.render(<Page />);
    expect(view.container.textContent).toContain("Entre no NAI");
    expect(state.ask).not.toHaveBeenCalled();
  });
});
