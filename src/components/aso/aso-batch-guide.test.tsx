// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AsoBatchGuide } from "./aso-batch-guide";

describe("Orientação de exames em lote", () => {
  it("separa as etapas, com resgate e rotas distintas de entrega, sem executar operações", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<AsoBatchGuide />);
    const stages = host.querySelectorAll("ol > li");
    expect(stages).toHaveLength(7);
    expect(stages[2].textContent).toContain("Salvar vínculo");
    expect(stages[5].textContent).toContain("retificação");
    expect(stages[6].textContent).toContain("Com SOCNET");
    expect(stages[6].textContent).toContain("Sem SOCNET");
    expect(host.querySelector("button,form")).toBeNull();
    const check = host.querySelector<HTMLInputElement>("label input")!;
    check.click();
    expect(check.checked).toBe(true);
    expect(host.querySelectorAll("input:checked")).toHaveLength(1);
  });
});
