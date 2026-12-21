import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVP_SOURCE, AVP_SOURCE_HEADERS } from "@/lib/avp-source-config";
import { parseAvpSourceValues } from "@/lib/avp-source-parser";

type TestSnapshot = {
  id: string | undefined;
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
};
type TestRef = {
  path: string;
  collection: (name: string) => TestRef;
  doc: (name: string) => TestRef;
  get: () => Promise<TestSnapshot | { docs: TestSnapshot[] }>;
  count: () => { get: () => Promise<{ data: () => { count: number } }> };
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
};
type TestTransaction = {
  get: (item: TestRef) => Promise<TestSnapshot>;
  getAll: (...items: TestRef[]) => Promise<TestSnapshot[]>;
  set: (item: TestRef, data: Record<string, unknown>, options?: { merge?: boolean }) => unknown;
};

const mock = vi.hoisted(() => {
  const docs = new Map<string, Record<string, unknown>>();
  const snapshot = (path: string) => ({
    id: path.split("/").at(-1),
    exists: docs.has(path),
    data: () => docs.get(path),
  });
  const save = (path: string, data: Record<string, unknown>, options?: { merge?: boolean }) =>
    docs.set(path, options?.merge ? { ...docs.get(path), ...data } : { ...data });
  const ref = (path: string): TestRef => ({
    path,
    collection: (name: string) => ref(`${path}/${name}`),
    doc: (name: string) => ref(`${path}/${name}`),
    get: async () =>
      path.split("/").length % 2 === 0
        ? snapshot(path)
        : {
            docs: [...docs.keys()]
              .filter(
                (key) =>
                  key.startsWith(path + "/") && key.split("/").length === path.split("/").length + 1
              )
              .map(snapshot),
          },
    count: () => ({
      get: async () => ({
        data: () => ({
          count: [...docs.keys()].filter(
            (key) =>
              key.startsWith(path + "/") && key.split("/").length === path.split("/").length + 1
          ).length,
        }),
      }),
    }),
    set: async (data: Record<string, unknown>, options?: { merge?: boolean }) =>
      save(path, data, options),
  });
  const transaction = vi.fn(async (action: (tx: TestTransaction) => Promise<unknown>) => {
    const pending: Array<() => void> = [];
    const result = await action({
      get: async (item: TestRef) => (await item.get()) as TestSnapshot,
      getAll: async (...items: TestRef[]) => items.map((item) => snapshot(item.path)),
      set: (item: TestRef, data: Record<string, unknown>, options?: { merge?: boolean }) =>
        pending.push(() => save(item.path, data, options)),
    });
    pending.forEach((write) => write());
    return result;
  });
  const commit = vi.fn();
  const batch = vi.fn(() => {
    const pending: Array<() => void> = [];
    return {
      set: (item: TestRef, data: Record<string, unknown>) =>
        pending.push(() => save(item.path, data)),
      commit: async () => {
        await commit();
        pending.forEach((write) => write());
      },
    };
  });
  return {
    docs,
    ref,
    transaction,
    batch,
    commit,
    metadata: vi.fn(),
    values: vi.fn(),
    googleAuth: vi.fn(),
  };
});
vi.mock("@/lib/firebase-admin", () => ({
  adminDb: { collection: mock.ref, runTransaction: mock.transaction, batch: mock.batch },
}));
vi.mock("googleapis/build/src/apis/sheets", () => ({
  auth: {
    GoogleAuth: class {
      constructor(options: unknown) {
        mock.googleAuth(options);
      }
    },
  },
  sheets: () => ({ spreadsheets: { get: mock.metadata, values: { get: mock.values } } }),
}));

import {
  applyAvpOverrides,
  getAvpSnapshot,
  patchAvpQueue,
  resolveAvpConflict,
  readPrivateAvpSheet,
  syncAvpSource,
} from "./avp-sheet-sync";

const meta = "integrations/grupo-avp";
const values = (count = 1) => [
  [...AVP_SOURCE_HEADERS],
  ...Array.from({ length: count }, (_, index) =>
    AVP_SOURCE_HEADERS.map(
      (field) =>
        (
          ({
            Nº: String(index + 1),
            COLABORADOR: `Pessoa sintética ${index + 1}`,
            CIDADE: "Curitiba / PR",
            STATUS: "NÃO INICIADO",
            URGÊNCIA: "NORMAL",
          }) as Record<string, string>
        )[field] ?? ""
    )
  ),
];
const row = () => parseAvpSourceValues(values()).rows[0];
const seed = () => {
  const item = row();
  mock.docs.set(meta, {
    sourceVersion: "version-one",
    manualRevision: "0",
    status: "CONNECTED",
    checkedAt: "2026-10-18T00:00:00.000Z",
  });
  mock.docs.set(
    `${meta}/versions/version-one/rows/${item.id}`,
    item as unknown as Record<string, unknown>
  );
  return item;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-18T12:00:00Z"));
  mock.docs.clear();
  mock.commit.mockReset().mockResolvedValue(undefined);
  mock.metadata.mockReset().mockResolvedValue({
    data: {
      sheets: [
        {
          properties: {
            sheetId: AVP_SOURCE.sheetId,
            title: AVP_SOURCE.sheetTitle,
            gridProperties: { rowCount: 1000, columnCount: 22 },
          },
        },
      ],
    },
  });
  mock.values.mockReset().mockResolvedValue({ data: { values: values() } });
});
afterEach(() => vi.useRealTimers());

describe("leitura privada e publicação da fila AVP", () => {
  it("usa somente permissão de leitura e a aba configurada", async () => {
    const result = await readPrivateAvpSheet();
    expect(result.rows).toHaveLength(1);
    expect(mock.googleAuth).toHaveBeenCalledWith({
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    });
    expect(mock.values).toHaveBeenCalledWith(
      expect.objectContaining({
        spreadsheetId: AVP_SOURCE.spreadsheetId,
        range: "'Fila de Agendamentos'!A1:V1000",
        valueRenderOption: "FORMATTED_VALUE",
      }),
      { timeout: 20000 }
    );
  });

  it.each([
    { sheetId: 0, title: AVP_SOURCE.sheetTitle },
    { sheetId: AVP_SOURCE.sheetId, title: "Outra aba" },
    {
      sheetId: AVP_SOURCE.sheetId,
      title: AVP_SOURCE.sheetTitle,
      gridProperties: { rowCount: 10002, columnCount: 22 },
    },
    {
      sheetId: AVP_SOURCE.sheetId,
      title: AVP_SOURCE.sheetTitle,
      gridProperties: { rowCount: 100, columnCount: 21 },
    },
  ])("rejeita fonte divergente sem consultar seus valores", async (properties) => {
    mock.metadata.mockResolvedValue({ data: { sheets: [{ properties }] } });
    await expect(readPrivateAvpSheet()).rejects.toThrow();
    expect(mock.values).not.toHaveBeenCalled();
  });

  it("não inicia enquanto houver lease ou intervalo mínimo vigente", async () => {
    mock.docs.set(meta, { leaseUntil: Date.now() + 1000 });
    expect(await syncAvpSource(true)).toEqual({ started: false });
    mock.docs.set(meta, { lastAttemptMs: Date.now() - 29000 });
    expect(await syncAvpSource(true)).toEqual({ started: false });
    mock.docs.set(meta, { lastAttemptMs: Date.now() - 60000 });
    expect(await syncAvpSource()).toEqual({ started: false });
    expect(mock.values).not.toHaveBeenCalled();
  });

  it("a conferência financeira relê a planilha dentro dos 30 segundos e respeita a sincronização em andamento", async () => {
    mock.docs.set(meta, { leaseUntil: Date.now() + 1000, lastAttemptMs: Date.now() });
    expect(await syncAvpSource("financial-review", "revisor")).toEqual({ started: false });
    expect(mock.values).not.toHaveBeenCalled();
    mock.docs.set(meta, { lastAttemptMs: Date.now() });
    expect(await syncAvpSource("financial-review", "revisor")).toEqual({
      started: true,
      rowCount: 1,
    });
    expect(mock.values).toHaveBeenCalledOnce();
  });

  it("publica todos os lotes antes de ativar a versão e registra a autoria", async () => {
    mock.values.mockResolvedValue({ data: { values: values(401) } });
    mock.commit.mockImplementation(async () => {
      expect(mock.docs.get(meta)?.sourceVersion).toBeUndefined();
    });
    expect(await syncAvpSource(false, "operator-1")).toEqual({ started: true, rowCount: 401 });
    expect(mock.batch).toHaveBeenCalledTimes(2);
    expect(mock.docs.get(meta)).toMatchObject({
      rowCount: 401,
      status: "CONNECTED",
      lease: null,
      leaseUntil: 0,
    });
    expect([...mock.docs.entries()].filter(([key]) => key.includes("/audit/"))[0][1]).toMatchObject(
      { actor: "operator-1", action: "SOURCE_SYNC", rowCount: 401 }
    );
    const current = await getAvpSnapshot();
    expect(current.items).toHaveLength(401);
    expect(current.items[0].sourceRow).toBe(2);
    expect(current.items.at(-1)?.sourceRow).toBe(402);
  });

  it("não regrava conteúdo idêntico, mas mantém eventos de consulta", async () => {
    await syncAvpSource();
    const firstVersion = mock.docs.get(meta)?.sourceVersion;
    mock.batch.mockClear();
    vi.advanceTimersByTime(601000);
    expect(await syncAvpSource()).toEqual({ started: true, rowCount: 1 });
    expect(mock.batch).not.toHaveBeenCalled();
    expect(mock.docs.get(meta)?.sourceVersion).toBe(firstVersion);
    expect([...mock.docs.keys()].filter((key) => key.includes("/audit/"))).toHaveLength(2);
  });
  it("preserva a edição e o ID após mudança apenas de formato da data na planilha", async () => {
    const source = values();
    const dateColumn = AVP_SOURCE_HEADERS.indexOf("DATA DO PEDIDO");
    source[1][dateColumn] = "20/11/2026";
    mock.values.mockResolvedValue({ data: { values: source } });
    await syncAvpSource(true);
    const first = await getAvpSnapshot(),
      id = first.items[0].id;
    await patchAvpQueue(first.revision, [{ id, fields: { status: "AGENDADO" } }], "operador");
    source[1][dateColumn] = "2026-11-20";
    vi.advanceTimersByTime(31000);
    await syncAvpSource(true);
    const current = await getAvpSnapshot();
    expect(current.items[0]).toMatchObject({ id, status: "AGENDADO", dataPedido: "2026-11-20" });
    expect(current.conflicts).toEqual([]);
    expect(current.orphanedOverrides).toBe(0);
  });
  it("reports old manual edits with no current source match without reassigning them", async () => {
    const item = seed();
    mock.docs.set(`${meta}/overrides/missing-id`, {
      fields: { status: "AGENDADO" },
      baseFields: { status: "NÃO INICIADO" },
    });
    const snapshot = await getAvpSnapshot();
    expect(snapshot.orphanedOverrides).toBe(1);
    expect(snapshot.items[0]).toMatchObject({ id: item.id, status: "NÃO INICIADO" });
  });
  it("does not fail the queue because an old, unmatched edit document is empty", async () => {
    const item = seed();
    mock.docs.set(`${meta}/overrides/empty-legacy-document`, {});
    mock.docs.set(`${meta}/overrides/${item.id}`, {});
    const snapshot = await getAvpSnapshot();
    expect(snapshot.orphanedOverrides).toBe(0);
    expect(snapshot.items[0]).toMatchObject({ id: item.id, status: "NÃO INICIADO" });
  });

  it.each([403, 404, 500])("preserva a última fila na falha Google %i", async (code) => {
    seed();
    mock.values.mockRejectedValue({ code, message: "private-token-diagnostic" });
    const result = await syncAvpSource();
    expect(result).toMatchObject({ started: true, error: expect.any(String) });
    expect(JSON.stringify(result)).not.toContain("private-token-diagnostic");
    expect(mock.docs.get(meta)).toMatchObject({
      sourceVersion: "version-one",
      status: "ERROR",
      lease: null,
    });
    expect((await getAvpSnapshot()).items).toHaveLength(1);
  });

  it("mantém a última versão para consulta durante uma atualização concorrente", async () => {
    seed();
    mock.docs.set(meta, {
      ...mock.docs.get(meta),
      lease: "worker",
      leaseUntil: Date.now() + 30000,
    });
    expect(await getAvpSnapshot()).toMatchObject({
      refreshInProgress: true,
      items: [expect.anything()],
    });
  });
  it("recusa uma versão incompleta e restaura as linhas na próxima leitura da mesma planilha", async () => {
    await syncAvpSource(true);
    const first = await getAvpSnapshot();
    const version = mock.docs.get(meta)?.sourceVersion;
    mock.docs.delete(`${meta}/versions/${version}/rows/${first.items[0].id}`);
    await expect(getAvpSnapshot()).rejects.toThrow(/incompleta/i);
    vi.advanceTimersByTime(31000);
    await syncAvpSource(true);
    expect((await getAvpSnapshot()).items).toEqual(first.items);
  });
  it("preserva o ponteiro anterior se um lote falhar", async () => {
    seed();
    mock.commit.mockRejectedValue(new Error("write unavailable"));
    expect(await syncAvpSource()).toHaveProperty("error");
    expect(mock.docs.get(meta)?.sourceVersion).toBe("version-one");
  });

  it("uma execução que perdeu o lease não substitui nem desbloqueia a nova execução", async () => {
    seed();
    mock.values.mockImplementation(async () => {
      mock.docs.set(meta, {
        ...mock.docs.get(meta),
        lease: "new-owner",
        leaseUntil: Date.now() + 120000,
      });
      return { data: { values: values() } };
    });
    expect(await syncAvpSource()).toHaveProperty("error");
    expect(mock.docs.get(meta)).toMatchObject({
      sourceVersion: "version-one",
      lease: "new-owner",
      status: "CONNECTED",
    });
  });

  it("expõe ausência de configuração sem inventar registros", async () => {
    expect(await getAvpSnapshot()).toMatchObject({
      items: [],
      revision: "",
      status: "CONFIGURATION_REQUIRED",
      checkedAt: null,
    });
  });
});

describe("edição manual e conflitos com a planilha", () => {
  it("mantém as observações na origem correta após reordenação de solicitações duplicadas", async () => {
    const entries = values();
    const a = [...entries[1]],
      b = [...a];
    a[AVP_SOURCE_HEADERS.indexOf("NOME CLÍNICA")] = "Clínica A";
    b[AVP_SOURCE_HEADERS.indexOf("NOME CLÍNICA")] = "Clínica B";
    const [first] = parseAvpSourceValues([entries[0], a, b]).rows;
    const { rows } = parseAvpSourceValues([entries[0], b, a]);
    const override = {
      fields: { observacoes: "Destino A" },
      baseFields: { observacoes: "" },
      updatedBy: "op",
      updatedAt: "",
    };
    const view = applyAvpOverrides(rows, new Map([[first.id, override]]));
    expect(view.items[0].observacoes).toBe("");
    expect(view.conflicts).toContainEqual({ id: first.id, field: "observacoes" });
    seed();
    for (const row of rows)
      mock.docs.set(
        meta + "/versions/version-one/rows/" + row.id,
        row as unknown as Record<string, unknown>
      );
    await expect(
      patchAvpQueue("version-one:0", [{ id: first.id, fields: override.fields }], "op")
    ).rejects.toThrow("AMBIGUOUS_IDENTITY");
    expect(mock.docs.has(meta + "/overrides/" + first.id)).toBe(false);
  });
  it("aplica edição apenas quando a fonte base continua compatível", () => {
    const original = row();
    const changed = { ...original, status: "EXAME FEITO" as const };
    const override = {
      fields: { status: "AGENDADO", responsavel: "Operador", colaborador: "Não permitido" },
      baseFields: { status: original.status, responsavel: original.responsavel },
      updatedBy: "operator",
      updatedAt: "2026-10-18",
    };
    const result = applyAvpOverrides([changed], new Map([[original.id, override]]));
    expect(result.items[0]).toMatchObject({
      status: "EXAME FEITO",
      responsavel: "Operador",
      colaborador: original.colaborador,
    });
    expect(result.conflicts).toEqual([{ id: original.id, field: "status" }]);
    expect(
      applyAvpOverrides([{ ...original, status: "AGENDADO" }], new Map([[original.id, override]]))
        .conflicts
    ).toEqual([]);
    expect(original.responsavel).toBe("");
  });

  it("mantém datas legadas apenas em ISO até a remoção explícita do agendamento", async () => {
    const item = seed();
    const path = `${meta}/versions/version-one/rows/${item.id}`;
    mock.docs.set(path, {
      ...item,
      dataPedido: "",
      dataPedidoIso: "2026-10-31",
      dataAgendada: "",
      dataAgendadaIso: "2026-11-01",
    });
    const current = await getAvpSnapshot();
    expect(current.items[0]).toMatchObject({
      dataPedidoIso: "2026-10-31",
      dataAgendadaIso: "2026-11-01",
    });
    await patchAvpQueue(
      current.revision,
      [{ id: item.id, fields: { dataAgendada: "" } }],
      "operator"
    );
    expect((await getAvpSnapshot()).items[0].dataAgendadaIso).toBe("");
  });

  it("recalcula a competência a partir da data efetiva, inclusive em versões já salvas", async () => {
    const item = seed();
    const path = `${meta}/versions/version-one/rows/${item.id}`;
    mock.docs.set(path, { ...item, dataAgendada: "31/10/2026 08:30", dataAgendadaIso: "" });
    const initial = await getAvpSnapshot();
    expect(initial.items[0].dataAgendadaIso).toBe("2026-10-31");
    const update = (revision: string, dataAgendada: string) =>
      patchAvpQueue(revision, [{ id: item.id, fields: { dataAgendada } }], "operator");
    const changed = await update(initial.revision, "02/11/2026");
    expect((await getAvpSnapshot()).items[0].dataAgendadaIso).toBe("2026-11-02");
    await update(changed, "");
    expect((await getAvpSnapshot()).items[0].dataAgendadaIso).toBe("");
  });

  it("salva campos permitidos, atualiza a revisão e registra somente nomes de campos na auditoria", async () => {
    const item = seed();
    const revision = await patchAvpQueue(
      "version-one:0",
      [{ id: item.id, fields: { status: "AGENDADO", responsavel: "Operador sintético" } }],
      "operator-1"
    );
    expect(revision).not.toBe("version-one:0");
    const snapshot = await getAvpSnapshot();
    expect(snapshot.revision).toBe(revision);
    expect(snapshot.items[0]).toMatchObject({
      status: "AGENDADO",
      responsavel: "Operador sintético",
    });
    expect(snapshot.conflicts).toEqual([]);
    const audit = [...mock.docs.entries()].find(([key]) => key.includes("/audit/"))![1];
    expect(audit).toMatchObject({
      actor: "operator-1",
      changes: [{ id: item.id, fields: ["status", "responsavel"] }],
    });
    expect(JSON.stringify(audit)).not.toContain("Operador sintético");
  });

  it("rejeita revisão desatualizada sem escrever alterações", async () => {
    const item = seed();
    await expect(
      patchAvpQueue("old:0", [{ id: item.id, fields: { status: "AGENDADO" } }], "operator")
    ).rejects.toThrow("CONFLICT");
    expect([...mock.docs.keys()].some((path) => path.includes("/overrides/"))).toBe(false);
  });

  it("rejeita registro ausente e mantém toda a atualização atômica", async () => {
    const item = seed();
    await expect(
      patchAvpQueue(
        "version-one:0",
        [
          { id: item.id, fields: { status: "AGENDADO" } },
          { id: "avp_" + "f".repeat(32), fields: { status: "AGENDADO" } },
        ],
        "operator"
      )
    ).rejects.toThrow("Solicitação não encontrada");
    expect([...mock.docs.keys()].some((path) => path.includes("/overrides/"))).toBe(false);
    expect(mock.docs.get(meta)?.manualRevision).toBe("0");
  });

  it.each<Record<string, string>>([
    {},
    { colaborador: "Outra pessoa" },
    { status: "inventado" },
    { urgencia: "inventada" },
    { observacoes: "x".repeat(5001) },
  ])("rejeita campos vazios, proibidos ou inválidos", async (fields) => {
    const item = seed();
    await expect(
      patchAvpQueue("version-one:0", [{ id: item.id, fields }], "operator")
    ).rejects.toThrow();
    expect(mock.transaction).not.toHaveBeenCalled();
  });

  it("rejeita lote vazio, IDs duplicados e caminho inválido", async () => {
    const item = seed();
    await expect(patchAvpQueue("version-one:0", [], "operator")).rejects.toThrow();
    const change = { id: item.id, fields: { status: "AGENDADO" } };
    await expect(patchAvpQueue("version-one:0", [change, change], "operator")).rejects.toThrow(
      "única vez"
    );
    await expect(
      patchAvpQueue("version-one:0", [{ ...change, id: "../other" }], "operator")
    ).rejects.toThrow("inválida");
    expect(mock.transaction).not.toHaveBeenCalled();
  });
});

it("concilia situação, urgência e preços da mesma versão sem revelar campos privados", async () => {
  const original = seed();
  const path = `${meta}/versions/version-one/rows/${original.id}`;
  mock.docs.set(path, {
    ...original,
    status: "AGENDADO",
    urgencia: "URGENTE",
    valorAso: "",
    sourceRow: 75,
    chavePix: "privado",
    observacoes: "nota privada",
  });
  await patchAvpQueue(
    "version-one:0",
    [{ id: original.id, fields: { status: "EXAME FEITO", valorAso: "40,00" } }],
    "operator"
  );
  const { review } = await getAvpSnapshot(true);
  expect(review).toMatchObject({
    spreadsheet: {
      scheduled: 1,
      completed: 0,
      urgent: 1,
      quoted: 0,
      missing: 1,
      atLeast40: 0,
      cost: 0,
    },
    queue: {
      scheduled: 0,
      completed: 1,
      urgent: 0,
      quoted: 1,
      missing: 0,
      atLeast40: 1,
      cost: 4000,
    },
    lines: { price: [75], status: [75], conflicts: [] },
  });
  expect(JSON.stringify(review)).not.toMatch(/privad|Pessoa|colaborador/);
  expect((await getAvpSnapshot()).review).toBeUndefined();
  mock.docs.set(path, { ...mock.docs.get(path), valorAso: "35" });
  const changed = await getAvpSnapshot(true);
  expect(changed.review?.lines).toMatchObject({ conflicts: [75], price: [], status: [75] });
  expect(changed.items[0].valorAso).toBe("35");
  expect(changed.review?.queue.margin).toBe(500);
});

it("resolve apenas o campo escolhido, sem alterar a origem ou colocar valores na auditoria", async () => {
  const item = seed();
  const id = item.id;
  const path = `${meta}/versions/version-one/rows/${id}`;
  const revision = await patchAvpQueue(
    "version-one:0",
    [
      {
        id,
        fields: { status: "AGENDADO", valorAso: "77", observacoes: "anotação local sintética" },
      },
    ],
    "editor"
  );
  const changed = { ...item, status: "EXAME FEITO", valorAso: "66" };
  mock.docs.set(path, changed);
  const view = await getAvpSnapshot(true);
  expect(view.review?.revision).toBe(revision);
  expect(view.review?.disputes).toEqual([
    { id, field: "status", line: 2, reason: "value", source: "EXAME FEITO", local: "AGENDADO" },
    { id, field: "valorAso", line: 2, reason: "value", source: "66", local: "77" },
  ]);
  expect((await getAvpSnapshot()).review).toBeUndefined();
  await expect(
    patchAvpQueue(revision, [{ id, fields: { status: "AGENDADO" } }], "editor")
  ).rejects.toThrow("REVIEW_REQUIRED");
  await expect(
    resolveAvpConflict(revision, { id, field: "observacoes", choice: "source" }, "revisor")
  ).rejects.toThrow("CONFLICT");
  const next = await resolveAvpConflict(
    revision,
    { id, field: "status", choice: "local" },
    "revisor"
  );
  expect(next).not.toBe(revision);
  expect((await getAvpSnapshot()).items[0]).toMatchObject({ status: "AGENDADO", valorAso: "66" });
  expect((await getAvpSnapshot()).conflicts).toEqual([{ id, field: "valorAso" }]);
  const other = { id, field: "valorAso", choice: "source" as const };
  await expect(resolveAvpConflict(revision, other, "revisor")).rejects.toThrow("CONFLICT");
  await resolveAvpConflict(next, other, "revisor");
  expect((await getAvpSnapshot()).conflicts).toEqual([]);
  expect(mock.docs.get(path)).toEqual(changed);
  expect(mock.docs.get(`${meta}/overrides/${id}`)?.fields).toEqual({
    status: "AGENDADO",
    observacoes: "anotação local sintética",
  });
  const audit = [...mock.docs.values()].filter((doc) => doc.action === "QUEUE_CONFLICT_RESOLVED");
  expect(audit).toHaveLength(2);
  expect(audit[0]).toMatchObject({
    actor: "revisor",
    id,
    field: "status",
    choice: "local",
    revision,
  });
  expect(JSON.stringify(audit)).not.toMatch(/anotação|AGENDADO|EXAME FEITO|Pessoa/);
  mock.docs.set(path, { ...changed, status: "NÃO INICIADO" });
  expect((await getAvpSnapshot()).conflicts).toEqual([{ id, field: "status" }]);
});

it("protege a chave Pix, recusa clínica alterada, identidade ambígua e sincronização concorrente", async () => {
  const item = seed();
  const id = item.id;
  const path = `${meta}/versions/version-one/rows/${id}`;
  const revision = await patchAvpQueue(
    "version-one:0",
    [{ id, fields: { chavePix: "sintetica-1234" } }],
    "editor"
  );
  mock.docs.set(path, { ...item, nomeClinica: "Clínica sintética", chavePix: "sintetica-5678" });
  const resolution = { id, field: "chavePix", choice: "local" as const };
  expect((await getAvpSnapshot(true)).review?.disputes?.[0]).toMatchObject({
    source: "••••5678",
    local: "••••1234",
    reason: "clinic",
  });
  await expect(resolveAvpConflict(revision, resolution, "revisor")).rejects.toThrow(
    "CLINIC_CHANGED"
  );
  mock.docs.set(path, { ...item, sourceIdentityAmbiguous: true });
  expect((await getAvpSnapshot(true)).review?.disputes?.[0]).toMatchObject({
    local: "",
    reason: "identity",
  });
  await expect(
    resolveAvpConflict(revision, { ...resolution, choice: "source" }, "revisor")
  ).rejects.toThrow("AMBIGUOUS_IDENTITY");
  mock.docs.set(meta, { ...mock.docs.get(meta), leaseUntil: Date.now() + 10000 });
  await expect(resolveAvpConflict(revision, resolution, "revisor")).rejects.toThrow("CONFLICT");
  expect((await getAvpSnapshot()).revision).toBe(revision);
});

it("interrompe a sincronização quando há linhas estranhas à versão armazenada", async () => {
  await syncAvpSource(true);
  const sourceVersion = mock.docs.get(meta)?.sourceVersion;
  const extra = parseAvpSourceValues(values(2)).rows[1];
  mock.docs.set(`${meta}/versions/${sourceVersion}/rows/${extra.id}`, { ...extra });
  vi.advanceTimersByTime(31000);
  expect(await syncAvpSource(true)).toMatchObject({ started: true, error: expect.any(String) });
  expect(mock.docs.get(meta)).toMatchObject({
    sourceVersion,
    status: "ERROR",
    lease: null,
    rowCount: 1,
  });
  expect(mock.commit).toHaveBeenCalledTimes(1);
});

it("impede conciliação sem revisor, com versão incompleta ou proposta local inválida", async () => {
  const item = seed();
  const id = item.id;
  const resolution = { id, field: "status", choice: "local" as const };
  const revision = await patchAvpQueue(
    "version-one:0",
    [{ id, fields: { status: "AGENDADO" } }],
    "editor"
  );
  mock.docs.set(`${meta}/versions/version-one/rows/${id}`, { ...item, status: "EXAME FEITO" });
  await expect(resolveAvpConflict(revision, resolution, "")).rejects.toThrow("INVALID_RESOLUTION");
  mock.docs.get(meta)!.rowCount = 2;
  await expect(resolveAvpConflict(revision, resolution, "revisor")).rejects.toThrow("CONFLICT");
  mock.docs.get(meta)!.rowCount = 1;
  mock.docs.get(`${meta}/overrides/${id}`)!.fields = { status: "DESCONHECIDO" };
  await expect(resolveAvpConflict(revision, resolution, "revisor")).rejects.toThrow(
    "INVALID_RESOLUTION"
  );
  expect((await getAvpSnapshot()).revision).toBe(revision);
  expect([...mock.docs.values()].some((doc) => doc.action === "QUEUE_CONFLICT_RESOLVED")).toBe(
    false
  );
});
