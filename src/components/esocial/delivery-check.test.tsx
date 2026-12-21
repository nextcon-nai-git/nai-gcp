import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EsocialMessagingCapabilities } from "@/lib/esocial-messaging";
import { DeliveryCheck } from "./delivery-check";
const baseline: EsocialMessagingCapabilities = {
  certificate: {
    configured: true,
    vaultConfigured: true,
    localValid: true,
    registration: "test-holder",
    id: "test-id",
  },
  grant: {
    companyId: "one",
    granteeRegistration: "test-holder",
    profiles: ["sst"],
    validFrom: "2020-01-01",
    validUntil: "2099-12-31",
    reference: "teste",
    active: true,
    confirmedAt: "2026-01-01T00:00:00Z",
    confirmedBy: "operador",
    verification: "operator_confirmed",
  },
  canManageCertificates: false,
  canManageGrants: false,
  transmissionEnabled: true,
  productionEnabled: false,
  productionEligibleTypes: ["S2220"],
  emailToClientsEnabled: false,
  monitorConfigured: false,
};
let host: HTMLDivElement;
let root: Root;
const status = () => host.querySelector('[role="status"]')?.textContent || "";
const render = async (config = baseline, companyId = "one") => {
  await act(async () =>
    root.render(<DeliveryCheck key={companyId} companyId={companyId} capabilities={config} />)
  );
};
const open = async () => {
  await act(async () => host.querySelector("button")!.click());
};
async function choose(label: string, value: string) {
  const select = [...host.querySelectorAll("label")]
    .find((el) => el.textContent?.startsWith(label))!
    .querySelector("select")!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
describe("conferência local de envio", () => {
  it("distingue ambiente, recibo por evento e liberação da produção sem emitir prévia", async () => {
    await render();
    expect(status()).toBe("");
    await open();
    expect(status()).toContain("S-2220");
    expect(status()).toContain("Nenhum bloqueio");
    await choose("Ambiente a conferir", "production");
    expect(status()).toContain("liberação da produção");
    await choose("Evento a conferir", "S2240");
    expect(status()).toContain("Falta recibo");
    expect(status()).not.toContain("liberação da produção");
    await choose("Ambiente a conferir", "restricted");
    expect(status()).toContain("Nenhum bloqueio");
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelector("button")?.type).toBe("button");
  });
  it("usa o tipo de origem da exclusão e o perfil correto da procuração", async () => {
    await render();
    await open();
    await choose("Evento a conferir", "S3000");
    expect(status()).toContain("Nenhum bloqueio");
    await choose("Evento de origem", "S2221");
    expect(status()).toContain("toxicológico");
    await choose("Evento a conferir", "S2220");
    expect(status()).toContain("Nenhum bloqueio");
    expect(host.querySelectorAll("select")).toHaveLength(2);
  });
  it("recalcula os impedimentos quando o servidor atualiza as condições", async () => {
    await render();
    await open();
    await render({
      ...baseline,
      transmissionEnabled: false,
      certificate: { ...baseline.certificate, localValid: false },
    });
    expect(status()).toContain("Envios desativados");
    expect(status()).toContain("certificado A1");
    expect(status()).toContain("depende de um A1");
    expect(status()).not.toContain("Nenhum bloqueio");
    expect(host.textContent).not.toContain("test-holder");
  });
  it("reinicia a seleção e recusa a procuração da empresa anterior", async () => {
    await render();
    await open();
    await choose("Ambiente a conferir", "production");
    await render(baseline, "two");
    expect(status()).toBe("");
    await open();
    expect(status()).toContain("Produção restrita");
    expect(status()).toContain("registrar a procuração");
    expect(status()).not.toContain("Nenhum bloqueio");
  });
});
