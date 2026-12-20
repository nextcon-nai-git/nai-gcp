import "server-only";
import { z } from "zod/v3";
import type { AuthContext } from "@/lib/auth/auth-context";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { AuthError, badRequest } from "@/lib/auth/errors";
import {
  InvoiceQuerySchema,
  type InvoiceQuery,
  type FiscalPage,
  type FiscalReceipt,
  type FiscalIssue,
  fiscalIssueLabel,
  isPendingOmieCode,
  isNumericOmieOrder,
} from "@/lib/financial/nfse";
import { omieConnectorSession } from "@/services/omie-financial";
import { omieAmountUnits, omieUnitsToCents } from "@/lib/financial/omie-dre";

// A provider boundary keeps Omie contracts out of the fiscal workspace.
// A direct national adapter must be implemented and homologated before enabling it.
interface InvoiceReader {
  list(user: AuthContext, query: InvoiceQuery): Promise<FiscalPage>;
}
const text = z.string().max(200);
const digits = (v: string) => v.replace(/\D/g, "");
const documentNumber = z.union([
  text.trim(),
  z.number().int().nonnegative().safe().transform(String),
]);
const recognizedStatus = z.enum(["C", "F", "N"]);
const invoiceId = z.number().int().positive().safe();
const idOnly = z.object({ Cabecalho: z.object({ nCodNF: invoiceId }) });
// A record may be returned before an NFS-e number exists. Never infer that a
// document was billed or substitute a service order for the invoice number.
function receipt(raw: unknown): FiscalReceipt {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const code = (value: unknown) =>
    typeof value === "string" && /^\d{3}$/.test(value) ? value : undefined;
  const receiptStatus = code(r.cStatusRPS);
  const batchStatus = code(r.nStatusLote);
  return {
    ...(typeof r.nNumeroRPS === "string" && /^\d{1,10}$/.test(r.nNumeroRPS)
      ? { receiptNumber: r.nNumeroRPS }
      : {}),
    ...(receiptStatus ? { receiptStatus } : {}),
    ...(batchStatus ? { batchStatus } : {}),
  };
}
// Missing or malformed optional tax fields cannot be interpreted as zero or "no".
function taxes(raw: unknown) {
  if (!raw || typeof raw !== "object") return {};
  const values = raw as Record<string, unknown>;
  const result: { issWithheld?: boolean; issCents?: number } = {};
  if (values.cIssRetido === "S" || values.cIssRetido === "N")
    result.issWithheld = values.cIssRetido === "S";
  const amount = values.nValorISS;
  if (
    (typeof amount === "number" || typeof amount === "string") &&
    /^\d{1,13}(?:\.\d{1,4})?$/.test(String(amount))
  ) {
    try {
      result.issCents = omieUnitsToCents(omieAmountUnits(amount));
    } catch {
      return result;
    }
  }
  return result;
}

const row = z.object({
  RPS: z.unknown().optional(),
  Valores: z.unknown().optional(),
  Cabecalho: z.object({
    nCodNF: invoiceId,
    nNumeroNFSe: documentNumber.nullish().transform((v) => v ?? ""),
    nValorNFSe: z.union([
      z.number().finite().nonnegative().max(1e12),
      z
        .string()
        .regex(/^\d{1,13}(?:\.\d{1,4})?$/)
        .refine((v) => Number(v) <= 1e12),
    ]),
    cStatusNFSe: z
      .string()
      .length(1)
      .regex(/^[A-Z]$/),
    cAmbienteNFSe: z.enum(["H", "P"]),
    cCNPJEmissor: text.refine((v) => /^[0-9.\/\s-]+$/.test(v) && /^\d{14}$/.test(digits(v))),
    cIMEmissor: text.nullish(),
    cCidadeEmissor: text.nullish(),
    cRazaoDestinatario: text.trim().min(1),
  }),
  Emissao: z.object({ cDataEmissao: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/) }),
  OrdemServico: z
    .object({
      nNumeroOS: z.union([text, z.number().int().nonnegative().safe().transform(String)]).nullish(),
    })
    .nullish(),
});
const responseSchema = z.object({
  nPagina: z.number().int().min(1),
  nTotPaginas: z.number().int().nonnegative(),
  nRegistros: z.number().int().min(0).max(20),
  nTotRegistros: z.number().int().nonnegative(),
  nfseEncontradas: z.array(z.unknown()).max(20).default([]),
});
const invalid = () =>
  new AuthError("O Omie retornou paginação ou contagens inconsistentes. Consulte novamente.", 503);

function issueFor(path: (string | number)[]): FiscalIssue["reason"] {
  switch (path.at(-1)) {
    case "nCodNF":
    case "nNumeroNFSe":
    case "cRazaoDestinatario":
      return "identity";
    case "cCNPJEmissor":
    case "cAmbienteNFSe":
      return "scope";
    case "cDataEmissao":
    case "Emissao":
      return "date";
    case "nValorNFSe":
      return "amount";
    case "cStatusNFSe":
      return "status";
    default:
      return "format";
  }
}
const omieReader: InvoiceReader = {
  async list(user, query) {
    const session = await omieConnectorSession(user);
    const toOmie = (v: string) => v.split("-").reverse().join("/");
    const parsed = responseSchema.safeParse(
      await session.call("invoices", {
        nPagina: query.page,
        nRegPorPagina: 20,
        dEmiInicial: toOmie(query.start),
        dEmiFinal: toOmie(query.end),
        cAmbienteNFSe: query.environment,
        cExibirDescricao: "N",
        cExibirDepartamentos: "N",
      })
    );
    if (!parsed.success) throw invalid();
    const data = parsed.data;
    if (
      data.nPagina !== query.page ||
      data.nRegistros !== data.nfseEncontradas.length ||
      data.nTotRegistros < data.nRegistros ||
      (data.nTotRegistros === 0
        ? query.page !== 1 || data.nRegistros !== 0 || data.nTotPaginas > 1
        : data.nTotPaginas < query.page || data.nRegistros === 0)
    )
      throw invalid();
    // Reject both occurrences of an ambiguous ID, even if one copy fails
    // validation elsewhere. A single malformed row must not hide its neighbors.
    const counts = new Map<number, number>();
    for (const raw of data.nfseEncontradas) {
      const code = idOnly.safeParse(raw);
      if (code.success) {
        const id = code.data.Cabecalho.nCodNF;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    const omissions: FiscalIssue[] = [];
    const invoices: FiscalPage["invoices"] = [];
    data.nfseEncontradas.forEach((raw, index) => {
      const omit = (reason: FiscalIssue["reason"]) => {
        omissions.push({ position: index + 1, reason });
      };
      const parsedRow = row.safeParse(raw);
      if (!parsedRow.success) return omit(issueFor(parsedRow.error.issues[0].path));
      const item = parsedRow.data;
      const h = item.Cabecalho;
      if (digits(h.cCNPJEmissor) !== digits(session.cnpj) || h.cAmbienteNFSe !== query.environment)
        return omit("scope");
      const issuedOn = item.Emissao.cDataEmissao.split("/").reverse().join("-");
      const validDate = new Date(issuedOn + "T00:00:00Z");
      if (
        issuedOn < query.start ||
        issuedOn > query.end ||
        !Number.isFinite(validDate.getTime()) ||
        validDate.toISOString().slice(0, 10) !== issuedOn
      )
        return omit("date");
      if (counts.get(h.nCodNF) !== 1) return omit("duplicate");
      if (h.cStatusNFSe === "F" && !h.nNumeroNFSe) return omit("identity");
      let amountCents: number;
      try {
        amountCents = omieUnitsToCents(omieAmountUnits(h.nValorNFSe));
      } catch {
        return omit("amount");
      }
      // Check every other field first. An unknown status never creates an
      // invoice, even if the rest of the source record is valid.
      const status = recognizedStatus.safeParse(h.cStatusNFSe);
      if (!status.success) {
        if (!isPendingOmieCode(h.cStatusNFSe)) return omit("status");
        const orderNumber = item.OrdemServico?.nNumeroOS;
        omissions.push({
          position: index + 1,
          reason: "status",
          diagnostic: {
            code: h.cStatusNFSe,
            ...receipt(item.RPS),
            ...(isNumericOmieOrder(orderNumber) ? { orderNumber } : {}),
          },
        });
        return;
      }
      invoices.push({
        ...receipt(item.RPS),
        ...taxes(item.Valores),
        id: `omie:${h.nCodNF}`,
        number: h.nNumeroNFSe,
        customer: h.cRazaoDestinatario,
        issuedOn,
        amountCents,
        status: ({ C: "cancelled", F: "billed", N: "not_billed" } as const)[status.data],
        issuerDocument: digits(h.cCNPJEmissor),
        issuerMunicipalRegistration: h.cIMEmissor ?? "",
        issuerCity: h.cCidadeEmissor ?? "",
        orderNumber: item.OrdemServico?.nNumeroOS?.trim() || "",
      });
    });
    if (!invoices.length && omissions.length && data.nTotPaginas === 1) {
      const reasons = [...new Set(omissions.map((issue) => fiscalIssueLabel[issue.reason]))];
      throw new AuthError(
        `Nenhum registro pôde ser validado. ${reasons.join(". ")}. Confira no Omie.`,
        503
      );
    }
    return {
      provider: "omie",
      company: session.company,
      cnpj: session.cnpj,
      environment: query.environment,
      page: data.nPagina,
      pages: data.nTotPaginas,
      total: data.nTotRegistros,
      invoices,
      ...(omissions.length ? { omissions } : {}),
    };
  },
};
export async function listFiscalInvoices(user: AuthContext, input: unknown): Promise<FiscalPage> {
  requireFinancialAccess(user);
  const parsed = InvoiceQuerySchema.safeParse(input);
  if (!parsed.success)
    throw badRequest("Informe ambiente, página e datas válidas em um período de até 12 meses.");
  if (parsed.data.provider === "national")
    throw new AuthError(
      "Emissão direta ainda não implementada e homologada. Use o Omie nesta etapa.",
      409
    );
  return omieReader.list(user, parsed.data);
}
