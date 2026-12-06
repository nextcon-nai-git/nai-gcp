import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/require-auth";
import { ProposalSourceSchema, sameProposal } from "@/lib/commercial/production-handoff";
import { badRequest } from "@/lib/auth/errors";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { privateFailure, privateHeaders, limitedJson } from "@/lib/http/private-api";
import {
  getProductionBook,
  readCommercialProposal,
  productionCompanies,
  saveProductionCommand,
} from "@/services/production-central";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    requireFinancialAccess(user);
    const [book, companies] = await Promise.all([
      getProductionBook(user),
      productionCompanies(user),
    ]);
    const params = req.nextUrl.searchParams;
    if (params.has("proposalCompany") || params.has("proposalTask")) {
      const parsed = ProposalSourceSchema.safeParse({
        companyId: params.get("proposalCompany"),
        taskId: params.get("proposalTask"),
      });
      if (!parsed.success)
        throw badRequest("Referência da proposta inválida. Abra a proposta pelo funil.");
      const linked = book.records.find((record) =>
        sameProposal(record.proposalSource, parsed.data)
      );
      const handoff = linked
        ? { recordId: linked.id }
        : { proposal: await readCommercialProposal(user, parsed.data) };
      return NextResponse.json({ book, companies, handoff }, { headers: privateHeaders });
    }
    return NextResponse.json({ book, companies }, { headers: privateHeaders });
  } catch (e) {
    return privateFailure(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    requireFinancialAccess(user);
    return NextResponse.json(
      await saveProductionCommand(user, await limitedJson(req, 256 * 1024)),
      {
        headers: privateHeaders,
      }
    );
  } catch (e) {
    return privateFailure(e);
  }
}
