import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";
import { FinancialReportsWorkspace } from "./reports-workspace";
import { FiscalWorkspace } from "./fiscal-workspace";
import { OmieConnectorsWorkspace } from "./omie-connectors-workspace";
import { OmieDreWorkspace } from "./omie-dre-workspace";
import OmieFinancialPage from "@/app/financial/omie/page";
import { FinanceOperationsWorkspace } from "./operations-workspace";
import { emptyFinanceBook } from "@/lib/financial/operations";

const m = vi.hoisted(() => {
  const token = vi.fn();
  return {
    token,
    fetch: vi.fn(),
    session: {
      user: { uid: "financial-a", getIdToken: token },
      role: "ADMIN",
      companyId: "company-a",
      tenantId: "tenant-a",
      isUserLoading: false,
      userError: null as Error | null,
    },
  };
});
vi.mock("@/firebase", () => ({ useUser: () => m.session }));
let v = ui();
beforeEach(() => {
  v = ui();
  m.token.mockReset().mockResolvedValue("current-token");
  m.fetch.mockReset().mockResolvedValue({
    ok: false,
    status: 403,
    json: async () => ({ error: "Acesso sintético negado" }),
  });
  m.session.user = { uid: "financial-a", getIdToken: m.token };
  m.session.role = "ADMIN";
  m.session.companyId = "company-a";
  m.session.tenantId = "tenant-a";
  m.session.isUserLoading = false;
  m.session.userError = null;
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await v.cleanup();
  vi.unstubAllGlobals();
});
const pages = [
  {
    name: "operações",
    Component: FinanceOperationsWorkspace,
    start: async () => v.click("Abrir controle financeiro"),
  },
  { name: "relatórios", Component: FinancialReportsWorkspace, start: async () => {} },
  { name: "Omie", Component: OmieFinancialPage, start: async () => {} },
  {
    name: "fiscal",
    Component: FiscalWorkspace,
    start: async () => {
      await v.input('[name="start"]', "2026-01-01");
      await v.input('[name="end"]', "2026-01-31");
      await v.submit();
    },
  },
  { name: "DRE", Component: OmieDreWorkspace, start: async () => v.submit() },
  {
    name: "conectores",
    Component: OmieConnectorsWorkspace,
    start: async () => v.click("Atualizar painel"),
  },
];

it.each(
  pages.flatMap((page) =>
    ["role", "companyId", "tenantId", "loading", "error"].map((context) => ({ ...page, context }))
  )
)(
  "$name impede despacho tardio ao alterar $context do mesmo usuário",
  async ({ Component, start, context }) => {
    const token = deferred<string>();
    m.token.mockReturnValueOnce(token.promise);
    await v.render(<Component />);
    await start();
    expect(m.token).toHaveBeenCalledTimes(1);
    if (context === "role") m.session.role = "CLIENTE";
    if (context === "companyId") m.session.companyId = "company-b";
    if (context === "tenantId") m.session.tenantId = "tenant-b";
    if (context === "loading") m.session.isUserLoading = true;
    if (context === "error") m.session.userError = new Error("Perfil indisponível");
    await v.render(<Component />);
    await act(async () => token.resolve("abandoned-token"));
    expect(
      m.fetch.mock.calls.some(([, init]) => init.headers.Authorization === "Bearer abandoned-token")
    ).toBe(false);
  }
);

it("revoga o PDF já aberto e limpa o acervo quando muda o tenant do mesmo usuário", async () => {
  const report = {
    id: "synthetic-report",
    title: "Relatório do tenant anterior",
    sourceName: "origem-sintetica.pdf",
    periodStart: "2026-01-01",
    periodEnd: "2026-01-31",
    description: "Documento sintético",
  };
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn().mockReturnValue("blob:old-tenant"),
      revokeObjectURL: vi.fn(),
    })
  );
  m.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ reports: [report] }) });
  await v.render(<FinancialReportsWorkspace />);
  m.fetch.mockResolvedValueOnce({ ok: true, blob: async () => new Blob(["%PDF-synthetic"]) });
  await v.click("Acessar PDF");
  expect(v.container.querySelector("a[download]")).not.toBeNull();
  m.session.tenantId = "tenant-b";
  await v.render(<FinancialReportsWorkspace />);
  expect(v.container.querySelector("a[download]")).toBeNull();
  expect(v.container.textContent).not.toContain(report.title);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:old-tenant");
});

it.each(["role", "companyId", "tenantId", "loading", "error"])(
  "limpa o livro e a exportação financeira ao alterar %s no mesmo usuário",
  async (context) => {
    m.fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => emptyFinanceBook() });
    await v.render(<FinanceOperationsWorkspace />);
    await v.click("Abrir controle financeiro");
    expect(v.container.textContent).toContain("Resultado gerencial registrado");
    if (context === "role") m.session.role = "CLIENTE";
    if (context === "companyId") m.session.companyId = "company-b";
    if (context === "tenantId") m.session.tenantId = "tenant-b";
    if (context === "loading") m.session.isUserLoading = true;
    if (context === "error") m.session.userError = new Error("Perfil indisponível");
    await v.render(<FinanceOperationsWorkspace />);
    expect(v.container.textContent).not.toContain("Resultado gerencial registrado");
    expect(v.container.textContent).not.toContain("Exportar acervo");
  }
);
