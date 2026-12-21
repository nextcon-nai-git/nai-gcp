import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import Companies from "../app/clients/page";
import Cockpit from "../app/clients/[id]/page";
import Cassi from "../app/clients/cassi/page";
const m = vi.hoisted(() => ({
  user: { uid: "admin", getIdToken: async () => "local" },
  role: "ADMIN",
  toast: vi.fn(),
  push: vi.fn(),
  setActiveClientId: vi.fn(),
  set: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => m,
  useFirestore: () => m.db,
  useMemoFirebase: (f) => f(),
  useDoc: () => ({ data: m.company }),
  useCollection: (ref) => ({ data: ref === "employees" ? m.employees : m.companies }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => m }));
vi.mock("next/navigation", () => ({ useRouter: () => m, useParams: () => ({ id: "unit" }) }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "local" }));
vi.mock("../actions/company-enrichment", () => ({ enriquecerDadosEmpresa: m.lookup }));
vi.mock("../lib/real-data", () => ({ REAL_COMPANIES: [{ id: "first" }, { id: "second" }] }));
vi.mock("firebase/firestore", () => ({
  collection: (_db, ...path) => path.at(-1),
  doc: (_db, _collection, id) => id,
  query: (t) => t,
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  serverTimestamp: () => 123,
  deleteDoc: m.remove,
  updateDoc: m.update,
  runTransaction: (_db, fn) => fn(m),
}));
vi.mock("../lib/cassi-contract-data", async (original) => ({
  ...(await original()),
  HEALTH_OPERATION_CARDS: [
    {
      id: "mock",
      serviceType: "Retorno",
      priority: "NORMAL",
      tissCode: "example",
      requirements: ["Conferir"],
    },
  ],
}));
vi.mock("../app/clients/cassi/pcmso-prices", () => ({ PcmsoPrices: () => null }));
const company = {
  id: "unit",
  name: "Unidade A",
  city: "Curitiba",
  state: "PR",
  active: true,
  risk_degree: 2,
  cnpj: "11222333000181",
  website: "https://example.org",
  phone: "4100000000",
};
let v;
const body = () => document.body.textContent;
const click = (el) => act(async () => el.click());
const waitForFocus = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const toast = (title) => expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title }));
const reply = (data) => fetch.mockResolvedValueOnce({ ok: !data.error, json: async () => data });
beforeEach(() => {
  vi.clearAllMocks();
  v = ui();
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Object.assign(m, {
    isGlobalStaff: true,
    db: {},
    company,
    companies: [company],
    companyId: null,
    employees: [{ name: "Pessoa Alfa" }, { name: "Pessoa Beta" }],
  });
});
afterEach(async () => {
  await v.cleanup();
  await waitForFocus();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("only inserts missing clients in a sync and reports transaction errors", async () => {
  m.get
    .mockResolvedValueOnce({ exists: () => true })
    .mockResolvedValueOnce({ exists: () => false })
    .mockRejectedValueOnce(Error("offline"));
  await v.render(<Companies />);
  await v.click("Sincronizar Clientes");
  expect(m.set).toHaveBeenCalledTimes(1);
  expect(m.set.mock.lastCall[0]).toBe("second");
  toast("Clientes Sincronizados com Sucesso");
  await v.click("Sincronizar Clientes");
  toast("Erro na Sincronização");
  expect(m.set).toHaveBeenCalledTimes(1);
});
it("preserves the individual legal site and directs grouped clients to their own dashboards", async () => {
  m.companies = [
    { ...company, id: "CLI_BRITANIA", name: "Sede teste" },
    { id: "CASSI_MATRIZ", name: "Cassi" },
    { id: "GRUPO_AVP", name: "Grupo AVP" },
  ];
  await v.render(<Companies />);
  await v.click("Abrir sede");
  expect(m.push).toHaveBeenCalledWith("/clients/CLI_BRITANIA");
  for (const btn of document.querySelectorAll('button[title^="Abrir Cockpit"]')) await click(btn);
  expect(m.push).toHaveBeenCalledWith("/clients/cassi");
  expect(m.push).toHaveBeenCalledWith("/clients/grupo-avp");
  await v.click("Editar sede");
  expect(document.querySelector("[name=name]").value).toBe("Sede teste");
});
it("rejects invalid CNPJs locally and leaves an editable dialog after a lookup failure", async () => {
  await v.render(<Companies />);
  await v.click("Nova Unidade");
  await v.click("Buscar na Receita Federal");
  toast("CNPJ Inválido");
  expect(m.lookup).not.toHaveBeenCalled();
  m.lookup.mockRejectedValueOnce(Error("offline"));
  await v.input("[name=cnpj]", company.cnpj);
  await v.click("Buscar na Receita Federal");
  toast("Erro na Consulta");
  expect(document.querySelector("[name=cnpj]").value).toBe(company.cnpj);
});
it("checks the existing CNPJ again within a tenant transaction before merging", async () => {
  m.isGlobalStaff = false;
  await v.render(<Companies />);
  expect(body()).not.toContain("Unidade A");
  m.companyId = company.id;
  await v.render(<Companies />);
  await v.click("Editar Unidade A");
  m.get
    .mockResolvedValueOnce({ exists: () => false })
    .mockResolvedValueOnce({ exists: () => true, data: () => ({ cnpj: "000" }) })
    .mockResolvedValueOnce({ exists: () => true, data: () => company });
  for (const reason of ["não existe mais", "CNPJ diverge"]) {
    await v.submit();
    expect(m.set).not.toHaveBeenCalled();
    expect(m.toast.mock.lastCall[0].description).toContain(reason);
  }
  await v.submit();
  expect(m.set).toHaveBeenCalledWith(company.id, expect.objectContaining({ name: company.name }), {
    merge: true,
  });
});
it("keeps nested contact and swipe controls from navigating or changing the company", async () => {
  await v.render(<Companies />);
  for (const label of ["SIM", "NÃO", "INATIVAR", "FECHAR"]) {
    const button = v.button(label);
    await act(async () => {
      button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      for (const event of ["pointerdown", "touchstart"])
        button.parentElement.dispatchEvent(new Event(event, { bubbles: true }));
    });
  }
  for (const a of document.querySelectorAll('a[href^="https://"]')) {
    a.addEventListener("click", (e) => e.preventDefault());
    await click(a);
  }
  expect(m.push).not.toHaveBeenCalled();
  expect(m.update).not.toHaveBeenCalled();
  expect(m.remove).not.toHaveBeenCalled();
});
it("cancels a swipe while sync is pending and scopes menu actions to the selected row", async () => {
  await v.render(<Companies />);
  const row = document.querySelector('div[style*="translateX"]');
  const pointer = (type) =>
    act(async () => {
      row.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
    });
  await pointer("pointerdown");
  let finish;
  m.get
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce({ exists: () => true });
  await v.click("Sincronizar Clientes");
  await pointer("pointerup");
  expect(row.style.transform).toBe("translateX(0px)");
  await act(async () => finish({ exists: () => true }));
  const trigger = v.button("Ações de Unidade A");
  await click(trigger);
  for (const text of ["Abrir Cockpit", "Inativar Cadastro", "Excluir Registro"]) {
    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    await waitForFocus();
    await click(
      [...document.querySelectorAll("[role=menuitem]")].find((el) => el.textContent.includes(text))
    );
    await waitForFocus();
  }
  expect(m.push).toHaveBeenCalledWith("/clients/unit");
  expect(m.update).toHaveBeenCalledWith("unit", expect.objectContaining({ active: false }));
  expect(m.remove).toHaveBeenCalledWith("unit");
});
it("bounds logo uploads, reports file errors, filters the workforce and surfaces failed PDF reads", async () => {
  m.db = null;
  await v.render(<Cockpit />);
  expect(body()).toContain("Carregando cadastro");
  m.db = {};
  reply({ documents: [{ id: "doc", name: "test.pdf", taskCount: 1, createdAt: "2025-01-01" }] });
  await v.render(<Cockpit />);
  expect(m.setActiveClientId).toHaveBeenCalledWith("unit");
  await v.input('input[placeholder="Nome do colaborador"]', "beta");
  expect(body()).toContain("Pessoa Beta");
  expect(body()).not.toContain("Pessoa Alfa");
  const field = document.querySelector('[aria-label="Logo do cliente"]');
  async function upload(file) {
    Object.defineProperty(field, "files", { value: [file], configurable: true });
    await act(async () => {
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  await upload(new File([], "bad.png"));
  expect(body()).toContain("até 2 MB");
  expect(fetch).toHaveBeenCalledTimes(1);
  const file = new File(["image"], "logo.png", { type: "image/png" });
  reply({ error: "Imagem inválida" });
  await upload(file);
  expect(body()).toContain("Imagem inválida");
  reply({});
  await upload(file);
  expect(body()).toContain("Logo salva");
  expect(fetch.mock.lastCall[0]).toBe("/api/admin/company-logo?company=unit");
  await v.click("Selecionar PDF");
  reply({ error: "Documento indisponível" });
  await v.click("Ver documento original");
  expect(body()).toContain("Documento indisponível");
});
it("opens the TISS table from the case card and keeps a synthetic CAT draft local", async () => {
  await v.render(<Cassi />);
  await v.click("Consultar tabela TISS");
  expect(v.button("Tabela de Preços").getAttribute("aria-selected")).toBe("true");
  await act(async () => {
    v.button("Emissor de CAT").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  for (const [id, value] of Object.entries({
    employeeName: "Pessoa A",
    matricula: "123",
    dependencia: "Local",
    date: "2026-01-02",
    time: "09:15",
    descricaoLesao: "Exemplo",
    diagnosticoProvavel: "Rascunho",
    cid: "Teste",
  })) {
    await v.input("#cat-" + id, value);
    expect(document.querySelector("#cat-" + id).value).toBe(value);
  }
  expect(fetch).not.toHaveBeenCalled();
});
