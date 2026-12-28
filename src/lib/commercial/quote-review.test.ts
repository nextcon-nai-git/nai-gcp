import { expect, it } from "vitest";
import { SST_CATALOG } from "@/lib/services-data";
import { normalizePackagePrices, serviceQuantity, summarizeScope } from "./quote-review";

const services = SST_CATALOG.flatMap((category) => category.services);
const option = {
  nome: "Opção de teste",
  servicosInclusos: ["Serviço de teste"],
  valorImplementacao: 12.345,
  destaque: "Desconto já aplicado",
};

it("aceita campo vazio como remoção e não confunde separadores com inteiros", () => {
  expect(serviceQuantity()).toBe(0);
  expect(serviceQuantity("")).toBe(0);
  expect(serviceQuantity("0004")).toBe(4);
  for (const raw of ["-2", "1.5", "1,5", "1e3", "4.000", "9007199254740992"]) {
    expect(serviceQuantity(raw)).toBeNull();
  }
});

it("não entrega um total parcial ou sem precisão", () => {
  expect(summarizeScope(services, { aso: "0" })).toEqual({ scope: "", count: 0, error: null });
  expect(summarizeScope(services, { aso: "4000", audio: "50" })).toEqual({
    count: 4050,
    scope: "Emissão de ASO — 4000 (vida)\nAudiometria — 50 (vida)",
    error: null,
  });
  expect(summarizeScope(services, { pgr: String(Number.MAX_SAFE_INTEGER), aso: "1" })).toEqual({
    count: null,
    scope: null,
    error: expect.any(String),
  });
});

it("normaliza a precisão exibida sem aplicar outro desconto ou inventar mensalidade", () => {
  const prices = normalizePackagePrices([
    option,
    { ...option, valorImplementacao: 0, valorMensal: 0 },
    { ...option, valorImplementacao: 0.1 + 0.2, valorMensal: 1.005 },
  ]);
  expect(prices).toStrictEqual([
    { ...option, valorImplementacao: 12.35 },
    { ...option, valorImplementacao: 0, valorMensal: 0 },
    { ...option, valorImplementacao: 0.3, valorMensal: 1.01 },
  ]);
  expect(option.valorImplementacao).toBe(12.345);
});

it("recusa preços inválidos em qualquer opção antes de apresentar ou salvar", () => {
  for (const value of [-0.001, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    expect(normalizePackagePrices([option, { ...option, valorImplementacao: value }])).toBeNull();
    expect(normalizePackagePrices([{ ...option, valorMensal: value }, option])).toBeNull();
  }
});
