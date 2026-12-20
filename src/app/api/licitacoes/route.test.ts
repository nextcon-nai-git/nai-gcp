// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const edital = (id: string, objetoCompra = "Saúde ocupacional") => ({
  numeroControlePNCP: id,
  objetoCompra,
  orgaoEntidade: { razaoSocial: "Órgão de teste" },
  dataPublicacaoPncp: "2026-12-01",
  linkSistemaOrigem: "https://example.org/consulta",
});
const pagina = (data: unknown[], totalPaginas = 1) => Response.json({ data, totalPaginas });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("radar de editais PNCP", () => {
  it("consulta propostas com data de Brasília, pagina as modalidades e filtra SST sem duplicar editais", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-20T01:00:00Z"));
    const origem = vi.fn(async (url: string) => {
      const params = new URL(url).searchParams;
      if (params.get("pagina") === "2")
        return pagina(
          [
            edital("12345678901234-1-000007/2026", "Segurança do Trabalho"),
            edital("nao-e-sst", "Aquisição de produtos de higiene"),
            null,
            edital("falso-positivo", "PGRS e pagamentos"),
          ],
          2
        );
      return pagina([edital("ID-1", "PCMSO e LTCAT")], 2);
    });
    vi.stubGlobal("fetch", origem);
    const result = await (await GET()).json();
    expect(origem).toHaveBeenCalledTimes(6);
    const urls = origem.mock.calls.map(([url]) => new URL(url));
    expect(new Set(urls.map((url) => url.searchParams.get("codigoModalidadeContratacao")))).toEqual(
      new Set(["6", "8", "12"])
    );
    for (const url of urls) {
      expect(url.origin + url.pathname).toBe(
        "https://pncp.gov.br/api/consulta/v1/contratacoes/proposta"
      );
      expect(url.searchParams.get("dataFinal")).toBe("20270118");
      expect(url.searchParams.get("tamanhoPagina")).toBe("50");
      expect(url.searchParams.has("q")).toBe(false);
    }
    expect(result).toMatchObject({ sucesso: true, total: 2, parcial: false, consultados: 15 });
    expect(result.oportunidades[1]).toMatchObject({
      linkSistemaOrigem: "https://pncp.gov.br/app/editais/12345678901234/2026/7",
    });
  });
  it("preserva as páginas já carregadas quando outra falha e informa cobertura parcial", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const q = new URL(url).searchParams;
        if (q.get("codigoModalidadeContratacao") === "8")
          return new Response(null, { status: 204 });
        if (q.get("pagina") === "1") return pagina([edital("TESTE", "Medicina do Trabalho")], 5);
        return new Response(null, { status: 503 });
      })
    );
    expect(await (await GET()).json()).toMatchObject({
      sucesso: true,
      total: 1,
      parcial: true,
      indisponivel: true,
    });
  });
  it("preserva o teto de três páginas por modalidade e 15 oportunidades exibidas", async () => {
    const origem = vi.fn(async (url: string) =>
      pagina(
        Array.from({ length: 3 }, (_, i) => edital(url + i)),
        200
      )
    );
    vi.stubGlobal("fetch", origem);
    const result = await (await GET()).json();
    expect(origem).toHaveBeenCalledTimes(9);
    expect(result.oportunidades).toHaveLength(15);
    expect(result).toMatchObject({ sucesso: true, parcial: true, total: 27 });
  });
  it("distingue ausência de editais de falha de autorização ou formato", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 403 }))
    );
    expect(await (await GET()).json()).toMatchObject({
      sucesso: false,
      erro: expect.stringContaining("403"),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ erro: "não disponível" }))
    );
    expect(await (await GET()).json()).toMatchObject({ sucesso: false });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 }))
    );
    expect(await (await GET()).json()).toMatchObject({ sucesso: true, total: 0, parcial: false });
  });
});
it("consulta a outra fonte oficial e exclui editais cancelados, encerrados e duplicados", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-20T12:00:00Z"));
  const base = {
    ...edital("12345678901234-1-000123/2026"),
    orgaoEntidadeRazaoSocial: "Órgão de teste",
    contratacaoExcluida: false,
    existeResultado: false,
    dataEncerramentoPropostaPncp: "2026-12-20T09:01:00",
  };
  const f = vi.fn(async (url: string) => {
    if (new URL(url).hostname === "pncp.gov.br") throw new Error("offline");
    return Response.json({
      resultado: [
        base,
        {
          ...base,
          numeroControlePNCP: "12345678901234-1-124/2026",
          dataEncerramentoPropostaPncp: "2026-12-20T08:59:59",
        },
        { ...base, numeroControlePNCP: "12345678901234-1-125/2026", contratacaoExcluida: true },
        {
          ...base,
          numeroControlePNCP: "12345678901234-1-126/2026",
          situacaoCompraNomePncp: "Anulada",
        },
      ],
    });
  });
  vi.stubGlobal("fetch", f);
  const r = await (await GET()).json();
  expect(r).toMatchObject({
    sucesso: true,
    fonte: "compras-gov",
    parcial: true,
    consultados: 12,
    total: 1,
  });
  expect(r.oportunidades[0].linkSistemaOrigem).toBe(
    "https://pncp.gov.br/app/editais/12345678901234/2026/123"
  );
  const urls = f.mock.calls.slice(3).map(([u]) => new URL(u));
  expect(urls.map((u) => u.searchParams.get("codigoModalidade"))).toEqual(["5", "6", "12"]);
  for (const u of urls) {
    expect(u.hostname).toBe("dadosabertos.compras.gov.br");
    expect(u.searchParams.get("dataPublicacaoPncpInicial")).toBe("2026-12-14");
    expect(u.searchParams.get("dataPublicacaoPncpFinal")).toBe("2026-12-20");
  }
});
