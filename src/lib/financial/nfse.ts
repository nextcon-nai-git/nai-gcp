import { z } from "zod/v3";

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + "T00:00:00Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Data inválida");
export const InvoiceQuerySchema = z
  .object({
    provider: z.enum(["omie", "national"]).default("omie"),
    start: date,
    end: date,
    environment: z.enum(["P", "H"]),
    page: z.number().int().min(1).max(10000).default(1),
  })
  .strict()
  .refine((q) => {
    const limit = new Date(q.start + "T00:00:00Z");
    const month = limit.getUTCMonth();
    limit.setUTCFullYear(limit.getUTCFullYear() + 1);
    // An anniversary of February 29 falls on February 28 in a non-leap year.
    if (limit.getUTCMonth() !== month) limit.setUTCDate(0);
    return q.start <= q.end && Date.parse(q.end) <= limit.getTime();
  }, "Selecione um período de até 12 meses");
export type InvoiceQuery = z.infer<typeof InvoiceQuerySchema>;
export type FiscalInvoice = {
  id: string;
  number: string;
  customer: string;
  issuedOn: string;
  amountCents: number;
  status: "billed" | "cancelled" | "not_billed";
  issuerDocument: string;
  issuerMunicipalRegistration: string;
  issuerCity: string;
  orderNumber: string;
};
export const fiscalIssueLabel = {
  scope: "Emissor ou ambiente incompatível",
  date: "Data de emissão inválida ou fora do período",
  duplicate: "Identificador repetido na página",
  identity: "Identificação da nota incompleta",
  status: "Situação fiscal não reconhecida",
  amount: "Valor ausente ou com precisão inválida",
  format: "Estrutura incompleta",
} as const;
// Only one unrecognized ASCII letter and the numeric OS may cross this boundary.
// Do not infer the fiscal outcome from the provider's undocumented codes.
export function isPendingOmieCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]$/.test(value) && !["C", "F", "N"].includes(value);
}
export function isNumericOmieOrder(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{1,15}$/.test(value);
}
export type FiscalIssue = {
  position: number;
  reason: keyof typeof fiscalIssueLabel;
  diagnostic?: { code: string; orderNumber?: string };
};
export type FiscalPage = {
  provider: "omie";
  company: string;
  cnpj: string;
  environment: "H" | "P";
  page: number;
  pages: number;
  total: number;
  invoices: FiscalInvoice[];
  /** Positions are one-based within the original Omie page. Never include fiscal amounts, customer data or NFS-e numbers. */
  omissions?: FiscalIssue[];
};
export const fiscalStatusLabel = {
  billed: "Faturada no Omie",
  cancelled: "Cancelada",
  not_billed: "Não faturada",
} as const;
