import React, { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import { ClientDocuments } from "../components/clients/client-documents";
import { PlatformFeedback } from "../components/feedback/platform-feedback";
import { GrupoAvpSheetSyncModal } from "../components/clients/grupo-avp-sheet-sync-modal";

const m = vi.hoisted(() => ({
  user: { uid: "local", getIdToken: async () => "local" },
  toast: vi.fn(),
  write: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => m,
  useAuth: () => ({ currentUser: m.user }),
  useFirestore: () => ({}),
  useMemoFirebase: (fn) => fn(),
  useDoc: () => ({ data: { id: m.user.uid, companyId: "nextcon" } }),
}));
vi.mock("firebase/firestore", () => ({ doc: vi.fn(), collection: vi.fn(), addDoc: m.write }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));

// A custom control can signal aria-disabled while forwarding an activation.
// Check the handlers' independent validation without changing the real button.
vi.mock("../components/ui/button", async (original) => {
  const actual = await original();
  const Button = React.forwardRef(function AccessibleButton({ disabled, ...props }, ref) {
    return <actual.Button {...props} ref={ref} aria-disabled={disabled} />;
  });
  return { ...actual, Button };
});

let v;
beforeEach(() => {
  v = ui();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(async () => {
  await v.cleanup();
  localStorage.removeItem("nai_grupo_avp_sheet_sync_config:local");
  vi.unstubAllGlobals();
});
async function activate(label) {
  expect(v.button(label).getAttribute("aria-disabled")).toBe("true");
  await v.click(label);
}
it("does not create document cards without the source PDF", async () => {
  fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ documents: [] }) });
  await v.render(<ClientDocuments companyId="client" />);
  await activate("Salvar documento e criar cards");
  expect(document.body.textContent).toContain("Selecione o PDF original.");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].method).toBeUndefined();
});
it("does not persist feedback without a rating", async () => {
  await v.render(<PlatformFeedback />);
  await v.click("Enviar feedback");
  await activate("Enviar Feedback");
  expect(m.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Avaliação Obrigatória", variant: "destructive" })
  );
  expect(m.write).not.toHaveBeenCalled();
});
it("does not process a whitespace-only paste or update the queue", async () => {
  const apply = vi.fn();
  await v.render(
    <GrupoAvpSheetSyncModal open currentAsos={[]} onApplyUpdate={apply} onOpenChange={vi.fn()} />
  );
  await act(async () => {
    v.button("Importação de Arquivo").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  await v.input("textarea", "  \n  ");
  await activate("Processar Texto Colado");
  expect(m.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Nenhum Texto Informado", variant: "destructive" })
  );
  expect(apply).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
