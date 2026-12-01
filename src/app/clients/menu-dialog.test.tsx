import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  companies: [] as Record<string, unknown>[],
  push: vi.fn(),
  write: vi.fn(),
}));
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: "synthetic" }, role: "ADMIN", companyId: null, tenantId: null }),
  useFirestore: () => db,
  useMemoFirebase: (factory: () => unknown) => factory(),
  useCollection: () => ({ data: m.companies, isLoading: false, error: null }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: "a", isGlobalStaff: true, setActiveClientId: vi.fn() }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock("@/actions/company-enrichment", () => ({ enriquecerDadosEmpresa: vi.fn() }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...path: string[]) => path.join("/"),
  doc: (_db: unknown, ...path: string[]) => path.join("/"),
  query: (base: unknown) => base,
  orderBy: vi.fn(),
  where: vi.fn(),
  serverTimestamp: vi.fn(),
  deleteDoc: m.write,
  updateDoc: m.write,
  runTransaction: m.write,
  setDoc: m.write,
}));

// The actual Radix menu, dialog, portals and client form must remain in this test.
import Page from "./page";

let v: ReturnType<typeof ui>;
let interceptedFocusLoops: number;
const finishFocusLifecycle = () =>
  act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
beforeEach(() => {
  expect(document.body.style.pointerEvents, "a previous modal must release its lock").not.toBe(
    "none"
  );
  v = ui();
  m.companies = [
    {
      id: "a",
      name: "Cliente sintético A",
      cnpj: "11222333000181",
      active: true,
      segment: "Serviços",
      risk_degree: 2,
      city: "Curitiba",
      state: "PR",
    },
  ];
  m.push.mockReset();
  m.write.mockReset();
  // Bound only pre-fix recursive focus traps so the test reaches the lock assertion.
  // Fixed behavior must never need this guard.
  const nativeFocus = HTMLElement.prototype.focus;
  let depth = 0;
  interceptedFocusLoops = 0;
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
    this: HTMLElement,
    options
  ) {
    if (depth >= 10) {
      interceptedFocusLoops++;
      return;
    }
    depth++;
    try {
      nativeFocus.call(this, options);
    } finally {
      depth--;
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
});
afterEach(async () => {
  await v.cleanup();
  await finishFocusLifecycle();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openMenu() {
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  expect(trigger).not.toBeNull();
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  await finishFocusLifecycle();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  return trigger;
}
const editItem = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
    item.textContent?.includes("Editar Dados Mestre")
  )!;

describe("client menu to master data dialog", () => {
  it("releases pointer events and restores the trigger after editing from the menu and closing", async () => {
    const initialPointerEvents = document.body.style.pointerEvents;
    await v.render(<Page />);
    const trigger = await openMenu();
    await act(async () => editItem().click());
    await finishFocusLifecycle();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Editar Master Data do Cliente"
    );
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
      "Cliente sintético A"
    );
    await v.click("Close");
    await finishFocusLifecycle();
    expect(document.querySelector('[role="dialog"], [role="menu"]')).toBeNull();
    expect(document.body.style.pointerEvents).toBe(initialPointerEvents);
    expect(document.activeElement).toBe(trigger);
    expect(interceptedFocusLoops).toBe(0);
    expect(m.push).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });

  it("supports menu keyboard selection and Escape without navigating the card", async () => {
    await v.render(<Page />);
    const trigger = await openMenu();
    await act(async () => {
      editItem().focus();
      editItem().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await finishFocusLifecycle();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    );
    await finishFocusLifecycle();
    expect(document.querySelector('[role="dialog"], [role="menu"]')).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(document.activeElement).toBe(trigger);
    expect(interceptedFocusLoops).toBe(0);
    expect(m.push).not.toHaveBeenCalled();
  });

  it("cancels pending editing if a filter removes the card before the menu finishes closing", async () => {
    await v.render(<Page />);
    const trigger = await openMenu();
    await act(async () => {
      editItem().click();
      const search = document.querySelector<HTMLInputElement>('input[placeholder^="Pesquisar"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        "Nenhum resultado sintético"
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await finishFocusLifecycle();
    expect(trigger.isConnected).toBe(false);
    expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(v.container.textContent).toContain("Nenhum cliente cadastrado");
    expect(interceptedFocusLoops).toBe(0);
    expect(m.push).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });
});
