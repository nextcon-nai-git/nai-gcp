// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
let output = "";
const render = (element: React.ReactNode) => {
  output = renderToStaticMarkup(element);
};
const state = vi.hoisted(() => ({
  company: null as unknown,
  error: null as unknown,
  employees: [] as unknown[],
  active: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "synthetic-company" }) }));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("firebase/firestore", () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  query: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("@/firebase", () => ({
  useFirestore: () => ({}),
  useStorage: () => ({}),
  useUser: () => ({ user: { uid: "staff" }, role: "ADMIN" }),
  useMemoFirebase: () => null,
  useDoc: () => ({ data: state.company, error: state.error, isLoading: false }),
  useCollection: () => ({ data: state.employees, error: null, isLoading: false }),
}));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({ setActiveClientId: state.active, isGlobalStaff: true }),
}));
vi.mock("@/components/clients/client-documents", () => ({
  ClientDocuments: () => <div>Documentos persistidos</div>,
}));
import ClientPage from "@/app/clients/[id]/page";

beforeEach(() => {
  output = "";
  state.company = null;
  state.error = null;
  state.employees = [];
  state.active.mockClear();
});
describe("Client cockpit source integrity", () => {
  it("does not invent an unknown company", () => {
    render(<ClientPage />);
    expect(output).toContain("Cliente não encontrado");
    expect(state.active).not.toHaveBeenCalled();
  });
  it("does not substitute sample data after an access failure", () => {
    state.error = new Error("permission-denied");
    render(<ClientPage />);
    expect(output).toContain('role="alert"');
    expect(output).not.toContain("Documentos persistidos");
  });
  it("shows only saved employees and never assumes ASO validity", () => {
    state.company = { id: "synthetic-company", name: "Empresa teste", active: false };
    state.employees = [
      { id: "a", name: "Colaborador salvo", job_role: { title: "Analista" } },
      { id: "b", name: "Excluído", isDeleted: true },
    ];
    render(<ClientPage />);
    expect(output).not.toContain("Logo do cliente");
    expect(output).toContain("Colaborador salvo");
    expect(output).not.toContain("Excluído");
    expect(output).not.toContain("Carlos Eduardo Silva");
    expect(output).not.toContain("100% OK");
    expect(output).not.toContain("eSocial Sincronizado");
  });
  it("displays the saved logo and lets internal admins edit an active client", () => {
    state.company = { name: "Empresa teste", active: true, logoUrl: "/empresa.png" };
    render(<ClientPage />);
    expect(output).toContain('alt="Logo de Empresa teste"');
    expect(output).toContain('src="/empresa.png"');
    expect(output).toContain("Alterar logo");
  });
  it("does not generate employees for an empty unit", () => {
    state.company = { id: "synthetic-company", name: "Empresa teste" };
    render(<ClientPage />);
    expect(output).toContain("Nenhum colaborador cadastrado nesta unidade.");
  });
});
