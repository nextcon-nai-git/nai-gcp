import { it, expect, vi } from "vitest";
import { setupTestDom, draw, click, text, all, tab } from "./ui-fixtures";
import Cassi from "../app/cassi-billing/page";
import {
  CassiAttachments,
  CassiGuideTable,
  cassiGuideTotal,
} from "../components/financial/cassi-guide-summary";
import { LegalDreSummary } from "../components/financial/legal-dre-summary";
const toast = vi.hoisted(() => vi.fn());
vi.mock("../firebase", () => ({ useUser: () => ({ user: { uid: "user" }, role: "ADMIN" }) }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: vi.fn() }));
vi.mock("../lib/real-data", () => ({ REAL_PROVIDERS: [] }));
setupTestDom();
it("não pressupõe anexos, guias ou transmissão ao abrir a página CASSI", async () => {
  await draw(<Cassi />);
  expect(text()).toContain("Nenhum anexo nesta guia");
  await tab("Acompanhamento CASSI");
  expect(text()).toContain("Nenhuma guia carregada nesta sessão");
  expect(text()).not.toContain("Carregar RPA");
  expect(fetch).not.toHaveBeenCalled();
});
it("exibe os documentos e os totais do rascunho somente a partir dos dados fornecidos", async () => {
  expect(
    cassiGuideTotal(
      [{ totalValue: 40 }, { totalValue: 30 }],
      [{ totalValue: 12.5 }, { totalValue: 4.75 }]
    )
  ).toBe(87.25);
  await draw(
    <CassiAttachments
      attachments={[
        {
          id: "attach",
          docType: "Nota Fiscal",
          fileName: "nota.pdf",
          description: "Procedimento",
          fileSize: "12 KB",
        },
      ]}
    />
  );
  expect(text()).toContain("Nota Fiscal");
  expect(text()).toContain("nota.pdf");
  expect(text()).toContain("Procedimento (12 KB)");
});
it("carrega apenas a identificação da guia escolhida e pede revisão antes de prosseguir", async () => {
  const trackedGuides = ["TRANSMITIDO", "PENDENTE_REGULARIZACAO", "PENDENTE_TRANSMISSAO"].map(
    (status, i) => ({
      id: String(i),
      providerGuideNumber: "guia-" + i,
      beneficiaryName: "Pessoa " + i,
      authNumber: "A" + i,
      guideType: "SP_SADT",
      status,
      daysRemaining: i,
      total: 40 + i,
    })
  );
  const fields = {
    setBeneficiaryName: vi.fn(),
    setAuthNumber: vi.fn(),
    setProviderGuideNumber: vi.fn(),
    setActiveTab: vi.fn(),
  };
  await draw(<CassiGuideTable trackedGuides={trackedGuides} {...fields} />);
  expect(all("tbody tr").map((row) => row.cells[4].textContent)).toEqual([
    "Transmitido",
    "Doc. Pendente",
    "Pendente Envio",
  ]);
  expect(all("tbody tr")[0].cells[5].textContent).toBe("—");
  await click(all("tbody button")[1]);
  expect(fields.setBeneficiaryName).toHaveBeenCalledWith("Pessoa 1");
  expect(fields.setAuthNumber).toHaveBeenCalledWith("A1");
  expect(fields.setProviderGuideNumber).toHaveBeenCalledWith("guia-1");
  expect(fields.setActiveTab).toHaveBeenCalledWith("preenchimento");
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({
      description: expect.stringContaining("Confira os demais campos da guia guia-1"),
    })
  );
  expect(fetch).not.toHaveBeenCalled();
});
it("não simula uma DRE vazia e distingue os sinais de receita e despesa quando há demonstrativo", async () => {
  await draw(<LegalDreSummary dreData={null} />);
  expect(text()).toBe("");
  await draw(
    <LegalDreSummary
      dreData={{
        periodo: "Novembro",
        receitaBrutaSst: 40,
        deducoesImpostos: 0,
        custosServicosPrestados: { totalCustos: 20 },
        lucroBruto: 20,
        ebitda: 20,
        margemEbitdaPercentual: 50,
        lançamentosSugeridos: [
          { descricao: "Atendimento", categoria: "Clínica", valor: 40, tipo: "RECEITA" },
          { descricao: "Custo", categoria: "Laboratório", valor: 20, tipo: "DESPESA" },
        ],
      }}
    />
  );
  expect(text()).toContain("Novembro");
  expect(text()).toContain("+ R$ 40");
  expect(text()).toContain("- R$ 20");
  expect(fetch).not.toHaveBeenCalled();
});
