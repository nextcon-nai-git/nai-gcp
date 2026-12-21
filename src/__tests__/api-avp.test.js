// @vitest-environment node
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { auth } = vi.hoisted(() => {
  const actor = { uid: "demo", role: "ADMIN" };
  return { auth: vi.fn(async () => actor) };
});
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: auth }));
const req = (query = "", init) => new NextRequest("https://nai.test/?" + query, init);
const post = (data) =>
  req("", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
const multipart = (fields) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return req("", { method: "POST", body: form });
};
const source = new File(["%PDF-1.4"], "demo.pdf", { type: "application/pdf" });

import { createHash } from "node:crypto";
import * as evidence from "../app/api/clients/grupo-avp/evidence/route";
import * as client from "../app/api/clients/[id]/documents/route";
import * as queue from "../app/api/clients/grupo-avp/queue/route";
import * as contract from "../app/api/clients/grupo-avp/clinic-contract/route";
import * as periodic from "../app/api/clients/grupo-avp/periodic-work/route";
import * as settings from "../app/api/clients/grupo-avp/periodic-settings/route";
import * as workflow from "../app/api/clients/grupo-avp/workflow/route";
import { POST as sync } from "../app/api/clients/grupo-avp/sync-sheets/route";
import { POST as scheduled } from "../app/api/internal/avp-sheet-sync/route";
import { emptyContractFields } from "../lib/clinic-contract";
const { db, file, matches, patch, monitor } = vi.hoisted(() => {
  const db = {
    create: vi.fn(),
    set: vi.fn(),
    update: vi.fn(),
    get: vi.fn(),
    getAll: vi.fn(),
    runTransaction: (fn) => fn(db),
  };
  for (const k of ["collection", "doc", "limit", "where", "orderBy"])
    db[k] = vi.fn().mockReturnThis();
  return {
    db,
    file: { save: vi.fn(), download: vi.fn(), exists: vi.fn().mockResolvedValue([true]) },
    matches: vi.fn(),
    patch: vi.fn(),
    monitor: vi.fn(),
  };
});
vi.mock("../lib/firebase-admin", () => ({ adminDb: db }));
vi.mock("../firebase/config", () => ({ firebaseConfig: { storageBucket: "demo" } }));
vi.mock("../lib/auth/avp-access", () => ({
  requireAvpAccess: vi.fn(),
  canAccessAvpEvidence: () => true,
}));
vi.mock("../lib/auth/require-pgr-access", () => ({
  requirePgrCompany: vi.fn(),
  isPgrGlobalAdmin: () => true,
}));
vi.mock("../services/client-source-pdf", () => ({ maxPdfBytes: 15000000 }));
vi.mock("firebase-admin/storage", () => ({
  getStorage: () => ({ bucket: () => ({ file: () => file }) }),
}));
vi.mock("../lib/clinic-contract-docx", () => ({
  templateMatches: matches,
  contractEmailDraft: () => "Rascunho",
  generateClinicContract: async () => ({ bytes: Buffer.from("Minuta") }),
}));
vi.mock("../services/avp-sheet-sync", () => ({
  patchAvpQueue: patch,
  getAvpSnapshot: async () => ({
    revision: "r1",
    items: [{ cidade: "Exemplo", uf: "PR", valorAso: "50,00" }],
  }),
  syncAvpSource: vi.fn().mockRejectedValue(new Error()),
}));
vi.mock("../services/avp-periodic-sync", () => ({
  getAvpPeriodicSettings: async () => ({ revision: "r1" }),
}));
vi.mock("../services/avp-periodic-workflow", () => ({ readPeriodicWork: vi.fn() }));
vi.mock("../services/operational-runs", () => ({ monitorOperation: monitor }));
vi.mock("googleapis/build/src/apis/oauth2", () => ({
  auth: {
    OAuth2: class {
      async verifyIdToken() {
        return { getPayload: () => ({ email: "demo@example.org", email_verified: true }) };
      }
    },
  },
}));
const id = "a".repeat(64);
const fileHash = createHash("sha256").update("%PDF-1.4").digest("hex");
const snap = (data) => ({ data: () => data, exists: !!data, id });
const aso = { kind: "aso", fileHash };
const link = { companyCnpj: "11222333000181", reference: "Original", id };
const index = {
  ...aso,
  id,
  sourceHash: id,
  fileName: "demo.pdf",
  employee: "Teste",
  company: "Demo",
  source: "Teste",
  notes: "",
  review: "Conferir vínculo",
  examDate: "",
  receivedDate: "",
  examType: "",
  city: "",
  uf: "",
};
const sheetUrl = "https://docs.google.com/spreadsheets/d/" + "a".repeat(44) + "/edit";
beforeEach(() => {
  vi.clearAllMocks();
  db.get.mockReset();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("exige identificação e valida os limites antes de guardar o PDF", async () => {
  const large = multipart({ file: source, id });
  large.headers.set("content-length", "16000001");
  for (const request of [
    large,
    multipart({}),
    multipart({ file: source, id, receipt: "{}" }),
    multipart({ file: source, id: "?" }),
    multipart({ file: source, id }),
  ]) {
    db.get.mockResolvedValue(snap(null));
    expect((await evidence.POST(request)).status).toBe(400);
  }
  expect(file.save).not.toHaveBeenCalled();
  db.get.mockResolvedValue(snap({ ...aso, uploaded: true, fileHash: "?" }));
  expect((await evidence.GET(req("document=" + id))).status).toBe(409);
});
it("impede vínculo divergente e anexo antes de importar o índice", async () => {
  db.get
    .mockResolvedValueOnce(snap({ ...aso, fileHash: "b".repeat(64) }))
    .mockResolvedValueOnce(snap(aso))
    .mockResolvedValueOnce(
      snap({ ...aso, uploaded: true, review: "Conferir vínculo", companyCnpj: "outro" })
    );
  expect((await evidence.POST(multipart({ file: source, id }))).status).toBe(400);
  expect((await evidence.PATCH(post(link))).status).toBe(400);
  expect((await evidence.PATCH(post(link))).status).toBe(409);
  expect(db.update).not.toHaveBeenCalled();
});
it("em reenvio confirma integridade e estado do índice antes de registrar", async () => {
  const attach = () => evidence.POST(multipart({ file: source, id }));
  db.get
    .mockResolvedValueOnce(snap(aso))
    .mockResolvedValueOnce(snap(aso))
    .mockResolvedValueOnce(snap({}))
    .mockResolvedValueOnce(snap(aso));
  file.save
    .mockRejectedValueOnce({ code: 412 })
    .mockRejectedValueOnce({ code: 412 })
    .mockRejectedValueOnce(new Error());
  file.download
    .mockResolvedValueOnce([Buffer.from("outro")])
    .mockResolvedValueOnce([Buffer.from("%PDF-1.4")]);
  for (const status of [409, 409, 503]) expect((await attach()).status).toBe(status);
  expect(db.update).not.toHaveBeenCalled();
});
it("não duplica PDF em lote ou já registrado sob índice canônico", async () => {
  const batch = (records) => evidence.POST(post({ records }));
  expect((await batch([index, index])).status).toBe(400);
  expect((await batch([index, { ...index, id: "b".repeat(64) }])).status).toBe(400);
  db.getAll.mockResolvedValueOnce([snap(null), snap(aso)]);
  db.get.mockResolvedValueOnce({ empty: true });
  expect((await batch([index])).status).toBe(409);
  expect(db.create).not.toHaveBeenCalled();
});
it("separa consulta e anexação dos documentos de um cliente", async () => {
  const context = { params: Promise.resolve({ id: "demo" }) };
  db.get.mockResolvedValueOnce({ docs: [snap({ name: "Doc" })] }).mockResolvedValueOnce(snap({}));
  expect(await (await client.GET(req(), context)).json()).toEqual({
    documents: [{ name: "Doc", id }],
  });
  expect(
    (await client.POST(req("", { headers: { "content-length": "18000000" } }), context)).status
  ).toBe(400);
  expect((await client.POST(multipart({}), context)).status).toBe(400);
});
it("recusa lotes incompatíveis antes de consultar o Sheets", async () => {
  expect((await sync(req("", { headers: { "content-length": "5000001" } }))).status).toBe(413);
  expect((await sync(post({}))).status).toBe(400);
  expect((await sync(post({ sheetUrl, currentAsos: [{}] }))).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});
it("verifica limites do CSV e apresenta uma prévia dos dados mesclados", async () => {
  const load = () => sync(post({ sheetUrl }));
  fetch
    .mockResolvedValueOnce(new Response("a", { headers: { "content-length": "5000001" } }))
    .mockResolvedValueOnce(new Response(new Uint8Array(5000001)))
    .mockResolvedValueOnce(new Response(""))
    .mockResolvedValueOnce(new Response("numero,colaborador,cidade\n01,Teste,Curitiba"))
    .mockRejectedValueOnce(new Error());
  for (const status of [413, 413, 422]) expect((await load()).status).toBe(status);
  expect(await (await load()).json()).toMatchObject({ rowCount: 1, success: true });
  expect((await load()).status).toBe(503);
});
it("preserva dados da fila quando o agendador está incompleto ou falha", async () => {
  vi.stubEnv("AVP_SYNC_INVOKER_EMAIL", "demo@example.org");
  vi.stubEnv("AVP_SYNC_AUDIENCE", "");
  const load = () => scheduled(req("", { headers: { authorization: "Bearer demo" } }));
  expect((await load()).status).toBe(503);
  vi.stubEnv("AVP_SYNC_AUDIENCE", "demo");
  monitor.mockRejectedValueOnce(new Error());
  expect((await (await load()).json()).error).toContain("preservada");
});
it("respeita os conflitos da planilha antes de editar a fila", async () => {
  expect((await queue.GET(req())).status).toBe(503);
  for (const message of ["CLINIC_CHANGED", "REVIEW_REQUIRED", "AMBIGUOUS_IDENTITY"]) {
    patch.mockRejectedValueOnce(new Error(message));
    expect((await queue.PATCH(post({ changes: [], revision: "r" }))).status).toBe(409);
  }
});
it("recusa alterações periódicas malformadas ou grandes demais", async () => {
  expect((await periodic.GET(req("id=x/y"))).status).toBe(400);
  expect((await periodic.PATCH(req("", { headers: { "content-length": "6001" } }))).status).toBe(
    413
  );
  expect((await periodic.PATCH(req("", { method: "POST", body: "{" }))).status).toBe(400);
  expect(await (await settings.GET(req())).json()).toEqual({ revision: "r1" });
});
it("rejeita streams interrompidos e limita tamanho UTF-8 após decodificação", async () => {
  const truncated = () =>
    req("", {
      method: "POST",
      body: new ReadableStream({
        start(c) {
          c.error(new Error("interrompido"));
        },
      }),
      duplex: "half",
    });
  for (const [route, status] of [
    [queue.PATCH, 422],
    [settings.POST, 422],
    [periodic.PATCH, 503],
  ])
    expect((await route(truncated())).status).toBe(status);
  for (const [route, size] of [
    [queue.PATCH, 200000],
    [settings.POST, 2000],
  ])
    expect((await route(req("", { method: "POST", body: Buffer.alloc(size, 255) }))).status).toBe(
      413
    );
});
it("interrompe a consulta de casos quando ultrapassa 10000", async () => {
  db.get
    .mockResolvedValueOnce({ docs: [snap({ status: "ok" })], size: 1 })
    .mockResolvedValueOnce({ size: 10001 });
  expect(await (await workflow.GET(req())).json()).toEqual({ records: [{ id, status: "ok" }] });
  expect((await workflow.GET(req())).status).toBe(503);
});
it("rejeita o modelo divergente e gera somente a minuta ou o rascunho", async () => {
  const fields = { ...emptyContractFields(), email: "clinic@example.org" };
  file.download.mockResolvedValue([Buffer.from("modelo")]);
  matches.mockReturnValueOnce(false).mockReturnValue(true);
  expect((await contract.GET(req("download=original"))).status).toBe(409);
  expect((await contract.POST(post({ fields, format: "?" }))).status).toBe(400);
  for (const [format, body] of [
    ["email", "Rascunho"],
    ["docx", "Minuta"],
  ]) {
    const response = await contract.POST(post({ fields, format }));
    expect(await response.text()).toBe(body);
    expect(response.headers.get("content-disposition")).toContain("attachment");
  }
  expect(fetch).not.toHaveBeenCalled();
});
it("rejeita índice vazio, vínculo sem referência e PDF ausente", async () => {
  db.get.mockResolvedValue(snap(aso));
  expect((await evidence.GET(req("document=" + id))).status).toBe(404);
  expect((await evidence.POST(post({ records: [] }))).status).toBe(400);
  expect((await evidence.PATCH(post({ ...link, reference: "" }))).status).toBe(400);
});
it("informa quando as permissões da planilha não permitem importação", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await sync(post({ sheetUrl }))).status).toBe(422);
});

const places = vi.hoisted(() => vi.fn());
vi.mock("googleapis/build/src/apis/places", () => ({
  auth: {
    GoogleAuth: class {
      async getClient() {
        return { getRequestHeaders: vi.fn(), request: places };
      }
    },
  },
}));
it("descarta endereços ambíguos e URLs inválidas e recusa telefone excessivo", async () => {
  vi.stubEnv("AVP_CLINIC_SEARCH_ENABLED", "true");
  db.get.mockResolvedValue(snap(null));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { GET } = await import("../app/api/clients/grupo-avp/clinics/route");
    const query = () => GET(req("city=Exemplo&uf=PR"));
    const place = {
      id: "x",
      businessStatus: "OPERATIONAL",
      displayName: { text: "Demo" },
      addressComponents: [
        { types: ["locality"], longText: "Exemplo" },
        { types: ["administrative_area_level_1"], shortText: "PR" },
        { types: ["country"], shortText: "BR" },
      ],
      websiteUri: "bad",
    };
    places
      .mockResolvedValueOnce({
        data: { places: [place, { ...place, id: "y", addressComponents: [{ types: [3] }] }] },
      })
      .mockResolvedValueOnce({
        data: { places: [{ ...place, internationalPhoneNumber: "x".repeat(120) }] },
      });
    expect(await (await query()).json()).toMatchObject({
      clinics: [{ id: "x", sourceUrl: "" }],
      code: "LOCATION_UNCONFIRMED",
    });
    expect((await query()).status).toBe(502);
  } finally {
    warn.mockRestore();
  }
});
