import { expect, it, vi } from "vitest";
import { FirestorePermissionError } from "./errors";
import { errorEmitter } from "./error-emitter";

it("ignores early permission events and detaches listeners independently", () => {
  const first = vi.fn(),
    second = vi.fn();
  const failure = new FirestorePermissionError({ path: "test", operation: "list" });
  errorEmitter.off("permission-error", first);
  errorEmitter.emit("permission-error", failure);
  errorEmitter.on("permission-error", first);
  errorEmitter.on("permission-error", second);
  expect(first).not.toHaveBeenCalled();
  errorEmitter.off("permission-error", first);
  errorEmitter.emit("permission-error", failure);
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledExactlyOnceWith(failure);
  errorEmitter.off("permission-error", second);
});
