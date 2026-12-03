import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod/v3";

export const pilotNumbers = z.object({
  phoneNumberId: z.string().regex(/^[1-9]\d{4,23}$/),
  recipient: z.string().regex(/^[1-9]\d{7,14}$/),
});
export type PilotNumbers = z.infer<typeof pilotNumbers>;
export type PilotConfig = PilotNumbers & { revision: string };
export type PilotEvent = { kind: "incoming" | "status"; id: string; at: number; text: string };

const digest = (value: string) => createHash("sha256").update(value).digest();
export const storageId = (value: string) => digest(value).toString("hex");
export function verifyChallenge(expected: string, supplied: string) {
  return !!expected && !!supplied && timingSafeEqual(digest(expected), digest(supplied));
}
export function verifySignature(raw: Buffer, signature: string, secret: string) {
  if (!secret || !/^sha256=[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(
    createHmac("sha256", secret).update(raw).digest(),
    Buffer.from(signature.slice(7), "hex")
  );
}
export function replyWindowOpen(at: number | undefined, now: number) {
  return !!at && at <= now && now - at < 24 * 3600 * 1000;
}

const entity = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const array = (x: unknown) => (Array.isArray(x) ? x.map(entity) : []);
function event(kind: PilotEvent["kind"], r: Record<string, unknown>, text: string): PilotEvent[] {
  if (
    typeof r.id !== "string" ||
    !r.id ||
    r.id.length > 512 ||
    !/^\d{1,11}$/.test(String(r.timestamp))
  )
    return [];
  return [{ kind, id: r.id, at: Number(r.timestamp) * 1000, text: text.slice(0, 4096) }];
}
export function pilotEvents(payload: unknown, config: PilotNumbers): PilotEvent[] {
  const root = entity(payload);
  if (root.object !== "whatsapp_business_account") return [];
  const events: PilotEvent[] = [];
  for (const item of array(root.entry))
    for (const change of array(item.changes)) {
      const value = entity(change.value);
      if (
        change.field !== "messages" ||
        value.messaging_product !== "whatsapp" ||
        entity(value.metadata).phone_number_id !== config.phoneNumberId
      )
        continue;
      for (const m of array(value.messages)) {
        const body = entity(m.text).body;
        if (
          m.from === config.recipient &&
          m.type === "text" &&
          typeof body === "string" &&
          body.trim()
        )
          events.push(...event("incoming", m, body));
      }
      for (const s of array(value.statuses)) {
        if (
          s.recipient_id === config.recipient &&
          typeof s.status === "string" &&
          ["sent", "delivered", "read", "failed"].includes(s.status)
        )
          events.push(...event("status", s, s.status));
      }
    }
  return events;
}
