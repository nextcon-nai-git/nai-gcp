import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/require-auth";
import { badRequest, forbidden } from "@/lib/auth/errors";
import { limitedJson, privateFailure, privateHeaders } from "@/lib/http/private-api";
import {
  allowed,
  begin,
  cookieName,
  lifetime,
  settings,
  verify,
} from "@/lib/integrations/gmail-operacional";
import { mailboxVault } from "@/lib/integrations/gmail-operacional-vault";

export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  try {
    const actor = await requireAuth(request);
    const cfg = settings();
    if (!allowed(cfg, actor, request.headers.get("origin"))) throw forbidden();
    const body = await limitedJson(request, 128);
    if (body?.action === "verify") {
      await verify(cfg, await mailboxVault(cfg.project).load());
      return NextResponse.json({ verified: true }, { headers: privateHeaders });
    }
    if (body?.action !== "connect") throw badRequest("Ação inválida.");
    const { nonce, url } = begin(cfg);
    const response = NextResponse.json({ url }, { headers: privateHeaders });
    response.cookies.set(cookieName, nonce, {
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      maxAge: lifetime,
    });
    return response;
  } catch (error) {
    return privateFailure(error);
  }
}
