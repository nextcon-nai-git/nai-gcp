import { NextRequest } from "next/server";
import { limitedBytes, privateFailure } from "@/lib/http/private-api";
import { badRequest, forbidden } from "@/lib/auth/errors";
import { pilotEvents, verifyChallenge, verifySignature } from "@/lib/integrations/meta-pilot";
import { credentials, readPilot, saveEvents } from "@/lib/integrations/meta-pilot-store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  try {
    const p = req.nextUrl.searchParams;
    const challenge = p.get("hub.challenge") || "";
    if (
      p.get("hub.mode") !== "subscribe" ||
      !/^\d{1,128}$/.test(challenge) ||
      !p.get("hub.verify_token")
    )
      throw badRequest();
    if (!verifyChallenge((await credentials()).verifyToken, p.get("hub.verify_token") || ""))
      throw forbidden();
    return new Response(challenge, {
      headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
    });
  } catch (e) {
    return privateFailure(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    const sig = req.headers.get("x-hub-signature-256") || "";
    if (!/^sha256=[0-9a-f]{64}$/.test(sig)) throw forbidden();
    const raw = await limitedBytes(req, 1024 * 1024);
    if (!verifySignature(raw, sig, (await credentials()).appSecret)) throw forbidden();
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      throw badRequest();
    }
    const config = await readPilot();
    if (config) await saveEvents(config, pilotEvents(payload, config));
    return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return privateFailure(e);
  }
}
