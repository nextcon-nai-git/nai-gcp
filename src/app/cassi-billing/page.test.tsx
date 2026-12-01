import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
import Page from "./page";
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
});
afterEach(async () => view.cleanup());
async function fillField(labelText: string, value: string) {
  const label = [...view.container.querySelectorAll("label")].find(
    (item) => item.textContent?.replace(/\s+/g, " ").trim() === labelText
  );
  const input = label?.parentElement?.querySelector("input");
  expect(input, labelText).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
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
