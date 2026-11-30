import { describe, expect, it } from "vitest";
import { AVP_TEST_ASOS } from "@/__tests__/avp-test-fixture";
import { preserveAvpSourceIds } from "./avp-source-parser";
import { avpCanonicalRequestIdentity, type GrupoAvpAso } from "./grupo-avp-asos-data";
const row = (id: string, dataPedido: string, changes: Partial<GrupoAvpAso> = {}): GrupoAvpAso => ({
  ...AVP_TEST_ASOS[0],
  id,
  numero: "42",
  dataPedido,
  ...changes,
});
describe("stable AVP source links", () => {
  it.each(["", "   "])("preserves legacy links with only an ISO date and raw date %j", (raw) => {
    const previous = row("legacy", raw, { dataPedidoIso: "2026-11-20" });
    expect(preserveAvpSourceIds([row("new", "20/11/2026")], [previous])[0].id).toBe("legacy");
  });
  it.each([
    ["20/11/2026", "2026-11-20"],
    ["5/11/2026 8:30", "2026-11-05T08:30:00"],
    ["20/11/2026 09:10:05", "2026-11-20T09:10:05"],
  ])("retains the reviewed ID for %s -> %s", (oldDate, newDate) => {
    const previous = [row("legacy", oldDate)],
      current = [row("parsed", newDate, { responsavel: "Fonte atual" })];
    const before = structuredClone({ previous, current });
    expect(preserveAvpSourceIds(current, previous)[0]).toMatchObject({
      id: "legacy",
      responsavel: "Fonte atual",
      sourceIdentityAmbiguous: false,
    });
    expect({ previous, current }).toEqual(before);
  });
  it.each(["2026-11-21", "2026-11-20T09:00:00", "data desconhecida"])(
    "never infers equivalence for %s",
    (date) => {
      expect(preserveAvpSourceIds([row("new", date)], [row("old", "20/11/2026")])[0].id).toBe(
        "new"
      );
    }
  );
  it("preserves distinct explicit times and request numbers", () => {
    expect(avpCanonicalRequestIdentity(row("a", "20/11/2026 08:30"))).not.toBe(
      avpCanonicalRequestIdentity(row("b", "20/11/2026 09:30"))
    );
    expect(
      preserveAvpSourceIds(
        [row("new", "2026-11-20", { numero: "43" })],
        [row("old", "20/11/2026")]
      )[0].id
    ).toBe("new");
  });
  it("does not guess among duplicate old or incoming identities", () => {
    const old = [row("old-a", "20/11/2026"), row("old-b", "2026-11-20")];
    expect(preserveAvpSourceIds([row("new", "2026-11-20")], old)[0]).toMatchObject({
      id: "new",
      sourceIdentityAmbiguous: true,
    });
    const next = [row("new-a", "20/11/2026"), row("new-b", "2026-11-20")];
    expect(
      preserveAvpSourceIds(next, old.slice(0, 1)).map((r) => [r.id, r.sourceIdentityAmbiguous])
    ).toEqual([
      ["new-a", true],
      ["new-b", true],
    ]);
  });
  it("handles the source row limit without losing duplicate warnings", () => {
    const source = Array.from({ length: 10000 }, (_, i) => row("row_" + i, "20/11/2026"));
    const result = preserveAvpSourceIds(source, []);
    expect(new Set(result.map((r) => r.id)).size).toBe(10000);
    expect(result.every((r) => r.sourceIdentityAmbiguous)).toBe(true);
  });
  it("does not silently clear an unresolved identity conflict on the next refresh", () => {
    const previous = [row("old-a", "20/11/2026"), row("old-b", "2026-11-20")];
    const first = preserveAvpSourceIds([row("new", "2026-11-20")], previous);
    const repeated = preserveAvpSourceIds([row("next", "20/11/2026")], first);
    expect(repeated[0]).toMatchObject({ id: "next", sourceIdentityAmbiguous: true });
  });
});
