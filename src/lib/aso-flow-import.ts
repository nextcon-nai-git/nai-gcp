import Papa from "papaparse";
import {
  ASO_FLOW_BATCH_SIZE,
  ASO_FLOW_REQUEST_BYTES,
  AsoFlowIdSchema,
  AsoFlowRowSchema,
  asoFlowText,
  type AsoFlowCard,
  type AsoFlowPreview,
  type AsoFlowPreviewRow,
  type AsoFlowRow,
} from "@/lib/aso-flow";
import { assertSafeAsoXlsx } from "@/lib/aso-flow-xlsx";

export const ASO_FLOW_IMPORT_LIMIT = 5000;
export { ASO_FLOW_BATCH_SIZE } from "@/lib/aso-flow";
export const ASO_FLOW_FILE_LIMIT = 10 * 1024 * 1024;

/** Budget UTF-8 JSON for both requests, including a quoted 64-character ID
 * and separators per row. Reserve 4 KiB for the escaped filename and company. */
export function* asoFlowBatches<T extends AsoFlowRow | AsoFlowPreviewRow>(rows: T[]) {
  const encoder = new TextEncoder();
  const budget = ASO_FLOW_REQUEST_BYTES - 4096;
  let batch: T[] = [];
  let bytes = 0;
  for (const item of rows) {
    const row = "row" in item ? item.row : item;
    const cost = encoder.encode(JSON.stringify(row)).length + 68;
    if (batch.length === ASO_FLOW_BATCH_SIZE || (batch.length && bytes + cost > budget)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(item);
    bytes += cost;
  }
  if (batch.length) yield batch;
}

/** Reconcile all server previews before any write. Never promote a blocked row. */
export function combineAsoFlowPreview(entries: AsoFlowPreviewRow[]): AsoFlowPreview {
  const locations = new Map<string, Set<string>>();
  const newIds = new Set<string>();
  const slots = entries.map(({ companyId, employeeId, row, id, state }) => {
    if (state === "ready" && id) newIds.add(id);
    if (!companyId || !employeeId) return;
    const slot = JSON.stringify([companyId, employeeId, row.examType, row.cycle]);
    const units = locations.get(slot) ?? new Set<string>();
    // The server removes the case ID when it detects a conflict within one batch.
    units.add(
      JSON.stringify([asoFlowText(row.unit), asoFlowText(row.city), row.state.toUpperCase()])
    );
    locations.set(slot, units);
    return slot;
  });
  const seen = new Map<string, number>();
  const rows = entries.map((entry, index): AsoFlowPreviewRow => {
    const slot = slots[index];
    if (entry.state === "blocked" || !entry.id) return entry;
    if (
      slot &&
      (locations.get(slot)?.size ?? 0) > 1 &&
      newIds.has(entry.id) &&
      !entry.row.distinctReason
    ) {
      return {
        ...entry,
        state: "blocked",
        errors: [
          ...entry.errors,
          "Locais diferentes para o mesmo vínculo, exame e competência. Confira a unidade, cidade e UF ou justifique o atendimento distinto.",
        ],
      };
    }
    const first = seen.get(entry.id);
    // The server may have marked this as a repeat of a row that was blocked
    // after comparing locations across batches. No saved card was confirmed.
    if (entry.duplicateOf !== undefined && first === undefined && newIds.has(entry.id))
      return {
        ...entry,
        duplicateOf: undefined,
        state: "blocked",
        errors: [
          ...entry.errors,
          `Confira a linha ${entry.duplicateOf} e mantenha uma única linha por atendimento.`,
        ],
      };
    if (first !== undefined)
      return {
        ...entry,
        state: "exists",
        duplicateOf: first,
        errors: [
          ...entry.errors,
          `Repetido neste arquivo. Confira a linha ${first}. Será mantido um único card.`,
        ],
      };
    seen.set(entry.id, entry.index);
    return entry;
  });
  return {
    rows,
    ready: rows.filter((entry) => entry.state === "ready").length,
    existing: rows.filter((entry) => entry.state === "exists").length,
    blocked: rows.filter((entry) => entry.state === "blocked").length,
  };
}

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const aliases: Record<keyof Omit<AsoFlowRow, "sourceRow">, string[]> = {
  companyCnpj: ["cnpjempregador", "cnpjcliente", "cnpjempresa", "cnpj"],
  employeeCpf: ["cpf", "cpfcolaborador", "cpffuncionario"],
  employeeName: ["colaborador", "nome", "nomecolaborador", "funcionario", "nomefuncionario"],
  city: ["cidade", "municipio", "cidadetrabalho", "municipiotrabalho"],
  state: ["uf", "estado", "uftrabalho"],
  distinctReason: ["justificativadeatendimentodistinto", "justificativa"],
  unit: ["unidade", "estabelecimento", "local", "localtrabalho", "unidadeempresa", "filial"],
  examType: ["tipo", "tipoexame", "tipodeexame", "tipoaso"],
  cycle: ["competencia", "ciclo", "mesreferencia", "referencia"],
  roleTitle: ["cargo", "funcao"],
  department: ["setor", "departamento"],
};
const requiredColumns = {
  companyCnpj: "CNPJ empregador",
  employeeCpf: "CPF",
  employeeName: "Colaborador",
  city: "Cidade",
  state: "UF",
  unit: "Unidade",
  examType: "Tipo de exame",
  cycle: "Competência",
};
const columnLabels: Record<keyof AsoFlowRow, string> = {
  ...requiredColumns,
  roleTitle: "Cargo",
  department: "Setor",
  distinctReason: "Justificativa de atendimento distinto",
  sourceRow: "Linha",
};

/** Isolate schema errors without relaxing the server's write contract. */
export async function previewAsoFlowBatch(
  rows: AsoFlowRow[],
  request: (valid: AsoFlowRow[]) => Promise<AsoFlowPreviewRow[]>
): Promise<AsoFlowPreviewRow[]> {
  const valid: AsoFlowRow[] = [];
  const pending = rows.map((row): AsoFlowPreviewRow | undefined => {
    if (!row.sourceRow) throw new Error("Linha de origem ausente na planilha.");
    const parsed = AsoFlowRowSchema.safeParse(row);
    if (parsed.success) {
      valid.push(parsed.data);
      return;
    }
    const errors = parsed.error.issues.map((issue) => {
      const column = columnLabels[issue.path[0] as keyof AsoFlowRow] || "Campo";
      if (issue.code === "too_big") return `${column} permite até ${issue.maximum} caracteres.`;
      if (issue.code === "too_small")
        return `${column} exige ao menos ${issue.minimum} caracteres.`;
      return `Confira o formato de ${column}.`;
    });
    return { row, index: row.sourceRow, state: "blocked", errors };
  });
  const preview = valid.length ? await request(valid) : [];
  if (
    !Array.isArray(preview) ||
    preview.length !== valid.length ||
    valid.some((row, index) => {
      const entry = preview[index];
      return (
        !entry ||
        entry.index !== row.sourceRow ||
        !entry.row ||
        Object.keys(AsoFlowRowSchema.shape).some(
          (key) => entry.row[key as keyof AsoFlowRow] !== row[key as keyof AsoFlowRow]
        ) ||
        !Array.isArray(entry.errors) ||
        !entry.errors.every((reason) => typeof reason === "string") ||
        (entry.state !== "blocked" &&
          (!["ready", "exists"].includes(entry.state) ||
            (entry.state === "ready" && entry.errors.length > 0) ||
            !AsoFlowIdSchema.safeParse(entry.id).success ||
            !entry.companyId ||
            !entry.employeeId))
      );
    })
  )
    throw new Error(
      "A prévia não corresponde às linhas enviadas. Confira a conexão e tente novamente."
    );
  let next = 0;
  return pending.map((blocked) => blocked ?? preview[next++]);
}

/** An HTTP success alone does not confirm that all reviewed cards were saved. */
export function assertAsoFlowReceipt(
  batch: AsoFlowPreviewRow[],
  result: { created: number; unchanged: number; cards: AsoFlowCard[] }
) {
  const expected = new Map(batch.map((entry) => [entry.id, entry]));
  if (
    !result ||
    !Number.isInteger(result.created) ||
    result.created < 0 ||
    !Number.isInteger(result.unchanged) ||
    result.unchanged < 0 ||
    result.created + result.unchanged !== batch.length ||
    !Array.isArray(result.cards) ||
    result.cards.length !== batch.length
  )
    throw new Error("O servidor não confirmou todos os cards da prévia.");
  for (const card of result.cards) {
    const entry = expected.get(card?.id);
    if (!entry || entry.companyId !== card.companyId || entry.employeeId !== card.employeeId)
      throw new Error("Os cards confirmados não correspondem à prévia.");
    expected.delete(card.id);
  }
}
const types: Record<string, string> = {
  admissional: "admissional",
  periodico: "periodico",
  periodicos: "periodico",
  demissional: "demissional",
  retornotrabalho: "retorno_trabalho",
  retornoaotrabalho: "retorno_trabalho",
  mudancafuncao: "mudanca_funcao",
  mudancadefuncao: "mudanca_funcao",
  mudancarisco: "mudanca_funcao",
  mudancaderisco: "mudanca_funcao",
};

function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 7);
  if (typeof value === "object") {
    if ("formula" in value || "sharedFormula" in value) {
      throw new Error(
        "Há célula com fórmula. Exporte uma cópia somente com valores para importar."
      );
    }
    if ("text" in value) return String(value.text ?? "").trim();
    if ("richText" in value && Array.isArray(value.richText))
      return value.richText
        .map((part) => String(part.text ?? ""))
        .join("")
        .trim();
    throw new Error("Há célula com formato não reconhecido. Confira a planilha.");
  }
  return String(value).trim();
}

/** A sheet supplies claims only. The server resolves identities and owns the final preview. */
export function parseAsoFlowTable(table: unknown[][]): AsoFlowRow[] {
  const headerIndex = table.findIndex((row) => row.some((value) => cellText(value) !== ""));
  if (headerIndex < 0) throw new Error("A planilha está vazia.");
  const headers = table[headerIndex].map((value) => normalize(cellText(value)));
  const indexes = {} as Record<keyof Omit<AsoFlowRow, "sourceRow">, number>;
  for (const [key, names] of Object.entries(aliases)) {
    const matches = headers.flatMap((header, index) => (names.includes(header) ? [index] : []));
    if (matches.length > 1)
      throw new Error(
        `Há mais de uma coluna para ${columnLabels[key as keyof AsoFlowRow] || key}. Mantenha uma coluna por informação.`
      );
    indexes[key as keyof typeof indexes] = matches[0] ?? -1;
  }
  const missing = Object.entries(requiredColumns)
    .filter(([key]) => indexes[key as keyof typeof indexes] === -1)
    .map(([, label]) => label);
  if (missing.length)
    throw new Error(`Faltam colunas: ${missing.join(", ")}. Use o modelo de importação.`);
  const rows: AsoFlowRow[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    const values = table[i].map(cellText);
    if (!values.some(Boolean)) continue;
    if (rows.length >= ASO_FLOW_IMPORT_LIMIT)
      throw new Error(
        `A planilha excede ${ASO_FLOW_IMPORT_LIMIT} linhas. Divida o arquivo em lotes menores.`
      );
    const get = (field: keyof typeof indexes) => values[indexes[field]] || "";
    const rawCycle = get("cycle");
    const cycle = /^(0[1-9]|1[0-2])\/\d{4}$/.test(rawCycle)
      ? `${rawCycle.slice(3)}-${rawCycle.slice(0, 2)}`
      : rawCycle;
    const exam = get("examType");
    rows.push({
      companyCnpj: get("companyCnpj"),
      employeeCpf: get("employeeCpf"),
      employeeName: get("employeeName"),
      city: get("city"),
      state: get("state").toUpperCase(),
      unit: get("unit"),
      ...(get("distinctReason") ? { distinctReason: get("distinctReason") } : {}),
      examType: Object.hasOwn(types, normalize(exam)) ? types[normalize(exam)] : exam,
      cycle,
      roleTitle: get("roleTitle"),
      department: get("department"),
      sourceRow: i + 1,
    });
  }
  if (!rows.length) throw new Error("A planilha tem cabeçalhos, mas nenhuma solicitação.");
  return rows;
}

export function parseAsoFlowCsv(text: string): AsoFlowRow[] {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    skipEmptyLines: false,
    dynamicTyping: false,
    preview: ASO_FLOW_IMPORT_LIMIT + 3,
  });
  if (parsed.errors.length || parsed.meta.truncated)
    throw new Error(
      parsed.meta.truncated
        ? `O CSV excede ${ASO_FLOW_IMPORT_LIMIT} linhas. Divida o arquivo.`
        : "CSV inválido. Confira separadores, aspas e número de colunas."
    );
  // Papa Parse does not check column counts when parsing an array of arrays.
  const header = parsed.data.find((row) => row.some((value) => value.trim()));
  if (header) {
    const overflow = parsed.data.findIndex((row) =>
      row.slice(header.length).some((value) => value.trim())
    );
    if (overflow >= 0)
      throw new Error(
        `Há dados além do cabeçalho na linha ${overflow + 1}. Confira os separadores e coloque entre aspas os campos que os contêm.`
      );
  }
  return parseAsoFlowTable(parsed.data);
}

export async function readAsoFlowFile(file: File): Promise<AsoFlowRow[]> {
  if (file.size > ASO_FLOW_FILE_LIMIT) throw new Error("O arquivo deve ter até 10 MB.");
  if (/\.csv$/i.test(file.name)) return parseAsoFlowCsv(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Selecione um arquivo CSV ou XLSX.");
  const bytes = await file.arrayBuffer();
  await assertSafeAsoXlsx(bytes);
  const { Workbook } = await import("exceljs");
  const workbook = new Workbook();
  await workbook.xlsx.load(bytes);
  const worksheets = workbook.worksheets.filter((sheet) => sheet.actualRowCount > 0);
  if (worksheets.length !== 1)
    throw new Error(
      "O XLSX deve conter uma única aba preenchida. Exporte a aba desejada para CSV ou outro XLSX."
    );
  const sheet = worksheets[0];
  if (sheet.rowCount > ASO_FLOW_IMPORT_LIMIT + 1 || sheet.columnCount > 100)
    throw new Error(`Use até ${ASO_FLOW_IMPORT_LIMIT} linhas e 100 colunas por arquivo.`);
  const table: unknown[][] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row: unknown[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) row.push(sheet.getCell(r, c).value);
    table.push(row);
  }
  return parseAsoFlowTable(table);
}

export const ASO_FLOW_TEMPLATE =
  "\uFEFFCNPJ empregador;CPF;Colaborador;Cidade;UF;Unidade;Tipo de exame;Competência;Cargo;Setor;Justificativa de atendimento distinto\r\n";
