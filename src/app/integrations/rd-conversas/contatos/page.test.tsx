import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Page from "./page";

const session = vi.hoisted(() => ({
  user: { uid: "synthetic", getIdToken: async () => "synthetic" },
  role: "OPERATIONS",
  tenantId: null as string | null,
}));
vi.mock("@/firebase", () => ({ useUser: () => session }));
it("pagina os contatos, sinaliza números a conferir e limpa a lista quando muda o escopo", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const data = Array.from({ length: 51 }, (_, i) => ({
    row: i + 2,
    name: `Teste ${i + 1}`,
    phone: "",
    email: "",
    tags: "",
    whatsapp: i === 50 ? null : "https://wa.me/5541990010001",
  }));
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data }) });
  vi.stubGlobal("fetch", fetcher);
  try {
    await act(async () => root.render(<Page />));
    expect(host.querySelectorAll("tbody tr")).toHaveLength(50);
    const first = host.querySelector("tbody a");
    expect(first?.getAttribute("href")).toBe("https://wa.me/5541990010001");
    expect(first?.getAttribute("rel")).toContain("noreferrer");
    const next = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Próxima"
    )!;
    await act(async () => next.click());
    expect(host.querySelector("tbody")?.textContent).toContain("Teste 51");
    expect(host.querySelector("tbody a")).toBeNull();
    await act(async () => host.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    expect(host.textContent).toContain("Página 1 de 1");
    session.tenantId = "client";
    await act(async () => root.render(<Page />));
    expect(host.textContent).not.toContain("Teste 51");
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    session.tenantId = null;
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
