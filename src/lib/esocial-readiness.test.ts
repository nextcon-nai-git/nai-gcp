import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EsocialGrant, EsocialMessagingCapabilities } from "./esocial-messaging";
import { esocialGrantIssue, esocialEventBlockers } from "./esocial-readiness";

const grant: EsocialGrant = {
  companyId: "client",
  granteeRegistration: "holder",
  profiles: ["sst"],
  validFrom: "2026-03-01",
  validUntil: "2026-03-31",
  reference: "teste",
  active: true,
  confirmedAt: "2026-03-01T12:00:00Z",
  confirmedBy: "admin",
  verification: "operator_confirmed",
};
const ready: EsocialMessagingCapabilities = {
  certificate: {
    configured: true,
    vaultConfigured: true,
    localValid: true,
    id: "cert",
    registration: "holder",
  },
  grant,
  canManageCertificates: false,
  canManageGrants: false,
  transmissionEnabled: true,
  productionEnabled: true,
  productionEligibleTypes: ["S2220"],
  emailToClientsEnabled: false,
  monitorConfigured: false,
};
const event = {
  status: "approved",
  eventType: "S2220",
  companyId: "client",
  environment: "production",
} as const;

describe("diagnóstico da operação eSocial", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-15T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it.each([
    ["2026-03-01T02:59:59Z", "ainda não começou"],
    ["2026-03-01T03:00:00Z", null],
    ["2026-04-01T02:59:59Z", null],
    ["2026-04-01T03:00:00Z", "vencida"],
  ])("compara a vigência pelo dia de São Paulo em %s", (instant, expected) => {
    vi.setSystemTime(new Date(instant));
    const issue = esocialGrantIssue(grant, "holder", "S2220", undefined, "client");
    if (expected) expect(issue).toContain(expected);
    else expect(issue).toBeNull();
  });
  it.each([
    [{ companyId: "other" }, "registrar a procuração"],
    [{ granteeRegistration: "other" }, "titular do A1"],
    [{ active: false }, "registrar a procuração"],
    [{ confirmedBy: "  " }, "registrar a procuração"],
    [{ validUntil: "2026-02-30" }, "datas de vigência"],
    [{ validUntil: "2026-02-28" }, "datas de vigência"],
    [{ profiles: ["toxicology"] }, "perfil SST"],
  ] as [Partial<EsocialGrant>, string][])(
    "informa o motivo da divergência na procuração %#",
    (patch, expected) => {
      expect(
        esocialGrantIssue({ ...grant, ...patch }, "holder", "S2220", undefined, "client")
      ).toContain(expected);
    }
  );
  it.each([
    { validUntil: "2026-03-15T12:00:00Z" },
    { validUntil: "inválido" },
    { validFrom: "2026-03-15T12:00:01Z" },
    { registration: "" },
    { id: "" },
    { vaultConfigured: false },
  ])("impede uso de A1 vencido ou incompleto mesmo com validação local anterior %#", (patch) => {
    const certificate = { ...ready.certificate, ...patch };
    expect(esocialEventBlockers(event, { ...ready, certificate }).join()).toContain(
      "certificado A1"
    );
  });
  it("separa homologação do tipo de evento, liberação da produção e autorização global", () => {
    expect(esocialEventBlockers(event, ready)).toEqual([]);
    expect(
      esocialEventBlockers(event, { ...ready, productionEligibleTypes: ["S2210"] }).join()
    ).toContain("Falta recibo");
    expect(esocialEventBlockers(event, { ...ready, productionEnabled: false }).join()).toContain(
      "liberação da produção"
    );
    expect(
      esocialEventBlockers(
        { ...event, environment: "restricted" },
        { ...ready, productionEnabled: false, productionEligibleTypes: [] }
      )
    ).toEqual([]);
    expect(
      esocialEventBlockers(
        { ...event, environment: "restricted" },
        { ...ready, transmissionEnabled: false }
      ).join()
    ).toContain("Envios desativados");
  });
  it("bloqueia um aprovado incoerente com protocolo para impedir novo envio", () => {
    expect(esocialEventBlockers({ ...event, protocol: "batch" }, ready).join()).toContain(
      "já tem protocolo"
    );
  });
  it("permite consulta com o A1 renovado do mesmo titular, desde que a procuração continue compatível", () => {
    const processing = {
      ...event,
      status: "processing",
      certificateId: "old",
      protocol: "batch",
    } as const;
    const disabled = {
      ...ready,
      productionEnabled: false,
      transmissionEnabled: false,
      productionEligibleTypes: [],
    };
    expect(esocialEventBlockers(processing, disabled)).toEqual([]);
    expect(esocialEventBlockers(processing, { ...disabled, grant: null }).join()).toContain(
      "registrar a procuração"
    );
  });
});
