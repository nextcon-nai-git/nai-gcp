import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  user: { uid: "a", email: "a@example.test", displayName: "Conta A", providerData: [] },
  reset: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: m.user, role: "USER", companyId: "a" }),
  useAuth: () => ({}),
}));
vi.mock("firebase/auth", () => ({ sendPasswordResetEmail: m.reset }));
import Page from "./page";
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  m.user = { uid: "a", email: "a@example.test", displayName: "Conta A", providerData: [] };
  m.reset.mockReset().mockResolvedValue(undefined);
});
afterEach(() => view.cleanup());

it("starts only one password reset for repeated clicks in the same frame", async () => {
  const pending = deferred<void>();
  m.reset.mockReturnValue(pending.promise);
  await view.render(<Page />);
  const button = view.button("Redefinir senha por e-mail");
  await act(async () => {
    button.click();
    button.click();
  });
  expect(m.reset).toHaveBeenCalledOnce();
  await act(async () => pending.resolve());
  expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
    "Solicitação encaminhada"
  );
});

it.each(["success", "failure"])(
  "discards a password reset %s from the previous account",
  async (outcome) => {
    const pending = deferred<void>();
    m.reset.mockReturnValueOnce(pending.promise);
    await view.render(<Page />);
    await view.click("Redefinir senha por e-mail");
    m.user = { uid: "b", email: "b@example.test", displayName: "Conta B", providerData: [] };
    await view.render(<Page />);
    await act(async () =>
      outcome === "success" ? pending.resolve() : pending.reject(Error("old failure"))
    );
    expect(view.container.querySelector('[role="status"]')?.textContent).toBe("");
    expect(view.button("Redefinir senha por e-mail").disabled).toBe(false);
    await view.click("Redefinir senha por e-mail");
    expect(m.reset).toHaveBeenLastCalledWith(expect.anything(), "b@example.test");
  }
);
