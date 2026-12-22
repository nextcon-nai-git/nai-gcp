import "server-only";
import { createHash, createHmac } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import "@/lib/firebase-admin";
import { firebaseConfig } from "@/firebase/config";
import type { AuthContext } from "@/lib/auth/auth-context";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { requireCurrentFinancialAccess } from "./financial-access";
import { isCancelledOmieTitle } from "./omie-title-reference";
import { AuthError, badRequest } from "@/lib/auth/errors";
import {
  OmieCredentialsSchema,
  OmieQuerySchema,
  type OmieConnection,
  type OmiePage,
} from "@/lib/financial/omie";
import { z } from "zod/v3";
import {
  fromOmieDate,
  OmieDreQuerySchema,
  omieAmountUnits,
  omieUnitsToCents,
  suggestOmieDreActions,
  summarizeOmieDre,
  splitOmieDreQuery,
  toOmieDate,
  type OmieDreReport,
  type OmieDreRow,
} from "@/lib/financial/omie-dre";
import { FinancialActionImportSchema } from "@/lib/financial/actions";
import {
  OmieUpstreamError,
  omieResponseError,
  omieTransportError,
} from "@/lib/financial/omie-errors";
// Default-deny Storage Rules protect this prefix, including from client-side admins.
// No download tokens, signed URLs, credential readback or client Firestore storage.
const file = () =>
  getStorage().bucket(firebaseConfig.storageBucket).file("private-integrations/omie/nextcon.json");
type Credentials = z.infer<typeof OmieCredentialsSchema>;
type Saved = Credentials & {
  company: string;
  cnpj: string;
  verifiedAt: string;
  connectedBy: string;
};
const unavailable = () => new OmieUpstreamError("RESPONSE");
const methods = {
  invoices: ["servicos/nfse", "ListarNFSEs"],
  catalogParties: ["geral/clientes", "ListarClientes"],
  categories: ["geral/categorias", "ListarCategorias"],
  accounts: ["geral/contacorrente", "ListarContasCorrentes"],
  partyDetail: ["geral/clientes", "ConsultarCliente"],
  categoryDetail: ["geral/categorias", "ConsultarCategoria"],
  accountDetail: ["geral/contacorrente", "ConsultarContaCorrente"],
  createSupplier: ["geral/clientes", "IncluirCliente"],
  createPayable: ["financas/contapagar", "IncluirContaPagar"],
  createReceivable: ["financas/contareceber", "IncluirContaReceber"],
  company: ["geral/empresas", "ListarEmpresas"],
  payable: ["financas/contapagar", "ListarContasPagar"],
  receivable: ["financas/contareceber", "ListarContasReceber"],
  dre: ["financas/dre", "ListarDRE"],
  parties: ["geral/clientes", "ListarClientesResumido"],
  payableDetail: ["financas/contapagar", "ConsultarContaPagar"],
  receivableDetail: ["financas/contareceber", "ConsultarContaReceber"],
} as const;
const DRE_RESPONSE_MAX_BYTES = 16 * 1024 * 1024;
const dreTooLarge = () =>
  new AuthError(
    "O relatório Omie excedeu o limite desta consulta. Selecione um período menor.",
    413
  );
async function readOmieJson(response: Response, kind: keyof typeof methods): Promise<unknown> {
  const tooLarge = () =>
    kind === "dre"
      ? dreTooLarge()
      : new AuthError("A resposta Omie excedeu o limite seguro desta consulta.", 413);
  if (Number(response.headers.get("content-length") || 0) > DRE_RESPONSE_MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!response.body) throw unavailable();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > DRE_RESPONSE_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    reader.releaseLock();
  }
}
async function call(
  credentials: Credentials,
  kind: keyof typeof methods,
  param: Record<string, unknown>,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  const [path, method] = methods[kind];
  try {
    const response = await fetch(`https://app.omie.com.br/api/v1/${path}/`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([
        AbortSignal.timeout(kind === "dre" ? 45000 : kind === "parties" ? 8000 : 20000),
        ...(signal ? [signal] : []),
      ]),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        call: method,
        app_key: credentials.appKey,
        app_secret: credentials.appSecret,
        param: [param],
      }),
    });
    let data: unknown;
    try {
      data = await readOmieJson(response, kind);
    } catch (error) {
      // An HTML 429/503 must retain the HTTP cause instead of becoming a JSON/key error.
      if (!response.ok) throw omieResponseError(response.status);
      throw error;
    }
    if (!response.ok) throw omieResponseError(response.status, data);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw unavailable();
    const record = data as Record<string, unknown>;
    if (record.faultstring || record.faultcode) throw omieResponseError(response.status, record);
    return record;
  } catch (error) {
    throw omieTransportError(error);
  }
}

// Official contract: https://app.omie.com.br/api/v1/financas/dre/
// No title pagination or payment dates are substituted for the DRE endpoint.
const dreText = z.string().max(1000).default("");
const dreRecordSchema = z.object({
  dreTipo: dreText,
  dreGrupo: dreText,
  dreConta: dreText,
  categoria: dreText,
  dataMovimento: z.string().max(10),
  valor: z.number().finite(),
  cnpj_cpf: z.string().max(30).default(""),
  nomeClienteFornecedor: dreText,
  cidade: z.string().max(100).default(""),
  estado: z.string().max(2).default(""),
  tagFuncionario: z.string().max(30).default(""),
  // ListarDRE is scoped to the application credentials. Its actual rows do not
  // include cnpjEmpresa; the company's identity was verified by ListarEmpresas
  // when these credentials were saved. Validate the field if a provider adds it.
  cnpjEmpresa: z.string().max(30).optional(),
});
const invalidDre = () =>
  new AuthError(
    "A resposta da DRE não pôde ser validada para a empresa e o período consultados. Confira o relatório no Omie ou consulte um período menor.",
    503
  );
const normalizedFlag = (value: string) =>
  value
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
function redactPersonalText(value: string, personName = ""): string {
  let text = value.replace(
    /(?<!\d)\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}(?!\d)/g,
    "[identificação pessoal omitida]"
  );
  if (personName.trim().length >= 2) {
    const escaped = personName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(escaped, "giu"), "[pessoa omitida]");
  }
  return text.trim();
}

export async function listOmieDre(user: AuthContext, input: unknown): Promise<OmieDreReport> {
  requireFinancialAccess(user);
  const parsed = OmieDreQuerySchema.safeParse(input);
  if (!parsed.success)
    throw badRequest("Informe um período válido de até 12 meses e a base de datas.");
  const credentials = await read();
  if (!credentials)
    throw new AuthError("Conecte o aplicativo NEXTCON antes de consultar a DRE.", 409);
  const companyCnpj = credentials.cnpj.replace(/\D/g, "");
  if (companyCnpj.length !== 14) throw invalidDre();
  const query = parsed.data;
  const allRows: z.infer<typeof dreRecordSchema>[] = [];
  const deadline = AbortSignal.timeout(240000);
  let totalBytes = 0;
  // Sequential, disjoint periods respect the provider limit. Never return partial finances.
  for (const period of splitOmieDreQuery(query)) {
    await requireCurrentFinancialAccess(user);
    if (deadline.aborted) throw omieTransportError(deadline.reason);
    const params = {
      dPeriodoInicial: toOmieDate(period.start),
      dPeriodoFinal: toOmieDate(period.end),
      cTipoData: period.dateBasis === "emission" ? "1" : "2",
    };
    const data = await call(credentials, "dre", params, deadline);
    for (const key of ["dPeriodoInicial", "dPeriodoFinal", "cTipoData"] as const) {
      if (data[key] !== undefined && data[key] !== params[key]) throw invalidDre();
    }
    const result = z.array(dreRecordSchema).max(50000).safeParse(data.listaDRE);
    if (!result.success) throw invalidDre();
    totalBytes += Buffer.byteLength(JSON.stringify(result.data), "utf8");
    if (allRows.length + result.data.length > 50000 || totalBytes > DRE_RESPONSE_MAX_BYTES)
      throw dreTooLarge();
    for (const row of result.data) {
      const rowDate = fromOmieDate(row.dataMovimento);
      if (
        !rowDate ||
        rowDate < period.start ||
        rowDate > period.end ||
        (row.cnpjEmpresa !== undefined && row.cnpjEmpresa.replace(/\D/g, "") !== companyCnpj)
      )
        throw invalidDre();
    }
    allRows.push(...result.data);
  }
  // Sorting makes import identity independent of Omie's row order. Equal rows remain separate:
  // a duplicate-looking row may be a legitimate allocation or another transaction.
  const canonical = allRows.map((row) => JSON.stringify(row)).sort();
  // A credential rotation also rotates pseudonyms. Give that context its own revision
  // so an unchanged raw report never collides with differently pseudonymized cards.
  const identityContext = createHmac("sha256", credentials.appSecret)
    .update("nai-financial-pseudonyms:v1")
    .digest("hex");
  const sourceSha256 = createHash("sha256")
    .update(JSON.stringify({ companyCnpj, query, identityContext, rows: canonical }))
    .digest("hex");
  const rows: OmieDreRow[] = canonical.map((value, index) => {
    const row = JSON.parse(value) as z.infer<typeof dreRecordSchema>;
    const date = fromOmieDate(row.dataMovimento);
    let amountCents: number;
    try {
      amountCents = omieUnitsToCents(omieAmountUnits(row.valor));
    } catch {
      throw invalidDre();
    }
    if (
      !date ||
      date < query.start ||
      date > query.end ||
      (row.cnpjEmpresa !== undefined && row.cnpjEmpresa.replace(/\D/g, "") !== companyCnpj)
    )
      throw invalidDre();
    const document = row.cnpj_cpf.replace(/\D/g, "");
    const person =
      document.length === 11 ||
      /^(s|sim|true|1|funcionario)$/.test(normalizedFlag(row.tagFuncionario));
    const cnpj = !person && document.length === 14 ? document : null;
    const name = row.nomeClienteFornecedor.trim();
    const clean = (value: string) => redactPersonalText(value, person ? name : "");
    const identity = cnpj || (person ? document || name : name.toLocaleUpperCase("pt-BR"));
    const partyId = createHmac("sha256", credentials.appSecret)
      .update(`${companyCnpj}:party:${identity || "unknown"}`)
      .digest("hex");
    return {
      id: createHash("sha256").update(`${sourceSha256}:${index}`).digest("hex"),
      date,
      type: clean(row.dreTipo) || "Tipo não informado",
      group: clean(row.dreGrupo) || "Grupo não informado",
      account: clean(row.dreConta) || "Conta não informada",
      category: clean(row.categoria) || "Categoria não informada",
      amountCents,
      amountDecimal: String(row.valor),
      partyId,
      partyName: person
        ? `Pessoa física ${partyId.slice(0, 8)}`
        : clean(name) || "Fornecedor não informado",
      partyCnpj: cnpj,
      identityStatus: person ? "person_hidden" : cnpj ? "cnpj" : name ? "name_only" : "unknown",
      city: clean(row.cidade),
      state: row.estado.toUpperCase(),
    };
  });
  let summary: OmieDreReport["summary"];
  try {
    summary = summarizeOmieDre(rows, query);
  } catch {
    throw invalidDre();
  }
  const warnings = [
    "Valores com até quatro casas decimais do Omie são preservados no cálculo e no CSV. Totais são arredondados para centavos após a soma; a soma visual de valores já arredondados pode diferir por centavos.",
    "O relatório inclui as categorias vinculadas a contas DRE no Omie. Confira categorias sem vínculo e ajustes por competência antes de considerar o período fechado.",
    "A cidade é a do cadastro do fornecedor no Omie. Confirme a unidade executante na NF e no atendimento antes de concluir o custo dos exames por cidade.",
    "Os rankings usam a classificação financeira explícita e custos com saldo negativo, compensando valores positivos da mesma classificação. Confira sinais e estornos; quantidade de lançamentos não é quantidade de exames.",
  ];
  if (!rows.length)
    warnings.unshift(
      "O Omie retornou a lista DRE vazia neste período. Isso não comprova ausência de operações ou um resultado zero da empresa."
    );
  if (summary.positiveExpenseEntries)
    warnings.push(
      `${summary.positiveExpenseEntries} valores positivos em contas de despesa exigem conferência da convenção de sinais e dos estornos.`
    );
  if (summary.unclassifiedExpenseEntries)
    warnings.push(
      `${summary.unclassifiedExpenseEntries} lançamentos de despesa não foram atribuídos a engenharia ou exames por falta de classificação ou identidade suficiente.`
    );
  const report = {
    schemaVersion: 1 as const,
    query,
    company: credentials.company,
    cnpj: credentials.cnpj,
    queriedAt: new Date().toISOString(),
    sourceSha256,
    rows,
    summary,
    warnings,
  };
  const actions = FinancialActionImportSchema.safeParse(suggestOmieDreActions(report));
  if (!actions.success) throw invalidDre();
  await requireCurrentFinancialAccess(user);
  return { ...report, suggestedActions: actions.data };
}
async function read(): Promise<Saved | null> {
  try {
    const [bytes] = await file().download();
    return JSON.parse(bytes.toString()) as Saved;
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && Number(e.code) === 404) return null;
    throw e;
  }
}
function publicStatus(saved: Saved | null): OmieConnection {
  return saved
    ? { connected: true, company: saved.company, cnpj: saved.cnpj, verifiedAt: saved.verifiedAt }
    : { connected: false };
}
export async function omieStatus(user: AuthContext) {
  requireFinancialAccess(user);
  return publicStatus(await read());
}
export async function connectOmie(user: AuthContext, input: unknown) {
  requireFinancialAccess(user);
  const parsed = OmieCredentialsSchema.safeParse(input);
  if (!parsed.success)
    throw badRequest("Preencha App Key e App Secret válidos do aplicativo NEXTCON.");
  const data = await call(parsed.data, "company", { pagina: 1, registros_por_pagina: 50 });
  const companySchema = z.object({
    razao_social: z.string(),
    nome_fantasia: z.string().optional(),
    cnpj: z.string(),
  });
  const companies = z.array(companySchema).safeParse(data.empresas_cadastro);
  if (
    !companies.success ||
    companies.data.length !== 1 ||
    !/nextcon/i.test(`${companies.data[0].razao_social} ${companies.data[0].nome_fantasia || ""}`)
  )
    throw badRequest(
      "A chave não identificou uma única empresa NEXTCON. Confira o aplicativo selecionado no Omie."
    );
  const company = companies.data[0];
  const saved: Saved = {
    ...parsed.data,
    company: company.razao_social,
    cnpj: company.cnpj,
    verifiedAt: new Date().toISOString(),
    connectedBy: user.uid,
  };
  await file().save(JSON.stringify(saved), {
    resumable: false,
    contentType: "application/json",
    metadata: { cacheControl: "private, no-store" },
  });
  return publicStatus(saved);
}
export async function disconnectOmie(user: AuthContext) {
  requireFinancialAccess(user);
  await file().delete({ ignoreNotFound: true });
  return { connected: false };
}
// Resolve only this page's distinct counterparties in one read-only request.
// Official contract: https://app.omie.com.br/api/v1/geral/clientes/
async function partyNames(
  credentials: Credentials,
  codes: number[],
  strict = false
): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  const unique = [...new Set(codes)].filter((code) => Number.isSafeInteger(code) && code > 0);
  if (!unique.length) return names;
  try {
    const data = await call(credentials, "parties", {
      pagina: 1,
      registros_por_pagina: 50,
      apenas_importado_api: "N",
      clientesPorCodigo: unique.map((codigo_cliente_omie) => ({ codigo_cliente_omie })),
    });
    const result = z
      .array(
        z.object({
          codigo_cliente: z.number().int().positive(),
          razao_social: z.string().max(1000).optional(),
          nome_fantasia: z.string().max(1000).optional(),
        })
      )
      .max(50)
      .safeParse(data.clientes_cadastro_resumido);
    if (!result.success) {
      if (strict) throw unavailable();
      return names;
    }
    const requested = new Set(unique);
    for (const row of result.data) {
      const name = row.razao_social?.trim() || row.nome_fantasia?.trim();
      if (requested.has(row.codigo_cliente) && name) names.set(row.codigo_cliente, name);
    }
    if (strict && unique.some((code) => !names.has(code))) throw unavailable();
  } catch (error) {
    if (strict) throw error;
    // A missing name must not hide an otherwise valid financial title.
    // The UI explicitly identifies unresolved names; provider errors stay private.
  }
  return names;
}

export async function listOmie(user: AuthContext, input: unknown): Promise<OmiePage> {
  requireFinancialAccess(user);
  const parsed = OmieQuerySchema.safeParse(input);
  if (!parsed.success) throw badRequest("Consulta Omie inválida.");
  const credentials = await read();
  if (!credentials)
    throw new AuthError("Conecte o aplicativo NEXTCON antes de consultar o financeiro.", 409);
  const { kind, page, status } = parsed.data;
  const data = await call(credentials, kind, {
    pagina: page,
    registros_por_pagina: 50,
    apenas_importado_api: "N",
    ordenar_por: "CODIGO",
    ordem_descrescente: "S",
    ...(status !== "ALL" ? { filtrar_por_status: status } : {}),
  });
  const item = z.object({
    codigo_lancamento_omie: z.number().int().safe().positive(),
    numero_documento: z.string().max(1000).optional(),
    // Zero is not resolved as a real party ID; the provider does not document a positive minimum.
    codigo_cliente_fornecedor: z.number().int().safe().nonnegative().optional(),
    data_vencimento: z.string().refine((value) => fromOmieDate(value) !== null),
    valor_documento: z.number().finite(),
    status_titulo: z.string().max(1000).optional(),
    codigo_categoria: z.string().max(1000).optional(),
  });
  const result = z
    .object({
      pagina: z.number().int().safe().positive(),
      total_de_paginas: z.number().int().safe().nonnegative(),
      total_de_registros: z.number().int().safe().nonnegative(),
    })
    .safeParse(data);
  const records = z
    .array(item)
    .max(50)
    .safeParse(data[kind === "payable" ? "conta_pagar_cadastro" : "conta_receber_cadastro"]);
  if (!result.success || !records.success) throw unavailable();
  const metadata = result.data;
  if (
    metadata.pagina !== page ||
    metadata.total_de_registros < records.data.length ||
    (metadata.total_de_registros === 0
      ? page !== 1 || records.data.length !== 0 || metadata.total_de_paginas > 1
      : metadata.total_de_paginas < page || records.data.length === 0) ||
    new Set(records.data.map((record) => record.codigo_lancamento_omie)).size !==
      records.data.length
  )
    throw unavailable();
  const names = await partyNames(
    credentials,
    records.data.flatMap((r) =>
      r.codigo_cliente_fornecedor === undefined ? [] : [r.codigo_cliente_fornecedor]
    )
  );
  return {
    page: result.data.pagina,
    pages: result.data.total_de_paginas,
    total: result.data.total_de_registros,
    queriedAt: new Date().toISOString(),
    rows: records.data.map((r) => ({
      id: String(r.codigo_lancamento_omie),
      document: r.numero_documento || "—",
      partyCode: String(r.codigo_cliente_fornecedor ?? "—"),
      partyName: names.get(r.codigo_cliente_fornecedor ?? 0) ?? null,
      dueDate: r.data_vencimento,
      amount: r.valor_documento,
      status: r.status_titulo || "Não informado",
      category: r.codigo_categoria || "—",
    })),
  };
}

/** Read-only validation against the connected application before linking a native title. */
export async function verifyOmieTitleReference(
  user: AuthContext,
  title: { kind: "payable" | "receivable"; amountCents: number; dueDate: string; party: string },
  reference: string
) {
  requireFinancialAccess(user);
  if (!/^[1-9]\d{0,14}$/.test(reference) || !Number.isSafeInteger(Number(reference)))
    throw badRequest("Informe o código numérico do título no Omie.");
  const credentials = await read();
  if (!credentials) throw new AuthError("Conecte o Omie antes de vincular um título.", 409);
  const raw = await call(
    credentials,
    title.kind === "payable" ? "payableDetail" : "receivableDetail",
    { codigo_lancamento_omie: Number(reference) }
  );
  const result = z
    .object({
      codigo_lancamento_omie: z.number().int(),
      valor_documento: z.number().finite(),
      data_vencimento: z.string(),
      codigo_cliente_fornecedor: z.number().int().positive(),
      status_titulo: z.string().optional(),
    })
    .safeParse(raw);
  if (!result.success) throw unavailable();
  const r = result.data;
  if (
    r.codigo_lancamento_omie !== Number(reference) ||
    omieUnitsToCents(omieAmountUnits(r.valor_documento)) !== title.amountCents ||
    fromOmieDate(r.data_vencimento) !== title.dueDate ||
    isCancelledOmieTitle(r.status_titulo)
  )
    throw new AuthError(
      "Título Omie divergente: confira identificador, valor original, vencimento e situação.",
      409
    );
  const names = await partyNames(credentials, [r.codigo_cliente_fornecedor], true);
  const normalize = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]/g, "")
      .toUpperCase();
  const party = names.get(r.codigo_cliente_fornecedor);
  if (!party || normalize(party) !== normalize(title.party))
    throw new AuthError(
      "Nome do cliente/fornecedor não confere com o cadastro Omie. Revise o título antes de vincular.",
      409
    );
  return { reference, verifiedAt: new Date().toISOString() };
}

/** Server-only, fixed method allowlist; credentials never leave this closure. */
export async function omieConnectorSession(user: AuthContext) {
  requireFinancialAccess(user);
  const saved = await read();
  if (!saved) throw new AuthError("Conecte o aplicativo NEXTCON do Omie primeiro.", 409);
  const scope = createHash("sha256")
    .update(saved.appKey + ":" + saved.cnpj)
    .digest("hex");
  return {
    scope,
    company: saved.company,
    cnpj: saved.cnpj,
    call: (kind: keyof typeof methods, param: Record<string, unknown>) => call(saved, kind, param),
  };
}
