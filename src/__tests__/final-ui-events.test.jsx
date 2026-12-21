import { expect, it, vi } from "vitest";
import { all, click, render, submit, text, change } from "./modules-dom";
import { EventForm } from "../components/esocial/event-form";
import { EsocialEventInputSchema } from "../lib/esocial-events";
vi.mock("../app/actions/ocr-aso", () => ({ processAsoPdfAction: vi.fn() }));
vi.mock("../app/actions/audit-s2220", () => ({ executeS2220AuditAction: vi.fn() }));
vi.mock("../firebase", () => ({ useUser: () => ({ user: null }) }));
// An alternate form layout exercises declarative defaults without changing the event schema.
vi.mock("../lib/esocial-events", async (original) => {
  const actual = await original();
  const form = actual.ESOCIAL_EVENT_FORMS.S2220;
  const additionalFields = [
    {
      name: "aso",
      type: "group",
      label: "Atestado",
      fields: [
        {
          name: "medico",
          type: "group",
          label: "Médico",
          required: true,
          fields: [
            { name: "nmMed", type: "text", label: "Nome", defaultValue: "Médico de teste" },
            { name: "nrCrm", type: "text", label: "CRM", defaultValue: "000000" },
            { name: "ufCrm", type: "text", label: "UF", defaultValue: "SP" },
          ],
        },
        { name: "dtAso", type: "date", label: "Data", defaultValue: "2026-01-10" },
        { name: "tpAso", type: "number", label: "Tipo de exame", defaultValue: 0 },
        {
          name: "exames",
          type: "array",
          label: "Avaliações",
          minItems: 2,
          required: true,
          fields: [
            { name: "dtExm", type: "date", label: "Data da avaliação", defaultValue: "2026-01-10" },
            { name: "procRealizado", type: "text", label: "Procedimento", defaultValue: "0295" },
          ],
        },
      ],
    },
  ];
  return {
    ...actual,
    ESOCIAL_EVENT_FORMS: {
      ...actual.ESOCIAL_EVENT_FORMS,
      S2220: { ...form, sections: [{ title: "ASO", fields: additionalFields }] },
    },
  };
});
const base = {
  eventType: "S2220",
  ideEvento: { tpAmb: 2, indRetif: 1 },
  ideEmpregador: { tpInsc: 1, nrInsc: "00000001" },
  ideVinculo: { cpfTrab: "00000000191", matricula: "FICTICIA-001" },
};
it("monta grupos e itens obrigatórios independentes, inclusive o valor numérico zero", async () => {
  const save = vi.fn();
  await render(<EventForm initialPayload={base} onSave={save} />);
  await click(document.querySelector("input[type=checkbox]"));
  const dates = all("input[type=date]");
  expect(dates.map((el) => el.value)).toEqual(["2026-01-10", "2026-01-10", "2026-01-10"]);
  await change(dates[1], "2026-01-09");
  await submit();
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      aso: expect.objectContaining({
        tpAso: 0,
        medico: { nmMed: "Médico de teste", nrCrm: "000000", ufCrm: "SP" },
        exames: [
          { dtExm: "2026-01-09", procRealizado: "0295" },
          { dtExm: "2026-01-10", procRealizado: "0295" },
        ],
      }),
    }),
    ""
  );
});
it("atribui à seção do evento o erro de validação que não corresponde a um campo", async () => {
  const save = vi.fn();
  await render(<EventForm initialPayload={{ ...base, ideEmpregador: {} }} onSave={save} />);
  await submit();
  expect(text()).toContain("Dados do evento");
  expect(save).not.toHaveBeenCalled();
});
it("omite a lista opcional vazia de documentos do EPI antes de validar o S-2240", async () => {
  const parse = vi.spyOn(EsocialEventInputSchema, "safeParse");
  const original = {
    eventType: "S2240",
    infoExpRisco: { agNoc: [{ epcEpi: { utilizEPI: 1, epi: [] } }] },
  };
  await render(<EventForm initialPayload={original} onSave={vi.fn()} />);
  await submit();
  expect(parse.mock.calls[0][0].infoExpRisco.agNoc[0].epcEpi).toEqual({ utilizEPI: 1 });
  expect(original.infoExpRisco.agNoc[0].epcEpi.epi).toEqual([]);
});
