import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, vi } from "vitest";
let host, root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw Error("Unexpected request");
    })
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
export const render = async (node) => {
  await act(async () => root.render(node));
};
export const find = (selector, scope = document) => scope.querySelector(selector);
export const all = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
export const text = (scope = document.body) => scope.textContent.replace(/\s+/g, " ").trim();
export function by(pattern, selector = "button", scope = document) {
  const nodes = all(selector, scope);
  const match = nodes.find((n) =>
    typeof pattern === "string" ? text(n) === pattern : pattern.test(text(n))
  );
  if (!match)
    throw Error(`Missing ${pattern} in ${nodes.map((n) => text(n).slice(0, 65)).join(" | ")}`);
  return match;
}
export const click = async (target) => {
  await act(async () => (target instanceof Element ? target : by(target)).click());
};
export const submit = async (form = find("form")) => {
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
};
export async function change(input, value) {
  const el = typeof input === "string" ? find(input) : input;
  await act(async () => {
    if (el.type === "file")
      Object.defineProperty(el, "files", { configurable: true, value: value ? [value] : [] });
    else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
    el.dispatchEvent(
      new Event(el.tagName === "SELECT" || el.type === "file" ? "change" : "input", {
        bubbles: true,
      })
    );
  });
}
export const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
export function downloads() {
  const names = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
    names.push(this.download);
  });
  class ObjectURL extends URL {
    static createObjectURL = vi.fn(() => "blob:document");
    static revokeObjectURL = vi.fn();
  }
  vi.stubGlobal("URL", ObjectURL);
  return names;
}
