import { expect, it, vi } from "vitest";
import { find, all, by, text, click, change, submit, render, json, downloads } from "./modules-dom";
import Workspace from "../components/esocial/messaging-workspace";
const session = vi.hoisted(() => ({
  role: "ADMIN",
  user: { uid: "operator", getIdToken: async () => "mock" },
  servedCompanies: ["c"],
}));
vi.mock("../firebase", () => ({ useUser: () => session }));
vi.mock("../app/actions/ocr-aso", () => ({ processAsoPdfAction: vi.fn() }));
vi.mock("../app/actions/audit-s2220", () => ({ executeS2220AuditAction: vi.fn() }));
const certificate = {
  configured: true,
  vaultConfigured: true,
  localValid: true,
  id: "cert",
  registration: "holder",
};
const capabilities = {
  certificate,
  grant: {
    companyId: "c",
    granteeRegistration: "holder",
    profiles: ["sst"],
    validFrom: "2020-01-01",
    validUntil: "2099-12-31",
    reference: "teste sintético",
    active: true,
    confirmedAt: "2026-01-01T00:00:00Z",
    confirmedBy: "op",
    verification: "operator_confirmed",
  },
  canManageCertificates: true,
  canManageGrants: true,
  transmissionEnabled: true,
  productionEnabled: false,
  productionEligibleTypes: ["S2220"],
};
const payload = {
  eventType: "S2220",
  ideEvento: { tpAmb: 2, indRetif: 1 },
  ideEmpregador: { tpInsc: 1, nrInsc: "00000001" },
  ideVinculo: { cpfTrab: "00000000191", matricula: "FICTICIA-001" },
  aso: {
    dtAso: "2026-01-10",
    tpAso: 1,
    exames: [{ dtExm: "2026-01-10", procRealizado: "0295" }],
    medico: { nmMed: "Médico fictício", nrCrm: "000000", ufCrm: "SP" },
  },
};
async function arrange({
  status = "draft",
  company = "",
  linksError = false,
  certificateError = false,
} = {}) {
  const event = {
    id: "entry",
    version: 1,
    status,
    companyId: "c",
    employeeName: "Teste NAI",
    eventType: "S2220",
    eventId: "TESTE",
    environment: "restricted",
    sourceReference: "Ficha fictícia",
    xsdValidated: true,
    issues: [{ code: "X1", description: "Exemplo", location: "Campo X" }],
    history: [{ version: 1, at: "2026-01-01", action: "Preparação" }],
    payload,
    certificateId: "cert",
    receipt: status === "accepted" ? "receipt" : undefined,
    protocol: status === "processing" ? "protocol" : undefined,
  };
  const posts = [];
  fetch.mockImplementation(async (path, init) => {
    if (path.endsWith("/companies"))
      return json({ companies: [{ id: "c", name: "Cliente teste", active: true }] });
    if (path.endsWith("/certificates"))
      return json(certificateError ? {} : { certificate, canManage: true });
    if (path.includes("/links"))
      return linksError ? json({ error: "Folha indisponível" }, 503) : json({ employees: [] });
    if (path.includes("/documents")) return new Response("<fixture/>");
    if (init.method === "POST") posts.push(JSON.parse(init.body));
    if (init.method === "POST" || path.includes("?id=")) return json({ event });
    return json({
      events: [event],
      capabilities,
      nextCursor: path.includes("cursor") ? null : "page2",
    });
  });
  await render(<Workspace initialCompany={company} />);
  return posts;
}
it("usa somente o cliente autorizado e elimina duplicatas entre páginas", async () => {
  const posts = await arrange({ company: "inexistente", linksError: true });
  expect(text()).toContain("carteira autorizada");
  await change('[aria-label="Cliente da mensageria"]', "c");
  expect(text()).toContain("Folha indisponível");
  await click("Carregar mais eventos");
  expect(all("tbody tr")).toHaveLength(1);
  await click("Preparar evento");
  await click("Voltar");
  await click("Habilitar produção");
  expect(posts).toEqual([]);
  await click("Confirmar habilitação");
  expect(posts).toEqual([{ action: "enable_production", companyId: "c", confirmed: true }]);
});
it("informa que a resposta do certificado não pôde ser verificada", async () => {
  await arrange({ certificateError: true });
  expect(text()).toContain("Não foi possível verificar o certificado");
});
it("não aprova um XML na importação e sinaliza erro de leitura", async () => {
  const posts = await arrange();
  await click("Importar XML");
  await click("Close");
  await click("Importar XML");
  const form = find('[role="dialog"] form');
  await submit(form);
  expect(text()).toContain("200 KB");
  const file = new File(["<fixture/>"], "teste.xml", { type: "text/xml" });
  Object.defineProperty(file, "text", {
    value: vi.fn().mockRejectedValueOnce(Error("Arquivo ilegível")).mockResolvedValue("<fixture/>"),
  });
  vi.stubGlobal(
    "FormData",
    class extends FormData {
      constructor(target) {
        super(target);
        this.set("file", file);
      }
    }
  );
  await change(find('[name="reference"]', form), "Origem");
  await submit(form);
  expect(text()).toContain("Arquivo ilegível");
  await submit(form);
  expect(posts).toEqual([
    { action: "import_xml", companyId: "c", xml: "<fixture/>", sourceReference: "Origem" },
  ]);
  expect(text()).toContain("Prévia");
});
it("mostra o histórico e as ocorrências, permite desistir do cancelamento e editar a prévia", async () => {
  const posts = await arrange();
  await click("Abrir");
  expect(text()).toContain("Médico fictício");
  expect(text()).toContain("Campo X");
  expect(text()).toContain("Preparação");
  await click("Cancelar rascunho");
  await click("Voltar");
  await click("Close");
  expect(posts).toEqual([]);
  await click("Abrir");
  await click("Editar dados");
  await change('[aria-label^="Documento de origem"]', "Documento alterado");
  await submit(find('form[aria-label^="Preparação"]'));
  expect(posts).toEqual([
    expect.objectContaining({
      action: "update",
      id: "entry",
      version: 1,
      sourceReference: "Documento alterado",
    }),
  ]);
  expect(text()).toContain("Prévia salva");
});
it("usa o protocolo para consultar o retorno sem nova transmissão", async () => {
  const posts = await arrange({ status: "processing" });
  await click("Abrir");
  await click("Consultar retorno");
  expect(posts.map((p) => p.action)).toEqual(["query"]);
});
it.each([
  ["Retificar", "rectify"],
  ["Preparar exclusão", "exclude"],
])("preserva recibos e pede confirmação antes de %s", async (label, action) => {
  const names = downloads();
  const posts = await arrange({ status: "accepted" });
  await click("Abrir");
  for (const doc of ["XML da prévia", "XML assinado", "Retorno com recibo"]) await click(doc);
  expect(names).toEqual(
    ["unsigned", "signed", "response"].map((kind) => "S2220-entry-" + kind + ".xml")
  );
  await click(label);
  expect(by("Confirmar operação").disabled).toBe(true);
  await click(find("[role=dialog] input[type=checkbox]"));
  await click("Confirmar operação");
  expect(posts).toEqual([{ action, id: "entry", version: 1, confirmed: true }]);
  expect(find('form[aria-label^="Preparação"]')).toBeTruthy();
});
it("consulta somente a situação salva quando ainda não há protocolo", async () => {
  const posts = await arrange({ status: "submitting" });
  await click("Abrir");
  await click("Consultar situação salva");
  expect(posts).toEqual([expect.objectContaining({ id: "entry", action: "query" })]);
});
