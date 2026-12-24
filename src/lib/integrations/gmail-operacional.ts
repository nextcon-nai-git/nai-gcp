import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const scope = "https://www.googleapis.com/auth/gmail.readonly";
const callback = "/api/admin/gmail-operacional/callback";
export const cookieName = "__Host-nai-op-consent";
export const lifetime = 600;

export function settings(env: NodeJS.ProcessEnv = process.env) {
  const {
    NAI_OP_GMAIL_MAILBOX: mailbox,
    NAI_OP_GMAIL_ORIGIN: origin,
    NAI_OP_GMAIL_CLIENT_ID: clientId,
    NAI_OP_GMAIL_CLIENT_SECRET: secret,
    NAI_OP_GMAIL_OWNER_UID: owner,
    NAI_OP_GMAIL_PROJECT: project,
  } = env;
  if (
    !mailbox ||
    !/^operacional@[a-z0-9.-]+[.][a-z]{2,}$/.test(mailbox) ||
    !origin ||
    !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
    new URL(origin).origin !== origin ||
    !clientId?.endsWith(".apps.googleusercontent.com") ||
    !secret ||
    !owner?.trim() ||
    !project ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)
  )
    throw new Error("configuration");
  return { origin, clientId, secret, owner, project, mailbox };
}
type Config = ReturnType<typeof settings>;
export function allowed(cfg: Config, user: { uid: string; role: string }, origin: string | null) {
  return origin === cfg.origin && user.role === "SUPER_ADMIN" && user.uid === cfg.owner;
}
function sign(cfg: Config, nonce: string) {
  return createHmac("sha256", cfg.secret)
    .update(JSON.stringify([cfg.origin, cfg.clientId, cfg.owner, cfg.project, cfg.mailbox, nonce]))
    .digest("base64url");
}
export function begin(cfg: Config) {
  const verifier = randomBytes(48).toString("base64url");
  const nonce = Date.now() + "." + verifier;
  const query = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.origin + callback,
    response_type: "code",
    scope,
    access_type: "offline",
    prompt: "select_account consent",
    include_granted_scopes: "false",
    login_hint: cfg.mailbox,
    state: sign(cfg, nonce),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  return { nonce, url: "https://accounts.google.com/o/oauth2/v2/auth?" + query };
}
export function checkConsent(cfg: Config, nonce: string, state: string) {
  const parts = /^(\d{13})\.([A-Za-z0-9_-]{64})$/.exec(nonce);
  const age = Date.now() - Number(parts?.[1]);
  if (
    !parts ||
    age < 0 ||
    age >= lifetime * 1000 ||
    !/^[a-zA-Z0-9_-]{43}$/.test(state) ||
    !timingSafeEqual(Buffer.from(state), Buffer.from(sign(cfg, nonce)))
  )
    throw new Error("state");
  return parts[2];
}
async function google(url: string, init: RequestInit) {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("google");
  return (await response.json()) as Record<string, unknown>;
}
async function token(cfg: Config, grant: Record<string, string>) {
  const result = await google("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.secret, ...grant }),
  });
  if (result.scope !== scope || typeof result.access_token !== "string" || !result.access_token)
    throw new Error("scope");
  return { access: result.access_token, refresh: result.refresh_token };
}
async function reader(cfg: Config, access: string) {
  const root = "https://gmail.googleapis.com/gmail/v1/users/me/";
  const read = (path: string) =>
    google(root + path, { method: "GET", headers: { Authorization: "Bearer " + access } });
  const profile = await read("profile?fields=emailAddress");
  if (
    typeof profile.emailAddress !== "string" ||
    profile.emailAddress.toLowerCase() !== cfg.mailbox
  )
    throw new Error("mailbox");
  return async (q: string, pageToken?: string) => {
    const query = new URLSearchParams({
      q,
      fields: "messages(id,threadId),nextPageToken",
      maxResults: "100",
    });
    if (pageToken) query.set("pageToken", pageToken);
    const result = await read("messages?" + query);
    if (result.messages !== undefined && !Array.isArray(result.messages))
      throw new Error("response");
    return result as { messages?: { id: string; threadId: string }[]; nextPageToken?: string };
  };
}
export async function openReader(cfg: Config, refresh: string) {
  if (!refresh) throw new Error("missing");
  const { access } = await token(cfg, { grant_type: "refresh_token", refresh_token: refresh });
  return reader(cfg, access);
}
// Test both directions even when there are no matching messages. No mail data goes to the UI.
export async function verify(cfg: Config, refresh: string) {
  const list = await openReader(cfg, refresh);
  await Promise.all([
    list("newer_than:1d -in:sent -in:drafts"),
    list("newer_than:1d in:sent -in:drafts"),
  ]);
}
export async function enroll(
  cfg: Config,
  code: string,
  verifier: string,
  save: (value: string) => Promise<void>
) {
  if (!code || code.length > 2048) throw new Error("code");
  const { access, refresh } = await token(cfg, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: cfg.origin + callback,
  });
  if (typeof refresh !== "string" || !refresh) throw new Error("offline");
  await reader(cfg, access);
  await verify(cfg, refresh);
  await save(refresh);
}
