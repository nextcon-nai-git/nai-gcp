import { randomUUID } from "node:crypto";
import { z } from "zod/v3";
import { adminDb } from "@/lib/firebase-admin";
import { firebaseConfig } from "@/firebase/config";
import { AuthError } from "@/lib/auth/errors";
import {
  pilotNumbers,
  replyWindowOpen,
  storageId,
  type PilotConfig,
  type PilotEvent,
  type PilotNumbers,
} from "./meta-pilot";

const root = () => adminDb.collection("integrations").doc("whatsapp-meta-pilot");
const channel = (revision: string) => root().collection("channels").doc(revision);
const configSchema = pilotNumbers.extend({ revision: z.string().uuid() });
export async function readPilot() {
  const result = configSchema.safeParse((await root().get()).data());
  return result.success ? result.data : null;
}
export async function savePilot(numbers: PilotNumbers, expected: string | null, uid: string) {
  await adminDb.runTransaction(async (tx) => {
    const old = (await tx.get(root())).data();
    if ((old?.revision ?? null) !== expected)
      throw new AuthError("Cadastro alterado. Atualize a central.", 409);
    if (old?.phoneNumberId === numbers.phoneNumberId && old?.recipient === numbers.recipient)
      return;
    tx.set(root(), { ...numbers, revision: randomUUID(), updatedBy: uid, updatedAt: Date.now() });
  });
}
const credentialSchema = z.object({
  accessToken: z.string().min(1),
  appSecret: z.string().min(1),
  verifyToken: z.string().min(1),
});
type Credentials = z.infer<typeof credentialSchema>;
let cached: { value: Credentials; until: number } | null = null;
export async function credentials(): Promise<Credentials> {
  if (cached && Date.now() < cached.until) return cached.value;
  try {
    const { auth, secretmanager } = await import("googleapis/build/src/apis/secretmanager");
    const api = secretmanager({
      version: "v1",
      auth: new auth.GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] }),
    });
    const name = `projects/${firebaseConfig.projectId}/secrets/nai-whatsapp-meta-pilot/versions/latest`;
    const { data } = await api.projects.secrets.versions.access(
      { name },
      { timeout: 6000, retry: false }
    );
    const value = credentialSchema.parse(
      JSON.parse(Buffer.from(data.payload?.data || "", "base64").toString("utf8"))
    );
    cached = { value, until: Date.now() + 60000 };
    return value;
  } catch {
    throw new AuthError("Credenciais da Meta indisponíveis no Secret Manager.", 503);
  }
}
export async function saveEvents(config: PilotConfig, events: PilotEvent[]) {
  const ref = channel(config.revision);
  const unique = new Map(
    events.map((e) => [
      storageId(JSON.stringify([e.kind, e.id, e.kind === "status" ? e.text : ""])),
      e,
    ])
  );
  const entries = [...unique];
  for (let i = 0; i < entries.length; i += 350) {
    const batch = adminDb.batch();
    for (const [key, e] of entries.slice(i, i + 350)) {
      batch.set(ref.collection(e.kind).doc(key), { id: e.id, at: e.at, text: e.text });
    }
    await batch.commit();
  }
}
export async function pilotFeed(config: PilotConfig) {
  const ref = channel(config.revision);
  const kinds = ["incoming", "outgoing", "status"] as const;
  const groups = await Promise.all(
    kinds.map(async (kind) => {
      const rows = await ref.collection(kind).orderBy("at", "desc").limit(40).get();
      return rows.docs.map((doc) => {
        const row = doc.data();
        return {
          key: kind + doc.id,
          kind,
          at: Number(row.at),
          text: String(row.text || ""),
          state: String(row.state || ""),
          id: String(row.id || ""),
        };
      });
    })
  );
  return { events: groups.flat().sort((a, b) => b.at - a.at), lastIncoming: groups[0][0]?.at || 0 };
}

export async function sendPilot(
  config: PilotConfig,
  requestId: string,
  body: string | null,
  uid: string
) {
  const creds = await credentials();
  const ref = channel(config.revision);
  const outgoing = ref.collection("outgoing").doc(requestId);
  const reserved = await adminDb.runTransaction(async (tx) => {
    const [current, prior] = await Promise.all([tx.get(root()), tx.get(outgoing)]);
    if (current.get("revision") !== config.revision)
      throw new AuthError("O número do piloto mudou. Atualize a central.", 409);
    if (prior.exists) {
      if (
        prior.get("state") === "accepted" &&
        prior.get("operator") === uid &&
        prior.get("payloadHash") === storageId(JSON.stringify(body))
      )
        return false;
      throw new AuthError(
        "Esta tentativa já foi registrada. Confira a conversa antes de iniciar outra.",
        409
      );
    }
    if (body !== null) {
      const latest = await tx.get(ref.collection("incoming").orderBy("at", "desc").limit(1));
      if (!replyWindowOpen(latest.docs[0]?.get("at"), Date.now()))
        throw new AuthError(
          "Aguarde uma mensagem de texto do destinatário de teste para responder.",
          409
        );
    }
    tx.create(outgoing, {
      at: Date.now(),
      text: body ?? "Modelo hello_world",
      operator: uid,
      payloadHash: storageId(JSON.stringify(body)),
      state: "pending",
    });
    return true;
  });
  if (!reserved) return;
  const payload =
    body === null
      ? { type: "template", template: { name: "hello_world", language: { code: "en_US" } } }
      : { type: "text", text: { body } };
  let id: string;
  try {
    const result = await fetch(
      `https://graph.facebook.com/v27.0/${config.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + creds.accessToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ messaging_product: "whatsapp", to: config.recipient, ...payload }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
      }
    );
    if (!result.ok && result.status >= 400 && result.status < 500) {
      throw new AuthError(
        "A Meta recusou o envio. Confira o número, o destinatário e as credenciais do piloto.",
        422
      );
    }
    if (!result.ok) throw Error("upstream");
    const response = await result.json();
    id = response.messages?.[0]?.id;
    if (typeof id !== "string" || !id) throw Error("upstream");
  } catch (e) {
    await outgoing.update({ state: e instanceof AuthError ? "rejected" : "unknown" });
    if (e instanceof AuthError) throw e;
    throw new AuthError(
      "Envio sem confirmação. Confira o WhatsApp de teste antes de repetir.",
      502
    );
  }
  await outgoing.update({ id, state: "accepted" });
}
