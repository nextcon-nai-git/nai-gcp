import { it, expect } from "vitest";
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
