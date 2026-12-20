import { it, expect, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";
import { renderToStaticMarkup } from "react-dom/server";
import { AVP_TEST_ASOS } from "@/__tests__/avp-test-fixture";
import { reviewAvpQueue } from "@/lib/avp-queue-review";
import { AvpQueueReviewPanel } from "./avp-queue-review";

it("mostra a diferença da margem e separa a linha de conflito dos ajustes válidos", () => {
  const source = { ...AVP_TEST_ASOS[0], sourceRow: 98, valorAso: "R$ 30,00" };
  const applied = { ...source, valorAso: "40" };
  const report = reviewAvpQueue([source], [applied], [{ id: source.id, field: "status" }]);
  const markup = renderToStaticMarkup(<AvpQueueReviewPanel review={report} />);
  expect(markup).toContain("Preço ajustado");
  expect(markup).toContain("Linhas da planilha: 98");
  expect(markup).toContain("Conflito");
  expect(markup).toMatch(/-R\$\s*10,00/);
  expect(reviewAvpQueue([source], [{ ...source, valorAso: "30" }], []).lines.price).toEqual([]);
});

it("compara os valores, exige confirmação e desfaz a seleção quando a versão muda", async () => {
  const view = ui();
  const save = vi.fn().mockResolvedValue(undefined);
  const item = {
    id: "synthetic",
    field: "valorAso",
    line: 22,
    reason: "value" as const,
    source: "R$ 33,00",
    local: "R$ 42,00",
  };
  const review = { ...reviewAvpQueue([], [], []), revision: "v1", disputes: [item] };
  try {
    await view.render(<AvpQueueReviewPanel review={review} onResolve={save} />);
    expect(view.container.textContent).toContain("Linha 22 · Valor do ASO");
    expect(view.container.textContent).toContain(item.source);
    expect(view.container.textContent).toContain(item.local);
    await view.click("Manter ajuste local");
    await view.click("Cancelar");
    await view.click("Manter planilha");
    expect(save).not.toHaveBeenCalled();
    await view.render(
      <AvpQueueReviewPanel review={{ ...review, revision: "v2" }} onResolve={save} />
    );
    expect(view.container.textContent).not.toContain("Confirmar decisão");
    for (const [label, choice] of [
      ["Manter planilha", "source"],
      ["Manter ajuste local", "local"],
    ]) {
      await view.click(label);
      await view.click("Confirmar decisão");
      expect(save).toHaveBeenLastCalledWith("v2", { id: item.id, field: item.field, choice });
    }
    await view.render(
      <AvpQueueReviewPanel
        review={{ ...review, revision: "v3", disputes: [{ ...item, reason: "clinic" }] }}
        onResolve={save}
      />
    );
    expect(view.button("Manter ajuste local").disabled).toBe(true);
    await view.render(
      <AvpQueueReviewPanel
        review={{ ...review, revision: "v4", disputes: [{ ...item, reason: "identity" }] }}
        onResolve={save}
      />
    );
    expect(view.container.textContent).not.toContain(item.local);
    expect(view.container.textContent).not.toContain("Manter planilha");
  } finally {
    await view.cleanup();
  }
});
