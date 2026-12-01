import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";

const m = vi.hoisted(() => ({
  company: "company-a",
  user: { uid: "synthetic-user" } as { uid: string } | null,
  rows: [
    {
      id: "synthetic-leave",
      companyId: "company-a",
      employeeName: "Pessoa sintética",
      status: "Em Análise",
      createdAt: "2026-01-05T12:00:00Z",
    },
  ] as Array<Record<string, unknown>>,
  error: null as Error | null,
  write: vi.fn(),
}));
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: m.user, role: "ADMIN", companyId: m.company }),
  useFirestore: () => db,
  useMemoFirebase: (f: () => unknown) => f(),
  useCollection: (path: string | null) => ({
    data: path?.includes("legalExpertises")
      ? m.rows
      : [{ id: m.company, name: "Unidade sintética" }],
    isLoading: false,
    error: path?.includes("legalExpertises") ? m.error : null,
  }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({
    activeClientId: m.company,
    isGlobalStaff: false,
    authorizedCompanies: [m.company],
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/documents/medical-referral-report", () => ({
  MedicalReferralReport: () => null,
}));
vi.mock("@/components/documents/ntep-contestation-report", () => ({
  NtepContestationReport: () => null,
}));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...parts: string[]) => parts.join("/"),
  collectionGroup: (_db: unknown, name: string) => name,
  doc: (_db: unknown, ...parts: string[]) => parts.join("/"),
  query: (path: string) => path,
  where: vi.fn(),
  orderBy: vi.fn(),
  serverTimestamp: vi.fn(),
  addDoc: m.write,
  updateDoc: m.write,
  deleteDoc: m.write,
}));
import Page from "./page";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.company = "company-a";
  m.user = { uid: "synthetic-user" };
  m.error = null;
  m.rows = [
    {
      id: "synthetic-leave",
      companyId: "company-a",
      employeeName: "Pessoa sintética",
      status: "Em Análise",
      createdAt: "2026-01-05T12:00:00Z",
    },
  ];
  m.write.mockReset();
});
afterEach(async () => v.cleanup());

describe("medical leave history", () => {
  it("opens the authorized current records without writing anything", async () => {
    await v.render(<Page />);
    await v.click("Histórico");
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Histórico de afastamentos");
    expect(dialog?.textContent).toContain("Pessoa sintética");
    expect(dialog?.textContent).toContain("Em Análise");
    expect(dialog?.textContent).toContain("05/01/2026");
    expect(m.write).not.toHaveBeenCalled();
  });
  it("resets the history view when the selected company changes", async () => {
    await v.render(<Page />);
    await v.click("Histórico");
    m.company = "company-b";
    m.rows = [];
    await v.render(<Page />);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Pessoa sintética");
  });
  it("reports a failed query without showing a false empty history", async () => {
    m.error = Error("permission-denied");
    await v.render(<Page />);
    expect(v.container.textContent).toContain("consulta indisponível");
    expect(v.container.querySelector('[role="dialog"]')).toBeNull();
  });
  it("shows a confirmed empty history and clears it on logout", async () => {
    m.rows = [];
    await v.render(<Page />);
    await v.click("Histórico");
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      "Nenhum afastamento disponível nesta consulta"
    );
    m.user = null;
    await v.render(<Page />);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(v.container.textContent).toBe("");
    expect(m.write).not.toHaveBeenCalled();
  });
});
