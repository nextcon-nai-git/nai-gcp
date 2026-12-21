import { Blob as ByteBlob } from "node:buffer";
import { expect, it, vi } from "vitest";
import { find, all, by, text, click, change, render, downloads } from "./modules-dom";
import Clinical from "../components/aso/clinical-workspace";
import { DocumentUploadField } from "../components/documents/document-upload-field";
const ctx = vi.hoisted(() => ({
  role: "DOCTOR",
  user: { uid: "u" },
  authorizedCompanies: [],
  activeClientId: "c",
  companyId: "other",
  toast: vi.fn(),
  db: {},
  read: vi.fn(),
  blob: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => ctx,
  useFirestore: () => ctx.db,
  useStorage: () => ({}),
  useMemoFirebase: (f) => f(),
  useCollection: (key) => ({ data: ctx.read(key) ?? [], isLoading: false }),
}));
vi.mock("../firebase/config", () => ({ firebaseConfig: { storageBucket: "test" } }));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => ctx }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ctx }));
vi.mock("../hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({ data: [{ id: "c", name: "Unidade" }] }),
}));
vi.mock("firebase/firestore", () => ({
  collection: (_, ...path) => path.join("/"),
  query: (path) => path,
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("firebase/storage", () => ({
  ref: (_, path) => path,
  getBlob: ctx.blob,
  uploadBytes: vi.fn(),
}));
vi.mock("../services/clinical-scheduling", () => ({
  createClinicalAppointment: vi.fn(),
  advanceClinicalAppointment: vi.fn(),
}));
vi.mock("../services/clinical-queue", async (original) => ({
  ...(await original()),
  clinicalQueueQuery: (_db, _company, kind) => kind,
}));
vi.mock("../components/ui/select", () => ({
  Select: ({ onValueChange, children, value }) => (
    <select value={value ?? ""} onChange={(e) => onValueChange(e.target.value)}>
      <option value="">Escolha</option>
      {children}
    </select>
  ),
  SelectContent: ({ children }) => children,
  SelectItem: ({ children, value }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));
it("preserva a fila ativa ao paginar o histórico e fecha a revisão sem transmitir", async () => {
  const appt = {
    id: "active1",
    companyId: "c",
    colaborador_nome: "Pessoa sintética",
    colaborador_id: "emp",
    status: "Em Atendimento",
    tipo: "Periódico",
  };
  ctx.read.mockImplementation((kind) =>
    kind === "active"
      ? [appt]
      : kind === "completed"
        ? Array.from({ length: 51 }, (_, i) => ({
            ...appt,
            id: "done" + i,
            status: "Concluído",
            colaborador_nome: "Registro " + i,
          }))
        : []
  );
  await render(<Clinical />);
  const today = find("#clinical-queue-date").value;
  await change("#clinical-queue-date", "2020-01-01");
  await click("Hoje");
  expect(find("#clinical-queue-date").value).toBe(today);
  expect(text()).not.toContain("Registro 50");
  await click(/Carregar mais/);
  expect(text()).toContain("Registro 50");
  for (const close of ["Close", "Voltar à fila"]) {
    await click("Retomar atendimento");
    expect(find('[role="dialog"]')).toBeTruthy();
    await click(close);
    expect(find('[role="dialog"]')).toBeNull();
  }
  await click("Agendar Exame");
  const type = all("select").find((s) => text(s).includes("Demissional"));
  await change(type, "Demissional");
  expect(type.value).toBe("Demissional");
  expect(fetch).not.toHaveBeenCalled();
});
it("abre PDF pelo caminho autorizado e revoga o URL ao fechar", async () => {
  ctx.role = "SUPER_ADMIN";
  downloads();
  const path = "clientes/c/colaboradores/e/arquivo";
  ctx.blob.mockResolvedValue(new ByteBlob(["%PDF-1.7"]));
  const docs = [
    { id: "1", name: "Exemplo.pdf", category: "ASO", storagePath: path },
    { id: "2", name: "Antigo", url: "url inválida", category: "ASO" },
  ];
  await render(
    <DocumentUploadField
      companyId="c"
      employeeId="e"
      documents={docs}
      onDocumentsChange={vi.fn()}
    />
  );
  await click(/Selecionar Arquivo/);
  expect(all('a[href="url inválida"]')).toHaveLength(0);
  await click("Ver");
  await vi.waitFor(() => expect(find("[role=dialog]")).toBeTruthy());
  expect(ctx.blob).toHaveBeenCalledWith(path, 10485760);
  expect(by("Baixar arquivo", "a").href).toBe("blob:document");
  await click("Close");
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:document");
});
