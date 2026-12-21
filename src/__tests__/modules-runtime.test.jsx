import { act } from "react";
import { expect, it, vi } from "vitest";
import { all, click, render, text } from "./modules-dom";
import { DevInterceptors } from "../components/dev-interceptors";
import { ErrorBoundary } from "../components/error-boundary";
import { FirebaseErrorListener } from "../components/FirebaseErrorListener";
import { errorEmitter } from "../firebase/error-emitter";
import { MobileBottomNav } from "../components/layout/mobile-bottom-nav";
import { OfflineSyncBadge } from "../components/layout/offline-sync-badge";
const state = vi.hoisted(() => ({
  user: { uid: "user" },
  activeClientId: "c1",
  toast: vi.fn(),
  toggleSidebar: vi.fn(),
  getPendingCount: vi.fn(),
}));
vi.mock("../components/ui/sidebar", () => ({ useSidebar: () => state }));
vi.mock("next/navigation", () => ({ usePathname: () => "/field-inspection" }));
vi.mock("../lib/offline-storage", () => ({ offlineStorage: state }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => state }));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => state }));
vi.mock("../firebase", () => ({ useUser: () => state }));
it("mantém o menu acessível e informa a fila local ao reconectar", async () => {
  vi.useFakeTimers();
  state.getPendingCount.mockRejectedValueOnce(Error("offline")).mockResolvedValue(3);
  await render(
    <>
      <MobileBottomNav />
      <OfflineSyncBadge />
    </>
  );
  expect(all("nav a").length).toBeGreaterThan(1);
  await click("Menu");
  expect(state.toggleSidebar).toHaveBeenCalled();
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(text()).toContain("Offline");
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(4000);
  });
  expect(state.getPendingCount).toHaveBeenCalledWith({ companyId: "c1", userId: "user" });
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: expect.stringContaining("3 registros") })
  );
});
it("isola eventos de permissão e libera o observador ao restaurar o módulo", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const off = vi.spyOn(errorEmitter, "off");
  await render(
    <ErrorBoundary>
      <FirebaseErrorListener />
      <span>Conteúdo restrito</span>
    </ErrorBoundary>
  );
  await act(async () => errorEmitter.emit("permission-error", Error("denied")));
  expect(text()).toContain("Módulo em Restauração");
  expect(text()).not.toContain("Conteúdo restrito");
  expect(off).toHaveBeenCalledWith("permission-error", expect.any(Function));
  expect(warning).toHaveBeenCalled();
  await render(
    <ErrorBoundary>
      <span>Restaurado</span>
    </ErrorBoundary>
  );
  const location = { href: "/erro", reload: vi.fn() };
  const originalWindow = window;
  vi.stubGlobal(
    "window",
    new Proxy(originalWindow, {
      get(target, key) {
        return key === "location" ? location : Reflect.get(target, key, target);
      },
    })
  );
  await click(/Ir para Dashboard/);
  expect(location.href).toBe("/");
  await click(/Atualizar Módulo/);
  expect(location.reload).toHaveBeenCalled();
  expect(text()).toBe("Restaurado");
});
it("intercepta avisos conhecidos sem ocultar outros erros e restaura os listeners", async () => {
  const original = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const register = vi.fn().mockRejectedValue(Error("Offline"));
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  await render(<DevInterceptors />);
  expect(register).toHaveBeenCalledWith("/sw.js");
  console.error("FIRESTORE", { code: "ca9" }, null);
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining("Intercepted"),
    expect.stringContaining("ca9")
  );
  const obj = {};
  obj.self = obj;
  console.error("other", obj);
  expect(original).toHaveBeenCalledWith("other", obj);
  const dispatch = () =>
    window.dispatchEvent(
      Object.assign(new Event("unhandledrejection", { cancelable: true }), {
        reason: Error("FIRESTORE"),
      })
    );
  expect(dispatch()).toBe(false);
  await render(null);
  expect(dispatch()).toBe(true);
  expect(console.error).toBe(original);
});
