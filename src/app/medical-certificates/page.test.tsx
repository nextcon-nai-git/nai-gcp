import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../tests/ui/harness";
const m = vi.hoisted(() => ({
  user: null as any,
  validate: vi.fn(),
  toast: vi.fn(),
  readerError: false,
  role: "DOCTOR",
  company: "a",
}));
vi.mock("@/firebase", () => ({
  useUser: () => ({ user: m.user, role: m.role }),
  useAuth: () => ({
    get currentUser() {
      return m.user;
    },
  }),
}));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: m.company }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/ai/flows/medical-certificate-validator-flow", () => ({
  validateMedicalCertificate: m.validate,
}));
import Page from "./page";
const analysis = {
  authenticity: "inconclusive",
  confidence: 0,
  extractedData: { patientName: "Paciente sintético" },
  redFlags: ["Imagem incompleta"],
  reasoning: "Revisão humana necessária",
};
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.user = { uid: "a", getIdToken: vi.fn().mockResolvedValue("token-a") };
  m.validate.mockReset().mockResolvedValue(analysis);
  m.toast.mockReset();
  m.readerError = false;
  m.role = "DOCTOR";
  m.company = "a";
  vi.stubGlobal(
    "FileReader",
    class {
      result = "data:application/pdf;base64,JVBERi0xLjcKJSVFT0Y=";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        if (m.readerError) this.onerror?.();
        else this.onload?.();
      }
    }
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function upload(
  file = new File(["%PDF-1.7\n%%EOF"], "atestado.pdf", { type: "application/pdf" })
) {
  const e = document.querySelector<HTMLInputElement>("#file-upload")!;
  Object.defineProperty(e, "files", { configurable: true, value: [file] });
  await act(async () => e.dispatchEvent(new Event("change", { bubbles: true })));
}
describe("medical certificate triage", () => {
  it("requires an account before reading or sending a document", async () => {
    m.user = null;
    await v.render(<Page />);
    expect(document.querySelector("#file-upload")).toBeNull();
    expect(m.validate).not.toHaveBeenCalled();
  });
  it.each(["text/plain", "image/svg+xml", "application/zip"])(
    "rejects unsupported %s without sending data",
    async (type) => {
      await v.render(<Page />);
      await upload(new File(["x"], "file", { type }));
      expect(m.validate).not.toHaveBeenCalled();
      expect(m.toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: "Formato inválido" })
      );
    }
  );
  it("rejects an empty document", async () => {
    await v.render(<Page />);
    await upload(new File([], "empty.pdf", { type: "application/pdf" }));
    expect(m.validate).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Arquivo vazio" }));
  });
  it("rejects oversized documents before reading", async () => {
    await v.render(<Page />);
    const f = new File(["x"], "large.pdf", { type: "application/pdf" });
    Object.defineProperty(f, "size", { value: 10 * 1024 * 1024 + 1 });
    await upload(f);
    expect(m.validate).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Arquivo acima de 10 MB" })
    );
  });
  it.each(["GUEST", "HR", "SCOPED_PROVIDER"])("blocks a %s before selection", async (role) => {
    m.role = role;
    await v.render(<Page />);
    expect(document.querySelector("#file-upload")).toBeNull();
    expect(m.validate).not.toHaveBeenCalled();
  });
  it.each([
    ["image/png", "PNG", [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]],
    ["image/jpeg", "JPEG", [255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0]],
    ["image/webp", "WebP", [82, 73, 70, 70, 30, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 32]],
  ] as const)(
    "checks a %s header locally and lets the user clear it",
    async (type, name, bytes) => {
      await v.render(<Page />);
      await upload(new File([new Uint8Array(bytes)], "exemplo", { type }));
      expect(v.container.textContent).toContain(name + " · " + bytes.length + " bytes");
      expect(v.button("Enviar para análise com IA").disabled).toBe(false);
      await v.click("Limpar");
      expect(v.container.textContent).not.toContain("exemplo");
      expect(m.user.getIdToken).not.toHaveBeenCalled();
      expect(m.validate).not.toHaveBeenCalled();
    }
  );
  it.each(["application/pdf", "image/png", "image/jpeg", "image/webp"])(
    "rejects a misleading %s header and drops the preceding file",
    async (type) => {
      await v.render(<Page />);
      await upload();
      await upload(new File(["RIFF....WAVEfmt "], "outro", { type }));
      expect(v.container.textContent).toContain("O conteúdo não corresponde");
      expect(v.container.textContent).not.toContain("atestado.pdf");
      expect(v.container.textContent).not.toContain("Enviar para análise com IA");
      expect(m.validate).not.toHaveBeenCalled();
    }
  );
  it("discards a slow header read when a new selection replaces it", async () => {
    await v.render(<Page />);
    const read = deferred<ArrayBuffer>();
    const older = new File(["abc"], "anterior.pdf", { type: "application/pdf" });
    vi.spyOn(older, "slice").mockReturnValue({ arrayBuffer: () => read.promise } as Blob);
    await upload(older);
    expect(v.button("Enviar para análise com IA").disabled).toBe(true);
    await upload();
    await act(async () => read.resolve(new ArrayBuffer(0)));
    expect(v.container.textContent).toContain("atestado.pdf");
    expect(m.toast).not.toHaveBeenCalled();
    expect(m.validate).not.toHaveBeenCalled();
  });
  it("clears a checked file after a company change, including a round trip", async () => {
    await v.render(<Page />);
    await upload();
    m.company = "b";
    await v.render(<Page />);
    m.company = "a";
    await v.render(<Page />);
    expect(v.container.textContent).not.toContain("atestado.pdf");
    expect(m.validate).not.toHaveBeenCalled();
  });
  it("checks drag and drop locally and rejects batches", async () => {
    await v.render(<Page />);
    const file = new File(["%PDF-1.7\n%%EOF"], "exemplo.pdf", { type: "application/pdf" });
    const drop = async (files: File[]) => {
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: { files } });
      await act(async () => {
        document.querySelector("#file-upload")!.dispatchEvent(event);
      });
    };
    await drop([file]);
    expect(v.container.textContent).toContain("exemplo.pdf");
    await drop([file, file]);
    expect(v.container.textContent).toContain("apenas um atestado");
    expect(m.validate).not.toHaveBeenCalled();
  });
  it("submits the original name and account credentials and shows uncertainty", async () => {
    await v.render(<Page />);
    await upload();
    expect(m.validate).not.toHaveBeenCalled();
    expect(m.user.getIdToken).not.toHaveBeenCalled();
    await v.click("Enviar para análise com IA");
    expect(m.validate).toHaveBeenCalledWith({
      fileDataUri: "data:application/pdf;base64,JVBERi0xLjcKJSVFT0Y=",
      fileName: "atestado.pdf",
      idToken: "token-a",
    });
    expect(v.container.textContent).toContain("Inconclusivo");
    expect(v.container.textContent).toContain("Paciente sintético");
    expect(v.container.textContent).toContain("Imagem incompleta");
  });
  it.each(["legitimate", "suspicious", "forged"])(
    "presents %s as triage rather than a confirmed fraud finding",
    async (authenticity) => {
      m.validate.mockResolvedValue({ ...analysis, authenticity, redFlags: [] });
      await v.render(<Page />);
      await upload();
      await v.click("Enviar para análise com IA");
      expect(
        m.toast.mock.calls
          .flat()
          .map((x) => JSON.stringify(x))
          .join(" ")
      ).not.toContain("Alerta de Fraude");
      if (authenticity === "legitimate")
        expect(v.container.textContent).toContain("Sem sinais aparentes de adulteração");
    }
  );
  it("reports a read error without starting analysis", async () => {
    m.readerError = true;
    await v.render(<Page />);
    await upload();
    await v.click("Enviar para análise com IA");
    expect(m.validate).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: expect.stringContaining("Não foi possível analisar") })
    );
  });
  it("blocks concurrent analyses and supports retry after failure", async () => {
    await v.render(<Page />);
    const p = deferred<any>();
    m.validate.mockReturnValueOnce(p.promise);
    await upload();
    await v.click("Enviar para análise com IA");
    expect(m.validate).toHaveBeenCalledOnce();
    await upload();
    expect(m.validate).toHaveBeenCalledOnce();
    await act(async () => p.reject(Error("Service unavailable")));
    await v.click("Enviar para análise com IA");
    expect(m.validate).toHaveBeenCalledTimes(2);
  });
  it("does not transmit credentials resolved after logout", async () => {
    const p = deferred<string>();
    m.user.getIdToken.mockReturnValueOnce(p.promise);
    await v.render(<Page />);
    await upload();
    await v.click("Enviar para análise com IA");
    m.user = null;
    await v.render(<Page />);
    await act(async () => p.resolve("old"));
    expect(m.validate).not.toHaveBeenCalled();
  });
  it("does not reveal a prior account's late medical result", async () => {
    await v.render(<Page />);
    const p = deferred<any>();
    m.validate.mockReturnValueOnce(p.promise);
    await upload();
    await v.click("Enviar para análise com IA");
    m.user = { uid: "b", getIdToken: vi.fn().mockResolvedValue("b") };
    await v.render(<Page />);
    await act(async () => p.resolve(analysis));
    expect(v.container.textContent).not.toContain("Paciente sintético");
    expect(m.toast).not.toHaveBeenCalled();
  });
  it.each(["suspicious", "forged", "inconclusive"])(
    "offers human review without implying a payment decision for %s",
    async (authenticity) => {
      m.validate.mockResolvedValue({ ...analysis, authenticity });
      await v.render(<Page />);
      await upload();
      await v.click("Enviar para análise com IA");
      expect(m.validate).toHaveBeenCalledOnce();
      expect(v.container.textContent).toContain("Revisão humana necessária");
      expect(v.container.textContent).toContain("Esta tela não altera pagamentos");
      expect(v.container.textContent).not.toContain("Bloquear Pagamento");
      await v.click("Nova Análise");
      expect(v.container.textContent).toContain("Aguardando Documento");
    }
  );
});
