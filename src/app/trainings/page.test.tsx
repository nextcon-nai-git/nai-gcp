import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";
import TrainingDashboard from "./page";
import { maxChars, reviewDeadlines, todayInBrazil } from "./deadlines";

const session = vi.hoisted(() => ({ uid: "tester", company: "unit-a", role: "ADMIN" }));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: { uid: session.uid }, role: session.role }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: session.company }),
}));

describe("training evidence boundaries", () => {
  it("does not claim operational compliance or live measurements without a connected source", () => {
    const html = renderToStaticMarkup(<TrainingDashboard />);
    expect(html).toContain("Base de treinamentos ainda não conectada");
    expect(html).toContain("Não apurado");
    expect(html).not.toContain("98%");
    expect(html).not.toContain("40h / 5 Dias");
    expect(html).not.toContain("subiu 15%");
    expect(html).not.toContain("Live");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Novo Treinamento/);
  });
});

describe("calendar deadlines from supplied data", () => {
  it("supports optional headers, spreadsheets, Brazilian and ISO dates and blank dates", () => {
    const result = reviewDeadlines(
      "\uFEFFCódigo\tTreinamento\tVencimento\r\nP1\tNR-35\t2027-01-20\r\nP2\tNR-10\t\r\nP3\tNR-10\t19/12/2026\r\nP4\tNR-35\t20/12/2026\r\nP5\tNR-35\t19/01/2027",
      "2026-12-20"
    );
    expect(result.reference).toBe("20/12/2026");
    expect(result.issues).toEqual([]);
    expect(result.entries.map((row) => [row.line, row.date, row.bucket, row.days])).toEqual([
      [4, "19/12/2026", "overdue", -1],
      [5, "20/12/2026", "today", 0],
      [6, "19/01/2027", "soon", 30],
      [2, "20/01/2027", "later", 31],
      [3, "", "missing", null],
    ]);
  });

  it("rejects impossible dates and invalid columns, preserving source line numbers", () => {
    const result = reviewDeadlines(
      "A;NR;29/02/2025\n\nB;NR;31/04/2024\nC;NR;29/02/2024\nD;NR\n;NR;2024-01-01\nE;NR;2024-01-01;more",
      "28/02/2024"
    );
    expect(result.entries.map((r) => [r.line, r.days])).toEqual([[4, 1]]);
    expect(result.issues.map((i) => i.split(" ")[1])).toEqual(["1", "3", "5", "6", "7"]);
    expect(reviewDeadlines("A;NR;2026-01-01", "31/02/2026").entries).toEqual([]);
  });

  it("does not silently select one of two conflicting deadlines for a code and course", () => {
    const result = reviewDeadlines(
      "Código;Treinamento;Vencimento\n A ; Proteção   coletiva ; 31/12/2026\na;PROTECAO COLETIVA;2027-01-01\nA;NR-10;",
      "20/12/2026"
    );
    expect(result.entries.map((r) => r.course)).toEqual(["NR-10"]);
    expect(result.issues[0]).toContain("Linhas 2, 3");
  });

  it("compares calendar days in São Paulo across UTC midnight", () => {
    expect(todayInBrazil(new Date("2027-01-01T02:59:59Z"))).toBe("31/12/2026");
    expect(todayInBrazil(new Date("2027-01-01T03:00:00Z"))).toBe("01/01/2027");
  });

  it("rejects empty, overlong and oversized input without silently clipping results", () => {
    const raw = Array.from({ length: 500 }, (_, i) => i + ";C;").join("\n");
    expect(reviewDeadlines(raw, "2026-01-01").entries).toHaveLength(500);
    for (const text of [
      "Código;Treinamento;Vencimento",
      raw + "\nX;Y;",
      "X".repeat(maxChars + 1),
    ]) {
      const result = reviewDeadlines(text, "2026-01-01");
      expect(result.entries).toHaveLength(0);
      expect(result.issues).toHaveLength(1);
    }
  });
});

describe("temporary training matrix in the browser", () => {
  let v: ReturnType<typeof ui>;
  const data = "A01;Proteção;19/12/2026\nA02;NR-35;20/12/2026\nA03;NR-35;\nA04;NR-35;31/02/2026";
  const body = () => v.container.querySelector("tbody")?.textContent;
  const field = () => v.container.querySelector("textarea")!;
  async function review() {
    await v.render(<TrainingDashboard />);
    await v.input("textarea", data);
    await v.input('input[type="date"]', "2026-12-20");
    await v.click("Conferir prazos");
  }
  beforeEach(() => {
    session.company = "unit-a";
    session.uid = "tester";
    session.role = "ADMIN";
    v = ui();
  });
  afterEach(async () => {
    await v.cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("checks, filters, searches and clears without a network request or browser storage", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const store = vi.spyOn(Storage.prototype, "setItem");
    await review();
    expect(v.container.textContent).toContain("Linha 4");
    expect(v.container.textContent).toContain("3 de 3 registros");
    expect(body()).toContain("A02");
    expect(body()).not.toContain("A04");
    await v.click("Vencido 1");
    expect(body()).toContain("A01");
    expect(body()).not.toContain("A02");
    await v.input('input[type="search"]', "nr-35");
    expect(v.container.textContent).toContain("Nenhum registro corresponde");
    await v.click("Todos 3");
    expect(v.container.textContent).toContain("2 de 3 registros");
    await v.input('input[type="search"]', "protecao");
    expect(body()).toContain("A01");
    await v.click("Limpar");
    expect(field().value).toBe("");
    expect(body()).toBeUndefined();
    expect(v.container.textContent).not.toContain("Linha 4");
    expect(fetch).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it("invalidates prior results after edits or a changed cutoff", async () => {
    await review();
    await v.input('input[type="date"]', "2026-12-18");
    expect(body()).toBeUndefined();
    await v.click("Conferir prazos");
    expect(body()).toContain("Em até 30 dias");
    await v.input("textarea", "B;Treinamento;");
    expect(body()).toBeUndefined();
    await v.input("textarea", "L".repeat(maxChars + 1));
    expect(v.container.textContent).toContain("100 mil caracteres");
    expect(v.button("Conferir prazos").disabled).toBe(true);
  });

  it.each(["company", "role", "uid"] as const)(
    "discards pasted values on %s changes",
    async (key) => {
      await review();
      session[key] = "changed";
      await v.render(<TrainingDashboard />);
      expect(field().value).toBe("");
      expect(body()).toBeUndefined();
      expect(v.container.textContent).not.toContain("Linha 4");
    }
  );

  it("does not retain the matrix across pagehide or loss of access", async () => {
    await review();
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(field().value).toBe("");
    expect(body()).toBeUndefined();
    session.company = "unauthorized";
    await v.render(<TrainingDashboard />);
    expect(field()).toBeNull();
  });

  it("shows more than one page without truncating the count", async () => {
    await v.render(<TrainingDashboard />);
    await v.input("textarea", Array.from({ length: 26 }, (_, i) => i + ";NR;").join("\n"));
    await v.click("Conferir prazos");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(25);
    expect(v.container.textContent).toContain("26 de 26");
    await v.click("Mostrar mais registros");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(26);
  });
});
