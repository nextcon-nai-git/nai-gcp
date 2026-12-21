import { act } from "react";
import { expect, it, vi } from "vitest";
import { all, by, click, change, find, text, submit, render } from "./modules-dom";
import { PayrollLinkSettings } from "../components/esocial/payroll-link-settings";
import { GrantSettings, CertificateSettings } from "../components/esocial/messaging-settings";
import { AsoIngestForm } from "../components/esocial/aso-ingest-form";
import { EventForm } from "../components/esocial/event-form";

const ocr = vi.hoisted(() => vi.fn());
vi.mock("../app/actions/ocr-aso", () => ({ processAsoPdfAction: ocr }));
vi.mock("../app/actions/audit-s2220", () => ({ executeS2220AuditAction: vi.fn() }));
vi.mock("../firebase", () => ({
  useUser: () => ({ user: { uid: "sim", getIdToken: async () => "mock" } }),
}));
const settings = () => ({
  companyId: "c1",
  api: { request: vi.fn().mockRejectedValueOnce(Error("Conexão falhou")).mockResolvedValue({}) },
  canManage: true,
  onChanged: vi.fn(),
});
it("protege a matrícula e grava somente a categoria confirmada do TSVE", async () => {
  const props = settings();
  await render(
    <PayrollLinkSettings
      {...props}
      employees={[{ id: "emp", name: "Teste", cpf: "00000000191" }]}
    />
  );
  await change("select", "emp");
  await change('select[aria-label="Identificação do vínculo"]', "category");
  const option = find('[name="category"]').options[1].value;
  await change('[name="category"]', option);
  await change('[name="reference"]', "teste");
  await submit();
  expect(props.api.request).not.toHaveBeenCalled();
  await click(find("input[type=checkbox]"));
  await submit();
  expect(text()).toContain("Conexão falhou");
  await submit();
  expect(props.onChanged).toHaveBeenCalledOnce();
  const [path, { body }] = props.api.request.mock.calls.at(-1);
  expect(path).toBe("/links");
  expect(JSON.parse(body)).toEqual({
    companyId: "c1",
    employeeId: "emp",
    confirmed: true,
    category: Number(option),
    reference: "teste",
  });
  expect(find("input[type=checkbox]").checked).toBe(false);
});
it("registra apenas os perfis escolhidos após o aceite e não duplica a atualização", async () => {
  const props = settings();
  await render(<GrantSettings {...props} registration="11111111" />);
  const [sst, tox, , confirm] = all('input[type="checkbox"]');
  await click(sst);
  await click(confirm);
  expect(by("Salvar procuração").disabled).toBe(true);
  await click(tox);
  await change('[name="reference"]', "outorga");
  await change('[name="validFrom"]', "2026-01-01");
  await change('[name="validUntil"]', "2026-12-31");
  await submit();
  expect(text()).toContain("Conexão falhou");
  await submit();
  expect(text()).toContain("Procuração registrada");
  expect(JSON.parse(props.api.request.mock.calls[1][1].body)).toMatchObject({
    companyId: "c1",
    profiles: ["toxicology"],
    reference: "outorga",
    confirmed: true,
  });
  expect(props.onChanged).toHaveBeenCalledOnce();
});
it("bloqueia envio sem arquivo e remove a senha de teste após uma rejeição", async () => {
  const props = settings();
  await render(
    <CertificateSettings {...props} certificate={{ configured: false, vaultConfigured: true }} />
  );
  await click(find('input[type="checkbox"]'));
  await submit();
  expect(text()).toContain("40 KB");
  expect(props.api.request).not.toHaveBeenCalled();
  const pdf = new File(["synthetic"], "mock.p12");
  vi.stubGlobal(
    "FormData",
    class extends FormData {
      constructor(form) {
        super(form);
        this.set("file", pdf);
      }
    }
  );
  await change("[type=password]", "synthetic");
  await submit();
  expect(text()).toContain("Conexão falhou");
  expect(find("[type=password]").value).toBe("");
});
const draft = {
  documento: "ASO_INDIVIDUAL",
  cpfTrabalhador: "00000000191",
  tipoExame: "0",
  dataAso: "2026-01-10",
  resultadoAso: "1",
  medicoEmitente: { nome: "Teste fictício", crm: "000000", ufCrm: "SP" },
  exames: [],
  agentesNocivosRelacionados: ["01.01"],
  pendencias: ["Rever riscos"],
};
const pdf = () => new File(["%PDF-1.7"], "mock.pdf", { type: "application/pdf" });
it("recusa arquivos impróprios, lotes e vínculos incompatíveis no OCR", async () => {
  const onApply = vi.fn(() => {
    throw Error("CPF");
  });
  ocr
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ success: false, error: "ASO ilegível" })
    .mockResolvedValueOnce({ success: true, data: { documento: "LOTE" } })
    .mockResolvedValueOnce({ success: true, data: draft });
  await render(<AsoIngestForm companyId="c" onApply={onApply} />);
  await change("input", new File(["x"], "a.txt"));
  expect(text()).toContain("10 MiB");
  expect(ocr).not.toHaveBeenCalled();
  for (const message of ["interrompida", "ASO ilegível", "um único ASO"]) {
    await change("input", pdf());
    expect(text()).toContain(message);
  }
  await act(async () => {
    for (const name of ["dragover", "drop"]) {
      const e = Object.assign(new Event(name, { bubbles: true, cancelable: true }), {
        dataTransfer: { files: [pdf()] },
      });
      find("fieldset").dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
  });
  expect(text()).toContain("Rever riscos");
  await click(/Aplicar rascunho/);
  expect(text()).toContain("Confira o CPF");
});
it("edita o S-2220, mantém um exame mínimo e mostra pendências antes de salvar", async () => {
  const save = vi.fn();
  ocr.mockResolvedValueOnce({ success: true, data: draft });
  await render(
    <EventForm companyId="c1" employer={{ tpInsc: 1, registration: "00000001" }} onSave={save} />
  );
  await change('[aria-label^="Documento de origem"]', "Documento");
  await click(/Usar inscrição/);
  expect(all("input").some((n) => n.value === "00000001")).toBe(true);
  await click(/Adicionar avaliação/i);
  const remove = all('button[aria-label^="Remover"]');
  expect(remove).toHaveLength(2);
  await click(remove[1]);
  expect(find('button[aria-label^="Remover"]').disabled).toBe(true);
  await click(find("input[type=checkbox]"));
  await submit();
  expect(text(find("[role=alert]"))).toContain("Confira os dados");
  expect(save).not.toHaveBeenCalled();
  await click("Auditar evento");
  expect(text()).toContain("Confira os campos");
  await change("[type=file]", pdf());
  await click(/Aplicar rascunho/);
  expect(text()).toContain("Rascunho aplicado");
  const agents = find("input", by(/Agentes da Tabela/, "label"));
  expect(agents.value).toBe("01.01");
  await change(agents, "02.02");
  expect(agents.value).toBe("02.02");
});
it("mostra os erros da CAT com campos editáveis e grupos opcionais", async () => {
  await render(<EventForm onSave={vi.fn()} />);
  await change('[aria-label="Tipo de evento eSocial"]', "S2210");
  await change(find("textarea"), "Narrativa sintética");
  await change(find('input[type="date"]'), "2026-01-01");
  for (const checkbox of all("input[type=checkbox]")) await click(checkbox);
  await submit();
  expect(find("[role=alert] li")).toBeTruthy();
});
