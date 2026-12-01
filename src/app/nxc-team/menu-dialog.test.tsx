import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  user: { uid: "synthetic-admin" } as { uid: string } | null,
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  toast: vi.fn(),
}));
const rows = [
  {
    id: "one",
    name: "Pessoa sintética",
    role: "Administrativo",
    contractType: "CLT",
    unit: "Matriz sintética",
    status: "ATIVO",
  },
  {
    id: "two",
    name: "Prestador sintético",
    role: "Consultor",
    contractType: "PJ / PRESTADOR",
    status: "ATIVO",
    employer: { companyName: "Empregador sintético", cnpj: "00000000000000" },
  },
];
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: m.user }),
  useFirestore: () => db,
  useCollection: () => ({ data: rows, isLoading: false, error: null }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/components/access/user-access-settings", () => ({ UserAccessSettings: () => null }));
vi.mock("@/components/documents/document-upload-field", () => ({
  DocumentUploadField: () => null,
}));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...path: string[]) => path.join("/"),
  doc: (_db: unknown, ...path: string[]) => path.join("/"),
  query: (base: unknown) => base,
  orderBy: vi.fn(),
  serverTimestamp: () => "synthetic-timestamp",
  addDoc: m.add,
  updateDoc: m.update,
  deleteDoc: m.remove,
  arrayUnion: vi.fn(),
  arrayRemove: vi.fn(),
}));

// Exercise real Radix menus, dialogs, focus scopes and portal teardown.
import Page from "./page";

let v: ReturnType<typeof ui>;
let interceptedFocusLoops: number;
beforeEach(() => {
  expect(document.body.style.pointerEvents, "the previous dialog must release its lock").not.toBe(
    "none"
  );
  let focusDepth = 0;
  interceptedFocusLoops = 0;
  const nativeFocus = HTMLElement.prototype.focus;
  // Bound the old two-trap recursion so a regression reports an assertion rather
  // than crashing JSDOM. Successful transitions must never reach this guard.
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  v = ui();
  m.user = { uid: "synthetic-admin" };
  m.add.mockReset().mockResolvedValue({ id: "new" });
  m.update.mockReset().mockResolvedValue(undefined);
  m.remove.mockReset().mockResolvedValue(undefined);
  m.toast.mockReset();
});
afterEach(async () => {
  await v.cleanup();
  await finishFocusLifecycle();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Radix schedules its FocusScope unmount callback as a zero-delay task.
const finishFocusLifecycle = () =>
  act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
async function key(value: string) {
  await act(async () =>
    (document.activeElement || document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })
    )
  );
}
async function openMenu(index = 0, keyboard = false) {
  const trigger = v.container.querySelectorAll<HTMLButtonElement>(
    'tbody tr button[aria-haspopup="menu"]'
  )[index];
  expect(trigger).toBeDefined();
  await act(async () => trigger.focus());
  if (keyboard) await key("Enter");
  else
    await act(async () =>
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }))
    );
  await finishFocusLifecycle();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  return trigger;
}
function item(text: string) {
  const result = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((entry) =>
    entry.textContent?.includes(text)
  );
  expect(result).toBeDefined();
  return result!;
}
async function select(text: string) {
  await act(async () => item(text).click());
  await finishFocusLifecycle();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
}
function expectInteractive(trigger: HTMLElement, originalPointerEvents: string) {
  expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
  expect(document.body.style.pointerEvents).toBe(originalPointerEvents);
  expect(document.activeElement).toBe(trigger);
  expect(interceptedFocusLoops).toBe(0);
}

describe("NXC team menu-to-dialog transitions", () => {
  it("releases page clicks after Editar and Cancelar, then supports direct creation", async () => {
    const original = document.body.style.pointerEvents;
    await v.render(<Page />);
    const trigger = await openMenu();
    await select("Editar");
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
      "Pessoa sintética"
    );
    await v.click("Cancelar");
    await finishFocusLifecycle();
    expectInteractive(trigger, original);
    const create = v.button("Cadastrar Colaborador");
    await act(async () => create.focus());
    await v.click("Cadastrar Colaborador");
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe("");
    await v.click("Close");
    await finishFocusLifecycle();
    expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
    expect(document.body.style.pointerEvents).toBe(original);
    expect(interceptedFocusLoops).toBe(0);
    expect(m.add).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });

  it("opens the selected Ficha by keyboard, prints and restores focus on Escape", async () => {
    const original = document.body.style.pointerEvents;
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await v.render(<Page />);
    const trigger = await openMenu(1, true);
    await act(async () => item("Ficha de Registro Oficial").focus());
    await key("Enter");
    await finishFocusLifecycle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Prestador sintético");
    await v.click("Imprimir / Exportar PDF");
    expect(print).toHaveBeenCalledOnce();
    await key("Escape");
    await finishFocusLifecycle();
    expectInteractive(trigger, original);
    expect(m.add).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("keeps editing the selected record and releases the page after confirmed save", async () => {
    const original = document.body.style.pointerEvents;
    await v.render(<Page />);
    const trigger = await openMenu(1);
    await select("Editar");
    await v.input('input[name="role"]', "Analista sintético");
    await v.submit();
    await finishFocusLifecycle();
    expect(m.update).toHaveBeenCalledWith(
      "nxc_employees/two",
      expect.objectContaining({ name: "Prestador sintético", role: "Analista sintético" })
    );
    expect(m.add).not.toHaveBeenCalled();
    expectInteractive(trigger, original);
  });

  it("supports repeated edit and dossier transitions for different employees", async () => {
    const original = document.body.style.pointerEvents;
    await v.render(<Page />);
    for (const [index, label] of [
      [0, "Editar"],
      [1, "Ficha de Registro Oficial"],
      [1, "Editar"],
      [0, "Ficha de Registro Oficial"],
    ] as const) {
      const trigger = await openMenu(index);
      await select(label);
      await v.click("Close");
      await finishFocusLifecycle();
      expectInteractive(trigger, original);
    }
  });

  it("dismisses a menu without opening a dialog when Escape is pressed", async () => {
    const original = document.body.style.pointerEvents;
    await v.render(<Page />);
    const trigger = await openMenu();
    await key("Escape");
    await finishFocusLifecycle();
    expectInteractive(trigger, original);
  });

  it("does not open a deferred dialog after logout", async () => {
    const original = document.body.style.pointerEvents;
    await v.render(<Page />);
    await openMenu();
    await act(async () => {
      item("Editar").click();
      m.user = null;
      await v.render(<Page />);
    });
    await finishFocusLifecycle();
    expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
    expect(document.body.style.pointerEvents).toBe(original);
    expect(interceptedFocusLoops).toBe(0);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("waits for the menu exit animation before mounting the dialog", async () => {
    const original = document.body.style.pointerEvents;
    const nativeStyle = getComputedStyle;
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = nativeStyle(element, pseudo);
      if (element.getAttribute("role") === "menu")
        Object.defineProperty(style, "animationName", {
          get: () =>
            element.getAttribute("data-state") === "closed"
              ? "synthetic-menu-exit"
              : "synthetic-menu-enter",
        });
      return style;
    });
    await v.render(<Page />);
    const trigger = await openMenu();
    await act(async () => item("Editar").click());
    const exiting = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(exiting?.getAttribute("data-state")).toBe("closed");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () =>
      exiting.dispatchEvent(
        Object.assign(new Event("animationend", { bubbles: true }), {
          animationName: "synthetic-menu-exit",
        })
      )
    );
    await finishFocusLifecycle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await v.click("Close");
    await finishFocusLifecycle();
    expectInteractive(trigger, original);
  });
});
