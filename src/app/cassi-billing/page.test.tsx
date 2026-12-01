import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  toast: vi.fn(),
  token: vi.fn(),
  fetch: vi.fn(),
  session: {
    user: { uid: "cassi-a" } as { uid: string } | null,
    role: "ADMIN",
    companyId: "company-a",
    tenantId: "tenant-a",
    isUserLoading: false,
    userError: null as Error | null,
  },
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/firebase", () => ({ useUser: () => m.session }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));
import Page from "./page";
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  m.session = {
    user: { uid: "cassi-a" },
    role: "ADMIN",
    companyId: "company-a",
    tenantId: "tenant-a",
    isUserLoading: false,
    userError: null,
  };
  m.token.mockReset().mockResolvedValue("synthetic-token");
  m.toast.mockReset();
  m.fetch.mockReset();
  vi.stubGlobal("fetch", m.fetch);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  URL.createObjectURL = vi.fn().mockReturnValue("blob:synthetic-xml");
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  await view.cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function fillField(labelText: string, value: string) {
  const label = [...view.container.querySelectorAll("label")].find(
    (item) => item.textContent?.replace(/\s+/g, " ").trim() === labelText
  );
  const input = label?.querySelector("input") || label?.parentElement?.querySelector("input");
  expect(input, labelText).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function readyXml() {
  await readyGuide();
  await fillField("Regime de atendimento (código TISS)", "01");
  await fillField("Código do contratado solicitante", "123456");
  await fillField("Nome do contratado solicitante", "Unidade sintética");
  await fillField("Indicador de acidente (código TISS)", "0");
  expect(view.button("Baixar TISS XML").disabled).toBe(false);
}
const xmlResponse = () => ({ ok: true, blob: async () => new Blob(["<synthetic />"]) });
async function readyGuide() {
  await fillField("* Nº da Autorização / Senha", "123456");
  await fillField("* Nº Guia no Prestador", "TESTE-1");
  await fillField("Data da Autorização", "2026-11-01");
  await fillField("* Nº da Carteira (Participante)", "1234567890");
  await fillField("* Nome do Beneficiário", "Pessoa sintética");
  await fillField("* Nome do profissional solicitante", "Profissional sintético");
  await view.input('[placeholder="Número"]', "12345");
  await view.input('[placeholder="UF"]', "PR");
  await fillField("* Código CBO", "225125");
  await fillField("* Código CNES", "1234567");
  await fillField("* CNPJ / Código Operadora", "1234567");
  await view.click("10101012 (Consulta...)");
  await view.input('[aria-label="Data de execução de 10101012"]', "2026-11-02");
  expect(view.button("Copiar Script RPA").disabled).toBe(false);
}
it("does not turn sample beneficiaries or nonexisting attachments into an exportable guide", async () => {
  await view.render(<Page />);
  expect(view.container.textContent).not.toContain("MARCOS AURÉLIO DA SILVA");
  expect(view.container.textContent).not.toContain("laudo_medico_ocupacional.pdf");
  for (const label of ["Baixar TISS XML", "Copiar Script RPA", "Copiar Bookmarklet"])
    expect(view.button(label).disabled).toBe(true);
});
it.each(["0", "1.5", ""])(
  "does not silently turn quantity %s into a billable integer",
  async (value) => {
    await view.render(<Page />);
    await readyGuide();
    await view.input('tbody input[type="number"]', value);
    expect(
      view.container.querySelector<HTMLInputElement>('tbody input[type="number"]')!.value
    ).toBe(value);
    expect(view.button("Copiar Script RPA").disabled).toBe(true);
    expect(view.container.textContent).toContain("Confira as quantidades e os valores");
  }
);
it.each(["", "1.005", "-1"])("keeps invalid unit price %s out of exports", async (value) => {
  await view.render(<Page />);
  await readyGuide();
  await view.input('[aria-label="Valor unitário de 10101012"]', value);
  expect(view.button("Copiar Script RPA").disabled).toBe(true);
  expect(view.container.textContent).toContain("Confira as quantidades e os valores");
});
it("rejects quantities outside the safe integer range even when the unit price is zero", async () => {
  await view.render(<Page />);
  await readyGuide();
  await view.input('[aria-label="Valor unitário de 10101012"]', "0");
  await view.input('[aria-label="Quantidade de 10101012"]', "9007199254740992");
  expect(view.button("Copiar Script RPA").disabled).toBe(true);
  expect(view.container.textContent).toContain("Confira as quantidades e os valores");
});
it("requires the professional CBO before preparing a guide", async () => {
  await view.render(<Page />);
  await readyGuide();
  await fillField("* Código CBO", "");
  expect(view.button("Copiar Script RPA").disabled).toBe(true);
});
it("allows corrected quantities and keeps cent totals consistent, including an explicit zero price", async () => {
  await view.render(<Page />);
  await readyGuide();
  await view.input('[aria-label="Quantidade de 10101012"]', "");
  await view.input('[aria-label="Valor unitário de 10101012"]', "0.29");
  expect(view.button("Copiar Script RPA").disabled).toBe(true);
  await view.input('[aria-label="Quantidade de 10101012"]', "3");
  expect(view.button("Copiar Script RPA").disabled).toBe(false);
  expect(view.container.querySelector("tbody")!.textContent).toContain("R$ 0.87");
  expect(view.container.textContent).not.toContain("Confira as quantidades e os valores");
  await view.input('[aria-label="Valor unitário de 10101012"]', "0");
  expect(view.button("Copiar Script RPA").disabled).toBe(false);
  expect(view.container.querySelector("tbody")!.textContent).toContain("R$ 0.00");
});
it("keeps procedures independent when they are added in the same millisecond", async () => {
  vi.spyOn(Date, "now").mockReturnValue(123456789);
  try {
    await view.render(<Page />);
    await view.click("10101012 (Consulta...)");
    await view.click("10101020 (Consulta...)");
    await view.input('[aria-label="Data de execução de 10101012"]', "2026-11-02");
    expect(
      view.container.querySelector<HTMLInputElement>('[aria-label="Data de execução de 10101020"]')!
        .value
    ).toBe("");
  } finally {
    vi.restoreAllMocks();
  }
});

it.each(["user", "role", "companyId", "tenantId"] as const)(
  "clears beneficiary drafts when the %s context changes",
  async (field) => {
    await view.render(<Page />);
    await readyGuide();
    if (field === "user") m.session.user = { uid: "cassi-b" };
    else m.session[field] = "different-context";
    await view.render(<Page />);
    expect(view.container.querySelector('input[value="Pessoa sintética"]')).toBeNull();
    expect(view.button("Copiar Script RPA").disabled).toBe(true);
  }
);

it("does not submit a guide after its session changes while the token is pending", async () => {
  await view.render(<Page />);
  await readyXml();
  const token = deferred<string>();
  m.token.mockReturnValueOnce(token.promise);
  await view.click("Baixar TISS XML");
  m.session.user = { uid: "cassi-b" };
  await view.render(<Page />);
  await act(async () => token.resolve("old-token"));
  expect(m.fetch).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("discards a late XML download after the tenant changes", async () => {
  await view.render(<Page />);
  await readyXml();
  const response = deferred<ReturnType<typeof xmlResponse>>();
  m.fetch.mockReturnValueOnce(response.promise);
  await view.click("Baixar TISS XML");
  m.session.tenantId = "tenant-b";
  await view.render(<Page />);
  await act(async () => response.resolve(xmlResponse()));
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(m.toast).not.toHaveBeenCalledWith(
    expect.objectContaining({ title: "XML TISS validado e pronto para download" })
  );
});

it("invalidates an XML in flight when the beneficiary is edited and allows a fresh export", async () => {
  await view.render(<Page />);
  await readyXml();
  const response = deferred<ReturnType<typeof xmlResponse>>();
  m.fetch.mockReturnValueOnce(response.promise);
  await view.click("Baixar TISS XML");
  const signal = m.fetch.mock.calls[0][1].signal as AbortSignal;
  await fillField("* Nome do Beneficiário", "Outro beneficiário sintético");
  await act(async () => response.resolve(xmlResponse()));
  expect(signal.aborted).toBe(true);
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(view.button("Baixar TISS XML").disabled).toBe(false);
  m.fetch.mockResolvedValueOnce(xmlResponse());
  await view.click("Baixar TISS XML");
  expect(JSON.parse(m.fetch.mock.calls[1][1].body).guide.beneficiaryName).toBe(
    "Outro beneficiário sintético"
  );
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});

it("locks XML exports synchronously against repeated clicks", async () => {
  await view.render(<Page />);
  await readyXml();
  const response = deferred<ReturnType<typeof xmlResponse>>();
  m.fetch.mockReturnValue(response.promise);
  await act(async () => {
    const button = view.button("Baixar TISS XML");
    button.click();
    button.click();
  });
  expect(m.fetch).toHaveBeenCalledTimes(1);
  await act(async () => response.resolve(xmlResponse()));
});

it("recovers from an unresolved token without dispatching a late request", async () => {
  await view.render(<Page />);
  await readyXml();
  const token = deferred<string>();
  m.token.mockReturnValueOnce(token.promise);
  vi.useFakeTimers();
  await view.click("Baixar TISS XML");
  await act(async () => vi.advanceTimersByTimeAsync(45001));
  expect(view.button("Baixar TISS XML").disabled).toBe(false);
  expect(m.toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "XML não exportado",
      description: expect.stringContaining("Tempo limite"),
    })
  );
  await act(async () => token.resolve("expired-request"));
  expect(m.fetch).not.toHaveBeenCalled();
});
