import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { checkConsent, cookieName, enroll, settings } from "@/lib/integrations/gmail-operacional";
import { mailboxVault } from "@/lib/integrations/gmail-operacional-vault";
import { privateHeaders } from "@/lib/http/private-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const headers = { ...privateHeaders, "Referrer-Policy": "no-referrer" };
  let origin: string;
  let result = "falha";
  try {
    const cfg = settings();
    origin = cfg.origin;
    const query = request.nextUrl.searchParams;
    const nonce = request.cookies.get(cookieName)?.value || "";
    const proof = checkConsent(cfg, nonce, query.get("state") || "");
    if (query.has("error")) result = "cancelado";
    else {
      const [account, doc] = await Promise.all([
        adminAuth.getUser(cfg.owner),
        adminDb.collection("users").doc(cfg.owner).get(),
      ]);
      const profile = doc.data();
      if (
        account.disabled ||
        profile?.role !== "SUPER_ADMIN" ||
        profile.accessEnabled === false ||
        profile.isDeleted === true ||
        (account.tokensValidAfterTime &&
          Date.parse(account.tokensValidAfterTime) > Number(nonce.split(".")[0]))
      )
        throw new Error("access");
      await enroll(cfg, query.get("code") || "", proof, mailboxVault(cfg.project).save);
      result = "conectado";
    }
  } catch {
    // Discard provider errors, codes and secret-manager diagnostics.
    try {
      origin = settings().origin;
    } catch {
      return new NextResponse(null, { status: 503, headers });
    }
  }
  const response = NextResponse.redirect(origin + "/admin/operations?gmailOperacional=" + result, {
    status: 303,
    headers,
  });
  response.cookies.set(cookieName, "", {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 0,
  });
  return response;
}
