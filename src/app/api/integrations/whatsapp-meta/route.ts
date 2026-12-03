import { NextRequest, NextResponse } from "next/server";
import { z } from "zod/v3";
import { requireAuth } from "@/lib/auth/require-auth";
import { badRequest, forbidden, AuthError } from "@/lib/auth/errors";
import type { AuthContext } from "@/lib/auth/auth-context";
import { limitedJson, privateFailure, privateHeaders } from "@/lib/http/private-api";
import { pilotNumbers, replyWindowOpen } from "@/lib/integrations/meta-pilot";
import {
  credentials,
  pilotFeed,
  readPilot,
  savePilot,
  sendPilot,
} from "@/lib/integrations/meta-pilot-store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (x: unknown) => NextResponse.json(x, { headers: privateHeaders });
function allow(user: AuthContext) {
  if (
    user.role !== "SUPER_ADMIN" &&
    (user.tenantId || !["ADMIN", "OPERATIONS"].includes(user.role))
  )
    throw forbidden("Central restrita à equipe interna.");
  return user;
}
const action = z.discriminatedUnion("action", [
  pilotNumbers
    .extend({ action: z.literal("configure"), revision: z.string().uuid().nullable() })
    .strict(),
  z.object({ action: z.literal("check"), revision: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal("send"),
      revision: z.string().uuid(),
      requestId: z.string().uuid(),
      body: z.string().trim().min(1).max(4096).nullable(),
    })
    .strict(),
]);
export async function GET(req: NextRequest) {
  try {
    const user = allow(await requireAuth(req));
    const config = await readPilot();
    const feed = config ? await pilotFeed(config) : { events: [], lastIncoming: 0 };
    allow(await requireAuth(req));
    return json({
      config,
      canConfigure: user.role !== "OPERATIONS",
      canReply: replyWindowOpen(feed.lastIncoming, Date.now()),
      ...feed,
    });
  } catch (e) {
    return privateFailure(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    const user = allow(await requireAuth(req));
    const parsed = action.safeParse(await limitedJson(req, 20000));
    if (!parsed.success)
      throw badRequest("Confira o ID do telefone, o destinatário com DDI e os campos da operação.");
    const data = parsed.data;
    if (data.action === "configure") {
      if (user.role === "OPERATIONS") throw forbidden("Cadastro restrito à administração interna.");
      await savePilot(
        { phoneNumberId: data.phoneNumberId, recipient: data.recipient },
        data.revision,
        user.uid
      );
      return json({ message: "Números de teste salvos." });
    }
    const config = await readPilot();
    if (!config || config.revision !== data.revision)
      throw new AuthError("Confira o cadastro atual do piloto.", 409);
    if (data.action === "check") {
      const { accessToken } = await credentials();
      const result = await fetch(
        `https://graph.facebook.com/v27.0/${config.phoneNumberId}?fields=id,display_phone_number`,
        {
          headers: { Authorization: "Bearer " + accessToken },
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          cache: "no-store",
        }
      );
      if (!result.ok) throw new AuthError("A Meta não confirmou acesso ao ID deste telefone.", 424);
      const info = await result.json();
      if (info.id !== config.phoneNumberId)
        throw new AuthError("ID do telefone não confirmado.", 424);
      allow(await requireAuth(req));
      return json({
        message: "Número confirmado pela Meta: " + String(info.display_phone_number || info.id),
      });
    }
    await sendPilot(config, data.requestId, data.body, user.uid);
    return json({
      message: "Solicitação aceita pela Meta. Confira a entrega nos eventos do piloto.",
    });
  } catch (e) {
    return privateFailure(e);
  }
}
