import { normalizeCnpj } from "@/lib/cnpj";
import type { BillingQueueItem } from "./billing-queue";

export const billingStatusNames = {
  measurement: "Aguardando medição",
  invoice: "Medição com saldo a conferir",
  advance: "Antecipação documentada",
  review: "Revisão necessária",
} as const;
export type BillingQueueStatus = keyof typeof billingStatusNames;

export function searchBillingItem(item: BillingQueueItem, query: string): boolean {
  const normalize = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const text = query.trim();
  if (!text) return true;
  return (
    normalize(
      `${item.company} ${item.cnpj} ${item.contract} ${item.service} ${item.period} ${item.owner}`
    ).includes(normalize(text)) ||
    (normalizeCnpj(text).length >= 8 && normalizeCnpj(item.cnpj).includes(normalizeCnpj(text)))
  );
}
