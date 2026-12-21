// @vitest-environment node
import { expect, it, vi } from "vitest";
const admin = vi.hoisted(() => ({
  apps: [],
  initializeApp: vi.fn(),
  auth: vi.fn(),
  firestore: vi.fn(),
}));
vi.mock("firebase-admin", () => admin);
it("propagates an unavailable default app without obtaining a database handle", async () => {
  const failure = new Error("initialization unavailable");
  admin.initializeApp.mockImplementationOnce(() => {
    throw failure;
  });
  admin.auth.mockImplementationOnce(() => {
    throw new Error("No default app");
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(import("./firebase-admin")).rejects.toThrow("No default app");
    expect(log).toHaveBeenCalledWith("Firebase Admin initialization error", failure);
    expect(admin.firestore).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
