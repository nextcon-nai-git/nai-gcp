import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const m = vi.hoisted(() => ({ push: vi.fn(), select: vi.fn(), toggle: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: m.push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: "synthetic-user", displayName: "Pessoa sintética" } }),
  useAuth: () => ({}),
  useFirestore: () => ({}),
  useMemoFirebase: (factory: () => unknown) => factory(),
  useDoc: () => ({ data: { name: "Pessoa sintética" } }),
}));
vi.mock("firebase/auth", () => ({ signOut: vi.fn() }));
vi.mock("firebase/firestore", () => ({ doc: (_: unknown, ...path: string[]) => path }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({
    activeClientId: "grupo_avp",
    setActiveClientId: m.select,
    isGlobalStaff: true,
    canBrowseAllCompanies: true,
    authorizedCompanies: ["grupo_avp"],
    isLoading: false,
  }),
}));
vi.mock("@/hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({
    data: [{ id: "grupo_avp", name: "Grupo AVP", active: true }],
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@/components/ui/sidebar", () => ({ useSidebar: () => ({ toggleSidebar: m.toggle }) }));
vi.mock("@/components/feedback/platform-feedback", () => ({ PlatformFeedback: () => null }));
vi.mock("./offline-sync-badge", () => ({ OfflineSyncBadge: () => null }));
vi.mock("next/image", () => ({
  default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} />,
}));

// Keep DropdownMenu, Dialog, their portals and GlobalCommandPalette real: the
// previous header unit tests replaced these primitives and could not detect a modal lock.
import { TopNav } from "./top-nav";

let v: ReturnType<typeof ui>;
let interceptedFocusLoops: number;
let scrollIntoViewDescriptor: PropertyDescriptor | undefined;
beforeEach(() => {
  expect(
    document.body.style.pointerEvents,
    "the preceding test must release its modal lock"
  ).not.toBe("none");
  // Two competing focus traps recurse synchronously in JSDOM. Bound only that
  // pathological recursion so the pre-fix run can reach the pointer-lock assertion.
  // A successful test must not hit this guard; ordinary DOM focus stays native.
  let focusDepth = 0;
  interceptedFocusLoops = 0;
  const nativeFocus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
    this: HTMLElement,
    options
  ) {
    if (focusDepth >= 10) {
      interceptedFocusLoops++;
      return;
    }
    focusDepth++;
    try {
      nativeFocus.call(this, options);
    } finally {
      focusDepth--;
    }
  });
  scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView"
  );
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  v = ui();
  m.push.mockReset();
  m.select.mockReset();
  m.toggle.mockReset();
});
afterEach(async () => {
  await v.cleanup();
  await finishFocusLifecycle();
  vi.restoreAllMocks();
  if (scrollIntoViewDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoViewDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
});

// Radix dispatches the FocusScope unmount callback in a zero-delay task.
const finishFocusLifecycle = () =>
  act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
async function openNewMenu() {
  const trigger = v.button("Novo");
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  await finishFocusLifecycle();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  return trigger;
}
const allActionsItem = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
    item.textContent?.includes("Ver Todas as Ações")
  )!;
const keyEvent = (key: string, modifier?: "ctrlKey" | "metaKey") =>
  new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...(modifier ? { [modifier]: true } : {}),
  });
const key = (value: string, modifier?: "ctrlKey" | "metaKey") =>
  act(async () =>
    (document.activeElement || document.body).dispatchEvent(keyEvent(value, modifier))
  );
const expectClosedAndInteractive = (trigger: HTMLElement, initialPointerEvents: string) => {
  expect(document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')).toBeNull();
  expect(document.body.style.pointerEvents).toBe(initialPointerEvents);
  expect(document.activeElement).toBe(trigger);
  expect(interceptedFocusLoops).toBe(0);
};
function ExternalPopup({ kind }: { kind: "menu" | "select" | "dialog" }) {
  if (kind === "menu")
    return (
      <DropdownMenu>
        <DropdownMenuTrigger>Abrir popup externo</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Ação de outra página</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  if (kind === "select")
    return (
      <Select defaultValue="example">
        <SelectTrigger aria-label="Abrir popup externo">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="example">Opção sintética</SelectItem>
        </SelectContent>
      </Select>
    );
  return (
    <Dialog>
      <DialogTrigger>Abrir popup externo</DialogTrigger>
      <DialogContent>
        <DialogTitle>Formulário de outra página</DialogTitle>
        <input aria-label="Campo externo" />
      </DialogContent>
    </Dialog>
  );
}

describe("header menu to command dialog", () => {
  it("releases pointer events after Novo, all actions, search and Close", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    await v.render(<TopNav />);
    const trigger = await openNewMenu();
    await act(async () => allActionsItem().click());
    await finishFocusLifecycle();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.style.pointerEvents).toBe("none");
    await v.input('input[placeholder^="O que"]', "Grupo AVP");
    await act(async () => trigger.focus());
    expect(document.activeElement).toBe(document.querySelector('input[placeholder^="O que"]'));
    await v.click("Close");
    await finishFocusLifecycle();
    expectClosedAndInteractive(trigger, initialPointerEvents);
    await openNewMenu();
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find((item) => item.textContent?.includes("NAI importa"))!
        .click()
    );
    await finishFocusLifecycle();
    expect(m.push).toHaveBeenCalledWith("/nai-importa");
  });
  it("supports keyboard selection and Escape, returning focus to Novo", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    await v.render(<TopNav />);
    const trigger = v.button("Novo");
    await act(async () => trigger.focus());
    await key("Enter");
    await finishFocusLifecycle();
    await act(async () => allActionsItem().focus());
    await key("Enter");
    await finishFocusLifecycle();
    expect(document.activeElement).toBe(document.querySelector('input[placeholder^="O que"]'));
    await key("Escape");
    await finishFocusLifecycle();
    expectClosedAndInteractive(trigger, initialPointerEvents);
  });
  it.each(["Novo", "Abrir menu da conta", "Selecionar empresa"])(
    "opens and closes via Ctrl+K while %s is open",
    async (label) => {
      const initialPointerEvents = document.body.style.pointerEvents;
      await v.render(<TopNav />);
      const trigger = v.button(label);
      await act(async () => trigger.focus());
      await key("Enter");
      await finishFocusLifecycle();
      expect(document.querySelector('[role="menu"], [role="listbox"]')).not.toBeNull();
      await key("k", "ctrlKey");
      await finishFocusLifecycle();
      // Only the command palette's own results may remain, not an open menu or selector.
      expect(document.querySelector('[role="menu"]')).toBeNull();
      const results = document.querySelectorAll('[role="listbox"]');
      expect(results).toHaveLength(1);
      expect(results[0].closest('[role="dialog"]')).not.toBeNull();
      expect(results[0].id).toBe(document.activeElement?.getAttribute("aria-controls"));
      expect(document.activeElement).toBe(document.querySelector('input[placeholder^="O que"]'));
      await key("k", "ctrlKey");
      await finishFocusLifecycle();
      expectClosedAndInteractive(trigger, initialPointerEvents);
    }
  );
  it("restores focus after direct search and Cmd+K, and keeps normal menu dismissal", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    await v.render(<TopNav />);
    const search = v.button("Buscar ações");
    await v.click("Buscar ações");
    await v.click("Close");
    await finishFocusLifecycle();
    expectClosedAndInteractive(search, initialPointerEvents);
    await key("k", "metaKey");
    await finishFocusLifecycle();
    await key("Escape");
    await finishFocusLifecycle();
    expectClosedAndInteractive(search, initialPointerEvents);
    const trigger = await openNewMenu();
    await key("Escape");
    await finishFocusLifecycle();
    expectClosedAndInteractive(trigger, initialPointerEvents);
  });
  it.each(["Escape", "Ctrl+K"])("cancels a pending command transition with %s", async (cancel) => {
    const initialPointerEvents = document.body.style.pointerEvents;
    await v.render(<TopNav />);
    const trigger = await openNewMenu();
    await act(async () => {
      allActionsItem().click();
      window.dispatchEvent(cancel === "Escape" ? keyEvent("Escape") : keyEvent("k", "ctrlKey"));
    });
    await finishFocusLifecycle();
    expectClosedAndInteractive(trigger, initialPointerEvents);
  });
  it("does not open a pending command dialog after the header unmounts", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    await v.render(<TopNav />);
    await openNewMenu();
    await act(async () => {
      allActionsItem().click();
      await v.render(null);
    });
    await finishFocusLifecycle();
    expect(document.querySelector('[role="dialog"], [role="menu"]')).toBeNull();
    expect(document.body.style.pointerEvents).toBe(initialPointerEvents);
    expect(interceptedFocusLoops).toBe(0);
  });
  it.each(["menu", "select", "dialog"] as const)(
    "does not open over an external %s or queue a late dialog",
    async (kind) => {
      const initialPointerEvents = document.body.style.pointerEvents;
      await v.render(
        <>
          <TopNav />
          <ExternalPopup kind={kind} />
        </>
      );
      const trigger = v.button("Abrir popup externo");
      await act(async () => trigger.focus());
      if (kind === "dialog") await act(async () => trigger.click());
      else await key("Enter");
      await finishFocusLifecycle();
      expect(
        document.querySelector('[role="menu"], [role="listbox"], [role="dialog"]')
      ).not.toBeNull();
      await key("k", "ctrlKey");
      await finishFocusLifecycle();
      expect(document.querySelector('input[placeholder^="O que"]')).toBeNull();
      await key("Escape");
      await finishFocusLifecycle();
      expectClosedAndInteractive(trigger, initialPointerEvents);
      await key("k", "ctrlKey");
      await finishFocusLifecycle();
      expect(document.querySelector('input[placeholder^="O que"]')).not.toBeNull();
      await v.click("Close");
      await finishFocusLifecycle();
      expectClosedAndInteractive(trigger, initialPointerEvents);
    }
  );
  it("waits for a closing external popup to unmount before allowing the shortcut", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    const nativeStyle = getComputedStyle;
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = nativeStyle(element, pseudo);
      if (element.hasAttribute("data-exit-popup"))
        Object.defineProperty(style, "animationName", {
          get: () => (element.getAttribute("data-state") === "closed" ? "test-exit" : "test-enter"),
        });
      return style;
    });
    await v.render(
      <>
        <TopNav />
        <DropdownMenu>
          <DropdownMenuTrigger>Popup com animação de saída</DropdownMenuTrigger>
          <DropdownMenuContent data-exit-popup="true">
            <DropdownMenuItem>Ação externa</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    );
    const trigger = v.button("Popup com animação de saída");
    await act(async () => trigger.focus());
    await key("Enter");
    await finishFocusLifecycle();
    await key("Escape");
    const exiting = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(exiting?.getAttribute("data-state")).toBe("closed");
    await key("k", "ctrlKey");
    await finishFocusLifecycle();
    expect(document.querySelector('input[placeholder^="O que"]')).toBeNull();
    await act(async () =>
      exiting.dispatchEvent(
        Object.assign(new Event("animationend", { bubbles: true }), { animationName: "test-exit" })
      )
    );
    await finishFocusLifecycle();
    expectClosedAndInteractive(trigger, initialPointerEvents);
  });
});
