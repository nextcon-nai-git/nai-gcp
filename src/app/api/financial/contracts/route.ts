import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { requireAuth } from "@/lib/auth/require-auth";
import { dashboardScope } from "@/lib/auth/dashboard-access";
import { AuthError, forbidden } from "@/lib/auth/errors";
export const dynamic = "force-dynamic";
// A commercial reference is not a monthly average. Never invent a zero when
// only the imported dossier is present or when its two monetary fields disagree.
function registeredValue(row: Record<string, unknown>) {
  if (row.currency != null && row.currency !== "BRL") return null;
  const raw = row.value;
  const explicit = raw != null && raw !== "";
  const units = row.valueCents;
  const hasCents = units != null && units !== "";
  const asCents = (v: unknown, isCents: boolean) => {
    if (typeof v !== "number" && typeof v !== "string") return null;
    const pattern = isCents ? /^([0-9]{1,14})$/ : /^([0-9]{1,12})(?:\.([0-9]{1,2}))?$/;
    const match = pattern.exec(String(v).trim());
    if (!match) return null;
    return isCents
      ? Number(match[1])
      : Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  };
  const major = asCents(raw, false),
    minor = asCents(units, true);
  if (
    (explicit && major === null) ||
    (hasCents && minor === null) ||
    (explicit && hasCents && major !== minor)
  )
    return null;
  const result = major ?? minor;
  return result === null ? null : result / 100;
}
function registeredStatus(raw: unknown) {
  const labels = new Map([
    ["active", "Ativo"],
    ["ativo", "Ativo"],
    ["inactive", "Inativo"],
    ["inativo", "Inativo"],
    ["draft", "Rascunho"],
    ["rascunho", "Rascunho"],
    ["pending", "Pendente"],
    ["pendente", "Pendente"],
    ["expired", "Vencido"],
    ["vencido", "Vencido"],
    ["suspended", "Suspenso"],
    ["suspenso", "Suspenso"],
    ["canceled", "Cancelado"],
    ["cancelled", "Cancelado"],
    ["cancelado", "Cancelado"],
    ["terminated", "Encerrado"],
    ["encerrado", "Encerrado"],
  ]);
  return typeof raw === "string" ? (labels.get(raw.trim().toLowerCase()) ?? null) : null;
}
export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const user = await requireAuth(request);
    // Operational company scope must not grant providers commercial access
    // through the Admin SDK, which bypasses the Firestore client rules.
    if (user.role === "PROVIDER" || user.role === "SCOPED_PROVIDER") throw forbidden();
    const scope = dashboardScope(user, request.nextUrl.searchParams.get("company") || "all");
    // Server-authorized aggregation avoids the forbidden browser collectionGroup query.
    const query = scope
      ? adminDb.collection("companies").doc(scope).collection("contracts")
      : adminDb.collectionGroup("contracts");
    // A collection-group orderBy requires an additional index. Fetch a bounded
    // result, reject incomplete portfolios, then sort in memory.
    const result = await query.limit(1001).get();
    if (result.size > 1000)
      throw new AuthError("Selecione uma empresa para consultar mais de 1.000 contratos.", 422);
    const contracts = result.docs
      .map((doc) => {
        const row = doc.data();
        return {
          id: doc.ref.path,
          companyName: String(row.companyName || ""),
          title: String(row.title || ""),
          value: registeredValue(row),
          statusLabel: registeredStatus(row.status),
          fixedMonthly: row.billingType === "fixed_monthly" && row.frequency === "monthly",
        };
      })
      .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
    return NextResponse.json({ contracts }, { headers });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof AuthError ? e.message : "Não foi possível consultar os contratos." },
      { status: e instanceof AuthError ? e.status : 503, headers }
    );
  }
}
