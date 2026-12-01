import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui, deferred } from "../../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  user: { uid: "staff-a" } as any,
  role: "SUPER_ADMIN",
  tenantId: "",
  companyId: "",
  loading: false,
  company: "company-a",
  global: true,
  db: {} as any,
  transaction: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  toast: vi.fn(),
  push: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({
    user: m.user,
    role: m.role,
    tenantId: m.tenantId,
    companyId: m.companyId,
    isUserLoading: m.loading,
  }),
  useFirestore: () => m.db,
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: m.company, isGlobalStaff: m.global }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock("firebase/firestore", () => ({
  collection: (_db: any, name: string) => name,
  doc: (root: any, ...path: string[]) => (path.length ? path.join("/") : `${root}/draft-test`),
  runTransaction: m.transaction,
  serverTimestamp: () => "SERVER_TIME",
}));
import Page from "./page";
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.user = { uid: "staff-a" };
  m.role = "SUPER_ADMIN";
  m.tenantId = "";
  m.companyId = "";
  m.company = "company-a";
  m.global = true;
  m.loading = false;
  m.db = {};
  for (const mock of [m.transaction, m.get, m.set, m.toast, m.push, m.fetch]) mock.mockReset();
  m.get.mockImplementation(async (ref: string) => ({
    exists: () => ref.startsWith("companies/"),
    data: () => ({}),
  }));
  m.transaction.mockImplementation(async (_db: any, callback: any) =>
    callback({ get: m.get, set: m.set })
  );
  m.fetch.mockResolvedValue({ ok: false, json: async () => ({ error: "API key required" }) });
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await v.cleanup();
  vi.unstubAllGlobals();
});
async function fill() {
  await v.render(<Page />);
  await v.input("textarea", "Relato sintético para revisão da equipe.");
  await v.input('input[placeholder="Ex: Galpão de Pintura - Linha B"]', "Local sintético");
}
describe("internal incident intake", () => {
  it("records the selected company with authenticated attribution and review pending", async () => {
    await fill();
    await v.submit();
    expect(m.set).toHaveBeenCalledWith(
      "incidents/draft-test",
      expect.objectContaining({
        companyId: "company-a",
        reporterId: "staff-a",
        status: "PROTOCOLADO",
        analysisStatus: "PENDING_REVIEW",
        source: "NAI_UI",
      })
    );
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.push).toHaveBeenCalledWith("/accidents");
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Ocorrência registrada para revisão" })
    );
  });
  it.each(["all", "unauthorized", ""])("rejects missing concrete company %s", async (company) => {
    m.company = company;
    await fill();
    await v.submit();
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it.each(["CLIENT_ADMIN", "PROVIDER", "OPERATIONS"])(
    "keeps internal intake unavailable to %s",
    async (role) => {
      m.role = role;
      m.global = false;
      await fill();
      await v.submit();
      expect(m.transaction).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain("equipe interna autorizada");
    }
  );
  it("validates description even when HTML validation is bypassed", async () => {
    await fill();
    await v.input("textarea", "   ");
    await v.submit();
    expect(m.transaction).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Confira os dados da ocorrência" })
    );
  });
  it("prevents duplicate submits and waits for persistence", async () => {
    await fill();
    const pending = deferred<void>();
    m.transaction.mockReturnValue(pending.promise);
    await v.submit();
    await v.submit();
    expect(m.transaction).toHaveBeenCalledOnce();
    expect(m.push).not.toHaveBeenCalled();
    expect(document.querySelector("fieldset")?.disabled).toBe(true);
    await act(async () => pending.resolve());
    expect(m.push).toHaveBeenCalledOnce();
  });
  it("preserves a failed draft and its document identity for retry", async () => {
    await fill();
    m.transaction.mockRejectedValueOnce(Error("permission denied"));
    await v.submit();
    expect(document.querySelector("textarea")?.value).toContain("Relato sintético");
    expect(m.push).not.toHaveBeenCalled();
    await v.submit();
    expect(m.set).toHaveBeenCalledWith("incidents/draft-test", expect.any(Object));
  });
  it("does not overwrite an incident already received on retry", async () => {
    await fill();
    const previous = {
      companyId: "company-a",
      reporterId: "staff-a",
      type: "QUASE_ACIDENTE",
      description: "Relato sintético para revisão da equipe.",
      location: "Local sintético",
      source: "NAI_UI",
      status: "EM_ANALISE",
    };
    m.get.mockResolvedValue({ exists: () => true, data: () => previous });
    await v.submit();
    expect(m.set).not.toHaveBeenCalled();
    expect(m.push).toHaveBeenCalledWith("/accidents");
  });
  it("does not overwrite a previous receipt with changed contents", async () => {
    await fill();
    m.get.mockResolvedValue({
      exists: () => true,
      data: () => ({ source: "NAI_UI", description: "Outro relato" }),
    });
    await v.submit();
    expect(m.set).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "destructive" }));
  });
  it.each(["missing", "deleted"])("does not create records for a %s company", async (state) => {
    await fill();
    m.get.mockImplementation(async (ref: string) => ({
      exists: () => ref.startsWith("companies/") && state === "deleted",
      data: () => ({ isDeleted: state === "deleted" }),
    }));
    await v.submit();
    expect(m.set).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
  });
  it.each(
    ["company", "role", "user"].flatMap((context) =>
      ["receipt", "company"].map((read) => ({ context, read }))
    )
  )(
    "does not write after $context changes during the $read transaction read",
    async ({ context, read }) => {
      await fill();
      const pending = deferred<{ exists: () => boolean; data: () => Record<string, unknown> }>();
      if (read === "company")
        m.get.mockResolvedValueOnce({ exists: () => false, data: () => ({}) });
      m.get.mockReturnValueOnce(pending.promise);
      await v.submit();
      expect(m.get.mock.lastCall?.[0]).toBe(
        read === "receipt" ? "incidents/draft-test" : "companies/company-a"
      );
      if (context === "company") m.company = "company-b";
      if (context === "user") m.user = { uid: "staff-b" };
      if (context === "role") {
        m.role = "CLIENT_ADMIN";
        m.global = false;
      }
      await v.render(<Page />);
      await act(async () =>
        pending.resolve({ exists: () => read === "company", data: () => ({}) })
      );
      expect(m.set).not.toHaveBeenCalled();
      expect(m.push).not.toHaveBeenCalled();
      expect(m.toast).not.toHaveBeenCalled();
      expect(document.querySelector("textarea")?.value).toBe("");
    }
  );
  it("does not apply a late receipt to another company or account", async () => {
    await fill();
    const pending = deferred<void>();
    m.transaction.mockReturnValue(pending.promise);
    await v.submit();
    m.company = "company-b";
    await v.render(<Page />);
    await act(async () => pending.resolve());
    expect(m.toast).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
    expect(document.querySelector("textarea")?.value).toBe("");
  });
  it("invalidates the draft when the same account loses its role", async () => {
    await fill();
    m.global = false;
    m.role = "CLIENT_ADMIN";
    await v.render(<Page />);
    expect(document.querySelector("textarea")?.value).toBe("");
    await v.submit();
    expect(m.transaction).not.toHaveBeenCalled();
  });
});
