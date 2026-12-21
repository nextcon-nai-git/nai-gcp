import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { find, all, by, text, click, change, render, json } from "./modules-dom";
import Scheduler from "../components/aso/scheduling-workspace";
import { KitPdfGenerator } from "../components/aso/kit-pdf-generator";
import { UserAccessSettings } from "../components/access/user-access-settings";
const m = vi.hoisted(() => ({
  user: { uid: "operator", getIdToken: async () => "mock" },
  role: "SUPER_ADMIN",
  get: vi.fn(),
  move: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => m }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "mock" }));
vi.mock("../actions/aso-scheduler-actions", () => ({
  getAsoRequestsAction: m.get,
  advancePipelineStepAction: m.move,
  createAsoRequestAction: vi.fn(),
  runAsoOrchestratorAnalysisAction: vi.fn(),
}));
const card = {
  id: "req1",
  employeeName: "Pessoa A",
  companyName: "Empresa A",
  examType: "periodico",
  requestedCity: "Salvador",
  status: "solicitado",
  exams: [{ name: "Exemplo de exame" }],
};
beforeEach(() => {
  m.get.mockResolvedValue({ success: true, data: [card] });
  m.move.mockResolvedValue({ success: true, data: { ...card, status: "validando" } });
});
it("aborta a busca anterior, exibe clínicas da carteira e alterna para revisão manual", async () => {
  fetch
    .mockResolvedValueOnce(json({ error: "Falha na rede" }, 503))
    .mockResolvedValueOnce(
      json({ clinics: [{ id: "unit", name: "Clínica Exemplo", email: "clinic@example.invalid" }] })
    );
  await render(<Scheduler />);
  await click("Clínicas");
  expect(text()).toContain("Falha na rede");
  await click("Nova Solicitação de ASO");
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await click(find("input[type=checkbox]", by(/Registrar para revisão manual/, "label")));
  await change("#manual-exams", "Exame sintético");
  expect(find("#manual-exams").value).toBe("Exame sintético");
  await click("Clínicas");
  expect(text()).toContain("Clínica Exemplo");
  await click("Kit Digital");
  const select = find("select", by(/Solicitação para gerar o kit/, "label"));
  await change(select, "");
  expect(text()).not.toContain("Portal restrito");
  await change(select, card.id);
  expect(text()).toContain("Portal restrito");
});
it("permite revisão de periódico e rejeita arraste iniciado em controle interativo", async () => {
  await render(<Scheduler />);
  const select = find('select[aria-label^="Mover cartão"]');
  await click(find('[aria-label^="Detalhes de"]'));
  expect(text()).toContain("Exemplo de exame");
  const source = select.closest("[draggable]");
  const dispatch = async (node, name, props = {}) => {
    const event = Object.assign(new Event(name, { bubbles: true, cancelable: true }), props);
    await act(async () => {
      node.dispatchEvent(event);
    });
    return event;
  };
  await dispatch(select, "pointerdown", { pointerType: "mouse" });
  expect((await dispatch(source, "dragstart")).defaultPrevented).toBe(true);
  const target = find('[data-aso-stage="validando"]');
  await dispatch(source, "pointerdown", { pointerType: "mouse" });
  const transfer = { setData: vi.fn() };
  await dispatch(source, "dragstart", { dataTransfer: transfer });
  await dispatch(target, "dragover", { dataTransfer: transfer });
  await dispatch(target, "dragleave");
  await dispatch(source, "dragend");
  expect(m.move).not.toHaveBeenCalled();
  await change(select, "validando");
  expect(m.move.mock.calls[0].slice(0, 2)).toEqual(["req1", "validando"]);
  await click("Agrupar por cidade");
  expect(find('[data-aso-stage="validando"] [aria-expanded=true]')).toBeTruthy();
});
it("invalida a confirmação de PDF após edição independente da clínica e do horário", async () => {
  await render(
    <KitPdfGenerator
      kit={{ clinicDetails: { name: "A", address: "B", phone: "00" }, appointmentDateTime: "10h" }}
    />
  );
  const check = find("[type=checkbox]");
  for (const [label, value] of [
    ["Clínica", "Unidade"],
    ["Agendamento", "11h"],
  ]) {
    await click(check);
    await change(find("input", by(label, "label")), value);
    expect(check.checked).toBe(false);
  }
});
const preview = {
  revision: "rev1",
  name: "Teste",
  email: "test@example.invalid",
  active: true,
  warning: "",
  busy: false,
  account: { uid: "id", enabled: true, role: "SCOPED_PROVIDER", companyIds: ["c1"] },
  companies: [
    { id: "c1", name: "Unidade A" },
    { id: "c2", name: "Unidade B" },
  ],
};
it("requer nova conferência ao trocar CNPJs e descarta permissões após erro de atualização", async () => {
  fetch
    .mockResolvedValueOnce(json(preview))
    .mockResolvedValueOnce(json({ error: "Perfil alterado" }, 409));
  await render(<UserAccessSettings kind="provider" id="p1" name="Teste" />);
  await click(find('[aria-label^="Configurar acesso"]'));
  const [a, b, confirmed] = all("input[type=checkbox]");
  await click(confirmed);
  await click(a);
  await click(b);
  expect(by("Salvar permissões").disabled).toBe(true);
  await click(confirmed);
  await click("Salvar permissões");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    action: "update",
    revision: "rev1",
    companyIds: ["c2"],
  });
  expect(text()).toContain("Perfil alterado");
  expect(find('input[type="checkbox"]')).toBeNull();
});
it.each([
  ["Suspender login", "disable"],
  ["Gerar link para redefinir senha", "reset-password"],
])("exige confirmação do operador para %s", async (label, action) => {
  const link = "https://example.invalid/mock";
  fetch
    .mockResolvedValueOnce(json(preview))
    .mockResolvedValueOnce(
      json({
        message: "Operação confirmada",
        resetLink: action === "reset-password" ? link : undefined,
      })
    )
    .mockResolvedValueOnce(json(preview));
  await render(<UserAccessSettings kind="provider" id="p1" name="Teste" />);
  await click(find('[aria-label^="Configurar acesso"]'));
  expect(by(label).disabled).toBe(true);
  await click(all("input[type=checkbox]").at(-1));
  await click(label);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ action, id: "p1" });
  const input = find("input[readonly]");
  if (action === "reset-password") {
    input.focus();
    expect(input.value.substring(input.selectionStart, input.selectionEnd)).toBe(link);
  } else expect(input).toBeNull();
});
