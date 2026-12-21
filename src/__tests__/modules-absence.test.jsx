import { beforeEach, expect, it, vi } from "vitest";
import { find, all, by, text, click, change, submit, render } from "./modules-dom";
import Absences from "../app/absenteeism/page";
import { DownloadAsoButton } from "../components/documents/download-aso-button";
const m = vi.hoisted(() => ({
  user: { uid: "operator" },
  role: "ADMIN",
  activeClientId: "all",
  companyId: "c",
  isGlobalStaff: true,
  db: {},
  rows: [],
  toast: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  read: vi.fn(),
  error: null,
}));
vi.mock("../firebase", () => ({
  useUser: () => m,
  useFirestore: () => m.db,
  useMemoFirebase: (f) => f(),
  useCollection: (path) => {
    m.read(path);
    return {
      isLoading: false,
      data: !path ? null : path === "companies" ? [{ id: "c", name: "Unidade Exemplo" }] : m.rows,
      error: m.error,
    };
  },
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => m }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));
vi.mock("firebase/firestore", () => ({
  collection: (_, ...parts) => parts.join("/"),
  collectionGroup: (_, name) => name,
  doc: (_, ...parts) => parts.join("/"),
  query: (path) => path,
  orderBy: vi.fn(),
  where: vi.fn(),
  serverTimestamp: () => "TIME",
  addDoc: m.add,
  updateDoc: m.update,
  deleteDoc: m.remove,
}));
vi.mock("../components/ui/select", () => ({
  Select: ({ onValueChange, children }) => (
    <select aria-label="Unidade" onChange={(e) => onValueChange(e.target.value)}>
      <option value="">Escolha</option>
      {children}
    </select>
  ),
  SelectContent: ({ children }) => children,
  SelectItem: ({ children, value }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));
vi.mock("@react-pdf/renderer", () => {
  const Block = ({ children }) => <div>{children}</div>;
  return {
    StyleSheet: { create: (styles) => styles },
    Document: Block,
    Page: Block,
    View: Block,
    Text: Block,
    PDFDownloadLink: ({ fileName, document, children }) => (
      <section aria-label={fileName}>
        {document}
        {children({ loading: false })}
      </section>
    ),
  };
});
vi.mock("next/dynamic", async () => {
  const { default: PdfLink } = await import("../components/documents/pdf-download-link");
  return { default: () => PdfLink };
});
const row = {
  employeeName: "Pessoa exemplo",
  id: "leave1",
  companyId: "c",
  disease: "Sintético",
  cid: "M54",
  ntepWorkflow: { p1_1: true },
  createdAt: { seconds: 1704456000 },
};
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { rows: [row], companyId: "c", isGlobalStaff: true, error: null });
});
it("respeita a unidade da sessão sem autorização global e evita consulta sem unidade", async () => {
  m.isGlobalStaff = false;
  await render(<Absences />);
  expect(m.read).toHaveBeenCalledWith("companies/c/legalExpertises");
  m.companyId = "";
  await render(<Absences />);
  expect(m.read).toHaveBeenLastCalledWith(null);
});
it("diferencia datas de Firestore e registros sem data legível", async () => {
  m.rows = [
    row,
    { ...row, id: "two", createdAt: {} },
    { ...row, id: "three", createdAt: { seconds: Symbol("invalid") } },
  ];
  await render(<Absences />);
  await click("Histórico");
  expect(text(find("[role=dialog]"))).toContain("05/01/2024");
  expect(
    all("[role=dialog] tbody tr")
      .map((r) => text(r.firstElementChild))
      .slice(1)
  ).toEqual(["---", "---"]);
  await click("Fechar histórico");
  expect(find("[role=dialog]")).toBeNull();
});
it("permite corrigir um erro ao gravar o registro no cliente escolhido", async () => {
  m.add.mockRejectedValueOnce(Error("offline"));
  await render(<Absences />);
  await click("Novo Registro");
  for (const key of ["employeeName", "disease", "cid"])
    await change('[name="' + key + '"]', row[key]);
  await change("select", "c");
  await submit();
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Erro ao Salvar" }));
  await submit();
  expect(m.add).toHaveBeenLastCalledWith(
    "companies/c/legalExpertises",
    expect.objectContaining({ companyId: "c", cid: "M54", ntepWorkflow: {}, status: "Pendente" })
  );
  expect(find("[role=dialog]")).toBeNull();
});
it("vincula minutas e atualização de checklist ao registro aberto", async () => {
  m.update.mockRejectedValueOnce(Error("Offline"));
  await render(<Absences />);
  await click(/Gestão (NTEP|Nexo)/);
  expect(text(find('[aria-label="Relatorio_INSS_Pessoa exemplo.pdf"]'))).toContain(
    row.employeeName
  );
  expect(text(find('[aria-label="Contestacao_NTEP_Pessoa exemplo.pdf"]'))).toContain(row.cid);
  await click(find("[role=checkbox]"));
  expect(m.update).toHaveBeenCalledWith(
    "companies/c/legalExpertises/leave1",
    expect.objectContaining({ "ntepWorkflow.p1_1": false })
  );
  expect(m.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: expect.stringContaining("checklist") })
  );
});
it("exige confirmação de exclusão e discrimina falha de remoção", async () => {
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  m.remove.mockRejectedValueOnce(Error("Offline"));
  await render(<Absences />);
  const remove = by("", "tbody button");
  await click(remove);
  expect(m.remove).not.toHaveBeenCalled();
  await click(remove);
  await click(remove);
  expect(m.remove).toHaveBeenCalledWith("companies/c/legalExpertises/leave1");
  expect(m.toast.mock.calls.map(([msg]) => msg.title)).toEqual([
    "Não foi possível remover o registro",
    "Registro removido",
  ]);
});
it("formata o nome do resumo do ASO sem espaços", async () => {
  await render(
    <DownloadAsoButton patientData={{ patientName: "Pessoa  Teste", status: "pendente" }} />
  );
  expect(text(find('[aria-label="Resumo_ASO_Pessoa_Teste.pdf"]'))).toContain(
    "Baixar resumo de ASO"
  );
});
it("oferece nova consulta quando a carteira não está disponível", async () => {
  m.error = Error("offline");
  await render(<Absences />);
  const location = { reload: vi.fn() };
  vi.stubGlobal(
    "window",
    new Proxy(window, {
      get(target, key) {
        return key === "location" ? location : Reflect.get(target, key, target);
      },
    })
  );
  await click("Tentar novamente");
  expect(location.reload).toHaveBeenCalledOnce();
});
