import React, { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "./app-sidebar";
const state = vi.hoisted(() => ({
  path: "/financial/notas-fiscais",
  role: "ADMIN",
  specialty: "",
  signOut: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.path,
  useRouter: () => ({ replace: state.replace, refresh: state.refresh }),
}));
vi.mock("@/firebase", () => ({
  useAuth: () => ({}),
  useFirestore: () => null,
  useUser: () => ({ user: { uid: "teste" } }),
  useDoc: () => ({ data: { role: state.role, specialty: state.specialty } }),
  useMemoFirebase: () => null,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("firebase/auth", () => ({ signOut: state.signOut }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock("next/image", () => ({ default: () => null }));
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  state.path = "/financial/notas-fiscais";
  state.role = "ADMIN";
  state.specialty = "";
  for (const mock of [state.signOut, state.replace, state.refresh, state.toast]) mock.mockReset();
  state.signOut.mockResolvedValue(undefined);
  localStorage.clear();
});
afterEach(() => view.cleanup());
const render = () =>
  view.render(
    <SidebarProvider>
      <AppSidebar />
    </SidebarProvider>
  );
describe("menu lateral por tarefa", () => {
  it("keeps the session and cache after logout failure and permits retry", async () => {
    localStorage.setItem("nai_grupo_avp_asos_cache:teste", "synthetic-cache");
    state.signOut.mockRejectedValueOnce(Error("offline"));
    await render();
    await view.click("Encerrar Sessão");
    expect(state.replace).not.toHaveBeenCalled();
    expect(localStorage.getItem("nai_grupo_avp_asos_cache:teste")).toBe("synthetic-cache");
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Não foi possível encerrar a sessão" })
    );
    expect(view.button("Encerrar Sessão").disabled).toBe(false);
    await view.click("Encerrar Sessão");
    expect(state.replace).toHaveBeenCalledWith("/login");
    expect(state.refresh).toHaveBeenCalledOnce();
    expect(localStorage.getItem("nai_grupo_avp_asos_cache:teste")).toBeNull();
  });
  it("submits logout only once while the first request is pending", async () => {
    const pending = deferred<void>();
    state.signOut.mockReturnValueOnce(pending.promise);
    await render();
    const button = view.button("Encerrar Sessão");
    await act(async () => {
      button.click();
      button.click();
    });
    expect(state.signOut).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);
    await act(async () => pending.resolve());
    expect(state.replace).toHaveBeenCalledOnce();
  });
  it("mostra três áreas e abre o grupo da página atual", async () => {
    await render();
    expect(
      Array.from(
        view.container.querySelectorAll('[data-sidebar="group-label"]'),
        (n) => n.textContent
      )
    ).toEqual(["Comercial", "Operacional", "Faturamento"]);
    expect(view.container.querySelectorAll("summary")).toHaveLength(9);
    expect(view.container.querySelector("details[open] summary")?.textContent).toBe(
      "Cobrança e notas"
    );
    expect(view.container.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe(
      "/financial/notas-fiscais"
    );
  });
  it("encontra tarefas com verbos e acentos e restaura os grupos ao limpar", async () => {
    await render();
    await view.input("input", "quero emitir uma nota");
    expect(view.container.querySelectorAll("details[open]")).toHaveLength(1);
    expect(view.container.querySelector("details a")?.getAttribute("href")).toBe(
      "/financial/notas-fiscais"
    );
    await view.click("Limpar busca");
    expect(view.container.querySelectorAll("summary")).toHaveLength(9);
    await view.input("input", "auditar s2220");
    expect(view.container.querySelector("details a")?.getAttribute("href")).toBe(
      "/esocial/messaging"
    );
  });
  it.each([
    ["ENGENHARIA", "/risk-management", "/health-control"],
    ["ENFERMAGEM", "/health-control", "/risk-management"],
  ])("respeita as telas do prestador %s", async (specialty, allowed, denied) => {
    state.role = "PROVIDER";
    state.specialty = specialty;
    await render();
    expect(view.container.querySelector('a[href="' + allowed + '"]')).not.toBeNull();
    for (const href of [denied, "/crm", "/cassi-billing", "/financial/notas-fiscais"])
      expect(view.container.querySelector('a[href="' + href + '"]')).toBeNull();
    await view.input("input", "emitir nota");
    expect(view.container.querySelectorAll("details a")).toHaveLength(0);
  });
});
