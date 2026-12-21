import { NextRequest, NextResponse } from "next/server";
import { badRequest, forbidden } from "@/lib/auth/errors";
import { isProviderStaff } from "@/lib/auth/provider-staff";
import { requireAuth } from "@/lib/auth/require-auth";
import { limitedFormData, privateFailure, privateHeaders } from "@/lib/http/private-api";
import { homeCareEdition, initializeHomeCare, readHomeCare } from "@/services/home-care-library";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function authorize(request: NextRequest) {
  const { uid, role, tenantId } = await requireAuth(request);
  if (!isProviderStaff(role, tenantId))
    throw forbidden("Material restrito à equipe interna de prestadores.");
  return { uid, canInitialize: role === "SUPER_ADMIN" || role === "ADMIN" };
}

export async function GET(request: NextRequest) {
  try {
    const { canInitialize } = await authorize(request);
    const keys = request.nextUrl.searchParams.getAll("file");
    const file = keys.length === 1 && homeCareEdition.find((item) => item.key === keys[0]);
    if (!file) throw badRequest("Selecione um material disponível.");
    const data = await readHomeCare(file);
    if (!data)
      return NextResponse.json(
        { error: "Material pendente de importação.", canInitialize },
        { status: 404, headers: privateHeaders }
      );
    return new NextResponse(new Uint8Array(data), {
      headers: {
        ...privateHeaders,
        "Content-Type": file.type,
        ...(file.key === "guia"
          ? {}
          : { "Content-Disposition": `attachment; filename="${file.name}"` }),
      },
    });
  } catch (error) {
    return privateFailure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { uid, canInitialize } = await authorize(request);
    if (!canInitialize) throw forbidden("Apenas a administração interna pode importar o pacote.");
    await initializeHomeCare(await limitedFormData(request, 1_200_000), uid);
    return NextResponse.json({ ok: true }, { headers: privateHeaders });
  } catch (error) {
    return privateFailure(error);
  }
}
