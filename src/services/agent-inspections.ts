import "server-only";
import type { DocumentData } from "firebase-admin/firestore";
import type { AuthContext } from "@/lib/auth/auth-context";
import { parseClaims } from "@/lib/auth/claims";
import { badRequest, forbidden } from "@/lib/auth/errors";
import { isPgrGlobalAdmin, requirePgrCompany } from "@/lib/auth/require-pgr-access";
import { dateOnly, saoPauloDay } from "@/lib/executive-dashboard";
import { adminDb } from "@/lib/firebase-admin";
import { isRestrictedPgrDocumentType } from "@/lib/pgr-save-plan";
import { getDocumentedRiskScore, getRiskLevel, RISK_CATEGORIES } from "@/lib/risk-assessment";

type Evidence = { facts: string[]; source: string; href: string; partial?: boolean };
const limit = 500;

// Collection-group access is corporate only. Revalidate even for a scheduled run.
async function requireInventoryAccess(user: AuthContext) {
  if (!isPgrGlobalAdmin(user)) throw forbidden();
  const profile = (await adminDb.collection("users").doc(user.uid).get()).data();
  if (!profile || profile.accessEnabled === false || profile.isDeleted) throw forbidden();
  const claims = parseClaims(profile);
  if (!isPgrGlobalAdmin({ ...user, role: claims.role, tenantId: claims.tenantId || null }))
    throw forbidden();
}

// Filter against the authoritative parent, including when a deleted unit left orphaned rows.
async function activeUnits(ids: string[]) {
  const active = new Set<string>();
  const companies = adminDb.collection("companies");
  for (let i = 0; i < ids.length; i += 100) {
    const docs = await adminDb.getAll(...ids.slice(i, i + 100).map((id) => companies.doc(id)), {
      fieldMask: ["active", "isDeleted", "deletedAt"],
    });
    for (const doc of docs) {
      const data = doc.data();
      if (data && data.active !== false && !data.isDeleted && !data.deletedAt) active.add(doc.id);
    }
  }
  return active;
}

function permits(rows: DocumentData[], today: string): string[] {
  const review = rows.filter((r) => r.status === "awaiting_review");
  const signature = rows.filter((r) => r.status === "awaiting_signature");
  if (!review.length && !signature.length) return [];
  const ages = review
    .map((r) => dateOnly(r.createdAt))
    .filter((day): day is string => !!day && day <= today)
    .map((day) => (Date.parse(today) - Date.parse(day)) / 86_400_000);
  return [
    `Triagem documental em ${today}. Permissões de trabalho com estado reconhecido (${review.length + signature.length}), aguardando revisão da APR (${review.length}) ou assinatura (${signature.length}).`,
    ...(review.length
      ? [
          `Em revisão, registros com data de criação válida até hoje (${ages.length} de ${review.length}).` +
            (ages.length
              ? ` Maior espera em dias corridos desde a abertura (${Math.max(...ages)}).`
              : ""),
        ]
      : []),
    "A fila informa o andamento da documentação. Não houve inspeção visual, verificação dos controles em campo ou liberação de trabalho.",
  ];
}

function inventory(rows: DocumentData[], ergonomic: boolean, today: string): string[] {
  const risks = rows.filter(
    (d) =>
      RISK_CATEGORIES.includes(d.category) &&
      (!ergonomic || d.category === "ergonomico") &&
      ["identified", "treating", "controlled"].includes(d.status)
  );
  if (!risks.length) return [];
  const open = risks.filter((r) => r.status !== "controlled");
  const due = open.map((r) => dateOnly(r.dueDate));
  const levels = open.map(({ probability, severity }) => {
    const score = getDocumentedRiskScore({ probability, severity });
    return score === null ? null : getRiskLevel(score);
  });
  return [
    `Inventário em ${today}. Registros ${ergonomic ? "ergonômicos" : "de riscos"} conferidos (${risks.length}), identificados (${risks.filter((r) => r.status === "identified").length}), em tratamento (${risks.filter((r) => r.status === "treating").length}) e marcados como controlados (${risks.length - open.length}).`,
    `Entre os registros em aberto (${open.length}), conferir prazos internos vencidos (${due.filter((d) => d && d < today).length}), vencendo hoje (${due.filter((d) => d === today).length}) e ausentes ou inválidos (${due.filter((d) => !d).length}).`,
    `Pela matriz do NAI, registros abertos com pontuação crítica (${levels.filter((v) => v === "critico").length}), alta (${levels.filter((v) => v === "alto").length}) ou sem dados válidos para pontuação (${levels.filter((v) => v === null).length}). Avaliações marcadas como pendentes em aberto (${open.filter((r) => r.assessmentStatus === "pending").length}).`,
    ergonomic
      ? "A triagem usa a categoria ergonômica registrada. Postura, duração, repetição e carga exigem verificação da atividade pelo profissional responsável."
      : "A triagem reflete o inventário cadastrado. Não houve inspeção em campo, medição de exposição ou validação técnica de controles.",
  ];
}

export async function inspectionEvidence(id: string, user: AuthContext): Promise<Evidence> {
  if (!["inspetor-virtual", "engenheiro-assistente", "ergonomista-assistente"].includes(id))
    throw badRequest("Agente de inspeção desconhecido.");
  await requireInventoryAccess(user);
  const apr = id === "inspetor-virtual";
  const ergonomic = id === "ergonomista-assistente";
  const fields = ["companyId", "status", "isDeleted", "deletedAt", "restricted", "documentType"];
  if (apr) fields.push("createdAt");
  else fields.push("category", "assessmentStatus", "probability", "severity", "dueDate");

  // No orderBy or where that requires a new group index. The limit applies before
  // filtering by path and category. This is not a sample of the latest entries.
  const snapshot = await adminDb
    .collectionGroup(apr ? "permits" : "risks")
    .select(...fields)
    .limit(limit)
    .get();
  const candidates = snapshot.docs.slice(0, limit).flatMap((doc) => {
    const match = apr
      ? /^clinic_portal_private\/pt-apr\/companies\/([^/]+)\/permits\/[^/]+$/.exec(doc.ref.path)
      : /^companies\/([^/]+)\/risks\/[^/]+$/.exec(doc.ref.path);
    if (!match) return [];
    const company = match[1];
    if (
      company.length > 128 ||
      ["all", "unauthorized", ".", ".."].includes(company) ||
      /[\\\u0000-\u001f]/.test(company)
    )
      return [];
    requirePgrCompany(user, company);
    const data = doc.data();
    if ((!apr || data.companyId !== undefined) && data.companyId !== company) return [];
    if (
      data.isDeleted ||
      data.deletedAt ||
      data.restricted ||
      isRestrictedPgrDocumentType(data.documentType)
    )
      return [];
    return [{ company, data }];
  });
  const units = await activeUnits([...new Set(candidates.map((r) => r.company))]);
  const rows = candidates.filter((r) => units.has(r.company)).map((r) => r.data);
  const today = saoPauloDay();
  const facts = apr ? permits(rows, today) : inventory(rows, ergonomic, today);
  const partial = snapshot.size >= limit;
  const source = apr
    ? "Fila de PT e APR"
    : "Inventário de riscos" + (ergonomic ? " · categoria ergonômica" : "");
  return {
    href: apr ? "/risk-management/pt-apr" : "/risk-management",
    source:
      source +
      (partial ? " · recorte dos primeiros 500 registros antes dos filtros" : "") +
      (!facts.length ? " · sem registros utilizáveis no recorte" : ""),
    facts,
    partial,
  };
}
