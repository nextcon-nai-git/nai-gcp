// @vitest-environment node
import { afterEach, it, expect, vi } from "vitest";
import * as cvm from "../app/api/v1/cvm/corretoras/route";
import * as holidays from "../app/api/v1/feriados/[ano]/route";
import * as tuss from "../app/api/v1/tuss/route";
import * as rates from "../app/api/v1/taxas/route";
import * as cep from "../app/api/v1/cep/[cep]/route";
import * as totvs from "../app/api/integrations/totvs/route";
import * as senior from "../app/api/integrations/senior/route";
import * as offline from "../app/api/offline-sync/route";
import * as spec from "../app/api/v1/openapi.json/route";
import * as docs from "../app/api/docs/route";
import * as codes from "../actions/tuss";
import * as brokers from "../actions/cvm-brokers";
import * as dates from "../actions/holidays";
import * as indices from "../actions/economic-rates";
import * as addr from "../actions/address-lookup";
import * as drive from "../actions/google-drive-backup";
import { calcularFaturamentoAlocacaoComFeriados as bill } from "../actions/holiday-billing-calculator";
vi.mock("@scalar/nextjs-api-reference", () => ({ ApiReference: (options) => () => options }));
const req = (q = "") => new Request("https://nai.test/?" + q);
const year = (ano) => ({ params: Promise.resolve({ ano }) });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("documenta a mesma especificação que referencia", async () => {
  expect(docs.GET().spec.url).toBe("/api/v1/openapi.json");
  const schema = await (await spec.GET()).json();
  expect(schema.paths["/access-control/check"].post.security).toEqual([{ ApiKeyAuth: [] }]);
});
it("busca TUSS por prefixo e nome sem acento, aplica paginação", async () => {
  const result = await (await tuss.GET(req("limit=1&name=EMISSAO&tuss=409-01"))).json();
  expect(result).toMatchObject({ sucesso: true, limit: 1, items: [{ tuss: "40901040" }] });
  expect(
    (await (await tuss.GET(req("offset=1&name=EMISSAO&tuss=409-01"))).json()).items
  ).toHaveLength(0);
  for (const q of ["offset=-1", "limit=0"]) expect((await tuss.GET(req(q))).status).toBe(400);
  expect((await codes.listarTermosTuss({ tuss: 123 })).sucesso).toBe(false);
});
it("normaliza UF na consulta e filtra o catálogo local se não houver dados", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json([{ uf: "pr", social_name: "A" }, { uf: "sp" }]))
    .mockRejectedValueOnce(new Error());
  vi.stubGlobal("fetch", fetch);
  expect(await (await cvm.GET(req("uf=pr"))).json()).toMatchObject({
    total: 1,
    uf_filtro: "PR",
    corretoras: [{ nome_social: "A" }],
  });
  const result = await brokers.consultarCorretorasCvm({ uf: "SP" });
  expect(result.dados.total).toBeGreaterThan(0);
  expect(result.dados.corretoras.every((c) => c.uf === "SP")).toBe(true);
  expect((await brokers.consultarCorretorasCvm({ uf: 1 })).sucesso).toBe(false);
});
it("respeita intervalo de anos, categoriza feriados e valida mês de faturamento", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json([
        { name: "Carnaval", date: "2026-02-17" },
        { name: "Natal", date: "2026-12-25" },
      ])
    )
  );
  expect((await holidays.GET(req(), year("2200"))).status).toBe(400);
  expect((await dates.consultarFeriadosNacionais(1899)).sucesso).toBe(false);
  const data = await (await holidays.GET(req(), year("2026"))).json();
  expect(data.feriados.map((f) => f.category)).toEqual(["movel", "fixo"]);
  await expect(bill(2026, 13)).rejects.toThrow("mês");
});
it("não apresenta índices sem cotação", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json([{ nome: "CDI", valor: "12.1" }]))
      .mockResolvedValueOnce(Response.json([]))
  );
  expect(await (await rates.GET()).json()).toMatchObject({
    total_taxas: 1,
    taxas: [{ valor: 12.1 }],
  });
  expect((await rates.GET()).status).toBe(500);
});
it.each([
  [codes, "listarTermosTuss", tuss],
  [brokers, "consultarCorretorasCvm", cvm],
  [dates, "consultarFeriadosNacionais", holidays],
  [indices, "consultarTaxasEIndicesOficiais", rates],
])("distingue falha controlada e exceção da consulta %s %s", async (mod, key, route) => {
  vi.spyOn(mod, key)
    .mockResolvedValueOnce({ sucesso: false, mensagem: "indisponível" })
    .mockRejectedValueOnce(new Error("erro"));
  for (const field of ["mensagem", "detalhe"]) {
    const response = await route.GET(req(), year("2026"));
    expect(response.status).toBe(500);
    expect((await response.json())[field]).toBeTruthy();
  }
});
it("responde com erro interno em caso de falha de consulta de CEP", async () => {
  vi.spyOn(addr, "buscarEnderecoPorCep").mockRejectedValueOnce(new Error("erro"));
  expect((await cep.GET(req(), { params: Promise.resolve({ cep: "12345678" }) })).status).toBe(500);
});
it.each([tuss, rates, cvm, holidays, cep])("preflight permite consulta por GET", async (route) => {
  const result = await route.OPTIONS();
  expect(result.status).toBe(204);
  expect(result.headers.get("access-control-allow-methods")).toContain("GET");
});
it.each([totvs, senior, offline])(
  "indica explicitamente a ausência de configuração",
  async (route) => {
    expect(await (await route.GET()).json()).toEqual({
      configured: false,
      status: "CONFIGURATION_REQUIRED",
    });
    expect((await route.POST()).status).toBe(501);
  }
);
it("não registra backup no Drive sem configuração", async () => {
  expect(await drive.getGoogleDriveBackupStatus()).toMatchObject({
    isConnected: false,
    totalSyncedFiles: 0,
  });
  expect((await drive.syncDocumentToGoogleDrive({ fileName: "teste.pdf" })).sucesso).toBe(false);
});

it("distingue consultas sem resultados de parâmetros de tipo inválido", async () => {
  const { consultarBancosBrasil } = await import("../actions/banks");
  const { enriquecerDadosEmpresa } = await import("../actions/company-enrichment");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await consultarBancosBrasil({ name: "XYZ filtro inexistente" })).dados.total).toBe(0);
  expect((await consultarBancosBrasil({ name: 42 })).sucesso).toBe(false);
  expect((await enriquecerDadosEmpresa(null)).sucesso).toBe(false);
  expect((await addr.buscarEnderecoPorCep(null)).sucesso).toBe(false);
});

it("ordena e deduplica os editais do Compras.gov mesmo se uma modalidade falhar", async () => {
  const { GET } = await import("../app/api/licitacoes/route");
  const edital = {
    numeroControlePNCP: "11222333000181-1-1/2026",
    contratacaoExcluida: false,
    existeResultado: false,
    dataPublicacaoPncp: "2026-01-01",
    dataEncerramentoPropostaPncp: "2199-01-01T12:00:00",
    orgaoEntidadeRazaoSocial: "Prefeitura",
    objetoCompra: "saúde ocupacional e segurança do trabalho",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => {
      if (url.startsWith("https://pncp.gov.br/") || url.includes("codigoModalidade=12"))
        throw new Error("indisponível");
      return Response.json({
        resultado: [
          null,
          edital,
          {
            ...edital,
            numeroControlePNCP: "11222333000181-1-2/2026",
            dataPublicacaoPncp: "2026-01-02",
          },
        ],
      });
    })
  );
  expect(await (await GET()).json()).toMatchObject({
    fonte: "compras-gov",
    parcial: true,
    total: 2,
    oportunidades: [{ dataPublicacaoPncp: "2026-01-02" }, { dataPublicacaoPncp: "2026-01-01" }],
  });
});
