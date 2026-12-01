import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  companies: [] as Record<string, unknown>[],
  role: "ADMIN",
  push: vi.fn(),
  write: vi.fn(),
}));
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: "synthetic" }, role: m.role, companyId: null, tenantId: null }),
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
  m.role = "ADMIN";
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

function pointerEvent(
  type: string,
  clientX: number,
  { buttons = 0, pointerId = 1, pointerType = "mouse", isPrimary = true } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons,
    clientX,
  });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    pointerType: { value: pointerType },
    isPrimary: { value: isPrimary },
  });
  return event;
}
async function pointer(
  target: HTMLElement,
  type: string,
  clientX: number,
  options?: Parameters<typeof pointerEvent>[2]
) {
  const event = pointerEvent(type, clientX, options);
  await act(async () => target.dispatchEvent(event));
}

function cardWithPointerCapture() {
  const card = v
    .button("Ações de Cliente sintético A")
    .closest<HTMLElement>('[style*="translateX"]')!;
  const captured = new Set<number>();
  const capture = vi.fn((id: number) => captured.add(id));
  const release = vi.fn((id: number) => {
    captured.delete(id);
    card.dispatchEvent(pointerEvent("lostpointercapture", 0, { pointerId: id }));
  });
  // JSDOM has no pointer-capture implementation. Preserve the browser's release event.
  Object.defineProperties(card, {
    setPointerCapture: { value: capture, configurable: true },
    hasPointerCapture: { value: (id: number) => captured.has(id), configurable: true },
    releasePointerCapture: { value: release, configurable: true },
  });
  return { card, capture, release };
}

describe("client menu to master data dialog", () => {
  it("reopens the actions menu after pointer selection and Close without swiping the card", async () => {
    await v.render(<Page />);
    const trigger = v.button("Ações de Cliente sintético A");
    const card = trigger.closest<HTMLElement>('[style*="translateX"]')!;
    await pointer(trigger, "pointerdown", 900, { buttons: 1 });
    await finishFocusLifecycle();
    // Opening the modal menu can send the release to its overlay rather than the card.
    await pointer(document.body, "pointerup", 900);
    const item = editItem();
    await pointer(item, "pointermove", 760);
    await pointer(item, "pointerdown", 760, { buttons: 1 });
    await pointer(item, "pointerup", 760);
    await act(async () => item.click());
    await finishFocusLifecycle();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await v.click("Close");
    await finishFocusLifecycle();
    expect(card.style.transform).toBe("translateX(0px)");
    await pointer(trigger, "pointermove", 900);
    await pointer(trigger, "pointerdown", 900, { buttons: 1 });
    await finishFocusLifecycle();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(card.style.transform).toBe("translateX(0px)");
    expect(interceptedFocusLoops).toBe(0);
    expect(m.push).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });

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

describe("client card swipe pointer ownership", () => {
  it("preserves both swipe actions and releases capture without undoing the selected action", async () => {
    await v.render(<Page />);
    const { card, capture, release } = cardWithPointerCapture();
    await pointer(card, "pointerdown", 400, { buttons: 1 });
    expect(capture).toHaveBeenCalledWith(1);
    await pointer(card, "pointermove", 280, { buttons: 1 });
    await pointer(card, "pointerup", 280);
    expect(release).toHaveBeenCalledWith(1);
    expect(card.style.transform).toBe("translateX(-220px)");
    await act(async () => card.click());
    expect(m.push).not.toHaveBeenCalled();
    await v.click("FECHAR");
    expect(card.style.transform).toBe("translateX(0px)");
    await pointer(card, "pointerdown", 400, { buttons: 1 });
    await pointer(card, "pointermove", 530, { buttons: 1 });
    await pointer(card, "pointerup", 530);
    expect(card.style.transform).toBe("translateX(260px)");
    await v.click("NÃO");
    expect(card.style.transform).toBe("translateX(0px)");
    expect(m.write).not.toHaveBeenCalled();
  });

  it("suppresses navigation after a short drag and preserves a subsequent ordinary card click", async () => {
    await v.render(<Page />);
    const { card } = cardWithPointerCapture();
    await pointer(card, "pointerdown", 400, { buttons: 1 });
    await pointer(card, "pointermove", 420, { buttons: 1 });
    await pointer(card, "pointerup", 420);
    await act(async () => card.click());
    expect(card.style.transform).toBe("translateX(0px)");
    expect(m.push).not.toHaveBeenCalled();
    await pointer(card, "pointerdown", 400, { buttons: 1 });
    await pointer(card, "pointerup", 400);
    await act(async () => card.click());
    expect(m.push).toHaveBeenCalledExactlyOnceWith("/clients/a");
  });

  it.each(["pointercancel", "lostpointercapture"])(
    "cancels %s without keeping a gesture for later hover or release",
    async (event) => {
      await v.render(<Page />);
      const { card } = cardWithPointerCapture();
      await pointer(card, "pointerdown", 400, { buttons: 1 });
      await pointer(card, "pointermove", 300, { buttons: 1 });
      await pointer(card, event, 300);
      expect(card.style.transform).toBe("translateX(0px)");
      await pointer(card, "pointermove", 220);
      await pointer(card, "pointerup", 220);
      expect(card.style.transform).toBe("translateX(0px)");
      expect(m.push).not.toHaveBeenCalled();
      expect(m.write).not.toHaveBeenCalled();
    }
  );

  it("cancels a missing release when the pointer returns without a pressed button", async () => {
    await v.render(<Page />);
    const { card, release } = cardWithPointerCapture();
    await pointer(card, "pointerdown", 400, { buttons: 1 });
    await pointer(card, "pointermove", 360, { buttons: 1 });
    await pointer(card, "pointermove", 200);
    expect(card.style.transform).toBe("translateX(0px)");
    expect(release).toHaveBeenCalledOnce();
    await pointer(card, "pointerup", 200);
    expect(card.style.transform).toBe("translateX(0px)");
  });

  it("ignores another touch pointer without releasing the pointer that owns the swipe", async () => {
    await v.render(<Page />);
    const { card, capture, release } = cardWithPointerCapture();
    await pointer(card, "pointerdown", 400, { buttons: 1, pointerType: "touch" });
    await pointer(card, "pointermove", 300, { buttons: 1, pointerType: "touch" });
    await pointer(card, "pointerdown", 700, {
      buttons: 1,
      pointerId: 2,
      pointerType: "touch",
      isPrimary: false,
    });
    await pointer(card, "pointermove", 800, { buttons: 1, pointerId: 2, pointerType: "touch" });
    await pointer(card, "pointerup", 800, { pointerId: 2, pointerType: "touch" });
    expect(card.style.transform).toBe("translateX(-100px)");
    expect(capture).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    await pointer(card, "pointerup", 300, { pointerType: "touch" });
    expect(card.style.transform).toBe("translateX(-220px)");
    expect(release).toHaveBeenCalledWith(1);
  });

  it("does not start a swipe from a direct edit button or from a read-only card", async () => {
    await v.render(<Page />);
    const { card, capture } = cardWithPointerCapture();
    const edit = v.button("Editar Cliente sintético A");
    await pointer(edit, "pointerdown", 900, { buttons: 1 });
    await pointer(document.body, "pointerup", 900);
    await act(async () => edit.click());
    await v.click("Close");
    await finishFocusLifecycle();
    await pointer(card, "pointermove", 700);
    expect(card.style.transform).toBe("translateX(0px)");
    expect(capture).not.toHaveBeenCalled();

    m.role = "DOCTOR";
    await v.render(<Page />);
    const readonly = cardWithPointerCapture();
    await pointer(readonly.card, "pointerdown", 400, { buttons: 1 });
    await pointer(readonly.card, "pointermove", 250, { buttons: 1 });
    await pointer(readonly.card, "pointerup", 250);
    expect(readonly.card.style.transform).toBe("translateX(0px)");
    expect(readonly.capture).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });
});
