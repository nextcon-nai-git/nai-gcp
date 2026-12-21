import React from "react";
import { it, vi, expect } from "vitest";
import { all, setupTestDom, draw, input, click, find, reply } from "./ui-fixtures";
import Cassi from "../app/cassi-billing/page";
const toast = vi.hoisted(() => vi.fn());
vi.mock("../firebase", () => ({ useUser: () => ({ user: { uid: "a" }, role: "ADMIN" }) }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "stub" }));
vi.mock("../components/ui/select", async () => (await import("./ui-fixtures")).selectControls());
vi.mock("../lib/real-data", () => ({
  REAL_PROVIDERS: ["Fisioterapeuta", "Psicóloga", "Enfermeira", "Médica"].map(
    (profession, index) => ({
      id: "p" + index,
      name: "Teste " + index,
      profession,
      councilNumber: "CRM 123",
      ufCouncil: "PR",
    })
  ),
}));
setupTestDom();
const field = (name) =>
  find("label", name).querySelector("input") ||
  find("label", name).parentElement.querySelector("input");
const pick = (value) =>
  input(
    all("select").find((s) => Array.from(s.options).some((o) => o.value === value)),
    value
  );
it("uses the provider profession for the CBO and removes just the chosen procedure", async () => {
  await draw(<Cassi />);
  for (const [index, cbo] of ["223605", "251510", "223505", "225125"].entries()) {
    await pick("p" + index);
    expect(field("* Código CBO").value).toBe(cbo);
  }
  await pick("INTERNACAO");
  await pick("SP_SADT");
  await pick("2");
  await click(document.querySelector("[type=checkbox]"));
  await input(field("Validade da Senha"), "2026-11-11");
  await input('[placeholder="700000000000000"]', "700000000000000");
  await input('[placeholder^="Ex: Z10"]', "Z10.0");
  await input('[placeholder^="Ex: F41"]', "F41.1");
  await click("10101012 (Consulta...)");
  await click("10101012 (Consulta...)");
  const qty = all("input[aria-label^=Quantidade]");
  await input(qty[0], "2");
  expect(qty[1].value).toBe("1");
  await click(qty[1].closest("tr").querySelector("button"));
  expect(all("input[aria-label^=Quantidade]").map((q) => q.value)).toEqual(["2"]);
});
it("handles clipboard denial, prepares independent copies, and rejects invalid XML without downloading it", async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(Error("denied"))
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(Error("denied"))
    .mockResolvedValueOnce();
  const prior = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        json: async () => {
          throw new Error("Bad response");
        },
      })
      .mockResolvedValue(reply({ error: "XML incorreto" }, false))
  );
  try {
    await draw(<Cassi />);
    await pick("p3");
    const fields = {
      "* Nº da Autorização / Senha": "123456",
      "* Nº Guia no Prestador": "TESTE-1",
      "Data da Autorização": "2026-11-01",
      "* Nº da Carteira (Participante)": "1234567890",
      "* Nome do Beneficiário": "Pessoa sintética",
      "* Código CNES": "1234567",
      "* CNPJ / Código Operadora": "1234567",
      "Regime de atendimento (código TISS)": "01",
      "Código do contratado solicitante": "123456",
      "Nome do contratado solicitante": "Unidade teste",
      "Indicador de acidente (código TISS)": "0",
    };
    for (const [name, v] of Object.entries(fields)) await input(field(name), v);
    await click("10101012 (Consulta...)");
    await input('[aria-label="Data de execução de 10101012"]', "2026-11-02");
    for (const label of ["Copiar Script RPA", "Copiar Bookmarklet"]) {
      await click(label);
      expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "destructive" }));
      await click(label);
    }
    expect(writeText).toHaveBeenCalledTimes(4);
    expect(writeText.mock.calls[3][0]).toBe(
      "javascript:" + encodeURIComponent(writeText.mock.calls[1][0])
    );
    for (const description of ["Falha na validação do XML.", "XML incorreto"]) {
      await click("Baixar TISS XML");
      expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ variant: "destructive", description })
      );
    }
  } finally {
    if (prior) Object.defineProperty(navigator, "clipboard", prior);
    else delete navigator.clipboard;
  }
});
