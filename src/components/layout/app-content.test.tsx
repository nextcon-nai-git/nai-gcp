import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signOut } from "firebase/auth";
import { AppContent } from "./app-content";

const state = vi.hoisted(() => ({
  user: null as { uid: string; email?: string } | null,
  role: null as string | null,
  isUserLoading: false,
  userError: null as Error | null,
  pathname: "/clients",
  replace: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => state, useAuth: () => ({}) }));
vi.mock("firebase/auth", () => ({ signOut: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("@/components/layout/top-nav", () => ({ TopNav: () => <nav>Top navigation</nav> }));
vi.mock("@/components/layout/app-sidebar", () => ({
  AppSidebar: () => <aside>Sidebar navigation</aside>,
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/components/commercial/nai-floating-widget", () => ({ NaiFloatingWidget: () => null }));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarProvider: ({ children }: { children: React.ReactNode }) => children,
  SidebarInset: ({ children }: { children: React.ReactNode }) => children,
}));

let element: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(state, {
    user: null,
    role: null,
    isUserLoading: false,
    userError: null,
    pathname: "/clients",
  });
  state.replace.mockClear();
  vi.mocked(signOut).mockClear();
  element = document.createElement("div");
  document.body.appendChild(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderProtectedChild() {
  const mounted = vi.fn();
  function Protected() {
    mounted();
    return <p>Protected data</p>;
  }
  await act(async () =>
    root.render(
      <AppContent>
        <Protected />
      </AppContent>
    )
  );
  return mounted;
}

describe("application access gate", () => {
  it.each([
    "/",
    "/contracts",
    "/financial",
    "/action-plans",
    "/clients",
    "/medical/health-management",
  ])("never mounts a forbidden page or the global shell for an expert (%s)", async (pathname) => {
    Object.assign(state, { user: { uid: "expert" }, role: "SCOPED_PROVIDER", pathname });
    expect(await renderProtectedChild()).not.toHaveBeenCalled();
    expect(state.replace).toHaveBeenCalledWith("/expert");
    expect(element.textContent).not.toContain("Sidebar navigation");
    expect(element.textContent).not.toContain("Top navigation");
  });
  it("mounts only the exclusive expert portal", async () => {
    Object.assign(state, { user: { uid: "expert" }, role: "SCOPED_PROVIDER", pathname: "/expert" });
    expect(await renderProtectedChild()).toHaveBeenCalled();
    expect(element.textContent).toContain("Portal de prestadores");
    expect(element.textContent).not.toContain("Top navigation");
  });
  it("never mounts protected children while redirecting a signed-out account", async () => {
    const mounted = await renderProtectedChild();
    expect(mounted).not.toHaveBeenCalled();
    expect(state.replace).toHaveBeenCalledWith("/login");
  });

  it.each([null, "USER"])(
    "explains pending access for an unprovisioned profile (%s)",
    async (role) => {
      state.user = { uid: "alice" };
      state.role = role;
      const mounted = await renderProtectedChild();
      expect(mounted).not.toHaveBeenCalled();
      expect(element.textContent).toContain("Sua conta aguarda liberação");
      expect(element.textContent).toContain("Verificar novamente");
    }
  );

  it("shows recovery controls without mounting protected data after a profile failure", async () => {
    state.user = { uid: "alice", email: "account@example.test" };
    state.userError = new Error("profile unavailable");
    const mounted = await renderProtectedChild();
    expect(mounted).not.toHaveBeenCalled();
    expect(element.textContent).toContain("Não foi possível carregar seu acesso");
    expect(element.textContent).toContain("account@example.test");
    const switchAccount = Array.from(element.querySelectorAll("button")).find(
      (button) => button.textContent === "Entrar com outra conta"
    );
    expect(switchAccount).toBeDefined();
    await act(async () => switchAccount!.click());
    expect(signOut).toHaveBeenCalledOnce();
    expect(mounted).not.toHaveBeenCalled();
  });

  it("keeps session recovery visible instead of redirecting away after authentication fails", async () => {
    state.userError = new Error("session timed out");
    expect(await renderProtectedChild()).not.toHaveBeenCalled();
    expect(element.textContent).toContain("Não foi possível carregar seu acesso");
    expect(element.textContent).toContain("Verificar novamente");
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("opens login after an explicit account switch even when sign-out emits no new auth callback", async () => {
    state.userError = new Error("session timed out");
    const mounted = await renderProtectedChild();
    const switchAccount = [...element.querySelectorAll("button")].find(
      (button) => button.textContent === "Entrar com outra conta"
    );
    await act(async () => switchAccount!.click());
    expect(signOut).toHaveBeenCalledOnce();
    expect(state.replace).toHaveBeenCalledWith("/login");
    expect(mounted).not.toHaveBeenCalled();
  });

  it("renders a provisioned account and keeps the login page available", async () => {
    state.user = { uid: "alice" };
    state.role = "ENGINEER";
    expect(await renderProtectedChild()).toHaveBeenCalled();
    state.user = null;
    state.role = null;
    state.pathname = "/login";
    await act(async () =>
      root.render(
        <AppContent>
          <p>Login form</p>
        </AppContent>
      )
    );
    expect(element.textContent).toContain("Login form");
  });

  it("preserves navigation after a screen failure and recovers on a route change", async () => {
    state.user = { uid: "alice" };
    state.role = "ENGINEER";
    vi.spyOn(console, "error").mockImplementation(() => {});
    function BrokenScreen(): React.ReactNode {
      throw new Error("synthetic screen failure");
    }
    await act(async () =>
      root.render(
        <AppContent>
          <BrokenScreen />
        </AppContent>
      )
    );
    expect(element.textContent).toContain("Tentar novamente");
    expect(element.textContent).toContain("Sidebar navigation");
    expect(element.textContent).toContain("Top navigation");

    state.pathname = "/employees";
    await act(async () =>
      root.render(
        <AppContent>
          <p>Outra tela disponível</p>
        </AppContent>
      )
    );
    expect(element.textContent).toContain("Outra tela disponível");
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(state.replace).not.toHaveBeenCalled();
  });
});
