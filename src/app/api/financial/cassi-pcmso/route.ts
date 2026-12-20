import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/require-auth";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { limitedJson, privateFailure, privateHeaders } from "@/lib/http/private-api";
import { createCassiPcmso, getCassiPcmso } from "@/services/cassi-pcmso";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const reference = await getCassiPcmso(user);
    return NextResponse.json({ reference }, { headers: privateHeaders });
  } catch (error) {
    return privateFailure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    requireFinancialAccess(user);
    const reference = await createCassiPcmso(user, await limitedJson(request, 1024));
    return NextResponse.json({ reference }, { status: 201, headers: privateHeaders });
  } catch (error) {
    return privateFailure(error);
  }
}
