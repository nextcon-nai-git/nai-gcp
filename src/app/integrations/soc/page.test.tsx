import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  user: { uid: "a", getIdToken: vi.fn() } as {
    uid: string;
    getIdToken: ReturnType<typeof vi.fn>;
  } | null,
  profile: {
    role: "ADMIN",
    companyId: "nextcon" as string | null,
    tenantId: null as string | null,
    isUserLoading: false,
    userError: null as Error | null,
  },
  fetch: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: m.user, ...m.profile }) }));
vi.mock("./soc-dashboard", () => ({ SocDashboard: () => null }));
import Page from "./page";
let v: ReturnType<typeof ui>;
const config = {
  companyIds: ["1", "2"],
  resources: {
    employees: { configured: true, format: "json" },
    companies: { configured: true, format: "json" },
    asos: { configured: true, format: "json" },
  },
};
const res = (body: unknown, ok = true) => ({ ok, json: async () => body });
const data = {
  data: [
    { id: "one", name: "Pessoa sintética A", unitId: "u1", unit: "Unidade A" },
    { id: "two", name: "Pessoa sintética B", unitId: "u2", unit: "Unidade B" },
  ],
  checkedAt: "2026-10-18T12:00:00Z",
  recorded: true,
};
beforeEach(() => {
  v = ui();
  m.user = { uid: "a", getIdToken: vi.fn().mockResolvedValue("token-a") };
  m.profile = {
    role: "ADMIN",
    companyId: "nextcon",
    tenantId: null,
    isUserLoading: false,
    userError: null,
  };
  m.fetch.mockReset().mockImplementation(async (u: string) => {
    const params = new URL(u, "https://nai.example").searchParams;
    const resource = params.get("resource");
    if (!resource) return res(config);
    const companyId = params.get("companyId");
    if (resource === "employees")
      return res({ ...data, data: data.data.map((row) => ({ ...row, companyId })) });
    if (resource === "asos")
      return res({
        ...data,
        data: params
          .get("employeeIds")!
          .split(",")
          .map((employeeId) => ({ companyId, employeeId })),
      });
    return res({ ...data, data: [] });
  });
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await v.cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("SOC direct consultation", () => {
  it("hides prior consultation data when the same account loses its authorized profile", async () => {
    await v.render(<Page />);
    await v.click("Consultar SOC");
    expect(v.container.textContent).toContain("Pessoa sintética A");
    m.profile.role = "DOCTOR";
    await v.render(<Page />);
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
    expect(v.container.textContent).not.toContain("Central de operação");
    expect(v.container.querySelector('[role="alert"]')).not.toBeNull();
  });
  it("releases configuration loading when the identity token never resolves", async () => {
    vi.useFakeTimers();
    m.user!.getIdToken.mockReturnValueOnce(deferred<string>().promise);
    await v.render(<Page />);
    await act(async () => vi.advanceTimersByTimeAsync(45000));
    expect(v.container.querySelector('[role="alert"]')?.textContent).toMatch(/tempo limite/i);
    expect(v.button("Verificar configuração").disabled).toBe(false);
    expect(m.fetch).not.toHaveBeenCalled();
  });
  it.each(["company", "role", "tenant", "loading", "error"])(
    "removes prior rows and authorization while the profile changes: %s",
    async (change) => {
      await v.render(<Page />);
      await v.click("Consultar SOC");
      expect(v.container.textContent).toContain("Pessoa sintética A");
      m.fetch.mockReturnValueOnce(deferred<unknown>().promise);
      if (change === "company") m.profile.companyId = "new-company";
      if (change === "role") m.profile.role = "OPERATIONS";
      if (change === "tenant") m.profile.tenantId = "company-tenant";
      if (change === "loading") m.profile.isUserLoading = true;
      if (change === "error") m.profile.userError = Error("profile-unavailable");
      await v.render(<Page />);
      expect(v.container.textContent).not.toContain("Pessoa sintética A");
      expect(v.container.textContent).not.toContain("Central de operação");
    }
  );
  it.each(["token", "fetch", "body"])(
    "bounds every consultation stage, ignores a late %s result and permits retry",
    async (stage) => {
      vi.useFakeTimers();
      await v.render(<Page />);
      const pending = deferred<unknown>();
      if (stage === "token") m.user!.getIdToken.mockReturnValueOnce(pending.promise);
      if (stage === "fetch") m.fetch.mockReturnValueOnce(pending.promise);
      if (stage === "body")
        m.fetch.mockResolvedValueOnce({ ok: true, json: () => pending.promise });
      await v.click("Consultar SOC");
      const sent = m.fetch.mock.calls.length;
      const signal = stage === "token" ? null : m.fetch.mock.lastCall![1].signal;
      await act(async () => vi.advanceTimersByTimeAsync(45000));
      expect(v.container.querySelector('[role="alert"]')?.textContent).toMatch(/tempo limite/i);
      expect(v.button("Consultar SOC").disabled).toBe(false);
      if (signal) expect(signal.aborted).toBe(true);
      await act(async () =>
        pending.resolve(stage === "token" ? "late-token" : stage === "fetch" ? res(data) : data)
      );
      expect(m.fetch.mock.calls.length).toBe(sent);
      expect(v.container.textContent).not.toContain("Pessoa sintética A");
      await v.click("Consultar SOC");
      expect(v.container.textContent).toContain("Pessoa sintética A");
    }
  );
  it("does not send a pending consultation after a same-account context change", async () => {
    await v.render(<Page />);
    const token = deferred<string>();
    m.user!.getIdToken.mockReturnValueOnce(token.promise);
    await v.click("Consultar SOC");
    m.profile.companyId = "new-company";
    await v.render(<Page />);
    await act(async () => token.resolve("previous-context-token"));
    expect(m.fetch.mock.calls.filter(([url]) => String(url).includes("?"))).toHaveLength(0);
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
    expect(v.button("Consultar SOC").disabled).toBe(false);
  });
  it("starts only one consultation for repeated clicks before React commits the busy state", async () => {
    await v.render(<Page />);
    m.fetch.mockReturnValueOnce(deferred<unknown>().promise);
    const button = v.button("Consultar SOC");
    await act(async () => {
      button.click();
      button.click();
    });
    expect(m.fetch.mock.calls.filter(([url]) => String(url).includes("?"))).toHaveLength(1);
  });
  it("retries configuration after a bounded failure without requiring a page refresh", async () => {
    vi.useFakeTimers();
    m.fetch.mockReturnValueOnce(deferred<unknown>().promise);
    await v.render(<Page />);
    await act(async () => vi.advanceTimersByTimeAsync(45000));
    expect(v.container.querySelector('[role="alert"]')?.textContent).toMatch(/tempo limite/i);
    await v.click("Verificar configuração");
    expect(v.container.textContent).toContain("Central de operação");
    expect(v.button("Consultar SOC").disabled).toBe(false);
    expect(v.container.querySelector('[role="alert"]')).toBeNull();
  });
  it("removes configuration on forbidden access without waiting for an error body", async () => {
    await v.render(<Page />);
    await v.click("Consultar SOC");
    const json = vi.fn().mockReturnValue(deferred<unknown>().promise);
    m.fetch.mockResolvedValueOnce({ ok: false, status: 403, json });
    await v.click("Consultar SOC");
    expect(json).not.toHaveBeenCalled();
    expect(v.container.querySelector('[role="alert"]')?.textContent).toContain(
      "equipe interna autorizada"
    );
    expect(v.container.textContent).not.toContain("Central de operação");
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
    expect(v.button("Consultar SOC").disabled).toBe(true);
  });
  it("reports a safe error for malformed JSON and allows another consultation", async () => {
    await v.render(<Page />);
    m.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("upstream-private-diagnostic");
      },
    });
    await v.click("Consultar SOC");
    expect(v.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Resposta do SOC inválida"
    );
    expect(v.container.textContent).not.toContain("upstream-private-diagnostic");
    await v.click("Consultar SOC");
    expect(v.container.textContent).toContain("Pessoa sintética A");
  });
  it("does not query before login", async () => {
    m.user = null;
    await v.render(<Page />);
    expect(m.fetch).not.toHaveBeenCalled();
    expect(v.container.textContent).not.toContain("Central de operação");
  });
  it("exposes operational destinations after server authorization", async () => {
    await v.render(<Page />);
    expect(v.container.querySelector('a[href="/providers"]')?.textContent).toContain(
      "Credenciamento de clínicas"
    );
    expect(
      v.container.querySelector('a[href="/health-control?tab=agendamento"]')?.textContent
    ).toContain("Gerar kit em PDF");
    expect(v.container.textContent).toContain("Login único ainda não configurado");
  });
  it("does not expose operational controls when access is denied", async () => {
    m.fetch.mockResolvedValue(res({ error: "Acesso negado." }, false));
    await v.render(<Page />);
    expect(v.container.textContent).not.toContain("Central de operação");
  });
  it("opens configured SSO without sharing referrer or claiming an active session", async () => {
    m.fetch.mockResolvedValue(
      res({ ...config, webAccess: { mode: "sso", href: "https://idp.example.com/saml/soc" } })
    );
    await v.render(<Page />);
    const link = v.container.querySelector('a[href="https://idp.example.com/saml/soc"]');
    expect(link?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(v.container.textContent).toContain("A autenticação será validada pelo provedor");
  });
  it("distinguishes configured from verified and filters units", async () => {
    await v.render(<Page />);
    expect(v.container.textContent).toContain("consulta real pendente");
    await v.click("Consultar SOC");
    expect(m.fetch.mock.lastCall![0]).toContain("companyId=1");
    expect(v.container.textContent).toContain("Resposta recebida neste acesso");
    await v.input("select:nth-of-type(1)", "2");
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
    await v.click("Consultar SOC");
    const selectors = [...v.container.querySelectorAll("select")];
    expect(selectors).toHaveLength(2);
    await act(async () => {
      selectors[1].value = "u1";
      selectors[1].dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(v.container.textContent).toContain("Pessoa sintética A");
    expect(v.container.textContent).not.toContain("Pessoa sintética B");
  });
  it("keeps query disabled for unconfigured reports", async () => {
    m.fetch.mockResolvedValue(res({ ...config, resources: { employees: { configured: false } } }));
    await v.render(<Page />);
    expect(v.button("Consultar SOC").disabled).toBe(true);
    expect(v.container.textContent).toContain("Configuração pendente");
  });
  it("surfaces API code and supports retry", async () => {
    await v.render(<Page />);
    m.fetch.mockResolvedValueOnce(res({ code: "UNAVAILABLE", error: "Falha sintética" }, false));
    await v.click("Consultar SOC");
    expect(v.container.textContent).toContain("UNAVAILABLE: Falha sintética");
    await v.click("Consultar SOC");
    expect(v.container.textContent).toContain("Pessoa sintética A");
  });
  it("supports emitted ASOs and monitoring with accurate persistence notice", async () => {
    await v.render(<Page />);
    await v.click("ASOs emitidos");
    await v.input('input[placeholder="Códigos separados por vírgula"]', "12,13");
    m.fetch.mockResolvedValueOnce(
      res({ ...data, data: [{ companyId: "1", employeeId: "12" }], recorded: false })
    );
    await v.click("Consultar SOC");
    expect(m.fetch.mock.lastCall![0]).toContain("employeeIds=12%2C13");
    expect(v.container.textContent).toContain("resumo não pôde ser registrado");
    await v.click("Monitoramento");
    await v.click("Atualizar monitoramento");
    expect(m.fetch.mock.lastCall![0]).toContain("resource=runs");
    expect(v.container.textContent).toContain("Últimas 50 consultas");
  });
  it("retira a confirmação antiga após falha, mudança de empresa ou de filtro", async () => {
    await v.render(<Page />);
    await v.click("Consultar SOC");
    expect(v.container.textContent).toContain("Resposta recebida neste acesso");
    m.fetch.mockResolvedValueOnce(res({ code: "UNAVAILABLE", error: "Falha de teste" }, false));
    await v.click("Consultar SOC");
    expect(v.container.textContent).not.toContain("Resposta recebida neste acesso");
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
    await v.click("Consultar SOC");
    await v.input("select", "2");
    expect(v.container.textContent).not.toContain("Resposta recebida neste acesso");
    await v.click("ASOs emitidos");
    const codes = 'input[placeholder="Códigos separados por vírgula"]';
    await v.input(codes, "123");
    await v.click("Consultar SOC");
    expect(v.container.textContent).toContain("Resposta recebida neste acesso");
    await v.input(codes, "124");
    expect(v.container.textContent).not.toContain("Resposta recebida neste acesso");
    await v.input("select", "1");
    expect(v.container.querySelector<HTMLInputElement>(codes)?.value).toBe("");
    expect(v.button("Consultar SOC").disabled).toBe(true);
    expect(v.container.textContent).toContain("Informe códigos SOC");
  });
  it("envia somente os filtros do relatório escolhido e preserva zeros dos códigos únicos", async () => {
    await v.render(<Page />);
    await v.click("ASOs emitidos");
    await v.input('input[placeholder="Códigos separados por vírgula"]', "0012, 12 ,0012, 13");
    expect(v.container.textContent).toContain("consultados uma única vez");
    await v.click("Consultar SOC");
    expect(m.fetch.mock.lastCall![0]).toContain("employeeIds=0012%2C12%2C13");
    await v.click("Colaboradores");
    await v.click("Consultar SOC");
    expect(m.fetch.mock.lastCall![0]).toBe("/api/integrations/soc?resource=employees&companyId=1");
    await v.click("Empresas");
    await v.click("Consultar SOC");
    expect(m.fetch.mock.lastCall![0]).toBe("/api/integrations/soc?resource=companies");
    await v.click("Monitoramento");
    await v.click("Atualizar monitoramento");
    expect(m.fetch.mock.lastCall![0]).toBe("/api/integrations/soc?resource=runs");
  });
  it("valida empresa autorizada sem disparar consulta com escopo vazio", async () => {
    await v.render(<Page />);
    await v.input("select", "");
    expect(v.button("Consultar SOC").disabled).toBe(true);
    expect(v.container.textContent).toContain("Selecione uma empresa SOC autorizada");
    await v.click("Consultar SOC");
    expect(m.fetch).toHaveBeenCalledTimes(1);
    await v.input("select", "2");
    expect(v.button("Consultar SOC").disabled).toBe(false);
  });
  it("valida o limite inclusivo de 31 dias e impede datas invertidas ou ausentes", async () => {
    await v.render(<Page />);
    await v.click("ASOs emitidos");
    await v.input('input[placeholder="Códigos separados por vírgula"]', "13");
    const initial = 'label:has(input[type="date"]):nth-last-of-type(2) input';
    const final = 'label:has(input[type="date"]):last-of-type input';
    await v.input(initial, "2026-01-01");
    await v.input(final, "2026-02-01");
    expect(v.button("Consultar SOC").disabled).toBe(true);
    expect(v.container.textContent).toContain("contando as duas datas");
    await v.input(final, "2025-12-31");
    expect(v.button("Consultar SOC").disabled).toBe(true);
    expect(v.container.textContent).toContain("igual ou posterior");
    await v.input(final, "");
    expect(v.button("Consultar SOC").disabled).toBe(true);
    await v.input(final, "2026-01-31");
    expect(v.button("Consultar SOC").disabled).toBe(false);
    expect(m.fetch).toHaveBeenCalledTimes(1);
    await v.click("Consultar SOC");
    expect(m.fetch.mock.lastCall![0]).toContain("start=2026-01-01&end=2026-01-31");
  });
  it("bloqueia códigos vazios, inválidos ou acima do limite de 50 pessoas", async () => {
    await v.render(<Page />);
    await v.click("ASOs emitidos");
    const codes = 'input[placeholder="Códigos separados por vírgula"]';
    const fifty = Array.from({ length: 50 }, (_, i) => String(i + 1)).join(",");
    for (const invalid of ["", "12,", "12,,13", "ABC", "1".repeat(21), fifty + ",51"]) {
      await v.input(codes, invalid);
      expect(v.button("Consultar SOC").disabled).toBe(true);
    }
    await v.input(codes, fifty);
    expect(v.button("Consultar SOC").disabled).toBe(false);
    expect(m.fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    { ...data, data: null },
    { ...data, data: [{ name: "Empresa não comprovada" }] },
    { ...data, data: [], recorded: "false" },
    { ...data, data: [{ name: { unsafe: "detalhe inesperado" } }] },
    { ...data, checkedAt: "inválido" },
    { ...data, data: [{ companyId: "2", name: "Pessoa de outra empresa" }] },
  ])(
    "não exibe linhas nem confirma consulta com resposta inválida ou fora do escopo %#",
    async (payload) => {
      await v.render(<Page />);
      m.fetch.mockResolvedValueOnce(res(payload));
      await v.click("Consultar SOC");
      expect(v.container.querySelector('[role="alert"]')).not.toBeNull();
      expect(v.container.textContent).not.toContain("Resposta recebida neste acesso");
      expect(v.container.textContent).not.toContain("Pessoa de outra empresa");
      expect(v.container.querySelector("table")).toBeNull();
      expect(v.button("Consultar SOC").disabled).toBe(false);
    }
  );
  it("descarta ASOs com colaboradores estranhos ao filtro sem exibir registros parciais", async () => {
    await v.render(<Page />);
    await v.click("ASOs emitidos");
    await v.input('input[placeholder="Códigos separados por vírgula"]', "12");
    m.fetch.mockResolvedValueOnce(
      res({
        ...data,
        data: [
          { companyId: "1", employeeId: "12", name: "Pessoa sintética A" },
          { companyId: "1", employeeId: "13", name: "Pessoa sintética B" },
        ],
      })
    );
    await v.click("Consultar SOC");
    expect(v.container.textContent).toContain("colaborador fora do filtro");
    expect(v.container.textContent).not.toContain("Pessoa sintética");
    expect(v.container.textContent).not.toContain("Resposta recebida neste acesso");
  });
  it("mantém as operações ocultas se a configuração não tiver formato confiável", async () => {
    m.fetch.mockResolvedValueOnce(res({ ...config, companyIds: [null] }));
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Configuração SOC inválida");
    expect(v.container.textContent).not.toContain("Central de operação");
    expect(v.button("Consultar SOC").disabled).toBe(true);
    await v.click("Verificar configuração");
    expect(v.button("Consultar SOC").disabled).toBe(false);
  });
  it("não mantém códigos de ASO nem habilita monitoramento após perder a autorização", async () => {
    await v.render(<Page />);
    await v.click("ASOs emitidos");
    const codes = 'input[placeholder="Códigos separados por vírgula"]';
    await v.input(codes, "123");
    m.fetch.mockResolvedValueOnce({ ok: false, status: 403 });
    await v.click("Consultar SOC");
    expect(v.container.querySelector<HTMLInputElement>(codes)?.value).toBe("");
    await v.click("Monitoramento");
    expect(v.button("Atualizar monitoramento").disabled).toBe(true);
  });
  it("paginates without discarding fetched records", async () => {
    await v.render(<Page />);
    m.fetch.mockResolvedValueOnce(
      res({
        ...data,
        data: Array.from({ length: 51 }, (_, i) => ({
          id: String(i),
          companyId: "1",
          name: `Pessoa ${i}`,
        })),
      })
    );
    await v.click("Consultar SOC");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(50);
    await v.click("Próxima");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(v.container.textContent).toContain("Pessoa 50");
    await v.click("Anterior");
    expect(v.container.querySelectorAll("tbody tr")).toHaveLength(50);
  });
  it("ignores an old query and resets filters on session change", async () => {
    await v.render(<Page />);
    const p = deferred<unknown>();
    m.fetch.mockReturnValueOnce(p.promise);
    await v.click("Consultar SOC");
    m.user = { uid: "b", getIdToken: vi.fn().mockResolvedValue("token-b") };
    await v.render(<Page />);
    await act(async () => p.resolve(res(data)));
    expect(v.container.textContent).not.toContain("Pessoa sintética A");
    expect(v.button("Consultar SOC").disabled).toBe(false);
  });
  it("does not send a read after delayed credentials resolve on logout", async () => {
    const p = deferred<string>();
    m.user!.getIdToken.mockReturnValueOnce(p.promise);
    await v.render(<Page />);
    m.user = null;
    await v.render(<Page />);
    await act(async () => p.resolve("old"));
    expect(m.fetch).not.toHaveBeenCalled();
  });
});

describe("Diagnóstico da Central SOC", () => {
  it("explica as pendências e consulta apenas o histórico, mesmo sem as chaves", async () => {
    m.fetch.mockResolvedValueOnce(
      res({
        companyIds: ["1"],
        principalConfigured: false,
        monitorSecretConfigured: false,
        resources: {
          companies: { configured: false, codeConfigured: false, keyConfigured: true },
          employees: { configured: false, codeConfigured: true, keyConfigured: false },
          asos: { configured: false, codeConfigured: false, keyConfigured: false },
        },
      })
    );
    await v.render(<Page />);
    const words = () => v.container.textContent;
    expect(words()).toContain("1 empresa autorizada");
    expect(words()).toContain("Confira a empresa principal");
    expect(words()).toContain("Empresas · conferir o código");
    expect(words()).toContain("Colaboradores · conferir a chave");
    expect(words()).toContain("ASOs emitidos · conferir o código e a chave");
    expect(words()).toContain("Falta configurar a credencial do monitor no servidor");
    expect(v.button("Consultar SOC").disabled).toBe(true);
    await v.click("Monitoramento");
    expect(words()).not.toContain("Nenhuma consulta registrada");
    await v.click("Atualizar monitoramento");
    expect(words()).toContain("Nenhuma consulta registrada no NAI");
    expect(words()).not.toContain("0 registros exibidos de 0");
    expect(m.fetch.mock.calls.map((i) => i[0])).toEqual([
      "/api/integrations/soc",
      "/api/integrations/soc?resource=runs",
    ]);
    await v.click("Verificar configuração");
    expect(words()).not.toContain("Nenhuma consulta registrada");
    expect(words()).not.toContain("Falta configurar a credencial");
    expect(words()).not.toContain("Confira a empresa principal");
  });
  it("separa consultas manuais dos registros agendados e sinaliza falhas parciais", async () => {
    m.fetch.mockResolvedValueOnce(
      res({ ...config, monitorSecretConfigured: true, principalConfigured: true })
    );
    await v.render(<Page />);
    expect(v.container.textContent).toContain("2 empresas autorizadas");
    expect(v.container.textContent).toContain("A ativação do agendamento precisa ser confirmada");
    await v.click("Monitoramento");
    m.fetch.mockResolvedValueOnce(
      res({
        data: [
          { source: "manual", status: "success" },
          { source: "dashboard", status: "success" },
        ],
      })
    );
    await v.click("Atualizar monitoramento");
    expect(v.container.textContent).toContain(
      "Nenhuma consulta agendada entre os registros exibidos"
    );
    m.fetch.mockResolvedValueOnce(
      res({
        data: [
          { source: "manual", status: "error" },
          { source: "schedule", status: "success" },
          { source: "schedule", status: "partial" },
          { source: "schedule", status: "error" },
          { source: "schedule", status: "unknown" },
        ],
      })
    );
    await v.click("Atualizar monitoramento");
    expect(v.container.textContent).toContain("4 registros do agendador");
    expect(v.container.textContent).toContain("Sucesso 1");
    expect(v.container.textContent).toContain("Parcial 1");
    expect(v.container.textContent).toContain("Erro 1");
    expect(v.container.textContent).toContain("Sem classificação 1");
    await v.click("Colaboradores");
    expect(v.container.textContent).not.toContain("4 registros do agendador");
  });
  it("mantém o alerta de escopo sem atribuir a falha à chave e descarta o resumo após erro", async () => {
    m.fetch.mockResolvedValueOnce(
      res({
        ...config,
        companyIds: [],
        resources: { asos: { configured: false, codeConfigured: true, keyConfigured: true } },
      })
    );
    await v.render(<Page />);
    expect(v.container.textContent).toContain("Nenhuma empresa autorizada");
    expect(v.container.textContent).not.toContain("ASOs emitidos · conferir");
    await v.click("Monitoramento");
    m.fetch.mockResolvedValueOnce(res({ data: [{ source: "schedule", status: "success" }] }));
    await v.click("Atualizar monitoramento");
    expect(v.container.textContent).toContain("1 registro do agendador");
    expect(v.container.textContent).not.toContain("Sem classificação");
    m.fetch.mockResolvedValueOnce(res({ error: "Histórico indisponível" }, false));
    await v.click("Atualizar monitoramento");
    expect(v.container.textContent).not.toContain("1 registro do agendador");
    expect(v.container.textContent).not.toContain("Nenhuma consulta registrada");
    expect(v.container.textContent).toContain("Histórico indisponível");
  });
});
