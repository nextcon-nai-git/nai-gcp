import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { additionalStaffShortcuts } from "@/lib/navigation";
import { ui } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({ push: vi.fn(), setClient: vi.fn(), close: vi.fn(), global: false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ setActiveClientId: m.setClient, isGlobalStaff: m.global }),
}));
import { GlobalCommandPalette } from "./global-command-palette";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.push.mockReset();
  m.close.mockReset();
  m.setClient.mockReset();
  m.global = false;
});
afterEach(async () => {
  await v.cleanup();
});
const key = async (k: string) =>
  act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
describe("global command navigation", () => {
  it.each([
    ["GRUPO_AVP", false, "/clients/grupo-avp"],
    ["grupo_avp", false, "/clients/grupo-avp"],
    ["CASSI_MATRIZ", false, "/clients/cassi"],
    ["cassi_matriz", false, "/clients/cassi"],
    ["BRITANIA_JOINVILLE", true, "/clients/grupo-britania"],
    ["BRITANIA_JOINVILLE", false, "/clients/BRITANIA_JOINVILLE"],
    ["unit / test", false, "/clients/unit%20%2F%20test"],
  ] as const)(
    "routes directory company %s with global=%s consistently with the header",
    async (id, global, path) => {
      m.global = global;
      await v.render(
        <GlobalCommandPalette
          open
          onOpenChange={m.close}
          companies={[{ id, name: "Unidade sintética exclusiva" }]}
        />
      );
      await v.input('input[placeholder^="O que"]', "Unidade sintética exclusiva");
      await key("Enter");
      expect(m.setClient).toHaveBeenCalledOnce();
      expect(m.setClient).toHaveBeenCalledWith(id);
      expect(m.push).toHaveBeenCalledWith(path);
    }
  );
  it("finds authenticated directory companies beyond the first fifteen and opens the client", async () => {
    const companies = Array.from({ length: 18 }, (_, i) => ({
      id: `unit-${i}`,
      name: `Cliente sintético ${i}`,
      cnpj: `0000000000${String(i).padStart(4, "0")}`,
    }));
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} companies={companies} />);
    await v.input('input[placeholder^="O que"]', companies[17].cnpj);
    expect(document.body.textContent).toContain("Cliente sintético 17");
    await key("Enter");
    expect(m.setClient).toHaveBeenCalledWith("unit-17");
    expect(m.push).toHaveBeenCalledWith("/clients/unit-17");
  });
  it("removes a previous directory immediately and searches the new scope", async () => {
    await v.render(
      <GlobalCommandPalette
        open
        onOpenChange={m.close}
        companies={[
          { id: "a", name: "Cliente troca A" },
          { id: "b", name: "Cliente troca B" },
        ]}
      />
    );
    await v.input('input[placeholder^="O que"]', "Cliente troca");
    await key("ArrowDown");
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} companies={[]} />);
    expect(document.body.textContent).not.toContain("Cliente troca A");
    expect(document.body.textContent).not.toContain("Cliente troca B");
    await key("Enter");
    expect(m.setClient).not.toHaveBeenCalled();
    await v.render(
      <GlobalCommandPalette
        open
        onOpenChange={m.close}
        companies={[{ id: "c", name: "Cliente troca C" }]}
      />
    );
    await key("Enter");
    expect(m.setClient).toHaveBeenCalledWith("c");
    expect(m.push).toHaveBeenCalledWith("/clients/c");
  });
  it("searches by name and navigates the selected action", async () => {
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    await v.input('input[placeholder^="O que"]', "NAI importa");
    await key("Enter");
    expect(m.push).toHaveBeenCalledWith("/nai-importa");
    expect(m.close).toHaveBeenCalledWith(false);
  });
  it("supports keyboard wrapping and modules", async () => {
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    await v.input('input[placeholder^="O que"]', "Unidades & Clientes");
    await key("ArrowUp");
    await key("ArrowDown");
    await key("Enter");
    expect(m.push).toHaveBeenCalledWith("/clients");
  });
  it("does not navigate on empty results and resets selection after clearing", async () => {
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    await v.input('input[placeholder^="O que"]', "zz-inexistente");
    await key("ArrowUp");
    await key("Enter");
    expect(m.push).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Nenhum resultado");
    await v.click("Limpar");
    await key("Enter");
    expect(m.push).toHaveBeenCalledWith("/health-control");
  });
  it.each([
    ["sao jose", "00.000.000/0000-17"],
    ["razao sao", "00.000.000/0000-17"],
    ["nome fantasia", "00.000.000/0000-17"],
    ["00000000000017", "00.000.000/0000-17"],
    ["00.000.000/0000-17", "00000000000017"],
  ])("encontra a unidade por %s sem confundir o rótulo e a razão social", async (query, cnpj) => {
    const company = {
      id: "unit",
      name: "Nome fantasia",
      razaoSocial: "Razão Sintética",
      displayName: "Loja",
      city: "São José",
      cnpj,
    };
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} companies={[company]} />);
    await v.input('input[role="combobox"]', query);
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain(
      "Loja"
    );
    await key("Enter");
    expect(m.setClient).toHaveBeenCalledWith("unit");
  });
  it("mantém o item ativo visível para tecnologia assistiva e não sequestra Enter dos botões", async () => {
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    await v.input('input[role="combobox"]', "ASO");
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const previous = input.getAttribute("aria-activedescendant");
    await key("ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).not.toBe(previous);
    expect(input.getAttribute("aria-activedescendant")).toBe(
      document.querySelector('[role="option"][aria-selected="true"]')!.id
    );
    const clear = v.button("Limpar");
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      clear.focus();
      clear.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(m.push).not.toHaveBeenCalled();
    await v.click("Limpar");
    expect(document.activeElement).toBe(input);
  });
  it("oferece atalhos internos de tarefas fiscais apenas à equipe global", async () => {
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    await v.input('input[role="combobox"]', "consultar nota fiscal");
    expect(document.querySelector('[role="option"]')).toBeNull();
    m.global = true;
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    await key("Enter");
    expect(m.push).toHaveBeenCalledWith("/financial/notas-fiscais");
  });
  it("retira os atalhos adicionais ao perder a visão da equipe central", async () => {
    m.global = true;
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    const titles = () =>
      Array.from(
        document.querySelectorAll('[role="option"] p:first-child'),
        (el) => el.textContent
      );
    const before = titles();
    expect(additionalStaffShortcuts.length).toBeGreaterThan(0);
    for (const [, title] of additionalStaffShortcuts) expect(before).toContain(title);
    m.global = false;
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    const after = titles();
    for (const [, title] of additionalStaffShortcuts) expect(after).not.toContain(title);
  });
  it("limpa o termo anterior ao fechar a busca", async () => {
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    await v.input('input[role="combobox"]', "exemplo");
    await v.render(<GlobalCommandPalette open={false} onOpenChange={m.close} />);
    await v.render(<GlobalCommandPalette open onOpenChange={m.close} />);
    expect(document.querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe("");
  });
  it("ignores shortcuts while closed", async () => {
    await v.render(<GlobalCommandPalette open={false} onOpenChange={m.close} />);
    await key("Enter");
    expect(m.push).not.toHaveBeenCalled();
  });
});
