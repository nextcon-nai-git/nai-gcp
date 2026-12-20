// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AuthError } from "@/lib/auth/errors";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  patch: vi.fn(),
  resolve: vi.fn(),
  snapshot: vi.fn(),
  sync: vi.fn(),
  campaign: vi.fn(),
}));
vi.mock("@/services/avp-periodic-sync", () => ({ readAvpQueueCampaign: m.campaign }));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: m.auth }));
vi.mock("@/services/avp-sheet-sync", () => ({
  patchAvpQueue: m.patch,
  resolveAvpConflict: m.resolve,
  getAvpSnapshot: m.snapshot,
  syncAvpSource: m.sync,
}));
import { GET, PATCH } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  m.auth.mockResolvedValue({
    uid: "operator",
    role: "OPERATIONS",
    tenantId: null,
    servedCompanies: ["GRUPO_AVP"],
  });
  m.patch.mockResolvedValue("next-revision");
});

it.each(["suspended", "scope"])(
  "does not release the queue after access changes during synchronization: %s",
  async (change) => {
    m.sync.mockImplementationOnce(async () => {
      if (change === "suspended") m.auth.mockRejectedValue(new AuthError("Perfil suspenso.", 403));
      else
        m.auth.mockResolvedValue({
          uid: "operator",
          role: "OPERATIONS",
          tenantId: null,
          servedCompanies: [],
        });
      return { started: true };
    });
    m.snapshot.mockResolvedValue({ items: [{ colaborador: "synthetic-private-person" }] });
    const response = await GET(
      new NextRequest("https://nai.test/api/clients/grupo-avp/queue?force=1")
    );
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("synthetic-private-person");
    expect(m.auth).toHaveBeenCalledTimes(2);
    expect(m.sync).toHaveBeenCalledExactlyOnceWith(true, "operator");
    expect(m.snapshot).toHaveBeenCalledOnce();
  }
);

it("returns the synchronized queue while the current profile retains AVP access", async () => {
  const snapshot = { items: [{ colaborador: "synthetic-person" }], revision: "current" };
  m.sync.mockResolvedValue({ started: true });
  m.snapshot.mockResolvedValue(snapshot);
  const response = await GET(new NextRequest("https://nai.test/api/clients/grupo-avp/queue"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(snapshot);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(m.auth).toHaveBeenCalledTimes(2);
  expect(m.sync).toHaveBeenCalledExactlyOnceWith(false, "operator");
});

it.each([undefined, "1"])(
  "cancels an oversized queue stream without trusting Content-Length %s",
  async (length) => {
    const cancel = vi.fn();
    const request = new NextRequest("https://nai.test/api/clients/grupo-avp/queue", {
      method: "PATCH",
      headers: length ? { "content-length": length } : {},
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(250000));
          controller.enqueue(new Uint8Array(250001));
        },
        cancel,
      }),
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    const response = await PATCH(request);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Alterações excedem o limite." });
    expect(cancel).toHaveBeenCalledOnce();
    expect(m.patch).not.toHaveBeenCalled();
    expect(m.sync).not.toHaveBeenCalled();
  }
);

it("preserves legacy JSON without a content-type and the authenticated actor", async () => {
  const changes = [{ id: "synthetic", status: "pending" }];
  const request = new NextRequest("https://nai.test/api/clients/grupo-avp/queue", {
    method: "PATCH",
    body: "\uFEFF" + JSON.stringify({ revision: "reviewed", changes }),
  });
  const response = await PATCH(request);
  expect(response.status).toBe(200);
  expect(m.patch).toHaveBeenCalledExactlyOnceWith("reviewed", changes, "operator");
  expect(await response.json()).toEqual({ success: true, revision: "next-revision" });
});

it("rejects revoked access before reading the request body", async () => {
  m.auth.mockRejectedValue(new AuthError("Entre novamente.", 401));
  const request = new NextRequest("https://nai.test/api/clients/grupo-avp/queue", {
    method: "PATCH",
    body: "private-synthetic-input",
  });
  expect((await PATCH(request)).status).toBe(401);
  expect(request.bodyUsed).toBe(false);
  expect(m.patch).not.toHaveBeenCalled();
});

it("retains safe validation and revision conflict responses", async () => {
  const request = (body?: string) =>
    new NextRequest("https://nai.test/api/clients/grupo-avp/queue", { method: "PATCH", body });
  expect((await PATCH(request())).status).toBe(422);
  const invalid = await PATCH(request("private-synthetic-input"));
  expect(invalid.status).toBe(422);
  expect(await invalid.text()).not.toContain("private-synthetic-input");
  m.patch.mockRejectedValueOnce(new Error("CONFLICT"));
  expect((await PATCH(request('{"revision":"old","changes":[]}'))).status).toBe(409);
});

it.each(["valorAso", "cnpjClinica", "pixRealizado", "chavePix"])(
  "mantém %s fora das edições do RH do cliente",
  async (field) => {
    m.auth.mockResolvedValue({ uid: "rh", role: "HR", tenantId: "GRUPO_AVP", servedCompanies: [] });
    const patch = (fields: Record<string, string>) =>
      PATCH(
        new NextRequest("https://nai.test/api/clients/grupo-avp/queue", {
          method: "PATCH",
          body: JSON.stringify({ revision: "v", changes: [{ id: "id", fields }] }),
        })
      );
    expect((await patch({ observacoes: "Revisado", [field]: "alterado" })).status).toBe(403);
    expect(m.patch).not.toHaveBeenCalled();
    expect((await patch({ observacoes: "Revisado" })).status).toBe(200);
  }
);

it("acrescenta apenas os totais da campanha ao resumo autorizado e preserva a fila se a campanha falhar", async () => {
  m.sync.mockResolvedValue({});
  m.snapshot.mockResolvedValue({ items: [], revision: "v1" });
  m.campaign.mockResolvedValue([
    ["id", "Recife", "PE", "Pessoa apenas na campanha", "52998224725"],
  ]);
  const req = () => new NextRequest("https://nai.test/api/clients/grupo-avp/queue?campaign=1");
  const data = await (await GET(req())).json();
  expect(data).toEqual({ items: [], revision: "v1", campaignCount: { additional: 1, pending: 0 } });
  m.campaign.mockRejectedValue(new Error("source unavailable"));
  expect(await (await GET(req())).json()).toEqual({
    items: [],
    revision: "v1",
    campaignCount: null,
  });
  expect(m.auth).toHaveBeenCalledTimes(4);
});

it.each([true, false])(
  "revalida acesso financeiro antes de expor a comparação da fila · interno %s",
  async (internal) => {
    const review = { spreadsheet: { cost: 8000 } };
    m.sync.mockResolvedValue({ started: false });
    m.campaign.mockResolvedValue(null);
    m.snapshot.mockResolvedValue({ revision: "v1", items: [], review });
    const operator = { uid: "operator", role: "SUPER_ADMIN", tenantId: null, servedCompanies: [] };
    m.auth
      .mockResolvedValueOnce(operator)
      .mockResolvedValueOnce(
        internal ? operator : { ...operator, role: "CLIENT_ADMIN", tenantId: "GRUPO_AVP" }
      );
    const res = await GET(
      new NextRequest("https://nai.test/api/clients/grupo-avp/queue?campaign=1")
    );
    expect(res.status).toBe(200);
    expect((await res.json()).review).toEqual(internal ? review : undefined);
  }
);

const oneChoice = { id: "avp_" + "a".repeat(32), field: "status", choice: "source" };
const decide = (extra: Record<string, unknown> = {}) =>
  PATCH(
    new NextRequest("https://nai.test/api/clients/grupo-avp/queue", {
      method: "PATCH",
      body: JSON.stringify({ revision: "displayed", resolution: oneChoice, ...extra }),
    })
  );

it("revalida fonte e ator, aceita uma só decisão e não usa o editor de lote", async () => {
  m.sync.mockResolvedValue({ started: true });
  m.resolve.mockResolvedValue("after");
  const response = await decide();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, revision: "after" });
  expect(m.auth).toHaveBeenCalledTimes(3);
  expect(m.sync).toHaveBeenCalledExactlyOnceWith("financial-review", "operator");
  expect(m.resolve).toHaveBeenCalledExactlyOnceWith("displayed", oneChoice, "operator");
  expect(m.patch).not.toHaveBeenCalled();
});
it("impede o envio de valores, decisões em lote e atores forjados", async () => {
  for (const extra of [
    { changes: [] },
    { actor: "other" },
    { resolution: [oneChoice] },
    { resolution: { ...oneChoice, value: "forged" } },
  ]) {
    expect((await decide(extra)).status).toBe(422);
  }
  expect(m.sync).not.toHaveBeenCalled();
  expect(m.resolve).not.toHaveBeenCalled();
  expect(m.patch).not.toHaveBeenCalled();
});
it("bloqueia acesso de cliente ou perda de autorização enquanto lê a planilha", async () => {
  const client = {
    uid: "operator",
    role: "CLIENT_ADMIN",
    tenantId: "GRUPO_AVP",
    servedCompanies: [],
  };
  m.sync.mockImplementationOnce(async () => {
    m.auth.mockResolvedValue(client);
    return { started: true };
  });
  expect((await decide()).status).toBe(403);
  expect((await decide()).status).toBe(403);
  expect(m.sync).toHaveBeenCalledOnce();
  expect(m.resolve).not.toHaveBeenCalled();
});
it("não resolve com falha ou sincronização em andamento", async () => {
  m.sync
    .mockResolvedValueOnce({ started: false })
    .mockResolvedValueOnce({ started: true, error: "private" });
  expect((await decide()).status).toBe(409);
  const failed = await decide();
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain("private");
  expect(m.resolve).not.toHaveBeenCalled();
});
