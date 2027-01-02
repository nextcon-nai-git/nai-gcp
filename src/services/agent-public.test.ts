// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { developerEvidence, marketEvidence, tenderEvidence } from "./agent-public";

const request = vi.fn<typeof fetch>();
const provider = "00000000000000";
const tender = (n: number) => ({
  numeroControlePNCP: `${provider}-1-${n}/2027`,
  orgaoEntidade: { razaoSocial: "Prefeitura fictícia" },
  objetoCompra: "Contratação de saúde ocupacional",
  dataEncerramentoProposta: "2027-01-10T10:15:00-03:00",
  valorTotalEstimado: 1234.56,
});
const contract = (n: number) => ({
  numeroControlePNCP: `${provider}-2-${n}/2027`,
  tipoPessoa: "PJ",
  nomeRazaoSocialFornecedor: "Empresa fictícia",
  objetoContrato: "SERVIÇOS DE SEGURANÇA DO TRABALHO",
  valorGlobal: 55000,
  dataVigenciaFim: "2028-01-10T00:00:00",
});
const run = (name: string, id: number) => ({
  name,
  id,
  head_sha: "ab".repeat(20),
  status: "completed",
  conclusion: "success",
  display_title: "texto privado",
  actor: { login: "privado" },
});
const page = (data: unknown[], totalPaginas = 1) => Response.json({ data, totalPaginas });
const blank = (status: number) => new Response(null, { status });
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T01:00:00Z"));
  vi.stubGlobal("fetch", request.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["Exame ocupacional", "Exames ocupacionais", "PGR"])(
  "recognizes %s in both public procurement reports",
  async (term) => {
    request.mockImplementation(async (url) =>
      String(url).includes("/contratos?")
        ? page([{ ...contract(1), objetoContrato: term }])
        : page([{ ...tender(1), objetoCompra: term }])
    );
    for (const report of [await tenderEvidence(), await marketEvidence()]) {
      expect(report.facts).toHaveLength(2);
      expect(report.facts[1]).toContain(term);
      expect(report.partial).toBe(false);
    }
  }
);

describe("agent tender report from the shared public reader", () => {
  it("keeps unique SST notices, redacts contacts and reports only valid control numbers", async () => {
    const item = {
      ...tender(5),
      objetoCompra: "Saúde   ocupacional\nContato: privado@example.test 000.000.000-00",
      orgaoEntidade: { razaoSocial: "Prefeitura fictícia 00000000000" },
      linkSistemaOrigem: "https://example.test/privado",
    };
    request.mockImplementation(async () =>
      page([
        item,
        { ...item, numeroControlePNCP: "privado" },
        { ...tender(6), objetoCompra: "Papel" },
      ])
    );
    const report = await tenderEvidence();
    expect(request).toHaveBeenCalledTimes(3);
    expect(report).toMatchObject({
      href: "/comercial",
      partial: true,
      source: "PNCP · 9 publicações consultadas",
    });
    expect(report.facts).toHaveLength(2);
    expect(report.facts[0]).toContain("Exibidos com número de controle válido: 1");
    expect(report.facts[1]).toContain(item.numeroControlePNCP);
    expect(report.facts[1]).toMatch(/Saúde ocupacional Contato: \[omitido\] \[omitido\]/);
    expect(report.facts[1]).toMatch(/estimativa R\$\s1\.234,56/);
    expect(report.facts[1]).toContain("encerramento 2027-01-10T10:15");
    expect(report.facts[1]).not.toMatch(/privado|000\.000|example|fictícia 0/);
  });

  it("limits output to ten notices without inventing missing amounts or deadlines", async () => {
    request.mockImplementation(async () =>
      page(
        Array.from({ length: 11 }, (_, i) => ({
          ...tender(i + 1),
          valorTotalEstimado: 0,
          dataEncerramentoProposta: "indefinido",
        }))
      )
    );
    const report = await tenderEvidence();
    expect(report.partial).toBe(true);
    expect(report.facts).toHaveLength(11);
    expect(report.facts[0]).toContain("na amostra: 11");
    expect(report.facts.at(-1)).toContain("estimativa não informado · encerramento a confirmar");
  });

  it("identifies the alternate source and preserves its cutoff", async () => {
    request.mockImplementation(async (url) =>
      String(url).startsWith("https://pncp.gov.br/")
        ? blank(503)
        : Response.json({
            resultado: [
              {
                ...tender(8),
                orgaoEntidadeRazaoSocial: "Instituto fictício",
                contratacaoExcluida: false,
                dataEncerramentoProposta: undefined,
                dataEncerramentoPropostaPncp: "2027-01-05 09:00:00",
              },
            ],
          })
    );
    const result = await tenderEvidence();
    expect(result.source).toContain("Compras.gov.br");
    expect(result.partial).toBe(true);
    expect(result.facts[1]).toContain("Instituto fictício");
    expect(result.facts[1]).toContain("2027-01-05 09:00");
  });

  it("distinguishes no results from a provider outage", async () => {
    request.mockImplementation(async () => blank(204));
    const empty = await tenderEvidence();
    expect(empty.partial).toBe(false);
    expect(empty.facts[0]).toContain("na amostra: 0");
    request.mockRejectedValue(new Error("privado"));
    expect(await tenderEvidence()).toMatchObject({
      facts: [],
      partial: true,
      source: expect.stringContaining("indisponíveis"),
    });
  });
});

describe("market evidence", () => {
  it("uses seven Brazilian calendar dates, deduplicates and limits disclosure to matched companies", async () => {
    const item = {
      ...contract(1),
      nomeRazaoSocialFornecedor: "Empresa fictícia contato@example.test",
      objetoContrato: "SERVIÇOS DE SEGURANÇA DO TRABALHO 000.000.000-00",
    };
    request.mockResolvedValue(
      page([
        item,
        item,
        { ...contract(2), tipoPessoa: "PF", nomeRazaoSocialFornecedor: "privado" },
        { ...contract(3), objetoContrato: "Outra atividade" },
        { ...contract(4), numeroControlePNCP: tender(7).numeroControlePNCP },
        null,
      ])
    );
    const report = await marketEvidence();
    const [url, options] = request.mock.calls[0];
    const endpoint = new URL(String(url));
    expect(endpoint.origin + endpoint.pathname).toBe(
      "https://pncp.gov.br/api/consulta/v1/contratos"
    );
    expect(Object.fromEntries(endpoint.searchParams)).toEqual({
      dataInicial: "20261225",
      dataFinal: "20261231",
      pagina: "1",
      tamanhoPagina: "500",
    });
    expect(options?.redirect).toBe("error");
    expect(report.partial).toBe(false);
    expect(report.facts).toHaveLength(2);
    expect(report.facts[0]).toContain(
      "Registros consultados: 6. Contratos de pessoa jurídica com termos de SST: 1."
    );
    expect(report.facts[1]).toMatch(/global R\$\s55\.000,00 · fim 2028-01-10/);
    expect(report.facts[1]).not.toMatch(/privado|example|000\.000/);
  });

  it("reports incomplete coverage and unknown values", async () => {
    request.mockResolvedValue(
      page([{ ...contract(1), valorGlobal: null, dataVigenciaFim: null }], 3)
    );
    const result = await marketEvidence();
    expect(result.partial).toBe(true);
    expect(result.facts[1]).toContain("global não informado · fim a verificar");
    request.mockResolvedValue(page(Array.from({ length: 12 }, (_, i) => contract(i + 1))));
    const capped = await marketEvidence();
    expect(capped.facts).toHaveLength(11);
    expect(capped.partial).toBe(true);
  });

  it("treats 204 as an empty sample and refuses malformed, oversized or failed requests", async () => {
    request
      .mockResolvedValueOnce(blank(204))
      .mockResolvedValueOnce(Response.json({ error: true }))
      .mockResolvedValueOnce(page(Array(501).fill(null)))
      .mockResolvedValueOnce(blank(503));
    const empty = await marketEvidence();
    expect(empty.facts[0]).toContain("Registros consultados: 0");
    expect(empty.partial).toBe(false);
    await expect(marketEvidence()).rejects.toThrow();
    await expect(marketEvidence()).rejects.toThrow();
    await expect(marketEvidence()).rejects.toThrow("PNCP indisponível");
  });
});

describe("developer evidence", () => {
  it("uses one public main-branch feed and returns only the latest valid entry per allowed workflow", async () => {
    request.mockResolvedValue(
      Response.json({
        workflow_runs: [
          { ...run("CI", 7), conclusion: "failure" },
          run("CI", 6),
          { ...run("Security", 5), status: "in_progress", conclusion: null },
          { ...run("Firebase validation", 4), status: "queued", conclusion: null },
          run("RD Conversas webhook tests", 3),
          { ...run("Publicar serviço de auditoria SST", 8), conclusion: "failure" },
          run("privado", 2),
        ],
      })
    );
    const report = await developerEvidence();
    const [url, options] = request.mock.calls[0];
    expect(String(url)).toMatch(
      /^https:\/\/api\.github\.com\/repos\/[^?]+\/actions\/runs\?branch=main&per_page=20$/
    );
    expect(options?.headers).toEqual({ Accept: "application/vnd.github+json" });
    expect(options?.redirect).toBe("error");
    expect(report).toMatchObject({ href: "/developer", partial: false });
    expect(report.facts).toEqual([
      "CI · versão abababab · execução 7 · falha",
      "Security · versão abababab · execução 5 · em execução",
      "Firebase validation · versão abababab · execução 4 · na fila",
      "RD Conversas webhook tests · versão abababab · execução 3 · sucesso",
      "Publicar serviço de auditoria SST · versão abababab · execução 8 · falha",
    ]);
  });

  it("marks coverage as partial when the SST release is absent", async () => {
    request.mockResolvedValue(
      Response.json({
        workflow_runs: [
          run("CI", 4),
          run("Security", 3),
          run("Firebase validation", 2),
          run("RD Conversas webhook tests", 1),
        ],
      })
    );
    const result = await developerEvidence();
    expect(result.partial).toBe(true);
    expect(result.facts).toHaveLength(4);
  });

  it("rejects malformed runs and sanitizes unexpected statuses", async () => {
    request.mockResolvedValue(
      Response.json({
        workflow_runs: [
          { ...run("CI", 8), head_sha: "privado" },
          run("Security", -1),
          { ...run("Firebase validation", 2), conclusion: "__proto__" },
        ],
      })
    );
    const report = await developerEvidence();
    expect(report.partial).toBe(true);
    expect(report.facts).toEqual([
      "Firebase validation · versão abababab · execução 2 · sem conclusão confirmada",
    ]);
  });

  it("refuses oversized and failed responses", async () => {
    request
      .mockResolvedValueOnce(Response.json({ workflow_runs: Array(21).fill(null) }))
      .mockResolvedValueOnce(blank(429));
    await expect(developerEvidence()).rejects.toThrow();
    await expect(developerEvidence()).rejects.toThrow("Validações indisponíveis");
  });
});
