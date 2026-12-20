import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
import { AVP_TEST_ASOS } from "@/__tests__/avp-test-fixture";
import type { GrupoAvpAso } from "@/lib/grupo-avp-asos-data";
const m = vi.hoisted(() => ({
  rows: [] as GrupoAvpAso[],
  toast: vi.fn(),
  update: vi.fn(),
  refresh: vi.fn(),
  copy: vi.fn(),
  summary: vi.fn(),
  sync: {
    status: "CONNECTED",
    saving: false,
    conflicts: 0,
    orphanedOverrides: 0,
    error: "",
    checkedAt: "2026-10-18T00:00:00Z" as string | null,
  },
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: { uid: "synthetic" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/hooks/use-avp-queue", () => ({
  useAvpQueue: () => ({
    asosList: m.rows,
    campaignCount: { additional: 2, pending: 1 },
    updateAsos: m.update,
    refresh: m.refresh,
    syncState: m.sync,
    source: { url: "https://example.com/source" },
  }),
}));
vi.mock("@/components/ui/select", async () => await import("../../../tests/ui/native-select"));
vi.mock("./grupo-avp-queue-map", () => ({ GrupoAvpQueueMap: () => null }));
vi.mock("./grupo-avp-redundancy-modal", () => ({ GrupoAvpRedundancyModal: () => null }));
vi.mock("./grupo-avp-sheet-sync-modal", () => ({ GrupoAvpSheetSyncModal: () => null }));
vi.mock("./avp-clinic-alternatives", () => ({ AvpClinicAlternatives: () => null }));
import { GrupoAvpAsoManager } from "./grupo-avp-aso-manager";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.rows = [
    {
      ...AVP_TEST_ASOS[0],
      id: "a",
      colaborador: "Pessoa Ágata",
      cidade: "Vitória",
      uf: "ES",
      valorAso: "50,00",
      responsavel: "Equipe A",
      urgencia: "URGENTE",
      nomeClinica: "Clínica teste",
      chavePix: "pix@example.com",
      telefoneClinica: "11999990000",
      enderecoClinica: "Endereço sintético",
      dataAgendada: "20/10/2026",
      oQueFazer: "Conferir",
      pixRealizado: "SIM",
    },
    {
      ...AVP_TEST_ASOS[0],
      id: "b",
      colaborador: "Pessoa Beta",
      cidade: "Curitiba",
      uf: "PR",
      status: "EXAME FEITO",
      valorAso: "30,00",
      urgencia: "NORMAL",
    },
    {
      ...AVP_TEST_ASOS[0],
      id: "c",
      colaborador: "Pessoa Gama",
      cidade: "Curitiba",
      uf: "PR",
      status: "AGENDADO",
      valorAso: "",
      urgencia: "E-MAIL",
      responsavel: "Equipe A",
    },
  ];
  m.toast.mockReset();
  m.update.mockReset().mockReturnValue(true);
  m.refresh.mockReset();
  m.summary.mockReset();
  m.copy.mockReset().mockResolvedValue(undefined);
  m.sync = {
    status: "CONNECTED",
    saving: false,
    conflicts: 0,
    orphanedOverrides: 0,
    error: "",
    checkedAt: "2026-10-18T00:00:00Z",
  };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: m.copy },
  });
  Object.defineProperties(URL, {
    createObjectURL: { configurable: true, value: vi.fn().mockReturnValue("blob:csv") },
    revokeObjectURL: { configurable: true, value: vi.fn() },
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(async () => {
  await v.cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function render() {
  await v.render(<GrupoAvpAsoManager onQueueSummaryChange={m.summary} />);
}
async function select(index: number, value: string, scope: ParentNode = v.container) {
  const el = scope.querySelectorAll("select")[index];
  el.setAttribute("data-select", "current");
  await v.input('[data-select="current"]', value);
  el.removeAttribute("data-select");
}
async function title(text: string) {
  await act(async () =>
    document.querySelector<HTMLButtonElement>(`button[title="${text}"]`)!.click()
  );
}
const table = () => v.container.querySelector("tbody")!.textContent;
describe("AVP queue action review", () => {
  it("labels a locally restored queue until the source is validated in this session", async () => {
    m.sync.status = "IDLE";
    m.sync.checkedAt = null;
    await render();
    expect(v.container.textContent).toContain("Fila armazenada nesta conta");
    expect(v.container.textContent).toContain("aguardando validação da fonte");
    expect(m.summary.mock.lastCall?.[0]).toMatchObject({ available: false });
    m.sync.status = "CONNECTED";
    m.sync.checkedAt = "2026-10-18T00:00:00Z";
    await render();
    expect(v.container.textContent).not.toContain("Fila armazenada nesta conta");
    expect(m.summary.mock.lastCall?.[0]).toMatchObject({ available: true });
    m.sync.status = "ERROR";
    await render();
    expect(v.container.textContent).toContain("Exibindo a última leitura confirmada");
  });
  it("keeps closed requests in the urgency history and removes them from active follow-up", async () => {
    for (const item of m.rows) item.urgencia = "URGENTE";
    m.rows.push(
      ...(["GESTOR CANCELOU", "DESISTIU DA VAGA"] as const).map((status) => ({
        ...m.rows[0],
        id: status,
        colaborador: status,
        status,
      }))
    );
    await render();
    expect(m.summary.mock.lastCall?.[0]).toMatchObject({ urgentes: 2, total: 5 });
    await v.click("Urgentes em aberto");
    expect(table()).toContain("Pessoa Ágata");
    expect(table()).toContain("Pessoa Gama");
    expect(table()).not.toContain("Pessoa Beta");
    expect(table()).not.toContain("GESTOR CANCELOU");
    expect(table()).not.toContain("DESISTIU DA VAGA");
    await select(0, "ALL");
    await select(3, "URGENTE");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(5);
  });
  it("flags only appointments still scheduled after their Brasília calendar day", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-19T02:59:59.500Z"));
    const cases = [
      ["Anterior", "AGENDADO", "17/11/2026 09:00", ""],
      ["Hoje", "AGENDADO", "", "2026-11-18"],
      ["Futuro", "AGENDADO", "2026-11-20", ""],
      ["Sem data", "AGENDADO", "", ""],
      ["Data inválida", "AGENDADO", "31/11/2026", "2026-11-01"],
      ["Já feito", "EXAME FEITO", "17/11/2026", ""],
      ["Cancelado", "GESTOR CANCELOU", "17/11/2026", ""],
    ] as const;
    m.rows = cases.map(([colaborador, status, dataAgendada, dataAgendadaIso]) => ({
      ...m.rows[0],
      id: colaborador,
      colaborador,
      status,
      dataAgendada,
      dataAgendadaIso,
    }));
    await render();
    await v.click("Agendamentos a conferir · 1");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(table()).toContain("Anterior");
    expect(v.button("Exportar CSV (1)")).toBeDefined();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(v.button("Agendamentos a conferir · 2")).toBeDefined();
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(table()).toContain("Hoje");
    expect(m.update).not.toHaveBeenCalled();
  });
  it("reports full metrics and filters high or unknown unit costs", async () => {
    m.rows[0].valorAso = "40,00";
    m.rows[2].valorAso = "0,00";
    await render();
    expect(m.summary).toHaveBeenLastCalledWith({
      campaign: { additional: 2, pending: 1 },
      exams: {
        total: 5,
        excluded: 0,
        byType: { periodico: 2, admissional: 3, demissional: 0, retorno: 0 },
      },
      available: true,
      total: 3,
      urgentes: 1,
      cidades: 2,
      concluidos: 1,
    });
    await v.click("R$ 40 ou mais: 1");
    expect(table()).toContain("Pessoa Ágata");
    expect(table()).not.toContain("Pessoa Beta");
    await v.click("R$ 40 ou mais: 1");
    await v.click("Sem preço único: 1");
    expect(table()).toContain("Pessoa Gama");
    expect(table()).not.toContain("Pessoa Ágata");
  });
  it("normalizes text searches and combines status, assignee, state and priority", async () => {
    await render();
    await v.input('input[placeholder^="Buscar por colaborador"]', "agata");
    expect(table()).toContain("Pessoa Ágata");
    expect(table()).not.toContain("Pessoa Beta");
    await v.click("Limpar");
    await select(0, "URGENTES");
    expect(table()).not.toContain("Pessoa Beta");
    await select(0, "ALL");
    await select(1, "SEM_RESPONSAVEL");
    expect(table()).toContain("Pessoa Beta");
    await select(1, "Equipe A");
    await select(2, "PR");
    await select(3, "E-MAIL");
    expect(table()).toContain("Pessoa Gama");
    expect(table()).not.toContain("Pessoa Ágata");
  });
  it("paginates and resets after a filter reduces the result", async () => {
    m.rows = Array.from({ length: 27 }, (_, i) => ({
      ...m.rows[i % 3],
      id: String(i),
      colaborador: "Pessoa " + i,
    }));
    await render();
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(25);
    await v.click("Próxima");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(2);
    await v.click("Anterior");
    await select(4, "15");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(15);
    await v.click("Próxima");
    await v.input('input[placeholder^="Buscar por colaborador"]', "Pessoa 26");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(table()).toContain("Pessoa 26");
  });
  it("exports the filtered selection and revokes its download URL", async () => {
    await render();
    await v.input('input[placeholder^="Buscar por colaborador"]', "Beta");
    vi.useFakeTimers();
    await v.click("Exportar CSV (1)");
    expect(m.toast).toHaveBeenLastCalledWith({
      title: "Planilha preparada",
      description: "1 registros na seleção exportada.",
    });
    await act(async () => vi.advanceTimersByTime(1000));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:csv");
  });
  it("reports CSV generation failure", async () => {
    await render();
    vi.mocked(URL.createObjectURL).mockImplementationOnce(() => {
      throw new Error("unavailable");
    });
    await v.click("Exportar CSV");
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Não foi possível exportar", variant: "destructive" })
    );
  });
  it("waits for clipboard confirmation and reports a rejected copy", async () => {
    await render();
    const p = deferred<void>();
    m.copy.mockReturnValueOnce(p.promise);
    await title("Copiar dados para WhatsApp");
    expect(m.toast).not.toHaveBeenCalled();
    expect(m.copy).toHaveBeenCalledWith(expect.stringContaining("Pessoa Ágata"));
    await act(async () => p.resolve());
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Copiado com Sucesso! 📋" })
    );
    m.copy.mockRejectedValueOnce(new Error("denied"));
    await title("Copiar dados para WhatsApp");
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Não foi possível copiar", variant: "destructive" })
    );
  });
  it("uses the selected entry for its PIX copy and only acknowledges an accepted status change", async () => {
    await render();
    await title("Ver detalhes completos");
    await v.click("Copiar");
    expect(m.copy).toHaveBeenLastCalledWith("pix@example.com");
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Chave PIX copiada!" })
    );
    await select(0, "EXAME FEITO", document.querySelector('[role="dialog"]')!);
    expect(m.update).toHaveBeenCalledOnce();
    expect(m.update.mock.calls[0][0](m.rows)[0].status).toBe("EXAME FEITO");
    expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "ASO atualizado" }));
    m.update.mockReturnValueOnce(false);
    await select(0, "REAGENDAMENTO", document.querySelector('[role="dialog"]')!);
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Alteração disponível nesta aba" })
    );
  });
  it("finds the spreadsheet line even if there is no request number", async () => {
    m.rows[0] = { ...m.rows[0], sourceRow: 842, numero: "" };
    m.rows[1] = { ...m.rows[1], sourceRow: 8420, numero: "842" };
    await render();
    const field = 'input[placeholder^="Buscar por colaborador"]';
    await v.input(field, "842");
    expect(table()).toContain("Pessoa Ágata");
    expect(table()).toContain("Pessoa Beta");
    await v.input(field, "Linha 842");
    expect(table()).toContain("Linha 842");
    expect(table()).toContain("Pessoa Ágata");
    expect(table()).not.toContain("Pessoa Beta");
  });
  it("exposes synchronization conflicts and performs an explicit refresh", async () => {
    m.sync.error = "Fonte indisponível";
    m.sync.conflicts = 2;
    await render();
    expect(v.container.textContent).toContain("Fonte indisponível");
    expect(v.container.textContent).toContain("2 campo(s) mudaram");
    await v.click("Atualizar agora");
    expect(m.refresh).toHaveBeenCalledWith(true);
  });
  it("shows preserved manual edits that no longer have a matching source request", async () => {
    m.sync.orphanedOverrides = 2;
    await render();
    expect(v.container.textContent).toContain("2 edição(ões) manual(is) sem pedido correspondente");
    expect(v.container.textContent).toContain("O histórico foi preservado");
  });
});
