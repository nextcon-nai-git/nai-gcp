import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";
import { AsoIngestForm } from "./aso-ingest-form";
import type { AsoDraft } from "@/lib/genkit/aso-draft";

const m = vi.hoisted(() => {
  const token = vi.fn();
  return {
    token,
    read: vi.fn(),
    apply: vi.fn(),
    session: {
      user: { uid: "ocr-a", getIdToken: token },
      role: "ADMIN",
      companyId: "company-a",
      tenantId: "tenant-a",
      servedCompanies: ["TESTE"],
      isUserLoading: false,
      userError: null,
    },
  };
});
vi.mock("@/firebase", () => ({ useUser: () => m.session }));
vi.mock("@/app/actions/ocr-aso", () => ({ processAsoPdfAction: m.read }));
const draft: AsoDraft = {
  documento: "ASO_INDIVIDUAL",
  cpfTrabalhador: "00000000191",
  tipoExame: "0",
  dataAso: "2026-01-10",
  resultadoAso: "1",
  medicoEmitente: { nome: "Médico sintético", crm: "000000", ufCrm: "SP" },
  exames: [],
  agentesNocivosRelacionados: [],
  pendencias: [],
};
let v = ui();
beforeEach(() => {
  v = ui();
  m.read.mockReset().mockResolvedValue({ success: true, data: draft });
  m.token.mockReset().mockResolvedValue("synthetic-token");
  m.apply.mockReset();
  m.session.user = { uid: "ocr-a", getIdToken: m.token };
  m.session.role = "ADMIN";
  m.session.companyId = "company-a";
  m.session.tenantId = "tenant-a";
  m.session.servedCompanies = ["TESTE"];
});
afterEach(async () => v.cleanup());
async function upload(name = "aso-sintetico.pdf") {
  const input = v.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File(["%PDF-1.7 synthetic"], name, { type: "application/pdf" })],
  });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}

it("permite revisar e aplicar o rascunho sintético obtido no contexto atual", async () => {
  await v.render(<AsoIngestForm companyId="TESTE" onApply={m.apply} />);
  await upload();
  expect(m.read).toHaveBeenCalledWith("synthetic-token", "TESTE", expect.any(FormData));
  expect(v.container.textContent).toContain(draft.cpfTrabalhador);
  expect(m.apply).not.toHaveBeenCalled();
  await v.click("Aplicar rascunho para revisão");
  expect(m.apply).toHaveBeenCalledWith(draft);
});

it.each(["company", "user", "role", "companyId", "tenantId", "servedCompanies", "disabled"])(
  "não envia o ASO quando o contexto %s muda durante o token",
  async (context) => {
    const token = deferred<string>();
    m.token.mockReturnValue(token.promise);
    await v.render(<AsoIngestForm companyId="TESTE" onApply={m.apply} />);
    await upload();
    if (context === "user") m.session.user = { uid: "ocr-b", getIdToken: m.token };
    if (context === "role") m.session.role = "CLIENTE";
    if (context === "companyId") m.session.companyId = "company-b";
    if (context === "tenantId") m.session.tenantId = "tenant-b";
    if (context === "servedCompanies") m.session.servedCompanies = [];
    await v.render(
      <AsoIngestForm
        companyId={context === "company" ? "OUTRA" : "TESTE"}
        onApply={m.apply}
        disabled={context === "disabled"}
      />
    );
    await act(async () => token.resolve("synthetic-token"));
    expect(m.read).not.toHaveBeenCalled();
    expect(m.apply).not.toHaveBeenCalled();
    expect(v.container.textContent).not.toContain(draft.cpfTrabalhador);
  }
);

it("não envia um arquivo abandonado ao selecionar outro durante o token", async () => {
  const firstToken = deferred<string>();
  m.token.mockReturnValueOnce(firstToken.promise);
  await v.render(<AsoIngestForm companyId="TESTE" onApply={m.apply} />);
  await upload("antigo.pdf");
  await upload("atual.pdf");
  expect(m.read).toHaveBeenCalledTimes(1);
  expect((m.read.mock.calls[0][2] as FormData).get("asoFile")).toMatchObject({ name: "atual.pdf" });
  await act(async () => firstToken.resolve("synthetic-token"));
  expect(m.read).toHaveBeenCalledTimes(1);
});

it.each(["tenantId", "servedCompanies"])(
  "descarta a extração atrasada após mudança de %s",
  async (context) => {
    const pending = deferred<{ success: boolean; data: AsoDraft }>();
    m.read.mockReturnValueOnce(pending.promise);
    await v.render(<AsoIngestForm companyId="TESTE" onApply={m.apply} />);
    await upload();
    if (context === "tenantId") m.session.tenantId = "tenant-b";
    else m.session.servedCompanies = [];
    await v.render(<AsoIngestForm companyId="TESTE" onApply={m.apply} />);
    await act(async () => pending.resolve({ success: true, data: draft }));
    expect(v.container.textContent).not.toContain(draft.cpfTrabalhador);
    expect(m.apply).not.toHaveBeenCalled();
  }
);

it("remove o rascunho extraído quando a carteira perde a empresa", async () => {
  await v.render(<AsoIngestForm companyId="TESTE" onApply={m.apply} />);
  await upload();
  expect(v.container.textContent).toContain(draft.cpfTrabalhador);
  m.session.servedCompanies = [];
  await v.render(<AsoIngestForm companyId="TESTE" onApply={m.apply} />);
  expect(v.container.textContent).not.toContain(draft.cpfTrabalhador);
  expect(m.apply).not.toHaveBeenCalled();
});
