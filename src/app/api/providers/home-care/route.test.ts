// @vitest-environment node
import JSZip from "jszip";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { unauthorized } from "@/lib/auth/errors";
import { homeCareEdition, homeCarePackage } from "@/services/home-care-library";
import { GET, POST } from "./route";

const mock = vi.hoisted(() => ({ auth: vi.fn(), file: vi.fn(), read: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/auth/require-auth", () => ({ requireAuth: mock.auth }));
vi.mock("@/services/private-json-store", () => ({ privateBucket: () => ({ file: mock.file }) }));

// Substitute synthetic content in memory. Never package the private edition in fixtures.
const contents = homeCareEdition.map((file) =>
  Buffer.from(file.key === "guia" ? '{"title":"Teste"}' : "teste-" + file.key)
);
const path = "private-home-care/rdc917/v1/";
const root = "https://nai.test/api/providers/home-care";
const get = (query: string) => GET(new NextRequest(root + "?" + query));
function post(body: FormData | string) {
  return POST(new NextRequest(root, { method: "POST", body }));
}
function pack() {
  const form = new FormData();
  homeCareEdition.forEach((file, i) =>
    form.append("files", new Blob([new Uint8Array(contents[i])]), file.name)
  );
  return form;
}
const admin = { role: "ADMIN", tenantId: null, uid: "test-admin" };
beforeEach(() => {
  vi.resetAllMocks();
  mock.auth.mockResolvedValue({ role: "OPERATIONS", tenantId: null });
  mock.file.mockImplementation((name: string) => ({
    download: () => mock.read(name),
    save: mock.save,
  }));
  homeCareEdition.forEach((file, i) => {
    Object.assign(file, {
      size: contents[i].length,
      sha256: createHash("sha256").update(contents[i]).digest("hex"),
    });
  });
  mock.read.mockImplementation(async (name: string) => [
    contents[homeCareEdition.findIndex((f) => path + f.name === name)],
  ]);
});

describe("Materiais privados de Home Care", () => {
  it("autentica antes de validar e recusa prestadores, clientes e usuários de outras empresas", async () => {
    mock.auth.mockRejectedValue(unauthorized());
    expect((await get("")).status).toBe(401);
    expect((await post("")).status).toBe(401);
    for (const [role, tenantId] of [
      ["PROVIDER", null],
      ["SCOPED_PROVIDER", null],
      ["CLIENT_ADMIN", "company"],
      ["ADMIN", "company"],
      ["OPERATIONS", "company"],
      ["GUEST", null],
    ]) {
      mock.auth.mockResolvedValue({ role, tenantId });
      const response = await get("file=guia");
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect((await post(pack())).status).toBe(403);
    }
    expect(mock.file).not.toHaveBeenCalled();
  });

  it.each(["", "file=xyz", "file=constructor", "file=../guia.json", "file=pdf&file=guia"])(
    "rejeita uma seleção ausente, inválida ou ambígua (%s)",
    async (query) => {
      expect((await get(query)).status).toBe(400);
      expect(mock.file).not.toHaveBeenCalled();
    }
  );

  it("oferece o guia a operações sem permitir importação", async () => {
    expect((await post(pack())).status).toBe(403);
    expect(mock.file).not.toHaveBeenCalled();
    const response = await get("file=guia");
    expect(response.status).toBe(200);
    expect(mock.read).toHaveBeenCalledWith(path + "guia.json");
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.has("content-disposition")).toBe(false);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ title: "Teste" });
  });

  it.each([
    ["pdf", "NXC_Home_Care_RDC917.pdf", "application/pdf", "ADMIN", 0],
    ["editaveis", "NXC_Home_Care_Editaveis.zip", "application/zip", "SUPER_ADMIN", 1],
    [
      "indicadores",
      "NXC_Indicadores_RDC917.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "OPERATIONS",
      2,
    ],
  ] as const)(
    "devolve os bytes e o nome autorizado para %s",
    async (key, name, type, role, index) => {
      mock.auth.mockResolvedValue({ role, tenantId: null });
      const response = await get(`file=${key}`);
      expect(response.status).toBe(200);
      expect(mock.read).toHaveBeenCalledWith(path + name);
      expect(response.headers.get("content-type")).toBe(type);
      expect(response.headers.get("content-disposition")).toBe(`attachment; filename="${name}"`);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("vary")).toBe("Authorization");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(contents[index]);
    }
  );

  it("omite detalhes internos e protege arquivos divergentes", async () => {
    mock.read
      .mockRejectedValueOnce(new Error("internal/path"))
      .mockResolvedValueOnce([Buffer.from("invalid")]);
    const response = await get("file=pdf");
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("internal/path");
    expect((await get("file=pdf")).status).toBe(409);
  });

  it.each([
    ["OPERATIONS", false],
    ["SUPER_ADMIN", true],
    ["ADMIN", true],
  ] as const)(
    "só oferece a carga administrativa a quem pode importar (%s)",
    async (role, canInitialize) => {
      mock.auth.mockResolvedValue({ role, tenantId: null });
      mock.read.mockRejectedValue({ code: "404" });
      const response = await get("file=guia");
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ canInitialize });
    }
  );

  it("rejeita material incompleto, duplicado, excedente, adulterado ou grande antes da escrita", async () => {
    mock.auth.mockResolvedValue(admin);
    expect((await post("bad")).status).toBe(400);
    expect((await post(new FormData())).status).toBe(400);
    const more = pack();
    more.append("outro", "x");
    expect((await post(more)).status).toBe(400);
    for (const alt of [
      new File(["bad"], "guia.json"),
      "texto",
      new File([new Uint8Array(contents[3].length)], "guia.json"),
      new File(["duplicate"], homeCareEdition[0].name),
    ]) {
      const form = new FormData();
      for (const entry of pack().getAll("files").slice(0, 3)) form.append("files", entry);
      form.append("files", alt);
      expect((await post(form)).status).toBe(400);
    }
    const big = pack();
    big.append("files", new Blob([new Uint8Array(1200001)]));
    expect((await post(big)).status).toBe(413);
    expect(mock.file).not.toHaveBeenCalled();
  });

  it("aceita o ZIP original e valida o pacote e o conteúdo antes de gravar", async () => {
    const zip = new JSZip();
    homeCareEdition.forEach((file, i) => zip.file(file.name, contents[i]));
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    const upload = (data: Uint8Array) => {
      const form = new FormData();
      form.append("files", new Blob([new Uint8Array(data)]), "pacote.zip");
      return form;
    };
    const original = { ...homeCarePackage };
    try {
      Object.assign(homeCarePackage, {
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      expect((await post(upload(bytes))).status).toBe(403);
      mock.auth.mockResolvedValue(admin);
      const altered = bytes.slice();
      altered[0] ^= 1;
      expect((await post(upload(altered))).status).toBe(400);
      const extra = upload(bytes);
      extra.append("extra", "x");
      expect((await post(extra)).status).toBe(400);
      expect((await post(upload(bytes.slice(0, -1)))).status).toBe(400);
      const archived = homeCareEdition[0].sha256;
      try {
        Object.assign(homeCareEdition[0], { sha256: "wrong" });
        expect((await post(upload(bytes))).status).toBe(400);
      } finally {
        Object.assign(homeCareEdition[0], { sha256: archived });
      }
      expect(mock.file).not.toHaveBeenCalled();
      expect((await post(upload(bytes))).status).toBe(200);
      expect(mock.save.mock.calls.map(([data]) => data)).toEqual(contents);
      expect(mock.read.mock.calls.at(-1)).toEqual([path + "guia.json"]);
    } finally {
      Object.assign(homeCarePackage, original);
    }
  });

  it("importa com criação exclusiva, verifica cada objeto e deixa o guia por último", async () => {
    mock.auth.mockResolvedValue(admin);
    mock.save.mockRejectedValueOnce({ code: 412 });
    const response = await post(pack());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mock.save).toHaveBeenCalledTimes(4);
    expect(mock.read.mock.calls.map(([name]) => name)).toEqual(
      homeCareEdition.map((f) => path + f.name)
    );
    expect(mock.read.mock.calls.at(-1)).toEqual([path + "guia.json"]);
    for (const [i, file] of homeCareEdition.entries()) {
      expect(mock.save).toHaveBeenNthCalledWith(i + 1, contents[i], {
        resumable: false,
        contentType: file.type,
        metadata: { cacheControl: "private, no-store", metadata: { uploadedBy: admin.uid } },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
    }
  });

  it("interrompe a publicação quando falha a gravação ou a conferência", async () => {
    mock.auth.mockResolvedValue({ ...admin, role: "SUPER_ADMIN" });
    mock.save.mockRejectedValueOnce(new Error("storage"));
    expect((await post(pack())).status).toBe(503);
    mock.read.mockRejectedValueOnce({ code: 404 });
    expect((await post(pack())).status).toBe(503);
    mock.save.mockRejectedValueOnce({ code: "412" });
    mock.read.mockResolvedValueOnce([Buffer.from("invalid")]);
    expect((await post(pack())).status).toBe(409);
    expect(mock.save).toHaveBeenCalledTimes(3);
    expect(mock.file).not.toHaveBeenCalledWith(path + "guia.json");
  });
});
