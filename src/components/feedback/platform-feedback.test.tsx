import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  user: { uid: "feedback-user-a", email: "feedback-a@example.test" } as {
    uid: string;
    email: string;
  } | null,
  role: "ADMIN",
  companyId: "nextcon",
  tenantId: "",
  servedCompanies: [] as string[],
  userLoading: false,
  userError: null as Error | null,
  profile: {
    id: "feedback-user-a",
    name: "Pessoa sintética A",
    companyId: "nextcon",
  } as Record<string, unknown> | null,
  profileLoading: false,
  profileError: null as Error | null,
  db: {},
  write: vi.fn(),
  profileReads: vi.fn(),
  toast: vi.fn(),
  emit: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: m.user,
    role: m.role,
    companyId: m.companyId,
    tenantId: m.tenantId,
    servedCompanies: m.servedCompanies,
    isUserLoading: m.userLoading,
    userError: m.userError,
  }),
  useFirestore: () => m.db,
  useMemoFirebase: (factory: () => unknown, deps: React.DependencyList) =>
    React.useMemo(factory, deps),
  useDoc: (target: unknown) => {
    m.profileReads(target);
    return { data: m.profile, isLoading: m.profileLoading, error: m.profileError };
  },
}));
vi.mock("firebase/firestore", () => ({
  doc: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }),
  collection: (_db: unknown, path: string) => ({ path }),
  addDoc: m.write,
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  writeBatch: vi.fn(),
}));
vi.mock("@/firebase/error-emitter", () => ({ errorEmitter: { emit: m.emit } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));

// Keep the real Dialog and rating controls: keyboard/focus semantics and modal
// dismissal must be exercised instead of replacing them with plain containers.
import { PlatformFeedback } from "./platform-feedback";

let v: ReturnType<typeof ui>;
const finishFocusLifecycle = () =>
  act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const stars = () => [
  ...document.querySelectorAll<HTMLButtonElement>("button:has(svg.lucide-star)"),
];
const send = () => v.button("Enviar Feedback");
async function selectRating(value = 4) {
  await act(async () => stars()[value - 1].click());
}
async function open() {
  await v.render(<PlatformFeedback />);
  await v.click("Enviar feedback");
  await finishFocusLifecycle();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
}
async function fill() {
  await open();
  await selectRating();
  await v.input("textarea", "Sugestão sintética para melhorar o uso da plataforma.");
}
async function key(value: string) {
  await act(async () =>
    (document.activeElement || document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })
    )
  );
  await finishFocusLifecycle();
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true }))
  );
}

beforeEach(() => {
  v = ui();
  m.user = { uid: "feedback-user-a", email: "feedback-a@example.test" };
  m.role = "ADMIN";
  m.companyId = "nextcon";
  m.tenantId = "";
  m.servedCompanies = [];
  m.userLoading = false;
  m.userError = null;
  m.profile = { id: "feedback-user-a", name: "Pessoa sintética A", companyId: "nextcon" };
  m.profileLoading = false;
  m.profileError = null;
  m.write.mockReset().mockResolvedValue({ id: "synthetic-feedback" });
  m.profileReads.mockReset();
  m.toast.mockReset();
  m.emit.mockReset();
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
  vi.unstubAllGlobals();
});

describe("platform feedback rating and submission", () => {
  it("moves the selected rating with arrow keys and submits that keyboard choice", async () => {
    await open();
    await selectRating(2);
    await act(async () => stars()[1].focus());
    await key("ArrowRight");
    expect(document.activeElement).toBe(stars()[2]);
    expect(stars()[2].getAttribute("aria-checked")).toBe("true");
    expect(stars().filter((button) => button.getAttribute("aria-checked") === "true")).toHaveLength(
      1
    );
    expect(stars().filter((button) => button.tabIndex === 0)).toHaveLength(1);
    await act(async () => send().click());
    expect(m.write).toHaveBeenCalledWith(
      { path: "feedback" },
      expect.objectContaining({ rating: 3, userId: "feedback-user-a", companyId: "nextcon" })
    );
  });

  it("wraps the radio selection in both directions", async () => {
    await open();
    await selectRating(5);
    await act(async () => stars()[4].focus());
    await key("ArrowRight");
    expect(document.activeElement).toBe(stars()[0]);
    expect(stars()[0].getAttribute("aria-checked")).toBe("true");
    await key("ArrowLeft");
    expect(document.activeElement).toBe(stars()[4]);
    expect(stars()[4].getAttribute("aria-checked")).toBe("true");
  });

  it("exposes the selection, rating meaning and comment through associated controls", async () => {
    await open();
    const group = document.querySelector('[role="radiogroup"]');
    expect(group).not.toBeNull();
    expect(document.getElementById(group!.getAttribute("aria-labelledby")!)?.textContent).toContain(
      "Sua nota"
    );
    for (const [index, button] of stars().entries()) {
      expect(button.getAttribute("role")).toBe("radio");
      expect(button.getAttribute("aria-label")).toContain(String(index + 1));
    }
    await selectRating(4);
    const textarea = document.querySelector("textarea")!;
    expect(textarea.labels?.length).toBe(1);
    expect(textarea.labels![0].textContent).toContain("Sugestões");
    expect(document.getElementById(textarea.getAttribute("aria-describedby")!)).not.toBeNull();
    await act(async () => send().click());
    expect(m.write).toHaveBeenCalledWith(
      { path: "feedback" },
      expect.objectContaining({ rating: 4, suggestion: "" })
    );
  });

  it("sends only once for repeated clicks in the same frame and awaits persistence", async () => {
    const pending = deferred<{ id: string }>();
    m.write.mockReturnValue(pending.promise);
    await fill();
    const button = send();
    await act(async () => {
      button.click();
      button.click();
    });
    expect(m.write).toHaveBeenCalledOnce();
    expect(m.toast).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => pending.resolve({ id: "synthetic-feedback" }));
    expect(m.toast).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps an actual write open and prevents changing or cancelling its payload", async () => {
    const pending = deferred<{ id: string }>();
    m.write.mockReturnValue(pending.promise);
    await fill();
    await act(async () => send().click());
    expect(v.button("Cancelar").disabled).toBe(true);
    expect(document.querySelector("textarea")!.disabled).toBe(true);
    expect(stars().every((button) => button.disabled)).toBe(true);
    await v.click("Close");
    await key("Escape");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => pending.resolve({ id: "synthetic-feedback" }));
  });

  it("keeps an account-profile read cancellable and does not submit incomplete attribution", async () => {
    m.profile = null;
    m.profileLoading = true;
    await fill();
    expect(send().disabled).toBe(true);
    expect(v.button("Cancelar").disabled).toBe(false);
    await act(async () => send().click());
    expect(m.write).not.toHaveBeenCalled();
    await v.click("Cancelar");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("ends the profile subscription on close and starts a new one when reopened", async () => {
    await v.render(<PlatformFeedback />);
    expect(m.profileReads.mock.lastCall?.[0]).toBeNull();
    await v.click("Enviar feedback");
    const firstTarget = m.profileReads.mock.lastCall?.[0];
    expect(firstTarget).toEqual({ path: "users/feedback-user-a" });
    await v.click("Cancelar");
    expect(m.profileReads.mock.lastCall?.[0]).toBeNull();
    await v.click("Enviar feedback");
    expect(m.profileReads.mock.lastCall?.[0]).toEqual(firstTarget);
    expect(m.profileReads.mock.lastCall?.[0]).not.toBe(firstTarget);
  });

  it.each(["permission-denied", "unavailable"])(
    "keeps the draft recoverable after %s without escalating a handled failure globally",
    async (code) => {
      await fill();
      m.write.mockRejectedValueOnce(Object.assign(Error("synthetic failure"), { code }));
      await act(async () => send().click());
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      expect(document.querySelector("textarea")!.value).toContain("Sugestão sintética");
      expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
      expect(m.emit).not.toHaveBeenCalled();
      expect(send().disabled).toBe(false);
      await act(async () => send().click());
      expect(m.write).toHaveBeenCalledTimes(2);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
  );

  it.each(["success", "failure"])(
    "does not apply an old account's %s to the new account's draft",
    async (outcome) => {
      const pending = deferred<{ id: string }>();
      m.write.mockReturnValueOnce(pending.promise);
      await fill();
      await act(async () => send().click());
      m.user = { uid: "feedback-user-b", email: "feedback-b@example.test" };
      m.profile = { id: "feedback-user-b", name: "Pessoa sintética B", companyId: "nextcon" };
      await v.render(<PlatformFeedback />);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await v.click("Enviar feedback");
      await selectRating(2);
      await v.input("textarea", "Novo rascunho sintético da conta B.");
      await act(async () =>
        outcome === "success"
          ? pending.resolve({ id: "synthetic-feedback" })
          : pending.reject(Error("old account failure"))
      );
      expect(m.toast).not.toHaveBeenCalled();
      expect(document.querySelector("textarea")!.value).toBe("Novo rascunho sintético da conta B.");
      expect(send().disabled).toBe(false);
      await act(async () => send().click());
      expect(m.write).toHaveBeenLastCalledWith(
        { path: "feedback" },
        expect.objectContaining({ userId: "feedback-user-b", rating: 2 })
      );
    }
  );

  it.each(["role", "company", "tenant", "served", "loading", "error"])(
    "invalidates an old response when the same account changes %s context",
    async (context) => {
      const pending = deferred<{ id: string }>();
      m.write.mockReturnValueOnce(pending.promise);
      await fill();
      await act(async () => send().click());
      if (context === "role") m.role = "OPERATIONS";
      if (context === "company") m.companyId = "synthetic-company";
      if (context === "tenant") m.tenantId = "synthetic-tenant";
      if (context === "served") m.servedCompanies = ["synthetic-client"];
      if (context === "loading") m.userLoading = true;
      if (context === "error") m.userError = Error("synthetic account error");
      await v.render(<PlatformFeedback />);
      await act(async () => pending.resolve({ id: "synthetic-feedback" }));
      expect(m.toast).not.toHaveBeenCalled();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
  );

  it("ignores a completed write after the feedback control unmounts", async () => {
    const pending = deferred<{ id: string }>();
    m.write.mockReturnValueOnce(pending.promise);
    await fill();
    await act(async () => send().click());
    await v.cleanup();
    await act(async () => pending.resolve({ id: "synthetic-feedback" }));
    expect(m.toast).not.toHaveBeenCalled();
  });
});
