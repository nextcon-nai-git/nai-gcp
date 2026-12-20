import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import ScreenError from "./error";

let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(async () => {
  await view.cleanup();
  vi.restoreAllMocks();
});

it.each([
  Object.assign(new Error("synthetic"), { name: "ChunkLoadError" }),
  new Error("Loading chunk 1072 failed. (synthetic)"),
  new TypeError("Failed to fetch dynamically imported module: synthetic"),
  new Error("Loading CSS chunk 51 failed. (synthetic)"),
])("permite obter o módulo atual sem recarregar a aba original ao receber %s", async (error) => {
  const retry = vi.fn();
  await view.render(<ScreenError error={error} reset={retry} />);
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain("não salvas");
  expect(view.container.textContent).not.toContain("synthetic");
  expect(window.open).not.toHaveBeenCalled();
  await view.click("Abrir em nova aba");
  expect(window.open).toHaveBeenCalledOnce();
  expect(window.open).toHaveBeenCalledWith(window.location.href, "_blank", "noopener,noreferrer");
  expect(retry).not.toHaveBeenCalled();
});

it("mantém a recuperação do Next para erros regulares", async () => {
  const retry = vi.fn();
  await view.render(<ScreenError error={new Error("synthetic")} reset={retry} />);
  await view.click("Tentar Recuperação");
  expect(retry).toHaveBeenCalledOnce();
  expect(window.open).not.toHaveBeenCalled();
});

it("não confunde permissões com código ausente", async () => {
  await view.render(<ScreenError error={new Error("Permission denied")} reset={vi.fn()} />);
  expect(view.container.textContent).toContain("Bloqueio de Conformidade");
  expect(view.container.textContent).not.toContain("Abrir em nova aba");
});

it("evita recarregar automaticamente quando o reset falha", async () => {
  const reset = vi.fn(() => {
    throw new Error("synthetic failure");
  });
  await view.render(<ScreenError error={new Error("temporary")} reset={reset} />);
  await view.click("Tentar Recuperação");
  expect(view.container.textContent).toContain("Abrir em nova aba");
  expect(window.open).not.toHaveBeenCalled();
});
