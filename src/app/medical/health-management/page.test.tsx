import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  uid: "operator-a",
  tenant: null as string | null,
  served: ["company-a"],
  userError: null as Error | null,
  role: "SUPER_ADMIN",
  global: true,
  client: "all",
  error: null as Error | null,
  loading: false,
  userLoading: false,
  query: vi.fn(),
  rows: [] as Array<Record<string, unknown>>,
  read: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useFirestore: () => "db",
  useUser: () => ({
    user: mock.uid ? { uid: mock.uid } : null,
    role: mock.role,
    isUserLoading: mock.userLoading,
    tenantId: mock.tenant,
    servedCompanies: mock.served,
    userError: mock.userError,
  }),
  useMemoFirebase: (factory: () => unknown) => factory(),
  useCollection: (target: unknown) => {
    mock.read(target);
    return { data: mock.rows, error: mock.error, isLoading: mock.loading };
  },
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ activeClientId: mock.client, isGlobalStaff: mock.global }),
}));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, path: string) => path,
  query: mock.query,
  orderBy: (field: string, direction: string) => ({ field, direction }),
  where: (field: string, operator: string, value: string) => ({ field, operator, value }),
  limit: (count: number) => ({ limit: count }),
}));
vi.mock("@/components/medical/modals/NewAttendanceModal", () => ({
  NewAttendanceModal: () => <input aria-label="Rascunho de atendimento" />,
}));
vi.mock("@/components/medical/tabs/AttendanceTab", () => ({
  AttendanceTab: ({
    attendances,
    loading,
  }: {
    attendances: Array<{ employeeName: string }>;
    loading: boolean;
  }) => (
    <div>
      {loading
        ? "Carregando lista"
        : attendances.map((row, i) => <p key={i}>{row.employeeName}</p>)}
    </div>
  ),
}));
import Page from "./page";
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  mock.uid = "operator-a";
  mock.tenant = null;
  mock.served = ["company-a"];
  mock.userError = null;
  mock.role = "SUPER_ADMIN";
  mock.global = true;
  mock.client = "all";
  mock.error = null;
  mock.loading = false;
  mock.userLoading = false;
  mock.rows = [];
  mock.query.mockImplementation((...parts) => parts);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const render = () => act(async () => root.render(<Page />));
describe("health management source and access states", () => {
  it.each(["OPERATIONS", "HR", "ENGINEER", "PROVIDER", "SCOPED_PROVIDER", "GUEST"])(
    "does not query clinical records for %s",
    async (role) => {
      mock.role = role;
      await render();
      expect(mock.query).not.toHaveBeenCalled();
      expect(mock.read).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Seu perfil não pode consultar dados clínicos");
    }
  );
  it.each(["signed-out", "loading", "suspended"])(
    "não monta o prontuário em sessão %s",
    async (status) => {
      if (status === "signed-out") mock.uid = "";
      if (status === "loading") mock.userLoading = true;
      if (status === "suspended") mock.userError = new Error("profile failed");
      await render();
      expect(mock.query).not.toHaveBeenCalled();
      expect(host.querySelector("input")).toBeNull();
    }
  );
  it("não usa o indicador global para contornar o vínculo da empresa", async () => {
    mock.role = "ADMIN";
    mock.tenant = "company-a";
    for (const client of ["all", "company-b", "unauthorized"]) {
      mock.client = client;
      await render();
      expect(mock.query).not.toHaveBeenCalled();
    }
  });
  it("encerra o atendimento anterior ao trocar operador, perfil, empresa ou vínculos", async () => {
    mock.role = "DOCTOR";
    mock.global = false;
    mock.client = "company-a";
    mock.served = ["company-a", "company-b"];
    const draft = () =>
      host.querySelector<HTMLInputElement>('[aria-label="Rascunho de atendimento"]');
    await render();
    for (const change of [
      { uid: "operator-b" },
      { role: "NURSE" },
      { client: "company-b" },
      { served: ["company-b"] },
    ]) {
      draft()!.value = "Rascunho anterior";
      Object.assign(mock, change);
      await render();
      expect(draft()?.value).toBe("");
    }
    mock.served = [];
    mock.query.mockClear();
    await render();
    expect(draft()).toBeNull();
    expect(mock.query).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Selecione uma empresa autorizada");
  });
  it("does not issue a global query for a scoped professional", async () => {
    mock.role = "NURSE";
    mock.global = false;
    await render();
    expect(mock.query).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Selecione uma empresa autorizada");
  });
  it("scopes the query by company and discloses its result limit", async () => {
    mock.role = "NURSE";
    mock.global = false;
    mock.client = "company-a";
    await render();
    expect(mock.query).toHaveBeenCalledWith(
      "nursing_attendances",
      { field: "companyId", operator: "==", value: "company-a" },
      { field: "timestamp", direction: "desc" },
      { limit: 200 }
    );
    expect(host.textContent).toContain("até 200 registros recentes");
  });
  it("omite registros anteriores ou sem vínculo enquanto a empresa selecionada muda", async () => {
    mock.role = "NURSE";
    mock.global = false;
    mock.client = "company-a";
    mock.served = ["company-a", "company-b"];
    const timestamp = { toDate: () => new Date() };
    mock.rows = [
      { companyId: "company-a", employeeName: "Paciente anterior", timestamp },
      { companyId: "company-b", employeeName: "Paciente atual", timestamp },
      { employeeName: "Sem vínculo", timestamp },
    ];
    await render();
    expect(host.textContent).toContain("Paciente anterior");
    mock.client = "company-b";
    await render();
    expect(host.textContent).toContain("Paciente atual");
    expect(host.textContent).not.toContain("Paciente anterior");
    expect(host.textContent).not.toContain("Sem vínculo");
  });
  it("shows query failure without concluding that there are no records", async () => {
    mock.error = new Error("permission denied");
    await render();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "não significa ausência de registros"
    );
    expect(host.textContent).not.toContain("0 atendimentos");
  });
  it.each([
    ["failed-precondition", "índice do banco de dados"],
    ["permission-denied", "negada pelas regras de acesso"],
  ])("distinguishes %s without exposing backend error contents", async (code, message) => {
    mock.error = Object.assign(new Error("private backend details"), { code });
    await render();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(message);
    if (code === "permission-denied") expect(host.querySelector("input")).toBeNull();
    expect(host.textContent).not.toContain("private backend details");
  });
  it("starts in the current local month without invented health or compliance metrics", async () => {
    const now = new Date();
    mock.rows = [
      {
        employeeName: "Atual",
        createdAt: "2099-01-01T12:00:00Z",
        timestamp: { toDate: () => now },
      },
      { employeeName: "Inválido", createdAt: "bad-date" },
      { employeeName: "Antigo", timestamp: { toDate: () => new Date("2020-01-01T12:00:00Z") } },
    ];
    await render();
    expect((host.querySelector('input[type="month"]') as HTMLInputElement).value).toBe(
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
    );
    expect(host.textContent).toContain("Atual");
    expect(host.textContent).not.toContain("Antigo");
    expect(host.textContent).not.toContain("Inválido");
    expect(host.textContent).not.toContain("94%");
    expect(host.textContent).not.toContain("HIPAA");
    expect(host.textContent).not.toContain("Synced");
  });
});
