import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import sharp from "sharp";
import { adminDb } from "@/lib/firebase-admin";
import { requireAuth } from "@/lib/auth/require-auth";
import { badRequest, forbidden } from "@/lib/auth/errors";
import { limitedBytes, privateFailure, privateHeaders } from "@/lib/http/private-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function logoUrl(bytes: Buffer) {
  try {
    const image = sharp(bytes, { limitInputPixels: 16000000 });
    const metadata = await image.metadata();
    if (!["png", "jpeg", "webp"].includes(metadata.format || "")) throw new Error();
    const thumbnail = await image
      .rotate()
      .resize(480, 240, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer();
    if (thumbnail.length > 65536) throw new Error();
    return "data:image/webp;base64," + thumbnail.toString("base64");
  } catch {
    throw badRequest("Selecione uma imagem PNG, JPEG ou WebP de até 2 MB e 16 megapixels.");
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    if (user.tenantId || !["SUPER_ADMIN", "ADMIN"].includes(user.role)) throw forbidden();
    const id = req.nextUrl.searchParams.get("company") || "";
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw badRequest("Cadastro inválido.");
    const logo = await logoUrl(await limitedBytes(req, 2 * 1024 * 1024));
    const company = adminDb.collection("companies").doc(id);
    const audit = adminDb.collection("admin_company_changes").doc();
    await adminDb.runTransaction(async (tx) => {
      const snapshot = await tx.get(company);
      const data = snapshot.data();
      if (!data || data.active !== true || data.isDeleted)
        throw badRequest("Selecione um cadastro ativo.");
      if (data.logoUrl === logo) return;
      tx.update(company, { logoUrl: logo, updatedAt: FieldValue.serverTimestamp() });
      tx.create(audit, {
        companyId: id,
        actorUid: user.uid,
        action: "update_company_logo",
        changedAt: FieldValue.serverTimestamp(),
      });
    });
    return NextResponse.json({ saved: true }, { headers: privateHeaders });
  } catch (error) {
    return privateFailure(error);
  }
}
