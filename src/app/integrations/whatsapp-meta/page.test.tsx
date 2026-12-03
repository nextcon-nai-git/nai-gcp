import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Page from "./page";
const session = vi.hoisted(() => ({
  user: { uid: "synthetic", getIdToken: async () => "test" },
  role: "ADMIN",
  tenantId: null as string | null,
}));
vi.mock("@/firebase", () => ({ useUser: () => session }));
it("oferece o cadastro central e aguarda o número sem enviar mensagens", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetcher = vi
    .fn()
    .mockResolvedValue({
      ok: true,
      json: async () => ({ config: null, canConfigure: true, events: [], lastIncoming: 0 }),
    });
  vi.stubGlobal("fetch", fetcher);
  try {
    await act(async () => root.render(<Page />));
    expect(host.textContent).toContain("Aguardando o cadastro");
    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "/integrations/whatsapp-meta/contatos"
    );
    expect(host.querySelectorAll("input")).toHaveLength(2);
    expect(host.textContent).not.toContain("Enviar modelo hello_world");
    expect(fetcher.mock.calls.map((c) => c[1].method)).toEqual(["GET"]);
    session.tenantId = "externo";
    await act(async () => root.render(<Page />));
    expect(host.textContent).toContain("Acesso restrito");
    expect(host.querySelector("input")).toBeNull();
  } finally {
    session.tenantId = null;
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
