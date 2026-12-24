// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";
import { GET } from "./callback/route";
import { cookieName } from "@/lib/integrations/gmail-operacional";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  account: vi.fn(),
  profile: vi.fn(),
  save: vi.fn(),
  load: vi.fn(),
}));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: mocks.actor }));
vi.mock("@/lib/firebase-admin", () => ({
  adminAuth: { getUser: mocks.account },
  adminDb: { collection: () => ({ doc: () => ({ get: async () => ({ data: mocks.profile }) }) }) },
}));
vi.mock("@/lib/integrations/gmail-operacional-vault", () => ({
  mailboxVault: () => ({ save: mocks.save, load: mocks.load }),
}));

const origin = "https://nai.example.org";
const path = origin + "/api/admin/gmail-operacional";
const role = "SUPER_ADMIN";
const mailbox = "operacional@example.org";
const grant = {
  access_token: "fake-access",
  refresh_token: "fake-refresh",
  scope: "https://www.googleapis.com/auth/gmail.readonly",
};
const api = vi.fn(async (url: string) =>
  Response.json(
    url.endsWith("/token") ? grant : url.includes("/profile") ? { emailAddress: mailbox } : {}
  )
);
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", api);
  for (const [key, value] of Object.entries({
    ORIGIN: origin,
    MAILBOX: mailbox,
    OWNER_UID: "owner",
    PROJECT: "test-proj",
    CLIENT_ID: "test.apps.googleusercontent.com",
    CLIENT_SECRET: "fake-secret",
  }))
    vi.stubEnv("NAI_OP_GMAIL_" + key, value);
  mocks.actor.mockResolvedValue({ uid: "owner", role });
  mocks.profile.mockReturnValue({ role });
  mocks.account.mockResolvedValue({ disabled: false });
  mocks.load.mockResolvedValue("fake-refresh");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function request(action: string) {
  return POST(
    new NextRequest(path, {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    })
  );
}
async function callback(cancel = false, code = "test-code") {
  const start = await request("connect");
  const cookie = start.cookies.get(cookieName)!;
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  const state = new URL((await start.json()).url).searchParams.get("state")!;
  return GET(
    new NextRequest(
      path + "/callback?state=" + state + (cancel ? "&error=access_denied" : "&code=" + code),
      { headers: { cookie: cookieName + "=" + cookie.value } }
    )
  );
}
it("blocks a different administrator before any provider interaction", async () => {
  mocks.actor.mockResolvedValue({ uid: "other", role });
  expect((await request("verify")).status).toBe(403);
  expect(mocks.load).not.toHaveBeenCalled();
  expect(api).not.toHaveBeenCalled();
});
it("does not allow send or arbitrary operations", async () => {
  expect((await request("send")).status).toBe(400);
  expect(api).not.toHaveBeenCalled();
});
it("does not return any mail or credentials from the probe", async () => {
  const response = await request("verify");
  expect(await response.json()).toEqual({ verified: true });
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(mocks.save).not.toHaveBeenCalled();
});
it("clears the cookie and redirects without the code on success", async () => {
  const response = await callback();
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(
    origin + "/admin/operations?gmailOperacional=conectado"
  );
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.cookies.get(cookieName)?.value).toBe("");
  expect(mocks.save).toHaveBeenCalledWith("fake-refresh");
});
it("rejects missing state before token exchange", async () => {
  const response = await GET(new NextRequest(path + "/callback?code=test-code"));
  expect(response.headers.get("location")).toContain("=falha");
  expect(api).not.toHaveBeenCalled();
});
it("rechecks revocation before saving", async () => {
  mocks.account.mockResolvedValue({ disabled: true });
  expect((await callback()).headers.get("location")).toContain("=falha");
  expect(api).not.toHaveBeenCalled();
});
it("respects refusal without saving", async () => {
  expect((await callback(true)).headers.get("location")).toContain("=cancelado");
  expect(api).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it("returns a private 503 without redirect if configuration disappeared", async () => {
  vi.stubEnv("NAI_OP_GMAIL_ORIGIN", "");
  const result = await GET(new NextRequest(path + "/callback?code=fake-code"));
  expect(result.status).toBe(503);
  expect(result.headers.get("location")).toBeNull();
  expect(result.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await result.text()).toBe("");
  expect(api).not.toHaveBeenCalled();
});
it.each([{ role: "ADMIN" }, { role, accessEnabled: false }, { role, isDeleted: true }])(
  "blocks a changed administrator profile at callback: %j",
  async (profile) => {
    mocks.profile.mockReturnValue(profile);
    expect((await callback()).headers.get("location")).toContain("=falha");
    expect(mocks.save).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  }
);
it("rejects credentials revoked after the consent request started", async () => {
  mocks.account.mockResolvedValue({
    disabled: false,
    tokensValidAfterTime: new Date(Date.now() + 60000).toISOString(),
  });
  expect((await callback()).headers.get("location")).toContain("=falha");
  expect(api).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it("redacts a vault failure and clears the consent cookie", async () => {
  mocks.save.mockRejectedValueOnce(new Error("private test diagnostic"));
  const result = await callback();
  expect(result.headers.get("location")).toBe(origin + "/admin/operations?gmailOperacional=falha");
  expect(result.cookies.get(cookieName)?.value).toBe("");
  expect(await result.text()).toBe("");
});

it("rejects an empty authorization code even with valid consent state", async () => {
  const response = await callback(false, "");
  expect(response.headers.get("location")).toBe(
    origin + "/admin/operations?gmailOperacional=falha"
  );
  expect(response.cookies.get(cookieName)?.value).toBe("");
  expect(api).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
