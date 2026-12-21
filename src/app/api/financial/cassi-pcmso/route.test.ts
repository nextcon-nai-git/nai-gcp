/** @vitest-environment node */
import { NextRequest } from "next/server";
import { beforeEach, it, vi, expect } from "vitest";
import { unauthorized } from "@/lib/auth/errors";

const state = vi.hoisted(() => ({
  auth: vi.fn(),
  metadata: vi.fn(),
  download: vi.fn(),
  save: vi.fn(),
  file: vi.fn(),
}));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: state.auth }));
vi.mock("firebase-admin/storage", () => ({
  getStorage: () => ({ bucket: () => ({ file: state.file }) }),
}));
import { GET, POST } from "./route";

const prices = { consultationCents: 1234, assessmentCents: 5678 };
function req(data?: unknown) {
  return new NextRequest(
    "https://example.invalid/api/financial/cassi-pcmso",
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(data),
        }
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  state.auth.mockResolvedValue({ uid: "test-global", role: "ADMIN", tenantId: null });
  state.file.mockReturnValue({
    getMetadata: state.metadata,
    save: state.save,
    download: state.download,
  });
});

it.each([
  { role: "ADMIN", tenantId: "unit-1" },
  { role: "CLIENT_ADMIN" },
  { role: "SCOPED_PROVIDER" },
  { role: "OPERATIONS" },
])("nega acesso financeiro a $role antes do armazenamento", async (profile) => {
  state.auth.mockResolvedValue(profile);
  for (const result of [await GET(req()), await POST(req(prices))]) {
    expect(result.status).toBe(403);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
  }
  expect(state.file).not.toHaveBeenCalled();
});

it("rejeita sessão ausente, payload grande e preços inválidos", async () => {
  state.auth.mockRejectedValueOnce(unauthorized());
  expect((await GET(req())).status).toBe(401);
  expect((await POST(req({ data: "x".repeat(1234) }))).status).toBe(413);
  for (const bad of [
    {},
    { ...prices, consultationCents: 1.5 },
    { ...prices, assessmentCents: 0 },
    { ...prices, consultationCents: -1 },
    { ...prices, createdBy: "fake" },
    { ...prices, assessmentCents: "123" },
  ]) {
    expect((await POST(req(bad))).status).toBe(400);
  }
  expect(state.file).not.toHaveBeenCalled();
});

it("cria uma única referência privada com data e autor do servidor, lê a geração exata e recusa sobrescrita", async () => {
  state.metadata.mockRejectedValueOnce({ code: 404 });
  expect(await (await GET(req())).json()).toEqual({ reference: null });
  const result = await POST(req(prices));
  expect(result.status).toBe(201);
  expect(result.headers.get("Cache-Control")).toBe("private, no-store");
  expect(result.headers.get("Vary")).toBe("Authorization");
  const body = await result.json();
  expect(body.reference).toMatchObject({
    ...prices,
    version: 1,
    validFrom: "2026-05-01",
    validThrough: "2027-04-30",
  });
  expect(body.reference).not.toHaveProperty("createdBy");
  expect(state.save).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: "application/json", cacheControl: "private, no-store" },
    })
  );
  const bytes = Buffer.from(state.save.mock.calls[0][0]);
  expect(JSON.parse(bytes.toString())).toEqual({
    ...body.reference,
    createdBy: "test-global",
    createdAt: expect.any(String),
  });
  state.metadata.mockResolvedValue([{ generation: "9", size: bytes.length }]);
  state.download.mockResolvedValue([bytes]);
  expect(await (await GET(req())).json()).toEqual(body);
  expect(state.file).toHaveBeenCalledWith("financial-operations/v1/cassi-pcmso-2026.json", {
    generation: "9",
  });
  state.save.mockRejectedValueOnce({ code: 412 });
  expect((await POST(req({ ...prices, assessmentCents: 200 }))).status).toBe(409);
});

it("não permite cadastrar sobre falha do bucket ou objeto corrompido", async () => {
  state.metadata.mockRejectedValueOnce({ code: 403 });
  expect((await GET(req())).status).toBe(503);
  state.metadata.mockResolvedValueOnce([{ generation: "9", size: 9000 }]);
  expect((await GET(req())).status).toBe(503);
  expect(state.download).not.toHaveBeenCalled();
  state.metadata.mockResolvedValueOnce([{ generation: "9", size: 2 }]);
  state.download.mockResolvedValueOnce([Buffer.from("{}")]);
  expect((await GET(req())).status).toBe(503);
  expect(state.save).not.toHaveBeenCalled();
});

it("não confunde indisponibilidade ao gravar preços com uma referência já existente", async () => {
  state.save.mockRejectedValueOnce(Object.assign(Error("falha-interna-bucket"), { code: 503 }));
  const response = await POST(req(prices));
  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.text()).not.toContain("falha-interna-bucket");
  expect(state.save).toHaveBeenCalledTimes(1);
});
