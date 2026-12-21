import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { SgiProvider, useSgi } from "./sgi-context";
const state = vi.hoisted(() => ({
  user: { uid: "test-one" } as { uid: string } | null,
  role: "GUEST" as string | null,
  companyId: null as string | null,
  tenantId: null as string | null,
  servedCompanies: [] as string[],
  isUserLoading: false,
  userError: null as Error | null,
}));
vi.mock("@/firebase", () => ({ useUser: () => state }));
let root: Root;
let container: HTMLDivElement;
let selectCompany: ReturnType<typeof useSgi>["setActiveClientId"];
const seen: { activeClientId: string; isGlobalStaff: boolean; isGlobalView: boolean }[] = [];
function Consumer() {
  const value = useSgi();
  React.useLayoutEffect(() => {
    selectCompany = value.setActiveClientId;
  }, [value.setActiveClientId]);
  seen.push({
    activeClientId: value.activeClientId,
    isGlobalStaff: value.isGlobalStaff,
    isGlobalView: value.isGlobalView,
  });
  return (
    <>
      <output>{JSON.stringify(seen.at(-1))}</output>
      <button onClick={() => value.setActiveClientId("company-b")}>Change company</button>
    </>
  );
}
async function render() {
  await act(async () =>
    root.render(
      <SgiProvider>
        <Consumer />
      </SgiProvider>
    )
  );
}
const last = () => seen.at(-1)!;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(state, {
    user: { uid: "test-one" },
    role: "GUEST",
    companyId: null,
    tenantId: null,
    servedCompanies: [],
    isUserLoading: false,
    userError: null,
  });
  localStorage.clear();
  seen.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
});
describe("seleção SGI reflete autorização atual", () => {
  it("preserva uma troca pendente na reemissão do mesmo perfil e ignora após desmontar", async () => {
    state.role = "PROVIDER";
    state.servedCompanies = ["company-a", "company-b"];
    await render();
    const pending = selectCompany;
    state.servedCompanies = [...state.servedCompanies];
    await render();
    await act(async () => pending("company-b"));
    expect(last().activeClientId).toBe("company-b");
    await act(async () => root.render(null));
    await act(async () => pending("company-a"));
    expect(localStorage.getItem("nai_active_client_id:test-one")).toBe("company-b");
  });
  it.each(["ADMIN", "DOCTOR", "PROVIDER"])(
    "não trata marcadores reservados como empresas em %s externo",
    async (role) => {
      state.role = role;
      state.companyId = "company-a";
      state.servedCompanies = ["all", "unauthorized", " ", "company-b"];
      await render();
      expect(last().activeClientId).toBe("company-b");
      await act(async () => selectCompany("all"));
      expect(last().activeClientId).toBe("company-b");
      expect(localStorage.length).toBe(0);
    }
  );
  it("ignora chamadas atrasadas da sessão anterior sem desfazer a escolha atual", async () => {
    state.role = "ADMIN";
    await render();
    const staleSelect = selectCompany;
    state.user = { uid: "test-two" };
    await render();
    await act(async () => selectCompany("company-b"));
    await act(async () => staleSelect("company-a"));
    expect(last().activeClientId).toBe("company-b");
    expect(localStorage.getItem("nai_active_client_id:test-one")).toBeNull();
    expect(localStorage.getItem("nai_active_client_id:test-two")).toBe("company-b");
  });
  it("ignora chamadas do escopo anterior mesmo sem trocar de conta", async () => {
    state.role = "ADMIN";
    await render();
    const staleSelect = selectCompany;
    state.companyId = "company-a";
    await render();
    await act(async () => staleSelect("company-b"));
    expect(last().activeClientId).toBe("company-a");
    expect(localStorage.getItem("nai_active_client_id:test-one")).toBeNull();
  });
  it.each(["ausente", "com erro"])("bloqueia escopo e gravações na sessão %s", async (mode) => {
    state.role = "ADMIN";
    if (mode === "ausente") state.user = null;
    else state.userError = new Error("Perfil indisponível");
    await render();
    await act(async () => selectCompany("company-b"));
    expect(last()).toEqual({
      activeClientId: "unauthorized",
      isGlobalStaff: false,
      isGlobalView: false,
    });
    expect(localStorage.length).toBe(0);
  });
  it.each([null, "GUEST", "DOCTOR", "PROVIDER"])(
    "não concede escopo global a %s sem empresa",
    async (role) => {
      state.role = role;
      localStorage.setItem("nai_active_client_id:test-one", "company-a");
      await render();
      expect(last()).toEqual({
        activeClientId: "unauthorized",
        isGlobalStaff: false,
        isGlobalView: false,
      });
      await act(async () => container.querySelector("button")!.click());
      expect(last().activeClientId).toBe("unauthorized");
    }
  );
  it("isola a preferência por conta, mesmo entre dois administradores e sem remontar", async () => {
    state.role = "ADMIN";
    localStorage.setItem("nai_active_client_id", "legacy");
    localStorage.setItem("nai_active_client_id:test-two", "company-c");
    await render();
    expect(last().activeClientId).toBe("all");
    await act(async () => container.querySelector("button")!.click());
    expect(localStorage.getItem("nai_active_client_id:test-one")).toBe("company-b");
    state.user = { uid: "test-two" };
    const start = seen.length;
    await render();
    expect(seen.slice(start).every((v) => v.activeClientId === "company-c")).toBe(true);
    state.user = { uid: "test-one" };
    await render();
    expect(last().activeClientId).toBe("company-b");
  });
  it("não altera preferências durante a carga de um perfil restrito", async () => {
    Object.assign(state, {
      role: "DOCTOR",
      isUserLoading: true,
      servedCompanies: ["company-a", "company-b"],
    });
    await render();
    await act(async () => container.querySelector("button")!.click());
    expect(localStorage.getItem("nai_active_client_id:test-one")).toBeNull();
    state.isUserLoading = false;
    await render();
    expect(last().activeClientId).toBe("company-a");
  });
  it("preserva seleção global do administrador interno", async () => {
    state.role = "ADMIN";
    await render();
    expect(last()).toEqual({ activeClientId: "all", isGlobalStaff: true, isGlobalView: true });
    await act(async () => container.querySelector("button")!.click());
    expect(last().activeClientId).toBe("company-b");
  });
  it("troca de conta não renderiza a empresa anterior nem por um frame", async () => {
    Object.assign(state, { role: "ADMIN", companyId: null });
    localStorage.setItem("nai_active_client_id:test-one", "company-b");
    await render();
    const start = seen.length;
    Object.assign(state, { role: "ADMIN", companyId: "company-a" });
    await render();
    expect(
      seen.slice(start).every((v) => v.activeClientId === "company-a" && !v.isGlobalStaff)
    ).toBe(true);
    await act(async () => container.querySelector("button")!.click());
    expect(last().activeClientId).toBe("company-a");
  });
  it("prestador sem companyId fica restrito às empresas credenciadas", async () => {
    Object.assign(state, { role: "PROVIDER", servedCompanies: ["company-a"] });
    await render();
    expect(last().activeClientId).toBe("company-a");
    expect(last().isGlobalStaff).toBe(false);
    await act(async () => container.querySelector("button")!.click());
    expect(last().activeClientId).toBe("company-a");
    state.servedCompanies = [];
    await render();
    expect(last().activeClientId).toBe("unauthorized");
  });
  it.each(["DOCTOR", "NURSE", "HEALTH_PROFESSIONAL", "ADMIN"])(
    "%s externo pode selecionar a própria ou uma empresa explicitamente servida",
    async (role) => {
      Object.assign(state, {
        role,
        companyId: "company-home",
        servedCompanies: ["company-a", "company-b"],
      });
      localStorage.setItem("nai_active_client_id:test-one", "company-a");
      await render();
      expect(last().activeClientId).toBe("company-a");
      await act(async () => container.querySelector("button")!.click());
      expect(last().activeClientId).toBe("company-b");
    }
  );
  it("suspende consultas enquanto o perfil da próxima sessão carrega", async () => {
    Object.assign(state, { role: "ADMIN", isUserLoading: true });
    await render();
    expect(last().activeClientId).toBe("unauthorized");
  });
  it.each([null, "", "nextcon"])(
    "operações central pode navegar sem ganhar escopo clínico: %s",
    async (companyId) => {
      Object.assign(state, { role: "OPERATIONS", companyId });
      await render();
      expect(last()).toEqual({ activeClientId: "all", isGlobalStaff: false, isGlobalView: false });
      await act(async () => container.querySelector("button")!.click());
      expect(last().activeClientId).toBe("company-b");
      expect(last().isGlobalStaff).toBe(false);
    }
  );
  it.each(["OPERATIONS", "ADMIN"])("%s com tenantId não adquire navegação global", async (role) => {
    Object.assign(state, { role, companyId: null, tenantId: "tenant-only" });
    await render();
    expect(last()).toEqual({
      activeClientId: "tenant-only",
      isGlobalStaff: false,
      isGlobalView: false,
    });
    await act(async () => container.querySelector("button")!.click());
    expect(last().activeClientId).toBe("tenant-only");
  });
  it("revoga o diretório global ao vincular operações a uma empresa", async () => {
    Object.assign(state, { role: "OPERATIONS", companyId: null });
    await render();
    await act(async () => container.querySelector("button")!.click());
    const start = seen.length;
    state.companyId = "company-a";
    await render();
    expect(seen.slice(start).every((value) => value.activeClientId === "company-a")).toBe(true);
  });
});

it("fails explicitly when a company selector is mounted without its provider", async () => {
  await expect(act(async () => root.render(<Consumer />))).rejects.toThrow(
    "useSgi deve ser utilizado dentro de um SgiProvider"
  );
});
