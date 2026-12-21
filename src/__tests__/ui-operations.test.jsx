import React, { act } from "react";
import { it, beforeEach, expect, vi } from "vitest";
import {
  setupTestDom,
  all,
  draw,
  find,
  click,
  input,
  reply,
  text,
  interceptDownloads,
} from "./ui-fixtures";
import { WorkSourcePanel } from "../components/operations/work-source-panel";
import { OperationalKitPanel } from "../components/operations/operational-kit-panel";
import Daily from "../app/nxc-team/activities/page";
import Team from "../app/nxc-team/page";
const m = vi.hoisted(() => ({
  user: { uid: "staff", getIdToken: async () => "stub" },
  db: {},
  fetch: vi.fn(),
  toast: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  staff: ["nxc_001", "two"].map((id) => ({
    id,
    name: id,
    role: "Analista",
    contractType: "CLT",
    status: "ATIVO",
    familyData: [{ name: "Dependente", relationship: "Filho" }],
    documents: [{ id: "old" }],
  })),
}));
vi.mock("../firebase", () => ({
  useUser: () => ({ user: m.user }),
  useFirestore: () => m.db,
  useCollection: () => ({ data: m.staff }),
}));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("../hooks/use-dropdown-dialog-transition", () => ({
  useDropdownDialogTransition: () => ({
    deferOpen: (_event, _key, fn) => fn(),
    onDialogCloseAutoFocus: vi.fn(),
  }),
}));
vi.mock("firebase/firestore", () => ({
  doc: (_db, ...args) => args.join("/"),
  collection: vi.fn(),
  query: vi.fn(),
  orderBy: vi.fn(),
  deleteDoc: m.remove,
  updateDoc: m.update,
  serverTimestamp: () => 123,
  arrayUnion: (d) => ({ add: d }),
  arrayRemove: (d) => ({ remove: d }),
}));
vi.mock("../components/ui/dropdown-menu", () => {
  const wrapper = ({ children }) => children;
  return {
    DropdownMenu: wrapper,
    DropdownMenuTrigger: wrapper,
    DropdownMenuContent: wrapper,
    DropdownMenuItem: ({ children, onClick, onSelect }) => (
      <button onClick={onClick || onSelect}>{children}</button>
    ),
  };
});
vi.mock("../components/documents/document-upload-field", () => ({
  DocumentUploadField: ({ onDocumentsChange, documents }) => (
    <div>
      {documents.map((d) => d.id).join(",")}
      <button onClick={() => onDocumentsChange([], { type: "add", document: { id: "new" } })}>
        Adicionar anexo
      </button>
      <button onClick={() => onDocumentsChange([], { type: "remove", document: { id: "old" } })}>
        Desvincular
      </button>
    </div>
  ),
}));
setupTestDom();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", m.fetch.mockReset());
});
it("clears stale results and validates the period before consulting sources", async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({ answer: "OK" });
  await draw(
    <WorkSourcePanel
      companyId="a"
      lastRead={{
        query: { source: "rd", start: "2026-11-01", end: "2026-11-30" },
        answer: "anterior",
      }}
      request={request}
    />
  );
  await input("select", "soc");
  expect(text()).not.toContain("anterior");
  const [start, end] = all("input");
  await input(start, "2026-10-01");
  await click("Consultar fontes");
  expect(text()).toContain("31 dias");
  expect(request).not.toHaveBeenCalled();
  await input(end, "2026-10-31");
  await click("Consultar fontes");
  expect(text()).toContain("Não foi possível consultar");
  await click("Consultar fontes");
  expect(text()).toContain("OK");
  expect(request).toHaveBeenCalledWith({
    action: "read_sources",
    companyId: "a",
    query: { source: "soc", start: "2026-10-01", end: "2026-10-31" },
  });
});
it("retains the daily report and reads the selected date only after a successful save", async () => {
  await draw(<Daily />);
  await input("input", "Pessoa");
  await input("select", "PJ");
  await input("[type=date]", "2026-10-01");
  await input("textarea", "Análise");
  const body = {
    employeeName: "Pessoa",
    contractType: "PJ",
    date: "2026-10-01",
    reportText: "Análise",
  };
  m.fetch
    .mockResolvedValueOnce(reply({ error: "Negado" }, false))
    .mockResolvedValueOnce(reply({}))
    .mockResolvedValueOnce(reply({ reports: [{ id: "1", ...body, activities: ["Análise"] }] }))
    .mockResolvedValueOnce(reply({ error: "Falha de consulta" }, false));
  await click("Salvar relato");
  expect(text()).toContain("Negado");
  expect(m.fetch).toHaveBeenCalledTimes(1);
  await click("Salvar relato");
  expect(JSON.parse(m.fetch.mock.calls[1][1].body)).toEqual(body);
  expect(document.querySelector("article").textContent).toContain("01/10/2026");
  await input("[type=date]", "2026-10-02");
  expect(all("article")).toHaveLength(0);
  await click("Consultar relatos");
  expect(text()).toContain("Falha de consulta");
});
it("protects default staff and handles a rejected deletion without reporting success", async () => {
  await draw(<Team />);
  const [standard, custom] = all("tbody tr");
  await click("Excluir", standard);
  expect(m.remove).not.toHaveBeenCalled();
  m.remove.mockRejectedValueOnce(new Error("denied"));
  await click("Excluir", custom);
  expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "destructive" }));
  await click("Excluir", custom);
  expect(m.remove).toHaveBeenCalledWith("nxc_employees/two");
  expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Removido" }));
});
it("tracks attachment additions and removals in the open employee dossier", async () => {
  await draw(<Team />);
  await click("Ficha de Registro Oficial", all("tbody tr")[1]);
  expect(text()).toContain("Dependente");
  await click("Adicionar anexo");
  expect(text()).toContain("old,new");
  await click("Desvincular");
  expect(text()).not.toContain("old,new");
  expect(m.update).toHaveBeenLastCalledWith("nxc_employees/two", {
    documents: { remove: { id: "old" } },
    updatedAt: 123,
  });
});
const docs = [
  { id: "a".repeat(64), name: "PCMSO" },
  { id: "b".repeat(64), name: "PGR" },
];
const employee = { id: "e", name: "Pessoa", role: "A", department: "B" };
const item = { id: "k", filename: "kit.pdf", employeeName: "Pessoa" };
const catalog = { employees: [employee], clinics: [], documents: docs, history: [item] };
const selected = vi.fn();
function Kit() {
  const [preview, setPreview] = React.useState(null);
  return (
    <OperationalKitPanel
      companyId="a"
      preview={preview}
      onPreview={setPreview}
      onSelection={selected}
      onBusy={vi.fn()}
    />
  );
}
it("surfaces failures loading the kit catalog", async () => {
  m.fetch.mockResolvedValueOnce(reply({ error: "Acesso negado" }, false));
  await draw(<Kit />);
  expect(text()).toContain("Acesso negado");
});
it("builds an on-site preview, requires review before confirmation and handles download retries", async () => {
  const files = interceptDownloads();
  m.fetch
    .mockResolvedValueOnce(reply(catalog))
    .mockResolvedValueOnce(reply({ error: "Revise os dados" }, false))
    .mockResolvedValueOnce(
      reply({ ...catalog, exams: ["Avaliação"], risks: ["Ruído"], proposalId: "p1" })
    )
    .mockResolvedValueOnce(reply({ results: [item] }))
    .mockResolvedValueOnce(reply({ error: "PDF indisponível" }, false))
    .mockResolvedValueOnce(reply({}));
  await draw(<Kit />);
  await input("[placeholder^=Nome]", "Pessoa");
  const person = document.querySelector("input[type=checkbox]");
  await click(person);
  await click(person);
  expect(text()).toContain("0/10");
  await click(person);
  const [site, type, pcmso, pgr] = all("select");
  await input(site, "in-company");
  await input(find("label", "Local do atendimento").querySelector("input"), "Rua teste");
  await input("[type=month]", "2026-11");
  await input(type, "admissional");
  await input(pcmso, docs[0].id);
  await input(pgr, docs[1].id);
  await input('[maxlength="200"]', "Dra Teste");
  await input('[maxlength="20"]', "12345-sp");
  await input('[placeholder^="Um exame"]', " Avaliação \n");
  await input('[placeholder^="Um risco"]', " Ruído ");
  expect(selected).toHaveBeenLastCalledWith(
    expect.objectContaining({
      employeeIds: ["e"],
      pcmsoCrm: "12345/SP",
      exams: ["Avaliação"],
      risks: ["Ruído"],
    })
  );
  await click("Preparar prévia");
  expect(text()).toContain("Revise os dados");
  await click("Preparar prévia");
  expect(find("button", "Confirmar e gerar").disabled).toBe(true);
  await click(all("input[type=checkbox]").at(-1));
  await click("Confirmar e gerar");
  expect(JSON.parse(m.fetch.mock.calls[3][1].body)).toEqual({
    companyId: "a",
    action: "confirm",
    proposalId: "p1",
    reviewed: true,
  });
  await click("kit.pdf");
  expect(text()).toContain("PDF indisponível");
  vi.useFakeTimers();
  try {
    await click("Baixar");
    expect(files).toEqual(["kit.pdf"]);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  } finally {
    vi.useRealTimers();
  }
});
