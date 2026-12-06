import { expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";
import { OmieConnectorsWorkspace } from "./omie-connectors-workspace";

const session = vi.hoisted(() => ({
  user: { uid: "admin", getIdToken: async () => "test" },
  role: "ADMIN",
}));
vi.mock("@/firebase", () => ({ useUser: () => session }));

it("preserva a emissão e exige a data de registro na prévia da cobrança entre competências", async () => {
  const view = ui();
  const title = {
    id: "a",
    kind: "receivable",
    party: "Cliente teste",
    description: "Serviço",
    amountCents: 1000,
    dueDate: "2026-11-01",
    competence: "2026-09",
    issuedOn: "2026-10-02",
    externalReference: "",
  };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        suppliers: [],
        titles: [title, { ...title, id: "b", competence: "2026-10" }],
        exports: [],
      })
    )
    .mockResolvedValueOnce(
      Response.json({ company: "Empresa de teste", payload: {}, hash: "hash", selection: {} })
    );
  vi.stubGlobal("fetch", fetcher);
  try {
    await view.render(<OmieConnectorsWorkspace />);
    await view.click("Atualizar painel");
    await view.input("form select:not([name])", "receivable");
    await view.input('[name="sourceId"]', "a");
    const emission = view.container.querySelector<HTMLInputElement>('[name="issueDate"]')!;
    const registration = view.container.querySelector<HTMLInputElement>(
      '[name="registrationDate"]'
    )!;
    expect(emission.readOnly).toBe(true);
    expect(emission.value).toBe("2026-10-02");
    expect(registration.required).toBe(true);
    expect(registration.value).toBe("");
    for (const [name, value] of Object.entries({
      partyCode: "12",
      categoryCode: "C",
      accountCode: "34",
      registrationDate: "2026-09-30",
    }))
      await view.input('[name="' + name + '"]', value);
    await view.submit();
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({
      action: "preview",
      data: {
        kind: "receivable",
        sourceId: "a",
        issueDate: "2026-10-02",
        registrationDate: "2026-09-30",
      },
    });
    expect(view.container.textContent).toContain("Conferir envio para Empresa de teste");
    await view.input('[name="sourceId"]', "b");
    expect(view.container.querySelector('[name="registrationDate"]')).toBeNull();
    expect(view.container.textContent).not.toContain("Conferir envio para Empresa de teste");
  } finally {
    await view.cleanup();
    vi.unstubAllGlobals();
  }
});
