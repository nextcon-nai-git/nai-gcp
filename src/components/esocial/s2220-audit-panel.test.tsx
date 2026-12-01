import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../../tests/ui/harness";
import { S2220AuditPanel } from "./s2220-audit-panel";
const m = vi.hoisted(() => {
  const token = vi.fn();
  return {
    run: vi.fn(),
    token,
    session: {
      user: { uid: "audit-a", getIdToken: token },
      role: "ADMIN",
      companyId: "company-a",
      tenantId: "tenant-a",
      servedCompanies: ["TESTE"],
      isUserLoading: false,
      userError: null,
    },
  };
});
vi.mock("@/firebase", () => ({ useUser: () => m.session }));
vi.mock("@/app/actions/audit-s2220", () => ({ executeS2220AuditAction: m.run }));
let v = ui();
const makePayload = () => ({
  eventType: "S2220",
  ideVinculo: { cpfTrab: "123.456.789-09" },
  aso: {
    tpAso: 9,
    dtAso: "2026-05-13",
    resAso: 1,
    medico: { nmMed: "MÉDICO TESTE", nrCrm: "1234", ufCrm: "PR" },
    exames: [{ dtExm: "2026-05-14", procRealizado: "0281" }],
  },
});
const response = {
  success: true,
  data: {
    modeloUtilizado: "vertexai/gemini-4-argon",
    fallbackAcionado: true,
    scoreRisco: 50,
    statusConformidade: "NAO_CONFORME",
    revisaoMedicaPrioritaria: false,
    inconsistenciasDetectadas: [
      { campo: "examesComplementares.0.dataExame", descricaoErro: "Exame posterior ao ASO." },
    ],
    recomendacoesCorrecao: ["Confira as datas."],
    escopo: "Validação documental.",
  },
};
beforeEach(() => {
  v = ui();
  m.run.mockReset().mockResolvedValue(response);
  m.token.mockReset().mockResolvedValue("TESTE");
  m.session.user = { uid: "audit-a", getIdToken: m.token };
  m.session.role = "ADMIN";
  m.session.companyId = "company-a";
  m.session.tenantId = "tenant-a";
  m.session.servedCompanies = ["TESTE"];
});
afterEach(async () => {
  await v.cleanup();
  vi.useRealTimers();
});
it("envia o formulário da empresa para o provedor escolhido e invalida o resultado após edição", async () => {
  const payload = makePayload();
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
  );
  await v.input("select", "claude");
  await v.click("Auditar evento");
  expect(m.run).toHaveBeenCalledWith(
    "TESTE",
    "TESTE",
    expect.objectContaining({
      selectedProvider: "claude",
      tipoExame: "9",
      cpfTrabalhador: "12345678909",
    })
  );
  expect(v.container.textContent).toContain("Exame posterior ao ASO.");
  expect(v.container.textContent).toContain("Modelo alternativo");
  const revised = { ...payload, aso: { ...payload.aso, dtAso: "2026-05-15" } };
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={revised} cleanPayload={() => revised} />
  );
  expect(v.container.textContent).not.toContain("Exame posterior ao ASO.");
});

it.each(["company", "user", "role", "tenantId", "servedCompanies"])(
  "descarta o resultado quando muda o contexto %s",
  async (context) => {
    const payload = makePayload();
    await v.render(
      <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
    );
    await v.click("Auditar evento");
    expect(v.container.textContent).toContain("Exame posterior ao ASO.");
    if (context === "user") m.session.user = { uid: "audit-b", getIdToken: m.token };
    if (context === "role") m.session.role = "CLIENTE";
    if (context === "tenantId") m.session.tenantId = "tenant-b";
    if (context === "servedCompanies") m.session.servedCompanies = [];
    await v.render(
      <S2220AuditPanel
        companyId={context === "company" ? "OUTRA" : "TESTE"}
        payload={payload}
        cleanPayload={() => payload}
      />
    );
    expect(v.container.textContent).not.toContain("Exame posterior ao ASO.");
  }
);

it.each(["company", "servedCompanies"])(
  "não despacha a auditoria se %s muda enquanto aguarda o token",
  async (context) => {
    const payload = makePayload();
    const token = deferred<string>();
    m.token.mockReturnValue(token.promise);
    await v.render(
      <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
    );
    await v.click("Auditar evento");
    if (context === "servedCompanies") m.session.servedCompanies = [];
    await v.render(
      <S2220AuditPanel
        companyId={context === "company" ? "OUTRA" : "TESTE"}
        payload={payload}
        cleanPayload={() => payload}
      />
    );
    await act(async () => token.resolve("TESTE"));
    expect(m.run).not.toHaveBeenCalled();
  }
);

it("descarta token e resposta antigos após edição, sem bloquear a auditoria atual", async () => {
  const payload = makePayload();
  const token = deferred<string>();
  m.token.mockReturnValueOnce(token.promise);
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
  );
  await v.click("Auditar evento");
  const revised = { ...payload, aso: { ...payload.aso, dtAso: "2026-05-15" } };
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={revised} cleanPayload={() => revised} />
  );
  expect(v.button("Auditar evento").disabled).toBe(false);
  await v.click("Auditar evento");
  expect(m.run).toHaveBeenCalledTimes(1);
  await act(async () => token.resolve("TESTE"));
  expect(m.run).toHaveBeenCalledTimes(1);
});

it("não reutiliza uma resposta abandonada quando o formulário retorna ao valor anterior", async () => {
  const payload = makePayload();
  const pending = deferred<typeof response>();
  m.run.mockReturnValueOnce(pending.promise);
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
  );
  await v.click("Auditar evento");
  const revised = { ...payload };
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={revised} cleanPayload={() => revised} />
  );
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
  );
  await act(async () => pending.resolve(response));
  expect(v.container.textContent).not.toContain("Exame posterior ao ASO.");
});

it("bloqueia o segundo clique antes de o estado busy renderizar", async () => {
  const payload = makePayload();
  const pending = deferred<typeof response>();
  m.run.mockReturnValue(pending.promise);
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
  );
  await act(async () => {
    const button = v.button("Auditar evento");
    button.click();
    button.click();
  });
  expect(m.run).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(response));
});

it("encerra a espera pelo token e impede despacho tardio após o tempo limite", async () => {
  vi.useFakeTimers();
  const payload = makePayload();
  const token = deferred<string>();
  m.token.mockReturnValue(token.promise);
  await v.render(
    <S2220AuditPanel companyId="TESTE" payload={payload} cleanPayload={() => payload} />
  );
  await v.click("Auditar evento");
  await act(async () => vi.advanceTimersByTimeAsync(120001));
  expect(v.button("Auditar evento").disabled).toBe(false);
  expect(v.container.textContent).toContain("Tempo limite");
  await act(async () => token.resolve("TESTE"));
  expect(m.run).not.toHaveBeenCalled();
});
