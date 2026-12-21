import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, vi } from "vitest";

export const all = (selector) => [...document.querySelectorAll(selector)];
export const text = () => document.body.textContent;
export function find(label, selector = "button", index = 0) {
  const match = all(selector).filter((node) =>
    typeof label === "string"
      ? node.textContent.trim() === label
      : label.test(node.textContent.trim())
  )[index];
  if (!match)
    throw Error(
      `Missing ${selector} ${label} #${index}. Available: ${all(selector)
        .map((b) => b.textContent.trim().slice(0, 60))
        .slice(0, 25)
        .join(" | ")}`
    );
  return match;
}
export const click = (label, selector, index) =>
  act(async () => {
    (label instanceof Element ? label : find(label, selector, index)).click();
  });
export const change = (field, value) =>
  act(async () => {
    const input = typeof field === "string" ? document.querySelector(field) : field;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set;
    setter.call(input, value);
    input.dispatchEvent(
      new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true })
    );
  });
export const response = (data, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => data,
});
export function setupPages() {
  let root, host;
  const api = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", api.mockReset());
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });
  return {
    api,
    render: (content) =>
      act(async () => {
        root.render(content);
      }),
    body: () => JSON.parse(api.mock.calls.filter(([, opts]) => opts?.body).at(-1)[1].body),
  };
}
export const upload = (selector, file) =>
  act(async () => {
    const input = typeof selector === "string" ? document.querySelector(selector) : selector;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

// A localização do jsdom é somente leitura. Preservamos o restante da janela durante o clique.
export function stubReload() {
  const reload = vi.fn();
  vi.stubGlobal("window", Object.create(window, { location: { value: { reload } } }));
  return reload;
}
export const clickTwice = (label) =>
  act(async () => {
    const button = find(label);
    button.click();
    button.click();
  });
