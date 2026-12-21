import { act } from "react";
import { expect, it, vi } from "vitest";
import { all, by, find, text, change, click, render } from "./modules-dom";
import { ReceptionDashboard } from "../components/medical/reception-dashboard";
import { ProfessionalEvolutionTab } from "../app/medical/health-management/components/tabs/professional-evolution-tab";
import { PsychosocialTab } from "../app/medical/health-management/components/tabs/psychosocial-tab";
import { StructuredRecordTab } from "../app/medical/health-management/components/tabs/structured-record-tab";
import { OperationTab } from "../app/medical/health-management/components/tabs/operation-tab";
import { AttendanceTab } from "../app/medical/health-management/components/tabs/attendance-tab";
import { AttendanceTab as NursingQueue } from "../components/medical/tabs/AttendanceTab";
import { ReportModal } from "../app/medical/health-management/components/modals/report-modal";
import { DigitalSignatureDialog } from "../components/medical/digital-signature-dialog";
import Nursing from "../app/medical/nursing-attendance/page";
import Ambulatory from "../app/medical/ambulatory/page";
const state = vi.hoisted(() => ({ toast: vi.fn(), replace: vi.fn(), appointments: null }));
vi.mock("../hooks/use-appointments-queue", () => ({ useAppointmentsQueue: () => state }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => state }));
vi.mock("next/navigation", () => ({ useRouter: () => state }));
vi.mock("../lib/real-data", () => ({
  REAL_PATIENTS: [{ id: "p1", name: "Paciente Exemplo", clinicalData: {} }],
}));
vi.mock("../lib/clinical-protocols", () => ({
  evaluateAllCareLines: () => [
    { id: "1", iconType: "Brain", title: "Exemplo de protocolo", conduta: "Adequado" },
  ],
}));
vi.mock("../components/VirtualizedList", () => ({
  VirtualizedList: ({ items, renderItem }) =>
    items.map((item) => <div key={item.id}>{renderItem(item)}</div>),
}));

it("redireciona os dois atalhos ao módulo de saúde e apresenta o regime da unidade", async () => {
  await render(
    <>
      <Nursing />
      <Ambulatory />
      <OperationTab />
    </>
  );
  expect(state.replace.mock.calls).toEqual([
    ["/medical/health-management"],
    ["/medical/health-management"],
  ]);
  expect(text()).toContain("Regime Operacional da Unidade");
});
it("atualiza os indicadores e filtra a fila de recepção sem diferenciar maiúsculas", async () => {
  await render(<ReceptionDashboard />);
  expect(text()).toContain("Nenhum paciente na fila");
  state.appointments = ["Em Espera", "Em Atendimento", "Concluído", "Agendado"].map(
    (status, i) => ({ agendamento_id: String(i), colaborador_nome: "Pessoa " + i, status })
  );
  await render(<ReceptionDashboard />);
  expect(all("tbody tr")).toHaveLength(4);
  await change("input", "pESSOA 2");
  expect(all("tbody tr")).toHaveLength(1);
  expect(text(find("tbody"))).toContain("Concluído");
});
it.each([AttendanceTab, NursingQueue])(
  "filtra os registros clínicos pelo nome",
  async (Component) => {
    vi.useFakeTimers();
    const attendances = ["Pessoa Alfa", "Pessoa Beta"].map((employeeName, i) => ({
      employeeName,
      id: String(i),
      bp_sys: "160",
      createdAt: "2026-01-10T12:00:00Z",
      complaint: "Teste",
    }));
    await render(<Component attendances={attendances} />);
    expect(text()).toContain("Pessoa Beta");
    await change("input", "alfa");
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(text()).toContain("Pessoa Alfa");
    expect(text()).not.toContain("Pessoa Beta");
  }
);
it("alterna o prontuário pela seleção e mostra somente as linhas retornadas", async () => {
  const select = vi.fn();
  await render(<StructuredRecordTab selectedPatientId="" onSelectPatient={select} />);
  await click(by("Paciente Exemplo", "p"));
  expect(select).toHaveBeenCalledWith("p1");
  await render(<StructuredRecordTab selectedPatientId="p1" onSelectPatient={select} />);
  expect(text()).toContain("Exemplo de protocolo");
});
it("recusa protocolo vazio e só navega depois da conclusão visual", async () => {
  vi.useFakeTimers();
  const navigate = vi.fn();
  await render(<ProfessionalEvolutionTab onNavigateToOperation={navigate} />);
  await click(by("Psicólogo do Trabalho", "p"));
  await click("Protocolar Evolução");
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Checklist Vazio" }));
  const item = find('[role="checkbox"]');
  await click(item);
  if (item.getAttribute("aria-checked") !== "true") await click(item.parentElement);
  await click("Protocolar Evolução");
  expect(navigate).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(1600));
  expect(navigate).toHaveBeenCalledOnce();
  expect(item.getAttribute("aria-checked")).toBe("false");
});
it("separa as confirmações da intervenção e do relatório entre os diálogos", async () => {
  vi.useFakeTimers();
  await render(
    <>
      <PsychosocialTab />
      <ReportModal todayCount={7} criticalCount={2} />
    </>
  );
  await click("Solicitar Intervenção");
  await click("Confirmar Solicitação");
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Intervenção Solicitada" })
  );
  await click("Relatório Consolidado");
  expect(text(find("[role=dialog]"))).toMatch(/Atendimentos7.*Críticos2/);
  await click(/Excel/);
  await click("Baixar PDF");
  expect(text()).toContain("Processando");
  await act(async () => vi.advanceTimersByTimeAsync(2100));
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Relatório Gerado" }));
  expect(find("[role=dialog]")).toBeNull();
});
it("não oferece assinatura sem certificado configurado", async () => {
  const close = vi.fn();
  await render(<DigitalSignatureDialog isOpen onOpenChange={close} patientName="Teste" />);
  expect(by("Assinatura indisponível").disabled).toBe(true);
  await click("Voltar");
  expect(close).toHaveBeenCalledWith(false);
});
it("diferencia carregamento, falha e fila vazia na recepção", async () => {
  state.loading = true;
  await render(<ReceptionDashboard />);
  expect(find("svg.animate-spin")).toBeTruthy();
  state.loading = false;
  state.error = Error("Sem conexão");
  await render(<ReceptionDashboard />);
  expect(text()).toContain("Falha na sincronização: Sem conexão");
  state.error = null;
});
