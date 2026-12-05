import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AuthError } from "@/lib/auth/errors";

const m = vi.hoisted(() => ({ auth: vi.fn(), settings: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: m.auth }));
vi.mock("@/services/avp-periodic-sync", () => ({ getAvpPeriodicSettings: m.settings }));
vi.mock("@/services/avp-periodic-control", () => ({ readAvpAdmissions: m.read }));
import { GET } from "./route";
const request = () => new NextRequest("https://example.test/api/clients/grupo-avp/admissions");
const internal = {
  uid: "test",
  role: "OPERATIONS",
  tenantId: null,
  servedCompanies: ["GRUPO_AVP"],
};
beforeEach(() => {
  vi.resetAllMocks();
  m.auth.mockResolvedValue(internal);
  m.settings.mockResolvedValue({
    campaignUrl: "https://docs.google.com/spreadsheets/d/configured/edit",
  });
  m.read.mockResolvedValue({ records: [] });
});
it("usa a campanha configurada e evita cache compartilhado", async () => {
  const res = await GET(request());
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(m.read).toHaveBeenCalledWith("configured");
});
it("exige acesso interno antes de consultar a planilha", async () => {
  m.auth.mockResolvedValue({ ...internal, role: "GUEST" });
  expect((await GET(request())).status).toBe(403);
  expect(m.settings).not.toHaveBeenCalled();
});
it("revalida a autorização antes de liberar a resposta", async () => {
  m.auth
    .mockResolvedValueOnce(internal)
    .mockRejectedValueOnce(new AuthError("Sessão encerrada", 401));
  expect((await GET(request())).status).toBe(401);
});
it("distingue falha de leitura e fila vazia", async () => {
  m.read.mockRejectedValue(new Error("falha interna"));
  const res = await GET(request());
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain("falha interna");
});
