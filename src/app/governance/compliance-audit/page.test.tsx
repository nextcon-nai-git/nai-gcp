import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  run: vi.fn(),
  token: vi.fn(),
  toast: vi.fn(),
  user: { uid: "auditor-synthetic" } as { uid: string } | null,
  company: "company-a",
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: m.user, role: "ADMIN" }) }));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: m.company }) }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));
vi.mock("@/ai/flows/compliance-auditor-flow", () => ({ runComplianceAudit: m.run }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/components/sst/analysis-link", () => ({ SstAnalysisLink: () => null }));
import Page from "./page";

const result = {
  legalRiskLevel: "BAIXO",
  applicableNrs: ["NR sintética"],
  findings: [{ description: "Achado sintético", legalBasis: "Teste", consequence: "Revisar" }],
  actionPlan5W2H: [],
  preventiveAlerts: ["Conferir evidência sintética"],
};
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.user = { uid: "auditor-synthetic" };
  m.company = "company-a";
  m.run.mockReset().mockResolvedValue(result);
  m.token.mockReset().mockResolvedValue("synthetic-token");
  m.toast.mockReset();
});
afterEach(async () => v.cleanup());

async function run() {
  await v.input("textarea", '{"findings":["sintético"]}');
  await v.click("Iniciar Auditoria Legal");
}
describe("compliance audit actions", () => {
  it("discards a rejected draft and preserves its input for revision", async () => {
    await v.render(<Page />);
    await run();
    expect(v.container.textContent).toContain("Achado sintético");
    await v.click("Rejeitar Parecer");
    expect(v.container.textContent).not.toContain("Achado sintético");
    expect(v.container.querySelector("textarea")?.value).toContain("sintético");
  });
  it("explains that protocol submission is unavailable without pretending to save", async () => {
    await v.render(<Page />);
    await run();
    expect(v.button("Protocolar Auditoria no SGI").disabled).toBe(true);
    expect(v.container.textContent).toContain(
      "A protocolação deste parecer ainda não está conectada ao SGI"
    );
  });
  it("invalidates the old opinion when the source JSON changes", async () => {
    await v.render(<Page />);
    await run();
    await v.input("textarea", '{"findings":["revisado"]}');
    expect(v.container.textContent).not.toContain("Achado sintético");
  });
  it("ignores an analysis completed after the source changed", async () => {
    const pending = deferred<typeof result>();
    m.run.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    await run();
    await v.input("textarea", '{"findings":["revisado"]}');
    await act(async () => pending.resolve(result));
    expect(v.container.textContent).not.toContain("Achado sintético");
    expect(m.toast).not.toHaveBeenCalled();
  });
  it("does not send a stale payload after the credential resolves in a different company", async () => {
    const pending = deferred<string>();
    m.token.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    await run();
    m.company = "company-b";
    await v.render(<Page />);
    await act(async () => pending.resolve("old-token"));
    expect(m.run).not.toHaveBeenCalled();
    expect(v.container.querySelector("textarea")?.value).toBe("");
  });
  it("rejects malformed JSON without contacting the action and allows a corrected retry", async () => {
    await v.render(<Page />);
    await v.input("textarea", "não é JSON");
    await v.click("Iniciar Auditoria Legal");
    expect(m.run).not.toHaveBeenCalled();
    expect(m.token).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Erro na Auditoria" }));
    await run();
    expect(v.container.textContent).toContain("Achado sintético");
  });
  it("serializes requests and exposes failure before allowing retry", async () => {
    const pending = deferred<typeof result>();
    m.run.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    await run();
    await v.click("Iniciar Auditoria Legal");
    expect(m.run).toHaveBeenCalledTimes(1);
    await act(async () => pending.reject(Error("Falha sintética")));
    expect(v.button("Iniciar Auditoria Legal").disabled).toBe(false);
    expect(m.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Erro na Auditoria", description: "Falha sintética" })
    );
    await v.click("Iniciar Auditoria Legal");
    expect(v.container.textContent).toContain("Achado sintético");
  });
  it("discards a late response after logout", async () => {
    const pending = deferred<typeof result>();
    m.run.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    await run();
    m.user = null;
    await v.render(<Page />);
    await act(async () => pending.resolve(result));
    expect(v.container.textContent).toContain("Entre no NAI");
    expect(v.container.textContent).not.toContain("Achado sintético");
    expect(m.toast).not.toHaveBeenCalled();
  });
});
