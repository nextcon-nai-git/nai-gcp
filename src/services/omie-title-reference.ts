import "server-only";
import { AuthError } from "@/lib/auth/errors";
import type { FinanceTitle } from "@/lib/financial/operations";

export function isCancelledOmieTitle(status: unknown) {
  return typeof status === "string" && status.trim().toUpperCase() === "CANCELADO";
}

// Manual links and export readbacks share the same ledger and uniqueness rule.
export function assertOmieReferenceAvailable(
  titles: readonly FinanceTitle[],
  sourceId: string,
  kind: FinanceTitle["kind"],
  reference: string
) {
  if (
    titles.some(
      (t) =>
        t.id !== sourceId &&
        t.kind === kind &&
        t.externalReference === reference &&
        t.status !== "cancelled"
    )
  )
    throw new AuthError("Esta referência Omie já está vinculada a outro título.", 409);
}
