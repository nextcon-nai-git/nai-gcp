import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/require-auth";
import { requireAvpAccess, canAccessAvpEvidence } from "@/lib/auth/avp-access";
import { AuthError } from "@/lib/auth/errors";
import { getAvpPeriodicSettings } from "@/services/avp-periodic-sync";
import { readAvpAdmissions } from "@/services/avp-periodic-control";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };

async function authorize(req: NextRequest) {
  const user = await requireAuth(req);
  requireAvpAccess(user);
  if (!canAccessAvpEvidence(user)) throw new AuthError("Acesso restrito à operação AVP.", 403);
}

export async function GET(req: NextRequest) {
  try {
    await authorize(req);
    const settings = await getAvpPeriodicSettings();
    const id = settings.campaignUrl.match(
      /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)\/edit$/
    )?.[1];
    if (!id) throw new Error("Fonte ausente");
    const data = await readAvpAdmissions(id);
    await authorize(req);
    return NextResponse.json(data, { headers });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof AuthError
            ? error.message
            : "Não foi possível ler a aba Admissionais RH da campanha conectada.",
      },
      { status: error instanceof AuthError ? error.status : 503, headers }
    );
  }
}
