import { expect, it, vi } from "vitest";
import { by, find, text, change, click, render } from "./modules-dom";
import Inspection from "../app/field-inspection/page";
const m = vi.hoisted(() => ({
  user: { uid: "user" },
  activeClientId: "c",
  authorizedCompanies: ["c"],
  data: [{ id: "c", name: "Empresa teste", active: true }],
  toast: vi.fn(),
  readDraft: vi.fn(),
  saveDraft: vi.fn(),
  analyze: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => m, useFirestore: () => ({}) }));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => m }));
vi.mock("../hooks/use-company-directory", () => ({ useCompanyDirectory: () => m }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));
vi.mock("../lib/auth/action-token", () => ({ getActionIdToken: async () => "test" }));
vi.mock("../lib/offline-storage", () => ({ offlineStorage: m }));
vi.mock("../ai/flows/field-inspection-flow", () => ({ analyzeFieldInspectionPhoto: m.analyze }));
it("restaura a foto local, expande o plano e prepara o compartilhamento apenas a pedido", async () => {
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  vi.stubGlobal("navigator", {
    onLine: true,
    userAgent: "Android",
    serviceWorker: { register: vi.fn().mockResolvedValue({}) },
  });
  vi.stubGlobal(
    "Image",
    class {
      width = 38;
      height = 24;
      set src(value) {
        if (value) this.onload();
      }
    }
  );
  const image = "data:image/jpeg;base64,c21hbGw=";
  m.readDraft.mockResolvedValueOnce({
    location: "Pátio",
    notes: "Exemplo",
    image,
    gps: { latitude: -20, longitude: -40, accuracy: 4 },
  });
  m.saveDraft.mockRejectedValueOnce(Error("offline"));
  m.analyze.mockResolvedValueOnce({
    overallSafetyStatus: "ATENCAO",
    safetyIndex: 50,
    locationDetected: "Pátio",
    inspectionDate: "2026-10-01",
    executiveSummary: "Revisar",
    findings: [
      {
        id: "f",
        title: "Risco de teste",
        description: "Exemplo",
        severity: "GRAVE",
        applicableStandard: "Norma teste",
        actionPlan: { what: "Repor a proteção", when: "Hoje", who: "Equipe" },
      },
    ],
  });
  await render(<Inspection />);
  expect(text()).toContain("não salvou o rascunho");
  await click("Nova Foto");
  await click(/Auditar Imagem/);
  expect(m.analyze.mock.calls[0][0]).toMatchObject({
    imageBase64: image,
    devicePlatform: "Android",
    location: "Pátio",
  });
  expect(opened).not.toHaveBeenCalled();
  await click(by("Risco de teste", "h4"));
  expect(text()).not.toContain("Repor a proteção");
  await click(by("Risco de teste", "h4"));
  expect(text()).toContain("Repor a proteção");
  await click("Compartilhar no WhatsApp");
  const [url, target, options] = opened.mock.calls[0];
  expect([target, options]).toEqual(["_blank", "noopener,noreferrer"]);
  const message = new URL(url).searchParams.get("text");
  for (const keyword of [
    "Empresa teste",
    "Android",
    "-20.00000",
    "Risco de teste",
    "Repor a proteção",
    "Hoje",
    "Equipe",
  ])
    expect(message).toContain(keyword);
});
it("comunica falhas do rascunho, GPS e leitura da câmera sem iniciar análise", async () => {
  vi.stubGlobal("navigator", { onLine: true, userAgent: "iPhone" });
  m.readDraft.mockRejectedValueOnce(Error("sem acesso"));
  m.analyze.mockClear();
  vi.stubGlobal(
    "FileReader",
    class {
      readAsDataURL() {
        this.onload();
      }
    }
  );
  await render(<Inspection />);
  expect(text()).toContain("Não foi possível abrir");
  await click(/Obter GPS/);
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "GPS Indisponível" }));
  await click("Abrir Câmera do Celular");
  await click("Galeria de Fotos");
  await change(find("[type=file]"), new File(["test"], "mock.jpg", { type: "image/jpeg" }));
  expect(text()).toContain("Não foi possível preparar a foto");
  expect(m.analyze).not.toHaveBeenCalled();
});
