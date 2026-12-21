import { beforeEach, expect, it, vi } from "vitest";
import { by, find, text, click, change, render } from "./modules-dom";
import { AppContent } from "../components/layout/app-content";
import { AppSidebar } from "../components/layout/app-sidebar";
import { TopNav } from "../components/layout/top-nav";
import { SstJourney } from "../components/dashboard/sst-journey";
const m = vi.hoisted(() => ({
  path: "/clients/test",
  role: "SUPER_ADMIN",
  user: { uid: "u" },
  isMobile: true,
  isGlobalStaff: true,
  activeClientId: "test",
  canBrowseAllCompanies: true,
  authorizedCompanies: ["test", "BRITANIA_JOINVILLE"],
  push: vi.fn(),
  replace: vi.fn(),
  setActiveClientId: vi.fn(),
  setOpenMobile: vi.fn(),
  logout: vi.fn(),
  toast: vi.fn(),
  auth: {},
}));
vi.mock("next/navigation", () => ({ usePathname: () => m.path, useRouter: () => m }));
vi.mock("next/link", () => ({
  default: ({ href, onClick, children }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("../firebase", () => ({
  useAuth: () => m.auth,
  useUser: () => m,
  useFirestore: () => ({}),
  useMemoFirebase: (fn) => fn(),
  useDoc: () => ({ data: { name: "Teste", role: m.role } }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => m }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));
vi.mock("../hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({
    data: m.authorizedCompanies.map((id) => ({ id, name: id })),
    isLoading: false,
  }),
}));
vi.mock("firebase/auth", () => ({ signOut: m.logout }));
vi.mock("firebase/firestore", () => ({ doc: vi.fn() }));
vi.mock("../components/commercial/nai-floating-widget", () => ({ NaiFloatingWidget: () => null }));
vi.mock("../components/layout/offline-sync-badge", () => ({ OfflineSyncBadge: () => null }));
vi.mock("../components/feedback/platform-feedback", () => ({ PlatformFeedback: () => null }));
vi.mock("../components/layout/global-command-palette", () => ({
  GlobalCommandPalette: () => null,
}));
vi.mock("../components/ui/sidebar", () => {
  const Group = ({ children }) => <div>{children}</div>;
  return {
    useSidebar: () => m,
    SidebarProvider: Group,
    SidebarInset: Group,
    Sidebar: Group,
    SidebarContent: Group,
    SidebarFooter: Group,
    SidebarHeader: Group,
    SidebarMenu: Group,
    SidebarGroup: Group,
    SidebarGroupLabel: Group,
    SidebarMenuButton: Group,
    SidebarMenuItem: Group,
  };
});
vi.mock("../components/ui/select", () => ({
  Select: ({ children, onValueChange, value }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {children}
    </select>
  ),
  SelectContent: ({ children }) => children,
  SelectTrigger: () => null,
  SelectItem: ({ value, textValue }) => <option value={value}>{textValue}</option>,
}));
vi.mock("../components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }) => children,
  DropdownMenuContent: ({ children }) => children,
  DropdownMenuTrigger: () => null,
  DropdownMenuSeparator: () => null,
  DropdownMenuItem: ({ onClick, children }) => <button onClick={onClick}>{children}</button>,
}));
beforeEach(() => {
  vi.clearAllMocks();
  m.path = "/clients/test";
  m.role = "SUPER_ADMIN";
});
it("fecha a gaveta móvel ao navegar, ao dispensar e ao trocar de rota", async () => {
  await render(<AppSidebar />);
  expect(m.setOpenMobile).toHaveBeenCalledWith(false);
  m.setOpenMobile.mockClear();
  await click(find('[aria-label="Fechar Menu"]'));
  await click(find("details a"));
  expect(m.setOpenMobile.mock.calls).toEqual([[false], [false]]);
});
it("usa a página agrupada da Britânia no painel de clientes e abre o perfil", async () => {
  await render(<TopNav />);
  await change("select", "BRITANIA_JOINVILLE");
  expect(m.setActiveClientId).toHaveBeenCalledWith("BRITANIA_JOINVILLE");
  expect(m.push).toHaveBeenCalledWith("/clients/grupo-britania");
  await click("Perfil & Config");
  expect(m.push).toHaveBeenLastCalledWith("/settings");
});
it("não renderiza operações financeiras para prestadores e permite sair do portal restrito", async () => {
  m.role = "PROVIDER";
  m.path = "/financial";
  await render(<AppContent>Dados financeiros</AppContent>);
  expect(text()).toContain("Acesso restrito");
  expect(text()).not.toContain("Dados financeiros");
  m.role = "SCOPED_PROVIDER";
  m.path = "/expert";
  await render(<AppContent>Carteira</AppContent>);
  await click("Sair");
  expect(m.logout).toHaveBeenCalledWith(m.auth);
});
it("oferece recarregar a conta pendente mesmo se a saída falha", async () => {
  m.role = "USER";
  m.logout.mockRejectedValueOnce(Error("offline"));
  const location = { href: window.location.href, origin: window.location.origin, reload: vi.fn() };
  vi.stubGlobal(
    "window",
    new Proxy(window, {
      get(target, key) {
        return key === "location" ? location : Reflect.get(target, key, target);
      },
    })
  );
  await render(<AppContent>Restrito</AppContent>);
  await click("Verificar novamente");
  await click("Entrar com outra conta");
  expect(location.reload).toHaveBeenCalledTimes(2);
});
it("muda os atalhos da jornada conforme a seleção", async () => {
  await render(<SstJourney companyId="test" />);
  await click("Organizar exames");
  expect(by("Organizar exames").getAttribute("aria-pressed")).toBe("true");
  expect(find('a[href="/health-control?tab=agendamento"]')).toBeTruthy();
});
