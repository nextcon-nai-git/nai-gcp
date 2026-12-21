import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ui } from "../../../../tests/ui/harness";
const mock = vi.hoisted(() => ({
  company: "canonical",
  uid: "test",
  role: "ADMIN",
  loading: false,
  scope: [] as string[],
  error: null as Error | null,
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({
    activeClientId: mock.company,
    canBrowseAllCompanies: true,
    authorizedCompanies: mock.scope,
  }),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: mock.uid }, role: mock.role }),
  useFirestore: () => ({}),
}));
vi.mock("@/hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({
    data: mock.error
      ? []
      : [
          { id: "canonical", name: "Empresa canônica", cnpj: "12345678000100" },
          { id: "other", name: "Segunda empresa" },
        ],
    error: mock.error,
    isLoading: mock.loading,
  }),
}));
import Page from "./page";
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  mock.company = "canonical";
  mock.error = null;
  mock.role = "ADMIN";
  mock.uid = "test";
  mock.loading = false;
  mock.scope = [];
});
afterEach(async () => view.cleanup());
it("uses the selected registered identity and never claims a successful empty audit", async () => {
  await view.render(<Page />);
  expect(view.container.textContent).toContain("12345678000100");
  expect(view.container.textContent).toContain("Auditoria não realizada");
  expect(view.button("Reprocessar Auditoria").disabled).toBe(true);
  mock.company = "unknown";
  await view.render(<Page />);
  expect(view.container.textContent).not.toContain("12345678000100");
  expect(view.container.textContent).not.toContain("44.882.110");
  mock.error = new Error("denied");
  await view.render(<Page />);
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain("indisponível");
  expect(view.container.textContent).not.toContain("Nenhuma inconsistência");
});

const input = "#source-pairs";
const rows = "V-000001;BASE\nV-000002;EXAMES\nV-000003;FOLHA";
it("filters by source and baseline, invalidates results on edits, and clears the list", async () => {
  await view.render(<Page />);
  expect(view.button("Conferir vínculos").disabled).toBe(true);
  await view.input(input, rows);
  await view.click("Conferir vínculos");
  const keys = () =>
    [...view.container.querySelectorAll('th[scope="row"]')].map((el) => el.textContent);
  expect(keys()).toEqual(["V-000001", "V-000002", "V-000003"]);
  await view.input("select", "EXAMES");
  expect(keys()).toEqual(["V-000001", "V-000003"]);
  await view.input("select", "fora");
  expect(keys()).toEqual(["V-000002", "V-000003"]);
  await view.input(input, rows + "\nidentificador-incorreto;PGR");
  expect(keys()).toHaveLength(0);
  await view.click("Conferir vínculos");
  const error = view.container.querySelector('[role="alert"]')?.textContent;
  expect(error).toContain("Linha 4");
  expect(error).not.toContain("identificador-incorreto");
  expect(keys()).toHaveLength(0);
  await view.click("Limpar dados");
  expect(view.container.querySelector("textarea")?.value).toBe("");
  expect(view.container.querySelector('[role="alert"]')).toBeNull();
  expect(view.button("Reprocessar Auditoria").disabled).toBe(true);
});

it("drops results and input on company, user, scope, loading and directory changes", async () => {
  await view.render(<Page />);
  for (const change of [
    { company: "other" },
    { company: "canonical" },
    { uid: "new-user" },
    { role: "OPERATIONS" },
    { scope: ["canonical"] },
    { loading: true },
    { error: new Error("denied") },
    { company: "all" },
  ]) {
    await view.input(input, rows);
    await view.click("Conferir vínculos");
    expect(view.container.querySelector("table")).not.toBeNull();
    Object.assign(mock, change);
    await view.render(<Page />);
    expect(view.container.querySelector("table")).toBeNull();
    if (mock.company === "all" || mock.error || mock.loading) {
      expect(view.container.querySelector("textarea")).toBeNull();
      mock.company = "canonical";
      mock.error = null;
      mock.loading = false;
      await view.render(<Page />);
    }
    expect(view.container.querySelector("textarea")?.value).toBe("");
  }
});

it("resets pagination on filter change and distinguishes an empty filter from an empty audit", async () => {
  await view.render(<Page />);
  const batch = Array.from(
    { length: 21 },
    (_, i) => `V-${String(i + 1).padStart(6, "0")};PGR`
  ).join("\n");
  await view.input(input, batch);
  await view.click("Conferir vínculos");
  expect(view.container.querySelectorAll("tbody tr")).toHaveLength(20);
  await view.click("Próxima");
  expect(view.container.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(view.container.querySelector("tbody")?.textContent).toContain("V-000021");
  await view.input("select", "PGR");
  expect(view.container.textContent).toContain("Nenhuma chave neste filtro");
  await view.input("select", "lacunas");
  expect(view.container.textContent).toContain("Página 1 de 2");
  expect(view.button("Anterior").disabled).toBe(true);
});

it("keeps large pasted lists out of the editable DOM and checks all rows without truncation", async () => {
  await view.render(<Page />);
  const field = view.container.querySelector("textarea")!;
  const paste = async (text: string) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
    await act(async () => {
      field.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  };
  const batch = Array.from(
    { length: 1200 },
    (_, n) => "V-" + String(n + 1).padStart(6, "0") + ";PGR"
  ).join("\r\n");
  await paste(batch);
  expect(field.value).toBe("");
  expect(field.readOnly).toBe(true);
  expect(view.container.textContent).toContain("1200 linhas");
  await view.click("Conferir vínculos");
  expect(view.container.textContent).toContain("1200 de 1200 chaves");
  await view.click("Limpar dados");
  expect(field.readOnly).toBe(false);
  await paste(batch + "\nentrada inválida");
  await view.click("Conferir vínculos");
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain("Linha 1201");
  await view.click("Limpar dados");
  await paste("x".repeat(1_000_001));
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain("excede");
  expect(view.button("Conferir vínculos").disabled).toBe(true);
  expect(field.value).toBe("");
});
