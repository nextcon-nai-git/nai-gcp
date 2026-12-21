import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import { AVP_TEST_ASOS } from "./avp-test-fixture";
import { GrupoAvpLiveCostMap as MapView } from "../components/clients/grupo-avp-live-cost-map";
import { HomeCarePlanner } from "../components/providers/home-care-planner";
const session = vi.hoisted(() => ({
  user: { uid: "operator", getIdToken: async () => "local" },
  toast: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => session }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => session }));
let v;
const body = () => document.body.textContent;
const click = (el) => act(async () => el.click());
beforeEach(() => {
  v = ui();
  vi.stubGlobal("fetch", vi.fn());
  session.toast.mockClear();
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const cities = [
  ["Fortaleza", "CE"],
  ["Curitiba", "PR"],
];
const asos = Array.from({ length: 6 }, (_, i) => {
  const [cidade, uf] = cities[i === 5 ? 1 : 0];
  return {
    ...AVP_TEST_ASOS[i],
    cidade,
    uf,
    status: i === 5 ? "AGENDADO" : "NÃO INICIADO",
    valorAso: "55,00",
  };
});
const clinics = ["Unidade Alfa", "Unidade Beta", "Unidade Gama"].map((nome, i) => {
  const [cidade, uf] = cities[i === 2 ? 1 : 0];
  return {
    id: String(i),
    cidade,
    uf,
    nome,
    telefone: "",
    source: "Controle",
    cents: 5000,
    date: "2026-01-01",
    status: "Confirmada",
    notes: "",
  };
});
const marker = () => document.querySelector('g[aria-label^="Opções de clínicas"]');
it("distinguishes an unavailable cost source from a fresh response", async () => {
  fetch.mockResolvedValue({ ok: false, json: async () => ({}) });
  await v.render(<MapView asos={asos} />);
  expect(body()).toContain("valores históricos da fila");
});
it("navigates among confirmed networks by pin, keyboard, city, state, status and region", async () => {
  fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ clinics, checkedAt: "2026-01-01" }),
  });
  await v.render(<MapView asos={asos} />);
  console.warn(
    "calls",
    fetch.mock.calls.map((x) => x[0])
  );
  expect(body()).toContain("Clínicas e custos consultados");
  const emptyState = document.querySelector('path[fill="rgba(15, 23, 42, 0.75)"]');
  await act(async () => {
    emptyState.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  });
  expect(emptyState.getAttribute("fill")).toContain("71, 85");
  await v.input('input[placeholder^="Buscar Município"]', "Unidade Beta");
  expect(document.querySelectorAll('g[aria-label^="Opções de clínicas"]')).toHaveLength(1);
  const pin = marker().parentElement;
  for (const event of ["mouseover", "mouseout", "click"])
    await act(async () => {
      pin.dispatchEvent(new MouseEvent(event, { bubbles: true }));
    });
  expect(body()).toContain("Unidade Alfa");
  await act(async () => {
    marker().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(session.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: expect.stringContaining("Fortaleza") })
  );
  await v.input('input[placeholder^="Buscar Município"]', "");
  await v.click("Estado: CE");
  await v.click("Brasil");
  await v.click("Regiões");
  await v.click("Brasil");
  await v.click("Fila de ASOs");
  await v.click("Agendado");
  expect(marker().getAttribute("aria-label")).toContain("Curitiba");
  await v.click("Todos (6)");
  const city = document.querySelectorAll("select")[1];
  city.dataset.select = "city";
  const curitiba = [...city.options].find((o) => o.textContent.includes("Curitiba"));
  await v.input("[data-select=city]", curitiba.value);
  expect(body()).toContain("Unidade Gama");
  await v.click("Radar Clínicas");
  expect(body()).toContain("Sem Suplente");
  await click([...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("#1")));
  expect(body()).toContain("Resiliente");
});
it("blocks zero prices, invalid daily visits and invalid completion counts in Home Care estimates", async () => {
  const rows = [{ id: "p", active: true, name: "Profissional" }];
  await v.render(<HomeCarePlanner providers={rows} matches={rows} />);
  await v.click("Simular escala");
  await v.input("[name=care-start]", "2026-11-02");
  await v.input("[name=care-end]", "2026-11-08");
  await v.input("[name=care-provider]", "p");
  const monday = document.querySelector("input[type=checkbox]");
  await click(monday);
  await v.input("[name=care-daily]", "100");
  expect(body()).toContain("1 a 99");
  await v.input("[name=care-daily]", "2");
  await v.input("[name=care-price]", "0");
  expect(body()).toContain("Confira o valor");
  await v.input("[name=care-price]", "45");
  await v.input("[name=care-done]", "abc");
  expect(body()).toContain("Confira o número");
  await v.input("[name=care-done]", "1");
  expect(body()).toContain("2 previstas");
  await click(monday);
  expect(body()).toContain("Selecione os dias");
});
