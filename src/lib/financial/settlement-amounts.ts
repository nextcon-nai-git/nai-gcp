import type { FinanceBook } from "./operations";

export class FinanceConflict extends Error {
  status = 409;
}
export function sumCents(values: number[]): number {
  const n = values.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(n)) throw new FinanceConflict("Total excede a precisão permitida.");
  return n;
}
export function settlementCash(s: FinanceBook["settlements"][number]) {
  return sumCents([
    s.principalCents,
    s.interestCents,
    s.fineCents,
    -s.discountCents,
    -s.withholdingCents,
  ]);
}
