import { act } from "react";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { find, all, by, text, change, click, submit, render, json } from "./modules-dom";
import { MonthlyTimesheet } from "../components/time-tracking/monthly-timesheet";
import { EmployeeCreateDialog } from "../components/employees/employee-create-dialog";
import { EmployeeEditDialog } from "../components/employees/employee-edit-dialog";
import { PgrAgentReview } from "../components/pgr-agent-review";
import { ProspectImport } from "../components/commercial/prospect-import";
import { PlatformFeedback } from "../components/feedback/platform-feedback";
const ctx = vi.hoisted(() => ({
  db: {},
  user: { uid: "op" },
  toast: vi.fn(),
  write: vi.fn(),
  entries: [],
}));
vi.mock("../firebase", () => ({
  useUser: () => ctx,
  useFirestore: () => ctx.db,
  useMemoFirebase: (f) => f(),
  useDoc: () => ({ data: { name: "Operador" } }),
  useCollection: () => ({ data: ctx.entries }),
}));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ctx }));
vi.mock("../lib/pgr-request-headers", () => ({
  pgrRequestHeaders: async () => ({ Authorization: "Bearer mock" }),
}));
vi.mock("firebase/firestore", () => ({
  doc: () => "document",
  collection: () => "collection",
  where: vi.fn(),
  query: () => "query",
  runTransaction: ctx.write,
  serverTimestamp: vi.fn(),
  updateDoc: ctx.write,
  addDoc: ctx.write,
}));
it("deixa as referências de ponto opcionais e preserva marcações não identificadas", async () => {
  ctx.entries = [
    {
      id: "p1",
      date: "2026-01-02",
      type: "entrada",
      time: "09:00",
      timestamp: "2026-01-02T12:00:00Z",
    },
    {
      id: "p2",
      date: "2026-01-02",
      type: "extra",
      time: "11:00",
      timestamp: "2026-01-02T14:00:00Z",
    },
  ];
  const view = (
    <MonthlyTimesheet
      employee={{ name: "Exemplo", id: "emp" }}
      employeePath="nxc_employees"
      rosterReady
    />
  );
  expect(renderToString(view)).not.toContain('class="clt-timesheet-print"');
  await render(view);
  await change("[type=month]", "2026-01");
  expect(text()).toContain("Outra marcação: extra 11:00");
  const toggle = find("[type=checkbox]");
  expect(toggle.checked).toBe(false);
  await click(toggle);
  expect(toggle.checked).toBe(true);
  expect(text()).toContain("ID: p1");
});
it("permite dispensar a criação e recusa atualização sem unidade específica", async () => {
  const onOpenChange = vi.fn(),
    onClose = vi.fn();
  await render(
    <EmployeeCreateDialog
      open
      db={ctx.db}
      companies={[]}
      selectedCompany=""
      onOpenChange={onOpenChange}
    />
  );
  await click("Cancelar");
  await click("Close");
  expect(onOpenChange.mock.calls).toEqual([[false], [false]]);
  await render(
    <EmployeeEditDialog
      employee={{ id: "id", name: "Exemplo", jobTitle: "Teste", companyId: "all" }}
      canEdit
      db={ctx.db}
      onClose={onClose}
    />
  );
  await submit();
  expect(text()).toContain("vinculado a uma unidade autorizada");
  await click("Close");
  expect(onClose).toHaveBeenCalled();
  expect(ctx.write).not.toHaveBeenCalled();
});
it("troca o erro de leitura pelas evidências do documento atual", async () => {
  fetch.mockResolvedValueOnce(json({ error: "Fora da carteira" }, 403)).mockResolvedValueOnce(
    json({
      review: {
        resumo: "Resumo",
        achados: [{ descricao: "Achado", evidencia: "Página 1" }],
        checklist: ["Confirmar"],
        encaminhamentos: ["Revisar"],
      },
    })
  );
  await render(<PgrAgentReview companyId="c" cardId="a" role="tecnico_seguranca" />);
  expect(text()).toContain("Fora da carteira");
  await render(<PgrAgentReview companyId="c" cardId="b" role="tecnico_seguranca" />);
  expect(text()).toMatch(/Achado.*Página 1.*Confirmar.*Revisar/);
  expect(text()).not.toContain("Fora da carteira");
});
it("ignora uma empresa do CSV já presente no funil mesmo com grafia acentuada", async () => {
  await render(<ProspectImport ready tasks={[{ companyName: "Clinica Exemplo" }]} />);
  await click(/Importar prospecções/);
  const csv =
    "Situação para o NAI;Empresa ou unidade;Histórico do contato;Evidências\nProspecção;Clínica Exemplo;Ligação;Retorno";
  await change("[type=file]", { text: async () => csv });
  expect(text()).toContain("0 criadas, 1 já registradas");
  expect(ctx.write).not.toHaveBeenCalled();
});
it("mantém nota e foco sincronizados na navegação da direita para a esquerda", async () => {
  await render(<PlatformFeedback />);
  await click(find('[aria-label="Enviar feedback"]'));
  expect(by("Enviar Feedback").disabled).toBe(true);
  const radios = all("[role=radio]");
  find("[role=radiogroup]").setAttribute("dir", "rtl");
  await act(async () => {
    for (const type of ["mouseover", "mouseout"])
      radios[0].dispatchEvent(new MouseEvent(type, { bubbles: true }));
    radios[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })
    );
  });
  expect(radios[4].getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(radios[4]);
});
