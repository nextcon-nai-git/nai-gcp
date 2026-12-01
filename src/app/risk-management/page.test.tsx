import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  scope: "a",
  params: "",
  profile: { role: "ADMIN", companyId: "a" },
  data: [] as Record<string, unknown>[],
  error: null as Error | null,
  add: vi.fn(),
  remove: vi.fn(),
  toast: vi.fn(),
  imported: { data: [] as Record<string, unknown>[], loading: false, error: null },
  query: vi.fn(),
}));
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: "user" }, role: m.profile.role, companyId: m.profile.companyId }),
  useFirestore: () => db,
  useMemoFirebase: (f: () => unknown) => f(),
  useDoc: () => ({ data: m.profile, isLoading: false }),
  useCollection: (q: unknown) => {
    m.query(q);
    return { data: m.data, isLoading: false, error: m.error };
  },
}));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: m.scope }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(m.params) }));
vi.mock("@/hooks/use-pgr-workspace", () => ({ usePgrCollection: () => m.imported }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...v: string[]) => v.join("/"),
  doc: (_db: unknown, ...v: string[]) => v.join("/"),
  serverTimestamp: () => "server-time",
  addDoc: m.add,
  deleteDoc: m.remove,
}));
import Page from "./page";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.scope = "a";
  m.params = "";
  m.profile = { role: "ADMIN", companyId: "a" };
  m.error = null;
  m.data = [
    {
      id: "low",
      hazard: "Perigo menor",
      category: "acidente",
      probability: 1,
      severity: 1,
      status: "controlled",
    },
    {
      id: "high",
      hazard: "Perigo prioritário",
      category: "fisico",
      probability: 5,
      severity: 5,
      status: "identified",
      ghe: "Produção",
      source: "Fonte",
      exposedPeople: 2,
    },
  ];
  m.imported = { data: [], loading: false, error: null };
  m.add.mockReset().mockResolvedValue({ id: "new" });
  m.remove.mockReset().mockResolvedValue(undefined);
  m.toast.mockReset();
  m.query.mockReset();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(async () => {
  await v.cleanup();
  vi.unstubAllGlobals();
});
function field(labelText: string) {
  const label = [...document.querySelectorAll("label")].find((item) =>
    item.textContent?.trim().startsWith(labelText)
  );
  expect(label?.control, `Controle associado a ${labelText}`).toBeTruthy();
  return label!.control!;
}
async function fillField(labelText: string, value: string) {
  await v.input(`#${field(labelText).id}`, value);
}
const settleFocus = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
async function key(value: string) {
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })
    );
  });
  await settleFocus();
}
async function fill() {
  await v.click("Registrar risco");
  await fillField("Perigo ou agente", "Perigo informado");
  await fillField("Fonte ou circunstância", "Fonte informada");
  await fillField("Setor / GHE", "GHE teste");
  await fillField("Responsável", "Responsável");
  await fillField("Prazo da ação", "2026-12-01");
  await fillField("Controles existentes", "Medidas para revisão técnica");
}
describe("risk inventory workflows", () => {
  it("retains a labeled category after Escape and restores focus before reopening the real dialog", async () => {
    await v.render(<Page />);
    const trigger = v.button("Registrar risco");
    await fill();
    const category = field("Categoria");
    await act(async () => category.focus());
    // JSDOM does not implement a native select's OS-level keyboard interaction;
    // exercise its change event and the real dialog's Escape/focus lifecycle.
    await fillField("Categoria", "fisico");
    await fillField("Pessoas expostas", "3");
    await fillField("Probabilidade", "4");
    await fillField("Severidade", "2");
    expect(document.activeElement === category).toBe(true);
    await key("Escape");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement === trigger).toBe(true);
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(m.add).not.toHaveBeenCalled();
    await v.click("Registrar risco");
    expect((field("Categoria") as HTMLSelectElement).value).toBe("fisico");
    await v.submit();
    expect(m.add).toHaveBeenCalledWith(
      "companies/a/risks",
      expect.objectContaining({
        category: "fisico",
        hazard: "Perigo informado",
        controls: "Medidas para revisão técnica",
        exposedPeople: 3,
        probability: 4,
        severity: 2,
      })
    );
  });
  it("sorts documented risks by score and displays actual exposure", async () => {
    await v.render(<Page />);
    const rows = [...v.container.querySelectorAll("tbody tr")];
    expect(rows[0].textContent).toContain("Perigo prioritário");
    expect(rows[1].textContent).toContain("Perigo menor");
    expect(v.container.textContent).toContain("1 crítico(s)");
    expect(m.query).toHaveBeenCalledWith("companies/a/risks");
  });
  it("distinguishes query failure from an empty inventory", async () => {
    m.error = Error("unavailable");
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Inventário indisponível");
    m.error = null;
    m.data = [];
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Nenhum risco registrado");
  });
  it("uses imported PGR source without querying the legacy collection", async () => {
    m.params = "source=pgr&company=a";
    m.imported.data = [{ id: "pgr", hazard: "Do PGR", category: "fisico", status: "identified" }];
    await v.render(<Page />);
    expect(m.query).toHaveBeenLastCalledWith(null);
    expect(v.container.textContent).toContain("Do PGR");
    expect(v.container.textContent).not.toContain("Perigo menor");
  });
  it("requires responsible, source, group and deadline before saving", async () => {
    await v.render(<Page />);
    await v.click("Registrar risco");
    await v.submit();
    expect(m.add).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Preencha os campos obrigatórios" })
    );
  });
  it("waits for confirmed save and includes actor, scope and controls", async () => {
    await v.render(<Page />);
    await fill();
    const p = deferred<unknown>();
    m.add.mockReturnValueOnce(p.promise);
    await v.submit();
    expect(m.toast).not.toHaveBeenCalled();
    expect(m.add.mock.lastCall).toEqual([
      "companies/a/risks",
      expect.objectContaining({
        companyId: "a",
        createdBy: "user",
        hazard: "Perigo informado",
        controls: "Medidas para revisão técnica",
      }),
    ]);
    await act(async () => p.resolve({ id: "new" }));
    expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Risco registrado" }));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("retains the draft after a failed write", async () => {
    await v.render(<Page />);
    await fill();
    m.add.mockRejectedValueOnce(Error("denied"));
    await v.submit();
    expect(
      document.querySelector<HTMLInputElement>('input[placeholder="Ex.: ruído contínuo"]')?.value
    ).toBe("Perigo informado");
    expect(m.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Não foi possível salvar" })
    );
  });
  it("awaits delete response and preserves errors", async () => {
    await v.render(<Page />);
    m.remove.mockRejectedValueOnce(Error("denied"));
    await v.click("Excluir Perigo menor");
    expect(m.remove).not.toHaveBeenCalled();
    await v.click("Confirmar exclusão");
    expect(m.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Não foi possível remover" })
    );
    await v.click("Confirmar exclusão");
    expect(m.remove).toHaveBeenCalledWith("companies/a/risks/low");
    expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Risco removido" }));
  });
  it("does not offer delete controls for a reader", async () => {
    m.profile.role = "AUDITOR";
    await v.render(<Page />);
    expect(v.button("Excluir Perigo menor").disabled).toBe(true);
  });
  it("does not offer legacy deletion from the consolidated PGR view", async () => {
    m.params = "source=pgr&company=a";
    m.imported.data = [
      { id: "manual", hazard: "Risco consolidado", category: "fisico", status: "identified" },
    ];
    await v.render(<Page />);
    expect(v.button("Excluir Risco consolidado").disabled).toBe(true);
  });
  it("rejects an empty risk score even when HTML validation is bypassed", async () => {
    await v.render(<Page />);
    await fill();
    await v.input('input[type="number"][max="5"]', "");
    await v.submit();
    expect(m.add).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Confira a avaliação do risco" })
    );
  });
  it("does not duplicate a pending save and freezes the submitted draft", async () => {
    await v.render(<Page />);
    await fill();
    const pending = deferred<unknown>();
    m.add.mockReturnValue(pending.promise);
    await v.submit();
    await v.submit();
    expect(m.add).toHaveBeenCalledOnce();
    expect(document.querySelector("fieldset")?.disabled).toBe(true);
    await v.click("Close");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => pending.resolve({ id: "ok" }));
  });
  it("discards the form and late receipt when the company changes", async () => {
    await v.render(<Page />);
    await fill();
    const pending = deferred<unknown>();
    m.add.mockReturnValue(pending.promise);
    await v.submit();
    m.scope = "b";
    await v.render(<Page />);
    await act(async () => pending.resolve({ id: "ok" }));
    expect(m.toast).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("cancels a delete without sending a write", async () => {
    await v.render(<Page />);
    await v.click("Excluir Perigo menor");
    expect(m.remove).not.toHaveBeenCalled();
    await v.click("Cancelar exclusão");
    expect(m.remove).not.toHaveBeenCalled();
  });
  it("prevents duplicate deletes and ignores receipts in another scope", async () => {
    await v.render(<Page />);
    const pending = deferred<void>();
    m.remove.mockReturnValue(pending.promise);
    await v.click("Excluir Perigo menor");
    await v.click("Confirmar exclusão");
    await v.click("Confirmar exclusão");
    expect(m.remove).toHaveBeenCalledOnce();
    m.scope = "b";
    await v.render(<Page />);
    await act(async () => pending.resolve());
    expect(m.toast).not.toHaveBeenCalled();
  });
});
