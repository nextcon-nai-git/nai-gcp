import { expect, it } from "vitest";
import { checkSources } from "./source-check";

it("joins keys across sources, orders them and counts repeated pairs only once", () => {
  const result = checkSources(
    "\uFEFFChave\tFonte\r\nV-000002; PGR\r\nV-000001\tPGR\nV-000001;FOLHA\n\nV-000001;PCMSO\nV-000001;EXAMES\nV-000001;EXAMES"
  );
  expect(result).toEqual({
    rows: [
      { key: "V-000001", missing: [], outsideBaseline: false },
      { key: "V-000002", missing: ["PCMSO", "EXAMES", "FOLHA"], outsideBaseline: false },
    ],
    gaps: 1,
    outside: 0,
    baseline: 0,
    duplicates: 1,
  });
});

it("tracks expected links missing from all four sources and unlisted links independently", () => {
  expect(
    checkSources("V-000003;BASE\nV-000002;FOLHA\nV-000003;BASE\nV-000001;BASE\nV-000001;PGR")
  ).toEqual({
    rows: [
      { key: "V-000001", missing: ["PCMSO", "EXAMES", "FOLHA"], outsideBaseline: false },
      { key: "V-000002", missing: ["PGR", "PCMSO", "EXAMES"], outsideBaseline: true },
      { key: "V-000003", missing: ["PGR", "PCMSO", "EXAMES", "FOLHA"], outsideBaseline: false },
    ],
    gaps: 3,
    outside: 1,
    baseline: 2,
    duplicates: 1,
  });
});

it.each([
  "",
  " \r\n",
  "CHAVE;FONTE",
  "V-000001;",
  "V-000001;PGR;EXAMES",
  "V-000001;PGR\t",
  "V-000001",
  "V-00001;PGR",
  "V-0000001;PCMSO",
  "V-000001;INVALIDA",
  "V-000001;__proto__",
  "12345678901;PGR",
  "=A1;EXAMES",
  "V-000001;PGR\nChave;Fonte",
])("rejects invalid input without partial results for case %#", (input) => {
  expect(checkSources(input)).toEqual({ error: expect.any(String) });
});

it("rejects oversized lists rather than presenting a partial result", () => {
  expect(checkSources("V-000001;PGR\n".repeat(50000))).toMatchObject({ duplicates: 49999 });
  expect(checkSources("V-000001;PGR\n".repeat(50001))).toEqual({
    error: expect.stringContaining("50.000"),
  });
  expect(checkSources(" ".repeat(1000001))).toEqual({ error: expect.stringContaining("1 milhão") });
});
