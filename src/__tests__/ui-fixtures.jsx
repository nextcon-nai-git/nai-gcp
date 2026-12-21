import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { vi, afterEach, beforeEach } from "vitest";

let root, host;
export function setupTestDom() {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("Network unavailable in UI tests");
      })
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}
export const draw = (ui) => act(async () => root.render(ui));
export const all = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
export function find(selector, text, scope) {
  const options = all(selector, scope);
  const match =
    options.find(
      (e) =>
        e.textContent.trim() === text || e.title === text || e.getAttribute("aria-label") === text
    ) || options.find((e) => e.textContent.includes(text));
  if (!match)
    throw Error(
      "Missing " +
        selector +
        " " +
        text +
        " in " +
        options.map((e) => e.textContent.slice(0, 80)).join(" | ")
    );
  return match;
}
export const click = (target, scope) =>
  act(async () => {
    (typeof target === "string" ? find("button", target, scope) : target).click();
  });
export const input = (target, value) =>
  act(async () => {
    const e = typeof target === "string" ? document.querySelector(target) : target;
    if (!e) throw Error("Missing " + target);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, value);
    e.dispatchEvent(new Event(e.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
export const upload = (target, ...files) =>
  act(async () => {
    const e = typeof target === "string" ? document.querySelector(target) : target;
    Object.defineProperty(e, "files", { value: files, configurable: true });
    e.dispatchEvent(new Event("change", { bubbles: true }));
  });
export const text = () => document.body.textContent;
export const wrapper = ({ children }) => <>{children}</>;
export function selectControls() {
  return {
    Select: ({ children, value, defaultValue, onValueChange, disabled }) => (
      <select
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        <option value="" />
        {children}
      </select>
    ),
    SelectItem: ({ children, value }) => <option value={value}>{children}</option>,
    SelectContent: wrapper,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectGroup: wrapper,
    SelectLabel: () => null,
    SelectSeparator: () => null,
  };
}
export function interceptDownloads() {
  const fakeURL = class extends URL {
    static createObjectURL = vi.fn(() => "blob:mock");
    static revokeObjectURL = vi.fn();
  };
  vi.stubGlobal("URL", fakeURL);
  const files = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
    files.push(this.download);
  });
  return files;
}
export const reply = (data, ok = true) => ({
  ok,
  status: ok ? 200 : 403,
  json: async () => data,
  blob: async () => new Blob(["PDF"]),
});
export const tab = (label) =>
  act(async () => {
    find("[role=tab]", label).dispatchEvent(
      new MouseEvent("mousedown", { button: 0, bubbles: true })
    );
  });
export const submit = (selector = "form") =>
  act(async () => {
    const form = typeof selector === "string" ? document.querySelector(selector) : selector;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
