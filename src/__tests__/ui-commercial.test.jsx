import React from "react";
import { it, vi, expect } from "vitest";
import { draw, setupTestDom, find, click, text, tab, reply } from "./ui-fixtures";
import Commercial from "../app/comercial/page";
import Proposal from "../app/comercial/middleware-integrations/page";
import Training from "../app/comercial/infobip-sipat/page";
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: "a" }) }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("../components/commercial/template-proposal-actions", () => ({
  TemplateProposalActions: () => null,
}));
vi.mock("../components/commercial/nai-quote-component", () => ({
  NaiQuoteComponent: ({ onAdjustScope }) => <button onClick={onAdjustScope}>Ajustar</button>,
}));
vi.mock("../components/commercial/prospect-import", () => ({ ProspectImport: () => null }));
vi.mock("../components/kanban/task-workspace", () => ({ TaskWorkspace: () => null }));
vi.mock("../hooks/use-pgr-workspace", () => ({ useOperationalTaskList: () => ({ data: [] }) }));
vi.mock("../firebase", () => ({
  useUser: () => ({ user: { uid: "m" }, role: "ADMIN" }),
  useFirestore: () => ({}),
  useMemoFirebase: (fn) => fn(),
  useDoc: () => ({ data: { role: "ADMIN" } }),
}));
vi.mock("firebase/firestore", () => ({ doc: vi.fn() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
setupTestDom();
it("prevents removal of the final integration and recalculates the scope before printing", async () => {
  vi.stubGlobal("print", vi.fn());
  await draw(<Proposal />);
  expect(text()).toContain("525,00");
  for (const title of ["Funcionários & Hierarquias", "Licenças Médicas", "Resultados de Exames"])
    await click(find("h4", title));
  expect(text()).toContain("1 de 6");
  await click(find("h4", "Geração de Kit"));
  expect(text()).toContain("350,00");
  await click("Imprimir Apresentação");
  await draw(<Training />);
  await click("Imprimir Proposta");
  expect(window.print).toHaveBeenCalledTimes(2);
});
it("reopens scope editing and removes a zero quantity from the quote", async () => {
  await draw(<Commercial />);
  await click("Ajustar");
  const trigger = find("button", "Programas de Gestão");
  if (trigger.getAttribute("aria-expanded") !== "true") await click(trigger);
  await click("Aumentar quantidade de PGR (NR-01)");
  await click("Diminuir quantidade de PGR (NR-01)");
  expect(document.querySelector('input[aria-label="Quantidade de PGR (NR-01)"]').value).toBe("0");
  expect(find("button", "Configurar Proposta Final").disabled).toBe(true);
});
it("distinguishes malformed opportunities from empty data and omits broken links", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(reply({ sucesso: true, oportunidades: [null] }))
      .mockResolvedValueOnce(reply({ sucesso: true, oportunidades: [] }))
      .mockResolvedValueOnce(
        reply({
          sucesso: true,
          oportunidades: [{ objetoCompra: "Aquisição fictícia", linkSistemaOrigem: "invalid url" }],
        })
      )
  );
  await draw(<Commercial />);
  await tab("Radar PNCP");
  await click("Capturar Oportunidades");
  expect(text()).toContain("dados inválidos");
  await click("Capturar Oportunidades");
  expect(text()).toContain("não encontrou editais");
  await click("Capturar Oportunidades");
  expect(text()).toContain("Aquisição fictícia");
  expect(document.querySelector('a[href*="invalid"]')).toBeNull();
});
