import React, { act } from "react";
import { beforeEach, it, expect, vi } from "vitest";
import { setupTestDom, draw, all, input, click, upload, text } from "./ui-fixtures";
import { TaskCreateDialog } from "../components/kanban/task-create-dialog";
import { TaskEditDialog } from "../components/kanban/task-edit-dialog";
import { TaskWorkspace } from "../components/kanban/task-workspace";
import { KanbanBoard } from "../components/kanban/kanban-board";
import { taskKey } from "../lib/task-workspace";

const m = vi.hoisted(() => ({
  toast: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  close: vi.fn(),
  pgr: vi.fn(),
  calendar: vi.fn(),
  where: vi.fn(),
  scope: {},
  db: {},
}));
vi.mock("../firebase", () => ({
  useUser: () => ({ user: { uid: "staff" } }),
  useFirestore: () => m.db,
  useStorage: () => ({}),
  useMemoFirebase: (fn) => fn(),
  useCollection: (q) => ({
    data:
      q === "companies"
        ? [
            { id: "a", name: "Sul" },
            { id: "b", name: "Norte" },
          ]
        : q === "providers"
          ? [{ id: "r", name: "Carlos" }]
          : [],
  }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => m.scope }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("../hooks/use-pgr-workspace", () => ({ updatePgrTask: m.pgr }));
vi.mock("../components/pgr-agent-review", () => ({ PgrAgentReview: () => null }));
vi.mock("../firebase/non-blocking-updates", () => ({ addDocumentNonBlocking: m.add }));
vi.mock("firebase/firestore", () => ({
  collection: (_, ...path) => path.join("/"),
  doc: (_, ...path) => path.join("/"),
  query: (q) => q,
  where: m.where,
  orderBy: vi.fn(),
  serverTimestamp: () => 123,
  deleteField: () => null,
  runTransaction: (_, fn) => fn({ get: async () => ({ data: () => m.current }), update: m.update }),
  updateDoc: m.update,
  deleteDoc: vi.fn(),
}));
vi.mock("firebase/storage", () => ({
  ref: (_, path) => path,
  uploadBytes: m.upload,
  getDownloadURL: (path) => "https://example.invalid/" + path,
}));
vi.mock("../lib/task-workspace", async (original) => ({
  ...(await original()),
  downloadTaskCalendar: m.calendar,
}));
vi.mock("../components/ui/select", async () => (await import("./ui-fixtures")).selectControls());
vi.mock("../components/ui/scroll-area", () => ({ ScrollArea: ({ children }) => children }));
vi.mock("../components/ui/sheet", () => {
  const wrap = ({ children }) => children;
  return {
    Sheet: wrap,
    SheetContent: wrap,
    SheetHeader: wrap,
    SheetTitle: wrap,
    SheetDescription: wrap,
    SheetFooter: wrap,
  };
});
vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children, onDragStart, onDragEnd }) => {
    m.start = onDragStart;
    m.end = onDragEnd;
    return children;
  },
  DragOverlay: ({ children }) => children,
  PointerSensor: class {},
  KeyboardSensor: class {},
  closestCorners: vi.fn(),
  useSensor: vi.fn(),
  useSensors: vi.fn(),
  useDraggable: () => ({}),
  useDroppable: () => ({}),
}));
setupTestDom();
const task = {
  id: "os1",
  companyId: "a",
  companyName: "Sul",
  title: "Revisar PGR",
  status: "todo",
  type: "pgr",
  priority: "medium",
  location: "Recife",
  dueDate: "2027-01-31",
  checklist: [{ text: "Antigo", checked: true }],
};
beforeEach(() => {
  vi.clearAllMocks();
  m.current = task;
  m.db = {};
  m.scope = { isGlobalStaff: true };
});
const create = () => draw(<TaskCreateDialog isOpen onOpenChange={m.close} initialStatus="doing" />);
const edit = (item = task) => draw(<TaskEditDialog isOpen onOpenChange={m.close} task={item} />);
const save = () => click("Salvar alterações");
const error = (description) =>
  expect(m.toast).toHaveBeenLastCalledWith(
    expect.objectContaining({
      variant: "destructive",
      description: expect.stringContaining(description),
    })
  );
it("enforces required fields and scopes the new order to the selected company with retries", async () => {
  await create();
  await click("Abrir Registro OS");
  expect(m.add).not.toHaveBeenCalled();
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Campos Obrigatórios" }));
  await input('[placeholder^="Ex:"]', "Novo exame");
  const [company, type, provider, priority] = all("select");
  await input(company, "a");
  await input(type, "pcmso");
  await input(provider, "r");
  await input(priority, "critical");
  await input('[placeholder^="00.00"]', "12.34-5/67");
  await input("[type=number]", "3");
  await input("[type=date]", "2027-01-01");
  m.add.mockRejectedValueOnce(new Error("offline"));
  await click("Abrir Registro OS");
  expect(m.close).not.toHaveBeenCalled();
  await click("Abrir Registro OS");
  expect(m.add).toHaveBeenLastCalledWith(
    "companies/a/tasks",
    expect.objectContaining({
      title: "Novo exame",
      companyName: "Sul",
      responsibleName: "Carlos",
      status: "doing",
      type: "pcmso",
      priority: "critical",
      riskDegree: 3,
      cnae: "12.34-5/67",
      dueDate: "2027-01-01T00:00:00.000Z",
      checklist: [],
      progress: 0,
    })
  );
  expect(m.close).toHaveBeenCalledWith(false);
});
it("limits the available companies when opening orders under an assigned profile", async () => {
  m.scope = { authorizedCompanies: ["a"] };
  await create();
  expect(m.where).toHaveBeenCalledWith("__name__", "in", ["a"]);
  m.scope = { authorizedCompanies: [] };
  await create();
  expect(text()).not.toContain("Sul");
  m.db = null;
  await create();
  expect(text()).not.toContain("Carlos");
});
it("validates contact, URL, coordinates and owner before updating the record", async () => {
  m.scope = { authorizedCompanies: ["a"] };
  await edit();
  expect(m.where).toHaveBeenCalledWith("__name__", "in", ["a"]);
  await input("#task-contact-email", "wrong");
  await save();
  error("e-mail");
  await input("#task-contact-email", "a@example.invalid");
  await input("#task-email-thread", "http://mail.google.com/");
  await save();
  error("HTTPS");
  await input("#task-email-thread", "https://mail.google.com/inbox");
  const [risk, lat, lon] = all("[type=number]");
  await input(lat, "91");
  await save();
  error("Coordenadas");
  expect(m.update).not.toHaveBeenCalled();
  await input(lat, "-8");
  await input(lon, "-34");
  await input(risk, "2");
  await input("#task-description", "Detalhes");
  await input("#task-update", "Conferido");
  await input("#task-stage", "doing");
  await input("#task-owner-name", "Ana");
  await input('[placeholder^="00.00"]', "12");
  await input('[placeholder^="Endereço"]', "Cidade");
  await input("[type=date]", "2027-02-02");
  await click("Exportar para agenda");
  expect(m.calendar).toHaveBeenCalledWith([expect.objectContaining({ dueDate: "2027-02-02" })]);
  const [, company, type, provider, priority] = all("select");
  expect(company.disabled).toBe(true);
  await input(type, "ltcat");
  await input(provider, "r");
  await input(priority, "high");
  m.current = { ...task, isDeleted: true };
  await save();
  error("removido");
  m.current = task;
  await save();
  expect(m.update).toHaveBeenCalledWith(
    "companies/a/tasks/os1",
    expect.objectContaining({
      companyId: "a",
      type: "ltcat",
      responsibleName: "Carlos",
      status: "doing",
      description: "Detalhes",
      location: "Cidade",
      riskDegree: 2,
      latitude: -8,
      longitude: -34,
      priority: "high",
      lastComment: "Conferido",
    })
  );
});
it("rejects a stale draft after switching client records", async () => {
  await edit();
  await edit({ ...task, companyId: "b" });
  await save();
  error("vínculo");
  expect(m.update).not.toHaveBeenCalled();
});
it("retries a file upload and saves renumbered checklist progress with both attachment URLs", async () => {
  await edit();
  m.upload.mockImplementation(async (ref) => ({ ref })).mockRejectedValueOnce(new Error("offline"));
  const pdf = new File(["test"], "a.pdf", { type: "application/pdf" });
  await click("Subir PGR Antigo");
  await upload("#pgr-old-up", pdf);
  expect(m.toast).toHaveBeenLastCalledWith({ title: "Erro no Upload", variant: "destructive" });
  await upload("#pgr-old-up", pdf);
  await click("Subir PGR Novo");
  await upload("#pgr-new-up", pdf);
  const add = document.querySelector('[placeholder^="Adicionar etapa"]');
  await input(add, "Segundo");
  await act(async () => {
    add.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await input(
    all("input").find((i) => i.value === "Segundo"),
    "Novo"
  );
  await click("Remover item do checklist");
  await save();
  expect(m.update).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      oldPgrUrl: expect.stringContaining("antigo_"),
      newPgrUrl: expect.stringContaining("novo_"),
      checklist: [{ text: "Novo", checked: false }],
      progress: 0,
    })
  );
});
it("assigns an internal owner to the imported workflow without changing the source", async () => {
  await edit({ ...task, sourceType: "pgr" });
  await input('[placeholder^="Defina"]', "Ana");
  await save();
  expect(m.pgr).toHaveBeenCalledWith(
    { uid: "staff" },
    "a",
    "os1",
    expect.objectContaining({ responsibleName: "Ana" })
  );
});
it("paginates prospects and opens an existing record", async () => {
  const tasks = Array.from({ length: 31 }, (_, i) => ({
    ...task,
    id: String(i),
    status: "prospecting",
    title: "Item " + i,
  }));
  await draw(<KanbanBoard tasks={tasks} columns={[{ id: "prospecting", title: "Prospecção" }]} />);
  expect(all("article")).toHaveLength(30);
  await click("Mostrar mais empresas");
  expect(all("article")).toHaveLength(31);
  await click("Item 30");
  expect(text()).toContain("Detalhes da atividade");
});
it("preserves a PGR when dragging to trash or after failed archival and removes only confirmed records", async () => {
  const imported = { ...task, sourceType: "pgr", id: "pg", title: "PGR importado" };
  await draw(<KanbanBoard tasks={[imported, task]} />);
  const drag = async (item, id) => {
    const active = { id: taskKey(item) };
    await act(async () => m.start({ active }));
    expect(text()).toContain("Arquivar");
    await act(async () => m.end({ active, over: { id } }));
  };
  await drag(imported, "trash");
  expect(m.pgr).not.toHaveBeenCalled();
  m.pgr.mockRejectedValueOnce(new Error("falha"));
  await drag(imported, "archive");
  expect(text()).toContain("PGR importado");
  await drag(imported, "archive");
  expect(text()).not.toContain("PGR importado");
  vi.stubGlobal("confirm", () => false);
  await drag(task, "trash");
  expect(text()).toContain(task.title);
  await drag(task, "archive");
  expect(all("article")).toHaveLength(0);
});
it("keeps priority filters when navigating dates and opening a location", async () => {
  await draw(
    <TaskWorkspace tasks={[task, { ...task, id: "2", priority: "low", title: "Outra" }]} />
  );
  await input('[aria-label="Filtrar prioridade"]', "medium");
  await click("Calendário");
  await click("Mês anterior");
  await click("Próximo mês");
  await click("Exportar agenda");
  expect(m.calendar).toHaveBeenCalledWith([task]);
  await click("Mapa");
  await click("Recife");
  await click("Abrir card");
  expect(text()).toContain("Detalhes da atividade");
  await save();
  expect(text()).not.toContain("Detalhes da atividade");
});
