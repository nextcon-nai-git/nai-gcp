import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";
import LegalFinancial from "./page";

vi.mock("@/firebase", () => ({
  useFirestore: () => null,
  useMemoFirebase: (factory: () => unknown) => factory(),
  useCollection: () => ({ data: null, isLoading: false, error: null }),
}));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: "all" }) }));

let view: ReturnType<typeof ui>;
beforeEach(async () => {
  view = ui();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  await view.render(<LegalFinancial />);
});
afterEach(async () => {
  await view.cleanup();
  vi.unstubAllGlobals();
});

function result() {
  return view.container.querySelector('[aria-live="polite"]')?.textContent?.replace(/\s+/g, " ");
}
async function changeFap(key: string) {
  const slider = view.container.querySelector('[role="slider"]')!;
  expect(slider.getAttribute("aria-labelledby")).toBe("roi-target");
  await act(async () => {
    slider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

describe("Calculadora de ROI jurídico", () => {
  it("não apresenta risco zero quando a empresa não está selecionada", () => {
    expect(view.container.textContent).toContain("Risco em Monitoramento: Não apurado");
  });

  it("anualiza a diferença sobre uma folha mensal, com as premissas visíveis", () => {
    expect(view.container.textContent).toContain(
      "RAT de 2%, FAP de referência 1,00 e 12 folhas mensais iguais"
    );
    expect(result()).toContain("Economia anual estimadaR$ 9.360,00");
    expect(result()).toContain("Economia mensal de R$ 780,00");
  });

  it("multiplica antes de arredondar para centavos", async () => {
    await view.input("#roi-payroll", "1");
    expect(result()).toContain("Economia anual estimadaR$ 0,06");
    expect(result()).toContain("Economia mensal de R$ 0,01");
  });

  it.each(["0", "-1000", ""])("não exibe valor inválido com folha '%s'", async (value) => {
    await view.input("#roi-payroll", value);
    expect(result()).toContain("Economia anual estimadaR$ 0,00");
    expect(result()).toContain("Economia mensal de R$ 0,00");
  });

  it("recalcula no limite inferior do FAP e na duplicação da folha", async () => {
    await view.input("#roi-payroll", "300000");
    expect(result()).toContain("R$ 18.720,00");
    await changeFap("Home");
    expect(result()).toContain("Economia anual estimadaR$ 36.000,00");
    expect(result()).toContain("Economia mensal de R$ 3.000,00");
  });

  it("identifica o custo adicional de um FAP maior que a referência", async () => {
    await changeFap("End");
    expect(result()).toContain("Aumento anual estimadoR$ 36.000,00");
    expect(result()).toContain("Aumento mensal de R$ 3.000,00");
  });
});
