import React, { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { ui, deferred } from "../../../../tests/ui/harness";
import Page from "./page";

const m = vi.hoisted(() => ({
  auth: {
    role: "ADMIN",
    companyId: "nextcon",
    tenantId: "",
    user: { uid: "staff" },
    isUserLoading: false,
    userError: null,
  },
  client: "all",
  token: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => m.auth }));
vi.mock("@/contexts/sgi-context", () => ({ useSgi: () => ({ activeClientId: m.client }) }));
vi.mock("@/lib/auth/action-token", () => ({ getActionIdToken: m.token }));

const data = [
  {
    section: "Regularização",
    title: "CNES",
    page: 2,
    blocks: [
      "## Serviço 113",
      "**Plano** individual e medicamentos",
      [
        ["Serviço", "Tipo"],
        ["001", "Assistência"],
      ],
    ],
    sources: [{ label: "Norma", url: "https://www.gov.br/" }],
  },
  {
    section: "Protocolos",
    title: "Medicamentos",
    page: 11,
    blocks: ["Conferir a prescrição médica"],
    sources: [],
  },
  { section: "Protocolos", title: "Higiene", page: 12, blocks: ["Mãos"], sources: [] },
];
const guide = () => ({ ok: true, json: async () => data });
const missing = (canInitialize: boolean) => ({
  ok: false,
  status: 404,
  json: async () => ({ canInitialize, error: "detalhe interno" }),
});
const names = [
  "NXC_Home_Care_Editaveis.zip",
  "NXC_Indicadores_RDC917.xlsx",
  "guia.json",
  "NXC_Home_Care_RDC917.pdf",
];
async function selectFiles(filenames: string[] = names) {
  const input = v.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.multiple).toBe(true);
  Object.defineProperty(input, "files", {
    configurable: true,
    value: filenames.map((name) => new File(["teste"], name)),
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  m.client = "all";
  Object.assign(m.auth, {
    role: "ADMIN",
    companyId: "nextcon",
    tenantId: "",
    user: { uid: "staff" },
    isUserLoading: false,
    userError: null,
  });
  vi.stubGlobal("fetch", m.fetch.mockReset().mockImplementation(guide));
  m.token.mockReset().mockResolvedValue("test-token");
});
afterEach(async () => {
  await v.cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Área interna de atenção domiciliar", () => {
  it.each([
    { role: "SCOPED_PROVIDER" },
    { role: "ADMIN", tenantId: "tenant" },
    { role: "OPERATIONS", companyId: "tenant" },
    { user: null },
    { isUserLoading: true },
    { userError: new Error() },
  ])("protege o guia antes do carregamento (%j)", async (profile) => {
    Object.assign(m.auth, profile);
    await v.render(<Page />);
    expect(m.token).not.toHaveBeenCalled();
    expect(v.container.querySelector("article")).toBeNull();
  });
  it("usa a sessão atual e encontra um formulário ou protocolo pelo conteúdo", async () => {
    m.auth.role = "OPERATIONS";
    await v.render(<Page />);
    expect(m.token).toHaveBeenCalledWith("staff");
    expect(m.fetch).toHaveBeenCalledWith(
      "/api/providers/home-care?file=guia",
      expect.objectContaining({
        headers: { Authorization: "Bearer test-token" },
        cache: "no-store",
      })
    );
    expect(v.container.querySelector("article td")?.textContent).toBe("001");
    expect(v.container.querySelector("article strong")?.textContent).toBe("Plano");
    expect(v.container.querySelector("article a")?.textContent).toBe("Norma");
    await v.input('input[type="search"]', "Medicamentos");
    expect(v.container.querySelector("article h2")?.textContent).toBe("Medicamentos");
    await v.input('input[type="search"]', "prescricao medica");
    expect(v.container.querySelector("article h2")?.textContent).toBe("Medicamentos");
    await v.input('input[type="search"]', "inexistente");
    await v.click("Limpar busca");
    await v.click("Protocolos");
    await v.click("Higiene");
    expect(v.container.querySelector("article")?.textContent).toContain("Mãos");
    await v.input("select", "11");
    expect(v.container.querySelector("article")?.textContent).toContain("Conferir");
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await v.click("Imprimir");
    expect(print).toHaveBeenCalledOnce();
    await v.click("Indicadores");
    await v.input('[name="total"]', "9");
    await v.click("Documentos");
    await v.click("Indicadores");
    expect(v.container.querySelector<HTMLInputElement>('[name="total"]')?.value).toBe("9");
    m.client = "other";
    await v.render(<Page />);
    expect(v.container.querySelector<HTMLInputElement>('[name="total"]')?.value).toBe("");
    m.client = "unauthorized";
    await v.render(<Page />);
    expect(v.container.textContent).not.toContain("Medicamentos");
  });
  it("recupera uma consulta indisponível e protege erros de download", async () => {
    m.fetch
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
    await v.render(<Page />);
    await v.click("Tentar novamente");
    await v.click("Tentar novamente");
    m.fetch.mockRejectedValueOnce(new Error("detalhe interno"));
    await v.click("Modelos editáveis");
    expect(v.container.textContent).toContain("Falha ao baixar");
    expect(v.container.textContent).not.toContain("detalhe interno");
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const revoke = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: () => "blob:test", revokeObjectURL: revoke });
    vi.useFakeTimers();
    m.fetch.mockResolvedValueOnce({ ok: true, blob: async () => new Blob(["ok"]) });
    await v.click("Guia completo");
    expect((anchor.mock.instances[0] as HTMLAnchorElement).download).toBe(
      "NXC_Home_Care_RDC917.pdf"
    );
    expect(v.container.textContent).not.toContain("Falha ao baixar");
    vi.advanceTimersByTime(30000);
    expect(revoke).toHaveBeenCalledWith("blob:test");
  });
  it("descarta um download iniciado com outra sessão", async () => {
    await v.render(<Page />);
    const request = deferred<Response>();
    m.fetch.mockReturnValueOnce(request.promise);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await v.click("Planilha semestral");
    expect(v.button("Baixando").disabled).toBe(true);
    m.auth.user.uid = "new";
    await v.render(<Page />);
    await act(async () => request.resolve(new Response("exemplo")));
    expect(click).not.toHaveBeenCalled();
  });
  it.each([
    ["OPERATIONS", true],
    ["ADMIN", false],
    ["SUPER_ADMIN", false],
  ] as const)(
    "oculta a importação sem permissão local e remota (%s, %s)",
    async (role, allowed) => {
      m.auth.role = role;
      m.fetch.mockResolvedValueOnce(missing(allowed));
      await v.render(<Page />);
      expect(v.container.textContent).toContain("aguarda importação");
      expect(v.container.textContent).not.toContain("detalhe interno");
      expect(v.container.querySelector('input[type="file"]')).toBeNull();
      await v.click("Tentar novamente");
      expect(v.container.querySelector("article")).not.toBeNull();
    }
  );
  it.each(["ADMIN", "SUPER_ADMIN"])(
    "importa o pacote privado e recarrega o guia (%s)",
    async (role) => {
      m.auth.role = role;
      m.fetch.mockResolvedValueOnce(missing(true)).mockResolvedValueOnce({ ok: true, status: 200 });
      await v.render(<Page />);
      const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
      await v.click("Importar pacote privado");
      expect(click).toHaveBeenCalledOnce();
      await selectFiles([]);
      await selectFiles(names.slice(1));
      expect(v.container.textContent).toContain("Selecione os quatro arquivos");
      await selectFiles([...names.slice(1), names[1]]);
      expect(m.fetch).toHaveBeenCalledTimes(1);
      await selectFiles();
      expect(m.fetch).toHaveBeenCalledTimes(3);
      expect(m.fetch).toHaveBeenNthCalledWith(
        2,
        "/api/providers/home-care",
        expect.objectContaining({
          method: "POST",
          headers: { Authorization: "Bearer test-token" },
          cache: "no-store",
          body: expect.any(FormData),
        })
      );
      const body = m.fetch.mock.calls[1][1].body as FormData;
      expect([...body.keys()]).toEqual(names.map(() => "files"));
      expect(body.getAll("files").map((file) => (file as File).name)).toEqual(names);
      expect(m.token.mock.calls).toEqual([["staff"], ["staff"], ["staff"]]);
      expect(m.fetch.mock.calls[2][0]).toBe("/api/providers/home-care?file=guia");
      expect(v.container.querySelector("article h2")?.textContent).toBe("CNES");
      expect(v.container.querySelector('input[type="file"]')).toBeNull();
    }
  );
  it("envia o ZIP privado em uma etapa e só libera a consulta após reler o guia", async () => {
    m.fetch.mockResolvedValueOnce(missing(true)).mockResolvedValueOnce({ ok: true });
    await v.render(<Page />);
    expect(v.container.textContent).toContain("NAI_Importacao_Privada_RDC917.zip");
    await selectFiles(["guia.json"]);
    await selectFiles(["NXC_Home_Care_Editaveis.zip"]);
    expect(m.fetch).toHaveBeenCalledTimes(1);
    await selectFiles(["NAI_Importacao_Privada_RDC917 (1).ZIP"]);
    const body = m.fetch.mock.calls[1][1].body as FormData;
    expect(body.getAll("files").map((f) => (f as File).name)).toEqual([
      "NAI_Importacao_Privada_RDC917 (1).ZIP",
    ]);
    expect(m.fetch.mock.calls[2][0]).toBe("/api/providers/home-care?file=guia");
    expect(v.container.querySelector("article h2")?.textContent).toBe("CNES");
  });

  it("permite nova tentativa sem expor erros internos ou duplicar o envio", async () => {
    const request = deferred<Response>();
    m.fetch
      .mockResolvedValueOnce(missing(true))
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: "detalhe interno" }),
      })
      .mockReturnValueOnce(request.promise);
    await v.render(<Page />);
    await selectFiles();
    expect(v.container.textContent).toContain("Falha na importação");
    expect(v.container.textContent).not.toContain("detalhe interno");
    await selectFiles();
    expect(v.button("Importando").disabled).toBe(true);
    expect(v.button("Tentar novamente").disabled).toBe(true);
    await selectFiles();
    expect(m.fetch).toHaveBeenCalledTimes(3);
    const { signal } = m.fetch.mock.calls[2][1];
    m.auth.role = "SCOPED_PROVIDER";
    await v.render(<Page />);
    expect(signal.aborted).toBe(true);
    await act(async () => request.resolve(new Response("ok")));
    expect(m.fetch).toHaveBeenCalledTimes(3);
    expect(v.container.querySelector("article")).toBeNull();
  });
});
