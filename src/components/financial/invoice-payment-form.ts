import type { ContractCommercialTerms } from "@/lib/financial/contract-flow";
import type { FinanceForm } from "./operations-workspace";

export function invoicePaymentForm(
  terms: ContractCommercialTerms | undefined,
  form: FinanceForm
): FinanceForm {
  if (terms?.paymentBasis !== "days_after_invoice") return form;
  return {
    ...form,
    description: `${form.description} Vencimento em ${terms.paymentDays} dia(s) corrido(s) após a emissão.`,
    fields: [
      ...form.fields.filter((field) => !["dueDate", "reason"].includes(field.name)),
      { name: "issuedOn", label: "Data de emissão da nota fiscal", type: "date" },
      { name: "invoiceReference", label: "Referência da nota fiscal (emissor, série e número)" },
    ],
    build(data) {
      const command = form.build(data);
      delete command.dueDate;
      return {
        ...command,
        invoice: {
          issuedOn: String(data.get("issuedOn") || ""),
          reference: String(data.get("invoiceReference") || "").trim(),
        },
      };
    },
  };
}
