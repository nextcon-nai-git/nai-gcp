import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  user: null as any,
  scope: "a",
  analyze: vi.fn(),
  token: vi.fn(),
  save: vi.fn(),
  toast: vi.fn(),
  geo: vi.fn(),
  draft: vi.fn(),
  saveDraft: vi.fn(),
  decode: "ready",
  images: [] as any[],
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: m.user }), useFirestore: () => ({}) }));
vi.mock("@/contexts/sgi-context", () => ({
  useSgi: () => ({
    activeClientId: m.scope,
    authorizedCompanies: [m.scope],
    canBrowseAllCompanies: false,
  }),
}));
vi.mock("@/hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({
    data: [
      { id: "a", name: "Empresa sintética A" },
      { id: "b", name: "Empresa sintética B" },
    ],
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));
vi.mock("@/lib/offline-storage", () => ({
  offlineStorage: { addItem: m.save, readDraft: m.draft, saveDraft: m.saveDraft },
}));
vi.mock("@/ai/flows/field-inspection-flow", () => ({ analyzeFieldInspectionPhoto: m.analyze }));
import Page from "./page";
const report = {
  overallSafetyStatus: "ATENCAO",
  safetyIndex: 30,
  inspectionDate: "2026-10-18",
  locationDetected: "Área sintética",
  executiveSummary: "Conferir proteção",
  findings: [
    {
      id: "risk-1",
      severity: "ALTO",
      title: "Risco sintético",
      applicableStandard: "Referência de teste",
      description: "Conferir evidência",
      actionPlan: {
        what: "Corrigir proteção",
        why: "Risco observado",
        where: "Área sintética",
        when: "Após revisão",
        who: "Responsável técnico",
        how: "Conferir no local",
        howMuch: "A estimar",
      },
    },
  ],
};
let v: ReturnType<typeof ui>;
beforeEach(() => {
  localStorage.clear();
  v = ui();
  m.user = { uid: "user-a" };
  m.scope = "a";
  m.analyze.mockReset().mockResolvedValue(report);
  m.token.mockReset().mockResolvedValue("token-a");
  m.save.mockReset();
  m.toast.mockReset();
  m.geo.mockReset();
  m.draft.mockReset().mockResolvedValue(null);
  m.saveDraft.mockReset().mockResolvedValue(undefined);
  m.decode = "ready";
  m.images = [];
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: m.geo },
  });
  vi.stubGlobal(
    "FileReader",
    class {
      result = "data:image/jpeg;base64,dGVzdA==";
      onload: (() => void) | null = null;
      readAsDataURL() {
        this.onload?.();
      }
    }
  );
  vi.stubGlobal(
    "Image",
    class {
      width = 2400;
      height = 1200;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        m.images.push(this);
      }
      set src(_v: string) {
        if (m.decode === "pending") return;
        if (m.decode === "failed") {
          this.onerror?.();
          return;
        }
        this.onload?.();
      }
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/jpeg;base64,c21hbGw="
  );
  vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function prepare() {
  await v.render(<Page />);
  await v.input('input[placeholder="Ex: Torre 2 - Andaime Fachada Norte"]', "Área de teste");
  await v.input(
    'input[placeholder="Ex: Colaboradores da empreiteira de pintura sem trava-quedas..."]',
    "Observação sintética"
  );
}
async function picture(file = new File(["image"], "foto.jpg", { type: "image/jpeg" })) {
  const el = v.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(el, "files", { configurable: true, value: [file] });
  await act(async () => el.dispatchEvent(new Event("change", { bubbles: true })));
}
describe("field inspection boundaries", () => {
  it("starts without an invented workplace and requires a specific company", async () => {
    m.scope = "all";
    await v.render(<Page />);
    expect(
      v.container.querySelector<HTMLInputElement>(
        'input[placeholder="Ex: Torre 2 - Andaime Fachada Norte"]'
      )!.value
    ).toBe("");
    expect(v.button("Auditar Imagem").disabled).toBe(true);
  });
  it("submits the current company and keeps local data scoped by account and company", async () => {
    await prepare();
    await v.click("Auditar Imagem");
    expect(m.analyze).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: "Empresa sintética A",
        notes: "Observação sintética",
        location: "Área de teste",
      }),
      "token-a"
    );
    expect(m.save).toHaveBeenCalledWith(
      "FIELD_INSPECTION",
      expect.objectContaining({ companyName: "Empresa sintética A" }),
      { userId: "user-a", companyId: "a" }
    );
    expect(v.container.textContent).toContain("Risco sintético");
  });
  it("does not run a second analysis while one is pending", async () => {
    await prepare();
    const p = deferred<any>();
    m.analyze.mockReturnValueOnce(p.promise);
    await v.click("Auditar Imagem");
    expect(v.button("Analisando").disabled).toBe(true);
    await act(async () => p.resolve(report));
    expect(m.analyze).toHaveBeenCalledOnce();
  });
  it("does not display or store the former company's late analysis", async () => {
    await prepare();
    const p = deferred<any>();
    m.analyze.mockReturnValueOnce(p.promise);
    await v.click("Auditar Imagem");
    m.scope = "b";
    await v.render(<Page />);
    await act(async () => p.resolve(report));
    expect(v.container.textContent).not.toContain("Risco sintético");
    expect(m.save).not.toHaveBeenCalled();
  });
  it("does not transmit after credentials resolve following logout", async () => {
    await prepare();
    const p = deferred<string>();
    m.token.mockReturnValueOnce(p.promise);
    await v.click("Auditar Imagem");
    m.user = null;
    await v.render(<Page />);
    await act(async () => p.resolve("old"));
    expect(m.analyze).not.toHaveBeenCalled();
  });
  it("retains an analysis if its device-only copy fails, without claiming persistence", async () => {
    await prepare();
    m.save.mockImplementation(() => {
      throw Error("quota");
    });
    await v.click("Auditar Imagem");
    expect(v.container.textContent).toContain("Risco sintético");
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Análise concluída; cópia local não salva" })
    );
  });
  it("surfaces a service failure and leaves the form ready for retry", async () => {
    await prepare();
    m.analyze.mockRejectedValueOnce(Error("Indisponível"));
    await v.click("Auditar Imagem");
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Erro na vistoria", description: "Indisponível" })
    );
    expect(v.button("Auditar Imagem").disabled).toBe(false);
  });
  it("reads and compresses supported images and removes their preview", async () => {
    await prepare();
    await picture();
    expect(v.container.querySelector("img")!.src).toContain("c21hbGw=");
    await v.click("Remover");
    expect(v.container.querySelector("img")).toBeNull();
  });
  it("rejects unsupported and empty photos before preview", async () => {
    await prepare();
    await picture(new File(["x"], "x.svg", { type: "image/svg+xml" }));
    expect(v.container.querySelector("img")).toBeNull();
    await picture(new File([], "empty.jpg", { type: "image/jpeg" }));
    expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Foto inválida" }));
  });
  it("blocks analysis after a rejected replacement even when notes are filled", async () => {
    await prepare();
    await picture();
    await picture(new File(["invalid"], "bad.txt", { type: "text/plain" }));
    expect(v.container.querySelector("img")).toBeNull();
    expect(v.button("Auditar Imagem").disabled).toBe(true);
    await v.click("Auditar Imagem");
    expect(m.analyze).not.toHaveBeenCalled();
    await picture();
    expect(v.button("Auditar Imagem").disabled).toBe(false);
  });
  it("discards a late photo analysis after its image was rejected or replaced", async () => {
    await prepare();
    await picture();
    const pending = deferred<any>();
    m.analyze.mockReturnValueOnce(pending.promise);
    await v.click("Auditar Imagem");
    await picture(new File(["bad"], "bad.txt", { type: "text/plain" }));
    await act(async () => pending.resolve(report));
    expect(v.container.textContent).not.toContain("Risco sintético");
    expect(m.save).not.toHaveBeenCalled();
  });
  it("advertises the accepted photo formats and explains native mobile conversion", async () => {
    await prepare();
    for (const input of v.container.querySelectorAll('input[type="file"]')) {
      expect(input.getAttribute("accept")).toBe("image/png,image/jpeg,image/webp");
    }
    expect(v.container.textContent).toContain("HEIC/HEIF");
    await picture(new File(["native"], "photo.heic", { type: "image/heic" }));
    expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Foto inválida" }));
    expect(v.container.querySelector("img")).toBeNull();
  });
  it("includes GPS only after a successful device callback", async () => {
    await prepare();
    await v.click("Obter GPS");
    await act(async () =>
      m.geo.mock.calls[0][0]({ coords: { latitude: -20, longitude: -40, accuracy: 6.5 } })
    );
    await v.click("Auditar Imagem");
    expect(m.analyze.mock.calls[0][0].gpsCoordinates).toEqual({
      latitude: -20,
      longitude: -40,
      accuracy: 7,
    });
  });
  it("handles denied geolocation without inventing coordinates", async () => {
    await prepare();
    await v.click("Obter GPS");
    await act(async () => m.geo.mock.calls[0][1](Error("denied")));
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Permissão de GPS" })
    );
    await v.click("Auditar Imagem");
    expect(m.analyze.mock.calls[0][0].gpsCoordinates).toBeUndefined();
  });
});

it("descarta a análise se o GPS mudar enquanto o relatório está sendo preparado", async () => {
  await prepare();
  const response = deferred<any>();
  m.analyze.mockReturnValueOnce(response.promise);
  await v.click("Auditar Imagem");
  await v.click("Obter GPS");
  await act(async () =>
    m.geo.mock.calls[0][0]({ coords: { latitude: -19, longitude: -42, accuracy: 5 } })
  );
  await act(async () => response.resolve(report));
  expect(m.save).not.toHaveBeenCalled();
  expect(v.container.textContent).not.toContain("Risco sintético");
});

describe("prévia local da inspeção", () => {
  it("mostra os dados da vistoria e só envia a prévia após a ação explícita", async () => {
    await prepare();
    await picture();
    const preview = v.container.querySelector('[aria-label="Prévia da vistoria"]')!;
    expect(preview.textContent).toContain("Empresa sintética A");
    expect(preview.textContent).toContain("Área de teste");
    expect(preview.textContent).toContain("Observação sintética");
    expect(preview.textContent).toContain("Sem coordenadas de GPS");
    expect(m.geo).not.toHaveBeenCalled();
    expect(m.token).not.toHaveBeenCalled();
    expect(m.analyze).not.toHaveBeenCalled();
    await v.click("Auditar Imagem");
    expect(m.analyze.mock.calls[0][0].imageBase64).toBe("data:image/jpeg;base64,c21hbGw=");
    expect(m.analyze.mock.calls[0][0].gpsCoordinates).toBeUndefined();
  });

  it("permite a prévia global sem salvar rascunho ou habilitar análise", async () => {
    m.scope = "all";
    await prepare();
    await picture();
    expect(v.container.textContent).toContain("Selecione uma empresa para analisar.");
    expect(v.button("Auditar Imagem").disabled).toBe(true);
    expect(m.saveDraft).not.toHaveBeenCalled();
    expect(m.geo).not.toHaveBeenCalled();
    expect(m.analyze).not.toHaveBeenCalled();
  });

  it("recusa uma foto ilegível e permite descartar a seleção sem perder as notas", async () => {
    await prepare();
    m.decode = "failed";
    await picture(new File(["corrompida"], "imagem.jpg", { type: "image/jpeg" }));
    expect(v.container.querySelector("img")).toBeNull();
    expect(v.container.querySelector('[role="alert"]')?.textContent).toContain("preparar a foto");
    expect(v.button("Auditar Imagem").disabled).toBe(true);
    expect(m.geo).not.toHaveBeenCalled();
    await v.click("Descartar foto");
    expect(v.button("Auditar Imagem").disabled).toBe(false);
    expect(m.saveDraft).toHaveBeenLastCalledWith(
      { userId: "user-a", companyId: "a" },
      expect.objectContaining({ image: null, notes: "Observação sintética" })
    );
  });

  it("não usa o original se a conversão em JPEG não estiver disponível", async () => {
    await prepare();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);
    await picture();
    expect(v.container.querySelector("img")).toBeNull();
    expect(v.button("Auditar Imagem").disabled).toBe(true);
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockReturnValueOnce("data:,");
    await picture();
    expect(v.container.querySelector("img")).toBeNull();
    expect(m.analyze).not.toHaveBeenCalled();
  });

  it("permite nova seleção depois de erro na leitura", async () => {
    await prepare();
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementationOnce(function (
      this: FileReader
    ) {
      this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
    });
    await picture();
    expect(v.button("Auditar Imagem").disabled).toBe(true);
    await picture();
    expect(v.container.querySelector("img")?.src).toContain("c21hbGw=");
  });

  it("bloqueia o envio durante a leitura e descarta uma resposta tardia", async () => {
    await prepare();
    m.decode = "pending";
    await picture();
    expect(v.button("Auditar Imagem").disabled).toBe(true);
    await v.click("Auditar Imagem");
    expect(m.analyze).not.toHaveBeenCalled();
    await v.click("Descartar foto");
    await act(async () => m.images[0].onload());
    expect(v.container.querySelector("img")).toBeNull();
    expect(v.button("Auditar Imagem").disabled).toBe(false);
  });

  it("descarta a foto e a resposta do GPS ao remover a imagem", async () => {
    await prepare();
    await picture();
    await v.click("Obter GPS");
    await v.click("Remover");
    await act(async () =>
      m.geo.mock.calls[0][0]({ coords: { latitude: -20, longitude: -40, accuracy: 8 } })
    );
    await v.click("Auditar Imagem");
    expect(m.analyze.mock.calls[0][0].gpsCoordinates).toBeUndefined();
    expect(m.analyze.mock.calls[0][0].imageBase64).toBeUndefined();
  });

  it("remove a prévia ao trocar de empresa ou conta e ignora um arquivo atrasado", async () => {
    await prepare();
    await picture();
    m.scope = "b";
    await v.render(<Page />);
    expect(v.container.querySelector("img")).toBeNull();
    await picture();
    expect(v.container.textContent).toContain("Empresa sintética B");
    m.decode = "pending";
    await picture();
    m.user = { uid: "user-b" };
    await v.render(<Page />);
    await act(async () => m.images[2].onload());
    expect(v.container.querySelector("img")).toBeNull();
    expect(m.saveDraft).toHaveBeenLastCalledWith(
      { userId: "user-b", companyId: "b" },
      expect.objectContaining({ image: null })
    );
  });

  it("bloqueia foto inválida no rascunho sem carregar recurso externo ou apagar as notas", async () => {
    m.draft.mockResolvedValueOnce({
      location: "Local",
      notes: "Nota",
      gps: null,
      image: "https://example.invalid/foto.jpg",
    });
    await v.render(<Page />);
    expect(m.images).toHaveLength(0);
    expect(v.container.querySelector("img")).toBeNull();
    expect(v.button("Auditar Imagem").disabled).toBe(true);
    expect(m.saveDraft).not.toHaveBeenCalled();
    await v.click("Descartar foto");
    expect(m.saveDraft).toHaveBeenLastCalledWith(
      { userId: "user-a", companyId: "a" },
      expect.objectContaining({ location: "Local", notes: "Nota", image: null })
    );
  });
});
