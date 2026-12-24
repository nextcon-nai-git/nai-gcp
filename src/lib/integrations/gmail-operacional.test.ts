// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  allowed,
  begin,
  checkConsent,
  enroll,
  lifetime,
  openReader,
  settings,
  verify,
} from "./gmail-operacional";

const cfg = {
  mailbox: "operacional@example.org",
  origin: "https://nai.example.org",
  owner: "test-owner",
  project: "test-project",
  clientId: "test.apps.googleusercontent.com",
  secret: "dummy",
};
const mailbox = cfg.mailbox;
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const grant = { access_token: "access-test", scope, refresh_token: "refresh-test" };
const profile = { emailAddress: mailbox };
function simulate(...results: unknown[]) {
  const mock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
    const data = results.shift();
    return data === undefined
      ? new Response("provider private error", { status: 403 })
      : Response.json(data);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("Gmail Operacional", () => {
  it("fails closed on missing or invalid configuration", () => {
    expect(() => settings({ NODE_ENV: "test" })).toThrow("configuration");
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      NAI_OP_GMAIL_MAILBOX: mailbox,
      NAI_OP_GMAIL_ORIGIN: cfg.origin,
      NAI_OP_GMAIL_PROJECT: cfg.project,
      NAI_OP_GMAIL_OWNER_UID: cfg.owner,
      NAI_OP_GMAIL_CLIENT_ID: cfg.clientId,
      NAI_OP_GMAIL_CLIENT_SECRET: cfg.secret,
    };
    expect(settings(env)).toEqual(cfg);
    expect(() => settings({ ...env, NAI_OP_GMAIL_MAILBOX: "outra@example.org" })).toThrow();
    expect(() => settings({ ...env, NAI_OP_GMAIL_ORIGIN: "http://bad.example" })).toThrow();
  });
  it("requires the designated operator, role and exact origin", () => {
    const actor = { role: "SUPER_ADMIN", uid: cfg.owner };
    expect(allowed(cfg, actor, cfg.origin)).toBe(true);
    expect(allowed(cfg, { ...actor, uid: "another" }, cfg.origin)).toBe(false);
    expect(allowed(cfg, { ...actor, role: "ADMIN" }, cfg.origin)).toBe(false);
    expect(allowed(cfg, actor, null)).toBe(false);
    expect(allowed(cfg, actor, cfg.origin + ".example.org")).toBe(false);
  });
  it("requests only offline readonly, uses PKCE and checks state, owner and expiry", () => {
    vi.useFakeTimers();
    const { nonce, url } = begin(cfg);
    const q = new URL(url).searchParams;
    const state = q.get("state")!;
    const verifier = checkConsent(cfg, nonce, state);
    expect(q.getAll("scope")).toEqual([scope]);
    expect(q.get("access_type")).toBe("offline");
    expect(q.get("include_granted_scopes")).toBe("false");
    expect(q.get("login_hint")).toBe(mailbox);
    expect(q.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(url).not.toContain(verifier);
    expect(url).not.toContain(cfg.secret);
    expect(() => checkConsent(cfg, nonce, "")).toThrow();
    expect(() => checkConsent(cfg, begin(cfg).nonce, state)).toThrow();
    expect(() => checkConsent({ ...cfg, owner: "another" }, nonce, state)).toThrow();
    vi.advanceTimersByTime(lifetime * 1000);
    expect(() => checkConsent(cfg, nonce, state)).toThrow();
  });
  it("only saves after both identities and both read directions succeed", async () => {
    const fetchMock = simulate(
      grant,
      profile,
      { ...grant, refresh_token: undefined },
      profile,
      {},
      { messages: [{ id: "sample" }] }
    );
    const save = vi.fn(async () => {
      expect(fetchMock).toHaveBeenCalledTimes(6);
    });
    await enroll(cfg, "fake", "proof", save);
    expect(save).toHaveBeenCalledWith(grant.refresh_token);
    const queries: string[] = [];
    for (const [url, init] of fetchMock.mock.calls) {
      expect(init.cache).toBe("no-store");
      expect(init.redirect).toBe("error");
      if (init.method === "POST") {
        expect(url).toBe("https://oauth2.googleapis.com/token");
        continue;
      }
      expect(init.method).toBe("GET");
      const parsed = new URL(url);
      expect(parsed.origin).toBe("https://gmail.googleapis.com");
      expect(parsed.pathname).toMatch(/^\/gmail\/v1\/users\/me\/(profile|messages)$/);
      if (parsed.pathname.endsWith("messages")) queries.push(parsed.searchParams.get("q")!);
    }
    expect(queries).toEqual([
      "newer_than:1d -in:sent -in:drafts",
      "newer_than:1d in:sent -in:drafts",
    ]);
  });
  it.each([
    { kind: "missing scope", results: [{ ...grant, scope: undefined }] },
    {
      kind: "write",
      results: [{ ...grant, scope: scope + " https://www.googleapis.com/auth/gmail.modify" }],
    },
    { kind: "no offline grant", results: [{ ...grant, refresh_token: undefined }] },
    { kind: "another user", results: [grant, { emailAddress: "other@example.com" }] },
    { kind: "refresh scope", results: [grant, profile, { ...grant, scope: "gmail.send" }] },
    {
      kind: "refresh user",
      results: [grant, profile, grant, { emailAddress: "different@example.org" }],
    },
    { kind: "provider failure", results: [grant, profile, grant, profile, undefined, {}] },
    { kind: "sent unavailable", results: [grant, profile, grant, profile, {}] },
  ])("does not persist on $kind", async ({ results }) => {
    simulate(...results);
    const save = vi.fn();
    await expect(enroll(cfg, "test", "proof", save)).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });
  it("does not expose response details for a revoked credential", async () => {
    simulate();
    await expect(verify(cfg, "refresh-test")).rejects.toThrow(/^google$/);
  });
});

it("refuses missing credentials and invalid codes without contacting Google", async () => {
  const fetchMock = simulate();
  const save = vi.fn();
  await expect(openReader(cfg, "")).rejects.toThrow("missing");
  for (const code of ["", "x".repeat(2049)]) {
    await expect(enroll(cfg, code, "proof", save)).rejects.toThrow("code");
  }
  expect(save).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});
it("restricts subsequent pages to message identifiers and encodes the cursor", async () => {
  const page = { messages: [{ id: "example", threadId: "sample-thread" }] };
  const fetchMock = simulate(grant, profile, page);
  const list = await openReader(cfg, grant.refresh_token);
  const cursor = "test+/=&fields=other";
  expect(await list("in:sent", cursor)).toEqual(page);
  const { searchParams } = new URL(fetchMock.mock.calls[2][0]);
  expect(searchParams.get("pageToken")).toBe(cursor);
  expect(searchParams.getAll("fields")).toEqual(["messages(id,threadId),nextPageToken"]);
  expect(searchParams.get("maxResults")).toBe("100");
});
it("does not accept malformed message lists as a verified connection", async () => {
  simulate(grant, profile, grant, profile, { messages: {} }, {});
  const save = vi.fn();
  await expect(enroll(cfg, "fake", "proof", save)).rejects.toThrow("response");
  expect(save).not.toHaveBeenCalled();
});
