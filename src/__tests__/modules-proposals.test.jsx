import { act } from "react";
import { expect, it, vi } from "vitest";
import { find, by, text, change, click, submit, render } from "./modules-dom";
import { NaiQuoteComponent } from "../components/commercial/nai-quote-component";
import { NaiFloatingWidget } from "../components/commercial/nai-floating-widget";
import { GlobalCommandPalette } from "../components/layout/global-command-palette";
import Biomechanics from "../app/medical/biomechanics/page";
const ctx = vi.hoisted(() => ({
  user: { uid: "u" },
  activeClientId: "c",
  toast: vi.fn(),
  push: vi.fn(),
  setActiveClientId: vi.fn(),
  quote: vi.fn(),
  pdf: vi.fn(),
  write: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => ctx,
  useFirestore: () => null,
  useMemoFirebase: (f) => f(),
  useDoc: () => ({ data: null }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => ctx }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ctx }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "mock" }));
vi.mock("../actions/nai-quote", () => ({ gerarOrcamentoComNai: ctx.quote }));
vi.mock("../actions/save-nai-lead", () => ({ salvarLeadNai: async () => ({ sucesso: true }) }));
vi.mock("../ai/flows/knowledge-assistant-flow", () => ({
  runKnowledgeAssistant: async () => ({}),
}));
vi.mock("../lib/commercial/quote-pdf", async (original) => ({
  ...(await original()),
  createQuotePdf: ctx.pdf,
}));
vi.mock("firebase/firestore", () => ({ addDoc: ctx.write, collection: vi.fn(), doc: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ctx }));
vi.mock("next/link", () => ({
  default: ({ href, onClick, children }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

it("exibe o dossiê sem gravação no funil quando o perfil não está disponível", async () => {
  ctx.quote
    .mockResolvedValueOnce({ sucesso: false, mensagem: "Sem resposta" })
    .mockResolvedValueOnce({
      sucesso: true,
      orcamento: {
        propostaExecutiva: { apresentacao: "Exemplo" },
        roiEstimado: { valorEconomiaAnual: 1000 },
        pacotes: [{ nome: "Base", valorImplementacao: 10, servicosInclusos: ["Plano sintético"] }],
        cronograma: [{ fase: "Revisão", prazo: "Hoje", atividades: ["Conferir matriz"] }],
      },
    });
  ctx.pdf.mockRejectedValueOnce(Error("interrompido"));
  await render(<NaiQuoteComponent selectedScope="PGR" onAdjustScope={vi.fn()} />);
  await change("form input", "Empresa Teste");
  await submit();
  expect(ctx.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "Sem resposta" }));
  await submit();
  expect(text()).toContain("Plano sintético");
  expect(text()).toContain("Conferir matriz");
  expect(ctx.write).not.toHaveBeenCalled();
  expect(ctx.toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: expect.stringContaining("card não foi salvo") })
  );
  await click(/Exportar Dossiê/);
  expect(ctx.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Não foi possível exportar a proposta" })
  );
});
it.each([
  ["NAI importa", "/nai-importa"],
  ["Unidade sintética", "/clients/c1"],
  ["Unidades & Clientes", "/clients"],
])("seleciona e navega pelo comando %s com mouse", async (query, href) => {
  const close = vi.fn();
  await render(
    <GlobalCommandPalette
      open
      onOpenChange={close}
      companies={[{ id: "c1", name: "Unidade sintética" }]}
    />
  );
  await change('input[aria-label^="Buscar ação"]', query);
  const match = find("[role=option]");
  await act(async () => {
    match.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });
  expect(match.getAttribute("aria-selected")).toBe("true");
  await click(match);
  expect(ctx.push).toHaveBeenLastCalledWith(href);
  expect(close).toHaveBeenCalledWith(false);
});
it("fecha atalhos e preserva a escolha de contato ao faltar resposta da IA", async () => {
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  const previous = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    await render(<NaiFloatingWidget />);
    for (const path of ["/assistente", "/knowledge-base"]) {
      await click("NAI");
      await click(find('a[href="' + path + '"]'));
      expect(by("NAI")).toBeTruthy();
    }
    await click("NAI");
    await click(/Agendamento de Exames/);
    await change("input", "Dados de teste");
    await submit();
    expect(opened).not.toHaveBeenCalled();
    await click(/Finalizar no WhatsApp/);
    expect(opened).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/wa\.me\//),
      "_blank",
      "noopener,noreferrer"
    );
  } finally {
    if (previous) HTMLElement.prototype.scrollIntoView = previous;
    else delete HTMLElement.prototype.scrollIntoView;
  }
});
it("retira um agravo sem remover os demais", async () => {
  await render(<Biomechanics />);
  const toggle = find("input", by("Postura Estática", "label"));
  await click(toggle);
  await click(find("input", by("Vibração", "label")));
  await click(toggle);
  expect(text()).toContain("Agravos selecionados: 1");
});
