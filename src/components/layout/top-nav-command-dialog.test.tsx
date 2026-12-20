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

const m = vi.hoisted(() => ({
  push: vi.fn(),
  select: vi.fn(),
  toggle: vi.fn(),
  uid: "synthetic-user",
  loading: false,
  global: true,
  companies: [] as { id: string; name: string }[],
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: m.push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: m.uid, displayName: "Pessoa sintética" } }),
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
    isGlobalStaff: m.global,
    canBrowseAllCompanies: m.global,
    authorizedCompanies: ["grupo_avp"],
    isLoading: false,
  }),
}));
vi.mock("@/hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({
    data: m.companies,
    isLoading: m.loading,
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
  m.uid = "synthetic-user";
  m.loading = false;
  m.global = true;
  m.companies = [
    { id: "alpha", name: "Alpha" },
    { id: "grupo_avp", name: "Grupo AVP" },
  ];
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

describe("troca rápida de empresa com o seletor Radix", () => {
  async function openCompanies() {
    await v.render(<TopNav />);
    const trigger = v.button("Selecionar empresa");
    await act(async () => trigger.focus());
    await key("Enter");
    const [network, first, current] = document.querySelectorAll<HTMLElement>('[role="option"]');
    expect(network.textContent).toContain("Rede Global");
    expect(first.textContent).toContain("Alpha");
    return { trigger, network, first, current };
  }
  const pointer = (target: HTMLElement, type: string, pointerType = "mouse", button = 0) =>
    act(async () =>
      target.dispatchEvent(
        Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button }), {
          pointerType,
          pointerId: 1,
        })
      )
    );

  it("não troca para a linha vizinha ao soltar o mouse e aceita o clique seguinte", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    const { network, first, trigger } = await openCompanies();
    await pointer(network, "pointerdown");
    await pointer(first, "pointermove");
    await pointer(first, "pointerup");
    expect(m.select).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
    await pointer(network, "pointerdown");
    await pointer(network, "pointerup");
    await finishFocusLifecycle();
    expect(m.select.mock.calls).toEqual([["all"]]);
    expectClosedAndInteractive(trigger, initialPointerEvents);
  });

  it("ignora soltar sem pressionar a opção, cancelamento e botão secundário", async () => {
    const { first } = await openCompanies();
    await pointer(first, "pointermove");
    await pointer(first, "pointerup");
    await pointer(first, "pointerdown");
    await pointer(first, "pointercancel");
    await pointer(first, "pointerup");
    await pointer(first, "pointerdown", "mouse", 2);
    await pointer(first, "pointerup", "mouse", 2);
    expect(m.select).not.toHaveBeenCalled();
  });
  it("descarta cliques na margem e identifica a mesma linha pelo texto ou pelo fundo", async () => {
    const { first } = await openCompanies();
    const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
    await pointer(first, "pointerdown");
    await pointer(list, "pointerup");
    await pointer(list, "pointerdown");
    await pointer(first, "pointerup");
    expect(m.select).not.toHaveBeenCalled();
    await pointer(first.querySelector<HTMLElement>("span")!, "pointerdown");
    await pointer(first, "pointerup");
    expect(m.select.mock.calls).toEqual([["alpha"]]);
  });

  it.each(["mouse", "touch", "pen", "assistive"])(
    "seleciona exatamente uma vez por %s",
    async (type) => {
      const { first } = await openCompanies();
      if (type !== "assistive") {
        await pointer(first, "pointerdown", type);
        await pointer(first, "pointerup", type);
      }
      if (first.isConnected) await act(async () => first.click());
      await finishFocusLifecycle();
      expect(m.select.mock.calls).toEqual([["alpha"]]);
    }
  );

  it("mantém o foco, Home e Enter para voltar à Rede Global", async () => {
    const { network, current } = await openCompanies();
    await finishFocusLifecycle();
    expect(document.activeElement).toBe(current);
    await key("Home");
    await finishFocusLifecycle();
    expect(document.activeElement).toBe(network);
    await key("Enter");
    await finishFocusLifecycle();
    expect(m.select.mock.calls).toEqual([["all"]]);
  });
  it.each([
    ["Home", "Enter", "all"],
    ["ArrowUp", " ", "alpha"],
    ["a", "Enter", "alpha"],
  ])(
    "não perde a seleção ao pressionar %s e %s no mesmo ciclo",
    async (first, second, expected) => {
      await openCompanies();
      await finishFocusLifecycle();
      await act(async () => {
        document.activeElement!.dispatchEvent(keyEvent(first));
        document.activeElement!.dispatchEvent(keyEvent(second));
      });
      await finishFocusLifecycle();
      expect(m.select.mock.calls).toEqual([[expected]]);
    }
  );
  it("não tenta focar opção desmontada após digitar e fechar no mesmo ciclo", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    const { trigger } = await openCompanies();
    await finishFocusLifecycle();
    await act(async () => {
      document.activeElement!.dispatchEvent(keyEvent("a"));
      document.activeElement!.dispatchEvent(keyEvent("Escape"));
    });
    await finishFocusLifecycle();
    expectClosedAndInteractive(trigger, initialPointerEvents);
    expect(m.select).not.toHaveBeenCalled();
  });
  it("suporta setas, End, iniciais repetidas e espaços na busca por nome", async () => {
    m.companies.push({ id: "alpha-two", name: "Alpha Dois" });
    const { first } = await openCompanies();
    await finishFocusLifecycle();
    await key("End");
    const last = document.activeElement;
    expect(last?.textContent).toContain("Alpha Dois");
    await key("a");
    expect(document.activeElement).toBe(first);
    await key("a");
    expect(document.activeElement).toBe(last);
    await key("Home");
    await key("ArrowDown");
    expect(document.activeElement).toBe(first);
    for (const letter of "alpha d") await key(letter);
    expect(document.activeElement).toBe(last);
    expect(m.select).not.toHaveBeenCalled();
    await key("Enter");
    expect(m.select.mock.calls).toEqual([["alpha-two"]]);
  });
  it("abre pelo mouse e aceita a Rede Global de imediato, inclusive com lista extensa", async () => {
    m.companies.unshift(
      ...Array.from({ length: 35 }, (_, index) => ({
        id: "unit-" + index,
        name: "Unidade " + index,
      }))
    );
    await v.render(<TopNav />);
    const trigger = v.button("Selecionar empresa");
    Object.defineProperty(trigger, "hasPointerCapture", { value: () => false });
    await pointer(trigger, "pointerdown");
    await pointer(trigger, "pointerup");
    const network = document.querySelector<HTMLElement>('[role="option"]')!;
    expect(network.textContent).toContain("Rede Global");
    await pointer(network, "pointerdown");
    await pointer(network, "pointerup");
    await finishFocusLifecycle();
    expect(m.select.mock.calls).toEqual([["all"]]);
  });
  it("encontra a Rede Global por teclado mesmo com o símbolo antes do nome", async () => {
    const { network } = await openCompanies();
    await key("r");
    await finishFocusLifecycle();
    expect(document.activeElement).toBe(network);
    await key("Enter");
    expect(m.select.mock.calls).toEqual([["all"]]);
  });

  it.each(["conta", "escopo", "ordem", "carregamento"])(
    "fecha sem selecionar se mudar %s",
    async (change) => {
      const initialPointerEvents = document.body.style.pointerEvents;
      const { first } = await openCompanies();
      await pointer(first, "pointerdown");
      if (change === "conta") m.uid = "synthetic-other";
      if (change === "escopo") m.global = false;
      if (change === "ordem") m.companies = [...m.companies].reverse();
      if (change === "carregamento") m.loading = true;
      await v.render(<TopNav />);
      await finishFocusLifecycle();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(document.body.style.pointerEvents).toBe(initialPointerEvents);
      await pointer(first, "pointerup");
      m.loading = false;
      await v.render(<TopNav />);
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(m.select).not.toHaveBeenCalled();
    }
  );

  it("aceita a opção se apenas a referência da lista mudar", async () => {
    const { first } = await openCompanies();
    await pointer(first, "pointerdown");
    m.companies = m.companies.map((company) => ({ ...company }));
    await v.render(<TopNav />);
    await pointer(first, "pointerup");
    expect(m.select.mock.calls).toEqual([["alpha"]]);
  });
});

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
