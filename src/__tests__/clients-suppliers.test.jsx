import React, { act } from "react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import { SupplierQualificationWorkspace as Workspace } from "../components/suppliers/qualification-workspace";
import MapPage from "../app/providers/map/page";
import { CLINICAS_BRASIL_MESTRE as clinics } from "../components/providers/occupational-clinics-map";

const mocks = vi.hoisted(() => ({
  user: { uid: "u", getIdToken: async () => "local" },
  toast: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => mocks }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => mocks }));
const profile = {
  name: "Empresa Alfa",
  document: "Doc1",
  phone: "",
  email: "fornecedor@example.org",
  services: "Exames",
  city: "Vila",
};
function view(status = "draft", admin = true) {
  return {
    admin,
    applications: [
      {
        status,
        id: "a",
        version: 3,
        profile,
        current: false,
        issues: ["Conferir data"],
        requirements: [{ id: "r", label: "Registro", required: true }],
        documents: ["old", "new"].map((id) => ({
          id,
          name: id + ".pdf",
          requirementId: "r",
          review: "pending",
          uploadedAt: "2026-01-01",
        })),
      },
    ],
    audit: [{ id: "1", action: "Registro processado", applicationId: "a" }],
  };
}
let v;
const body = () => document.body.textContent;
const reply = (data) => fetch.mockResolvedValueOnce({ ok: true, json: async () => data });
beforeEach(() => {
  v = ui();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(async () => {
  await v.cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function openProcess(status, admin = true) {
  reply(view(status, admin));
  await v.render(<Workspace />);
  await v.click("Atualizar processos");
  await v.input("aside input", "doc1");
  await v.click("Empresa Alfa");
}
const last = () => JSON.parse(fetch.mock.lastCall[1].body);
async function submit(label) {
  const form = v.button(label).form;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
it("creates a profile on behalf of the current supplier with an initial version of zero", async () => {
  await openProcess("draft", false);
  for (const [k, value] of Object.entries(profile)) await v.input("input[name=" + k + "]", value);
  reply(view("draft", false));
  await submit("Criar processo");
  expect(last()).toMatchObject({ action: "create", profile, expectedVersion: 0 });
  expect(body()).not.toContain("Histórico do processo");
});
it("edits a profile, preserves the original requirement and sends the file with its application version", async () => {
  await openProcess("changes");
  expect(body()).toContain("Conferir data");
  expect(body()).toContain("Registro processado");
  await v.input("[name=city]", "Sul");
  reply(view());
  await submit("Salvar cadastro");
  expect(last()).toMatchObject({
    action: "edit",
    id: "a",
    profile: { city: "Sul" },
    expectedVersion: 3,
  });
  await v.input("[name=new]", "Certidão\n\n Seguro ");
  reply(view());
  await submit("Salvar checklist");
  expect(last().requirements.map((r) => r.label)).toEqual(["Registro", "Certidão", "Seguro"]);
  await submit("Enviar documento");
  expect(last().action).toBe("requirements");
  const get = FormData.prototype.get;
  const file = new File(["test"], "check.pdf", { type: "application/pdf" });
  vi.spyOn(FormData.prototype, "get").mockImplementation(function (k) {
    return k === "file" ? file : get.call(this, k);
  });
  reply(view());
  await submit("Enviar documento");
  expect(fetch.mock.lastCall[1].body).toBe(file);
  expect(
    JSON.parse(decodeURIComponent(fetch.mock.lastCall[1].headers["x-document-info"]))
  ).toMatchObject({
    name: "check.pdf",
    requirementId: "r",
    applicationId: "a",
    expectedVersion: 3,
  });
  reply(view("submitted"));
  await v.click("Enviar processo para análise");
  expect(last()).toMatchObject({ action: "submit", id: "a" });
});
it("downloads each version separately, reviews the most recent document and requests changes", async () => {
  await openProcess("submitted");
  const downloads = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
    downloads.push(this.download);
  });
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:test";
      static revokeObjectURL = revoke;
    }
  );
  for (const id of ["new", "old"]) {
    fetch.mockResolvedValueOnce({
      ok: true,
      blob: async () => new Blob(),
      headers: { get: () => 'attachment; filename="' + id + '.pdf"' },
    });
    await v.click(id === "old" ? "old.pdf" : "Baixar documento");
    expect(fetch.mock.lastCall[0]).toContain("documentId=" + id);
  }
  expect(downloads).toEqual(["new.pdf", "old.pdf"]);
  expect(revoke).toHaveBeenCalledTimes(2);
  await v.input("[name=review]", "rejected");
  reply(view("submitted"));
  await submit("Registrar revisão");
  expect(last()).toMatchObject({ action: "reviewDocument", documentId: "new", review: "rejected" });
  reply(view("changes"));
  await submit("Registrar decisão");
  expect(last()).toMatchObject({ action: "decide", status: "changes" });
});
it("filters the map, changes the clinic and copies the selected proposal without navigating away", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn();
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  await v.render(<MapPage />);
  const map = () => document.querySelector("iframe").title;
  expect(map()).toContain(clinics[0].name);
  await v.input('input[placeholder^="Buscar"]', clinics[1].name);
  await v.click("Mapa");
  expect(map()).toContain(clinics[1].name);
  await v.click("Copiar Proposta");
  await v.click("Copiar Texto");
  await v.input('input[placeholder^="Buscar"]', clinics[0].name);
  const link = [...document.querySelectorAll("a")].find(
    (a) => a.textContent.trim() === "Credenciar (1-Clique)"
  );
  link.addEventListener("click", (e) => e.preventDefault());
  await act(async () => link.click());
  expect(map()).toContain(clinics[1].name);
  await act(async () => document.querySelector('button[title="Copiar Texto da Proposta"]').click());
  expect(writeText).toHaveBeenCalledTimes(3);
  expect(new URL(link.href).searchParams.get("text")).toBe(writeText.mock.lastCall[0]);
  await act(async () =>
    [...document.querySelectorAll("*")]
      .find((el) => el.textContent.trim() === clinics[0].name)
      .click()
  );
  expect(map()).toContain(clinics[0].name);
  await act(async () => vi.advanceTimersByTime(3000));
  expect(body()).not.toContain("Copiado!");
  await v.input('input[placeholder^="Buscar"]', "inexistente");
  expect(body()).toContain("0 Clínica(s)");
});
