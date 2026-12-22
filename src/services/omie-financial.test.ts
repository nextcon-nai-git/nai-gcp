import { beforeEach, describe, expect, it, vi } from "vitest";
import * as dre from "@/lib/financial/omie-dre";
import type { AuthContext } from "@/lib/auth/auth-context";
const storage = vi.hoisted(() => ({ data: null as string | null, calls: 0 }));
const access = vi.hoisted(() => ({
  profile: { role: "SUPER_ADMIN", accessEnabled: true } as Record<string, unknown> | undefined,
}));
vi.mock("@/lib/firebase-admin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: !!access.profile, data: () => access.profile }),
      }),
    }),
  },
}));
vi.mock("firebase-admin/storage", () => ({
  getStorage: () => ({
    bucket: () => ({
      file: () => {
        storage.calls++;
        return {
          download: async () => {
            if (!storage.data) throw { code: 404 };
            return [Buffer.from(storage.data)];
          },
          save: async (data: string) => {
            storage.data = data;
          },
          delete: async () => {
            storage.data = null;
          },
        };
      },
    }),
  }),
}));
import { connectOmie, disconnectOmie, listOmie, listOmieDre, omieStatus } from "./omie-financial";
const admin: AuthContext = {
  uid: "admin",
  email: "admin@example.test",
  role: "SUPER_ADMIN",
  tenantId: null,
  permissions: [],
  servedCompanies: [],
};
const credentials = { appKey: "synthetic-key", appSecret: "synthetic-secret" };
const saved = {
  ...credentials,
  company: "NEXTCON TESTE",
  cnpj: "00.000.000/0001-00",
  verifiedAt: "2026-10-10T10:00:00Z",
  connectedBy: "admin",
};
const fetchMock = vi.fn();
beforeEach(() => {
  access.profile = { role: "SUPER_ADMIN", accessEnabled: true };
  storage.calls = 0;
  storage.data = null;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
describe("Omie financial boundary", () => {
  it("denies operations and tenant admins before accessing credentials or network", async () => {
    for (const user of [
      { ...admin, role: "OPERATIONS" as const },
      { ...admin, role: "ADMIN" as const, tenantId: "tenant" },
    ]) {
      await expect(omieStatus(user)).rejects.toThrow();
      await expect(connectOmie(user, credentials)).rejects.toThrow();
      await expect(listOmie(user, {})).rejects.toThrow();
      await expect(listOmieDre(user, {})).rejects.toThrow();
      await expect(disconnectOmie(user)).rejects.toThrow();
    }
    expect(storage.calls).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("reports disconnected without inventing a successful sync", async () => {
    expect(await omieStatus(admin)).toEqual({ connected: false });
    await expect(listOmie(admin, {})).rejects.toThrow("Conecte");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("verifies company and never returns credentials or extraneous Omie fields", async () => {
    fetchMock.mockResolvedValue(
      response({
        empresas_cadastro: [
          { razao_social: saved.company, cnpj: saved.cnpj, ct_espass: "sensitive-certificate" },
        ],
      })
    );
    const result = await connectOmie(admin, credentials);
    expect(result.company).toBe(saved.company);
    expect(JSON.stringify(result)).not.toContain("synthetic-secret");
    expect(storage.data).not.toContain("sensitive-certificate");
    expect(await omieStatus(admin)).toEqual(result);
  });
  it("preserves existing configuration on wrong-company or fault responses", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(
      response({ empresas_cadastro: [{ razao_social: "OTHER", cnpj: "00" }] })
    );
    await expect(connectOmie(admin, credentials)).rejects.toThrow("NEXTCON");
    fetchMock.mockResolvedValueOnce(
      response({ faultstring: "private secret leaked by provider" }, 500)
    );
    await expect(connectOmie(admin, credentials)).rejects.not.toThrow("private secret");
    expect(JSON.parse(storage.data!)).toEqual(saved);
  });
  it("preserves the upstream status for non-JSON failures and does not automatically repeat a blocked call", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(new Response("<html>PRIVATE</html>", { status: 429 }));
    await expect(listOmie(admin, {})).rejects.toMatchObject({
      code: "OMIE_RATE_LIMIT",
      status: 429,
      retryAfter: 60,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.data!)).toEqual(saved);
  });
  it("keeps a DRE access failure distinct from a timeout or invalid report", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(
      response(
        {
          faultcode: "SOAP-ENV:Client-101",
          faultstring: "Sem permissão para esta consulta PRIVATE_SECRET",
        },
        500
      )
    );
    await expect(
      listOmieDre(admin, { start: "2026-09-01", end: "2026-09-30", dateBasis: "emission" })
    ).rejects.toMatchObject({ code: "OMIE_ACCESS", status: 502 });
    fetchMock.mockRejectedValueOnce(new DOMException("private", "TimeoutError"));
    await expect(listOmie(admin, {})).rejects.toMatchObject({ code: "OMIE_TIMEOUT", status: 504 });
  });
  it("enforces pagination and maps a minimal read-only response", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValue(
      response({
        pagina: 2,
        total_de_paginas: 3,
        total_de_registros: 140,
        conta_pagar_cadastro: [
          {
            codigo_lancamento_omie: 42,
            codigo_cliente_fornecedor: 1,
            valor_documento: 123.45,
            data_vencimento: "10/10/2026",
            status_titulo: "ATRASADO",
            cnab_integracao_bancaria: { pix_qrcode: "secret-bank-data" },
          },
        ],
      })
    );
    const result = await listOmie(admin, { kind: "payable", page: 2, status: "ATRASADO" });
    expect(result.total).toBe(140);
    expect(result.rows[0].amount).toBe(123.45);
    expect(JSON.stringify(result)).not.toContain("secret-bank-data");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://app.omie.com.br/api/v1/financas/contapagar/");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(init.body)).toMatchObject({
      call: "ListarContasPagar",
      param: [{ pagina: 2, registros_por_pagina: 50, filtrar_por_status: "ATRASADO" }],
    });
  });
  it.each(["payable", "receivable"])(
    "resolves %s names by code in one batch, never by position",
    async (kind) => {
      storage.data = JSON.stringify(saved);
      const title = (id: number, code: number) => ({
        codigo_lancamento_omie: id,
        codigo_cliente_fornecedor: code,
        valor_documento: 10,
        data_vencimento: "11/10/2026",
      });
      fetchMock
        .mockResolvedValueOnce(
          response({
            pagina: 1,
            total_de_paginas: 1,
            total_de_registros: 4,
            [kind === "payable" ? "conta_pagar_cadastro" : "conta_receber_cadastro"]: [
              title(1, 77),
              title(2, 88),
              title(3, 77),
              title(4, 99),
            ],
          })
        )
        .mockResolvedValueOnce(
          response({
            clientes_cadastro_resumido: [
              { codigo_cliente: 88, razao_social: " ", nome_fantasia: "Fornecedor Teste" },
              {
                codigo_cliente: 77,
                razao_social: "Cliente Teste Ltda",
                nome_fantasia: "Outro nome",
                cnpj_cpf: "private-document",
              },
              { codigo_cliente: 123, razao_social: "Não solicitado" },
            ],
          })
        );
      const result = await listOmie(admin, { kind });
      expect(result.rows.map((r) => r.partyName)).toEqual([
        "Cliente Teste Ltda",
        "Fornecedor Teste",
        "Cliente Teste Ltda",
        null,
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
        call: "ListarClientesResumido",
        param: [
          {
            clientesPorCodigo: [
              { codigo_cliente_omie: 77 },
              { codigo_cliente_omie: 88 },
              { codigo_cliente_omie: 99 },
            ],
          },
        ],
      });
      expect(JSON.stringify(result)).not.toContain("private-document");
      expect(JSON.stringify(result)).not.toContain("Não solicitado");
    }
  );
  it("keeps titles and marks names unresolved when the directory is unavailable", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock
      .mockResolvedValueOnce(
        response({
          pagina: 1,
          total_de_paginas: 1,
          total_de_registros: 1,
          conta_receber_cadastro: [
            {
              codigo_lancamento_omie: 1,
              codigo_cliente_fornecedor: 77,
              valor_documento: 10,
              data_vencimento: "11/10/2026",
            },
          ],
        })
      )
      .mockRejectedValueOnce(new Error("private-provider-error"));
    const result = await listOmie(admin, {});
    expect(result.rows[0]).toMatchObject({ partyCode: "77", partyName: null, amount: 10 });
    expect(JSON.stringify(result)).not.toContain("private-provider-error");
  });
  it("rejects arbitrary operations and malformed responses instead of showing empty finances", async () => {
    storage.data = JSON.stringify(saved);
    await expect(listOmie(admin, { kind: "LancarPagamento" })).rejects.toThrow("inválida");
    await expect(listOmie(admin, { page: -1 })).rejects.toThrow("inválida");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(response({ unexpected: true }));
    await expect(listOmie(admin, {})).rejects.toThrow("Omie");
  });
  const financialTitle = {
    codigo_lancamento_omie: 42,
    codigo_cliente_fornecedor: 77,
    valor_documento: 123.45,
    data_vencimento: "10/10/2026",
  };
  const financialPage = {
    pagina: 1,
    total_de_paginas: 1,
    total_de_registros: 1,
    registros: 1,
    conta_receber_cadastro: [financialTitle],
  };

  it("mantém o título sem atribuir um nome se o diretório retornar códigos inválidos", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(response(financialPage)).mockResolvedValueOnce(
      response({
        clientes_cadastro_resumido: [
          { codigo_cliente: 77, razao_social: "Parcial" },
          { codigo_cliente: 0 },
        ],
      })
    );
    const result = await listOmie(admin, {});
    expect(result.rows).toMatchObject([{ partyCode: "77", partyName: null, amount: 123.45 }]);
  });
  it.each([
    ["a different page", { pagina: 2 }],
    ["zero pages with a title", { total_de_paginas: 0 }],
    ["zero total with a title", { total_de_registros: 0 }],
    ["an empty page with a nonzero total", { registros: 0, conta_receber_cadastro: [] }],
    ["an unsafe total", { total_de_registros: Number.MAX_SAFE_INTEGER + 1 }],
    [
      "an invalid due date",
      { conta_receber_cadastro: [{ ...financialTitle, data_vencimento: "30/02/2026" }] },
    ],
    [
      "a zero title ID",
      { conta_receber_cadastro: [{ ...financialTitle, codigo_lancamento_omie: 0 }] },
    ],
    [
      "an unsafe title ID",
      {
        conta_receber_cadastro: [
          { ...financialTitle, codigo_lancamento_omie: Number.MAX_SAFE_INTEGER + 1 },
        ],
      },
    ],
    [
      "a fractional party ID",
      { conta_receber_cadastro: [{ ...financialTitle, codigo_cliente_fornecedor: 77.5 }] },
    ],
    [
      "duplicated title IDs",
      {
        registros: 2,
        total_de_registros: 2,
        conta_receber_cadastro: [financialTitle, financialTitle],
      },
    ],
  ])("rejects %s before querying names or returning financial results", async (_label, change) => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(response({ ...financialPage, ...(change as object) }));
    await expect(listOmie(admin, {})).rejects.toMatchObject({ code: "OMIE_RESPONSE", status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([0, 1])("accepts a truly empty first page with %s total pages", async (pages) => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(
      response({
        pagina: 1,
        total_de_paginas: pages,
        total_de_registros: 0,
        registros: 0,
        conta_receber_cadastro: [],
      })
    );
    expect(await listOmie(admin, {})).toMatchObject({ page: 1, pages, total: 0, rows: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([0, undefined])(
    "keeps a title with unresolved party code %s without guessing a counterparty",
    async (partyCode) => {
      storage.data = JSON.stringify(saved);
      fetchMock.mockResolvedValueOnce(
        response({
          ...financialPage,
          // The official contract does not define registros as the array length.
          registros: 50,
          conta_receber_cadastro: [{ ...financialTitle, codigo_cliente_fornecedor: partyCode }],
        })
      );
      const result = await listOmie(admin, {});
      expect(result).toMatchObject({ page: 1, pages: 1, total: 1 });
      expect(result.rows).toEqual([
        expect.objectContaining({
          id: "42",
          partyCode: partyCode === undefined ? "—" : "0",
          partyName: null,
          amount: 123.45,
        }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );
  it("does not label an out-of-range page as an empty financial account", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(
      response({
        pagina: 2,
        total_de_paginas: 0,
        total_de_registros: 0,
        conta_receber_cadastro: [],
      })
    );
    await expect(listOmie(admin, { page: 2 })).rejects.toMatchObject({ code: "OMIE_RESPONSE" });
  });
  it("limits non-DRE responses while streaming instead of buffering the entire body", async () => {
    storage.data = JSON.stringify(saved);
    const cancel = vi.fn();
    let chunks = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (++chunks <= 20) controller.enqueue(new Uint8Array(1024 * 1024));
        else controller.close();
      },
      cancel,
    });
    fetchMock.mockResolvedValueOnce(new Response(stream));
    await expect(listOmie(admin, {})).rejects.toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(chunks).toBeLessThan(20);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("does not read or save an oversized company response", async () => {
    const cancel = vi.fn();
    fetchMock.mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel }), {
        headers: { "Content-Length": String(17 * 1024 * 1024) },
      })
    );
    await expect(connectOmie(admin, credentials)).rejects.toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(storage.calls).toBe(0);
    expect(storage.data).toBeNull();
  });
  it("preserves a rate-limit response even when its error body exceeds the cap", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(
      new Response("sensitive upstream response", {
        status: 429,
        headers: { "Content-Length": String(17 * 1024 * 1024) },
      })
    );
    await expect(listOmie(admin, {})).rejects.toMatchObject({
      code: "OMIE_RATE_LIMIT",
      status: 429,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("disconnects locally without changing any data at Omie", async () => {
    storage.data = JSON.stringify(saved);
    expect(await disconnectOmie(admin)).toEqual({ connected: false });
    expect(storage.data).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const dreQuery = { start: "2026-09-01", end: "2026-09-30", dateBasis: "emission" };
const dreRow = {
  dreTipo: "Custos",
  dreGrupo: "Custos diretos",
  dreConta: "Engenharia de Segurança",
  categoria: "Laudos PGR",
  dataMovimento: "10/09/2026",
  valor: -100.1,
  cnpj_cpf: "11.111.111/0001-11",
  nomeClienteFornecedor: "PRESTADOR SINTÉTICO",
  cidade: "Curitiba",
  estado: "PR",
  cnpjEmpresa: saved.cnpj,
};
describe("Omie official DRE boundary", () => {
  it("stops a multi-period DRE when financial access is suspended during a provider read", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockImplementation(async () => {
      access.profile = { role: "SUPER_ADMIN", accessEnabled: false };
      return response({ listaDRE: [] });
    });
    await expect(
      listOmieDre(admin, { start: "2026-09-01", end: "2026-10-31" })
    ).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("does not release a completed DRE after the operator loses corporate finance access", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockImplementation(async () => {
      access.profile = { role: "ADMIN", tenantId: "customer", accessEnabled: true };
      return response({ listaDRE: [] });
    });
    await expect(
      listOmieDre(admin, { start: "2026-09-01", end: "2026-09-30" })
    ).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("accepts the real ListarDRE shape without a company field on each row", async () => {
    storage.data = JSON.stringify(saved);
    const row = { ...dreRow, cnpjEmpresa: undefined };
    fetchMock.mockResolvedValueOnce(
      response({
        dPeriodoInicial: "01/09/2026",
        dPeriodoFinal: "30/09/2026",
        cTipoData: "1",
        listaDRE: [{ ...row, estado: undefined, tagFuncionario: "Não" }],
      })
    );
    const result = await listOmieDre(admin, dreQuery);
    expect(result.company).toBe(saved.company);
    expect(result.cnpj).toBe(saved.cnpj);
    expect(result.rows[0]).toMatchObject({
      amountCents: -10010,
      state: "",
      identityStatus: "cnpj",
    });
    expect(storage.data).toBe(JSON.stringify(saved));
  });
  it("still rejects invalid dates and amounts when Omie omits the company field", async () => {
    storage.data = JSON.stringify(saved);
    const row = { ...dreRow, cnpjEmpresa: undefined };
    for (const invalid of [
      { ...row, dataMovimento: "01/10/2026" },
      { ...row, valor: "-100.10" },
      { ...row, valor: 1.00001 },
    ]) {
      fetchMock.mockResolvedValueOnce(response({ listaDRE: [invalid] }));
      await expect(listOmieDre(admin, dreQuery)).rejects.toThrow("validada");
    }
  });
  it("splits a long report into sequential disjoint periods of at most 30 days", async () => {
    storage.data = JSON.stringify(saved);
    let active = 0;
    let peak = 0;
    fetchMock.mockImplementation(async (_url, init) => {
      active++;
      peak = Math.max(peak, active);
      const period = JSON.parse(init.body).param[0];
      await Promise.resolve();
      active--;
      return response({
        ...period,
        listaDRE: [{ ...dreRow, dataMovimento: period.dPeriodoInicial }],
      });
    });
    const result = await listOmieDre(admin, {
      start: "2026-01-01",
      end: "2026-09-30",
      dateBasis: "registration",
    });
    const periods = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).param[0]);
    expect(periods).toHaveLength(10);
    expect(periods[0]).toEqual({
      dPeriodoInicial: "01/01/2026",
      dPeriodoFinal: "30/01/2026",
      cTipoData: "2",
    });
    expect(periods[1]).toEqual({
      dPeriodoInicial: "31/01/2026",
      dPeriodoFinal: "01/03/2026",
      cTipoData: "2",
    });
    expect(periods[9]).toEqual({
      dPeriodoInicial: "28/09/2026",
      dPeriodoFinal: "30/09/2026",
      cTipoData: "2",
    });
    expect(peak).toBe(1);
    expect(result.rows).toHaveLength(10);
    expect(result.summary.totalSignedCents).toBe(-100100);
    expect(result.query).toEqual({
      start: "2026-01-01",
      end: "2026-09-30",
      dateBasis: "registration",
    });
  });
  it("rejects the entire report if a later period fails or a row belongs to another slice", async () => {
    storage.data = JSON.stringify(saved);
    const query = { start: "2026-09-01", end: "2026-10-15", dateBasis: "emission" };
    fetchMock
      .mockResolvedValueOnce(response({ listaDRE: [dreRow] }))
      .mockResolvedValueOnce(response({ faultstring: "Private provider failure" }, 500));
    await expect(listOmieDre(admin, query)).rejects.toMatchObject({ code: "OMIE_REQUEST" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(response({ listaDRE: [dreRow] }));
    await expect(listOmieDre(admin, query)).rejects.toThrow("validada");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("calls ListarDRE with emission or registration dates and returns minimal financial fields", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValue(
      response({
        listaDRE: [
          { ...dreRow, detalheConta: "private-clinical-detail", pix_qrcode: "private-bank-data" },
        ],
      })
    );
    const result = await listOmieDre(admin, { ...dreQuery, dateBasis: "registration" });
    expect(result.rows[0].amountCents).toBe(-10010);
    expect(result.summary.engineering[0].costCents).toBe(10010);
    expect(JSON.stringify(result)).not.toContain("private-clinical-detail");
    expect(JSON.stringify(result)).not.toContain("private-bank-data");
    expect(JSON.stringify(result)).not.toContain(credentials.appSecret);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://app.omie.com.br/api/v1/financas/dre/");
    expect(JSON.parse(init.body)).toMatchObject({
      call: "ListarDRE",
      param: [{ dPeriodoInicial: "01/09/2026", dPeriodoFinal: "30/09/2026", cTipoData: "2" }],
    });
    expect(init.cache).toBe("no-store");
    expect(init.redirect).toBe("error");
  });

  it("distinguishes disconnected, malformed and truly empty responses", async () => {
    await expect(listOmieDre(admin, dreQuery)).rejects.toThrow("Conecte");
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(response({ listaDRE: [] }));
    const empty = await listOmieDre(admin, dreQuery);
    expect(empty.rows).toEqual([]);
    expect(empty.warnings[0]).toContain("lista DRE vazia");
    for (const invalid of [{}, { listaDRE: null }, { listaDRE: [{}] }]) {
      fetchMock.mockResolvedValueOnce(response(invalid));
      await expect(listOmieDre(admin, dreQuery)).rejects.toThrow("validada");
    }
  });

  it("preserves four-decimal allocation values and rounds only aggregated totals", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValueOnce(
      response({
        listaDRE: [
          { ...dreRow, valor: -0.3333 },
          { ...dreRow, valor: -0.3333 },
          { ...dreRow, valor: -0.3334 },
        ],
      })
    );
    const result = await listOmieDre(admin, dreQuery);
    expect(result.rows.map((row) => row.amountDecimal).sort()).toEqual([
      "-0.3333",
      "-0.3333",
      "-0.3334",
    ]);
    expect(result.rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(-99);
    expect(result.summary.totalSignedCents).toBe(-100);
    expect(result.summary.engineering[0].costCents).toBe(100);
    expect(result.suggestedActions.actions[1].baseAmountCents).toBe(100);
    expect(JSON.stringify(result)).not.toContain("synthetic-secret");
  });
  it("rejects another company, invalid dates, mismatched metadata and unsupported precision", async () => {
    storage.data = JSON.stringify(saved);
    for (const invalid of [
      { listaDRE: [{ ...dreRow, cnpjEmpresa: "99999999000199" }] },
      { listaDRE: [{ ...dreRow, dataMovimento: "01/10/2026" }] },
      { listaDRE: [{ ...dreRow, dataMovimento: "31/09/2026" }] },
      { listaDRE: [{ ...dreRow, valor: 1.00001 }] },
      { listaDRE: [dreRow], cTipoData: "2" },
      { listaDRE: [dreRow], dPeriodoFinal: "31/12/2026" },
    ]) {
      fetchMock.mockResolvedValueOnce(response(invalid));
      await expect(listOmieDre(admin, dreQuery)).rejects.toThrow("validada");
    }
  });

  it("masks individuals and employees while preserving separate supplier identity", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValue(
      response({
        listaDRE: [
          { ...dreRow, cnpj_cpf: "111.111.111-11", nomeClienteFornecedor: "PESSOA PRIVADA UM" },
          { ...dreRow, cnpj_cpf: "222.222.222-22", nomeClienteFornecedor: "PESSOA PRIVADA DOIS" },
          {
            ...dreRow,
            cnpj_cpf: "",
            nomeClienteFornecedor: "FUNCIONARIO PRIVADO",
            tagFuncionario: "S",
          },
        ],
      })
    );
    const result = await listOmieDre(admin, dreQuery);
    const serialized = JSON.stringify(result);
    for (const value of [
      "111.111.111-11",
      "222.222.222-22",
      "PESSOA PRIVADA",
      "FUNCIONARIO PRIVADO",
    ])
      expect(serialized).not.toContain(value);
    expect(new Set(result.rows.map((row) => row.partyId)).size).toBe(3);
    expect(
      result.rows.every((row) => row.partyCnpj === null && row.identityStatus === "person_hidden")
    ).toBe(true);
  });

  it("keeps genuine repeated rows and stable source/action identity despite response reordering", async () => {
    storage.data = JSON.stringify(saved);
    const second = { ...dreRow, valor: -20, categoria: "LTCAT" };
    fetchMock.mockResolvedValueOnce(response({ listaDRE: [dreRow, dreRow, second] }));
    fetchMock.mockResolvedValueOnce(response({ listaDRE: [second, dreRow, dreRow] }));
    const first = await listOmieDre(admin, dreQuery);
    const next = await listOmieDre(admin, dreQuery);
    expect(first.rows).toHaveLength(3);
    expect(new Set(first.rows.map((row) => row.id)).size).toBe(3);
    expect(first.summary.engineering[0].costCents).toBe(22020);
    expect(first.sourceSha256).toBe(next.sourceSha256);
    expect(first.suggestedActions).toEqual(next.suggestedActions);
  });

  it("rejects invalid input before network and sanitizes provider faults", async () => {
    storage.data = JSON.stringify(saved);
    await expect(listOmieDre(admin, { ...dreQuery, call: "Pagar" })).rejects.toThrow(
      "período válido"
    );
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(
      response({ faultstring: "synthetic-secret sensitive-upstream" }, 500)
    );
    await expect(listOmieDre(admin, dreQuery)).rejects.not.toThrow("sensitive-upstream");
  });

  it("uses a new action revision when credential rotation changes private pseudonyms", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockImplementation(async () =>
      response({ listaDRE: [{ ...dreRow, cnpj_cpf: "11111111111" }] })
    );
    const before = await listOmieDre(admin, dreQuery);
    storage.data = JSON.stringify({ ...saved, appSecret: "synthetic-rotated-secret" });
    const after = await listOmieDre(admin, dreQuery);
    expect(before.rows[0].partyId).not.toBe(after.rows[0].partyId);
    expect(before.suggestedActions.idempotencyKey).not.toBe(after.suggestedActions.idempotencyKey);
    expect(JSON.stringify(after)).not.toContain("synthetic-rotated-secret");
  });

  it("normalizes employee flags and removes personal identifiers repeated in financial text", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValue(
      response({
        listaDRE: [
          {
            ...dreRow,
            cnpj_cpf: "",
            tagFuncionario: " S ",
            nomeClienteFornecedor: "COLABORADOR SINTÉTICO",
            categoria: "Exames — CPF 123.456.789-01 — COLABORADOR SINTÉTICO",
            dreConta: "Exames de colaborador sintético",
            dreGrupo: "Custos 12345678901",
            cidade: "Curitiba — 123.456.789-01",
          },
        ],
      })
    );
    const result = await listOmieDre(admin, dreQuery);
    const serialized = JSON.stringify(result);
    expect(result.rows[0].identityStatus).toBe("person_hidden");
    for (const value of [
      "123.456.789-01",
      "12345678901",
      "COLABORADOR SINTÉTICO",
      "colaborador sintético",
    ])
      expect(serialized).not.toContain(value);
    expect(result.rows[0].category).toContain("omitida");
  });

  it("limits actual response bytes before JSON parsing even without Content-Length", async () => {
    storage.data = JSON.stringify(saved);
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(9 * 1024 * 1024));
      },
      cancel,
    });
    fetchMock.mockResolvedValue(new Response(stream));
    await expect(listOmieDre(admin, dreQuery)).rejects.toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalled();
  });

  it("rejects an oversized declared body without parsing it", async () => {
    storage.data = JSON.stringify(saved);
    fetchMock.mockResolvedValue(
      new Response("{}", { headers: { "Content-Length": String(17 * 1024 * 1024) } })
    );
    await expect(listOmieDre(admin, dreQuery)).rejects.toThrow("período menor");
  });
});

describe("verified native finance references", () => {
  it("bloqueia o vínculo de título cancelado mesmo com espaços e variação de caixa", async () => {
    const { verifyOmieTitleReference } = await import("./omie-financial");
    storage.data = JSON.stringify(saved);
    fetchMock
      .mockResolvedValueOnce(
        response({
          codigo_lancamento_omie: 123,
          valor_documento: 100,
          data_vencimento: "10/10/2026",
          codigo_cliente_fornecedor: 77,
          status_titulo: " cancelado ",
        })
      )
      .mockResolvedValueOnce(
        response({
          clientes_cadastro_resumido: [{ codigo_cliente: 77, razao_social: "CLIENTE TESTE LTDA" }],
        })
      );
    await expect(
      verifyOmieTitleReference(
        admin,
        {
          kind: "receivable",
          amountCents: 10000,
          dueDate: "2026-10-10",
          party: "Cliente Teste Ltda",
        },
        "123"
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each(["timeout", "malformed", "incomplete"])(
    "keeps a %s directory failure retryable instead of reporting a wrong party",
    async (mode) => {
      const { verifyOmieTitleReference } = await import("./omie-financial");
      storage.data = JSON.stringify(saved);
      fetchMock.mockResolvedValueOnce(
        response({
          codigo_lancamento_omie: 123,
          valor_documento: 100,
          data_vencimento: "10/10/2026",
          codigo_cliente_fornecedor: 77,
        })
      );
      if (mode === "timeout")
        fetchMock.mockRejectedValueOnce(new DOMException("private", "TimeoutError"));
      else
        fetchMock.mockResolvedValueOnce(
          response(
            mode === "malformed" ? { invalid: "payload" } : { clientes_cadastro_resumido: [] }
          )
        );
      await expect(
        verifyOmieTitleReference(
          admin,
          { kind: "payable", amountCents: 10000, dueDate: "2026-10-10", party: "Cliente correto" },
          "123"
        )
      ).rejects.toMatchObject({ status: mode === "timeout" ? 504 : 502 });
    }
  );
  it("uses only a read-only detail call and validates company party, amount and due date", async () => {
    const { verifyOmieTitleReference } = await import("./omie-financial");
    storage.data = JSON.stringify(saved);
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.call === "ConsultarContaReceber")
        return response({
          codigo_lancamento_omie: 123,
          valor_documento: 100.01,
          data_vencimento: "10/10/2026",
          codigo_cliente_fornecedor: 77,
          status_titulo: "EMABERTO",
        });
      return response({
        clientes_cadastro_resumido: [{ codigo_cliente: 77, razao_social: "CLIENTE TESTE LTDA" }],
      });
    });
    expect(
      await verifyOmieTitleReference(
        admin,
        {
          kind: "receivable",
          amountCents: 10001,
          dueDate: "2026-10-10",
          party: "Cliente Teste Ltda",
        },
        "123"
      )
    ).toMatchObject({ reference: "123" });
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).call)).toEqual([
      "ConsultarContaReceber",
      "ListarClientesResumido",
    ]);
    await expect(
      verifyOmieTitleReference(
        admin,
        {
          kind: "receivable",
          amountCents: 10002,
          dueDate: "2026-10-10",
          party: "Cliente Teste Ltda",
        },
        "123"
      )
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      verifyOmieTitleReference(
        admin,
        { kind: "receivable", amountCents: 10001, dueDate: "2026-10-10", party: "Outra Empresa" },
        "123"
      )
    ).rejects.toMatchObject({ status: 409 });
  });
  it("rejects tenant-scoped credentials access and invalid identifiers before network", async () => {
    const { verifyOmieTitleReference } = await import("./omie-financial");
    const title = {
      kind: "payable" as const,
      amountCents: 100,
      dueDate: "2026-10-10",
      party: "Teste",
    };
    await expect(
      verifyOmieTitleReference({ ...admin, role: "ADMIN", tenantId: "client" }, title, "123")
    ).rejects.toMatchObject({ status: 403 });
    await expect(verifyOmieTitleReference(admin, title, "abc")).rejects.toMatchObject({
      status: 400,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it("isola a sessão do conector sem expor as credenciais", async () => {
  const { omieConnectorSession } = await import("./omie-financial");
  await expect(connectOmie(admin, {})).rejects.toThrow("App Key");
  await expect(omieConnectorSession(admin)).rejects.toMatchObject({ status: 409 });
  storage.data = JSON.stringify(saved);
  const session = await omieConnectorSession(admin);
  expect(JSON.stringify(session)).not.toContain(credentials.appSecret);
  expect(session.scope).toMatch(/^[a-f0-9]{64}$/);
  fetchMock.mockResolvedValueOnce(response({ nCodCC: 1 }));
  expect(await session.call("accountDetail", { nCodCC: 1 })).toMatchObject({ nCodCC: 1 });
  storage.data = "{";
  await expect(omieStatus(admin)).rejects.toThrow();
});
it("avisa sobre despesas positivas e classificação insuficiente", async () => {
  storage.data = JSON.stringify(saved);
  fetchMock.mockResolvedValueOnce(
    response({
      listaDRE: [
        { ...dreRow, valor: 100 },
        { ...dreRow, dreConta: "Outros", categoria: "Outros" },
      ],
    })
  );
  const report = await listOmieDre(admin, dreQuery);
  expect(report.warnings.join(" ")).toMatch(/positivos em contas/);
  expect(report.warnings.join(" ")).toMatch(/não foram atribuídos/);
});

it("rejeita a soma de duas despesas válidas quando o total ultrapassa o limite monetário", async () => {
  storage.data = JSON.stringify(saved);
  const expense = { ...dreRow, valor: -600_000_000_000 };
  fetchMock.mockResolvedValueOnce(response({ listaDRE: [expense, expense] }));
  await expect(listOmieDre(admin, dreQuery)).rejects.toMatchObject({ status: 503 });
});

it("confere o período original mesmo se o particionamento incluir um dia extra", async () => {
  storage.data = JSON.stringify(saved);
  const splitter = vi
    .spyOn(dre, "splitOmieDreQuery")
    .mockReturnValueOnce([{ ...dreQuery, dateBasis: "emission", end: "2026-10-01" }]);
  try {
    fetchMock.mockResolvedValueOnce(
      response({ listaDRE: [{ ...dreRow, dataMovimento: "01/10/2026" }] })
    );
    await expect(listOmieDre(admin, dreQuery)).rejects.toMatchObject({ status: 503 });
    expect(splitter).toHaveBeenCalledOnce();
  } finally {
    splitter.mockRestore();
  }
});

it("aplica o limite da DRE ao conjunto mesmo quando as duas respostas cabem individualmente", async () => {
  storage.data = JSON.stringify(saved);
  const field = "x".repeat(1000);
  const slice = (dataMovimento: string) =>
    response({
      listaDRE: Array(1800).fill({
        ...dreRow,
        dataMovimento,
        dreTipo: field,
        dreGrupo: field,
        dreConta: field,
        categoria: field,
        nomeClienteFornecedor: field,
      }),
    });
  fetchMock.mockResolvedValueOnce(slice("01/09/2026")).mockResolvedValueOnce(slice("01/10/2026"));
  await expect(listOmieDre(admin, { ...dreQuery, end: "2026-10-01" })).rejects.toMatchObject({
    status: 413,
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
