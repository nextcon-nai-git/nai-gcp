import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ session: vi.fn(), call: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/services/omie-financial", () => ({ omieConnectorSession: m.session }));
import { listFiscalInvoices } from "./fiscal-invoices";
import type { AuthContext } from "@/lib/auth/auth-context";
import { InvoiceQuerySchema } from "@/lib/financial/nfse";
const admin = { uid: "admin", role: "SUPER_ADMIN", tenantId: null } as AuthContext;
const query = { start: "2026-10-01", end: "2026-10-31", environment: "P", page: 1 };
const fixture = () => ({
  nPagina: 1,
  nTotPaginas: 1,
  nRegistros: 1,
  nTotRegistros: 1,
  nfseEncontradas: [
    {
      Cabecalho: {
        nCodNF: 123,
        nNumeroNFSe: "5",
        nValorNFSe: 123.45,
        cStatusNFSe: "F",
        cAmbienteNFSe: "P",
        cCNPJEmissor: "12345678000190",
        cRazaoDestinatario: "Cliente sintético",
      },
      Emissao: { cDataEmissao: "05/10/2026" },
    },
  ],
});
beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ cnpj: "12.345.678/0001-90", company: "Teste", call: m.call });
  m.call.mockResolvedValue(fixture());
});
describe("fiscal provider boundary", () => {
  it("normalizes the official Omie contract without claiming authorization", async () => {
    const data = await listFiscalInvoices(admin, query);
    expect(data.invoices[0]).toMatchObject({
      amountCents: 12345,
      status: "billed",
      issuedOn: "2026-10-05",
    });
    expect(m.call).toHaveBeenCalledWith(
      "invoices",
      expect.objectContaining({ nPagina: 1, dEmiInicial: "01/10/2026", cAmbienteNFSe: "P" })
    );
    expect(m.call).toHaveBeenCalledOnce();
  });
  it.each(["DOCTOR", "PROVIDER", "CLIENT_ADMIN"])(
    "denies %s before reading credentials",
    async (role) => {
      await expect(
        listFiscalInvoices({ ...admin, role } as AuthContext, query)
      ).rejects.toMatchObject({ status: 403 });
      expect(m.session).not.toHaveBeenCalled();
    }
  );
  it("blocks tenant administrators", async () => {
    await expect(
      listFiscalInvoices({ ...admin, role: "ADMIN", tenantId: "tenant" }, query)
    ).rejects.toMatchObject({ status: 403 });
  });
  it.each([
    { provider: "national" },
    { start: "2026-02-30" },
    { start: "2026-11-01" },
    { start: "2024-01-01" },
    { method: "FaturarOS" },
  ])("fails closed for unsupported input %j", async (patch) => {
    await expect(listFiscalInvoices(admin, { ...query, ...patch })).rejects.toBeDefined();
    expect(m.call).not.toHaveBeenCalled();
  });
  it.each([
    { cCNPJEmissor: "99999999000199" },
    { cAmbienteNFSe: "H" },
    { nValorNFSe: -1 },
    { cStatusNFSe: "X" },
  ])("rejects mismatched or invalid notes %j", async (patch) => {
    const data = fixture();
    Object.assign(data.nfseEncontradas[0].Cabecalho, patch);
    m.call.mockResolvedValue(data);
    await expect(listFiscalInvoices(admin, query)).rejects.toMatchObject({ status: 503 });
  });
  it("rejects notes outside the requested dates and malformed pagination", async () => {
    const data = fixture();
    data.nfseEncontradas[0].Emissao.cDataEmissao = "30/09/2026";
    m.call.mockResolvedValue(data);
    await expect(listFiscalInvoices(admin, query)).rejects.toMatchObject({ status: 503 });
    m.call.mockResolvedValue({ ...fixture(), nPagina: 2 });
    await expect(listFiscalInvoices(admin, query)).rejects.toMatchObject({ status: 503 });
  });
  it("rejects duplicate IDs instead of double counting", async () => {
    const data = fixture();
    data.nfseEncontradas.push(data.nfseEncontradas[0]);
    data.nRegistros = 2;
    data.nTotRegistros = 2;
    m.call.mockResolvedValue(data);
    await expect(listFiscalInvoices(admin, query)).rejects.toMatchObject({ status: 503 });
  });
  it.each([
    ["2025-01-01", "2026-01-01", true],
    ["2025-01-01", "2026-01-02", false],
    ["2024-02-29", "2025-02-28", true],
    ["2024-02-29", "2025-03-01", false],
    ["2023-03-01", "2024-03-01", true],
    ["2023-03-01", "2024-03-02", false],
  ])("limits %s through %s to twelve calendar months", (start, end, valid) => {
    expect(InvoiceQuerySchema.safeParse({ ...query, start, end }).success).toBe(valid);
  });
  it.each([0, 1])("accepts a genuinely empty first page with %i reported pages", async (pages) => {
    m.call.mockResolvedValue({
      nPagina: 1,
      nTotPaginas: pages,
      nRegistros: 0,
      nTotRegistros: 0,
      nfseEncontradas: [],
    });
    expect((await listFiscalInvoices(admin, query)).invoices).toEqual([]);
  });
  it.each([
    { nPagina: 3, nTotPaginas: 2, nTotRegistros: 25 },
    { nPagina: 2, nTotPaginas: 0, nTotRegistros: 0 },
    { nPagina: 1, nTotPaginas: 1, nTotRegistros: 10 },
  ])("rejects an empty page inconsistent with provider totals %j", async (page) => {
    m.call.mockResolvedValue({ ...page, nRegistros: 0, nfseEncontradas: [] });
    await expect(listFiscalInvoices(admin, { ...query, page: page.nPagina })).rejects.toMatchObject(
      { status: 503 }
    );
  });
  it.each([
    [1.005, 101],
    [1.0049, 100],
    [1.0051, 101],
    [10.075, 1008],
    [123.45, 12345],
  ])("rounds decimal invoice %s exactly to %s cents", async (value, cents) => {
    const data = fixture();
    data.nfseEncontradas[0].Cabecalho.nValorNFSe = value;
    m.call.mockResolvedValue(data);
    expect((await listFiscalInvoices(admin, query)).invoices[0].amountCents).toBe(cents);
  });
  it("rejects unsupported precision without showing a rounded false amount", async () => {
    const data = fixture();
    data.nfseEncontradas[0].Cabecalho.nValorNFSe = 1.00001;
    m.call.mockResolvedValue(data);
    await expect(listFiscalInvoices(admin, query)).rejects.toMatchObject({ status: 503 });
  });
});

describe("validação individual das NFS-e", () => {
  const makeRow = (nCodNF: number, overrides: Record<string, unknown> = {}) => {
    const base = fixture().nfseEncontradas[0];
    return {
      Cabecalho: { ...base.Cabecalho, nCodNF, nNumeroNFSe: String(nCodNF), ...overrides },
      Emissao: { cDataEmissao: "11/11/2026" },
    };
  };
  const period = { ...query, start: "2026-11-11", end: "2026-11-11" };
  function page(rows: unknown[], nPagina = 1, total = rows.length) {
    m.call.mockResolvedValue({
      nPagina,
      nTotPaginas: Math.ceil(total / 20),
      nRegistros: rows.length,
      nTotRegistros: total,
      nfseEncontradas: rows,
    });
  }

  it("classifica falhas de escopo e data e preserva a retenção se o ISS exceder o limite", async () => {
    page([
      makeRow(1, { cCNPJEmissor: "inválido" }),
      makeRow(2, { cAmbienteNFSe: "X" }),
      { ...makeRow(3), Emissao: { cDataEmissao: "2026-11-11" } },
      { ...makeRow(4), Emissao: null },
      { ...makeRow(5), Valores: { cIssRetido: "S", nValorISS: "1000000000001" } },
    ]);
    const result = await listFiscalInvoices(admin, period);
    expect(result.omissions).toEqual([
      { position: 1, reason: "scope" },
      { position: 2, reason: "scope" },
      { position: 3, reason: "date" },
      { position: 4, reason: "date" },
    ]);
    expect(result.invoices).toMatchObject([{ id: "omie:5", issWithheld: true }]);
    expect(result.invoices[0]).not.toHaveProperty("issCents");
  });
  it("mantém sete registros íntegros no dia de uma nota com situação não reconhecida", async () => {
    const protectedValues = {
      cStatusNFSe: "X",
      cRazaoDestinatario: "Tomador que não pode aparecer",
      nNumeroNFSe: "NOTA-OCULTA",
    };
    page(Array.from({ length: 8 }, (_, i) => makeRow(i + 1, i === 3 ? protectedValues : {})));
    const result = await listFiscalInvoices(admin, period);
    expect(result.total).toBe(8);
    expect(result.invoices).toHaveLength(7);
    expect(result.omissions).toEqual([
      { position: 4, reason: "status", diagnostic: { code: "X" } },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/NOTA-OCULTA|Tomador que não pode aparecer/);
    expect(m.call).toHaveBeenCalledOnce();
  });
  it("mantém o total do provedor e permite avançar a partir da segunda página incompleta", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => makeRow(i + 1));
    rows[15].Emissao.cDataEmissao = "31/11/2026";
    page(rows, 2, 67);
    const result = await listFiscalInvoices(admin, { ...period, page: 2 });
    expect(result).toMatchObject({
      page: 2,
      pages: 4,
      total: 67,
      omissions: [{ position: 16, reason: "date" }],
    });
    expect(result.invoices).toHaveLength(19);
  });
  it("não devolve dados de outro emitente nem ambiente, registros repetidos ou quantias inválidas", async () => {
    const secret = { cRazaoDestinatario: "Registro reservado" };
    page([
      makeRow(1),
      makeRow(2, { ...secret, cCNPJEmissor: "10000000000099" }),
      makeRow(3, { ...secret, cAmbienteNFSe: "H" }),
      makeRow(4, secret),
      makeRow(4, secret),
      makeRow(5, { ...secret, nValorNFSe: 5.00001 }),
      { ...makeRow(6, secret), Emissao: { cDataEmissao: "10/11/2026" } },
      makeRow(7, { ...secret, nNumeroNFSe: " " }),
      null,
      makeRow(8, { ...secret, nValorNFSe: "1,00" }),
    ]);
    const result = await listFiscalInvoices(admin, period);
    expect(result.invoices.map((i) => i.id)).toEqual(["omie:1"]);
    expect(result.omissions?.map((i) => i.reason)).toEqual([
      "scope",
      "scope",
      "duplicate",
      "duplicate",
      "amount",
      "date",
      "identity",
      "format",
      "amount",
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Registro reservado|10000000000099/);
  });
  it("aceita uma OS numérica e uma nota não faturada sem número sem inventar dados", async () => {
    page([
      {
        ...makeRow(1, { nNumeroNFSe: undefined, cStatusNFSe: "N", nValorNFSe: "10.0750" }),
        OrdemServico: { nNumeroOS: 72 },
      },
      {
        ...makeRow(2, { nNumeroNFSe: 81, cStatusNFSe: "C", cIMEmissor: null }),
        OrdemServico: null,
      },
    ]);
    const result = await listFiscalInvoices(admin, period);
    expect(result.invoices).toMatchObject([
      { number: "", orderNumber: "72", status: "not_billed", amountCents: 1008 },
      { number: "81", orderNumber: "", status: "cancelled" },
    ]);
    expect(result.omissions).toBeUndefined();
  });
  it("retém apenas os motivos em uma página intermediária totalmente inválida", async () => {
    page(
      Array.from({ length: 20 }, (_, i) => makeRow(i + 1, { nValorNFSe: -1 })),
      2,
      67
    );
    const result = await listFiscalInvoices(admin, { ...period, page: 2 });
    expect(result.omissions).toHaveLength(20);
    expect(result.invoices).toEqual([]);
    expect(result.total).toBe(67);
  });
  it("bloqueia toda a página se a contagem do provedor não bate", async () => {
    m.call.mockResolvedValue({ ...fixture(), nRegistros: 2 });
    await expect(listFiscalInvoices(admin, query)).rejects.toMatchObject({ status: 503 });
  });
  it("limita o diagnóstico a código e OS, sem supor autorização, cancelamento ou faturamento", async () => {
    const unknown = {
      cStatusNFSe: "R",
      cRazaoDestinatario: "Tomador reservado",
      nValorNFSe: 5623.99,
      nNumeroNFSe: "999-OCULTA",
    };
    page([
      makeRow(1),
      { ...makeRow(2, unknown), OrdemServico: { nNumeroOS: "0037" } },
      {
        ...makeRow(3, { ...unknown, cStatusNFSe: "E", nNumeroNFSe: null }),
        OrdemServico: { nNumeroOS: 123 },
      },
    ]);
    const result = await listFiscalInvoices(admin, period);
    expect(result.invoices.map((i) => i.id)).toEqual(["omie:1"]);
    expect(result.omissions).toEqual([
      { position: 2, reason: "status", diagnostic: { code: "R", orderNumber: "0037" } },
      { position: 3, reason: "status", diagnostic: { code: "E", orderNumber: "123" } },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Tomador reservado|5623|999-OCULTA/);
  });
  it("não diagnostica linhas fora do escopo ou com qualquer outra falha de validação", async () => {
    const bad = (id: number, patch: Record<string, unknown> = {}) => ({
      ...makeRow(id, { cStatusNFSe: "R", ...patch }),
      OrdemServico: { nNumeroOS: "98765" },
    });
    page([
      makeRow(1),
      bad(2, { cCNPJEmissor: "99999999000199" }),
      bad(3, { cAmbienteNFSe: "H" }),
      bad(4),
      bad(4),
      bad(5, { nValorNFSe: 1.00001 }),
      bad(6, { cRazaoDestinatario: " " }),
      { ...bad(7), Emissao: { cDataEmissao: "10/11/2026" } },
      bad(0),
      bad(9, { nNumeroNFSe: {} }),
    ]);
    const result = await listFiscalInvoices(admin, period);
    expect(result.omissions).toHaveLength(9);
    expect(result.omissions?.every((x) => x.diagnostic === undefined)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("98765");
  });
  it("bloqueia códigos fora da lista de caracteres ASCII seguros", async () => {
    const unsafe = ["r", "é", "Ｚ", "<", "?", "R ", "F\n", "SECRET", "9", 42, undefined];
    page([
      makeRow(1),
      ...unsafe.map((code, i) => ({
        ...makeRow(2 + i, { cStatusNFSe: code }),
        OrdemServico: { nNumeroOS: "98765" },
      })),
    ]);
    const result = await listFiscalInvoices(admin, period);
    expect(result.omissions?.every((x) => x.reason === "status" && !x.diagnostic)).toBe(true);
    expect(result.invoices).toHaveLength(1);
    expect(JSON.stringify(result)).not.toMatch(/98765|SECRET/);
  });
  it("não reproduz texto livre, números longos ou espaços no identificador da OS", async () => {
    const invalid = ["texto", "1.2", " 123", "OS 1", "9876543210123456", "001\n"];
    page([
      makeRow(1),
      ...invalid.map((nNumeroOS, i) => ({
        ...makeRow(i + 2, { cStatusNFSe: "R" }),
        OrdemServico: { nNumeroOS },
      })),
    ]);
    const result = await listFiscalInvoices(admin, period);
    expect(result.omissions?.map((x) => x.diagnostic)).toEqual(invalid.map(() => ({ code: "R" })));
  });

  it("separa retenção, situação fiscal e retorno do RPS sem expor o protocolo", async () => {
    const RPS = {
      nNumeroRPS: "0029",
      cStatusRPS: "003",
      nStatusLote: "004",
      cProtocolo: "reservado",
    };
    const Valores = { cIssRetido: "S", nValorISS: "1.2150" };
    page([
      { ...makeRow(1), RPS, Valores },
      { ...makeRow(2, { cStatusNFSe: "R" }), RPS, Valores },
      { ...makeRow(3), Valores: { cIssRetido: "N", nValorISS: 0 } },
    ]);
    const res = await listFiscalInvoices(admin, period);
    expect(res.invoices).toHaveLength(2);
    expect(res.invoices[0]).toMatchObject({
      receiptStatus: "003",
      batchStatus: "004",
      receiptNumber: "0029",
      issWithheld: true,
      issCents: 122,
      status: "billed",
    });
    expect(res.invoices[1]).toMatchObject({ issWithheld: false, issCents: 0 });
    expect(res.omissions?.[0]?.diagnostic).toEqual({
      code: "R",
      receiptStatus: "003",
      batchStatus: "004",
      receiptNumber: "0029",
    });
    expect(JSON.stringify(res)).not.toContain("reservado");
  });
  it("não transforma campos opcionais inválidos em ausência de retenção ou ISS zero", async () => {
    const RPS = { nNumeroRPS: "reservado", cStatusRPS: "ABC", nStatusLote: "1234" };
    const Valores = { nValorISS: "1.00005", cIssRetido: "?" };
    page([
      { ...makeRow(1), RPS, Valores },
      { ...makeRow(2, { cStatusNFSe: "R", cAmbienteNFSe: "H" }), RPS: { cStatusRPS: "003" } },
    ]);
    const res = await listFiscalInvoices(admin, period);
    expect(res.invoices).toHaveLength(1);
    expect(res.omissions).toEqual([{ position: 2, reason: "scope" }]);
    expect(JSON.stringify(res)).not.toMatch(
      /issWithheld|issCents|receiptNumber|receiptStatus|batchStatus|reservado/
    );
  });
});
