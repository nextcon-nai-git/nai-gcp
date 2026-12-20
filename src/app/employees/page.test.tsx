import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  user: { uid: "a", getIdToken: vi.fn() } as {
    uid: string;
    getIdToken: ReturnType<typeof vi.fn>;
  } | null,
  scope: { activeClientId: "all", isGlobalStaff: true, isAuthorizedProvider: false },
  fetch: vi.fn(),
  scopedError: false,
  examsError: false,
  add: vi.fn(),
  update: vi.fn(),
  toast: vi.fn(),
  extract: vi.fn(),
  token: vi.fn(),
  draft: null as unknown,
  profile: { role: "ADMIN", companyId: null as string | null, tenantId: null as string | null },
}));
const db = {};
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: m.user, ...m.profile, servedCompanies: [] }),
  useFirestore: () => db,
  useMemoFirebase: (f: () => unknown) => f(),
  useCollection: (path: unknown) => ({
    data:
      typeof path === "string" && path.endsWith("/employees")
        ? rows.filter((row) => row.companyId === m.scope.activeClientId)
        : [],
    isLoading: false,
    error:
      typeof path === "string" &&
      ((m.scopedError && path.endsWith("/employees")) || (m.examsError && path.endsWith("/exams")))
        ? new Error("offline")
        : null,
  }),
}));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => m.scope }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));
vi.mock("@/ai/flows/document-ocr-autofill-flow", () => ({
  extractDocumentAutofillData: m.extract,
}));
vi.mock("@/components/employees/employee-create-dialog", () => ({
  EmployeeCreateDialog: (p: { open: boolean; initialValues: unknown }) => {
    m.draft = p.initialValues;
    return p.open ? <p>Revisar antes de salvar</p> : null;
  },
}));
vi.mock("@/components/medical/exam-history-chart", () => ({ ExamHistoryChart: () => null }));
vi.mock("@/components/documents/document-upload-field", () => ({
  DocumentUploadField: () => null,
}));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...v: string[]) => v.join("/"),
  doc: (_db: unknown, ...v: string[]) => v.join("/"),
  query: (base: unknown) => base,
  orderBy: vi.fn(),
  where: vi.fn(),
  serverTimestamp: () => "server-time",
  addDoc: m.add,
  updateDoc: m.update,
  arrayUnion: vi.fn(),
  arrayRemove: vi.fn(),
}));
import Page from "./page";
let v: ReturnType<typeof ui>;
const rows = [
  {
    id: "shared",
    companyId: "a",
    name: "Pessoa sintética A",
    cpf: "sintético",
    job_role: { title: "Assistente" },
    nextAsoDate: "2020-01-01",
  },
  {
    id: "shared",
    companyId: "b",
    name: "Pessoa sintética B",
    job_role: { title: "Analista" },
    nextAsoDate: "2099-01-01",
  },
  { id: "archived", companyId: "a", name: "Pessoa arquivada", isArchived: true },
];
const res = (body: unknown, ok = true) => ({ ok, json: async () => body });
beforeEach(() => {
  v = ui();
  m.scopedError = false;
  m.examsError = false;
  m.user = { uid: "a", getIdToken: vi.fn().mockResolvedValue("token-a") };
  m.scope = { activeClientId: "all", isGlobalStaff: true, isAuthorizedProvider: false };
  m.profile = { role: "ADMIN", companyId: null, tenantId: null };
  m.fetch.mockReset().mockResolvedValue(res({ employees: rows, truncated: false }));
  m.update.mockReset().mockResolvedValue(undefined);
  m.add.mockReset().mockResolvedValue({ id: "synthetic-exam" });
  m.toast.mockReset();
  m.extract.mockReset();
  m.token.mockReset().mockResolvedValue("token");
  m.draft = null;
  vi.stubGlobal("fetch", m.fetch);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(async () => {
  await v.cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function archive() {
  await act(async () =>
    v.container.querySelector<HTMLButtonElement>('button[title="Arquivar Colaborador"]')!.click()
  );
}
async function openEmployee(name: string) {
  const row = [...v.container.querySelectorAll<HTMLTableRowElement>("tbody tr")].find((item) =>
    item.textContent?.includes(name)
  );
  expect(row).toBeDefined();
  await act(async () => row!.click());
}
async function openExam() {
  await v.render(<Page />);
  await openEmployee("Pessoa sintética A");
  await act(async () =>
    v.button("Histórico").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
  );
  await v.click("Lançar Exame");
  await v.input('[role="dialog"] input[type="number"]', "95");
  await v.input('[role="dialog"] input[type="date"]', "2026-11-30");
}
async function openExtraction() {
  await v.render(<Page />);
  await v.click("Captura NAI");
  await v.input("textarea", "Nome: Pessoa sintética\nCPF: 52998224725");
}
describe("employee directory", () => {
  it("allows clinical history for a legacy internal administrator", async () => {
    m.profile = { role: "ADMIN", companyId: "nextcon", tenantId: null };
    await v.render(<Page />);
    await openEmployee("Pessoa sintética A");
    expect(v.button("Histórico").disabled).toBe(false);
  });
  it.each(["OPERATIONS", "PROVIDER", "CLIENT_ADMIN"])(
    "does not grant clinical history to %s",
    async (role) => {
      m.profile = { role, companyId: "a", tenantId: "a" };
      m.scope = { activeClientId: "a", isGlobalStaff: false, isAuthorizedProvider: false };
      await v.render(<Page />);
      await openEmployee("Pessoa sintética A");
      expect(v.button("Histórico").disabled).toBe(true);
      expect(m.add).not.toHaveBeenCalled();
    }
  );
  it("serializes clinical result writes and confirms only after persistence", async () => {
    const pending = deferred<unknown>();
    m.add.mockReturnValueOnce(pending.promise);
    await openExam();
    await v.click("Salvar no Histórico Analítico");
    await v.click("Salvar no Histórico Analítico");
    expect(m.add).toHaveBeenCalledTimes(1);
    expect(m.toast).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ id: "confirmed" }));
    expect(m.add).toHaveBeenCalledWith(
      "companies/a/employees/shared/exams",
      expect.objectContaining({ value: 95, date: "2026-11-30", createdBy: "a" })
    );
    expect(m.toast).toHaveBeenCalledTimes(1);
    expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Exame Registrado" }));
  });
  it("rejects an empty collection date and preserves a failed result for retry", async () => {
    await openExam();
    await v.input('[role="dialog"] input[type="date"]', "");
    await v.click("Salvar no Histórico Analítico");
    expect(m.add).not.toHaveBeenCalled();
    await v.input('[role="dialog"] input[type="date"]', "2026-11-30");
    m.add.mockRejectedValueOnce(Error("permission-denied"));
    await v.click("Salvar no Histórico Analítico");
    expect(document.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe("95");
    await v.click("Salvar no Histórico Analítico");
    expect(m.add).toHaveBeenCalledTimes(2);
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Exame Registrado" })
    );
  });
  it("does not announce a clinical result after the selected company changes", async () => {
    const pending = deferred<unknown>();
    m.add.mockReturnValueOnce(pending.promise);
    await openExam();
    await v.click("Salvar no Histórico Analítico");
    m.scope.activeClientId = "b";
    await v.render(<Page />);
    await act(async () => pending.resolve({ id: "confirmed" }));
    expect(m.toast).not.toHaveBeenCalled();
  });
  it("does not start cancelled document extraction after delayed credentials", async () => {
    const pending = deferred<string>();
    m.token.mockReturnValueOnce(pending.promise);
    await openExtraction();
    await v.click("Executar Pré-cadastro");
    await v.click("Close");
    await act(async () => pending.resolve("old-token"));
    expect(m.extract).not.toHaveBeenCalled();
    expect(m.toast).not.toHaveBeenCalled();
  });
  it.each(["edit", "close", "session"])(
    "discards an extracted draft after %s invalidates the request",
    async (change) => {
      const pending = deferred<unknown>();
      m.extract.mockReturnValueOnce(pending.promise);
      await openExtraction();
      await v.click("Executar Pré-cadastro");
      expect(m.extract).toHaveBeenCalledOnce();
      if (change === "edit") await v.input("textarea", "Nome: Outra pessoa sintética");
      else if (change === "close") await v.click("Close");
      else {
        m.scope.activeClientId = "b";
        await v.render(<Page />);
      }
      await act(async () => pending.resolve({ nomeCompleto: "Pessoa antiga" }));
      expect(m.draft).toBeNull();
      expect(m.toast).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toContain("Revisar antes de salvar");
    }
  );
  it("opens an administrative edit form for the selected employee", async () => {
    await v.render(<Page />);
    await openEmployee("Pessoa sintética B");
    await v.click("Editar Cadastro");
    expect(document.body.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
      "Pessoa sintética B"
    );
    expect(m.update).not.toHaveBeenCalled();
  });
  it("explains when the original ASO is not linked instead of offering an inert action", async () => {
    await v.render(<Page />);
    await openEmployee("Pessoa sintética A");
    expect(v.button("Abrir ASO Atual").disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "O ASO original não está vinculado a este cadastro"
    );
  });
  it("updates only administrative fields on the selected company's record", async () => {
    await v.render(<Page />);
    await openEmployee("Pessoa sintética B");
    await v.click("Editar Cadastro");
    await v.input('input[name="name"]', "  Pessoa sintética revisada  ");
    await v.input('input[name="jobTitle"]', "  Analista de testes  ");
    await v.input('input[name="department"]', "  Unidade de teste  ");
    await v.submit();
    expect(m.update).toHaveBeenCalledWith("companies/b/employees/shared", {
      name: "Pessoa sintética revisada",
      "job_role.title": "Analista de testes",
      jobTitle: "Analista de testes",
      department: "Unidade de teste",
      updatedAt: "server-time",
    });
    expect(m.toast).toHaveBeenCalledWith({ title: "Cadastro atualizado" });
  });
  it("validates an edit before writing and keeps the draft on failure for retry", async () => {
    await v.render(<Page />);
    await openEmployee("Pessoa sintética A");
    await v.click("Editar Cadastro");
    await v.input('input[name="name"]', "   ");
    await v.submit();
    expect(m.update).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Informe nome com 3 a 180");
    await v.input('input[name="name"]', "Pessoa sintética revisada");
    m.update.mockRejectedValueOnce(Error("permission-denied"));
    await v.submit();
    expect(document.body.textContent).toContain("Não foi possível atualizar o cadastro");
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
      "Pessoa sintética revisada"
    );
    expect(m.toast).not.toHaveBeenCalled();
    await v.submit();
    expect(m.update).toHaveBeenCalledTimes(2);
    expect(m.toast).toHaveBeenCalledWith({ title: "Cadastro atualizado" });
  });
  it("serializes edit submissions and ignores confirmation after the company changes", async () => {
    const pending = deferred<void>();
    m.update.mockReturnValueOnce(pending.promise);
    await v.render(<Page />);
    await openEmployee("Pessoa sintética A");
    await v.click("Editar Cadastro");
    await v.submit();
    await v.submit();
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.toast).not.toHaveBeenCalled();
    m.scope.activeClientId = "b";
    await v.render(<Page />);
    await act(async () => pending.resolve());
    expect(m.toast).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
  it("limits editing to the authorized administrative role", async () => {
    m.profile = { role: "HR", tenantId: "a", companyId: "a" };
    m.scope = { activeClientId: "a", isGlobalStaff: false, isAuthorizedProvider: false };
    await v.render(<Page />);
    await openEmployee("Pessoa sintética A");
    expect(v.button("Editar Cadastro").disabled).toBe(true);
    expect(document.body.textContent).toContain("acesso de consulta ao cadastro administrativo");
    expect(m.update).not.toHaveBeenCalled();
  });
  it("displays queried dates and hides archived rows", async () => {
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Pessoa sintética A");
    expect(v.container.textContent).toContain("Vencido");
    expect(v.container.textContent).toContain("Regular");
    expect(v.container.textContent).not.toContain("Pessoa arquivada");
    await v.input('input[placeholder^="Pesquisar"]', "Pessoa sintética B");
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
  });
  it("shows query failure and retries", async () => {
    m.fetch.mockResolvedValueOnce(res({}, false));
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Não foi possível consultar");
    await v.click("Tentar novamente");
    expect(v.container.textContent).toContain("Pessoa sintética A");
  });
  it("discloses partial results", async () => {
    m.fetch.mockResolvedValueOnce(res({ employees: rows, truncated: true }));
    await v.render(<Page />);
    expect(v.container.textContent).toContain("até 1.000 colaboradores");
  });
  it("does not archive without confirmation", async () => {
    await v.render(<Page />);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    await archive();
    expect(m.update).not.toHaveBeenCalled();
  });
  it("keeps records when archiving fails", async () => {
    await v.render(<Page />);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    m.update.mockRejectedValueOnce(Error("denied"));
    await archive();
    expect(v.container.textContent).toContain("Pessoa sintética A");
    expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Erro ao arquivar" }));
  });
  it("archives only the selected company when employee IDs repeat", async () => {
    await v.render(<Page />);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await archive();
    expect(m.update).toHaveBeenCalledWith("companies/a/employees/shared", {
      isArchived: true,
      archivedAt: "server-time",
    });
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
    expect(v.container.textContent).toContain("Pessoa sintética B");
  });
  it("starts a manual draft without persisting", async () => {
    await v.render(<Page />);
    await v.click("Novo Colaborador");
    expect(v.container.textContent).toContain("Revisar antes de salvar");
    expect(m.update).not.toHaveBeenCalled();
  });
  it("clears data on logout and cancels pending credential reads", async () => {
    const p = deferred<string>();
    m.user!.getIdToken.mockReturnValueOnce(p.promise);
    await v.render(<Page />);
    m.user = null;
    await v.render(<Page />);
    await act(async () => p.resolve("stale"));
    expect(m.fetch).not.toHaveBeenCalled();
    expect(v.container.textContent).toBe("");
  });
  it("does not offer archiving to a read-only user in either place", async () => {
    m.profile = { role: "HR", tenantId: "a", companyId: "a" };
    m.scope = { activeClientId: "a", isGlobalStaff: false, isAuthorizedProvider: false };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await v.render(<Page />);
    await archive();
    expect(confirm).not.toHaveBeenCalled();
    await openEmployee("Pessoa sintética A");
    expect(v.button("Arquivar Colaborador").disabled).toBe(true);
    expect(m.update).not.toHaveBeenCalled();
  });
  it("serializes archiving and discards a stale completion after switching units", async () => {
    const pending = deferred<void>();
    m.update.mockReturnValueOnce(pending.promise);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await v.render(<Page />);
    await archive();
    await archive();
    expect(m.update).toHaveBeenCalledTimes(1);
    m.scope.activeClientId = "b";
    await v.render(<Page />);
    await act(async () => pending.resolve());
    expect(m.toast).not.toHaveBeenCalled();
    expect(v.container.textContent).toContain("Pessoa sintética B");
  });
  it("ignores failed archive messages on logout", async () => {
    const pending = deferred<void>();
    m.update.mockReturnValueOnce(pending.promise);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await v.render(<Page />);
    await archive();
    m.user = null;
    await v.render(<Page />);
    await act(async () => pending.reject(new Error("access")));
    expect(m.toast).not.toHaveBeenCalled();
  });
  it("matches names without accent or extra spaces and accepts CPF digits", async () => {
    m.fetch.mockResolvedValueOnce(
      res({
        employees: [
          { ...rows[0], cpf: "000.111.222-00", job_role: undefined, jobTitle: "Mecânico" },
          rows[1],
        ],
        truncated: false,
      })
    );
    await v.render(<Page />);
    await v.input('input[placeholder^="Pesquisar"]', "  PESSOA   sintetica A ");
    expect(v.container.textContent).toContain("Pessoa sintética A");
    expect(v.container.textContent).toContain("Mecânico");
    await v.input('input[placeholder^="Pesquisar"]', "0001112");
    expect(v.container.textContent).toContain("Pessoa sintética A");
    expect(v.container.textContent).not.toContain("Pessoa sintética B");
    await v.input('input[placeholder^="Pesquisar"]', "CPF0001112");
    expect(v.container.textContent).toContain("Nenhum registro");
  });
  it("separates overdue, expiring today, unknown and later due dates, excluding archives", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-20T02:59:00Z"));
      m.fetch.mockResolvedValueOnce(
        res({
          employees: [
            ...rows,
            { id: "today", companyId: "a", name: "Agora", nextAsoDate: "2026-12-19" },
            { id: "soon", companyId: "a", name: "Alvo", nextAsoDate: "2027-01-18" },
            { id: "later", companyId: "a", name: "Depois", nextAsoDate: "2027-01-19" },
            { id: "bad", companyId: "a", name: "Sem prazo", nextAsoDate: "2026-02-31" },
          ],
          truncated: false,
        })
      );
      await v.render(<Page />);
      const filter = 'select[aria-label="Vencimento do ASO"]';
      expect(v.container.textContent).toContain("6 de 6");
      await v.input(filter, "overdue");
      expect(v.container.textContent).toContain("1 de 6");
      expect(v.container.textContent).toContain("Pessoa sintética A");
      await v.input(filter, "soon");
      expect(v.container.textContent).toContain("2 de 6");
      expect(v.container.textContent).toContain("Agora");
      expect(v.container.textContent).toContain("Alvo");
      expect(v.container.textContent).not.toContain("Depois");
      await v.input(filter, "pending");
      expect(v.container.textContent).toContain("Sem prazo");
      await v.input(filter, "regular");
      expect(v.container.textContent).toContain("Depois");
      await v.input('input[placeholder^="Pesquisar"]', "Pessoa");
      expect(v.container.textContent).toContain("1 de 6");
      await v.click("Limpar filtros");
      expect(v.container.textContent).toContain("6 de 6");
    } finally {
      vi.useRealTimers();
    }
  });
  it("shows a company query failure instead of a false empty result", async () => {
    m.scope.activeClientId = "a";
    m.scopedError = true;
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Não foi possível consultar");
    expect(v.container.textContent).not.toContain("Nenhum registro");
    expect(v.container.textContent).not.toContain("Pessoa sintética");
    m.scopedError = false;
    await v.click("Tentar novamente");
    expect(v.container.textContent).toContain("Pessoa sintética A");
  });
  it("discards an unexpected global payload and clears a prior truncation notice", async () => {
    m.fetch
      .mockResolvedValueOnce(res({ employees: rows, truncated: true }))
      .mockResolvedValueOnce(res({ employees: {}, truncated: true }));
    await v.render(<Page />);
    expect(v.container.textContent).toContain("1.000");
    await openEmployee("Pessoa sintética A");
    await v.click("Editar Cadastro");
    await v.submit();
    expect(v.container.textContent).toContain("Não foi possível consultar");
    expect(v.container.textContent).not.toContain("1.000");
    expect(v.container.textContent).not.toContain("Nenhum registro");
  });

  it("does not show an empty history or invite writes when the history query failed", async () => {
    m.examsError = true;
    await v.render(<Page />);
    await openEmployee("Pessoa sintética A");
    await act(async () =>
      v.button("Histórico").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
    );
    expect(document.body.textContent).toContain("Não foi possível consultar o histórico");
    expect(document.body.textContent).not.toContain("Nenhum dado analítico");
    expect(v.button("Lançar Exame").disabled).toBe(true);
    expect(m.add).not.toHaveBeenCalled();
  });
  it("clears a cancelled clinical draft before opening another file", async () => {
    await openExam();
    const dismiss = async () =>
      act(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
    await dismiss();
    await dismiss();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await openEmployee("Pessoa sintética B");
    await act(async () =>
      v.button("Histórico").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
    );
    await v.click("Lançar Exame");
    expect(
      document.querySelector<HTMLInputElement>('[role="dialog"] input[type="number"]')?.value
    ).toBe("");
    expect(m.add).not.toHaveBeenCalled();
  });
  it("asks for a specific unit outside of a cross-company administrative view", async () => {
    m.scope.isGlobalStaff = false;
    m.profile.role = "OPERATIONS";
    await v.render(<Page />);
    expect(m.fetch).not.toHaveBeenCalled();
    expect(v.container.textContent).toContain("Selecione uma unidade");
    expect(v.container.textContent).not.toContain("Nenhum registro");
  });
});
